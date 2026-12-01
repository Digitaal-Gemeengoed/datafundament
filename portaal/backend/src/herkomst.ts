/**
 * De herkomst: van bron via ingestie en transformatie naar dataproduct (DF-ADR-025).
 *
 * De stappen en hun samenhang komen uit Dagster (de assets en hun afhankelijkheden:
 * wat er echt draait). Per stap komt de uitleg uit de code zelf:
 *   - ingestie: de beschrijving die het werk bij het laden schrijft
 *     (orkestratie/beschrijving.py): tabellen, lagen, pseudonimisering, CDC,
 *     schema's en de broncode;
 *   - transformatie: het manifest van dbt: de SQL, kolommen, labels en tests.
 *
 * Tabellen van één bron in één laag worden samen één stap; een model van dbt is
 * een eigen stap.
 */
import type { Asset } from "./koppelingen.js";

export type Soort = "bron" | "ruw" | "stand" | "geodata" | "uniform" | "dataproduct";
export const KOLOM: Record<Soort, number> = { bron: 0, ruw: 1, stand: 2, geodata: 2, uniform: 3, dataproduct: 4 };

export interface ModelInfo {
  naam: string;
  plek: string;
  materialisatie: string | null;
  bestand: string | null;
  sql: string | null;
  kolommen: { naam: string; omschrijving: string | null; privacy: string | null; tests: string[] }[];
  tests: string[];
}
export interface Stap {
  id: string;
  soort: Soort;
  kolom: number;
  naam: string;
  omschrijving: string | null;
  bron: string | null;
  tabellen: { naam: string; laatst: number | null }[];
  laatst: number | null;
  model: ModelInfo | null;
}
export interface Herkomst {
  stappen: Stap[];
  lijnen: { van: string; naar: string }[];
  ingestie: { bronnen: Record<string, unknown>; schemas: unknown[] } | null;
  bestanden: Record<string, string>;
}

/** Bij welke stap een asset hoort. */
export function stapVan(sleutel: string): { id: string; soort: Soort; bron: string | null; naam: string } | null {
  const [a, ...rest] = sleutel.split("/");
  if (!a || !rest.length) return null;
  if (a.startsWith("bron_")) return { id: `bron:${a.slice(5)}`, soort: "bron", bron: a.slice(5), naam: a.slice(5) };
  if (a === "ruw_pdok") return { id: "geodata:pdok", soort: "geodata", bron: "pdok", naam: "ruw_pdok" };
  let m = /^ruw_(.+)_stand$/.exec(a);
  if (m) return { id: `stand:${m[1]}`, soort: "stand", bron: m[1]!, naam: a };
  m = /^ruw_(.+)$/.exec(a);
  if (m) return { id: `ruw:${m[1]}`, soort: "ruw", bron: m[1]!, naam: a };
  if (a === "uniform") return { id: `model:${sleutel}`, soort: "uniform", bron: null, naam: rest.join("/") };
  if (a === "dataproduct" || (a === "dwh" && rest[0] === "dataproduct")) return { id: `model:${sleutel}`, soort: "dataproduct", bron: null, naam: sleutel };
  return null;
}

