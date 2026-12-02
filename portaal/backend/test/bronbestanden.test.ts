// Bronbestanden (DF-ADR-027): bronnen beschrijven, uploaden met controle, status uit de landing.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type pg from "pg";
import type { FastifyInstance } from "fastify";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { bouwApp } from "../src/app.ts";
import { routes } from "../src/routes/index.ts";
import { Sleutels, nieuwToken } from "../src/sleutels.ts";
import { csvKop } from "../src/routes/bronbestanden.ts";
import { verseDatabase, kop, wijzig, GEHEIM, HOST, HERKOMST } from "./hulp.ts";
import type { S3 } from "../src/s3.ts";

let pool: pg.Pool, eigenaar: pg.Pool, app: FastifyInstance;
const klok = new Date("2026-12-02T10:00:00Z");
const sleutels = new Sleutels(GEHEIM);
const id: Record<string, string> = {};
const opslag = new Map<string, Buffer>();
let herladen = 0;

/** Een landingsbucket in het geheugen. */
const nepS3 = {
  async zet(b: string, k: string, lijf: Buffer | string | Readable) {
    const delen: Buffer[] = [];
    if (typeof lijf === "string" || Buffer.isBuffer(lijf)) delen.push(Buffer.from(lijf));
    else for await (const x of lijf) delen.push(Buffer.from(x));
    opslag.set(`${b}/${k}`, Buffer.concat(delen));
  },
  async lees(b: string, k: string) { return opslag.get(`${b}/${k}`) ?? null; },
  async wis(b: string, k: string) { opslag.delete(`${b}/${k}`); },
  async inhoud(b: string, map: string) {
    const onder = [...opslag.keys()].filter((k) => k.startsWith(`${b}/${map}`)).map((k) => k.slice(b.length + 1));
    const mappen = [...new Set(onder.map((k) => k.slice(map.length)).filter((r) => r.includes("/")).map((r) => map + r.split("/")[0] + "/"))];
    const bestanden = onder.filter((k) => !k.slice(map.length).includes("/")).map((k) => ({ sleutel: k, grootte: opslag.get(`${b}/${k}`)!.length, gewijzigd: "2026-12-02T10:00:00Z" }));
    return { mappen, bestanden, meer: false };
  },
  async lijst(b: string, v: string) { return [...opslag.keys()].filter((k) => k.startsWith(`${b}/${v}`)).map((k) => k.slice(b.length + 1)); },
} as unknown as S3;

async function sessie(account: string): Promise<string> {
  const token = nieuwToken();
  await pool.query("INSERT INTO sessies (account, token_hash, apparaat, ip, aangemaakt, laatst_actief, hard_einde) VALUES ($1, $2, 'test', '192.0.2.1', $3, $3, $4)", [
    account, sleutels.sessieHash(token), klok, new Date(klok.getTime() + 12 * 3600_000),
  ]);
  return `__Host-df_portaal=${token}`;
}
const vraag = (cookie: string, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) =>
  app.inject({ method, url, headers: method === "GET" ? kop({ cookie }) : wijzig({ cookie }), payload: method === "GET" ? undefined : JSON.stringify(payload ?? {}) });
const upload = (cookie: string, bron: string, naam: string, inhoud: string | Buffer, type = "application/octet-stream") =>
  app.inject({ method: "PUT", url: `/api/bronbestanden/${bron}/bestanden?bestandsnaam=${encodeURIComponent(naam)}`,
    headers: { host: HOST, origin: HERKOMST, "content-type": type, cookie }, payload: inhoud });

before(async () => {
  const d = await verseDatabase("df_portaal_t27");
  pool = d.pool;
  eigenaar = d.eigenaar;
  app = await bouwApp({ config: d.config, pool, nu: () => klok, landing: nepS3,
    koppelingen: { assets: async () => [{ groep: "ruw_brp" }], herlaadCode: async () => { herladen++; } } as never }, routes);
  const groep = async (naam: string, rechten: string[]) =>
    (await pool.query("INSERT INTO groepen (naam, rechten, niveau) VALUES ($1, $2, 2) RETURNING id", [naam, rechten])).rows[0].id;
  const acc = async (email: string, g: string) => {
    const a = (await pool.query("INSERT INTO accounts (email, naam) VALUES ($1, $1) RETURNING id", [email])).rows[0].id;
    await pool.query("INSERT INTO lidmaatschappen (account, groep) VALUES ($1, $2)", [a, g]);
    return a;
  };
  id.beheer = await acc("beheer@test.nl", await groep("Bronbeheer", ["bronnen.beheren", "bronnen.uploaden"]));
  id.lever = await acc("lever@test.nl", await groep("Aanleveraars", ["bronnen.uploaden"]));
  id.geen = await acc("geen@test.nl", await groep("Anders", ["dataproducten.view"]));
});

