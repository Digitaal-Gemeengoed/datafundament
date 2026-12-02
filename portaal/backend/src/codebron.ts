/**
 * De repository met de eigen inhoud van de gemeente (DF-ADR-032).
 *
 * Standaard is dat Forgejo op het platform (gemeente/inhoud). De beheerder kan in het
 * portaal een andere kiezen: GitHub of Bitbucket. Het token staat versleuteld in de
 * database (AES-GCM met een sleutel uit ADMIN_SECRET) en gaat nooit naar de browser.
 *
 * Voor de server schrijft het portaal twee bestanden in INHOUD_MAP:
 *   repo.json  soort, adres en tak (voor server/inhoud.sh en de Werkplaats)
 *   token      het token, alleen leesbaar voor het portaal en root
 *
 * Elke aanbieder kan hetzelfde: open pull requests met de uitkomst van de controle,
 * de controle op de hoofdtak, en een voorstel (tak, bestanden, pull request).
 */
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type pg from "pg";
import { AppFout } from "./app.js";
import type { Config } from "./config.js";
import type { Sleutels } from "./sleutels.js";

export type Soort = "forgejo" | "github" | "bitbucket";
export const SOORTEN: Soort[] = ["forgejo", "github", "bitbucket"];

export interface Instelling { soort: Soort; webUrl: string; tak: string; token: string | null; standaard: boolean }
export type Controle = "goed" | "fout" | "bezig" | null;
export interface PR { nummer: number; titel: string; door: string; url: string; concept: boolean; bijgewerkt: string; controle: Controle }
export interface Voorstel { tak: string; bestanden: Record<string, string>; titel: string; tekst: string; auteur: { naam: string; email: string } }

/** Eigenaar en naam uit het webadres; gooit bij iets dat niet past. */
export function ontleed(soort: string, webUrl: string): { host: string; eigenaar: string; naam: string } {
  if (!SOORTEN.includes(soort as Soort)) throw new AppFout(400, "soort", "Kies Forgejo, GitHub of Bitbucket.");
  const m = /^https:\/\/([A-Za-z0-9.-]+(?::\d+)?)\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(webUrl.trim());
  if (!m) throw new AppFout(400, "adres", "Het adres is https://<server>/<eigenaar>/<repository>.");
  const [, host, eigenaar, naam] = m as unknown as [string, string, string, string];
  if (soort === "github" && host !== "github.com") throw new AppFout(400, "adres", "Een repository op GitHub staat op github.com.");
  if (soort === "bitbucket" && host !== "bitbucket.org") throw new AppFout(400, "adres", "Een repository op Bitbucket staat op bitbucket.org.");
  return { host, eigenaar, naam };
}

export const TAK = /^[A-Za-z0-9._/-]{1,100}$/;

/** De instelling: uit de database, of de standaard (Forgejo op het platform). */
export async function leesInstelling(pool: pg.Pool, config: Config, sleutels: Sleutels): Promise<Instelling | null> {
  const r = (await pool.query("SELECT soort, web_url, tak, token FROM codebron WHERE id = 1")).rows[0];
  if (r) {
    return { soort: r.soort, webUrl: r.web_url, tak: r.tak, standaard: false,
      token: r.token ? sleutels.ontsleutel("codebron-token", r.token).toString("utf8") : null };
  }
  if (!config.forgejo) return null;
  return { soort: "forgejo", webUrl: `${config.forgejo.url}/gemeente/inhoud`, tak: "main", token: config.forgejo.token, standaard: true };
}

export async function bewaarInstelling(pool: pg.Pool, sleutels: Sleutels, i: { soort: Soort; webUrl: string; tak: string; token: string | null | undefined }, door: string): Promise<void> {
  const token = i.token === undefined ? undefined : i.token ? sleutels.versleutel("codebron-token", Buffer.from(i.token)) : null;
  await pool.query(
    `INSERT INTO codebron (id, soort, web_url, tak, token, gewijzigd, gewijzigd_door) VALUES (1, $1, $2, $3, $4, now(), $5)
     ON CONFLICT (id) DO UPDATE SET soort = $1, web_url = $2, tak = $3, gewijzigd = now(), gewijzigd_door = $5,
       token = CASE WHEN $6 THEN codebron.token ELSE $4 END`,
    [i.soort, i.webUrl.replace(/(\.git)?\/?$/, ""), i.tak, token ?? null, door, token === undefined]);
}

