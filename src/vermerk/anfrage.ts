import type { Anfrage, AnfrageModus, Los, State } from '../domain/types';
import { engereWahl, getBew, mindestEuro, positionsVergleich, type AufklPos, type Cell } from '../domain/calc';
import { fmtEur, fmtNum, round2 } from '../domain/fmt';

/** E-Mail an den Auftraggeber während der Angebotsprüfung: Ausschluss einzelner Bieter vorab empfehlen und für auffällige Positionen
 *  eine detaillierte Angebotskalkulation nachfordern lassen. Nur Text – ändert weder Wertung noch Vergabevermerk. */

export const leereAnfrage = (): Anfrage => ({ anrede: '', modus: {}, grund: {}, pos: {} });
export const anfrageOf = (s: State, los: Los): Anfrage => ({ ...leereAnfrage(), ...(s.anfrage?.[los.id] ?? {}) });

export const bieterNr = (nr: number) => `Bieter Nr. ${String(nr).padStart(3, '0')}`;

/** Angebote einer Runde, die für die Anfrage in Frage kommen: vollständig bepreist, nicht zurückgezogen/formal ausgeschlossen. */
export const anfrageCells = (cells: Cell[], runde: number) => cells.filter((c) => c.offer.runde === runde && c.complete && !c.offer.status);

const ozSort = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true });

export type AnfrageRolle = 'engere' | 'raus' | 'ausgeschlossen'; // in der engeren Wahl | nicht in der engeren Wahl | in der Wertung ausgeschlossen

export interface AnfrageBieter {
  c: Cell;
  rolle: AnfrageRolle;
  modus: AnfrageModus; // engere Wahl → „nach“, sonst „aus“; „ohne“ = von Hand aus der E-Mail genommen
  vergleich: AufklPos[]; // alle bepreisten Positionen mit Vergleich, nach Auswirkung absteigend (ohne die zum Ausschluss empfohlenen Bieter)
  auto: string[]; // automatisch vorgeschlagene Positionen (auffällig)
  liste: string[]; // Positionen in der E-Mail
  manuell: boolean;
}

/** Stand je Bieter, abgeleitet aus der Wertung: engere Wahl → Kalkulation nachfordern (bei auffälligen Positionen),
 *  nicht in der engeren Wahl oder ausgeschlossen → Ausschluss empfehlen. Diese Bieter zählen nicht zum Vergleich der übrigen. */
export function anfrageBieter(s: State, los: Los, cells: Cell[], runde: number): AnfrageBieter[] {
  const a = anfrageOf(s, los);
  const rc = anfrageCells(cells, runde);
  const min = mindestEuro(cells, runde);
  const hr = Math.min(...cells.map((c) => c.offer.runde));
  const engere = runde === hr ? engereWahl(s, cells).take : rc;
  const rolleOf = (c: Cell): AnfrageRolle => (c.excluded ? 'ausgeschlossen' : engere.includes(c) ? 'engere' : 'raus');
  const aus = rc.filter((c) => rolleOf(c) !== 'engere').map((c) => c.offer.id);
  return rc.map((c) => {
    const rolle = rolleOf(c);
    const vergleich = positionsVergleich(s, los, cells, c, min, aus);
    const auto = vergleich.filter((p) => p.status === 'auffaellig').map((p) => p.oz).sort(ozSort);
    const hand = a.pos[c.offer.id];
    const liste = hand == null ? auto : [...new Set(hand.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean))].sort(ozSort);
    const gespeichert = a.modus[c.offer.id];
    const modus: AnfrageModus = gespeichert === 'ohne' ? 'ohne' : rolle !== 'engere' ? 'aus' : gespeichert === 'nach' || auto.length ? 'nach' : 'ohne';
    return { c, rolle, modus, vergleich, auto, liste, manuell: hand != null };
  });
}

/** Vorschlag für die Begründung der Ausschlussempfehlung: Abstand zum Schätzpreis (nur ohne Schätzpreis zum günstigsten Angebot)
 *  und Ausreißer nach oben. Liegt das Angebot unter dem Schätzpreis, wird der Preis nicht als Grund genannt.
 *  mehrzahl = Text für mehrere Bieter mit demselben Grund („die Angebote … liegen“). */
export function ausschlussAuto(s: State, b: AnfrageBieter, mehrzahl = false): string {
  const { c } = b;
  const hoch = b.vergleich.filter((p) => p.status === 'auffaellig' && p.delta > 0).length >= 3;
  const liegt = mehrzahl ? 'liegen' : 'liegt';
  const preis = c.dKosten != null
    ? (c.dKosten > 0 ? `${c.dKosten > s.project.schwelle ? 'weit ' : ''}über unserem Schätzpreis ${liegt}` : '')
    : c.dMin != null && c.dMin > 0 ? `rund ${fmtNum(c.dMin, 0)} % über dem günstigsten Angebot ${liegt}` : '';
  const ausreisser = `im Vergleich zu den anderen Bietern teilweise extreme Ausreißer nach oben ${mehrzahl ? 'aufweisen' : 'aufweist'}`;
  const subj = mehrzahl ? 'die Angebote' : 'das Angebot';
  if (preis && hoch) return `${subj} ${preis} und ${ausreisser}`;
  if (preis) return `${subj} ${preis}`;
  return hoch ? `${subj} ${ausreisser}` : '';
}

