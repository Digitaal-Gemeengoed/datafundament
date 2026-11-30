/**
 * Het datamodel: welke tabellen er per laag zijn, met hun kolommen, en hoe ze
 * naar elkaar verwijzen (DF-ADR-021).
 *
 * De kolommen komen uit Lakekeeper: wat er echt staat. Omschrijvingen, labels
 * voor persoonsgegevens en sleutels komen uit het manifest van dbt
 * (transformatie/models/*.yml). De verwijzingen volgen uit afspraken over namen,
 * zodat een nieuwe bron er zonder extra werk in staat:
 *
 *   - <tabel>_id            → <tabel>.id
 *   - <tabel>_<sleutel>     → <tabel>.<sleutel>   (woonplaats_identificatie, zaak_identificatie)
 *   - <sleutel>             → de tabel waar dat de sleutel is (wozobjectnummer, buurtcode, pl_id)
 *   - pl_id in de BRP       → persoonslijst.id
 *   - *pseudoniem           → persoonslijst.pseudoniem in de BRP (de persoon, over bronnen heen)
 *   - meta.verwijst_naar in dbt, voor wat niet uit de naam volgt (hoofdadres_identificatie)
 *
 * Een sleutel is: id, identificatie, een kolom met een test unique in dbt, of
 * meta.sleutel in dbt. Verwijzingen naar een andere laag staan apart.
 */

export interface Kolom { naam: string; type: string; verplicht: boolean }
export interface ModelKolom extends Kolom { sleutel: boolean; privacy: string | null; omschrijving: string | null }
export interface ModelTabel { naam: string; omschrijving: string | null; kolommen: ModelKolom[] }
export interface Plek { laag: string; tabel: string; kolom: string }
export interface Relatie { van: Plek; naar: Plek }
export interface Laag { laag: string; soort: "bron" | "geodata" | "uniform" | "dataproduct"; tabellen: ModelTabel[]; relaties: Relatie[]; extern: Relatie[] }

/** Welke lagen in het datamodel staan: per bron de stand (de vorm van de bron), en de lagen van dbt. */
export function soortLaag(laag: string): Laag["soort"] | null {
  if (laag === "uniform") return "uniform";
  if (laag === "dataproduct") return "dataproduct";
  if (laag === "ruw_pdok") return "geodata";
  if (/^ruw_[a-z0-9_]+_stand$/.test(laag)) return "bron";
  return null;
}

interface Uitleg { omschrijving: string | null; kolommen: Map<string, { omschrijving: string | null; privacy: string | null; sleutel: boolean; verwijst: string | null }> }

/** Uit het manifest van dbt: per laag.tabel de omschrijvingen, labels en sleutels. */
export function uitlegUitManifest(manifest: any): Map<string, Uitleg> {
  const uit = new Map<string, Uitleg>();
  const neem = (laag: string, tabel: string) => {
    const k = `${laag}.${tabel}`;
    if (!uit.has(k)) uit.set(k, { omschrijving: null, kolommen: new Map() });
    return uit.get(k)!;
  };
  const kolom = (u: Uitleg, naam: string) => {
    const k = naam.toLowerCase();
    if (!u.kolommen.has(k)) u.kolommen.set(k, { omschrijving: null, privacy: null, sleutel: false, verwijst: null });
    return u.kolommen.get(k)!;
  };
  const leesKolommen = (u: Uitleg, kolommen: Record<string, any> | undefined) => {
    for (const c of Object.values(kolommen ?? {})) {
      const meta = { ...(c.meta ?? {}), ...(c.config?.meta ?? {}) };
      const k = kolom(u, c.name);
      k.omschrijving = c.description || k.omschrijving;
      k.privacy = meta.privacy ?? k.privacy;
      k.sleutel = k.sleutel || meta.sleutel === true;
      k.verwijst = meta.verwijst_naar ?? k.verwijst;
    }
  };
  const knopen = new Map<string, { laag: string; tabel: string }>();
  for (const s of Object.values<any>(manifest?.sources ?? {})) {
    const u = neem(s.schema, s.name);
    u.omschrijving = s.description || u.omschrijving;
    leesKolommen(u, s.columns);
    knopen.set(s.unique_id, { laag: s.schema, tabel: s.name });
  }
  for (const n of Object.values<any>(manifest?.nodes ?? {})) {
    if (n.resource_type !== "model" || n.config?.database === "dwh") continue;
    const laag = n.config?.schema ?? n.schema;
    const tabel = n.alias ?? n.name;
    const u = neem(laag, tabel);
    u.omschrijving = n.description || u.omschrijving;
    leesKolommen(u, n.columns);
    knopen.set(n.unique_id, { laag, tabel });
  }
  // Een test unique maakt een kolom tot sleutel; een test relationships is een verwijzing.
  for (const n of Object.values<any>(manifest?.nodes ?? {})) {
    if (n.resource_type !== "test" || !n.column_name) continue;
    const doel = knopen.get(n.attached_node ?? n.depends_on?.nodes?.at(-1));
    if (!doel) continue;
    if (n.test_metadata?.name === "unique") kolom(neem(doel.laag, doel.tabel), n.column_name).sleutel = true;
    if (n.test_metadata?.name === "relationships") {
      const naar = String(n.test_metadata.kwargs?.to ?? "").match(/ref\(['"]([^'"]+)['"]\)/)?.[1];
      const veld = n.test_metadata.kwargs?.field;
      const knoop = naar && [...knopen.entries()].find(([id]) => id.startsWith("model.") && id.endsWith(`.${naar}`))?.[1];
      if (knoop && veld) kolom(neem(doel.laag, doel.tabel), n.column_name).verwijst = `${knoop.laag}.${knoop.tabel}.${veld}`;
    }
  }
  return uit;
}

