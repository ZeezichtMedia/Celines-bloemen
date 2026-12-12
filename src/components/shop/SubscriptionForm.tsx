import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

interface Plan {
  type: 'fresh' | 'artificial';
  size: string;
  frequency: string;
  price: string;
  priceNum: number;
  label: string;
}

type Zone = { id: number; name: string; cost: string };
const euro = (n: number) => `€ ${n.toFixed(2).replace('.', ',')}`;

export default function SubscriptionForm() {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [zones, setZones] = useState<Zone[]>([]);
  const [zoneId, setZoneId] = useState<number | null>(null);
  const [postalCode, setPostalCode] = useState('');
  const [colorPref, setColorPref] = useState('');
  const [note, setNote] = useState('');
  const [vase, setVase] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [zakelijk, setZakelijk] = useState(false);
  const [bedrijfNaam, setBedrijfNaam] = useState('');
  const [bedrijfBtw, setBedrijfBtw] = useState('');
  const [bedrijfAdres, setBedrijfAdres] = useState('');

  // Bezorgplaatsen en -kosten, dezelfde als bij een los boeket
  useEffect(() => {
    fetch('/api/delivery-zones').then((r) => r.json()).then((data: Zone[]) => setZones(data)).catch(() => {});
  }, []);

  const zone = zones.find((z) => z.id === zoneId);
  const bezorging = zone ? Number(zone.cost) : null;
  const totaal = plan && bezorging != null ? Math.round((plan.priceNum + bezorging) * 100) / 100 : null;

  if (typeof window !== 'undefined') {
    (window as any).__openSubscription = (p: Plan) => {
      setPlan(p);
      setError('');
    };
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!plan) return;
    if (!zone) { setError('Kies je plaats'); return; }
    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer: { name, email, phone, note },
          plan: {
            type: plan.type,
            size: plan.size,
            frequency: plan.frequency,
            colorPreference: colorPref,
            vaseIncluded: vase,
          },
          delivery: { address, city: zone.name, postalCode, zoneId: zone.id },
          acceptTerms,
          bedrijf: zakelijk && bedrijfNaam.trim()
            ? { naam: bedrijfNaam.trim(), btwNummer: bedrijfBtw.trim() || null, adres: bedrijfAdres.trim() || null }
            : null,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || data.error || 'Er ging iets mis');
        return;
      }

      window.location.href = data.paymentUrl;
    } catch {
      setError('Kan geen verbinding maken. Probeer het opnieuw.');
    } finally {
      setLoading(false);
    }
  };

  if (!plan) return null;

  const freqLabels: Record<string, string> = {
    weekly: 'Wekelijks', biweekly: 'Per 2 weken', triweekly: 'Per 3 weken', monthly: 'Per maand',
    quarterly: 'Per kwartaal', biannual: 'Per halfjaar', yearly: 'Per jaar',
  };

  return createPortal(
    <>
      <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[200]" onClick={() => setPlan(null)} />
      <div className="fixed inset-0 z-[201] flex items-center justify-center p-4 pointer-events-none">
        <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl pointer-events-auto overflow-y-auto max-h-[95vh] sub-slide-in">

          <div className="flex items-start justify-between p-5 pb-0">
            <div>
              <span className="font-sans text-[10px] tracking-[0.2em] uppercase text-[#b2765b] font-bold">Abonnement</span>
              <h2 style={{ fontFamily: "'Cormorant Garamond', serif" }} className="text-2xl text-[#2b1712] leading-tight mt-1">{plan.label}</h2>
            </div>
            <button onClick={() => setPlan(null)} className="text-[#2b1712]/30 hover:text-[#2b1712] transition-colors w-10 h-10 flex items-center justify-center rounded-full hover:bg-[#2b1712]/5" aria-label="Sluiten">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
            </button>
          </div>

          <div className="mx-5 mt-4 p-4 bg-[#f0e5da] rounded-xl flex items-center justify-between">
            <div>
              <span className="font-sans text-sm text-[#2b1712]">{plan.type === 'fresh' ? 'Verse bloemen' : 'Kunstbloemen'}, {plan.size}</span>
              <span className="block font-sans text-xs text-[#2b1712]/50 mt-0.5">{freqLabels[plan.frequency] || plan.frequency}{vase ? ' · in vaas' : ''}</span>
            </div>
            <div className="text-right">
              <span style={{ fontFamily: "'Cormorant Garamond', serif" }} className="text-2xl text-[#2b1712]">{plan.price}</span>
              <span className="block font-sans text-xs text-[#2b1712]/50 mt-0.5">{zone ? `+ ${euro(bezorging!)} bezorging` : '+ bezorging'}</span>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input label="Naam" value={name} onChange={setName} required placeholder="Sophie Jansen" />
              <Input label="E-mail" value={email} onChange={setEmail} required type="email" placeholder="sophie@email.nl" />
            </div>
            <Input label="Telefoon" value={phone} onChange={setPhone} placeholder="+31 6 ..." />

            <div className="pt-3 border-t border-[#e4d6c8] space-y-3">
              <h3 className="font-sans text-[11px] tracking-widest uppercase text-[#2b1712]/40 font-semibold">Bezorgadres</h3>
              <Input label="Straat + huisnummer" value={address} onChange={setAddress} required placeholder="Langstraat 81" />
              <Input label="Postcode" value={postalCode} onChange={setPostalCode} required placeholder="4341 ED" />
              <div role="radiogroup" aria-label="Plaats">
                <span className="block text-[11px] uppercase tracking-widest text-[#2b1712]/40 font-semibold mb-1.5 font-sans">Plaats</span>
                <div className="grid grid-cols-2 gap-2">
                  {zones.map((z) => {
                    const gekozen = z.id === zoneId;
                    return (
                      <button key={z.id} type="button" role="radio" aria-checked={gekozen} onClick={() => { setZoneId(z.id); setError(''); }}
                        className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg border text-left font-sans text-sm transition-colors ${gekozen ? 'border-[#2b1712] bg-[#2b1712] text-white' : 'border-[#e4d6c8] text-[#2b1712]/80 hover:border-[#b2765b]'}`}>
                        <span className="leading-tight">{z.name}</span>
                        <span className={`shrink-0 text-xs tabular-nums ${gekozen ? 'text-white/70' : 'text-[#2b1712]/45'}`}>+ {euro(Number(z.cost))}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <p className="font-sans text-xs text-[#2b1712]/50 leading-relaxed">
                Ik bezorg in de plaatsen uit de lijst. Woon je ergens anders? <a href="/contact" className="underline hover:text-[#b2765b]">Stuur me een berichtje</a>, dan kijken we samen wat kan.
              </p>
            </div>

            <div className="pt-3 border-t border-[#e4d6c8] space-y-3">
              <label className="flex items-start gap-3 p-3.5 rounded-xl border border-[#e4d6c8] hover:border-[#b2765b] cursor-pointer transition-colors">
                <input
                  type="checkbox"
                  checked={vase}
                  onChange={(e) => setVase(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#b2765b] cursor-pointer"
                />
                <span className="font-sans text-sm text-[#2b1712] leading-snug">
                  Lever het boeket in een vaas
                  <span className="block text-xs text-[#2b1712]/50 mt-0.5">Bij de volgende levering ruil ik de vaas weer om.</span>
                </span>
              </label>
              <label className="flex items-start gap-3 p-3.5 rounded-xl border border-[#e4d6c8] hover:border-[#b2765b] cursor-pointer transition-colors">
                <input
                  type="checkbox"
                  checked={zakelijk}
                  onChange={(e) => setZakelijk(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#b2765b] cursor-pointer"
                />
                <span className="font-sans text-sm text-[#2b1712] leading-snug">
                  Factuur op naam van een bedrijf
                  <span className="block text-xs text-[#2b1712]/50 mt-0.5">Bij elke levering krijg je een factuur met btw.</span>
                </span>
              </label>
              {zakelijk && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input label="Bedrijfsnaam" value={bedrijfNaam} onChange={setBedrijfNaam} required placeholder="Naam van je bedrijf" />
                    <Input label="Btw-nummer (optioneel)" value={bedrijfBtw} onChange={setBedrijfBtw} placeholder="NL123456789B01" />
                  </div>
                  <Input label="Factuuradres (als het anders is dan het bezorgadres)" value={bedrijfAdres} onChange={setBedrijfAdres} placeholder="Straat 1, 1234 AB Plaats" />
                </div>
              )}
              <Input label="Kleurvoorkeur (optioneel)" value={colorPref} onChange={setColorPref} placeholder="Bijv. warme tinten, pastel, geen voorkeur..." />
              <div>
                <label className="block text-[11px] uppercase tracking-widest text-[#2b1712]/40 font-semibold mb-1.5 font-sans">Opmerking (optioneel)</label>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2}
                  className="w-full px-4 py-2.5 border border-[#e4d6c8] rounded-lg text-[#2b1712] font-sans text-sm focus:outline-none focus:border-[#b2765b] focus:ring-2 focus:ring-[#b2765b]/20 resize-none"
                  placeholder="Bijv. allergieën, voorkeur voor bepaalde bloemen..." />
              </div>
            </div>

            <label className="flex items-start gap-3 cursor-pointer">
              <input type="checkbox" required checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#b2765b] cursor-pointer flex-shrink-0" />
              <span className="font-sans text-xs text-[#2b1712]/70 leading-snug">
                Ik ga akkoord met de <a href="/algemene-voorwaarden" target="_blank" className="underline hover:text-[#b2765b]">algemene voorwaarden</a> en de automatische incasso per levering. Opzeggen kan altijd.
              </span>
            </label>

            {error && <p className="text-red-500 text-sm font-sans">{error}</p>}

            <div className="pt-4 border-t border-[#e4d6c8] flex items-center gap-4">
              <div className="flex-shrink-0">
                <span className="block font-sans text-[10px] text-[#2b1712]/35 uppercase tracking-widest font-semibold">Per levering</span>
                <span style={{ fontFamily: "'Cormorant Garamond', serif" }} className="text-2xl text-[#2b1712] leading-tight">{totaal != null ? euro(totaal) : plan.price}</span>
              </div>
              <button type="submit" disabled={loading}
                className="flex-1 py-4 bg-[#b2765b] text-white font-sans tracking-widest uppercase text-xs rounded-xl hover:bg-[#8f5a42] transition-colors disabled:opacity-50 shadow-lg">
                {loading ? 'Even geduld...' : 'Betalen met iDEAL'}
              </button>
            </div>

            <p className="text-center text-[10px] text-[#2b1712]/30 font-sans leading-relaxed">
              Prijs inclusief btw en bezorging. Na de eerste betaling wordt automatisch een incassomandaat aangemaakt. Je kunt op elk moment pauzeren of stoppen.
            </p>
          </form>
        </div>
      </div>

      <style>{`
        @keyframes sub-slide-in { from { transform: translateY(20px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
        .sub-slide-in { animation: sub-slide-in 0.3s ease-out; }
      `}</style>
    </>,
    document.body
  );
}

function Input({ label, value, onChange, required, type = 'text', placeholder }: {
  label: string; value: string; onChange: (v: string) => void;
  required?: boolean; type?: string; placeholder?: string;
}) {
  return (
    <div>
      <label className="block text-[11px] uppercase tracking-widest text-[#2b1712]/40 font-semibold mb-1.5 font-sans">{label}</label>
      <input type={type} value={value} onChange={(e) => onChange(e.target.value)} required={required} placeholder={placeholder}
        className="w-full px-4 py-2.5 border border-[#e4d6c8] rounded-lg text-[#2b1712] font-sans text-sm focus:outline-none focus:border-[#b2765b] focus:ring-2 focus:ring-[#b2765b]/20" />
    </div>
  );
}