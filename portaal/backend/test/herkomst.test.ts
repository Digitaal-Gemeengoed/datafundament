// De herkomst (DF-ADR-025): stappen uit Dagster, uitleg en code uit ingestie en dbt.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bouwHerkomst, stapVan } from "../src/herkomst.ts";
import type { Asset } from "../src/koppelingen.ts";

const a = (sleutel: string, bovenstrooms: string[] = [], laatst: number | null = 1000): Asset =>
  ({ sleutel, groep: "", omschrijving: `asset ${sleutel}`, soorten: [], eigenaren: [], laatst, laatsteRun: null, bovenstrooms });

const ASSETS = [
  a("bron_brp/persoon", [], null), a("bron_brp/verblijfplaats", [], null),
  a("ruw_brp/verblijfplaats", ["bron_brp/verblijfplaats"]),
  a("ruw_brp_stand/persoon", ["bron_brp/persoon"], 2000), a("ruw_brp_stand/verblijfplaats", ["bron_brp/verblijfplaats"]),
  a("ruw_pdok/adres_locatie", ["ruw_brp_stand/verblijfplaats"]), a("ruw_pdok/cbs_buurten", ["ruw_pdok/adres_locatie"]),
  a("uniform/persoon", ["ruw_brp_stand/persoon"]), a("uniform/adres", ["ruw_brp_stand/verblijfplaats", "ruw_pdok/adres_locatie"]),
  a("dataproduct/testpersonen_per_buurt", ["uniform/persoon", "uniform/adres"]),
  a("dwh/dataproduct/testpersonen_per_buurt", ["dataproduct/testpersonen_per_buurt"]),
];
const MANIFEST = JSON.parse(readFileSync(new URL("./manifest-datamodel.json", import.meta.url), "utf8"));
const INGESTIE = {
  bronnen: { brp: { omschrijving: "testdata vrijBRP", soort: "database", tabellen: ["persoon", "verblijfplaats"], lagen: { ruw_brp: "append", ruw_brp_stand: "upsert" },
                    cdc: true, privacy: { "*": { pseudoniem_voor: { burgerservicenummer: "pseudoniem" }, weg: ["geslachtsnaam"] } }, code: ["ingestie/bronnen.py"] } },
  schemas: [{ naam: "keten_elk_kwartier", job: "keten", cron: "2,17,32,47 * * * *", uitleg: "dbt" }],
  bestanden: { "ingestie/bronnen.py": "BRONNEN = {}" },
};

test("stapVan: tabellen van één bron in één laag zijn één stap", () => {
  assert.deepEqual(stapVan("ruw_brp_stand/persoon"), { id: "stand:brp", soort: "stand", bron: "brp", naam: "ruw_brp_stand" });
  assert.equal(stapVan("ruw_brp/persoon")!.id, "ruw:brp");
  assert.equal(stapVan("ruw_pdok/cbs_buurten")!.id, "geodata:pdok");
  assert.equal(stapVan("dwh/dataproduct/x")!.soort, "dataproduct");
  assert.equal(stapVan("iets"), null);
});

test("de herkomst: stappen, lijnen zonder lussen, SQL en tests uit dbt, uitleg uit de ingestie", () => {
  const h = bouwHerkomst(ASSETS, MANIFEST, INGESTIE);
  assert.deepEqual(h.stappen.map((s) => s.id), [
    "bron:brp", "ruw:brp", "stand:brp", "geodata:pdok", "model:uniform/adres", "model:uniform/persoon",
    "model:dataproduct/testpersonen_per_buurt", "model:dwh/dataproduct/testpersonen_per_buurt",
  ]);
  const lijn = (v: string, n: string) => h.lijnen.some((l) => l.van === v && l.naar === n);
  assert.ok(lijn("bron:brp", "ruw:brp") && lijn("bron:brp", "stand:brp") && lijn("stand:brp", "geodata:pdok"));
  assert.ok(lijn("geodata:pdok", "model:uniform/adres") && lijn("model:uniform/persoon", "model:dataproduct/testpersonen_per_buurt"));
  assert.ok(!h.lijnen.some((l) => l.van === l.naar), "geen lijn van pdok naar zichzelf");

  const stand = h.stappen.find((s) => s.id === "stand:brp")!;
  assert.deepEqual(stand.tabellen.map((t) => t.naam), ["persoon", "verblijfplaats"]);
  assert.equal(stand.laatst, 2000);
  assert.equal(h.stappen.find((s) => s.id === "bron:brp")!.omschrijving, "testdata vrijBRP");

  const persoon = h.stappen.find((s) => s.id === "model:uniform/persoon")!.model!;
  assert.equal(persoon.plek, "lakehouse.uniform.persoon");
  assert.match(persoon.sql!, /pseudoniem/);
  assert.equal(persoon.bestand, "transformatie/models/uniform/persoon.sql");
  assert.ok(persoon.kolommen.find((k) => k.naam === "pl_id")!.tests.includes("unique"));
  assert.equal(persoon.kolommen.find((k) => k.naam === "pseudoniem")!.privacy, "persoonsgegeven");
  assert.equal(h.stappen.find((s) => s.id === "model:dwh/dataproduct/testpersonen_per_buurt")!.model!.plek, "dwh.dataproduct.testpersonen_per_buurt");

  assert.equal(h.bestanden["ingestie/bronnen.py"], "BRONNEN = {}");
  assert.equal((h.ingestie!.schemas[0] as { job: string }).job, "keten");
});

test("zonder manifest en zonder beschrijving: wel de stappen, de uitleg van Dagster", () => {
  const h = bouwHerkomst(ASSETS, null, null);
  assert.equal(h.stappen.length, 8);
  assert.equal(h.ingestie, null);
  assert.equal(h.stappen.find((s) => s.id === "model:uniform/persoon")!.model, null);
  assert.equal(h.stappen.find((s) => s.id === "bron:brp")!.omschrijving, "asset bron_brp/persoon");
});
