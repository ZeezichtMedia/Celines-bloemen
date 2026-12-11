import type { APIRoute } from 'astro';
import { desc, eq } from 'drizzle-orm';
import { isAuthenticated } from '../../../lib/auth';
import { db, schema } from '../../../lib/db';
import { factuurVoorBestelling, factuurOpNummer, FactuurFout } from '../../../lib/factuur';
import { btwSpecificatie } from '../../../lib/btw';
import { sendFactuur } from '../../../lib/email';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const pdf = (f: { pdf: Buffer; bestandsnaam: string }) =>
  new Response(new Uint8Array(f.pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${f.bestandsnaam}"`,
      'Cache-Control': 'private, no-store',
    },
  });

// GET ?bestelling=<id>  de factuur van een betaalde bestelling (wordt gemaakt als hij er nog niet is)
// GET ?nummer=<nr>      een bestaande factuur
// GET ?abonnement=<id>  lijst van de facturen van een abonnement
export const GET: APIRoute = async ({ request, url }) => {
  if (!isAuthenticated(request.headers.get('cookie'))) return json({ error: 'Niet ingelogd' }, 401);
  try {
    const bestelling = Number(url.searchParams.get('bestelling'));
    if (bestelling > 0) return pdf(await factuurVoorBestelling(bestelling));

    const nummer = url.searchParams.get('nummer');
    if (nummer) {
      const f = await factuurOpNummer(nummer);
      return f ? pdf(f) : json({ error: 'Factuur niet gevonden' }, 404);
    }

    const abonnement = Number(url.searchParams.get('abonnement'));
    if (abonnement > 0) {
      const rijen = await db.select().from(schema.invoices)
        .where(eq(schema.invoices.subscriptionId, abonnement))
        .orderBy(desc(schema.invoices.createdAt));
      return json(rijen.map((r) => ({
        nummer: r.number,
        datum: (r.data as any).datum,
        totaal: btwSpecificatie((r.data as any).btw).totaal,
      })));
    }
    return json({ error: 'Geef een bestelling, nummer of abonnement op' }, 400);
  } catch (err) {
    if (err instanceof FactuurFout) return json({ error: err.message }, 400);
    console.error('Factuur ophalen mislukt:', err);
    return json({ error: 'De factuur kon niet worden gemaakt' }, 500);
  }
};

// POST { bestelling: id }  factuur (opnieuw) naar de klant mailen
export const POST: APIRoute = async ({ request }) => {
  if (!isAuthenticated(request.headers.get('cookie'))) return json({ error: 'Niet ingelogd' }, 401);
  try {
    const { bestelling } = await request.json();
    const id = Number(bestelling);
    if (!(id > 0)) return json({ error: 'Geen bestelling opgegeven' }, 400);
    const f = await factuurVoorBestelling(id);
    await sendFactuur({
      to: f.data.klant.email,
      customerName: f.data.klant.naam,
      nummer: f.nummer,
      wat: `bestelling ${f.data.bestelling}`,
      bijlage: { filename: f.bestandsnaam, content: f.pdf },
    });
    return json({ ok: true, nummer: f.nummer, naar: f.data.klant.email });
  } catch (err) {
    if (err instanceof FactuurFout) return json({ error: err.message }, 400);
    console.error('Factuur mailen mislukt:', err);
    return json({ error: 'De factuur kon niet worden verstuurd' }, 500);
  }
};
