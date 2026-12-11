import type { APIRoute } from 'astro';
import { db, schema } from '../../lib/db';
import { createPayment } from '../../lib/mollie';
import { checkoutSchema, validateOrError } from '../../lib/validation';
import { priceOrder, PricingError, euro } from '../../lib/pricing';
import { getSettings, resolveNotifyEmail, checkoutOpen, closedWeekdays, weekdayIndex, CHECKOUT_CLOSED_MESSAGE } from '../../lib/settings';
import { sendOrderConfirmation, sendOwnerOrderNotification, type OrderMailData } from '../../lib/email';
import { eq } from 'drizzle-orm';
import { checkRateLimit, getClientIP } from '../../lib/rate-limit';
import { vroegsteBezorgdag } from '../../lib/bestelregels';
import { reserveerVoorraad } from '../../lib/data';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function generateOrderNumber(): string {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `CB-${y}${m}${d}-${rand}`;
}

export const POST: APIRoute = async ({ request }) => {
  try {
    const settings = await getSettings();
    if (!checkoutOpen(settings)) return json({ error: CHECKOUT_CLOSED_MESSAGE }, 403);
    // Tegen misbruik (nepbestellingen, mails naar vreemde adressen): hooguit 10 pogingen per 10 minuten per adres
    if (!checkRateLimit(`bestellen:${getClientIP(request)}`, 10, 10 * 60 * 1000).allowed) {
      return json({ error: 'Je hebt het net al een paar keer geprobeerd. Wacht even, of stuur Celine een berichtje via WhatsApp.' }, 429);
    }
    const body = await request.json();

    const { data, error } = validateOrError(checkoutSchema, body);
    if (error || !data) return json({ error }, 400);

    const { customer, items, delivery, paymentMethod, card, bedrijf } = data;
    const isInStore = paymentMethod === 'in_store' && delivery.method === 'pickup';

    // Vandaag bezorgen kan als je vóór 08:00 bestelt, anders vanaf morgen (Nederlandse tijd)
    if (delivery.date) {
      if (delivery.date < vroegsteBezorgdag()) {
        return json({ error: 'Voor vandaag bezorgen moet je vóór 08:00 bestellen. Kies een andere dag, of bel of app Celine.' }, 400);
      }
      if (closedWeekdays(settings).includes(weekdayIndex(delivery.date))) return json({ error: 'Op die dag is de winkel dicht en wordt er niet bezorgd. Kies een andere dag.' }, 400);
    }

    // Alle bedragen komen van de server, nooit uit de request
    let priced;
    try {
      priced = await priceOrder({
        items: items.map((i) => ({ productId: i.productId, size: i.size, quantity: i.quantity, ontvanger: i.ontvanger ?? null, kaartje: i.kaartje ?? null })),
        delivery: { method: delivery.method, zoneId: delivery.zoneId ?? null },
        card,
      });
    } catch (err) {
      if (err instanceof PricingError) return json({ error: err.message }, 400);
      throw err;
    }

    // Betalen in de winkel: geen webhook, dus de voorraad gaat nu al omlaag (online betaald: in de webhook)
    if (isInStore) {
      const op = await reserveerVoorraad(priced.items.filter((i) => i.kind === 'product'));
      if (op) {
        const naam = priced.items.find((i) => i.productId === op)?.name ?? 'Een product';
        return json({ error: `${naam} is helaas uitverkocht. Haal het uit je winkelwagen en probeer het opnieuw.` }, 400);
      }
    }

    // Een boeket ophalen kan alleen met een ophaaldatum, dan weet Celine wanneer het klaar moet liggen
    if (delivery.method === 'pickup' && priced.boeketBijHoofdlevering && !delivery.date) {
      return json({ error: 'Kies een ophaaldatum voor je boeket.' }, 400);
    }

    const orderNumber = generateOrderNumber();
    const storedItems = priced.items.map((i) => ({
      productId: i.productId, name: i.name, size: i.size, quantity: i.quantity, price: i.price, btw: i.btw,
    }));

    const [order] = await db.insert(schema.orders).values({
      orderNumber,
      status: isInStore ? 'pending_pickup' : 'pending',
      customerName: customer.name,
      customerEmail: customer.email,
      customerPhone: customer.phone || null,
      deliveryMethod: delivery.method,
      deliveryDate: delivery.date || null,
      deliveryAddress: delivery.address || null,
      deliveryCity: delivery.city || null,
      deliveryPostalCode: delivery.postalCode || null,
      deliveryRegion: priced.deliveryRegion,
      deliveryCost: priced.deliveryCost.toFixed(2),
      paymentMethod: isInStore ? 'in_store' : null,
      items: JSON.stringify(storedItems),
      subtotal: priced.subtotal.toFixed(2),
      total: priced.total.toFixed(2),
      customerNote: customer.note || null,
      companyName: bedrijf?.naam || null,
      companyVat: bedrijf?.btwNummer || null,
      billingAddress: bedrijf?.adres || null,
      btw: priced.btw,
    }).returning();

    // Betalen in de winkel: geen Mollie, wel meteen mails (er komt geen webhook)
    if (isInStore) {
      const mail: OrderMailData = {
        to: customer.email,
        customerName: customer.name,
        customerEmail: customer.email,
        customerPhone: customer.phone,
        orderNumber,
        items: storedItems,
        subtotal: euro(priced.subtotal),
        deliveryCost: euro(priced.deliveryCost),
        total: euro(priced.total),
        deliveryMethod: 'pickup',
        deliveryDate: delivery.date || null,
        paymentMethod: 'in_store',
        customerNote: customer.note,
      };
      try {
        await sendOrderConfirmation(mail);
        const notify = resolveNotifyEmail(await getSettings());
        if (notify) await sendOwnerOrderNotification(notify, mail);
      } catch (mailErr) {
        console.error('In-store order mail failed:', mailErr);
      }
      return json({ orderNumber, total: euro(priced.total) });
    }

    const payment = await createPayment({
      orderId: order.id,
      orderNumber,
      amount: priced.total.toFixed(2),
      description: `Bestelling ${orderNumber} | Celine's Bloemen`,
    });

    await db.update(schema.orders)
      .set({ molliePaymentId: payment.id })
      .where(eq(schema.orders.id, order.id));

    return json({ orderNumber, total: euro(priced.total), paymentUrl: payment.getCheckoutUrl() });
  } catch (err: any) {
    console.error('Checkout error:', err?.message || err);
    return json({ error: 'Er ging iets mis bij het afrekenen' }, 500);
  }
};
