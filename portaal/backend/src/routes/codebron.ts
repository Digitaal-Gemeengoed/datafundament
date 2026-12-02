/**
 * De repository met de eigen inhoud van de gemeente instellen en bijwerken (DF-ADR-032).
 * Instellen: recht 'instellingen beheren'. Bijwerken op het platform: recht
 * 'platform bedienen'. Het token gaat nooit terug naar de browser.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AppFout } from "../app.js";
import { schrijfAudit } from "../audit.js";
import { vereis } from "../toegang.js";
import { bewaarInstelling, leesInstelling, leesStand, NAAM, ontleed, schrijfVoorServer, SOORTEN, TAK, type Soort } from "../codebron.js";
import { codebron } from "./ontwikkelen.js";

export async function codebronRoutes(app: FastifyInstance): Promise<void> {
  const d = app.diensten;
  const magZien = (req: FastifyRequest) => {
    const r = req.persoon!.rechten;
    if (!["settings.view", "settings.manage", "werkplaatsen.beheren", "platform.bedienen"].some((x) => r.has(x as never))) vereis(req, "settings.view");
  };

  app.get("/api/codebron", async (req) => {
    magZien(req);
    const i = await leesInstelling(d.pool, d.config, d.sleutels);
    const r = req.persoon!.rechten;
    return {
      instelling: i ? { soort: i.soort, naam: NAAM[i.soort], url: i.webUrl, tak: i.tak, heeftToken: !!i.token, standaard: i.standaard } : null,
      forgejo: d.config.forgejo ? `${d.config.forgejo.url}/gemeente/inhoud` : null,
      stand: d.config.inhoudMap ? await leesStand(d.config.inhoudMap) : null,
      kanInstellen: r.has("settings.manage"), kanBijwerken: r.has("platform.bedienen") && !!d.config.inhoudMap,
    };
  });

  app.put("/api/codebron", async (req) => {
    vereis(req, "settings.manage");
    const p = req.persoon!;
    const b = (req.body ?? {}) as { soort?: string; url?: string; tak?: string; token?: string | null; reden?: string };
    const soort = String(b.soort ?? "") as Soort;
    if (!SOORTEN.includes(soort)) throw new AppFout(400, "soort", "Kies Forgejo, GitHub of Bitbucket.");
    const url = String(b.url ?? "").trim().replace(/(\.git)?\/?$/, "");
    ontleed(soort, url);
    const tak = String(b.tak ?? "main").trim() || "main";
    if (!TAK.test(tak)) throw new AppFout(400, "tak", "Een tak bestaat uit letters, cijfers en . _ / -.");
    const reden = String(b.reden ?? "").trim();
    if (reden.length < 5) throw new AppFout(400, "reden", "Geef een reden (minstens 5 tekens).");
    // undefined: het bestaande token houden; "" of null: weghalen.
    const token = b.token === undefined ? undefined : (String(b.token ?? "").trim() || null);
    if (token && (token.length > 500 || /\s/.test(token))) throw new AppFout(400, "token", "Dat lijkt geen token.");
    await bewaarInstelling(d.pool, d.sleutels, { soort, webUrl: url, tak, token }, p.id);
    if (d.config.inhoudMap) await schrijfVoorServer(d.config.inhoudMap, await leesInstelling(d.pool, d.config, d.sleutels));
    await schrijfAudit(d.pool, { account: p.id, email: p.email, actie: "codebron.gewijzigd", doel: url, ip: req.ip, resultaat: "ok",
      details: { soort, tak, toegang: token === undefined ? "ongewijzigd" : token ? "nieuw" : "weg", reden } });
    return { ok: true };
  });

  app.delete("/api/codebron", async (req) => {
    vereis(req, "settings.manage");
    const p = req.persoon!;
    await d.pool.query("DELETE FROM codebron WHERE id = 1");
    if (d.config.inhoudMap) await schrijfVoorServer(d.config.inhoudMap, await leesInstelling(d.pool, d.config, d.sleutels));
    await schrijfAudit(d.pool, { account: p.id, email: p.email, actie: "codebron.standaard", doel: "forgejo", ip: req.ip, resultaat: "ok" });
    return { ok: true };
  });

  app.post("/api/codebron/test", async (req) => {
    vereis(req, "settings.manage");
    const cb = await codebron(app);
    if (!cb) throw new AppFout(409, "geen", "Er is geen repository ingesteld.");
    await cb.test();
    const sha = await cb.hoofdtak().catch(() => null);
    return { ok: true, melding: sha ? `Bereikbaar; ${cb.i.tak} staat op ${sha.slice(0, 7)}.` : `Bereikbaar, maar de tak ${cb.i.tak} bestaat (nog) niet.` };
  });

  app.post("/api/codebron/bijwerken", async (req) => {
    vereis(req, "platform.bedienen");
    const p = req.persoon!;
    if (!d.config.inhoudMap) throw new AppFout(409, "geen-map", "Bijwerken kan alleen op het platform (INHOUD_MAP ontbreekt).");
    const pad = join(d.config.inhoudMap, "verzoek");
    await writeFile(`${pad}.nieuw`, JSON.stringify({ door: p.email, tijd: d.nu().toISOString() }) + "\n", { mode: 0o644 });
    await rename(`${pad}.nieuw`, pad);
    await schrijfAudit(d.pool, { account: p.id, email: p.email, actie: "codebron.bijwerken", doel: "inhoud", ip: req.ip, resultaat: "ok" });
    return { ok: true };
  });
}
