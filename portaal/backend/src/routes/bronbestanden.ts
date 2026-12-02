/**
 * Bronbestanden (DF-ADR-027): bestandsbronnen beschrijven en bestanden uploaden.
 *
 * Een bestandsbron zegt hoe een soort bestand gelezen wordt: formaat, sleutel,
 * welke kolommen een BSN zijn (die worden bij het inlezen een pseudoniem) en
 * welke er niet in mogen. Het portaal zet de beschrijving en de bestanden in de
 * landingsbucket; het werk leest ze in en zet er een status naast. Het register
 * (wie, wat, wanneer, SHA-256) blijft in het portaal, ook als het bestand na het
 * inlezen uit de landing is gewist.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, open, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { AppFout } from "../app.js";
import { schrijfAudit } from "../audit.js";
import type { Recht } from "../persoon.js";
import { readFile } from "node:fs/promises";

const BUCKET = "landing";
const MAP = "bestanden";
export const MAX_GROOTTE = 200 * 1024 * 1024;
const NAAM = /^[a-z][a-z0-9_]{1,29}$/;
/** Namen van bronnen en lagen die al bestaan of gereserveerd zijn. */
export const GERESERVEERD = new Set(["brp", "bag", "woz", "belastingen", "mor", "zaken", "sociaal", "pdok", "bron", "bestanden", "uniform", "dataproduct", "dwh"]);

/** Een kop zoals het werk hem leest (ingestie/landing.py: kolom()). */
export const kolom = (k: string) => k.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

interface Definitie {
  naam: string; titel: string; omschrijving: string; formaat: "csv" | "xlsx"; schrijfwijze: "vervangen" | "aanvullen";
  sleutel: string[]; bsn: string[]; weg: string[]; eigenaar: string | null;
}

function definitieUit(lijf: unknown, naamUitPad?: string): Definitie {
  const b = (lijf ?? {}) as Record<string, unknown>;
  const lijst = (v: unknown) => [...new Set((Array.isArray(v) ? v : String(v ?? "").split(/[,;\n]/)).map((x) => kolom(String(x))).filter(Boolean))].slice(0, 50);
  const naam = naamUitPad ?? String(b.naam ?? "").trim().toLowerCase();
  if (!NAAM.test(naam)) throw new AppFout(400, "naam", "De naam is 2 tot 30 tekens: kleine letters, cijfers en _, en begint met een letter.");
  const titel = String(b.titel ?? "").trim();
  if (!titel || titel.length > 120) throw new AppFout(400, "titel", "Geef een titel (hoogstens 120 tekens).");
  const formaat = b.formaat === "xlsx" ? "xlsx" : b.formaat === "csv" ? "csv" : null;
  if (!formaat) throw new AppFout(400, "formaat", "Kies CSV of Excel.");
  const schrijfwijze = b.schrijfwijze === "aanvullen" ? "aanvullen" : b.schrijfwijze === "vervangen" ? "vervangen" : null;
  if (!schrijfwijze) throw new AppFout(400, "schrijfwijze", "Kies vervangen of aanvullen.");
  const sleutel = lijst(b.sleutel), bsn = lijst(b.bsn), weg = lijst(b.weg);
  if (schrijfwijze === "aanvullen" && !sleutel.length) throw new AppFout(400, "sleutel", "Aanvullen vraagt een sleutel: de kolom(men) die een regel uniek maken.");
  const dubbel = bsn.find((k) => weg.includes(k) || sleutel.includes(k));
  if (dubbel) throw new AppFout(400, "dubbel", `De kolom ${dubbel} staat bij BSN én bij sleutel of weglaten.`);
  return { naam, titel, omschrijving: String(b.omschrijving ?? "").trim().slice(0, 2000), formaat, schrijfwijze, sleutel, bsn, weg, eigenaar: null };
}

/** De kolommen in de eerste regel van een CSV (UTF-8, ; , tab of |), zoals het werk ze leest. */
export function csvKop(eersteRegel: string): string[] {
  const r = eersteRegel.replace(/^﻿/, "").replace(/\r$/, "");
  const teken = [";", ",", "\t", "|"].reduce((a, b) => (r.split(b).length > r.split(a).length ? b : a));
  const uit: string[] = [];
  let veld = "", tussen = false;
  for (let i = 0; i < r.length; i++) {
    const c = r[i]!;
    if (c === '"') { if (tussen && r[i + 1] === '"') { veld += '"'; i++; } else tussen = !tussen; }
    else if (c === teken && !tussen) { uit.push(veld); veld = ""; }
    else veld += c;
  }
  uit.push(veld);
  return uit.map(kolom).filter(Boolean);
}

