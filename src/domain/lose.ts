import type { Los } from './types';

/**
 * Keine Losaufteilung: Das LV benennt keine Lose („LOS …“ in den obersten Titeln), die Leistung wird als Ganzes
 * gewertet und vergeben. Intern gibt es dann genau ein Los ohne OZ; in Oberfläche und Vermerk erscheint keine Los-Nr.
 */
export const ohneLose = (s: { lose: Los[] }) => s.lose.length === 1 && !s.lose[0].oz;

/** „LOS1: Bezeichnung“ – ohne Losaufteilung nur die Bezeichnung der Leistung. */
export const losTitel = (s: { lose: Los[] }, l: Los, ersatz = '') => (ohneLose(s) ? l.name || ersatz : `${l.nr}: ${l.name}`);

/** „ für LOS1“ – ohne Losaufteilung leer. */
export const fuerLos = (s: { lose: Los[] }, l: Los) => (ohneLose(s) ? '' : ` für ${l.nr}`);
