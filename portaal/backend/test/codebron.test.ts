// De repository van de gemeente (DF-ADR-032): Forgejo, GitHub en Bitbucket, het token,
// de bestanden voor de server, en het team in Forgejo.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type pg from "pg";
import type { FastifyInstance } from "fastify";
import { mkdtempSync, readFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bouwApp } from "../src/app.ts";
import { routes } from "../src/routes/index.ts";
import { Sleutels, nieuwToken } from "../src/sleutels.ts";
import { Codebron, ontleed } from "../src/codebron.ts";
import { ForgejoTeam } from "../src/forgejo.ts";
import { testConfig, verseDatabase, kop, wijzig, GEHEIM } from "./hulp.ts";

let pool: pg.Pool, eigenaar: pg.Pool, app: FastifyInstance;
const klok = new Date("2026-12-02T16:00:00Z");
const sleutels = new Sleutels(GEHEIM);
const map = mkdtempSync(join(tmpdir(), "inhoud-"));
const id: Record<string, string> = {};
const verzoeken: { methode: string; url: string; kop: Record<string, string>; lijf: unknown }[] = [];

/** Een nep-API: antwoordt op wat de drie aanbieders gebruiken. */
const nep: typeof fetch = async (invoer, init = {}) => {
  const url = String(invoer);
  const kop = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
  verzoeken.push({ methode: init.method ?? "GET", url, kop, lijf: init.body instanceof FormData ? Object.fromEntries(init.body) : init.body ? JSON.parse(String(init.body)) : null });
  const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json" } });
  if (url.endsWith("/pulls?state=open&sort=recentupdate&limit=10")) return json([{ number: 4, title: "WIP: Nieuw dataproduct: x", user: { login: "anna" }, html_url: "https://git.test.nl/gemeente/inhoud/pulls/4", updated_at: "2026-12-02T15:00:00Z", head: { sha: "abc" } }]);
  if (url.includes("/commits/abc/status")) return json({ state: "success", total_count: 1, statuses: [{}] });
  if (url.endsWith("/branches/main")) return json({ commit: { id: "def" } });
  if (url.includes("/commits/def/status")) return json({ state: "pending", total_count: 1, statuses: [{}] });
  if (url.endsWith("/pulls") && init.method === "POST") return json({ number: 5, html_url: "https://git.test.nl/gemeente/inhoud/pulls/5" }, 201);
  if (init.method === "POST") return json({}, 201);
  if (url.includes("api.bitbucket.org") && url.endsWith("/refs/branches/main")) return json({ target: { hash: "bb1" } });
  if (url.includes("api.bitbucket.org") && url.includes("/pullrequests?")) return json({ values: [{ id: 7, title: "t", author: { display_name: "Bram" }, links: { html: { href: "https://bitbucket.org/g/i/pull-requests/7" } }, updated_on: "2026-12-01T10:00:00Z", source: { commit: { hash: "bb2" } } }] });
  if (url.includes("/commit/bb2/statuses")) return json({ values: [{ state: "FAILED" }] });
  return json({});
};

async function sessie(account: string): Promise<string> {
  const token = nieuwToken();
  await pool.query("INSERT INTO sessies (account, token_hash, apparaat, ip, aangemaakt, laatst_actief, hard_einde) VALUES ($1, $2, 'test', '192.0.2.1', $3, $3, $4)", [
    account, sleutels.sessieHash(token), klok, new Date(klok.getTime() + 12 * 3600_000)]);
  return `__Host-df_portaal=${token}`;
}
const vraag = (cookie: string, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) =>
  app.inject({ method, url, headers: method === "GET" ? kop({ cookie }) : wijzig({ cookie }), payload: method === "GET" ? undefined : JSON.stringify(payload ?? {}) });

