// Mijn data (DF-ADR-024): wat Trino laat zien, met de maskers uit dezelfde regels.
import { test } from "node:test";
import assert from "node:assert/strict";
import { maskers } from "../src/mijndata.ts";

const regels = {
  tables: [
    { catalog: "system", schema: "(jdbc|metadata)", privileges: ["SELECT"] },
    { user: "^(openmetadata|de@test\\.nl)$", catalog: "(lakehouse|dwh)", privileges: ["SELECT"] },
    { user: "^(an@test\\.nl)$", catalog: "lakehouse", schema: "dataproduct", table: "persoonsdossier", privileges: ["SELECT"],
      columns: [{ name: "pseudoniem", mask: "NULL" }, { name: "omschrijving", mask: "NULL" }] },
    { user: "^(an@test\\.nl)$", catalog: "lakehouse", schema: "dataproduct", table: "testpersonen_per_buurt", privileges: ["SELECT"] },
    { privileges: [] },
  ],
};

test("maskers: de eerste regel die past, zoals Trino", () => {
  assert.deepEqual([...maskers(regels, "an@test.nl", "lakehouse", "dataproduct", "persoonsdossier")!], ["pseudoniem", "omschrijving"]);
  assert.deepEqual([...maskers(regels, "an@test.nl", "lakehouse", "dataproduct", "testpersonen_per_buurt")!], []);
  assert.equal(maskers(regels, "an@test.nl", "lakehouse", "uniform", "persoon"), null);
  assert.deepEqual([...maskers(regels, "de@test.nl", "lakehouse", "dataproduct", "persoonsdossier")!], []);
  assert.equal(maskers(regels, "x@test.nl", "dwh", "dataproduct", "testpersonen_per_buurt"), null);
});
