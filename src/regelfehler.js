// Ein Verstoß gegen die Regeln. Der Text geht an den Spieler, darf also nie Karten oder Token enthalten.
export class Regelfehler extends Error {}
export const verbiete = (text) => { throw new Regelfehler(text); };
