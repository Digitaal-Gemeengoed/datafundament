// Werkplekken beheren (DF-ADR-029): wat gewenst is naar de server, de stand terug.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type pg from "pg";
import type { FastifyInstance } from "fastify";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bouwApp } from "../src/app.ts";
import { routes } from "../src/routes/index.ts";
import { Sleutels, nieuwToken } from "../src/sleutels.ts";
import { toestand, ruimOp, leesStand } from "../src/werkplekken.ts";
import { testConfig, verseDatabase, kop, wijzig, GEHEIM } from "./hulp.ts";

let pool: pg.Pool, eigenaar: pg.Pool, app: FastifyInstance;
const klok = new Date("2026-12-02T14:00:00Z");
const nu = Math.floor(klok.getTime() / 1000);
const sleutels = new Sleutels(GEHEIM);
const map = mkdtempSync(join(tmpdir(), "wp-"));
const gewenst = join(map, "werkplekken-gewenst.txt"), standPad = join(map, "werkplekken-stand.json");
const id: Record<string, string> = {};

async function sessie(account: string): Promise<string> {
  const token = nieuwToken();
  await pool.query("INSERT INTO sessies (account, token_hash, apparaat, ip, aangemaakt, laatst_actief, hard_einde) VALUES ($1, $2, 'test', '192.0.2.1', $3, $3, $4)", [
    account, sleutels.sessieHash(token), klok, new Date(klok.getTime() + 12 * 3600_000)]);
  return `__Host-df_portaal=${token}`;
}
const vraag = (cookie: string, method: "GET" | "POST", url: string, payload?: object) =>
  app.inject({ method, url, headers: method === "GET" ? kop({ cookie }) : wijzig({ cookie }), payload: method === "GET" ? undefined : JSON.stringify(payload ?? {}) });
const stand = (werkplekken: object[], extra: object = {}) =>
  writeFileSync(standPad, JSON.stringify({ bijgewerkt: nu - 30, max: 2, werkplekken, verwijderd: [], ...extra }));
const regel = (email: string, container: string, activiteit: number | null) => ({ email, naam: "x", container, gestart: "2026-12-02T13:00:00Z", activiteit, geheugen: "812MiB / 3GiB", opmerking: null });

before(async () => {
  const d = await verseDatabase("df_portaal_t29");
  pool = d.pool; eigenaar = d.eigenaar;
  const config = { ...testConfig("df_portaal_t29", { WERKPLAATS_PAD: join(map, "werkplaats.txt"), WERKPLAATS_URL: "https://werkplaats.test.nl" }) };
  app = await bouwApp({ config, pool, nu: () => klok }, routes);
  const groep = async (naam: string, rechten: string[]) =>
    (await pool.query("INSERT INTO groepen (naam, rechten, niveau) VALUES ($1, $2, 2) RETURNING id", [naam, rechten])).rows[0].id;
  const acc = async (email: string, g: string) => {
    const a = (await pool.query("INSERT INTO accounts (email, naam) VALUES ($1, $1) RETURNING id", [email])).rows[0].id;
    await pool.query("INSERT INTO lidmaatschappen (account, groep) VALUES ($1, $2)", [a, g]);
    return a;
  };
  const ontw = await groep("Data engineers", ["ontwikkelen"]);
  id.beheer = await acc("beheer@test.nl", await groep("Werkplaatsbeheer", ["werkplaatsen.beheren"]));
  id.anna = await acc("anna@test.nl", ontw);
  id.bram = await acc("bram@test.nl", ontw);
  id.cees = await acc("cees@test.nl", ontw);
  id.geen = await acc("geen@test.nl", await groep("Anders", ["dataproducten.view"]));
});

after(async () => { await app.close(); await pool.end(); await eigenaar.end(); });

test("toestand: actief, inactief na 20 minuten, starten, stoppen", () => {
  const n = 1_000_000, t = (g: "aan" | "uit" | "weg" | null, c: string, act: number | null) => toestand(g, c ? regel("a@b.nl", c, act) : null, n - 10, n, 1200);
  assert.equal(t(null, "", null), "geen");
  assert.equal(t("aan", "running", n - 60), "actief");
  assert.equal(t("aan", "running", n - 1300), "inactief");
  assert.equal(t("aan", "running", null), "inactief");
  assert.equal(t("aan", "exited", n - 60), "starten");
  assert.equal(t("aan", "", null), "starten");
  assert.equal(t("uit", "running", n), "stoppen");
  assert.equal(t("uit", "exited", null), "gestopt");
  assert.equal(t("weg", "running", n), "verwijderen");
  assert.equal(toestand("aan", null, null, n, 1200), "onbekend");
});

