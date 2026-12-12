// Facturen: opbouwen uit een bestelling of een betaalde abonnementslevering, bewaren met een
// doorlopend nummer, en als PDF maken. Een factuur wordt een keer gemaakt en daarna nooit meer
// gewijzigd: opnieuw opvragen geeft dezelfde factuur terug.
import { sql, eq } from 'drizzle-orm';
import { db, schema } from './db';
import { parseEuro } from './pricing';
import { telOp, verdeelNaarVerhouding, tariefAbonnement, tariefLabel, TARIEVEN, type BtwVerdeling } from './btw';
import { factuurPdf } from './factuur-pdf';

export interface FactuurRegel {
  omschrijving: string;
  detail?: string;
  aantal: number;
  prijs: number;   // per stuk, incl. btw
  bedrag: number;  // regeltotaal, incl. btw
  tarief: string;  // "9%", "21%" of "9% / 21%"
}

export interface FactuurData {
  nummer: string;
  datum: string;            // factuurdatum, YYYY-MM-DD (Nederlandse tijd)
  test: boolean;            // gemaakt met een Mollie-testsleutel: aparte reeks, geen echte factuur
  klant: { naam: string; email: string; bedrijf?: string | null; btwNummer?: string | null; adres?: string | null };
  bestelling?: string;      // bestelnummer, of omschrijving van het abonnement
  bestellingLabel?: string;
  levering?: string | null; // YYYY-MM-DD
  regels: FactuurRegel[];
  btw: BtwVerdeling;        // totaal incl. btw per tarief
  betaald: { methode: string; datum: string; slot?: string };
}

const cents = (n: number) => Math.round(n * 100) / 100;

export const vandaagNL = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(new Date());
const datumNLVan = (d: Date | string | null | undefined) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(d ? new Date(d) : new Date());

/** Met een testsleutel van Mollie (preview, lokaal testen) komen facturen in een aparte reeks. */
const isTest = () => !(process.env.MOLLIE_API_KEY?.trim() ?? '').startsWith('live_');

export function betaalmethode(methode: string | null | undefined): string {
  switch (methode) {
    case 'in_store': return 'Betaald in de winkel';
    case 'ideal': return 'Betaald met iDEAL';
    case 'creditcard': return 'Betaald met creditcard';
    case 'bancontact': return 'Betaald met Bancontact';
    case 'applepay': return 'Betaald met Apple Pay';
    case 'paypal': return 'Betaald met PayPal';
    case 'directdebit': return 'Betaald via automatische incasso';
    default: return 'Online betaald';
  }
}

function adresRegels(adres?: string | null, postcode?: string | null, plaats?: string | null): string | null {
  const tweede = [postcode, plaats].filter((s) => s?.trim()).join(' ');
  const regels = [adres?.trim(), tweede].filter(Boolean);
  return regels.length ? regels.join('\n') : null;
}

function verschil(a: BtwVerdeling, b: BtwVerdeling): BtwVerdeling {
  const uit: BtwVerdeling = {};
  for (const t of TARIEVEN) {
    const v = cents((a[t] ?? 0) - (b[t] ?? 0));
    if (v > 0) uit[t] = v;
  }
  return uit;
}

type OpgeslagenRegel = { productId: string; name: string; size?: string; quantity: number; price: string; btw?: BtwVerdeling };

/** Btw per regel. Bestellingen van voor de factuur hebben dat nog niet: dan geldt boeket (met maat) 9%,
 *  een bezorging per boeket 9% en de rest 21%, zoals de webshop nu ook rekent. */
function regelBtw(r: OpgeslagenRegel): BtwVerdeling {
  if (r.btw && Object.keys(r.btw).length) return r.btw;
  const bedrag = parseEuro(r.price);
  return { [r.size || r.productId === 'bezorging' ? 9 : 21]: bedrag };
}

type Bestelling = typeof schema.orders.$inferSelect;
type Abonnement = typeof schema.subscriptions.$inferSelect;

