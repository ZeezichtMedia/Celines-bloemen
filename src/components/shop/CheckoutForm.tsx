import { useState, useEffect, useId } from 'react';
import { loadCart, cartTotal, formatEuro, clearCart, updateQuantity, removeFromCart, cartKey, regelExtra, type CartItem } from '../../lib/cart';
import { vroegsteBezorgdag } from '../../lib/bestelregels';
import { siteConfig } from '../../config';

type DeliveryZone = { id: number; name: string; cost: string; sortOrder: number };
type ShippingInfo = { enabled: boolean; cost: number; freeFrom: number | null };
type DeliveryMethod = 'pickup' | 'local' | 'shipping' | 'adressen';

/** closedDays: dagen dat de winkel dicht is (0 = maandag). Daarop kun je geen bezorgdatum kiezen. */
export default function CheckoutForm({ closedDays = [] }: { closedDays?: number[] }) {
  const [cart, setCart] = useState<{ items: CartItem[] }>({ items: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Delivery
  const [deliveryMethod, setDeliveryMethod] = useState<DeliveryMethod>('pickup');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [zoneId, setZoneId] = useState<number | null>(null);
  const [zones, setZones] = useState<DeliveryZone[]>([]);
  const [shipping, setShipping] = useState<ShippingInfo>({ enabled: false, cost: 0, freeFrom: null });
  const [acceptTerms, setAcceptTerms] = useState(false);

  // Factuur op naam van een bedrijf (optioneel)
  const [zakelijk, setZakelijk] = useState(false);
  const [bedrijfNaam, setBedrijfNaam] = useState('');
  const [bedrijfBtw, setBedrijfBtw] = useState('');
  const [bedrijfAdres, setBedrijfAdres] = useState('');
  const [bedrijfPlaats, setBedrijfPlaats] = useState('');

  // Payment
  const [paymentChoice, setPaymentChoice] = useState<'online' | 'in_store'>('online');

  // Customer
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');

  // Address
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [postalCode, setPostalCode] = useState('');

  useEffect(() => {
    setCart(loadCart());
    fetch('/api/delivery-zones')
      .then((r) => r.json())
      .then((data: DeliveryZone[]) => {
        setZones(data);
        if (data.length > 0) setZoneId(data[0].id);
      })
      .catch(() => {});
    fetch('/api/shipping')
      .then((r) => r.json())
      .then((data: ShippingInfo) => setShipping(data))
      .catch(() => {});
  }, []);

  // Boeketten met een eigen adres gaan los; de rest volgt de bezorging die je hier kiest
  const hoofdItems = cart.items.filter((i) => !i.ontvanger);
  const allesEigenAdres = cart.items.length > 0 && hoofdItems.length === 0;
  // Verse boeketten (alles met een maat) gaan niet per post
  const hasBouquet = hoofdItems.some((i) => !!i.size);
  useEffect(() => {
    if (allesEigenAdres && deliveryMethod !== 'adressen') setDeliveryMethod('adressen');
    if (!allesEigenAdres && deliveryMethod === 'adressen') setDeliveryMethod('pickup');
    if ((hasBouquet || !shipping.enabled) && deliveryMethod === 'shipping') setDeliveryMethod('pickup');
  }, [allesEigenAdres, hasBouquet, shipping.enabled, deliveryMethod]);

  // Reset payment choice when switching to delivery
  useEffect(() => {
    if (deliveryMethod === 'local') setPaymentChoice('online');
  }, [deliveryMethod]);

  // Alleen ter indicatie: de server rekent het definitieve bedrag zelf uit
  const subtotal = cartTotal(cart);
  const selectedZone = zones.find((z) => z.id === zoneId);
  const shippingCost = shipping.freeFrom != null && subtotal >= shipping.freeFrom ? 0 : shipping.cost;
  const deliveryCost =
    deliveryMethod === 'local' ? parseFloat(selectedZone?.cost || '0')
    : deliveryMethod === 'shipping' ? shippingCost
    : 0;
  const total = subtotal + deliveryCost;

  // Vóór 08:00 besteld kan vandaag nog bezorgd worden, daarna vanaf morgen
  const minDate = vroegsteBezorgdag();

  const needsAddress = deliveryMethod === 'local' || deliveryMethod === 'shipping';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer: { name, email, phone, note },
          items: cart.items.map((i) => ({
            productId: i.productId,
            size: i.size,
            quantity: i.quantity,
            ontvanger: i.ontvanger ? { naam: i.ontvanger.naam, adres: i.ontvanger.adres, postcode: i.ontvanger.postcode, zoneId: i.ontvanger.zoneId, datum: i.ontvanger.datum } : null,
            kaartje: i.kaartje || null,
          })),
          delivery: {
            method: deliveryMethod,
            date: deliveryMethod === 'local' || (deliveryMethod === 'pickup' && hasBouquet) ? deliveryDate : null,
            zoneId: deliveryMethod === 'local' ? zoneId : null,
            address: needsAddress ? address : null,
            city: needsAddress ? city : null,
            postalCode: needsAddress ? postalCode : null,
          },
          paymentMethod: deliveryMethod === 'pickup' ? paymentChoice : 'online',
          acceptTerms,
          bedrijf: zakelijk && bedrijfNaam.trim()
            ? { naam: bedrijfNaam.trim(), btwNummer: bedrijfBtw.trim() || null, adres: [bedrijfAdres.trim(), bedrijfPlaats.trim()].filter(Boolean).join('\n') || null }
            : null,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || 'Er ging iets mis');
        return;
      }

      clearCart();

      if (data.paymentUrl) {
        // Online payment → redirect to Mollie
        window.location.href = data.paymentUrl;
      } else {
        // In-store payment → redirect to confirmation
        window.location.href = `/bestelling/bevestiging?order=${data.orderNumber}&method=store`;
      }
    } catch {
      setError('Kan geen verbinding maken. Probeer het opnieuw.');
    } finally {
      setLoading(false);
    }
  };

  if (cart.items.length === 0) {
    return (
      <div className="max-w-2xl mx-auto text-center py-20">
        <h2 className="font-serif text-3xl text-[#2b1712] mb-4">Je winkelwagen is leeg</h2>
        <p className="text-[#2b1712]/50 font-sans mb-8">Voeg eerst producten toe voordat je afrekent.</p>
        <a href="/bestellen" className="inline-block px-8 py-3 bg-[#b2765b] text-white font-sans text-sm tracking-widest uppercase rounded-xl hover:bg-[#8f5a42] transition-colors">
          Bekijk boeketten
        </a>
      </div>
    );
  }

  const needsDate = deliveryMethod === 'local' || (deliveryMethod === 'pickup' && hasBouquet);
  const isInStore = paymentChoice === 'in_store' && deliveryMethod === 'pickup';

  return (
    <form onSubmit={handleSubmit} className="max-w-3xl mx-auto">
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-8">

        {/* Left: Form */}
        <div className="lg:col-span-3 space-y-8">

          {/* Contact */}
          <div className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
            <h3 style={{ fontFamily: "'Cormorant Garamond', serif" }} className="text-xl text-[#2b1712]">Jouw gegevens</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input label="Naam" value={name} onChange={setName} required autoComplete="name" placeholder="Voor- en achternaam" />
              <Input label="E-mail" value={email} onChange={setEmail} required type="email" autoComplete="email" placeholder="naam@voorbeeld.nl" />
            </div>
            <Input label="Telefoon" value={phone} onChange={setPhone} required type="tel" autoComplete="tel" placeholder="06 12345678" />
            <label className="flex items-start gap-3 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={zakelijk}
                onChange={(e) => setZakelijk(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#b2765b] cursor-pointer flex-shrink-0"
              />
              <span className="font-sans text-sm text-[#2b1712]/80 leading-snug">
                Factuur op naam van een bedrijf
                <span className="block text-xs text-[#2b1712]/50">Je krijgt altijd een factuur met btw bij je bestelling. Vink dit aan als hij op je bedrijf moet staan.</span>
              </span>
            </label>
            {zakelijk && (
              <div className="space-y-4 pt-3 border-t border-[#e4d6c8]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input label="Bedrijfsnaam" value={bedrijfNaam} onChange={setBedrijfNaam} required autoComplete="organization" placeholder="Naam van je bedrijf" />
                  <Input label="Btw-nummer (optioneel)" value={bedrijfBtw} onChange={setBedrijfBtw} placeholder="NL123456789B01" />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input label="Factuuradres" value={bedrijfAdres} onChange={setBedrijfAdres} autoComplete="street-address" placeholder="Straat en huisnummer" />
                  <Input label="Postcode en plaats" value={bedrijfPlaats} onChange={setBedrijfPlaats} placeholder="1234 AB Plaats" />
                </div>
              </div>
            )}
          </div>

          {/* Delivery method */}
          {allesEigenAdres ? (
          <div className="bg-white rounded-2xl p-6 shadow-sm space-y-2">
            <h3 style={{ fontFamily: "'Cormorant Garamond', serif" }} className="text-xl text-[#2b1712]">Bezorging</h3>
            <p className="font-sans text-sm text-[#2b1712]/70">Elk boeket wordt bezorgd op het adres dat je erbij hebt opgegeven. Je ziet ze in het overzicht.</p>
          </div>
          ) : (
          <div className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
            <h3 style={{ fontFamily: "'Cormorant Garamond', serif" }} className="text-xl text-[#2b1712]">Bezorging</h3>
            {hoofdItems.length < cart.items.length && (
              <p className="font-sans text-xs text-[#2b1712]/60">Boeketten met een eigen adres gaan daarheen. Kies hier hoe de rest van je bestelling bij je komt.</p>
            )}
            <div className={`grid gap-2 ${shipping.enabled ? 'grid-cols-3' : 'grid-cols-2'}`}>
              {[
                { val: 'pickup' as const, label: 'Ophalen', sub: 'Arnemuiden', disabled: false },
                { val: 'local' as const, label: 'Bezorgen', sub: 'Walcheren en omgeving', disabled: false },
                ...(shipping.enabled ? [{ val: 'shipping' as const, label: 'Verzenden', sub: hasBouquet ? 'Niet voor boeketten' : 'Heel Nederland', disabled: hasBouquet }] : []),
              ].map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  disabled={opt.disabled}
                  onClick={() => setDeliveryMethod(opt.val)}
                  className={`rounded-xl py-3 px-2 text-center border transition-all ${
                    opt.disabled
                      ? 'bg-[#f0e5da]/40 border-[#e4d6c8] text-[#2b1712]/30 cursor-not-allowed'
                      : deliveryMethod === opt.val
                        ? 'bg-[#2b1712] text-white border-[#2b1712] cursor-pointer'
                        : 'bg-white border-[#e4d6c8] text-[#2b1712] hover:border-[#b2765b] cursor-pointer'
                  }`}
                >
                  <span className="block font-sans text-sm font-medium">{opt.label}</span>
                  <span className={`block font-sans text-[10px] mt-0.5 ${!opt.disabled && deliveryMethod === opt.val ? 'text-white/60' : 'text-[#2b1712]/40'}`}>{opt.sub}</span>
                </button>
              ))}
            </div>
            {hasBouquet && shipping.enabled && (
              <p className="text-[11px] text-[#2b1712]/40 font-sans">Verse boeketten worden niet per post verzonden. Ophalen of lokaal bezorgen kan wel.</p>
            )}

            {deliveryMethod === 'shipping' && (
              <p className="text-xs text-[#2b1712]/60 font-sans bg-[#f0e5da]/50 rounded-lg px-4 py-3">
                Verzending per post kost {formatEuro(shipping.cost)}
                {shipping.freeFrom != null ? ` en is gratis vanaf ${formatEuro(shipping.freeFrom)}` : ''}. Je bestelling wordt zorgvuldig ingepakt en binnen 2 tot 4 werkdagen verzonden.
              </p>
            )}

            {deliveryMethod === 'pickup' && hasBouquet && (
              <div className="space-y-3 pt-3 border-t border-[#e4d6c8]">
                <DatePicker label="Ophaaldatum" value={deliveryDate} onChange={setDeliveryDate} minDate={minDate} closedDays={closedDays} required />
                <p className="font-sans text-xs leading-relaxed text-[#2b1712]/60">
                  Je boeket ligt die dag voor je klaar in de winkel aan de {siteConfig.address.street}. Bestel je vóór 08:00, dan kun je het dezelfde dag al ophalen.
                </p>
              </div>
            )}

            {deliveryMethod === 'local' && (
              <div className="space-y-3 pt-3 border-t border-[#e4d6c8]">
                <div>
                  <label htmlFor="afreken-regio" className="block text-[11px] uppercase tracking-widest text-[#2b1712]/70 font-semibold mb-1.5">Regio</label>
                  <select
                    id="afreken-regio"
                    value={zoneId ?? ''}
                    onChange={(e) => setZoneId(Number(e.target.value))}
                    className="w-full px-4 py-3 border border-[#e4d6c8] rounded-lg font-sans text-base text-[#2b1712] focus:outline-none focus:border-[#b2765b] focus:ring-2 focus:ring-[#b2765b]/20 appearance-none"
                  >
                    {zones.map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.name} (+ € {Number(z.cost).toFixed(2).replace('.', ',')})
                      </option>
                    ))}
                  </select>
                </div>
                <DatePicker label="Bezorgdatum" value={deliveryDate} onChange={setDeliveryDate} minDate={minDate} closedDays={closedDays} required />
                <p className="font-sans text-xs leading-relaxed text-[#2b1712]/60">
                  Bestel je vóór 08:00, dan bezorg ik dezelfde dag. Te laat? <a href={`tel:${siteConfig.phone}`} className="underline hover:text-[#b2765b]">Bel</a> of <a href={`https://wa.me/${siteConfig.whatsappNumber}`} target="_blank" rel="noopener noreferrer" className="underline hover:text-[#b2765b]">app</a> me even, dan kijk ik of het nog lukt.
                </p>
              </div>
            )}

            {needsAddress && (
              <div className="space-y-3 pt-3 border-t border-[#e4d6c8]">
                <Input label="Straat + huisnummer" value={address} onChange={setAddress} required autoComplete="street-address" placeholder="Straatnaam en huisnummer" />
                <div className="grid grid-cols-2 gap-3">
                  <Input label="Postcode" value={postalCode} onChange={setPostalCode} required autoComplete="postal-code" placeholder="1234 AB" />
                  <Input label="Plaats" value={city} onChange={setCity} required autoComplete="address-level2" placeholder="Woonplaats" />
                </div>
              </div>
            )}
          </div>
          )}

          {/* Payment choice for pickup */}
          {deliveryMethod === 'pickup' && (
            <div className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
              <h3 style={{ fontFamily: "'Cormorant Garamond', serif" }} className="text-xl text-[#2b1712]">Betaalwijze</h3>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { val: 'online' as const, label: 'Online betalen', sub: 'iDEAL' },
                  { val: 'in_store' as const, label: 'Betalen in winkel', sub: 'Bij ophalen' },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => setPaymentChoice(opt.val)}
                    className={`rounded-xl py-3 px-2 text-center border transition-all cursor-pointer ${
                      paymentChoice === opt.val
                        ? 'bg-[#2b1712] text-white border-[#2b1712]'
                        : 'bg-white border-[#e4d6c8] text-[#2b1712] hover:border-[#b2765b]'
                    }`}
                  >
                    <span className="block font-sans text-sm font-medium">{opt.label}</span>
                    <span className={`block font-sans text-[10px] mt-0.5 ${paymentChoice === opt.val ? 'text-white/60' : 'text-[#2b1712]/40'}`}>{opt.sub}</span>
                  </button>
                ))}
              </div>
            </div>
          )}


          {/* Note */}
          <div className="bg-white rounded-2xl p-6 shadow-sm">
            <h3 style={{ fontFamily: "'Cormorant Garamond', serif" }} className="text-xl text-[#2b1712] mb-3">Opmerking (optioneel)</h3>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              aria-label="Opmerking"
              className="w-full px-4 py-3 border border-[#e4d6c8] rounded-lg font-sans text-base text-[#2b1712] focus:outline-none focus:border-[#b2765b] focus:ring-2 focus:ring-[#b2765b]/20 resize-none"
              placeholder="Bijv. een specifieke levertijd..."
            />
          </div>
        </div>

        {/* Right: Summary */}
        <div className="lg:col-span-2">
          <div className="bg-white rounded-2xl p-6 shadow-sm sticky top-28 space-y-5">
            <h3 className="font-serif text-xl text-[#2b1712]">Overzicht</h3>

            <div className="space-y-3">
              {cart.items.map((item) => {
                const link = item.size ? '/bestellen' : '/webshop';
                return (
                  <div key={cartKey(item)} className="flex items-center gap-3">
                    {item.image && (
                      <a href={link} className="flex-shrink-0">
                        <img src={item.image} alt={item.name} className="w-12 h-12 rounded-lg object-cover border border-[#e4d6c8] hover:opacity-80 transition-opacity" />
                      </a>
                    )}
                    <div className="flex-1 min-w-0">
                      <a href={link} className="block">
                        <p className="font-sans text-sm text-[#2b1712] truncate hover:text-[#b2765b] transition-colors">{item.name}{item.size ? ` (${item.size})` : ''}</p>
                      </a>
                      {item.ontvanger && (
                        <p className="font-sans text-[11px] leading-snug text-[#2b1712]/55">Naar {item.ontvanger.naam}, {item.ontvanger.adres}, {item.ontvanger.plaats}, {item.ontvanger.datum.split('-').reverse().join('-')} (+ {formatEuro(item.ontvanger.kosten)})</p>
                      )}
                      {item.kaartje && <p className="font-sans text-[11px] leading-snug text-[#2b1712]/55">Kaartje: "{item.kaartje}" (+ € 1,50)</p>}
                      <div className="flex items-center gap-2 mt-1">
                        <button type="button" onClick={() => setCart(updateQuantity(cartKey(item), item.quantity - 1, true))}
                          className="w-6 h-6 rounded-md border border-[#e4d6c8] text-[#2b1712]/50 hover:border-[#b2765b] hover:text-[#b2765b] transition-colors flex items-center justify-center text-xs font-bold" aria-label={`Eén ${item.name} minder`}>&minus;</button>
                        <span className="font-sans text-xs text-[#2b1712] w-4 text-center">{item.quantity}</span>
                        <button type="button" onClick={() => setCart(updateQuantity(cartKey(item), item.quantity + 1, true))}
                          className="w-6 h-6 rounded-md border border-[#e4d6c8] text-[#2b1712]/50 hover:border-[#b2765b] hover:text-[#b2765b] transition-colors flex items-center justify-center text-xs font-bold" aria-label={`Eén ${item.name} meer`}>+</button>
                        <button type="button" onClick={() => setCart(removeFromCart(cartKey(item), true))}
                          className="ml-1 text-[#2b1712]/25 hover:text-red-500 transition-colors" title="Verwijderen" aria-label={`${item.name} verwijderen`}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                        </button>
                      </div>
                    </div>
                    <span className="font-sans text-sm font-medium text-[#2b1712] flex-shrink-0">{formatEuro(item.price * item.quantity + regelExtra(item))}</span>
                  </div>
                );
              })}
            </div>

            <div className="border-t border-[#e4d6c8] pt-4 space-y-2">
              <div className="flex justify-between font-sans text-sm text-[#2b1712]/60">
                <span>Subtotaal</span>
                <span>{formatEuro(subtotal)}</span>
              </div>
              {deliveryCost > 0 && (
                <div className="flex justify-between font-sans text-sm text-[#2b1712]/60">
                  <span>Bezorgkosten</span>
                  <span>{formatEuro(deliveryCost)}</span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-[#e4d6c8]">
                <span className="font-sans text-sm font-semibold text-[#2b1712]">Totaal</span>
                <span className="font-serif text-2xl text-[#2b1712]">{formatEuro(total)}</span>
              </div>
              <p className="text-right text-[10px] text-[#2b1712]/35 font-sans">Inclusief btw</p>
            </div>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                required
                checked={acceptTerms}
                onChange={(e) => setAcceptTerms(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#b2765b] cursor-pointer flex-shrink-0"
              />
              <span className="font-sans text-xs text-[#2b1712]/70 leading-snug">
                Ik ga akkoord met de{' '}
                <a href="/algemene-voorwaarden" target="_blank" className="underline hover:text-[#b2765b]">algemene voorwaarden</a>
                {' '}en heb de{' '}
                <a href="/privacy" target="_blank" className="underline hover:text-[#b2765b]">privacyverklaring</a>
                {' '}gelezen.
              </span>
            </label>

            {error && <p className="text-red-500 text-sm font-sans">{error}</p>}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-4 bg-[#b2765b] text-white font-sans text-sm tracking-widest uppercase rounded-xl hover:bg-[#8f5a42] transition-colors disabled:opacity-50"
            >
              {loading ? 'Even geduld...' : isInStore ? 'Bestelling plaatsen' : 'Betalen met iDEAL'}
            </button>

            <p className="text-center text-[10px] text-[#2b1712]/30 font-sans">
              {isInStore ? 'Je betaalt bij het ophalen in de winkel' : 'Je wordt doorgestuurd naar Mollie voor veilige betaling'}
            </p>
          </div>
        </div>
      </div>
    </form>
  );
}

const MONTHS_NL = ['Januari', 'Februari', 'Maart', 'April', 'Mei', 'Juni', 'Juli', 'Augustus', 'September', 'Oktober', 'November', 'December'];
const DAYS_NL = ['Ma', 'Di', 'Wo', 'Do', 'Vr', 'Za', 'Zo'];

function DatePicker({ label, value, onChange, minDate, closedDays = [], required }: {
  label: string; value: string; onChange: (v: string) => void; minDate: string; closedDays?: number[]; required?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const today = new Date();
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());

  const min = new Date(minDate + 'T00:00:00');

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  // Monday = 0
  const firstDayRaw = new Date(viewYear, viewMonth, 1).getDay();
  const startOffset = firstDayRaw === 0 ? 6 : firstDayRaw - 1;

  const prevMonth = () => {
    if (viewMonth === 0) { setViewMonth(11); setViewYear(viewYear - 1); }
    else setViewMonth(viewMonth - 1);
  };
  const nextMonth = () => {
    if (viewMonth === 11) { setViewMonth(0); setViewYear(viewYear + 1); }
    else setViewMonth(viewMonth + 1);
  };

  const selectDate = (day: number) => {
    const m = String(viewMonth + 1).padStart(2, '0');
    const d = String(day).padStart(2, '0');
    onChange(`${viewYear}-${m}-${d}`);
    setOpen(false);
  };

  const isDisabled = (day: number) => {
    const date = new Date(viewYear, viewMonth, day);
    return date < min || closedDays.includes((date.getDay() + 6) % 7);
  };

  const isSelected = (day: number) => {
    if (!value) return false;
    const m = String(viewMonth + 1).padStart(2, '0');
    const d = String(day).padStart(2, '0');
    return value === `${viewYear}-${m}-${d}`;
  };

  const isToday = (day: number) => {
    return viewYear === today.getFullYear() && viewMonth === today.getMonth() && day === today.getDate();
  };

  const formatDisplay = (v: string) => {
    if (!v) return '';
    const [y, m, d] = v.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    const dayName = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'][date.getDay()];
    return `${dayName} ${d} ${MONTHS_NL[m - 1].toLowerCase()} ${y}`;
  };

  // Can we go to previous month?
  const canGoPrev = viewYear > min.getFullYear() || (viewYear === min.getFullYear() && viewMonth > min.getMonth());

  return (
    <div className="relative">
      <label className="block text-[11px] uppercase tracking-widest text-[#2b1712]/40 font-semibold mb-1.5 font-sans">{label}</label>
      {/* Hidden native input for form validation */}
      <input type="date" value={value} required={required} min={minDate} tabIndex={-1}
        className="absolute opacity-0 w-0 h-0 pointer-events-none" onChange={() => {}} />
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={`w-full px-4 py-3 border rounded-lg font-sans text-sm text-left transition-all flex items-center justify-between ${
          open ? 'border-[#b2765b] ring-2 ring-[#b2765b]/20' : 'border-[#e4d6c8]'
        } ${value ? 'text-[#2b1712]' : 'text-[#2b1712]/40'}`}
      >
        <span>{value ? formatDisplay(value) : 'Kies een datum'}</span>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-[#2b1712]/30">
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
        </svg>
      </button>

      {open && (
        <div className="absolute z-50 mt-2 w-full bg-white rounded-2xl shadow-xl border border-[#e4d6c8] p-4 space-y-3">
          {/* Month navigation */}
          <div className="flex items-center justify-between">
            <button type="button" onClick={prevMonth} disabled={!canGoPrev}
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${canGoPrev ? 'hover:bg-[#f0e5da] text-[#2b1712]/60' : 'text-[#2b1712]/10 cursor-not-allowed'}`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
            </button>
            <span style={{ fontFamily: "'Cormorant Garamond', serif" }} className="text-lg text-[#2b1712] font-medium">
              {MONTHS_NL[viewMonth]} {viewYear}
            </span>
            <button type="button" onClick={nextMonth}
              className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-[#f0e5da] text-[#2b1712]/60 transition-colors">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
            </button>
          </div>

          {/* Day headers */}
          <div className="grid grid-cols-7 gap-0.5">
            {DAYS_NL.map((d) => (
              <div key={d} className="text-center text-[10px] uppercase tracking-wider text-[#2b1712]/30 font-semibold font-sans py-1">{d}</div>
            ))}

            {/* Empty cells for offset */}
            {Array.from({ length: startOffset }).map((_, i) => (
              <div key={`empty-${i}`} />
            ))}

            {/* Day cells */}
            {Array.from({ length: daysInMonth }).map((_, i) => {
              const day = i + 1;
              const disabled = isDisabled(day);
              const selected = isSelected(day);
              const todayMark = isToday(day);

              return (
                <button
                  key={day}
                  type="button"
                  disabled={disabled}
                  onClick={() => selectDate(day)}
                  className={`w-full aspect-square rounded-lg font-sans text-sm flex items-center justify-center transition-all ${
                    selected
                      ? 'bg-[#b2765b] text-white font-medium shadow-sm'
                      : disabled
                        ? 'text-[#2b1712]/15 cursor-not-allowed'
                        : todayMark
                          ? 'bg-[#f0e5da] text-[#2b1712] font-medium hover:bg-[#b2765b]/20'
                          : 'text-[#2b1712]/70 hover:bg-[#f0e5da] hover:text-[#2b1712]'
                  }`}
                >
                  {day}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Click outside to close */}
      {open && <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />}
    </div>
  );
}

function Input({
  label, value, onChange, required, type = 'text', placeholder, min, autoComplete,
}: {
  label: string; value: string; onChange: (v: string) => void;
  required?: boolean; type?: string; placeholder?: string; min?: string; autoComplete?: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-[11px] uppercase tracking-widest text-[#2b1712]/70 font-semibold mb-1.5 font-sans">{label}</label>
      <input
        id={id}
        autoComplete={autoComplete}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        placeholder={placeholder}
        min={min}
        className="w-full px-4 py-3 border border-[#e4d6c8] rounded-lg text-[#2b1712] font-sans text-base focus:outline-none focus:border-[#b2765b] focus:ring-2 focus:ring-[#b2765b]/20"
      />
    </div>
  );
}
