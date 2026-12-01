/**
 * SQL uitvoeren vanuit het portaal (DF-ADR-024).
 *
 * Het portaal meldt zich bij Trino als de dienstgebruiker `portaal` (wachtwoord),
 * en voert de query uit namens de ingelogde persoon (kop X-Trino-User). Trino
 * past dan diens eigen regels toe: dezelfde tabellen en gemaskeerde kolommen als
 * in DBeaver, en de query komt op diens naam onder Datavragen (DF-ADR-016).
 * Mag het portaal namens iemand optreden? Dat staat in de regels die het portaal
 * zelf schrijft (impersonation, zie trinoregels.ts). Zelf leest `portaal` niets.
 *
 * Het protocol is dat van elke Trino-client: POST /v1/statement, dan de nextUri
 * volgen tot die er niet meer is. Bij MAX_RIJEN rijen of MAX_DUUR stopt het
 * portaal en breekt het de query in Trino af.
 */

export const DIENSTGEBRUIKER = "portaal";
export const MAX_RIJEN = 1000;
export const MAX_DUUR = 120_000;
export const MAX_SQL = 50_000;

export interface TrinoQueryInstelling {
  /** Het openbare adres (https://trino.<domein>), zoals OpenMetadata: Trino vraagt HTTPS bij een wachtwoord. */
  url: string;
  wachtwoord: string;
}

export interface Uitkomst {
  queryId: string | null;
  kolommen: { naam: string; type: string }[];
  rijen: unknown[][];
  afgekapt: boolean;
  duurMs: number;
  fout: { melding: string; soort: string | null } | null;
}

type Fetch = typeof fetch;

interface Antwoord {
  id?: string;
  nextUri?: string;
  columns?: { name: string; type: string }[];
  data?: unknown[][];
  error?: { message?: string; errorName?: string; errorType?: string };
}

export class TrinoQuery {
  constructor(private c: TrinoQueryInstelling, private haal: Fetch = fetch, private klok: () => number = Date.now) {}

  private koppen(email: string): Record<string, string> {
    return {
      Authorization: `Basic ${Buffer.from(`${DIENSTGEBRUIKER}:${this.c.wachtwoord}`).toString("base64")}`,
      "X-Trino-User": email,
      "X-Trino-Source": "portaal",
      "X-Trino-Catalog": "lakehouse",
    };
  }

  private async vraag(url: string, init: RequestInit): Promise<Antwoord> {
    // 502, 503 en 504 betekenen bij Trino: probeer het zo nog eens.
    for (let poging = 0; ; poging++) {
      const r = await this.haal(url, init);
      if ([502, 503, 504].includes(r.status) && poging < 5) {
        await new Promise((ok) => setTimeout(ok, 200 * (poging + 1)));
        continue;
      }
      const tekst = await r.text();
      if (!r.ok) {
        const melding = r.status === 401 ? "Trino weigert het portaal (wachtwoord van de dienstgebruiker)."
          : r.status === 403 ? (tekst.trim() || "Trino staat niet toe dat het portaal namens jou een query uitvoert.")
          : `Trino antwoordde ${r.status}: ${tekst.slice(0, 300)}`;
        return { error: { message: melding, errorName: `HTTP_${r.status}` } };
      }
      return JSON.parse(tekst) as Antwoord;
    }
  }

  async voerUit(email: string, sql: string, maxRijen = MAX_RIJEN): Promise<Uitkomst> {
    const begin = this.klok();
    const koppen = this.koppen(email);
    const uit: Uitkomst = { queryId: null, kolommen: [], rijen: [], afgekapt: false, duurMs: 0, fout: null };
    let a = await this.vraag(`${this.c.url}/v1/statement`, { method: "POST", headers: koppen, body: sql });
    for (;;) {
      uit.queryId ??= a.id ?? null;
      if (a.columns && !uit.kolommen.length) uit.kolommen = a.columns.map((k) => ({ naam: k.name, type: k.type }));
      for (const rij of a.data ?? []) {
        if (uit.rijen.length >= maxRijen) { uit.afgekapt = true; break; }
        uit.rijen.push(rij);
      }
      if (a.error) {
        uit.fout = { melding: a.error.message ?? "Onbekende fout", soort: a.error.errorName ?? null };
        break;
      }
      if (!a.nextUri) break;
      if (uit.afgekapt || this.klok() - begin > MAX_DUUR) {
        if (!uit.afgekapt) uit.fout = { melding: `De query liep langer dan ${MAX_DUUR / 1000} seconden en is afgebroken.`, soort: "TE_LANG" };
        await this.haal(a.nextUri, { method: "DELETE", headers: koppen }).catch(() => undefined);
        break;
      }
      a = await this.vraag(a.nextUri, { method: "GET", headers: koppen });
    }
    uit.duurMs = this.klok() - begin;
    return uit;
  }
}
