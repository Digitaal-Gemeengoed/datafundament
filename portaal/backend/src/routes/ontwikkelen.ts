/**
 * Ontwikkelen (DF-ADR-028): de Werkplaats openen, zien wat er openstaat (pull
 * requests met de uitkomst van de controle), en een dataproduct voorstellen.
 *
 * Een voorstel is een pull request met twee bestanden: de SQL van het model en een
 * eigen YAML met omschrijving, privacylabels en tests. Het portaal schrijft nooit
 * naar main: de controle draait, iemand anders keurt goed, dan rolt het uit.
 * Zonder token voor GitHub geeft het portaal de bestanden terug om zelf in te zetten.
 */
import type { FastifyInstance } from "fastify";
import { readFile } from "node:fs/promises";
import { AppFout } from "../app.js";
import { vereis } from "../toegang.js";
import { schrijfAudit } from "../audit.js";
import { eigenWerkplek, wijzigWerkplek } from "./werkplekken.js";

const NAAM = /^[a-z][a-z0-9_]{2,40}$/;
const KOLOM = /^[a-z_][a-z0-9_]*$/;
const PRIVACY = new Set(["", "persoonsgegeven", "bijzonder"]);

export interface Voorstel {
  naam: string; omschrijving: string; bron: string; kolommen: { naam: string; privacy: string }[];
  filter: string; groeperen: string[];
}

/** De SQL en YAML van een voorgesteld dataproduct; gooit bij iets dat niet klopt. */
export function maakDataproduct(v: Voorstel, bronnen: Map<string, { kolommen: string[]; privacy: Map<string, string> }>): { sql: string; yml: string } {
  if (!NAAM.test(v.naam)) throw new AppFout(400, "naam", "De naam is 3 tot 41 tekens: kleine letters, cijfers en _, en begint met een letter.");
  const omschrijving = v.omschrijving.trim();
  if (omschrijving.length < 10) throw new AppFout(400, "omschrijving", "Beschrijf in een zin wat het dataproduct is en voor wie.");
  const bron = bronnen.get(v.bron);
  if (!bron) throw new AppFout(400, "bron", "Kies een model uit de uniforme laag of een dataproduct als basis.");
  if (!v.kolommen.length) throw new AppFout(400, "kolommen", "Kies minstens één kolom.");
  for (const k of [...v.kolommen.map((x) => x.naam), ...v.groeperen]) {
    if (!KOLOM.test(k) || !bron.kolommen.includes(k)) throw new AppFout(400, "kolom", `De kolom ${k} staat niet in ${v.bron}.`);
  }
  for (const k of v.kolommen) if (!PRIVACY.has(k.privacy)) throw new AppFout(400, "privacy", `Onbekend label bij ${k.naam}.`);
  const filter = v.filter.trim();
  if (filter.includes(";") || filter.length > 2000) throw new AppFout(400, "filter", "Het filter is één voorwaarde, zonder ';'.");
  // Geen label wegnemen: wat in de basis persoonsgegeven is, blijft het minstens.
  const label = (k: { naam: string; privacy: string }) => k.privacy || bron.privacy.get(k.naam) || "";

  const [schema, model] = v.bron.split(".") as [string, string];
  const kols = v.kolommen.map((k) => k.naam);
  const sql = [
    `-- Dataproduct: ${omschrijving.replace(/\n/g, " ")}`,
    `-- Voorgesteld via het portaal (Ontwikkelen → Nieuw dataproduct, DF-ADR-028).`,
    `-- Pas gerust aan in de Werkplaats; de controle bij de pull request draait dbt build op testdata.`,
    "select",
    v.groeperen.length
      ? [...v.groeperen.map((g) => `    ${g}`), "    count(*) as aantal"].join(",\n")
      : kols.map((k) => `    ${k}`).join(",\n"),
    `from {{ ref('${model}') }}`,
    ...(filter ? [`where ${filter}`] : []),
    ...(v.groeperen.length ? [`group by ${v.groeperen.join(", ")}`] : []),
    "",
  ].join("\n");
  void schema;

  const yamlTekst = (s: string) => JSON.stringify(s);
  const uitKols = v.groeperen.length
    ? [...v.groeperen.map((g) => ({ naam: g, privacy: label({ naam: g, privacy: v.kolommen.find((k) => k.naam === g)?.privacy ?? "" }) })), { naam: "aantal", privacy: "" }]
    : v.kolommen.map((k) => ({ naam: k.naam, privacy: label(k) }));
  const yml = [
    "version: 2",
    "",
    "models:",
    `  - name: ${v.naam}`,
    `    description: ${yamlTekst(`Dataproduct: ${omschrijving}`)}`,
    "    columns:",
    ...uitKols.flatMap((k, i) => [
      `      - name: ${k.naam}`,
      ...(k.privacy ? [`        config: {meta: {privacy: ${k.privacy}}}`] : []),
      ...(i === 0 ? ["        tests: [not_null]"] : []),
    ]),
    "",
  ].join("\n");
  return { sql, yml };
}

