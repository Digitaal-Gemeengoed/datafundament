// Nieuw dataproduct (DF-ADR-028): de SQL en YAML die het portaal voorstelt.
import { test } from "node:test";
import assert from "node:assert/strict";
import { maakDataproduct } from "../src/routes/ontwikkelen.ts";

const bronnen = new Map([
  ["uniform.persoon", { kolommen: ["pl_id", "pseudoniem", "geboortedatum", "geslacht", "leeftijd_ongeveer"], privacy: new Map([["pseudoniem", "persoonsgegeven"]]) }],
]);
const basis = { naam: "personen_per_geslacht", omschrijving: "Aantal testpersonen per geslacht, voor de demo.", bron: "uniform.persoon", filter: "", groeperen: [] as string[] };

test("SQL en YAML: kolommen, filter, labels blijven minstens die van de basis", () => {
  const { sql, yml } = maakDataproduct({ ...basis, kolommen: [{ naam: "pseudoniem", privacy: "" }, { naam: "geslacht", privacy: "" }], filter: "leeftijd_ongeveer >= 18" }, bronnen);
  assert.match(sql, /select\n    pseudoniem,\n    geslacht\nfrom \{\{ ref\('persoon'\) \}\}\nwhere leeftijd_ongeveer >= 18/);
  assert.match(yml, /- name: personen_per_geslacht/);
  assert.match(yml, /- name: pseudoniem\n        config: \{meta: \{privacy: persoonsgegeven\}\}\n        tests: \[not_null\]/);
});

test("groeperen: tellen per kolom", () => {
  const { sql, yml } = maakDataproduct({ ...basis, kolommen: [{ naam: "geslacht", privacy: "" }], groeperen: ["geslacht"] }, bronnen);
  assert.match(sql, /select\n    geslacht,\n    count\(\*\) as aantal\nfrom \{\{ ref\('persoon'\) \}\}\ngroup by geslacht/);
  assert.match(yml, /- name: aantal/);
});

test("weigert wat niet klopt", () => {
  assert.throws(() => maakDataproduct({ ...basis, naam: "Fout naam", kolommen: [{ naam: "geslacht", privacy: "" }] }, bronnen), /naam/);
  assert.throws(() => maakDataproduct({ ...basis, kolommen: [{ naam: "bsn", privacy: "" }] }, bronnen), /bsn staat niet/);
  assert.throws(() => maakDataproduct({ ...basis, kolommen: [{ naam: "geslacht", privacy: "" }], filter: "1=1; drop table x" }, bronnen), /zonder ';'/);
  assert.throws(() => maakDataproduct({ ...basis, bron: "ruw_brp.persoon", kolommen: [{ naam: "geslacht", privacy: "" }] }, bronnen), /basis/);
});
