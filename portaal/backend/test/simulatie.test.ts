// De pagina Simulatie (DF-ADR-031): de stand uit de bron, en of de klok loopt.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type pg from "pg";
import type { FastifyInstance } from "fastify";
import { bouwApp } from "../src/app.ts";
import { routes } from "../src/routes/index.ts";
import { Sleutels, nieuwToken } from "../src/sleutels.ts";
import { toestand, type SimStand } from "../src/simulatie.ts";
import { verseDatabase, kop, GEHEIM } from "./hulp.ts";

let pool: pg.Pool, eigenaar: pg.Pool, app: FastifyInstance;
const klok = new Date("2026-12-02T14:00:00Z");
const sleutels = new Sleutels(GEHEIM);
const id: Record<string, string> = {};
let stand: SimStand | Error = { ingericht: true, nu: "2026-12-02T14:47:00Z", klok: "2026-12-02T14:00:00Z", start: "2026-11-26T23:00:00Z", eind: "2027-11-26T23:00:00Z" };

async function sessie(account: string): Promise<string> {
  const token = nieuwToken();
  await pool.query("INSERT INTO sessies (account, token_hash, apparaat, ip, aangemaakt, laatst_actief, hard_einde) VALUES ($1, $2, 'test', '192.0.2.1', $3, $3, $4)", [
    account, sleutels.sessieHash(token), klok, new Date(klok.getTime() + 12 * 3600_000)]);
  return `__Host-df_portaal=${token}`;
}

before(async () => {
  const d = await verseDatabase("df_portaal_t31");
  pool = d.pool; eigenaar = d.eigenaar;
  app = await bouwApp({ config: d.config, pool, nu: () => klok,
    simulatie: { stand: async () => { if (stand instanceof Error) throw stand; return stand; } } }, routes);
  const groep = async (naam: string, rechten: string[]) =>
    (await pool.query("INSERT INTO groepen (naam, rechten, niveau) VALUES ($1, $2, 2) RETURNING id", [naam, rechten])).rows[0].id;
  const acc = async (email: string, g: string) => {
    const a = (await pool.query("INSERT INTO accounts (email, naam) VALUES ($1, $1) RETURNING id", [email])).rows[0].id;
    await pool.query("INSERT INTO lidmaatschappen (account, groep) VALUES ($1, $2)", [a, g]);
    return a;
  };
  id.platform = await acc("platform@test.nl", await groep("Platform", ["platform.view"]));
  id.geen = await acc("geen@test.nl", await groep("Anders", ["dataproducten.view"]));
});
after(async () => { await app.close(); await pool.end(); await eigenaar.end(); });

test("toestand: loopt, staat stil, klaar, niet ingericht", () => {
  const s = { ingericht: true, nu: "2026-12-02T14:00:00Z", klok: "2026-12-02T13:00:00Z", eind: "2027-11-26T23:00:00Z" };
  assert.equal(toestand(s), "loopt");
  assert.equal(toestand({ ...s, klok: "2026-12-02T10:00:00Z" }), "staat-stil");
  assert.equal(toestand({ ...s, klok: "2027-11-26T23:00:00Z" }), "klaar");
  assert.equal(toestand({ ingericht: false, nu: s.nu }), "niet-ingericht");
});

test("alleen met platform.view; fout van de bron wordt een melding", async () => {
  const geen = await sessie(id.geen), platform = await sessie(id.platform);
  assert.equal((await app.inject({ url: "/api/simulatie", headers: kop({ cookie: geen }) })).statusCode, 403);
  const r = (await app.inject({ url: "/api/simulatie", headers: kop({ cookie: platform }) })).json();
  assert.equal(r.toestand, "loopt");
  stand = new Error("connect ETIMEDOUT 10.67.0.2:5432");
  const f = (await app.inject({ url: "/api/simulatie", headers: kop({ cookie: platform }) })).json();
  assert.match(f.fout, /ETIMEDOUT/);
});
