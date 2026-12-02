// Handleidingen: alleen met het juiste recht, met het domein ingevuld, en als download.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type pg from "pg";
import type { FastifyInstance } from "fastify";
import { bouwApp } from "../src/app.ts";
import { routes } from "../src/routes/index.ts";
import { Sleutels, nieuwToken } from "../src/sleutels.ts";
import { verseDatabase, kop, GEHEIM } from "./hulp.ts";

let pool: pg.Pool, eigenaar: pg.Pool, app: FastifyInstance;
const klok = new Date("2026-12-02T16:00:00Z");
const sleutels = new Sleutels(GEHEIM);
const id: Record<string, string> = {};
async function sessie(account: string): Promise<string> {
  const token = nieuwToken();
  await pool.query("INSERT INTO sessies (account, token_hash, apparaat, ip, aangemaakt, laatst_actief, hard_einde) VALUES ($1, $2, 'test', '192.0.2.1', $3, $3, $4)", [
    account, sleutels.sessieHash(token), klok, new Date(klok.getTime() + 12 * 3600_000)]);
  return `__Host-df_portaal=${token}`;
}
before(async () => {
  const d = await verseDatabase("df_portaal_th");
  pool = d.pool; eigenaar = d.eigenaar;
  app = await bouwApp({ config: d.config, pool, nu: () => klok }, routes);
  const acc = async (email: string, rechten: string[]) => {
    const g = (await pool.query("INSERT INTO groepen (naam, rechten, niveau) VALUES ($1, $2, 2) RETURNING id", [email, rechten])).rows[0].id;
    const a = (await pool.query("INSERT INTO accounts (email, naam) VALUES ($1, $1) RETURNING id", [email])).rows[0].id;
    await pool.query("INSERT INTO lidmaatschappen (account, groep) VALUES ($1, $2)", [a, g]);
    return a;
  };
  id.ontw = await acc("anna@test.nl", ["ontwikkelen"]);
  id.geen = await acc("geen@test.nl", ["dataproducten.view"]);
});
after(async () => { await app.close(); await pool.end(); await eigenaar.end(); });

test("de handleiding van de Werkplaats", async () => {
  const ontw = await sessie(id.ontw), geen = await sessie(id.geen);
  assert.equal((await app.inject({ url: "/api/handleidingen/werkplaats", headers: kop({ cookie: geen }) })).statusCode, 403);
  assert.equal((await app.inject({ url: "/api/handleidingen/iets", headers: kop({ cookie: ontw }) })).statusCode, 404);
  const r = (await app.inject({ url: "/api/handleidingen/werkplaats", headers: kop({ cookie: ontw }) })).json();
  assert.match(r.markdown, /^# Werkplaats/);
  assert.match(r.markdown, /git\.datafundament\.test\.nl/);
  assert.doesNotMatch(r.markdown, /\{\{domein\}\}/);
  const dl = await app.inject({ url: "/api/handleidingen/werkplaats/download", headers: kop({ cookie: ontw }) });
  assert.match(dl.headers["content-disposition"] as string, /handleiding-werkplaats\.md/);
});
