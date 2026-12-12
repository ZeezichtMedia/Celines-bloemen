import type { APIRoute } from 'astro';
import { db, schema } from '../../lib/db';
import { createFirstPayment } from '../../lib/mollie';
import { subscribeSchema, validateOrError } from '../../lib/validation';
import { resolvePlan, plansMetPrijzen, formatEuro } from '../../lib/plans';
import { getSettings, checkoutOpen, CHECKOUT_CLOSED_MESSAGE } from '../../lib/settings';
import { eq } from 'drizzle-orm';
import { checkRateLimit, getClientIP } from '../../lib/rate-limit';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const POST: APIRoute = async ({ request }) => {
  try {
    const settings = await getSettings();
    if (!checkoutOpen(settings)) return json({ error: CHECKOUT_CLOSED_MESSAGE }, 403);
    // Tegen misbruik (nepbestellingen, mails naar vreemde adressen): hooguit 10 pogingen per 10 minuten per adres
    if (!checkRateLimit(`abonnement:${getClientIP(request)}`, 10, 10 * 60 * 1000).allowed) {
      return json({ error: 'Je hebt het net al een paar keer geprobeerd. Wacht even, of stuur Celine een berichtje via WhatsApp.' }, 429);
    }
    const body = await request.json();

    const { data, error } = validateOrError(subscribeSchema, body);
    if (error || !data) return json({ error }, 400);

    const { customer, plan: chosen, delivery, bedrijf } = data;

    // Prijs komt uit lib/plans.ts, nooit uit de request
    const plan = resolvePlan(chosen.type, chosen.size, chosen.frequency, plansMetPrijzen(settings.plan_prijzen));
    if (!plan) return json({ error: 'Dit abonnement bestaat niet (meer). Vernieuw de pagina en probeer opnieuw.' }, 400);

    // Bezorgkosten per levering, zelfde tarief als bij een los boeket (beheer → Bezorgtarieven)
    const [zone] = await db.select().from(schema.deliveryZones).where(eq(schema.deliveryZones.id, delivery.zoneId)).limit(1);
    if (!zone) return json({ error: 'Op deze plaats bezorg ik (nog) niet. Kies een plaats uit de lijst, of stuur me een berichtje.' }, 400);
    const bezorgCent = Math.round(Number(zone.cost) * 100);
    const totaal = (Math.round(plan.price * 100) + bezorgCent) / 100;
    const amount = totaal.toFixed(2);

    const [sub] = await db.insert(schema.subscriptions).values({
      status: 'pending',
      customerName: customer.name,
      customerEmail: customer.email,
      customerPhone: customer.phone || null,
      deliveryAddress: delivery.address,
      deliveryCity: zone.name,
      deliveryPostalCode: delivery.postalCode,
      planType: plan.type,
      planSize: plan.size,
      frequency: chosen.frequency,
      pricePerDelivery: amount,
      deliveryCost: (bezorgCent / 100).toFixed(2),
      colorPreference: chosen.colorPreference || null,
      vaseIncluded: chosen.vaseIncluded ?? false,
      customerNote: customer.note || null,
      companyName: bedrijf?.naam || null,
      companyVat: bedrijf?.btwNummer || null,
      billingAddress: bedrijf?.adres || null,
    }).returning();

    const { payment, customerId } = await createFirstPayment({
      customerName: customer.name,
      customerEmail: customer.email,
      amount,
      description: `Eerste levering bloemenabonnement | Celine's Bloemen`,
      subscriptionMeta: { subscriptionId: String(sub.id) },
    });

    await db.update(schema.subscriptions)
      .set({ mollieCustomerId: customerId, lastPaymentId: payment.id })
      .where(eq(schema.subscriptions.id, sub.id));

    return json({ subscriptionId: sub.id, price: formatEuro(totaal), paymentUrl: (payment as any).getCheckoutUrl() });
  } catch (err: any) {
    console.error('Subscribe error:', err?.message || err);
    return json({ error: 'Er ging iets mis bij het aanmaken van je abonnement' }, 500);
  }
};