/** Uit het manifest: per asset-sleutel (zoals Dagster ze noemt) het model met SQL, kolommen en tests. */
export function modellenUitManifest(manifest: any): Map<string, ModelInfo & { omschrijving: string | null }> {
  const nodes: Record<string, any> = manifest?.nodes ?? {};
  const tests = new Map<string, { kolom: string | null; naam: string }[]>();
  for (const n of Object.values(nodes)) {
    if (n.resource_type !== "test") continue;
    const doel = n.attached_node ?? (n.depends_on?.nodes ?? []).find((x: string) => x.startsWith("model."));
    if (!doel) continue;
    const naam = n.test_metadata?.name ?? n.name;
    tests.set(doel, [...(tests.get(doel) ?? []), { kolom: n.column_name ?? n.test_metadata?.kwargs?.column_name ?? null, naam }]);
  }
  const uit = new Map<string, ModelInfo & { omschrijving: string | null }>();
  for (const [id, n] of Object.entries(nodes)) {
    if (n.resource_type !== "model") continue;
    const schema = n.config?.schema ?? n.schema;
    const naam = n.alias ?? n.name;
    const sleutel = n.config?.database === "dwh" ? `dwh/${schema}/${naam}` : `${schema}/${naam}`;
    const t = tests.get(id) ?? [];
    const kolommen = Object.values<any>(n.columns ?? {}).map((c) => ({
      naam: c.name as string,
      omschrijving: (c.description as string) || null,
      privacy: c.meta?.privacy ?? c.config?.meta?.privacy ?? null,
      tests: t.filter((x) => x.kolom?.toLowerCase() === String(c.name).toLowerCase()).map((x) => x.naam),
    }));
    for (const x of t) {
      if (x.kolom && !kolommen.some((k) => k.naam.toLowerCase() === x.kolom!.toLowerCase())) {
        kolommen.push({ naam: x.kolom, omschrijving: null, privacy: null, tests: [x.naam] });
      }
    }
    uit.set(sleutel, {
      naam: n.name,
      plek: n.config?.database === "dwh" ? `dwh.${schema}.${naam}` : `lakehouse.${schema}.${naam}`,
      materialisatie: n.config?.materialized ?? null,
      bestand: n.original_file_path ? `transformatie/${n.original_file_path}` : null,
      sql: n.raw_code ?? null,
      kolommen,
      tests: t.filter((x) => !x.kolom).map((x) => x.naam),
      omschrijving: n.description || null,
    });
  }
  return uit;
}

/** Omschrijvingen van de bronnen in dbt (bronnen.yml), per schema. */
function bronOmschrijvingen(manifest: any): Map<string, string> {
  const uit = new Map<string, string>();
  for (const s of Object.values<any>(manifest?.sources ?? {})) {
    if (s.source_description && !uit.has(s.schema)) uit.set(s.schema, s.source_description);
  }
  return uit;
}

export function bouwHerkomst(assets: Asset[], manifest: any, ingestie: any): Herkomst {
  const modellen = modellenUitManifest(manifest);
  const bronUitleg = bronOmschrijvingen(manifest);
  const stappen = new Map<string, Stap>();
  const lijnen = new Map<string, { van: string; naar: string }>();
  const bronnen = (ingestie?.bronnen ?? {}) as Record<string, { omschrijving?: string }>;

  for (const a of assets) {
    const s = stapVan(a.sleutel);
    if (!s) continue;
    let stap = stappen.get(s.id);
    if (!stap) {
      const model = s.id.startsWith("model:") ? modellen.get(a.sleutel) ?? null : null;
      const omschrijving = model?.omschrijving
        ?? (s.bron && (s.soort === "bron" || s.soort === "geodata") ? bronnen[s.bron]?.omschrijving ?? null : null)
        ?? (s.soort === "stand" || s.soort === "ruw" ? bronUitleg.get(s.naam) ?? null : null)
        ?? a.omschrijving;
      stap = { id: s.id, soort: s.soort, kolom: KOLOM[s.soort], naam: s.naam, omschrijving, bron: s.bron, tabellen: [], laatst: null, model };
      stappen.set(s.id, stap);
    }
    stap.tabellen.push({ naam: a.sleutel.split("/").at(-1)!, laatst: a.laatst });
    if (a.laatst && (!stap.laatst || a.laatst > stap.laatst)) stap.laatst = a.laatst;
    for (const b of a.bovenstrooms) {
      const v = stapVan(b);
      if (v && v.id !== s.id) lijnen.set(`${v.id}>${s.id}`, { van: v.id, naar: s.id });
    }
  }
  const lijst = [...stappen.values()].sort((x, y) => x.kolom - y.kolom || x.naam.localeCompare(y.naam));
  for (const s of lijst) s.tabellen.sort((x, y) => x.naam.localeCompare(y.naam));
  return {
    stappen: lijst,
    lijnen: [...lijnen.values()],
    ingestie: ingestie ? { bronnen: ingestie.bronnen ?? {}, schemas: ingestie.schemas ?? [] } : null,
    bestanden: ingestie?.bestanden ?? {},
  };
}
