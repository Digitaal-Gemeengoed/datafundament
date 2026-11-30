// Het datamodel: kolommen uit Lakekeeper, uitleg uit dbt, verwijzingen uit namen (DF-ADR-021).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bouwDatamodel, uitlegUitManifest, type Kolom } from "../src/datamodel.ts";

const k = (...namen: string[]): Kolom[] => namen.map((n) => ({ naam: n, type: n.endsWith("_id") || n === "id" ? "long" : "string", verplicht: n === "id" }));
const catalogus = new Map<string, Map<string, Kolom[]>>([
  ["ruw_brp_stand", new Map([
    ["persoonslijst", k("id", "pseudoniem", "testsets")],
    ["persoon", k("id", "pl_id", "geboortedatum", "geslachtsaanduiding", "_dlt_load_id")],
    ["verblijfplaats", k("id", "pl_id", "postcode", "_cdc_lsn")],
  ])],
  ["ruw_brp", new Map([["persoon", k("id", "pl_id")]])], // insert-only: niet in het datamodel
  ["ruw_bag_stand", new Map([
    ["nummeraanduiding", k("id", "identificatie", "openbare_ruimte_identificatie")],
    ["openbare_ruimte", k("id", "identificatie", "woonplaats_identificatie")],
    ["woonplaats", k("id", "identificatie")],
    ["verblijfsobject", k("id", "identificatie", "hoofdadres_identificatie", "pand_identificatie")],
    ["pand", k("id", "identificatie")],
  ])],
  ["ruw_woz_stand", new Map([
    ["object", k("id", "wozobjectnummer", "verblijfsobject_identificatie")],
    ["waarde", k("id", "wozobjectnummer", "vastgestelde_waarde")],
    ["belanghebbende", k("id", "wozobjectnummer", "pseudoniem", "rol")],
  ])],
  ["uniform", new Map([
    ["persoon", k("pl_id", "pseudoniem", "geslacht_code")],
    ["adres", k("pl_id", "postcode", "buurtcode")],
    ["buurt", k("buurtcode", "buurtnaam")],
  ])],
]);

test("datamodel: lagen, sleutels, labels en verwijzingen", () => {
  const manifest = JSON.parse(readFileSync(new URL("./manifest-datamodel.json", import.meta.url), "utf8"));
  const lagen = bouwDatamodel(catalogus, uitlegUitManifest(manifest));
  assert.deepEqual(lagen.map((l) => `${l.laag}:${l.soort}`), ["ruw_bag_stand:bron", "ruw_brp_stand:bron", "ruw_woz_stand:bron", "uniform:uniform"]);
  const rel = (laag: string) => lagen.find((l) => l.laag === laag)!.relaties.map((r) => `${r.van.tabel}.${r.van.kolom}→${r.naar.tabel}.${r.naar.kolom}`).sort();
  const ext = (laag: string) => lagen.find((l) => l.laag === laag)!.extern.map((r) => `${r.van.tabel}.${r.van.kolom}→${r.naar.laag}.${r.naar.tabel}.${r.naar.kolom}`).sort();

  assert.deepEqual(rel("ruw_brp_stand"), ["persoon.pl_id→persoonslijst.id", "verblijfplaats.pl_id→persoonslijst.id"]);
  assert.deepEqual(rel("ruw_bag_stand"), [
    "nummeraanduiding.openbare_ruimte_identificatie→openbare_ruimte.identificatie",
    "openbare_ruimte.woonplaats_identificatie→woonplaats.identificatie",
    "verblijfsobject.hoofdadres_identificatie→nummeraanduiding.identificatie",
    "verblijfsobject.pand_identificatie→pand.identificatie",
  ]);
  assert.deepEqual(rel("ruw_woz_stand"), ["belanghebbende.wozobjectnummer→object.wozobjectnummer", "waarde.wozobjectnummer→object.wozobjectnummer"]);
  assert.deepEqual(ext("ruw_woz_stand"), [
    "belanghebbende.pseudoniem→ruw_brp_stand.persoonslijst.pseudoniem",
    "object.verblijfsobject_identificatie→ruw_bag_stand.verblijfsobject.identificatie",
  ]);
  assert.deepEqual(rel("uniform"), ["adres.pl_id→persoon.pl_id", "adres.buurtcode→buurt.buurtcode"].sort());

  // Kolommen van dlt en CDC zijn techniek, geen model; labels uit dbt komen mee.
  const brp = lagen.find((l) => l.laag === "ruw_brp_stand")!;
  assert.deepEqual(brp.tabellen.find((t) => t.naam === "persoon")!.kolommen.map((c) => c.naam), ["id", "pl_id", "geboortedatum", "geslachtsaanduiding"]);
  const persoon = lagen.find((l) => l.laag === "uniform")!.tabellen.find((t) => t.naam === "persoon")!;
  assert.equal(persoon.kolommen.find((c) => c.naam === "pl_id")!.privacy, "persoonsgegeven");
  assert.equal(persoon.kolommen.find((c) => c.naam === "pl_id")!.sleutel, true);
  assert.match(persoon.omschrijving ?? "", /actuele stand/);
});