after(async () => {
  await app.close();
  await pool.end();
  await eigenaar.end();
});

test("csvKop: scheidingsteken raden, kolommen zoals het werk ze noemt", () => {
  assert.deepEqual(csvKop("﻿ID;BSN;Naam van de straat\r"), ["id", "bsn", "naam_van_de_straat"]);
  assert.deepEqual(csvKop('"Zaak nr","BSN aanvrager",Datum'), ["zaak_nr", "bsn_aanvrager", "datum"]);
});

test("een bron beschrijven: alleen met bronnen.beheren, met controles", async () => {
  const lever = await sessie(id.lever), beheer = await sessie(id.beheer);
  const def = { naam: "mantelzorg", titel: "Mantelzorgers", formaat: "csv", schrijfwijze: "aanvullen", sleutel: "ID", bsn: ["BSN"], weg: "Naam, Telefoon" };
  assert.equal((await vraag(lever, "POST", "/api/bronbestanden", def)).statusCode, 403);
  assert.equal((await vraag(beheer, "POST", "/api/bronbestanden", { ...def, sleutel: [] })).json().fout, "sleutel");
  assert.equal((await vraag(beheer, "POST", "/api/bronbestanden", { ...def, naam: "brp" })).statusCode, 409);
  assert.equal((await vraag(beheer, "POST", "/api/bronbestanden", { ...def, weg: "BSN" })).json().fout, "dubbel");
  const r = await vraag(beheer, "POST", "/api/bronbestanden", def);
  assert.equal(r.statusCode, 201);
  const json = JSON.parse(opslag.get("landing/bestanden/mantelzorg/bron.json")!.toString());
  assert.deepEqual([json.sleutel, json.bsn, json.weg], [["id"], ["bsn"], ["naam", "telefoon"]]);
  assert.equal(herladen, 1, "Dagster herladen");
  assert.equal((await vraag(beheer, "POST", "/api/bronbestanden", def)).statusCode, 409);
});

