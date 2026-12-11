// De factuur als PDF, in de huisstijl van Celine's Bloemen (zelfde opzet als het goedgekeurde voorbeeld).
// Lettertypes en logo zitten in de serverbundel (?inline), zodat het op Vercel zonder losse bestanden werkt.
import PDFDocument from 'pdfkit';
import { siteConfig } from '../config';
import { btwSpecificatie } from './btw';
import type { FactuurData } from './factuur';
import cormorant400 from '../assets/factuur/cormorant-400.ttf?inline';
import cormorant500 from '../assets/factuur/cormorant-500.ttf?inline';
import cormorantItalic from '../assets/factuur/cormorant-italic.ttf?inline';
import jost300 from '../assets/factuur/jost-300.ttf?inline';
import jost400 from '../assets/factuur/jost-400.ttf?inline';
import jost500 from '../assets/factuur/jost-500.ttf?inline';
import logoPng from '../assets/factuur/logo.png?inline';

const buf = (dataUrl: string) => Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');

const KLEUR = {
  base: '#f8f2eb', base2: '#f0e5da', ink: '#2b1712', inkSoft: '#4b3029', muted: '#735a51',
  faint: '#8a7369', koper: '#b2765b', koperDonker: '#8f5a42', lijn: '#e4d6c8', voet: '#e9dccf', voetZacht: '#b59a8b',
};

const MM = 72 / 25.4;
const BREED = 595.28;
const HOOG = 841.89;
const L = 18 * MM;           // linker- en rechtermarge
const R = BREED - L;

