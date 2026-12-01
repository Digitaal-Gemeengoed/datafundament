import { api } from "../api";
import type { Parameter } from "./parameters";

export interface MijnTabel {
  catalog: string; schema: string; tabel: string; volledig: string;
  kolommen: { naam: string; type: string; gemaskeerd: boolean }[];
  parameters: Parameter[];
}

let bewaard: { tot: number; p: Promise<MijnTabel[]> } | null = null;

/** De tabellen die ik via Trino mag lezen (DF-ADR-024); even bewaard, ook tussen pagina's. */
export function mijnData(opnieuw = false): Promise<MijnTabel[]> {
  if (!bewaard || opnieuw || bewaard.tot < Date.now()) {
    const p = api<{ tabellen: MijnTabel[] }>("GET", "/api/query/tabellen").then((x) => x.tabellen);
    bewaard = { tot: Date.now() + 60_000, p };
    p.catch(() => { bewaard = null; });
  }
  return bewaard.p;
}

/** Een dataproduct zoals in het portaal (dataproduct/x, dwh/dataproduct/x) als naam in Trino. */
export function trinoNaam(dataproduct: string): string {
  const d = dataproduct.split("/");
  return d[0] === "dwh" ? `dwh.${d.slice(1).join(".")}` : `lakehouse.${d.join(".")}`;
}

const VERGELIJKING = new Set(["=", ">=", "<=", ">", "<", "<>"]);

/**
 * Een eerste query: de kolommen bij naam (zonder WKB-geometrie), hoogstens 100 rijen.
 * Met de parameters uit dbt als filter: verplicht gewoon, optioneel met IS NULL (DF-ADR-026).
 */
export function eersteQuery(t: MijnTabel | null, volledig: string): string {
  const kol = t?.kolommen.filter((k) => !/^(varbinary|geometry)/.test(k.type)).map((k) => k.naam) ?? [];
  const filters = (t?.parameters ?? []).map((p) => {
    const op = VERGELIJKING.has(p.vergelijking ?? "") ? p.vergelijking! : "=";
    return p.verplicht ? `${p.kolom} ${op} :${p.naam}` : `(:${p.naam} IS NULL OR ${p.kolom} ${op} :${p.naam})`;
  });
  const waar = filters.length ? `WHERE ${filters.join("\n  AND ")}\n` : "";
  return `SELECT ${kol.length ? `\n  ${kol.join(",\n  ")}\n` : "* "}FROM ${volledig}\n${waar}LIMIT 100`;
}