interface PR { nummer: number; titel: string; door: string; url: string; concept: boolean; bijgewerkt: string; controle: string | null }

export async function ontwikkelenRoutes(app: FastifyInstance): Promise<void> {
  const d = app.diensten;
  const gh = async <T>(pad: string, init: RequestInit = {}): Promise<T> => {
    const r = await fetch(`https://api.github.com/repos/${d.config.github.repo}${pad}`, {
      ...init,
      headers: { accept: "application/vnd.github+json", "user-agent": "datafundament-portaal", "x-github-api-version": "2022-11-28",
        ...(d.config.github.token ? { authorization: `Bearer ${d.config.github.token}` } : {}), ...(init.headers ?? {}) },
    });
    if (!r.ok) throw new AppFout(502, "github", `GitHub antwoordde ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r.json() as Promise<T>;
  };

  let bewaard: { tot: number; prs: PR[]; main: string | null } | null = null;
  app.get("/api/ontwikkelen", async (req) => {
    vereis(req, "ontwikkelen");
    const p = req.persoon!;
    const werkplek = await eigenWerkplek(app, p.id, p.email);
    let fout: string | null = null;
    if (!bewaard || bewaard.tot < Date.now()) {
      try {
        const lijst = await gh<{ number: number; title: string; user: { login: string }; html_url: string; draft: boolean; updated_at: string; head: { sha: string } }[]>(
          "/pulls?state=open&per_page=10&sort=updated&direction=desc");
        const controle = async (sha: string) => {
          const c = await gh<{ check_runs: { status: string; conclusion: string | null }[] }>(`/commits/${sha}/check-runs?per_page=20`).catch(() => null);
          if (!c || !c.check_runs.length) return null;
          if (c.check_runs.some((x) => x.status !== "completed")) return "bezig";
          return c.check_runs.every((x) => ["success", "skipped", "neutral"].includes(x.conclusion ?? "")) ? "goed" : "fout";
        };
        const prs = await Promise.all(lijst.map(async (x) => ({
          nummer: x.number, titel: x.title, door: x.user.login, url: x.html_url, concept: x.draft, bijgewerkt: x.updated_at, controle: await controle(x.head.sha),
        })));
        const main = await gh<{ sha: string }>("/commits/main").then((c) => controle(c.sha)).catch(() => null);
        bewaard = { tot: Date.now() + 2 * 60_000, prs, main };
      } catch (e) {
        fout = e instanceof AppFout ? e.message : "GitHub is niet bereikbaar.";
      }
    }
    return {
      werkplaatsUrl: d.config.werkplaats?.url || null, werkplek, inactiefNaMin: d.config.werkplaats?.inactiefNaMin ?? 20, repo: `https://github.com/${d.config.github.repo}`,
      kanVoorstellen: !!d.config.github.token, prs: bewaard?.prs ?? [], main: bewaard?.main ?? null, fout,
    };
  });

  /** De eigen werkplek starten of stoppen (aanmaken en weggooien doet de beheerder). */
  app.post("/api/ontwikkelen/werkplek", async (req) => {
    vereis(req, "ontwikkelen");
    const actie = String((req.body as { actie?: string } | null)?.actie ?? "");
    if (actie !== "starten" && actie !== "stoppen") throw new AppFout(400, "actie", "Starten of stoppen.");
    await wijzigWerkplek(app, req, req.persoon!.id, actie);
    return { ok: true };
  });

  /** De modellen die als basis kunnen dienen, met kolommen en labels (uit het manifest van dbt). */
  const basis = async () => {
    const m = await readFile(d.config.dbtManifest, "utf8").then(JSON.parse).catch(() => null) as { nodes?: Record<string, any> } | null;
    const uit = new Map<string, { kolommen: string[]; privacy: Map<string, string>; omschrijving: string }>();
    for (const n of Object.values(m?.nodes ?? {})) {
      if (n.resource_type !== "model" || n.config?.database === "dwh") continue;
      const schema = n.config?.schema ?? n.schema;
      if (schema !== "uniform" && schema !== "dataproduct") continue;
      const kols = Object.values<any>(n.columns ?? {});
      uit.set(`${schema}.${n.alias ?? n.name}`, {
        kolommen: kols.map((c) => String(c.name)),
        privacy: new Map(kols.filter((c) => c.meta?.privacy ?? c.config?.meta?.privacy).map((c) => [String(c.name), String(c.meta?.privacy ?? c.config?.meta?.privacy)])),
        omschrijving: n.description ?? "",
      });
    }
    // Kolommen die niet in YAML staan, kent het manifest niet: neem ze uit de catalogus.
    if (d.catalogus?.kolommen) {
      const cat = await d.catalogus.kolommen((l) => l === "uniform" || l === "dataproduct").catch(() => null);
      for (const [laag, tabellen] of cat ?? []) for (const [tabel, kols] of tabellen) {
        const b = uit.get(`${laag}.${tabel}`);
        if (b) for (const k of kols) if (!b.kolommen.includes(k.naam) && !k.naam.startsWith("_dlt")) b.kolommen.push(k.naam);
      }
    }
    return uit;
  };

  app.get("/api/ontwikkelen/basis", async (req) => {
    vereis(req, "ontwikkelen");
    const b = await basis();
    return { modellen: [...b.entries()].map(([naam, x]) => ({ naam, omschrijving: x.omschrijving, kolommen: x.kolommen.map((k) => ({ naam: k, privacy: x.privacy.get(k) ?? null })) })) };
  });

  app.post("/api/ontwikkelen/dataproduct", async (req, antwoord) => {
    vereis(req, "ontwikkelen");
    const p = req.persoon!;
    const b = (req.body ?? {}) as Partial<Voorstel> & { indienen?: boolean };
    const v: Voorstel = {
      naam: String(b.naam ?? "").trim(), omschrijving: String(b.omschrijving ?? ""), bron: String(b.bron ?? ""),
      kolommen: Array.isArray(b.kolommen) ? b.kolommen.map((k) => ({ naam: String(k?.naam ?? ""), privacy: String(k?.privacy ?? "") })) : [],
      filter: String(b.filter ?? ""), groeperen: Array.isArray(b.groeperen) ? b.groeperen.map(String) : [],
    };
    const bronnen = await basis();
    if (bronnen.has(`dataproduct.${v.naam}`)) throw new AppFout(409, "bestaat", `Er is al een dataproduct ${v.naam}.`);
    const { sql, yml } = maakDataproduct(v, bronnen);
    const bestanden = { [`transformatie/models/dataproduct/${v.naam}.sql`]: sql, [`transformatie/models/dataproduct/${v.naam}.yml`]: yml };
    if (!b.indienen) return { bestanden };
    if (!d.config.github.token) throw new AppFout(409, "geen-token", "Het portaal kan (nog) geen pull request maken: er is geen token voor GitHub. Zet de bestanden in je Werkplaats.");

    const tak = `dataproduct/${v.naam}`;
    const main = await gh<{ object: { sha: string } }>("/git/ref/heads/main");
    await gh("/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${tak}`, sha: main.object.sha }) });
    for (const [pad, inhoud] of Object.entries(bestanden)) {
      await gh(`/contents/${pad}`, { method: "PUT", body: JSON.stringify({
        message: `Nieuw dataproduct ${v.naam}: ${pad.split("/").at(-1)}`, branch: tak, content: Buffer.from(inhoud).toString("base64"),
        committer: { name: "Portaal Datafundament", email: "portaal@datafundament.invalid" }, author: { name: p.naam, email: p.email },
      }) });
    }
    const pr = await gh<{ number: number; html_url: string }>("/pulls", { method: "POST", body: JSON.stringify({
      title: `Nieuw dataproduct: ${v.naam}`, head: tak, base: "main", draft: true,
      body: `Voorgesteld door ${p.naam} via het portaal (Ontwikkelen → Nieuw dataproduct, DF-ADR-028).\n\n> ${v.omschrijving.trim()}\n\nBasis: \`${v.bron}\`. De controle draait dbt build op testdata. Na goedkeuring door een tweede persoon samenvoegen en uitrollen; daarna staat het onder Dataproducten en kan toegang worden aangevraagd.`,
    }) });
    bewaard = null;
    await schrijfAudit(d.pool, { account: p.id, actie: "dataproduct.voorgesteld", doel: v.naam, ip: req.ip, resultaat: "ok", details: { pr: pr.number, bron: v.bron } });
    antwoord.code(201);
    return { bestanden, pr: { nummer: pr.number, url: pr.html_url } };
  });
}
