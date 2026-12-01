import { api } from "../api";

export interface MijnTabel {
  catalog: string; schema: string; tabel: string; volledig: string;
  kolommen: { naam: string; type: string; gemaskeerd: boolean }[];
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

/** Een eerste query: de kolommen bij naam (zonder WKB-geometrie), hoogstens 100 rijen. */
export function eersteQuery(t: MijnTabel | null, volledig: string): string {
  const kol = t?.kolommen.filter((k) => !/^(varbinary|geometry)/.test(k.type)).map((k) => k.naam) ?? [];
  return `SELECT ${kol.length ? `\n  ${kol.join(",\n  ")}\n` : "* "}FROM ${volledig}\nLIMIT 100`;
}