export function factuurDataBestelling(order: Bestelling, nummer: string, test: boolean): FactuurData {
  const items: OpgeslagenRegel[] = typeof order.items === 'string' ? JSON.parse(order.items) : (order.items as OpgeslagenRegel[]);
  const regels: FactuurRegel[] = items.map((i) => {
    const bedrag = parseEuro(i.price);
    const btw = regelBtw(i);
    return {
      omschrijving: i.name.trim(),
      detail: i.size ? `Maat ${i.size}` : undefined,
      aantal: i.quantity,
      prijs: cents(bedrag / i.quantity),
      bedrag,
      tarief: tariefLabel(btw),
    };
  });
  const goederenBtw = telOp(...items.map(regelBtw));

  const bezorgkosten = Number(order.deliveryCost);
  let btw: BtwVerdeling;
  if (order.btw && Object.keys(order.btw as object).length) {
    btw = order.btw as BtwVerdeling;
  } else {
    const hoofd = telOp(...items.filter((i) => i.productId !== 'bezorging').map(regelBtw));
    btw = telOp(goederenBtw, verdeelNaarVerhouding(bezorgkosten, hoofd));
  }
  if (bezorgkosten > 0) {
    const bezorgBtw = verschil(btw, goederenBtw);
    regels.push({
      omschrijving: order.deliveryMethod === 'shipping' ? 'Verzending per post' : `Bezorgen${order.deliveryRegion ? ` in ${order.deliveryRegion}` : ''}`,
      detail: Object.keys(bezorgBtw).length > 1 ? 'Btw naar verhouding van de bestelling' : undefined,
      aantal: 1, prijs: bezorgkosten, bedrag: bezorgkosten, tarief: tariefLabel(bezorgBtw),
    });
  }

  return {
    nummer, test,
    datum: vandaagNL(),
    klant: {
      naam: order.customerName,
      email: order.customerEmail,
      bedrijf: order.companyName,
      btwNummer: order.companyVat,
      adres: order.billingAddress?.trim() || adresRegels(order.deliveryAddress, order.deliveryPostalCode, order.deliveryCity),
    },
    bestelling: order.orderNumber,
    levering: order.deliveryDate,
    regels,
    btw,
    betaald: { methode: betaalmethode(order.paymentMethod), datum: datumNLVan(order.paidAt) },
  };
}

const PLAN_NAAM: Record<string, string> = { fresh: 'Bloemenabonnement', artificial: 'Kunstbloemenabonnement' };
const FREQ: Record<string, string> = {
  weekly: 'elke week', biweekly: 'om de twee weken', triweekly: 'om de drie weken', monthly: 'elke maand',
  quarterly: 'elk kwartaal', biannual: 'elk half jaar', yearly: 'elk jaar',
};

export function factuurDataAbonnement(
  sub: Abonnement, betaling: { id: string; amount: string; method?: string | null; paidAt?: string | null; eerste: boolean },
  nummer: string, test: boolean,
): FactuurData {
  const bedrag = cents(Number(betaling.amount));
  const tarief = tariefAbonnement(sub.planType);
  // Sinds 12 dec 2026 betaalt een nieuw abonnement bezorgkosten per levering (deliveryCost).
  // Bezorging volgt het tarief van de bloemen. Oudere abonnementen: bezorging inbegrepen.
  const bezorging = sub.deliveryCost != null ? Math.min(cents(Number(sub.deliveryCost)), bedrag) : 0;
  const boeket = cents(bedrag - bezorging);
  const levering = `${betaling.eerste ? 'Eerste levering' : 'Levering'}, ${FREQ[sub.frequency] ?? sub.frequency}`;
  const regels: FactuurRegel[] = [{
    omschrijving: `${PLAN_NAAM[sub.planType] ?? 'Abonnement'}, ${sub.planSize}`,
    detail: `${levering}${bezorging ? '' : ', inclusief lokale bezorging'}${sub.vaseIncluded ? ', in leenvaas' : ''}`,
    aantal: 1, prijs: boeket, bedrag: boeket, tarief: `${tarief}%`,
  }];
  if (bezorging) regels.push({
    omschrijving: `Bezorging${sub.deliveryCity ? ` in ${sub.deliveryCity.trim()}` : ''}`,
    aantal: 1, prijs: bezorging, bedrag: bezorging, tarief: `${tarief}%`,
  });
  return {
    nummer, test,
    datum: vandaagNL(),
    klant: {
      naam: sub.customerName,
      email: sub.customerEmail,
      bedrijf: sub.companyName,
      btwNummer: sub.companyVat,
      adres: sub.billingAddress?.trim() || adresRegels(sub.deliveryAddress, sub.deliveryPostalCode, sub.deliveryCity),
    },
    bestelling: `nr. ${sub.id}`,
    bestellingLabel: 'Abonnement',
    regels,
    btw: { [tarief]: bedrag },
    betaald: {
      methode: betaalmethode(betaling.method ?? (betaling.eerste ? null : 'directdebit')),
      datum: datumNLVan(betaling.paidAt),
    },
  };
}

