// Btw-tarieven van Celine's Bloemen. Bron: belastingdienst.nl
// - Bloemen, boeketten, planten en (ongeverfde) gedroogde bloemen: 9%
//   (tarieven_en_vrijstellingen/goederen_9_btw/sierteeltproducten)
// - Kunstbloemen, geverfde of gestabiliseerde bloemen, vazen, decoratie, kaartjes: 21%
// - Bezorgkosten volgen het tarief van de goederen. Zitten er 9% en 21% in dezelfde levering,
//   dan gaat de btw over de bezorgkosten naar verhouding van de bedragen
//   (combinatie_goederen_en_diensten/voorbeelden_combinaties_van_goederen_en_diensten)
//
// Alle bedragen hier zijn inclusief btw, zo staan de prijzen in de winkel.

export type Tarief = 9 | 21;
/** Bedrag inclusief btw per tarief, bijvoorbeeld { 9: 23.95, 21: 1.5 } */
export type BtwVerdeling = Partial<Record<Tarief, number>>;

export const TARIEVEN: Tarief[] = [9, 21];

const cents = (n: number) => Math.round(n * 100) / 100;

/** Webshopproducten zijn nu allemaal vazen, decoratie of kunstbloemen. Komt er ooit een categorie
 *  met verse bloemen, planten of ongeverfde droogbloemen bij, zet die dan hier op 9. */
const CATEGORIE_9: string[] = [];

export function tariefProduct(categorie: string | null | undefined): Tarief {
  return CATEGORIE_9.includes((categorie ?? '').toLowerCase().trim()) ? 9 : 21;
}

export function tariefAbonnement(planType: string): Tarief {
  return planType === 'fresh' ? 9 : 21; // vers boeket 9%, kunstbloemen 21%
}

export function telOp(...delen: BtwVerdeling[]): BtwVerdeling {
  const uit: BtwVerdeling = {};
  for (const deel of delen) {
    for (const t of TARIEVEN) {
      if (deel[t]) uit[t] = cents((uit[t] ?? 0) + deel[t]!);
    }
  }
  return uit;
}

/** Verdeel bezorgkosten over de tarieven naar verhouding van de goederen die met die levering meegaan.
 *  De centen kloppen altijd: het laatste tarief krijgt wat overblijft. */
export function verdeelNaarVerhouding(bedrag: number, goederen: BtwVerdeling): BtwVerdeling {
  bedrag = cents(bedrag);
  if (bedrag <= 0) return {};
  const aanwezig = TARIEVEN.filter((t) => (goederen[t] ?? 0) > 0);
  if (aanwezig.length === 0) return { 21: bedrag };
  if (aanwezig.length === 1) return { [aanwezig[0]]: bedrag };
  const totaal = aanwezig.reduce((s, t) => s + goederen[t]!, 0);
  const negen = cents((bedrag * goederen[9]!) / totaal);
  return { 9: negen, 21: cents(bedrag - negen) };
}

/** Van inclusief-bedragen per tarief naar grondslag (excl.) en btw. Per tarief afgerond, zoals op een factuur hoort. */
export function btwSpecificatie(verdeling: BtwVerdeling) {
  const regels = TARIEVEN.filter((t) => (verdeling[t] ?? 0) > 0).map((t) => {
    const inclusief = cents(verdeling[t]!);
    const exclusief = cents(inclusief / (1 + t / 100));
    return { tarief: t, exclusief, btw: cents(inclusief - exclusief), inclusief };
  });
  return {
    regels,
    exclusief: cents(regels.reduce((s, r) => s + r.exclusief, 0)),
    btw: cents(regels.reduce((s, r) => s + r.btw, 0)),
    totaal: cents(regels.reduce((s, r) => s + r.inclusief, 0)),
  };
}

/** "9%", "21%" of "9% / 21%" voor de kolom op de factuur */
export function tariefLabel(verdeling: BtwVerdeling): string {
  return TARIEVEN.filter((t) => (verdeling[t] ?? 0) > 0).map((t) => `${t}%`).join(' / ') || '0%';
}