before(async () => {
  const d = await verseDatabase("df_portaal_t32");
  pool = d.pool; eigenaar = d.eigenaar;
  const config = testConfig("df_portaal_t32", { FORGEJO_URL: "https://git.test.nl", FORGEJO_INTERN_URL: "http://forgejo:3000", FORGEJO_PORTAAL_TOKEN: "fj-geheim", INHOUD_MAP: map });
  app = await bouwApp({ config, pool, nu: () => klok, haal: nep }, routes);
  const groep = async (naam: string, rechten: string[]) =>
    (await pool.query("INSERT INTO groepen (naam, rechten, niveau) VALUES ($1, $2, 2) RETURNING id", [naam, rechten])).rows[0].id;
  const acc = async (email: string, g: string) => {
    const a = (await pool.query("INSERT INTO accounts (email, naam) VALUES ($1, $1) RETURNING id", [email])).rows[0].id;
    await pool.query("INSERT INTO lidmaatschappen (account, groep) VALUES ($1, $2)", [a, g]);
    return a;
  };
  id.beheer = await acc("beheer@test.nl", await groep("Beheer", ["settings.manage", "platform.bedienen"]));
  id.ontw = await acc("anna@test.nl", await groep("Ontwikkelaars", ["ontwikkelen"]));
});
after(async () => { await app.close(); await pool.end(); await eigenaar.end(); });

test("ontleed: adres per aanbieder", () => {
  assert.deepEqual(ontleed("forgejo", "https://git.test.nl/gemeente/inhoud.git"), { host: "git.test.nl", eigenaar: "gemeente", naam: "inhoud" });
  assert.throws(() => ontleed("github", "https://gitlab.com/a/b"), /github\.com/);
  assert.throws(() => ontleed("bitbucket", "http://bitbucket.org/a/b"), /https/);
  assert.throws(() => ontleed("gitlab", "https://gitlab.com/a/b"), /Forgejo, GitHub of Bitbucket/);
});

test("standaard: Forgejo op het platform, binnen het compose-netwerk, met token-kop", async () => {
  const ontw = await sessie(id.ontw);
  verzoeken.length = 0;
  const r = (await vraag(ontw, "GET", "/api/ontwikkelen")).json();
  assert.equal(r.repo.soort, "forgejo");
  assert.equal(r.repo.url, "https://git.test.nl/gemeente/inhoud");
  assert.deepEqual(r.prs.map((x: { nummer: number; titel: string; concept: boolean; controle: string }) => [x.nummer, x.titel, x.concept, x.controle]), [[4, "Nieuw dataproduct: x", true, "goed"]]);
  assert.equal(r.main, "bezig");
  assert.ok(verzoeken.every((v) => v.url.startsWith("http://forgejo:3000/api/v1/repos/gemeente/inhoud")));
  assert.equal(verzoeken[0]!.kop.authorization, "token fj-geheim");
});

test("instellen: token versleuteld, nooit terug, bestanden voor de server", async () => {
  const beheer = await sessie(id.beheer), ontw = await sessie(id.ontw);
  assert.equal((await vraag(ontw, "PUT", "/api/codebron", { soort: "github", url: "https://github.com/haarlem/inhoud", reden: "eigen GitHub" })).statusCode, 403);
  assert.equal((await vraag(beheer, "PUT", "/api/codebron", { soort: "github", url: "https://github.com/haarlem/inhoud", reden: "kort" })).json().fout, "reden");
  assert.equal((await vraag(beheer, "PUT", "/api/codebron", { soort: "bitbucket", url: "https://bitbucket.org/haarlem/inhoud", tak: "main", token: "bb-geheim", reden: "Bitbucket van de gemeente" })).statusCode, 200);
  const rij = (await pool.query("SELECT token FROM codebron")).rows[0];
  assert.ok(!rij.token.toString("latin1").includes("bb-geheim"));
  const g = (await vraag(beheer, "GET", "/api/codebron")).json();
  assert.deepEqual(g.instelling, { soort: "bitbucket", naam: "Bitbucket", url: "https://bitbucket.org/haarlem/inhoud", tak: "main", heeftToken: true, standaard: false });
  assert.ok(!JSON.stringify(g).includes("bb-geheim"));
  assert.equal(JSON.parse(readFileSync(join(map, "repo.json"), "utf8")).cloneUrl, "https://bitbucket.org/haarlem/inhoud.git");
  assert.equal(readFileSync(join(map, "token"), "utf8"), "bb-geheim\n");
  assert.equal(statSync(join(map, "token")).mode & 0o777, 0o600);
  // Zonder token-veld blijft het token; leeg = weg.
  await vraag(beheer, "PUT", "/api/codebron", { soort: "bitbucket", url: "https://bitbucket.org/haarlem/inhoud", tak: "ontwikkel", reden: "andere tak" });
  assert.equal((await vraag(beheer, "GET", "/api/codebron")).json().instelling.heeftToken, true);
  const audit = (await pool.query("SELECT details FROM audit WHERE actie = 'codebron.gewijzigd' ORDER BY id DESC LIMIT 1")).rows[0].details;
  assert.equal(audit.toegang, "ongewijzigd");
});