/** Het datamodel van alle lagen, uit de kolommen in Lakekeeper en de uitleg uit dbt. */
export function bouwDatamodel(catalogus: Map<string, Map<string, Kolom[]>>, uitleg: Map<string, Uitleg>): Laag[] {
  const lagen: Laag[] = [];
  for (const [laag, tabellen] of [...catalogus].sort(([a], [b]) => volgorde(a) - volgorde(b) || a.localeCompare(b))) {
    const soort = soortLaag(laag);
    if (!soort) continue;
    lagen.push({
      laag, soort, relaties: [], extern: [],
      tabellen: [...tabellen].sort(([a], [b]) => a.localeCompare(b)).map(([naam, kolommen]) => {
        const u = uitleg.get(`${laag}.${naam}`);
        return {
          naam, omschrijving: u?.omschrijving ?? null,
          kolommen: kolommen.filter((k) => !k.naam.startsWith("_dlt") && !k.naam.startsWith("_cdc")).map((k) => {
            const x = u?.kolommen.get(k.naam.toLowerCase());
            return { ...k, sleutel: k.naam === "id" || k.naam === "identificatie" || !!x?.sleutel, privacy: x?.privacy ?? null, omschrijving: x?.omschrijving ?? null };
          }),
        };
      }),
    });
  }

  // Waar is elke sleutel te vinden: per laag, en over alle lagen.
  const brp = lagen.find((l) => l.laag === "ruw_brp_stand");
  for (const l of lagen) {
    const hier = new Map(l.tabellen.map((t) => [t.naam, t]));
    const sleutelIn = new Map<string, string[]>(); // kolomnaam → tabellen waar het een sleutel is
    for (const t of l.tabellen) for (const k of t.kolommen) if (k.sleutel && k.naam !== "id") sleutelIn.set(k.naam, [...(sleutelIn.get(k.naam) ?? []), t.naam]);
    for (const t of l.tabellen) {
      for (const k of t.kolommen) {
        const naar = doelVan(l.laag, t.naam, k, hier, sleutelIn, uitleg.get(`${l.laag}.${t.naam}`)?.kolommen.get(k.naam.toLowerCase())?.verwijst ?? null);
        if (naar) {
          (naar.laag === l.laag ? l.relaties : l.extern).push({ van: { laag: l.laag, tabel: t.naam, kolom: k.naam }, naar });
          continue;
        }
        // De persoon, over bronnen heen: het pseudoniem in de BRP.
        if (/pseudoniem$/.test(k.naam) && brp && l !== brp && brp.tabellen.some((x) => x.naam === "persoonslijst")) {
          l.extern.push({ van: { laag: l.laag, tabel: t.naam, kolom: k.naam }, naar: { laag: brp.laag, tabel: "persoonslijst", kolom: "pseudoniem" } });
        }
      }
    }
  }
  // Verwijzingen naar een tabel in een andere bron, op naam (verblijfsobject_identificatie in WOZ → BAG).
  for (const l of lagen) {
    for (const t of l.tabellen) {
      for (const k of t.kolommen) {
        if (l.relaties.some((r) => r.van.tabel === t.naam && r.van.kolom === k.naam) || l.extern.some((r) => r.van.tabel === t.naam && r.van.kolom === k.naam)) continue;
        for (const ander of lagen) {
          if (ander === l || ander.soort !== l.soort) continue;
          const doel = ander.tabellen.find((u) => u.kolommen.some((x) => x.sleutel && x.naam !== "id" && k.naam === `${u.naam}_${x.naam}`));
          if (doel) {
            const x = doel.kolommen.find((x) => x.sleutel && k.naam === `${doel.naam}_${x.naam}`)!;
            l.extern.push({ van: { laag: l.laag, tabel: t.naam, kolom: k.naam }, naar: { laag: ander.laag, tabel: doel.naam, kolom: x.naam } });
            break;
          }
        }
      }
    }
  }
  return lagen;
}

function volgorde(laag: string): number {
  return { bron: 0, geodata: 1, uniform: 2, dataproduct: 3 }[soortLaag(laag) ?? "bron"];
}

function doelVan(laag: string, tabel: string, k: ModelKolom, hier: Map<string, ModelTabel>, sleutelIn: Map<string, string[]>, verwijst: string | null): Plek | null {
  if (verwijst) {
    const d = verwijst.split(".");
    if (d.length === 2) return { laag, tabel: d[0], kolom: d[1] };
    if (d.length === 3) return { laag: d[0], tabel: d[1], kolom: d[2] };
  }
  if (k.naam === "id") return null;
  const heeft = (t: string, c: string) => hier.get(t)?.kolommen.some((x) => x.naam === c) ?? false;
  if (k.naam === "pl_id" && tabel !== "persoonslijst" && heeft("persoonslijst", "id")) return { laag, tabel: "persoonslijst", kolom: "id" };
  // <tabel>_<sleutel> en <tabel>_id
  for (const [naam, t] of hier) {
    if (naam === tabel || !k.naam.startsWith(`${naam}_`)) continue;
    const rest = k.naam.slice(naam.length + 1);
    if (rest === "id" && heeft(naam, "id")) return { laag, tabel: naam, kolom: "id" };
    if (t.kolommen.some((x) => x.naam === rest && x.sleutel)) return { laag, tabel: naam, kolom: rest };
  }
  // dezelfde naam als de sleutel van een andere tabel
  if (!k.sleutel) {
    const doel = (sleutelIn.get(k.naam) ?? []).filter((t) => t !== tabel);
    if (doel.length === 1) return { laag, tabel: doel[0], kolom: k.naam };
  }
  return null;
}
