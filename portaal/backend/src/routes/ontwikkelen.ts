/**
 * Ontwikkelen (DF-ADR-028): de Werkplaats openen, zien wat er openstaat (pull
 * requests met de uitkomst van de controle), en een dataproduct voorstellen.
 *
 * Een voorstel is een pull request met twee bestanden in de repository van de gemeente
 * (DF-ADR-032): de SQL van het model en een eigen YAML met omschrijving, privacylabels
 * en tests. Het portaal schrijft nooit naar de hoofdtak: de controle draait, iemand
 * anders keurt goed, dan zet de beheerder het op het platform. Zonder token geeft het
 * portaal de bestanden terug om zelf in te zetten.
 */
import type { FastifyInstance } from "fastify";
import { readFile } from "node:fs/promises";
import { AppFout } from "../app.js";
import { vereis } from "../toegang.js";
import { schrijfAudit } from "../audit.js";
import { eigenWerkplek, wijzigWerkplek } from "./werkplekken.js";
import { Codebron, leesInstelling, NAAM as AANBIEDER, type Controle, type PR } from "../codebron.js";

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

/** De repository van de gemeente als aanbieder; null als er geen is ingesteld. */
export async function codebron(app: FastifyInstance): Promise<Codebron | null> {
  const d = app.diensten;
  const i = await leesInstelling(d.pool, d.config, d.sleutels);
  if (!i) return null;
  return new Codebron(i, d.config.forgejo ? { publiek: d.config.forgejo.url, intern: d.config.forgejo.intern } : null, d.haal ?? fetch);
}

export async function ontwikkelenRoutes(app: FastifyInstance): Promise<void> {
  const d = app.diensten;

  let bewaard: { tot: number; sleutel: string; prs: PR[]; main: Controle } | null = null;
  app.get("/api/ontwikkelen", async (req) => {
    vereis(req, "ontwikkelen");
    const p = req.persoon!;
    const werkplek = await eigenWerkplek(app, p.id, p.email);
    const cb = await codebron(app);
    let fout: string | null = null;
    const sleutel = cb ? `${cb.i.soort} ${cb.i.webUrl} ${cb.i.tak}` : "";
    if (cb && (!bewaard || bewaard.tot < Date.now() || bewaard.sleutel !== sleutel)) {
      try {
        const prs = await cb.prs();
        const main = await cb.hoofdtak().then((sha) => cb.controle(sha)).catch(() => null);
        bewaard = { tot: Date.now() + 2 * 60_000, sleutel, prs, main };
      } catch (e) {
        fout = e instanceof AppFout ? e.message : `${AANBIEDER[cb.i.soort]} is niet bereikbaar.`;
      }
    }
    const geldig = bewaard?.sleutel === sleutel ? bewaard : null;
    return {
      werkplaatsUrl: d.config.werkplaats?.url || null, werkplek, inactiefNaMin: d.config.werkplaats?.inactiefNaMin ?? 20,
      repo: cb ? { soort: cb.i.soort, naam: AANBIEDER[cb.i.soort], url: cb.i.webUrl, tak: cb.i.tak } : null,
      kanVoorstellen: !!cb?.i.token, prs: geldig?.prs ?? [], main: geldig?.main ?? null, fout,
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
    // In de repository van de gemeente (DF-ADR-032), niet in die van het platform.
    const bestanden = { [`dbt/models/dataproduct/${v.naam}.sql`]: sql, [`dbt/models/dataproduct/${v.naam}.yml`]: yml };
    if (!b.indienen) return { bestanden };
    const cb = await codebron(app);
    if (!cb?.i.token) throw new AppFout(409, "geen-token", "Het portaal kan (nog) geen pull request maken: er is geen token voor de repository van de gemeente. Zet de bestanden in je Werkplaats.");
    const pr = await cb.voorstel({
      tak: `dataproduct/${v.naam}`, bestanden, titel: `Nieuw dataproduct: ${v.naam}`, auteur: { naam: p.naam, email: p.email },
      tekst: `Voorgesteld door ${p.naam} via het portaal (Ontwikkelen → Nieuw dataproduct).\n\n> ${v.omschrijving.trim()}\n\nBasis: \`${v.bron}\`. De controle draait dbt build op testdata. Na goedkeuring door een tweede persoon samenvoegen; daarna zet de beheerder het op het platform met "Bijwerken vanaf main".`,
    });
    bewaard = null;
    await schrijfAudit(d.pool, { account: p.id, actie: "dataproduct.voorgesteld", doel: v.naam, ip: req.ip, resultaat: "ok", details: { pr: pr.nummer, bron: v.bron, repository: cb.i.webUrl } });
    antwoord.code(201);
    return { bestanden, pr };
  });
}
