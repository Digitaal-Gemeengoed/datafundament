/**
 * Wie door de poort mag: de e-mailadressen voor oauth2-proxy (DF-ADR-018).
 *
 * Dagster en de Iceberg-catalogus (Lakekeeper) hebben geen eigen inlog met
 * Keycloak. Caddy vraagt bij elke aanvraag aan oauth2-proxy of de bezoeker via
 * Keycloak is ingelogd en op deze lijst staat. Het portaal schrijft de lijst:
 * actieve accounts met het recht platform.bedienen, of superadmin. oauth2-proxy
 * leest het bestand opnieuw zodra het verandert.
 */
import { rename, writeFile } from "node:fs/promises";
import type pg from "pg";

/**
 * De e-mailadressen van actieve accounts met een recht. Voor de poort telt superadmin
 * mee; voor de Werkplaats niet: een werkplek is een container, die krijgt alleen wie
 * het recht 'ontwikkelen' via een groep heeft (DF-ADR-028).
 */
export async function bouwLijst(pool: pg.Pool, recht = "platform.bedienen", metSuperadmin = true): Promise<string[]> {
  const r = await pool.query(
    `SELECT DISTINCT a.email FROM accounts a JOIN lidmaatschappen l ON l.account = a.id JOIN groepen g ON g.id = l.groep
      WHERE a.status = 'actief' AND NOT a.hoofdaccount AND (($2 AND g.superadmin) OR $1 = ANY (g.rechten))
      ORDER BY 1`, [recht, metSuperadmin]);
  return r.rows.map((x) => x.email as string);
}

export class PoortSchrijver {
  private vorige: string | null = null;
  constructor(private pool: pg.Pool, private pad: string, private recht = "platform.bedienen", private metSuperadmin = true) {}

  async schrijf(): Promise<boolean> {
    const tekst = (await bouwLijst(this.pool, this.recht, this.metSuperadmin)).join("\n") + "\n";
    if (tekst === this.vorige) return false;
    await writeFile(`${this.pad}.nieuw`, tekst, { mode: 0o644 });
    await rename(`${this.pad}.nieuw`, this.pad);
    this.vorige = tekst;
    return true;
  }
}