/** Bieter als Aufzählung: „den Bieter Nr. 005 A“ bzw. „die Bieter Nr. 005 A, Nr. 002 B und Nr. 003 C“. */
const bieterListe = (bs: AnfrageBieter[]) => {
  const n = bs.map((b, i) => `${i === 0 ? bieterNr(b.c.offer.nr) : `Nr. ${String(b.c.offer.nr).padStart(3, '0')}`} ${b.c.offer.firma}`);
  return bs.length === 1 ? `den ${n[0]}` : `die ${n.slice(0, -1).join(', ')} und ${n[n.length - 1]}`;
};

/** Positionen eines Bieters als Liste: eine Zeile, bei langen Listen eine Zeile je LV-Titel (OZ ohne letzte Stufe). */
const posZeilen = (liste: string[]): string[] => {
  if (liste.length <= 10) return [`Pos. ${liste.join(', ')}`];
  const titel = new Map<string, string[]>();
  for (const oz of liste) { const t = oz.includes('.') ? oz.slice(0, oz.lastIndexOf('.')) : ''; titel.set(t, [...(titel.get(t) ?? []), oz]); }
  return [...titel.values()].map((z) => `Pos. ${z.join(', ')}`);
};
const eurVz = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : '±'}${fmtEur(Math.abs(x))}`;

export function anfrageText(s: State, los: Los, cells: Cell[], runde: number): string {
  const a = anfrageOf(s, los);
  const bieter = anfrageBieter(s, los, cells, runde);
  const aus = bieter.filter((b) => b.modus === 'aus');
  const nach = bieter.filter((b) => b.modus === 'nach' && b.liste.length);
  const losText = s.lose.length > 1 ? ` für ${los.nr}${los.name ? ` (${los.name})` : ''}` : '';
  const schaetz = Object.keys(s.schaetz ?? {}).length > 0;

  const out = [a.anrede.trim() || 'Sehr geehrte Damen und Herren,', '', `wir befinden uns noch in der Angebotsprüfung${losText}.`];
  // Ausschlussempfehlungen mit gleichem Grund in einem Absatz zusammenfassen; eigener Absatz nur bei anderem Grund
  const gruppen = new Map<string, { art: 'wertung' | 'grund' | 'auto'; text: string; bs: AnfrageBieter[] }>();
  for (const b of aus) {
    const wertung = getBew(s, b.c.offer.id, los.id).ausschluss.trim().replace(/\.$/, '');
    const grund = (a.grund[b.c.offer.id] ?? '').trim().replace(/\.$/, '');
    const g = wertung ? { art: 'wertung' as const, text: wertung } : grund ? { art: 'grund' as const, text: grund } : { art: 'auto' as const, text: ausschlussAuto(s, b) };
    const key = `${g.art}|${g.text.toLowerCase().replace(/\s+/g, ' ')}`;
    const vorh = gruppen.get(key);
    if (vorh) vorh.bs.push(b); else gruppen.set(key, { ...g, bs: [b] });
  }
  for (const g of gruppen.values()) {
    const wen = bieterListe(g.bs);
    if (g.art === 'wertung') out.push('', `Wir empfehlen vorab, ${wen} aufgrund ${g.text} von der weiteren Angebotsprüfung auszuschließen.`);
    else {
      const text = g.art === 'auto' ? (g.bs.length > 1 ? ausschlussAuto(s, g.bs[0], true) : g.text) : g.text;
      out.push('', `Wir empfehlen vorab, ${wen} von der weiteren Angebotsprüfung auszuschließen, da ${text || '[Grund angeben]'}.`);
    }
  }
  if (nach.length) {
    const bezug = schaetz ? 'von unserem LV-Schätzpreis' : 'vom günstigsten Angebot';
    // Auswahlregel nur nennen, wenn die Listen aus ihr folgen (von Hand geänderte Listen können andere Positionen enthalten)
    const regel = nach.some((b) => b.manuell) ? 'deutlich abweichen'
      : `um mehr als ${fmtNum(s.project.abweichung, 0)} % abweichen und sich jeweils mit mindestens ${fmtEur(mindestEuro(cells, runde))} auf die Positionssumme auswirken`;
    out.push('', `Wir bitten, für ${nach.length > 1 ? 'folgende Bieter' : 'folgenden Bieter'} für die jeweils aufgeführten Positionen eine detaillierte Angebotskalkulation nachzufordern, da diese ${bezug} ${regel}. Angegeben ist je Bieter die Summe der Auswirkungen dieser Positionen (Menge × Preisdifferenz) ${schaetz ? 'gegenüber unserem LV' : 'gegenüber dem günstigsten Angebot'}.`);
    for (const b of nach) {
      const byOz = new Map(b.vergleich.map((v) => [v.oz, v]));
      const summe = round2(b.liste.reduce((acc, oz) => acc + (byOz.get(oz)?.delta ?? 0), 0));
      // Positionen ohne eigenen Schätzpreis werden mit dem günstigsten Angebot verglichen – das gehört in den Text
      const ohneSchaetz = schaetz ? b.liste.filter((oz) => { const v = byOz.get(oz); return v?.ref != null && v.refQuelle !== 'schaetz'; }) : [];
      out.push('', `${bieterNr(b.c.offer.nr)} ${b.c.offer.firma}:`, ...posZeilen(b.liste));
      if (ohneSchaetz.length) out.push(`(ohne Schätzpreis, Vergleich zum günstigsten Angebot: Pos. ${ohneSchaetz.join(', ')})`);
      out.push(`Auswirkung gesamt: ${eurVz(summe)}`);
    }
  }
  out.push('', 'Für weitere Rückfragen stehe ich gerne zur Verfügung.', '', 'Mit freundlichen Grüßen');
  if (s.project.unterzeichner.trim()) out.push(s.project.unterzeichner.trim());
  return out.join('\n');
}