/** repo.json en token voor de server; alleen schrijven als er iets veranderd is. */
export async function schrijfVoorServer(map: string, i: Instelling | null): Promise<boolean> {
  const repo = i ? JSON.stringify({ soort: i.soort, webUrl: i.webUrl, cloneUrl: `${i.webUrl}.git`, tak: i.tak }, null, 2) + "\n" : null;
  let anders = false;
  const zet = async (naam: string, inhoud: string | null, modus: number) => {
    const pad = join(map, naam);
    const nu = await readFile(pad, "utf8").catch(() => null);
    if (nu === inhoud) return;
    anders = true;
    if (inhoud === null) { await unlink(pad).catch(() => undefined); return; }
    await writeFile(`${pad}.nieuw`, inhoud, { mode: modus });
    await rename(`${pad}.nieuw`, pad);
  };
  await zet("repo.json", repo, 0o644);
  await zet("token", i?.token ? `${i.token}\n` : null, 0o600);
  return anders;
}

/** De stand van de inhoud op de server (server/inhoud.sh). */
export async function leesStand(map: string): Promise<Record<string, string> | null> {
  return readFile(join(map, "stand.json"), "utf8").then(JSON.parse).catch(() => null);
}

/** Een aanbieder van Git: Forgejo, GitHub of Bitbucket. */
export class Codebron {
  readonly basis: string;
  constructor(readonly i: Instelling, private forgejoIntern: { publiek: string; intern: string } | null = null, private haal: typeof fetch = fetch) {
    const { host, eigenaar, naam } = ontleed(i.soort, i.webUrl);
    if (i.soort === "github") this.basis = `https://api.github.com/repos/${eigenaar}/${naam}`;
    else if (i.soort === "bitbucket") this.basis = `https://api.bitbucket.org/2.0/repositories/${eigenaar}/${naam}`;
    else {
      // Forgejo op het platform: binnen het compose-netwerk, niet langs Caddy.
      const intern = forgejoIntern && new URL(forgejoIntern.publiek).host === host ? forgejoIntern.intern : `https://${host}`;
      this.basis = `${intern}/api/v1/repos/${eigenaar}/${naam}`;
    }
  }