test("beheer: alleen met het recht, aanmaken alleen bij het recht Ontwikkelen", async () => {
  const beheer = await sessie(id.beheer), anna = await sessie(id.anna);
  assert.equal((await vraag(anna, "GET", "/api/werkplekken")).statusCode, 403);
  const r = (await vraag(beheer, "GET", "/api/werkplekken")).json();
  assert.deepEqual(r.personen.map((p: { email: string }) => p.email), ["anna@test.nl", "bram@test.nl", "cees@test.nl"]);
  assert.equal(r.personen[0].toestand, "geen");
  assert.equal((await vraag(beheer, "POST", `/api/werkplekken/${id.geen}`, { actie: "aanmaken" })).json().fout, "geen-recht");
  assert.equal((await vraag(beheer, "POST", `/api/werkplekken/${id.anna}`, { actie: "starten" })).json().fout, "geen-werkplek");
  assert.equal((await vraag(beheer, "POST", `/api/werkplekken/${id.anna}`, { actie: "aanmaken" })).statusCode, 200);
  assert.equal((await vraag(beheer, "POST", `/api/werkplekken/${id.anna}`, { actie: "aanmaken" })).json().fout, "bestaat");
  assert.match(readFileSync(gewenst, "utf8"), /^anna@test\.nl aan$/m);
  const audit = await pool.query("SELECT actie, doel FROM audit WHERE actie LIKE 'werkplek.%'");
  assert.deepEqual(audit.rows, [{ actie: "werkplek.aanmaken", doel: "anna@test.nl" }]);
});

test("stand van de server: actief en inactief, en het maximum", async () => {
  const beheer = await sessie(id.beheer);
  await vraag(beheer, "POST", `/api/werkplekken/${id.bram}`, { actie: "aanmaken" });
  stand([regel("anna@test.nl", "running", nu - 120), regel("bram@test.nl", "running", nu - 25 * 60)]);
  const r = (await vraag(beheer, "GET", "/api/werkplekken")).json();
  assert.deepEqual(r.personen.map((p: { toestand: string }) => p.toestand), ["actief", "inactief", "geen"]);
  assert.equal(r.personen[0].geheugen, "812MiB / 3GiB");
  assert.equal(r.stand.oud, false);
  assert.equal(r.inactiefNaMin, 20);
  // Twee staan aan, het maximum is twee.
  assert.equal((await vraag(beheer, "POST", `/api/werkplekken/${id.cees}`, { actie: "aanmaken" })).json().fout, "limiet");
});

test("zelf: eigen werkplek stoppen en starten, niet die van een ander", async () => {
  const anna = await sessie(id.anna), cees = await sessie(id.cees);
  assert.equal((await vraag(anna, "POST", "/api/ontwikkelen/werkplek", { actie: "stoppen" })).statusCode, 200);
  assert.match(readFileSync(gewenst, "utf8"), /^anna@test\.nl uit$/m);
  assert.equal((await vraag(anna, "POST", "/api/ontwikkelen/werkplek", { actie: "verwijderen" })).statusCode, 400);
  assert.equal((await vraag(cees, "POST", "/api/ontwikkelen/werkplek", { actie: "starten" })).json().fout, "geen-werkplek");
  assert.equal((await vraag(anna, "POST", "/api/ontwikkelen/werkplek", { actie: "starten" })).statusCode, 200);
});

test("weggooien: pas uit de tabel als de server het heeft gedaan", async () => {
  const beheer = await sessie(id.beheer);
  await vraag(beheer, "POST", `/api/werkplekken/${id.bram}`, { actie: "verwijderen" });
  assert.match(readFileSync(gewenst, "utf8"), /^bram@test\.nl weg$/m);
  assert.equal(await ruimOp(pool, await leesStand(standPad)), 0);
  stand([regel("anna@test.nl", "running", nu - 120)], { verwijderd: ["bram@test.nl"] });
  assert.equal(await ruimOp(pool, await leesStand(standPad)), 1);
  const r = (await vraag(beheer, "GET", "/api/werkplekken")).json();
  assert.equal(r.personen.find((p: { email: string }) => p.email === "bram@test.nl").toestand, "geen");
});

test("starten kan niet zonder het recht Ontwikkelen", async () => {
  const beheer = await sessie(id.beheer);
  await pool.query("DELETE FROM lidmaatschappen WHERE account = $1", [id.anna]);
  await vraag(beheer, "POST", `/api/werkplekken/${id.anna}`, { actie: "stoppen" });
  assert.equal((await vraag(beheer, "POST", `/api/werkplekken/${id.anna}`, { actie: "starten" })).json().fout, "geen-recht");
});
