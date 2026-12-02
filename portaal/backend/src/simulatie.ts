/**
 * De stand van de simulatie in de bron (DF-ADR-031).
 *
 * Het portaal leest niet in de bron. Op dfw heeft het een eigen rol, portaal_sim,
 * die alleen de functie sim.stand() mag aanroepen: aantallen en het logboek van de
 * simulatie, met BSN's onleesbaar. Eén verbinding, kort bewaard.
 */
import pg from "pg";

export interface SimStand {
  ingericht: boolean; nu: string; klok?: string; start?: string; eind?: string;
  export?: { bron: string; tot: string }[];
  totalen?: Record<string, number>;
  bouw?: Record<string, number>;
  sinds_start?: Record<string, number>;
  per_dag?: { dag: string; soort: string; n: number }[];
  recent?: { tijdstip: string; soort: string; tekst: string }[];
}

export class Simulatie {
  private pool: pg.Pool;
  private bewaard: { tot: number; stand: SimStand } | null = null;
  constructor(url: string) {
    this.pool = new pg.Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10_000 });
    this.pool.on("error", () => { /* de bron was even weg; de volgende vraag probeert opnieuw */ });
  }

  async stand(): Promise<SimStand> {
    if (this.bewaard && this.bewaard.tot > Date.now()) return this.bewaard.stand;
    const r = await this.pool.query("SELECT sim.stand() AS s");
    const stand = r.rows[0].s as SimStand;
    this.bewaard = { tot: Date.now() + 30_000, stand };
    return stand;
  }

  async sluit(): Promise<void> {
    await this.pool.end();
  }
}

/** Loopt de klok? De timer op dfw draait elk uur om 3 over; ruim twee uur achter = hij staat stil. */
export function toestand(s: SimStand): "niet-ingericht" | "loopt" | "staat-stil" | "klaar" {
  if (!s.ingericht || !s.klok) return "niet-ingericht";
  if (s.eind && Date.parse(s.klok) >= Date.parse(s.eind)) return "klaar";
  return Date.parse(s.nu) - Date.parse(s.klok) > 2.25 * 3600_000 ? "staat-stil" : "loopt";
}