test("Bitbucket: pull requests en controle", async () => {
  const beheer = await sessie(id.beheer), ontw = await sessie(id.ontw);
  await vraag(beheer, "PUT", "/api/codebron", { soort: "bitbucket", url: "https://bitbucket.org/haarlem/inhoud", tak: "main", reden: "terug naar main" });
  const r = (await vraag(ontw, "GET", "/api/ontwikkelen")).json();
  assert.deepEqual(r.prs.map((x: { nummer: number; door: string; controle: string }) => [x.nummer, x.door, x.controle]), [[7, "Bram", "fout"]]);
  assert.equal(verzoeken.at(-1)!.kop.authorization, "Bearer bb-geheim");
});

test("voorstel in Forgejo: tak, bestanden in dbt/models, pull request; terug naar standaard", async () => {
  const beheer = await sessie(id.beheer);
  assert.equal((await vraag(beheer, "DELETE", "/api/codebron")).statusCode, 200);
  verzoeken.length = 0;
  const cb = new Codebron({ soort: "forgejo", webUrl: "https://git.test.nl/gemeente/inhoud", tak: "main", token: "fj-geheim", standaard: true },
    { publiek: "https://git.test.nl", intern: "http://forgejo:3000" }, nep);
  const pr = await cb.voorstel({ tak: "dataproduct/x", bestanden: { "dbt/models/dataproduct/x.sql": "select 1" }, titel: "Nieuw dataproduct: x", tekst: "t", auteur: { naam: "Anna", email: "anna@test.nl" } });
  assert.deepEqual(pr, { nummer: 5, url: "https://git.test.nl/gemeente/inhoud/pulls/5" });
  assert.deepEqual(verzoeken.map((v) => `${v.methode} ${v.url.replace("http://forgejo:3000/api/v1/repos/gemeente/inhoud", "")}`), ["POST /branches", "POST /contents", "POST /pulls"]);
  assert.equal((verzoeken[1]!.lijf as { files: { path: string }[] }).files[0]!.path, "dbt/models/dataproduct/x.sql");
  assert.match((verzoeken[2]!.lijf as { title: string }).title, /^WIP: /);
});

test("bijwerken: alleen met platform bedienen; een verzoek voor de server", async () => {
  const ontw = await sessie(id.ontw), beheer = await sessie(id.beheer);
  assert.equal((await vraag(ontw, "POST", "/api/codebron/bijwerken")).statusCode, 403);
  assert.equal((await vraag(beheer, "POST", "/api/codebron/bijwerken")).statusCode, 200);
  assert.ok(existsSync(join(map, "verzoek")));
});

test("team in Forgejo: toevoegen en weghalen op e-mail", async () => {
  const gedaan: string[] = [];
  const f: typeof fetch = async (invoer, init = {}) => {
    const url = String(invoer).replace("http://forgejo:3000/api/v1", "");
    if (init.method) { gedaan.push(`${init.method} ${url}`); return new Response(null, { status: 204 }); }
    if (url.startsWith("/orgs/gemeente/teams")) return Response.json([{ id: 3, name: "ontwikkelaars" }]);
    if (url.startsWith("/admin/users")) return Response.json([{ login: "anna", email: "Anna@test.nl" }, { login: "bram", email: "bram@test.nl" }, { login: "beheer", email: "b@test.nl" }]);
    if (url.startsWith("/teams/3/members")) return Response.json([{ login: "bram" }]);
    return Response.json([]);
  };
  const n = await new ForgejoTeam("http://forgejo:3000", "t", f).bijwerken(["anna@test.nl"]);
  assert.equal(n, 2);
  assert.deepEqual(gedaan, ["PUT /teams/3/members/anna", "DELETE /teams/3/members/bram"]);
});