type FactuurRij = typeof schema.invoices.$inferSelect;

/** Maak de factuur een keer. Bestaat hij al (zelfde referentie), dan komt de bestaande terug.
 *  Nummer ophogen en opslaan gaat in een statement. Twee gelijktijdige pogingen voor dezelfde
 *  referentie komen niet voor: de webhooks zetten een bestelling of betaling eerst atomair op
 *  verwerkt, en pas daarna wordt de factuur gemaakt. */
async function maakOfHaal(
  referentie: string, koppeling: { orderId?: number; subscriptionId?: number },
  bouw: (nummer: string, test: boolean) => FactuurData,
): Promise<FactuurRij> {
  const [bestaand] = await db.select().from(schema.invoices).where(eq(schema.invoices.reference, referentie)).limit(1);
  if (bestaand) return bestaand;

  const test = isTest();
  const reeks = `${test ? 'TEST-' : ''}${vandaagNL().slice(0, 4)}`;
  // Het nummer staat ook in de data; die vullen we in SQL in zodra het nummer bekend is
  const data = bouw('__NUMMER__', test);
  const res = await db.execute(sql`
    with teller as (
      insert into invoice_counters (series, last) values (${reeks}, 1)
      on conflict (series) do update set last = invoice_counters.last + 1
      returning last
    ), nummer as (
      select ${reeks} || '-' || lpad(last::text, 4, '0') as n from teller
    )
    insert into invoices (number, reference, order_id, subscription_id, data)
    select n, ${referentie}, ${koppeling.orderId ?? null}, ${koppeling.subscriptionId ?? null},
           jsonb_set(${JSON.stringify(data)}::jsonb, '{nummer}', to_jsonb(n))
    from nummer
    on conflict (reference) do nothing
    returning id`);
  const rows = (res as any).rows ?? res;
  if (!rows?.length) {
    const [toch] = await db.select().from(schema.invoices).where(eq(schema.invoices.reference, referentie)).limit(1);
    if (toch) return toch;
    throw new Error(`Factuur voor ${referentie} kon niet worden gemaakt`);
  }
  const [rij] = await db.select().from(schema.invoices).where(eq(schema.invoices.id, rows[0].id)).limit(1);
  return rij;
}

const BETAALD = ['paid', 'preparing', 'shipped', 'delivered'];

export class FactuurFout extends Error {}

export async function factuurVoorBestelling(orderId: number) {
  const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId)).limit(1);
  if (!order) throw new FactuurFout('Bestelling niet gevonden');
  if (!BETAALD.includes(order.status)) throw new FactuurFout('Een factuur kan pas als de bestelling betaald is');
  const rij = await maakOfHaal(`bestelling-${order.id}`, { orderId: order.id }, (n, t) => factuurDataBestelling(order, n, t));
  return metPdf(rij);
}

export async function factuurVoorAbonnementsbetaling(
  sub: Abonnement, betaling: { id: string; amount: string; method?: string | null; paidAt?: string | null; eerste: boolean },
) {
  const rij = await maakOfHaal(`abonnement-${betaling.id}`, { subscriptionId: sub.id }, (n, t) => factuurDataAbonnement(sub, betaling, n, t));
  return metPdf(rij);
}

async function metPdf(rij: FactuurRij) {
  const data = rij.data as FactuurData;
  const pdf = await factuurPdf(data);
  return { nummer: rij.number, data, pdf, bestandsnaam: `factuur-${rij.number}.pdf` };
}

export async function factuurOpNummer(nummer: string) {
  const [rij] = await db.select().from(schema.invoices).where(eq(schema.invoices.number, nummer)).limit(1);
  return rij ? metPdf(rij) : null;
}