export const euroNL = (n: number) =>
  `€ ${n.toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function datumNL(iso: string): string {
  const [j, m, d] = iso.split('-').map(Number);
  const maanden = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
  return `${d} ${maanden[m - 1]} ${j}`;
}
const datumKort = (iso: string) => {
  const [j, m, d] = iso.split('-').map(Number);
  const maanden = ['jan.', 'feb.', 'mrt.', 'apr.', 'mei', 'jun.', 'jul.', 'aug.', 'sep.', 'okt.', 'nov.', 'dec.'];
  return `${d} ${maanden[m - 1]} ${j}`;
};

export function factuurPdf(f: FactuurData): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4', margin: 0, font: buf(jost300) as unknown as string, autoFirstPage: true, // pdfkit neemt ook een buffer, dan laadt hij geen Helvetica van schijf
    info: { Title: `Factuur ${f.nummer}`, Author: siteConfig.name, Subject: `Factuur ${f.nummer}` },
  });
  doc.registerFont('serif', buf(cormorant400));
  doc.registerFont('serif-medium', buf(cormorant500));
  doc.registerFont('serif-italic', buf(cormorantItalic));
  doc.registerFont('sans-light', buf(jost300));
  doc.registerFont('sans', buf(jost400));
  doc.registerFont('sans-medium', buf(jost500));

  const klaar = new Promise<Buffer>((resolve, reject) => {
    const delen: Buffer[] = [];
    doc.on('data', (d: Buffer) => delen.push(d));
    doc.on('end', () => resolve(Buffer.concat(delen)));
    doc.on('error', reject);
  });

  const label = (tekst: string, x: number, y: number, opties: PDFKit.Mixins.TextOptions = {}) =>
    doc.font('sans').fontSize(6.8).fillColor(KLEUR.koper).text(tekst.toUpperCase(), x, y, { characterSpacing: 1.4, lineBreak: false, ...opties });

  // ---------- Kop ----------
  doc.image(buf(logoPng), L - 4, 34, { fit: [92, 92] });
  doc.font('sans').fontSize(7).fillColor(KLEUR.koper)
    .text(f.test ? 'TESTFACTUUR' : 'BETAALD', L, 64, { width: R - L, align: 'right', characterSpacing: 1.6 });
  doc.font('serif').fontSize(40).fillColor(KLEUR.ink).text('Factuur', L, 74, { width: R - L, align: 'right' });
  doc.font('serif-italic').fontSize(13).fillColor(KLEUR.muted).text(`nr. ${f.nummer}`, L, 120, { width: R - L, align: 'right' });

  let y = 150;
  doc.moveTo(L, y).lineTo(R, y).lineWidth(0.85).strokeColor(KLEUR.lijn).stroke();

  // ---------- Van / Aan / Gegevens ----------
  y += 17;
  const kolom = (R - L - 2 * 22) / 3;
  const x1 = L, x2 = L + kolom + 22, x3 = L + 2 * (kolom + 22);
  const a = siteConfig.address;

  const blok = (x: number, kop: string, naam: string, regels: string[], breedte = kolom) => {
    label(kop, x, y);
    doc.font('serif-medium').fontSize(13).fillColor(KLEUR.ink).text(naam, x, y + 13, { width: breedte });
    doc.font('sans-light').fontSize(9).fillColor(KLEUR.inkSoft).text(regels.filter(Boolean).join('\n'), x, doc.y + 1, { width: breedte, lineGap: 2.2 });
    return doc.y;
  };

  const eindVan = blok(x1, 'Van', siteConfig.legalName, [a.street, `${a.postalCode} ${a.city}`, siteConfig.email, siteConfig.phoneDisplay]);
  const k = f.klant;
  const aanRegels = [
    k.bedrijf ? `t.a.v. ${k.naam}` : '',
    ...(k.adres ? k.adres.split('\n') : []),
    k.btwNummer ? `Btw-nr. ${k.btwNummer}` : '',
    !k.adres ? k.email : '',
  ];
  const eindAan = blok(x2, 'Aan', k.bedrijf || k.naam, aanRegels);

  label('Gegevens', x3, y);
  const gegevens: [string, string][] = [
    ['Factuurdatum', datumKort(f.datum)],
    ...(f.bestelling ? [[f.bestellingLabel ?? 'Bestelling', f.bestelling] as [string, string]] : []),
    ...(f.levering ? [['Levering', datumKort(f.levering)] as [string, string]] : []),
    ['KvK', siteConfig.kvk],
    ['Btw-nr.', siteConfig.btw],
  ];
  let gy = y + 16;
  for (const [l, w] of gegevens) {
    doc.font('sans-light').fontSize(9).fillColor(KLEUR.faint).text(l, x3, gy, { lineBreak: false });
    doc.font('sans').fontSize(9).fillColor(KLEUR.ink).text(w, x3, gy, { width: R - x3, align: 'right', lineBreak: false });
    gy += 14.5;
  }
  y = Math.max(eindVan, eindAan, gy) + 28;

  // ---------- Regels ----------
  const kAantal = 330, kPrijs = 398, kBtw = 468, kBedrag = R;
  const omschrijvingBreedte = 250;
  const kopRegels = () => {
    const kop = (t: string, rechts: number, w = 60) =>
      doc.font('sans').fontSize(6.8).fillColor(KLEUR.faint).text(t.toUpperCase(), rechts - w, y, { width: w, align: 'right', characterSpacing: 1.2, lineBreak: false });
    doc.font('sans').fontSize(6.8).fillColor(KLEUR.faint).text('OMSCHRIJVING', L, y, { characterSpacing: 1.2, lineBreak: false });
    kop('Aantal', kAantal); kop('Prijs', kPrijs); kop('Btw', kBtw - 2); kop('Bedrag', kBedrag);
    y += 13;
    doc.moveTo(L, y).lineTo(R, y).lineWidth(0.85).strokeColor(KLEUR.ink).stroke();
  };
  const nieuweBladzijde = () => {
    doc.addPage({ size: 'A4', margin: 0 });
    y = 50;
    kopRegels();
  };
  kopRegels();

  for (const r of f.regels) {
    const hoogteOmschrijving = doc.font('serif-medium').fontSize(12).heightOfString(r.omschrijving, { width: omschrijvingBreedte });
    const hoogteDetail = r.detail ? doc.font('sans-light').fontSize(8.3).heightOfString(r.detail, { width: omschrijvingBreedte }) + 2 : 0;
    const hoogte = Math.max(hoogteOmschrijving + hoogteDetail, 14) + 20;
    if (y + hoogte > HOOG - 120) nieuweBladzijde();

    const ry = y + 10;
    doc.font('serif-medium').fontSize(12).fillColor(KLEUR.ink).text(r.omschrijving, L, ry, { width: omschrijvingBreedte, lineGap: -1 });
    if (r.detail) doc.font('sans-light').fontSize(8.3).fillColor(KLEUR.muted).text(r.detail, L, doc.y + 1, { width: omschrijvingBreedte });

    const getal = (t: string, rechts: number) =>
      doc.font('sans-light').fontSize(9.3).fillColor(KLEUR.inkSoft).text(t, rechts - 70, ry + 2, { width: 70, align: 'right', lineBreak: false });
    getal(String(r.aantal), kAantal);
    getal(euroNL(r.prijs), kPrijs);
    getal(euroNL(r.bedrag), kBedrag);

    // Btw-tarief als zacht label
    doc.font('sans').fontSize(7.2);
    const pw = doc.widthOfString(r.tarief) + 11;
    doc.roundedRect(kBtw - pw, ry + 1, pw, 12.5, 6.25).fillColor(KLEUR.base2).fill();
    doc.fillColor(KLEUR.koperDonker).text(r.tarief, kBtw - pw, ry + 3.6, { width: pw, align: 'center', lineBreak: false });

    y += hoogte;
    doc.moveTo(L, y).lineTo(R, y).lineWidth(0.7).strokeColor(KLEUR.lijn).stroke();
  }
  doc.font('sans-light').fontSize(7.5).fillColor(KLEUR.faint)
    .text('Prijzen en bedragen per regel zijn inclusief btw.', L, y + 6, { lineBreak: false });

  // ---------- Betaald + totalen ----------
  const spec = btwSpecificatie(f.btw);
  const totaalHoogte = 30 + spec.regels.length * 15 + 40;
  if (y + 24 + totaalHoogte > HOOG - 110) { doc.addPage({ size: 'A4', margin: 0 }); y = 40; }
  y += 26;

  const bx = L, bw = 205;
  const betaaldTekst = `${f.betaald.methode} op ${datumNL(f.betaald.datum)}.\n${f.betaald.slot ?? 'Je hoeft niets meer over te maken.'}`;
  const bh = doc.font('sans-light').fontSize(9).heightOfString(betaaldTekst, { width: bw - 34, lineGap: 2.2 }) + 46;
  doc.roundedRect(bx, y, bw, bh, 11).fillColor(KLEUR.base).fill();
  doc.circle(bx + 20, y + 21, 3.1).fillColor(KLEUR.koper).fill();
  doc.font('sans-medium').fontSize(7).fillColor(KLEUR.koperDonker).text('VOLDAAN', bx + 29, y + 17.5, { characterSpacing: 1.5, lineBreak: false });
  doc.font('sans-light').fontSize(9).fillColor(KLEUR.inkSoft).text(betaaldTekst, bx + 17, y + 33, { width: bw - 34, lineGap: 2.2 });

  const tx = 330;
  let ty = y + 2;
  const totaalRegel = (l: string, w: string) => {
    doc.font('sans-light').fontSize(9).fillColor(KLEUR.muted).text(l, tx, ty, { lineBreak: false });
    doc.font('sans-light').fontSize(9).fillColor(KLEUR.inkSoft).text(w, tx, ty, { width: R - tx, align: 'right', lineBreak: false });
    ty += 15;
  };
  totaalRegel('Totaal excl. btw', euroNL(spec.exclusief));
  for (const r of spec.regels) totaalRegel(`Btw ${r.tarief}% over ${euroNL(r.exclusief)}`, euroNL(r.btw));
  ty += 3;
  doc.moveTo(tx, ty).lineTo(R, ty).lineWidth(0.7).strokeColor(KLEUR.lijn).stroke();
  ty += 10;
  doc.font('serif-medium').fontSize(15).fillColor(KLEUR.ink).text('Totaal', tx, ty + 6, { lineBreak: false });
  doc.font('serif-medium').fontSize(24).fillColor(KLEUR.ink).text(euroNL(spec.totaal), tx, ty - 2, { width: R - tx, align: 'right', lineBreak: false });

  // ---------- Slot en voet (op de laatste bladzijde) ----------
  doc.font('serif-italic').fontSize(15).fillColor(KLEUR.koperDonker)
    .text('Dank je wel, en veel plezier met je bloemen.', L, HOOG - 92, { width: R - L, align: 'center', lineBreak: false });
  doc.rect(0, HOOG - 52, BREED, 52).fillColor(KLEUR.ink).fill();
  const voetY = HOOG - 29;
  doc.font('sans-light').fontSize(7.6).fillColor(KLEUR.voet)
    .text(`${siteConfig.legalName}  ·  ${a.street}, ${a.city}  ·  ${siteConfig.url.replace(/^https?:\/\//, '')}`, L, voetY, { lineBreak: false });
  doc.text(`KvK ${siteConfig.kvk}  ·  Btw ${siteConfig.btw}`, L, voetY, { width: R - L, align: 'right', lineBreak: false });

  doc.end();
  return klaar;
}