test("uploaden: controle vooraf, register met SHA-256, status uit de landing", async () => {
  const lever = await sessie(id.lever), geen = await sessie(id.geen), beheer = await sessie(id.beheer);
  const goed = "ID;BSN;Naam;Wijk\n1;999993653;Jan;Noord\n";
  assert.equal((await upload(geen, "mantelzorg", "a.csv", goed)).statusCode, 403);
  assert.equal((await upload(lever, "mantelzorg", "a.xlsx", goed)).json().fout, "formaat");
  assert.match((await upload(lever, "mantelzorg", "a.csv", "ID;Naam\n1;Jan\n")).json().melding, /Kolommen ontbreken: bsn/);
  // Alleen deze route neemt bytes aan; elders blijft het JSON.
  assert.equal((await app.inject({ method: "POST", url: "/api/bronbestanden", headers: { host: HOST, origin: HERKOMST, "content-type": "application/octet-stream", cookie: beheer }, payload: "x" })).statusCode, 415);

  const r = await upload(lever, "mantelzorg", "lijst december.csv", goed);
  assert.equal(r.statusCode, 201);
  const { id: f, sha256 } = r.json();
  assert.equal(sha256, createHash("sha256").update(goed).digest("hex"));
  assert.equal(opslag.get(`landing/bestanden/mantelzorg/nieuw/${f}.csv`)?.toString(), goed, [...opslag.keys()].join(" "));

  const r0 = await vraag(lever, "GET", "/api/bronbestanden/mantelzorg");
  let b = r0.json();
  assert.equal(r0.statusCode, 200, r0.body);
  assert.equal(b.bestanden[0].status, "wacht");
  assert.equal(b.bestanden[0].naam, "lijst december.csv");
  // Het werk heeft het ingelezen en gewist.
  opslag.delete(`landing/bestanden/mantelzorg/nieuw/${f}.csv`);
  opslag.set(`landing/bestanden/mantelzorg/status/${f}.json`, Buffer.from(JSON.stringify({ status: "ingelezen", rijen: 1, gewist: true, op: "2026-12-02T10:05:00Z" })));
  b = (await vraag(lever, "GET", "/api/bronbestanden/mantelzorg")).json();
  assert.deepEqual([b.bestanden[0].status, b.bestanden[0].rijen], ["ingelezen", 1]);
  assert.equal((await vraag(lever, "DELETE", `/api/bronbestanden/mantelzorg/bestanden/${f}`)).statusCode, 409);

  // Een fout: opnieuw (beheer), of terugtrekken (wie het uploadde).
  const g = (await upload(lever, "mantelzorg", "b.csv", goed)).json().id;
  opslag.set(`landing/bestanden/mantelzorg/status/${g}.json`, Buffer.from(JSON.stringify({ status: "fout", fout: "Kolommen ontbreken: id." })));
  b = (await vraag(lever, "GET", "/api/bronbestanden/mantelzorg")).json();
  assert.deepEqual([b.bestanden[0].status, b.bestanden[0].fout], ["fout", "Kolommen ontbreken: id."]);
  assert.equal((await vraag(lever, "POST", `/api/bronbestanden/mantelzorg/bestanden/${g}/opnieuw`)).statusCode, 403);
  assert.equal((await vraag(beheer, "POST", `/api/bronbestanden/mantelzorg/bestanden/${g}/opnieuw`)).statusCode, 200);
  assert.equal(opslag.has(`landing/bestanden/mantelzorg/status/${g}.json`), false);
  assert.equal((await vraag(lever, "DELETE", `/api/bronbestanden/mantelzorg/bestanden/${g}`)).statusCode, 200);
  assert.equal(opslag.has(`landing/bestanden/mantelzorg/nieuw/${g}.csv`), false);

  const lijst = (await vraag(lever, "GET", "/api/bronbestanden")).json();
  assert.deepEqual([lijst.bronnen[0].naam, lijst.bronnen[0].bestanden, lijst.kanBeheren], ["mantelzorg", 1, false]);
  const audit = (await pool.query(`SELECT actie FROM audit WHERE actie ~ '^(bestandsbron|bronbestand)[.]' ORDER BY id`)).rows.map((x) => x.actie);
  assert.deepEqual(audit, ["bestandsbron.gemaakt", "bronbestand.geupload", "bronbestand.geupload", "bronbestand.opnieuw", "bronbestand.teruggetrokken"]);
});

test("de verkenner over de landing: mappen, bestanden, en de oorspronkelijke naam uit het register", async () => {
  const lever = await sessie(id.lever), geen = await sessie(id.geen);
  opslag.set("landing/belastingen/aanslag/aanslagen_20261201.csv", Buffer.from("x;y\n"));
  assert.equal((await vraag(geen, "GET", "/api/landing")).statusCode, 403);
  const top = (await vraag(lever, "GET", "/api/landing")).json();
  assert.deepEqual(top.mappen.map((m: { naam: string }) => m.naam).sort(), ["belastingen", "bestanden"]);
  const bel = (await vraag(lever, "GET", "/api/landing?map=belastingen/aanslag")).json();
  assert.deepEqual(bel.bestanden.map((b: { naam: string; grootte: number }) => [b.naam, b.grootte]), [["aanslagen_20261201.csv", 4]]);
  const f = (await upload(lever, "mantelzorg", "lijst januari.csv", "ID;BSN\n1;999993653\n")).json().id;
  const nieuw = (await vraag(lever, "GET", "/api/landing?map=bestanden/mantelzorg/nieuw/")).json();
  const b = nieuw.bestanden.find((x: { naam: string }) => x.naam === `${f}.csv`);
  assert.deepEqual([b.oorspronkelijk, b.door, b.status], ["lijst januari.csv", "lever@test.nl", "wacht"]);
  assert.equal((await vraag(lever, "GET", "/api/landing?map=../geheim")).statusCode, 400);
});

test("S3: een lege queryparameter blijft leeg in de handtekening (prefix=)", async () => {
  const { S3 } = await import("../src/s3.ts");
  const s = new S3({ url: "http://garage:3900", sleutel: "GK1", geheim: "g" }, fetch, () => new Date("2026-12-02T10:00:00Z"));
  assert.equal(s.ondertekend("GET", "landing", "", { "list-type": "2", prefix: "", delimiter: "/" }).url,
    "http://garage:3900/landing?delimiter=%2F&list-type=2&prefix=");
  assert.equal(s.ondertekend("PUT", "landing", "a b/c.csv").url, "http://garage:3900/landing/a%20b/c.csv");
});