export async function bronbestandenRoutes(app: FastifyInstance): Promise<void> {
  const d = app.diensten;
  const landing = () => {
    if (!d.landing) throw new AppFout(503, "geen-landing", "Het portaal kan (nog) niet in de landingsbucket schrijven.");
    return d.landing;
  };
  const magEen = (req: FastifyRequest, ...r: Recht[]) => {
    const p = req.persoon;
    if (!p) throw new AppFout(401, "niet-ingelogd", "Log eerst in.");
    if (!r.some((x) => p.rechten.has(x))) throw new AppFout(403, "geen-recht", "Daarvoor heb je geen recht.");
    return p;
  };

  const schrijfDefinitie = async (def: Definitie) => {
    const json = JSON.stringify({ ...def, eigenaar: undefined }, null, 1);
    await landing().zet(BUCKET, `${MAP}/${def.naam}/bron.json`, json, Buffer.byteLength(json), "application/json");
    // Dagster moet de nieuwe of gewijzigde bron kennen; mislukt dat, dan bij de volgende herstart.
    await d.koppelingen.herlaadCode().catch((e) => app.log.warn({ err: e }, "Dagster herladen mislukt"));
  };

  /** Werkt de status bij van bestanden die nog wachten, uit wat het werk in de landing zette. */
  const bijwerken = async (bron: string) => {
    const wacht = (await d.pool.query(`SELECT id FROM bronbestanden WHERE bron = $1 AND status = 'wacht'`, [bron])).rows;
    if (!wacht.length || !d.landing) return;
    for (const { id } of wacht) {
      const s = await d.landing.lees(BUCKET, `${MAP}/${bron}/status/${id}.json`).catch(() => null);
      if (!s) continue;
      const st = JSON.parse(s.toString("utf8")) as { status: string; rijen?: number; fout?: string; op?: string };
      if (st.status !== "ingelezen" && st.status !== "fout") continue;
      await d.pool.query(
        `UPDATE bronbestanden SET status = $2, rijen = $3, fout = $4, verwerkt_op = coalesce($5::timestamptz, now()) WHERE id = $1 AND status = 'wacht'`,
        [id, st.status, st.rijen ?? null, st.fout?.slice(0, 2000) ?? null, st.op ?? null]);
    }
  };

  app.get("/api/bronbestanden", async (req) => {
    magEen(req, "bronnen.uploaden", "bronnen.beheren");
    const r = await d.pool.query(
      `SELECT b.naam, b.titel, b.omschrijving, b.formaat, b.schrijfwijze, b.sleutel, b.bsn, b.weg, b.gewijzigd_op,
              e.email AS eigenaar,
              (SELECT count(*)::int FROM bronbestanden f WHERE f.bron = b.naam AND f.status <> 'weg') AS bestanden,
              (SELECT max(op) FROM bronbestanden f WHERE f.bron = b.naam AND f.status <> 'weg') AS laatste_upload,
              (SELECT status FROM bronbestanden f WHERE f.bron = b.naam AND f.status <> 'weg' ORDER BY op DESC LIMIT 1) AS laatste_status
         FROM bestandsbronnen b LEFT JOIN accounts e ON e.id = b.eigenaar ORDER BY b.titel`);
    // De vaste bronnen (database, API, nachtelijk bestand) uit de beschrijving die het werk schrijft:
    // alleen te bekijken, zodat de verkenner het hele aanbod toont.
    const beschrijving = await readFile(d.config.ingestieBeschrijving, "utf8").then(JSON.parse).catch(() => null) as
      { bronnen?: Record<string, { soort: string }> } | null;
    const vasteBronnen = Object.entries(beschrijving?.bronnen ?? {})
      .filter(([, b]) => b.soort !== "upload")
      .map(([naam, b]) => ({ naam, ...b }));
    return { bronnen: r.rows, vasteBronnen, kanBeheren: req.persoon!.rechten.has("bronnen.beheren"), kanUploaden: req.persoon!.rechten.has("bronnen.uploaden"), landing: !!d.landing };
  });

  app.post("/api/bronbestanden", async (req, antwoord) => {
    const p = magEen(req, "bronnen.beheren");
    const def = definitieUit(req.body);
    if (GERESERVEERD.has(def.naam)) throw new AppFout(409, "naam-bezet", `De naam ${def.naam} is al van een andere bron.`);
    const bestaat = (await d.pool.query(`SELECT 1 FROM bestandsbronnen WHERE naam = $1`, [def.naam])).rowCount;
    if (bestaat) throw new AppFout(409, "naam-bezet", `Er is al een bestandsbron ${def.naam}.`);
    const groepen = await d.koppelingen.assets().then((a) => new Set(a.map((x) => x.groep))).catch(() => new Set<string>());
    if (groepen.has(`ruw_${def.naam}`)) throw new AppFout(409, "naam-bezet", `De laag ruw_${def.naam} bestaat al.`);
    landing();
    await d.pool.query(
      `INSERT INTO bestandsbronnen (naam, titel, omschrijving, formaat, schrijfwijze, sleutel, bsn, weg, eigenaar, gemaakt_door)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)`,
      [def.naam, def.titel, def.omschrijving, def.formaat, def.schrijfwijze, def.sleutel, def.bsn, def.weg, p.id]);
    await schrijfDefinitie(def);
    await schrijfAudit(d.pool, { account: p.id, actie: "bestandsbron.gemaakt", doel: def.naam, ip: req.ip, resultaat: "ok", details: { ...def } });
    antwoord.code(201);
    return { naam: def.naam };
  });

  app.put<{ Params: { naam: string } }>("/api/bronbestanden/:naam", async (req) => {
    const p = magEen(req, "bronnen.beheren");
    const oud = (await d.pool.query(`SELECT naam FROM bestandsbronnen WHERE naam = $1`, [req.params.naam])).rows[0];
    if (!oud) throw new AppFout(404, "onbekend", "Deze bestandsbron bestaat niet.");
    const def = definitieUit(req.body, req.params.naam);
    landing();
    await d.pool.query(
      `UPDATE bestandsbronnen SET titel=$2, omschrijving=$3, formaat=$4, schrijfwijze=$5, sleutel=$6, bsn=$7, weg=$8, gewijzigd_op=now() WHERE naam=$1`,
      [def.naam, def.titel, def.omschrijving, def.formaat, def.schrijfwijze, def.sleutel, def.bsn, def.weg]);
    await schrijfDefinitie(def);
    await schrijfAudit(d.pool, { account: p.id, actie: "bestandsbron.gewijzigd", doel: def.naam, ip: req.ip, resultaat: "ok", details: { ...def } });
    return { naam: def.naam };
  });

  app.get<{ Params: { naam: string } }>("/api/bronbestanden/:naam", async (req) => {
    magEen(req, "bronnen.uploaden", "bronnen.beheren");
    const b = (await d.pool.query(
      `SELECT b.*, e.email AS eigenaar_email FROM bestandsbronnen b LEFT JOIN accounts e ON e.id = b.eigenaar WHERE b.naam = $1`, [req.params.naam])).rows[0];
    if (!b) throw new AppFout(404, "onbekend", "Deze bestandsbron bestaat niet.");
    await bijwerken(req.params.naam).catch((e) => req.log.warn({ err: e }, "status uit de landing niet gelezen"));
    const f = await d.pool.query(
      `SELECT f.id, f.naam, f.formaat, f.grootte, f.sha256, f.kolommen, f.op, f.status, f.rijen, f.fout, f.verwerkt_op, a.email AS door, a.id = $2 AS eigen
         FROM bronbestanden f JOIN accounts a ON a.id = f.door WHERE f.bron = $1 ORDER BY f.op DESC LIMIT 200`, [req.params.naam, req.persoon!.id]);
    return { bron: b, bestanden: f.rows, maxGrootte: MAX_GROOTTE };
  });

  // Uploaden: de bytes zelf (application/octet-stream), met de bestandsnaam in de query.
  // Via een tijdelijk bestand: dan zijn grootte en SHA-256 bekend voor het naar Garage gaat.
  app.addContentTypeParser("application/octet-stream", (_req, lading, klaar) => klaar(null, lading));
  app.put<{ Params: { naam: string }; Querystring: { bestandsnaam?: string } }>(
    "/api/bronbestanden/:naam/bestanden", { bodyLimit: MAX_GROOTTE }, async (req, antwoord) => {
      const p = magEen(req, "bronnen.uploaden");
      const b = (await d.pool.query(`SELECT * FROM bestandsbronnen WHERE naam = $1`, [req.params.naam])).rows[0] as
        (Definitie & { formaat: "csv" | "xlsx" }) | undefined;
      if (!b) throw new AppFout(404, "onbekend", "Deze bestandsbron bestaat niet.");
      const s3 = landing();
      const naam = String(req.query.bestandsnaam ?? "").replace(/[\\/\u0000-\u001f]/g, "_").trim().slice(0, 255);
      const ext = naam.toLowerCase().endsWith(".xlsx") ? "xlsx" : naam.toLowerCase().endsWith(".csv") ? "csv" : null;
      if (!naam || !ext) throw new AppFout(400, "soort", "Alleen .csv of .xlsx.");
      if (ext !== b.formaat) throw new AppFout(400, "formaat", `Deze bron verwacht ${b.formaat === "csv" ? "een CSV-bestand" : "een Excel-bestand (.xlsx)"}.`);

      const map = await mkdtemp(join(tmpdir(), "bron-"));
      const pad = join(map, "upload");
      try {
        const hash = createHash("sha256");
        let grootte = 0;
        const teller = new Transform({
          transform(stuk: Buffer, _e, door) {
            grootte += stuk.length;
            if (grootte > MAX_GROOTTE) return door(new AppFout(413, "te-groot", `Hoogstens ${MAX_GROOTTE / 1024 / 1024} MB.`));
            hash.update(stuk);
            door(null, stuk);
          },
        });
        await pipeline(req.body as NodeJS.ReadableStream, teller, createWriteStream(pad));
        if (!grootte) throw new AppFout(400, "leeg", "Het bestand is leeg.");

        // Controleren voor het de landing in gaat.
        const kop = Buffer.alloc(Math.min(grootte, 64 * 1024));
        const fh = await open(pad, "r");
        await fh.read(kop, 0, kop.length, 0);
        await fh.close();
        let kolommen: string[] = [];
        if (ext === "xlsx") {
          if (kop.subarray(0, 2).toString("latin1") !== "PK") throw new AppFout(400, "geen-excel", "Dit is geen Excel-bestand (.xlsx).");
        } else {
          const tekst = kop.toString("utf8");
          if (tekst.includes("\u0000")) throw new AppFout(400, "geen-tekst", "Dit lijkt geen CSV-bestand (tekst in UTF-8).");
          kolommen = csvKop(tekst.split("\n", 1)[0] ?? "");
          const mist = [...b.sleutel, ...b.bsn].filter((k) => !kolommen.includes(k));
          if (mist.length) throw new AppFout(400, "kolommen", `Kolommen ontbreken: ${mist.join(", ")}. Gevonden: ${kolommen.join(", ") || "geen"}.`);
        }

        const id = randomUUID();
        await s3.zet(BUCKET, `${MAP}/${b.naam}/nieuw/${id}.${ext}`, createReadStream(pad), (await stat(pad)).size,
          ext === "csv" ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        const sha = hash.digest("hex");
        await d.pool.query(
          `INSERT INTO bronbestanden (id, bron, naam, formaat, grootte, sha256, kolommen, door) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [id, b.naam, naam, ext, grootte, sha, kolommen, p.id]);
        await schrijfAudit(d.pool, { account: p.id, actie: "bronbestand.geupload", doel: `${b.naam}/${id}`, ip: req.ip, resultaat: "ok",
          details: { bestandsnaam: naam, grootte, sha256: sha } });
        antwoord.code(201);
        return { id, sha256: sha, grootte, kolommen };
      } finally {
        await rm(map, { recursive: true, force: true });
      }
    });

  /**
   * De verkenner over de landingsbucket: wat er in een map staat. Alleen namen,
   * groottes en tijden; de inhoud kan BSN's bevatten en is hier niet te openen.
   * Bij geüploade bestanden staan de oorspronkelijke naam en wie het aanleverde.
   */
  app.get<{ Querystring: { map?: string } }>("/api/landing", async (req) => {
    magEen(req, "bronnen.uploaden", "bronnen.beheren");
    let map = String(req.query.map ?? "").replace(/^\/+/, "");
    if (map && !map.endsWith("/")) map += "/";
    if (map.split("/").some((x) => x === ".." || x === ".") || map.length > 500) throw new AppFout(400, "map", "Ongeldige map.");
    const inhoud = await landing().inhoud(BUCKET, map);
    const ids = inhoud.bestanden.map((b) => /^bestanden\/[^/]+\/nieuw\/([0-9a-f-]{36})\.(csv|xlsx)$/.exec(b.sleutel)?.[1]).filter((x): x is string => !!x);
    const register = new Map<string, { naam: string; door: string; status: string }>();
    if (ids.length) {
      const r = await d.pool.query(
        `SELECT f.id, f.naam, a.email AS door, f.status FROM bronbestanden f JOIN accounts a ON a.id = f.door WHERE f.id = ANY($1::uuid[])`, [ids]);
      for (const x of r.rows) register.set(x.id, x);
    }
    return {
      map,
      mappen: inhoud.mappen.map((m) => ({ pad: m, naam: m.slice(map.length).replace(/\/$/, "") })),
      bestanden: inhoud.bestanden.map((b) => {
        const id = /\/nieuw\/([0-9a-f-]{36})\./.exec(b.sleutel)?.[1];
        const reg = id ? register.get(id) : undefined;
        return { pad: b.sleutel, naam: b.sleutel.slice(map.length), grootte: b.grootte, gewijzigd: b.gewijzigd,
          ...(reg ? { oorspronkelijk: reg.naam, door: reg.door, status: reg.status } : {}) };
      }),
      meer: inhoud.meer,
    };
  });

  /** Een bestand dat nog niet is ingelezen, terugtrekken: uit de landing, in het register 'weg'. */
  app.delete<{ Params: { naam: string; id: string } }>("/api/bronbestanden/:naam/bestanden/:id", async (req) => {
    const p = magEen(req, "bronnen.uploaden", "bronnen.beheren");
    const f = (await d.pool.query(`SELECT * FROM bronbestanden WHERE id = $1 AND bron = $2`, [req.params.id, req.params.naam]).catch(() => ({ rows: [] }))).rows[0];
    if (!f) throw new AppFout(404, "onbekend", "Dit bestand bestaat niet.");
    if (f.door !== p.id && !p.rechten.has("bronnen.beheren")) throw new AppFout(403, "niet-eigen", "Alleen wie het uploadde of wie bronnen beheert, kan het terugtrekken.");
    if (f.status !== "wacht" && f.status !== "fout") throw new AppFout(409, "al-ingelezen", "Dit bestand is al ingelezen; het staat niet meer in de landing.");
    await landing().wis(BUCKET, `${MAP}/${f.bron}/nieuw/${f.id}.${f.formaat}`);
    await landing().wis(BUCKET, `${MAP}/${f.bron}/status/${f.id}.json`);
    await d.pool.query(`UPDATE bronbestanden SET status = 'weg', verwerkt_op = now() WHERE id = $1`, [f.id]);
    await schrijfAudit(d.pool, { account: p.id, actie: "bronbestand.teruggetrokken", doel: `${f.bron}/${f.id}`, ip: req.ip, resultaat: "ok", details: { bestandsnaam: f.naam } });
    return { status: "weg" };
  });

  /** Een bestand met een fout opnieuw laten inlezen (na het aanpassen van de beschrijving). */
  app.post<{ Params: { naam: string; id: string } }>("/api/bronbestanden/:naam/bestanden/:id/opnieuw", async (req) => {
    const p = magEen(req, "bronnen.beheren");
    const f = (await d.pool.query(`SELECT * FROM bronbestanden WHERE id = $1 AND bron = $2`, [req.params.id, req.params.naam]).catch(() => ({ rows: [] }))).rows[0];
    if (!f) throw new AppFout(404, "onbekend", "Dit bestand bestaat niet.");
    if (f.status !== "fout") throw new AppFout(409, "geen-fout", "Alleen een bestand met een fout kan opnieuw.");
    await landing().wis(BUCKET, `${MAP}/${f.bron}/status/${f.id}.json`);
    await d.pool.query(`UPDATE bronbestanden SET status = 'wacht', fout = NULL, verwerkt_op = NULL WHERE id = $1`, [f.id]);
    await schrijfAudit(d.pool, { account: p.id, actie: "bronbestand.opnieuw", doel: `${f.bron}/${f.id}`, ip: req.ip, resultaat: "ok", details: {} });
    return { status: "wacht" };
  });
}
