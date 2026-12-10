// Meldingen over het platform (DF-ADR-022).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type pg from "pg";
import { Bewaker, type Stand } from "../src/bewaker.ts";
import type { Bericht } from "../src/mail.ts";
import { verseDatabase } from "./hulp.ts";

let pool: pg.Pool, eigenaar: pg.Pool;
let klok = new Date("2026-11-30T12:00:00Z");
const post: Bericht[] = [];

before(async () => {
  const d = await verseDatabase("df_portaal_t22");
  pool = d.pool;
  eigenaar = d.eigenaar;
  const groep = async (naam: string, rechten: string[], superadmin = false) =>
    (await pool.query("INSERT INTO groepen (naam, rechten, niveau, superadmin) VALUES ($1, $2, 2, $3) RETURNING id", [naam, rechten, superadmin])).rows[0].id;
  const g1 = await groep("Beheer", ["platform.meldingen", "platform.view"]);
  const g2 = await groep("Analisten", ["platform.view"]);
  const g3 = await groep("Super", [], true);
  // Alertmails aan (DF-ADR-034) bij iedereen behalve super2: die krijgt ze dus niet, ook al is hij superadmin.
  // De analist heeft ze aan maar mist het recht: ook geen mail.
  for (const [email, g, status, mailen] of [["beheer@test.nl", g1, "actief", true], ["analist@test.nl", g2, "actief", true], ["super@test.nl", g3, "actief", true], ["super2@test.nl", g3, "actief", false], ["weg@test.nl", g1, "gedeactiveerd", true]] as const) {
    const a = (await pool.query("INSERT INTO accounts (email, naam, status, meldingen_mailen) VALUES ($1, $1, $2, $3) RETURNING id", [email, status, mailen])).rows[0].id;
    await pool.query("INSERT INTO lidmaatschappen (account, groep) VALUES ($1, $2)", [a, g]);
  }
});
after(async () => { await pool.end(); await eigenaar.end(); });

const s = (t: number) => klok.getTime() / 1000 + t;
const stand = (o: Partial<Stand> = {}): Stand => ({
  onderdelen: [{ naam: "Dagster", stand: "ok" }, { naam: "Garage", stand: "ok" }],
  runs: [{ runId: "oud00000-fout", jobName: "keten", status: "FAILURE", startTime: s(-7200), endTime: s(-7100) }],
  versheid: [{ laag: "ruw_brp", laatst: klok.getTime() - 60_000, tabellen: 18, in_lakekeeper: 18, ritme: "vijf-minuten", stand: "vers" }],
  ...o,
});

test("meldingen: twee keer achter elkaar mis, één mail bij begin en einde, alleen aan wie het recht heeft én de mails aan heeft", async () => {
  const b = new Bewaker(pool, { verstuur: async (x) => { post.push(x); } }, "https://admin.test", () => klok);
  // Een oude mislukte run (van voor het starten) telt niet.
  assert.deepEqual((await b.ronde(stand())).nieuw, []);

  const storing = stand({ onderdelen: [{ naam: "Dagster", stand: "ok" }, { naam: "Garage", stand: "fout", toelichting: "HTTP 503" }] });
  assert.equal((await b.ronde(storing)).nieuw.length, 0, "eerste keer: nog afwachten");
  klok = new Date(klok.getTime() + 60_000);
  assert.deepEqual((await b.ronde(storing)).nieuw.map((x) => x.sleutel), ["onderdeel:Garage"]);
  assert.equal(post.length, 1);
  assert.deepEqual(post[0].aan, ["beheer@test.nl", "super@test.nl"]);
  assert.match(post[0].onderwerp, /1 nieuwe melding/);
  assert.match(post[0].tekst, /Garage antwoordt niet\. HTTP 503/);
  assert.equal((await b.ronde(storing)).nieuw.length, 0, "staat al open: geen tweede mail");
  assert.equal(post.length, 1);

  const r = await b.ronde(stand());
  assert.equal(r.opgelost.length, 1);
  assert.equal(post.length, 2);
  assert.match(post[1].tekst, /Opgelost: Garage antwoordt niet/);
});

test("meldingen: mislukte run meteen en één keer; vastgelopen run en lange rij na twee rondes", async () => {
  post.length = 0;
  const b = new Bewaker(pool, { verstuur: async (x) => { post.push(x); } }, "https://admin.test", () => klok);
  klok = new Date(klok.getTime() + 120_000);
  const mis = stand({ runs: [{ runId: "nieuw000-fout", jobName: "ingestie", status: "FAILURE", startTime: s(-30), endTime: s(-10) }] });
  assert.deepEqual((await b.ronde(mis)).nieuw.map((x) => x.sleutel), ["run:nieuw000-fout"]);
  assert.equal((await b.ronde(mis)).nieuw.length, 0);
  assert.equal(post.length, 1);

  const vast = stand({
    runs: [
      { runId: "vast0000-keten", jobName: "keten", status: "STARTED", startTime: s(-50 * 60), endTime: null },
      { runId: "rij00000-ing", jobName: "ingestie", status: "QUEUED", startTime: null, endTime: null, creationTime: s(-40 * 60) },
    ],
    versheid: [{ laag: "ruw_brp", laatst: klok.getTime() - 3600_000, tabellen: 18, in_lakekeeper: 1, ritme: "vijf-minuten", stand: "onvolledig" }],
  });
  await b.ronde(vast);
  const tweede = await b.ronde(vast);
  assert.deepEqual(tweede.nieuw.map((x) => x.sleutel).sort(), ["laag:ruw_brp", "rij", "vast:vast0000-keten"]);
  assert.match(post.at(-1)!.tekst, /keten loopt al 50 minuten/);
  assert.match(post.at(-1)!.tekst, /1 van de 18 tabellen/);
  const open = (await pool.query("SELECT count(*)::int AS n FROM meldingen WHERE opgelost IS NULL")).rows[0].n;
  assert.equal(open, 3);
});