  private async vraag<T>(pad: string, init: RequestInit = {}): Promise<T> {
    const t = this.i.token;
    const kop: Record<string, string> = { accept: "application/json", "user-agent": "datafundament-portaal" };
    if (this.i.soort === "github") Object.assign(kop, { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" }, t ? { authorization: `Bearer ${t}` } : {});
    else if (t) kop.authorization = this.i.soort === "forgejo" ? `token ${t}` : `Bearer ${t}`;
    if (init.body && typeof init.body === "string") kop["content-type"] = "application/json";
    const r = await this.haal(`${this.basis}${pad}`, { ...init, headers: { ...kop, ...(init.headers as Record<string, string> ?? {}) } });
    if (!r.ok) throw new AppFout(502, "codebron", `${NAAM[this.i.soort]} antwoordde ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return (r.status === 204 ? null : r.json()) as Promise<T>;
  }

  /** Bestaat de repository en mag het token erbij? */
  async test(): Promise<void> {
    await this.vraag("");
  }

  async controle(sha: string): Promise<Controle> {
    try {
      if (this.i.soort === "github") {
        const c = await this.vraag<{ check_runs: { status: string; conclusion: string | null }[] }>(`/commits/${sha}/check-runs?per_page=20`);
        if (!c.check_runs.length) return null;
        if (c.check_runs.some((x) => x.status !== "completed")) return "bezig";
        return c.check_runs.every((x) => ["success", "skipped", "neutral"].includes(x.conclusion ?? "")) ? "goed" : "fout";
      }
      if (this.i.soort === "bitbucket") {
        const c = await this.vraag<{ values: { state: string }[] }>(`/commit/${sha}/statuses?pagelen=20`);
        if (!c.values.length) return null;
        if (c.values.some((x) => x.state === "INPROGRESS")) return "bezig";
        return c.values.every((x) => x.state === "SUCCESSFUL") ? "goed" : "fout";
      }
      const c = await this.vraag<{ state: string; total_count?: number; statuses?: unknown[] }>(`/commits/${sha}/status`);
      if (!c.statuses?.length && !c.total_count) return null;
      return c.state === "success" ? "goed" : c.state === "pending" ? "bezig" : c.state ? "fout" : null;
    } catch {
      return null;
    }
  }

  async hoofdtak(): Promise<string> {
    const t = encodeURIComponent(this.i.tak);
    if (this.i.soort === "github") return (await this.vraag<{ sha: string }>(`/commits/${t}`)).sha;
    if (this.i.soort === "bitbucket") return (await this.vraag<{ target: { hash: string } }>(`/refs/branches/${t}`)).target.hash;
    return (await this.vraag<{ commit: { id: string } }>(`/branches/${t}`)).commit.id;
  }

  async prs(): Promise<PR[]> {
    let lijst: (Omit<PR, "controle"> & { sha: string })[];
    if (this.i.soort === "github") {
      lijst = (await this.vraag<{ number: number; title: string; user: { login: string }; html_url: string; draft: boolean; updated_at: string; head: { sha: string } }[]>(
        "/pulls?state=open&per_page=10&sort=updated&direction=desc"))
        .map((x) => ({ nummer: x.number, titel: x.title, door: x.user.login, url: x.html_url, concept: x.draft, bijgewerkt: x.updated_at, sha: x.head.sha }));
    } else if (this.i.soort === "bitbucket") {
      lijst = (await this.vraag<{ values: { id: number; title: string; author: { display_name: string }; links: { html: { href: string } }; draft?: boolean; updated_on: string; source: { commit: { hash: string } } }[] }>(
        "/pullrequests?state=OPEN&pagelen=10&sort=-updated_on")).values
        .map((x) => ({ nummer: x.id, titel: x.title, door: x.author.display_name, url: x.links.html.href, concept: !!x.draft, bijgewerkt: x.updated_on, sha: x.source.commit.hash }));
    } else {
      lijst = (await this.vraag<{ number: number; title: string; user: { login: string }; html_url: string; draft?: boolean; updated_at: string; head: { sha: string } }[]>(
        "/pulls?state=open&sort=recentupdate&limit=10"))
        .map((x) => ({ nummer: x.number, titel: x.title.replace(/^(WIP:|\[WIP\])\s*/i, ""), door: x.user.login, url: x.html_url,
          concept: x.draft ?? /^(WIP:|\[WIP\])/i.test(x.title), bijgewerkt: x.updated_at, sha: x.head.sha }));
    }
    return Promise.all(lijst.map(async ({ sha, ...x }) => ({ ...x, controle: await this.controle(sha) })));
  }

  /** Een eigen tak vanaf de hoofdtak, de bestanden erin, en een concept-pull request. */
  async voorstel(v: Voorstel): Promise<{ nummer: number; url: string }> {
    if (!this.i.token) throw new AppFout(409, "geen-token", "Er is geen token voor de repository; het portaal kan geen pull request maken.");
    const bericht = `${v.titel} (via het portaal)`;
    if (this.i.soort === "github") {
      const sha = await this.hoofdtak();
      await this.vraag("/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${v.tak}`, sha }) });
      for (const [pad, inhoud] of Object.entries(v.bestanden)) {
        await this.vraag(`/contents/${pad}`, { method: "PUT", body: JSON.stringify({ message: bericht, branch: v.tak,
          content: Buffer.from(inhoud).toString("base64"), author: v.auteur }) });
      }
      const pr = await this.vraag<{ number: number; html_url: string }>("/pulls", { method: "POST",
        body: JSON.stringify({ title: v.titel, head: v.tak, base: this.i.tak, draft: true, body: v.tekst }) });
      return { nummer: pr.number, url: pr.html_url };
    }
    if (this.i.soort === "bitbucket") {
      const sha = await this.hoofdtak();
      const f = new FormData();
      f.set("branch", v.tak); f.set("message", bericht); f.set("parents", sha);
      f.set("author", `${v.auteur.naam} <${v.auteur.email}>`);
      for (const [pad, inhoud] of Object.entries(v.bestanden)) f.set(pad, inhoud);
      await this.vraag("/src", { method: "POST", body: f });
      const pr = await this.vraag<{ id: number; links: { html: { href: string } } }>("/pullrequests", { method: "POST", body: JSON.stringify({
        title: v.titel, description: v.tekst, draft: true,
        source: { branch: { name: v.tak } }, destination: { branch: { name: this.i.tak } } }) });
      return { nummer: pr.id, url: pr.links.html.href };
    }
    await this.vraag("/branches", { method: "POST", body: JSON.stringify({ new_branch_name: v.tak, old_branch_name: this.i.tak }) });
    await this.vraag("/contents", { method: "POST", body: JSON.stringify({ branch: v.tak, message: bericht, author: v.auteur,
      files: Object.entries(v.bestanden).map(([path, inhoud]) => ({ operation: "create", path, content: Buffer.from(inhoud).toString("base64") })) }) });
    const pr = await this.vraag<{ number: number; html_url: string }>("/pulls", { method: "POST",
      body: JSON.stringify({ title: `WIP: ${v.titel}`, head: v.tak, base: this.i.tak, body: v.tekst }) });
    return { nummer: pr.number, url: pr.html_url };
  }
}

export const NAAM: Record<Soort, string> = { forgejo: "Forgejo", github: "GitHub", bitbucket: "Bitbucket" };
