/**
 * Mails bij toegang tot data: een nieuwe aanvraag naar wie mag beoordelen, het
 * besluit naar de aanvrager (en bij een groep naar de leden). In de mail staat
 * alleen wat, voor wie en een link; doel en grondslag blijven in het portaal.
 * Een mail die niet lukt, houdt de aanvraag of het besluit niet tegen.
 */
import type pg from "pg";
import { bericht, type Mailer } from "./mail.js";

const naam = (dataproduct: string) => dataproduct.split("/").at(-1) ?? dataproduct;

/** Wie mag beoordelen, behalve de aanvrager en (bij een groep) de leden: die mogen het toch niet. */
export async function beoordelaars(pool: pg.Pool, aanvrager: string, groep: string | null): Promise<string[]> {
  const r = await pool.query(
    `SELECT DISTINCT a.email FROM accounts a JOIN lidmaatschappen l ON l.account = a.id JOIN groepen g ON g.id = l.groep
      WHERE a.status = 'actief' AND NOT a.hoofdaccount AND a.id <> $1
        AND (g.superadmin OR 'toegang.beoordelen' = ANY (g.rechten))
        AND ($2::uuid IS NULL OR NOT EXISTS (SELECT 1 FROM lidmaatschappen m WHERE m.groep = $2 AND m.account = a.id))
      ORDER BY 1`, [aanvrager, groep]);
  return r.rows.map((x) => x.email as string);
}

/** De aanvrager, en bij een groep de actieve leden. */
export async function betrokkenen(pool: pg.Pool, aanvrager: string, groep: string | null): Promise<string[]> {
  const r = await pool.query(
    `SELECT DISTINCT a.email FROM accounts a
      WHERE a.status = 'actief' AND NOT a.hoofdaccount
        AND (a.id = $1 OR ($2::uuid IS NOT NULL AND a.id IN (SELECT account FROM lidmaatschappen WHERE groep = $2)))
      ORDER BY 1`, [aanvrager, groep]);
  return r.rows.map((x) => x.email as string);
}

export async function mailAanvraag(pool: pg.Pool, mailer: Mailer, url: string,
  a: { dataproduct: string; aanvrager: string; aanvragerNaam: string; groep: string | null; groepNaam: string | null }): Promise<void> {
  const aan = await beoordelaars(pool, a.aanvrager, a.groep);
  if (!aan.length) return;
  await mailer.verstuur(bericht(aan, `Datafundament: aanvraag voor ${naam(a.dataproduct)}`, [
    `${a.aanvragerNaam} vraagt toegang tot het dataproduct ${a.dataproduct}${a.groepNaam ? `, voor de groep ${a.groepNaam}` : ""}.`,
    `Beoordelen: ${url}/toegang`,
    "Je krijgt deze mail omdat je in het portaal aanvragen voor toegang tot data mag beoordelen.",
  ]));
}

export async function mailBesluit(pool: pg.Pool, mailer: Mailer, url: string,
  a: { dataproduct: string; aanvrager: string; groep: string | null; groepNaam: string | null; besluit: "toegekend" | "afgewezen"; met: boolean }): Promise<void> {
  const aan = await betrokkenen(pool, a.aanvrager, a.groep);
  if (!aan.length) return;
  const voor = a.groepNaam ? ` voor de groep ${a.groepNaam}` : "";
  const regels = a.besluit === "toegekend"
    ? [
        `De aanvraag voor ${a.dataproduct}${voor} is toegekend, ${a.met ? "met persoonsgegevens" : "met de persoonsgegevens gemaskeerd"}.`,
        "Over ongeveer een minuut kun je het lezen via Trino: in het portaal onder Data → Query, of met DBeaver.",
        `Zo vraag je het op: ${url}/toegang`,
      ]
    : [`De aanvraag voor ${a.dataproduct}${voor} is afgewezen. De toelichting staat in het portaal: ${url}/toegang`];
  await mailer.verstuur(bericht(aan, `Datafundament: ${naam(a.dataproduct)} ${a.besluit}`, regels));
}
