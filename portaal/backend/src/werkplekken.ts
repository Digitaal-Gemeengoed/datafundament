/**
 * Werkplekken van de Werkplaats (DF-ADR-029).
 *
 * Het portaal heeft geen toegang tot Docker en krijgt die ook niet: wie Docker kan
 * bedienen, is root op de server. Daarom twee bestanden in de gedeelde map:
 *
 * - werkplekken-gewenst.txt (schrijft het portaal): per regel "e-mail aan|uit|weg";
 * - werkplekken-stand.json (schrijft de beheerdienst op de server, server/werkplaats.sh
 *   via systemd): welke containers er zijn, of ze draaien, de laatste activiteit en
 *   het geheugen.
 *
 * De beheerdienst reageert op een wijziging van het eerste bestand en werkt het
 * tweede elke minuut bij. Activiteit is de hartslag van code-server: die slaat zolang
 * er een verbinding open is (een open tabblad telt dus mee).
 */
import { readFile, rename, writeFile } from "node:fs/promises";
import type pg from "pg";

export type Gewenst = "aan" | "uit" | "weg";
export type Toestand = "geen" | "actief" | "inactief" | "gestopt" | "starten" | "stoppen" | "verwijderen" | "geen-recht" | "limiet" | "onbekend";

export interface StandRegel {
  email: string; naam: string; container: string; gestart: string | null;
  /** Unix-tijd (seconden) van de laatste hartslag van code-server; null: nog niet gebruikt. */
  activiteit: number | null; geheugen: string | null; opmerking: string | null;
}
export interface Stand { bijgewerkt: number; max: number; werkplekken: StandRegel[]; verwijderd: string[] }

export async function leesStand(pad: string): Promise<Stand | null> {
  try {
    const s = JSON.parse(await readFile(pad, "utf8")) as Partial<Stand>;
    if (typeof s.bijgewerkt !== "number") return null;
    return { bijgewerkt: s.bijgewerkt, max: Number(s.max ?? 0), werkplekken: Array.isArray(s.werkplekken) ? s.werkplekken : [], verwijderd: Array.isArray(s.verwijderd) ? s.verwijderd : [] };
  } catch {
    return null;
  }
}

/** Ouder dan dit: de beheerdienst op de server draait niet (of hapert). */
export const STAND_OUD_NA = 3 * 60;

/** Wat de beheerder ziet: uit wat gewenst is en wat de server meldt. */
export function toestand(gewenst: Gewenst | null, s: StandRegel | null, standBijgewerkt: number | null, nuSec: number, inactiefNaSec: number): Toestand {
  if (!gewenst) return "geen";
  if (gewenst === "weg") return "verwijderen";
  if (standBijgewerkt === null) return "onbekend";
  const draait = s?.container === "running";
  if (s?.opmerking === "geen-recht") return draait ? "stoppen" : "geen-recht";
  if (s?.opmerking === "limiet") return "limiet";
  if (gewenst === "uit") return draait ? "stoppen" : "gestopt";
  if (!draait) return "starten";
  return s?.activiteit && nuSec - s.activiteit < inactiefNaSec ? "actief" : "inactief";
}

/** Schrijft werkplekken-gewenst.txt, alleen als er iets veranderd is (de server reageert op elke wijziging). */
export async function schrijfGewenst(pool: pg.Pool, pad: string): Promise<boolean> {
  const r = await pool.query(`SELECT a.email, w.gewenst FROM werkplekken w JOIN accounts a ON a.id = w.account ORDER BY a.email`);
  const tekst = "# Gemaakt door het portaal (DF-ADR-029): e-mail aan|uit|weg\n" + r.rows.map((x) => `${x.email} ${x.gewenst}\n`).join("");
  const nu = await readFile(pad, "utf8").catch(() => null);
  if (nu === tekst) return false;
  await writeFile(`${pad}.nieuw`, tekst, { mode: 0o644 });
  await rename(`${pad}.nieuw`, pad);
  return true;
}

/** Wat de server heeft weggegooid, mag ook uit de tabel. */
export async function ruimOp(pool: pg.Pool, stand: Stand | null): Promise<number> {
  if (!stand?.verwijderd.length) return 0;
  const r = await pool.query(
    `DELETE FROM werkplekken w USING accounts a WHERE a.id = w.account AND w.gewenst = 'weg' AND a.email = ANY ($1::text[])`, [stand.verwijderd]);
  return r.rowCount ?? 0;
}
