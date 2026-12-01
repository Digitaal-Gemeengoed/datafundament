// Queries uit het portaal (DF-ADR-024): het protocol van Trino, namens de persoon.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TrinoQuery, MAX_RIJEN } from "../src/trinoquery.ts";

type Verzoek = { url: string; method: string; headers: Record<string, string>; body?: string };

function nep(antwoorden: ((v: Verzoek) => { status?: number; json?: unknown; tekst?: string })[]) {
  const verzoeken: Verzoek[] = [];
  const haal = (async (url: string, init: RequestInit) => {
    const v = { url, method: init.method ?? "GET", headers: init.headers as Record<string, string>, body: init.body as string };
    verzoeken.push(v);
    const a = (antwoorden.shift() ?? (() => ({ json: {} })))(v);
    const tekst = a.tekst ?? JSON.stringify(a.json ?? {});
    return { status: a.status ?? 200, ok: (a.status ?? 200) < 400, text: async () => tekst } as Response;
  }) as typeof fetch;
  return { haal, verzoeken };
}

const T = "https://trino.test";

test("volgt de nextUri, namens de persoon, met de dienstgebruiker", async () => {
  const { haal, verzoeken } = nep([
    () => ({ json: { id: "q1", nextUri: `${T}/v1/statement/q1/1` } }),
    () => ({ status: 503, tekst: "" }),
    () => ({ json: { id: "q1", nextUri: `${T}/v1/statement/q1/2`, columns: [{ name: "n", type: "bigint" }], data: [[1], [2]] } }),
    () => ({ json: { id: "q1", data: [[3]] } }),
  ]);
  const u = await new TrinoQuery({ url: T, wachtwoord: "geheim" }, haal).voerUit("an@test.nl", "SELECT n FROM t");
  assert.equal(u.fout, null);
  assert.equal(u.queryId, "q1");
  assert.deepEqual(u.kolommen, [{ naam: "n", type: "bigint" }]);
  assert.deepEqual(u.rijen, [[1], [2], [3]]);
  assert.equal(u.afgekapt, false);
  assert.equal(verzoeken[0].method, "POST");
  assert.equal(verzoeken[0].body, "SELECT n FROM t");
  assert.equal(verzoeken[0].headers["X-Trino-User"], "an@test.nl");
  assert.equal(verzoeken[0].headers.Authorization, `Basic ${Buffer.from("portaal:geheim").toString("base64")}`);
  assert.equal(verzoeken.length, 4); // de 503 is opnieuw geprobeerd
});

test("een fout van Trino komt terug als fout, niet als uitzondering", async () => {
  const { haal } = nep([
    () => ({ json: { id: "q2", nextUri: `${T}/v1/statement/q2/1` } }),
    () => ({ json: { id: "q2", error: { message: "Access Denied: Cannot select from table x", errorName: "PERMISSION_DENIED" } } }),
  ]);
  const u = await new TrinoQuery({ url: T, wachtwoord: "g" }, haal).voerUit("an@test.nl", "SELECT * FROM x");
  assert.deepEqual(u.fout, { melding: "Access Denied: Cannot select from table x", soort: "PERMISSION_DENIED" });
});

test("niet namens die persoon: 403 van Trino", async () => {
  const { haal } = nep([() => ({ status: 403, tekst: "Access Denied: User portaal cannot impersonate user x@test.nl" })]);
  const u = await new TrinoQuery({ url: T, wachtwoord: "g" }, haal).voerUit("x@test.nl", "SELECT 1");
  assert.match(u.fout!.melding, /cannot impersonate/);
});

test("bij te veel rijen: afkappen en de query in Trino afbreken", async () => {
  const veel = Array.from({ length: MAX_RIJEN + 5 }, (_, i) => [i]);
  const { haal, verzoeken } = nep([
    () => ({ json: { id: "q3", nextUri: `${T}/v1/statement/q3/1`, columns: [{ name: "i", type: "integer" }], data: veel } }),
    () => ({ json: {} }),
  ]);
  const u = await new TrinoQuery({ url: T, wachtwoord: "g" }, haal).voerUit("an@test.nl", "SELECT i FROM groot");
  assert.equal(u.rijen.length, MAX_RIJEN);
  assert.equal(u.afgekapt, true);
  assert.equal(verzoeken.at(-1)!.method, "DELETE");
  assert.equal(verzoeken.at(-1)!.url, `${T}/v1/statement/q3/1`);
});
