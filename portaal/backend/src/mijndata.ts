/**
 * Mijn data: de tabellen die iemand via Trino mag lezen, met hun kolommen, en
 * welke kolommen voor hem gemaskeerd zijn (DF-ADR-024).
 *
 * Welke tabellen en kolommen: Trino zelf, via information_schema, als de persoon
 * (Trino laat alleen zien wat iemand mag). Welke kolommen gemaskeerd zijn: uit
 * dezelfde regels die het portaal aan Trino geeft, met dezelfde volgorde (de
 * eerste regel die past, telt).
 */
import type { Diensten } from "./app.js";
import { RegelSchrijver, bouwRegels, type Parameter } from "./trinoregels.js";

export interface MijnTabel {
  catalog: string;
  schema: string;
  tabel: string;
  volledig: string;
  kolommen: { naam: string; type: string; gemaskeerd: boolean }[];
  /** Voor het opvragen, uit dbt (DF-ADR-026). */
  parameters: Parameter[];
}

interface Regel {
  user?: string; catalog?: string; schema?: string; table?: string;
  privileges?: string[]; columns?: { name: string; mask?: string; allow?: boolean }[];
}

const past = (patroon: string | undefined, waarde: string) => patroon === undefined || new RegExp(`^(?:${patroon})$`).test(waarde);

/** De gemaskeerde kolommen voor deze persoon op deze tabel; null als hij de tabel niet mag lezen. */
export function maskers(regels: { tables?: Regel[] }, email: string, catalog: string, schema: string, tabel: string): Set<string> | null {
  for (const r of regels.tables ?? []) {
    if (!past(r.user, email) || !past(r.catalog, catalog) || !past(r.schema, schema) || !past(r.table, tabel)) continue;
    if (!r.privileges?.includes("SELECT")) return null;
    return new Set((r.columns ?? []).filter((k) => k.mask !== undefined).map((k) => k.name.toLowerCase()));
  }
  return null;
}

const CATALOGI = ["lakehouse", "dwh"];
const MAX_KOLOMMEN = 20_000;

export async function mijnData(d: Diensten, email: string): Promise<MijnTabel[]> {
  if (!d.query) return [];
  const r = d.config.trinoRegels;
  const tabellen = r ? await new RegelSchrijver(d.pool, r.pad, r.manifest, d.nu).tabellen() : null;
  const regels = (await bouwRegels(d.pool, d.nu(), tabellen)) as { tables?: Regel[] };
  const uit = new Map<string, MijnTabel>();
  for (const catalog of CATALOGI) {
    const u = await d.query.voerUit(email,
      `SELECT table_schema, table_name, column_name, data_type FROM ${catalog}.information_schema.columns
        WHERE table_schema <> 'information_schema' ORDER BY table_schema, table_name, ordinal_position`, MAX_KOLOMMEN);
    if (u.fout) continue; // geen toegang tot deze catalogus, of hij is er niet
    for (const [schema, tabel, kolom, type] of u.rijen as string[][]) {
      const volledig = `${catalog}.${schema}.${tabel}`;
      let t = uit.get(volledig);
      if (!t) {
        const def = tabellen?.get(catalog === "dwh" ? `dwh/${schema}/${tabel}` : `${schema}/${tabel}`);
        uit.set(volledig, t = { catalog, schema, tabel, volledig, kolommen: [], parameters: def?.parameters ?? [] });
      }
      const m = maskers(regels, email, catalog, schema, tabel);
      t.kolommen.push({ naam: kolom, type, gemaskeerd: m?.has(kolom.toLowerCase()) ?? false });
    }
  }
  return [...uit.values()];
}
