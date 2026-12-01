// Parameters in een query (DF-ADR-026): veilig als letterlijke waarde, per type gecontroleerd.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ParameterFout, vindParameters, vulIn } from "../src/parameters.ts";

test("vind :naam, maar niet in teksten, namen, commentaar of ::", () => {
  const sql = `SELECT ':nee', "a:nee", x::int -- :nee\n/* :nee */ FROM t WHERE a = :Buurt AND (:van IS NULL OR d >= :van)`;
  assert.deepEqual(vindParameters(sql).map((p) => p.naam), ["buurt", "van", "van"]);
  assert.deepEqual(vindParameters("SELECT 'it''s :nee' WHERE x = :ja").map((p) => p.naam), ["ja"]);
});

test("invullen per type; een leeg veld wordt NULL van het juiste type", () => {
  const sql = "SELECT * FROM t WHERE a = :a AND b > :b AND c = :c AND d < :d AND e = :e AND (:f IS NULL OR f = :f)";
  const uit = vulIn(sql, {
    a: { type: "tekst", waarde: "O'Brien" }, b: { type: "getal", waarde: "12,5" }, c: { type: "datum", waarde: "2026-01-31" },
    d: { type: "tijdstip", waarde: "2026-01-31T10:00" }, e: { type: "ja-nee", waarde: "ja" }, f: { type: "tekst", waarde: "" },
  });
  assert.equal(uit, "SELECT * FROM t WHERE a = 'O''Brien' AND b > 12.5 AND c = DATE '2026-01-31' AND d < TIMESTAMP '2026-01-31 10:00' AND e = TRUE AND (CAST(NULL AS varchar) IS NULL OR f = CAST(NULL AS varchar))");
});

test("een waarde wordt nooit SQL", () => {
  assert.equal(vulIn("WHERE a = :a", { a: { type: "tekst", waarde: "x' OR '1'='1" } }), "WHERE a = 'x'' OR ''1''=''1'");
  assert.throws(() => vulIn("WHERE b = :b", { b: { type: "getal", waarde: "1 OR 1=1" } }), ParameterFout);
  assert.throws(() => vulIn("WHERE c = :c", { c: { type: "datum", waarde: "2026-01-01' OR '1'='1" } }), ParameterFout);
  assert.throws(() => vulIn("WHERE c = :c", { c: { type: "sql" as never, waarde: "1" } }), ParameterFout);
  assert.throws(() => vulIn("WHERE c = :c", {}), /Geef een waarde voor :c/);
});
