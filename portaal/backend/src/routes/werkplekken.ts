/**
 * Werkplekken beheren (DF-ADR-029): aanmaken, starten, stoppen en weggooien, en zien
 * welke werkplekken in gebruik zijn. Het portaal legt alleen vast wat gewenst is; de
 * beheerdienst op de server voert het uit (zie src/werkplekken.ts).
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { AppFout } from "../app.js";
import { vereis } from "../toegang.js";
import { schrijfAudit } from "../audit.js";
import { leesStand, schrijfGewenst, STAND_OUD_NA, toestand, type Gewenst, type Stand } from "../werkplekken.js";

type Actie = "aanmaken" | "starten" | "stoppen" | "verwijderen";
const NAAR: Record<Actie, Gewenst> = { aanmaken: "aan", starten: "aan", stoppen: "uit", verwijderen: "weg" };

/** De werkplek van één persoon wijzigen; ook gebruikt door de pagina Ontwikkelen (eigen werkplek). */
export async function wijzigWerkplek(app: FastifyInstance, req: FastifyRequest, account: string, actie: Actie): Promise<void> {
  const d = app.diensten;
  if (!d.config.werkplaats) throw new AppFout(409, "geen-werkplaats", "De Werkplaats is op deze server niet ingericht.");
  if (!(actie in NAAR)) throw new AppFout(400, "actie", "Onbekende actie.");
  const a = (await d.pool.query(
    `SELECT a.email, a.status, w.gewenst,
            EXISTS (SELECT 1 FROM lidmaatschappen l JOIN groepen g ON g.id = l.groep WHERE l.account = a.id AND 'ontwikkelen' = ANY (g.rechten)) AS recht
       FROM accounts a LEFT JOIN werkplekken w ON w.account = a.id WHERE a.id = $1 AND NOT a.hoofdaccount`, [account])).rows[0];
  if (!a) throw new AppFout(404, "onbekend", "Dit account bestaat niet.");
  if (actie === "aanmaken") {
    if (a.gewenst && a.gewenst !== "weg") throw new AppFout(409, "bestaat", "Deze persoon heeft al een werkplek.");
    if (a.status !== "actief" || !a.recht) throw new AppFout(409, "geen-recht", "Alleen voor een actief account met het recht Ontwikkelen (via een groep).");
  } else if (!a.gewenst || a.gewenst === "weg") {
    throw new AppFout(409, "geen-werkplek", "Deze persoon heeft geen werkplek.");
  }
  const nieuw = NAAR[actie];
  if (nieuw === "aan" && (a.status !== "actief" || !a.recht)) {
    throw new AppFout(409, "geen-recht", "Alleen voor een actief account met het recht Ontwikkelen (via een groep).");
  }
  if (nieuw === "aan" && a.gewenst !== "aan") {
    const stand = await leesStand(d.config.werkplaats.standPad);
    const aan = Number((await d.pool.query("SELECT count(*) FROM werkplekken WHERE gewenst = 'aan'")).rows[0].count);
    if (stand?.max && aan >= stand.max) {
      throw new AppFout(409, "limiet", `Er staan al ${aan} werkplekken aan, het maximum op deze server. Stop er eerst een (of verhoog WERKPLEKKEN_MAX).`);
    }
  }
  await d.pool.query(
    `INSERT INTO werkplekken (account, gewenst, door) VALUES ($1, $2, $3)
     ON CONFLICT (account) DO UPDATE SET gewenst = $2, door = $3, bijgewerkt = now(),
       aangemaakt = CASE WHEN werkplekken.gewenst = 'weg' THEN now() ELSE werkplekken.aangemaakt END`,
    [account, nieuw, req.persoon!.id]);
  await schrijfGewenst(d.pool, d.config.werkplaats.gewenstPad);
  await schrijfAudit(d.pool, { account: req.persoon!.id, actie: `werkplek.${actie}`, doel: a.email, ip: req.ip, resultaat: "ok" });
}

/** De stand van één werkplek, voor wie hem gebruikt. */
export async function eigenWerkplek(app: FastifyInstance, account: string, email: string) {
  const d = app.diensten;
  if (!d.config.werkplaats) return null;
  const w = (await d.pool.query("SELECT gewenst FROM werkplekken WHERE account = $1", [account])).rows[0];
  if (!w) return null;
  const stand = await leesStand(d.config.werkplaats.standPad);
  const s = stand?.werkplekken.find((x) => x.email === email.toLowerCase()) ?? null;
  const nu = Math.floor(d.nu().getTime() / 1000);
  return {
    toestand: toestand(w.gewenst, s, stand?.bijgewerkt ?? null, nu, d.config.werkplaats.inactiefNaMin * 60),
    activiteit: s?.activiteit ? new Date(s.activiteit * 1000).toISOString() : null,
  };
}

export async function werkplekkenRoutes(app: FastifyInstance): Promise<void> {
  const d = app.diensten;

  app.get("/api/werkplekken", async (req) => {
    vereis(req, "werkplaatsen.beheren");
    const w = d.config.werkplaats;
    if (!w) return { ingericht: false };
    const stand: Stand | null = await leesStand(w.standPad);
    const nu = Math.floor(d.nu().getTime() / 1000);
    const r = await d.pool.query(
      `SELECT a.id, a.naam, a.email, w.gewenst, w.aangemaakt, (a.status = 'actief' AND x.recht) AS recht
         FROM accounts a
         LEFT JOIN werkplekken w ON w.account = a.id
         CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM lidmaatschappen l JOIN groepen g ON g.id = l.groep
                                             WHERE l.account = a.id AND 'ontwikkelen' = ANY (g.rechten)) AS recht) x
        WHERE NOT a.hoofdaccount AND (w.account IS NOT NULL OR (a.status = 'actief' AND x.recht))
        ORDER BY a.naam`);
    const personen = r.rows.map((p) => {
      const s = stand?.werkplekken.find((x) => x.email === p.email) ?? null;
      return {
        account: p.id, naam: p.naam, email: p.email, recht: p.recht, gewenst: p.gewenst ?? null, aangemaakt: p.aangemaakt,
        toestand: toestand(p.gewenst ?? null, s, stand?.bijgewerkt ?? null, nu, w.inactiefNaMin * 60),
        activiteit: s?.activiteit ? new Date(s.activiteit * 1000).toISOString() : null,
        gestart: s?.container === "running" ? s.gestart : null,
        geheugen: s?.geheugen ?? null,
      };
    });
    return {
      ingericht: true, url: w.url, inactiefNaMin: w.inactiefNaMin, personen,
      stand: stand ? { bijgewerkt: new Date(stand.bijgewerkt * 1000).toISOString(), oud: nu - stand.bijgewerkt > STAND_OUD_NA, max: stand.max } : null,
    };
  });

  app.post("/api/werkplekken/:account", async (req) => {
    vereis(req, "werkplaatsen.beheren");
    const { account } = req.params as { account: string };
    if (!/^[0-9a-f-]{36}$/.test(account)) throw new AppFout(404, "onbekend", "Dit account bestaat niet.");
    await wijzigWerkplek(app, req, account, String((req.body as { actie?: string } | null)?.actie ?? "") as Actie);
    return { ok: true };
  });
}
