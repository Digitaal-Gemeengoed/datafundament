import type { FastifyInstance } from "fastify";
import { AppFout } from "../app.js";
import { schrijfAudit } from "../audit.js";
import { inTransactie } from "../db.js";
import type { Herstel } from "../keycloakbeheer.js";
import { bericht } from "../mail.js";
import { voerStatuswijzigingenUit } from "../persoon.js";
import { laadDoel, laadGroepen, magBeheren, magGroepGeven, weigerAls } from "../regels.js";
import { beeindigAlle } from "../sessies.js";
import { vereis } from "../toegang.js";

const UUID = { type: "string", pattern: "^[0-9a-fA-F-]{36}$" } as const;
const REDEN = { type: "string", minLength: 5, maxLength: 1000 } as const;
const STATUS = { enum: ["actief", "geblokkeerd", "gedeactiveerd"] } as const;

export async function accountRoutes(app: FastifyInstance): Promise<void> {
  const d = app.diensten;

  app.get("/api/accounts", async (req) => {
    vereis(req, "accounts.view");
    const r = await d.pool.query(
      `SELECT a.id, a.email, a.naam, a.taal, a.status, a.hoofdaccount, a.aangemaakt, a.meldingen_mailen,
              coalesce(max(g.niveau), 0)::int AS niveau,
              coalesce(bool_or(g.superadmin OR 'platform.meldingen' = ANY (g.rechten)), false) AS kan_meldingen,
              coalesce(array_agg(g.naam ORDER BY g.naam) FILTER (WHERE g.id IS NOT NULL), '{}') AS groepen,
              (SELECT max(laatst_actief) FROM sessies s WHERE s.account = a.id) AS laatst_actief,
              (SELECT count(*)::int FROM statuswijzigingen w WHERE w.account = a.id AND w.uitgevoerd IS NULL AND w.geannuleerd IS NULL) AS gepland
         FROM accounts a LEFT JOIN lidmaatschappen l ON l.account = a.id LEFT JOIN groepen g ON g.id = l.groep
        GROUP BY a.id ORDER BY a.hoofdaccount DESC, a.naam`,
    );
    const p = req.persoon!;
    return r.rows.map((a) => ({ ...a, beheerbaar: p.rechten.has("accounts.manage") && magBeheren(p, a) === null }));
  });

  app.get<{ Params: { id: string } }>("/api/accounts/:id", { schema: { params: { type: "object", properties: { id: UUID } } } }, async (req) => {
    vereis(req, "accounts.view");
    const a = await laadDoel(d.pool, req.params.id);
    const groepen = (await d.pool.query("SELECT g.id, g.naam, g.niveau FROM lidmaatschappen l JOIN groepen g ON g.id = l.groep WHERE l.account = $1 ORDER BY g.naam", [a.id])).rows;
    const wijzigingen = (await d.pool.query(
      `SELECT w.id, w.status, w.reden, w.ingang, w.uitgevoerd, w.aangemaakt, b.naam AS door, w.geannuleerd, w.reden_annulering, x.naam AS geannuleerd_door
         FROM statuswijzigingen w JOIN accounts b ON b.id = w.door LEFT JOIN accounts x ON x.id = w.geannuleerd_door
        WHERE w.account = $1 ORDER BY w.ingang DESC LIMIT 50`,
      [a.id],
    )).rows;
    const sessies = (await d.pool.query("SELECT count(*)::int AS n FROM sessies WHERE account = $1 AND beeindigd IS NULL AND hard_einde > now()", [a.id])).rows[0].n;
    const laatst = (await d.pool.query("SELECT max(laatst_actief) AS t FROM sessies WHERE account = $1", [a.id])).rows[0].t;
    // Het inlogaccount in Keycloak: bestaat het, en moet de gebruiker nog iets instellen?
    let inlog: Record<string, unknown> | null = null;
    if (d.keycloak && !a.hoofdaccount) {
      try {
        const k = await d.keycloak.inlogaccount(a.email);
        inlog = k ? { bestaat: true, actief: k.actief, openStappen: k.openStappen, authenticator: k.authenticator } : { bestaat: false };
      } catch (e) {
        inlog = { fout: (e as Error).message };
      }
    }
    return { ...a, groepen, wijzigingen, actieveSessies: sessies, laatst_actief: laatst, inlog, beheerbaar: req.persoon!.rechten.has("accounts.manage") && magBeheren(req.persoon!, a) === null };
  });

  /**
   * Of dit account de mails over meldingen krijgt (DF-ADR-034). Alleen voor wie het
   * recht platform.meldingen heeft; zonder dat recht kan het niet aan. Je eigen
   * account mag je altijd zelf aan- of afmelden; een ander alleen met accounts.manage.
   */
  app.put<{ Params: { id: string }; Body: { aan: boolean } }>(
    "/api/accounts/:id/alertmails",
    {
      schema: {
        params: { type: "object", properties: { id: UUID } },
        body: { type: "object", required: ["aan"], additionalProperties: false, properties: { aan: { type: "boolean" } } },
      },
    },
    async (req) => {
      const p = req.persoon!;
      const a = await laadDoel(d.pool, req.params.id);
      if (a.id !== p.id) {
        vereis(req, "accounts.manage");
        weigerAls(magBeheren(p, a));
      }
      if (req.body.aan) {
        const kan = (await d.pool.query(
          `SELECT 1 FROM lidmaatschappen l JOIN groepen g ON g.id = l.groep
            WHERE l.account = $1 AND (g.superadmin OR 'platform.meldingen' = ANY (g.rechten))`, [a.id])).rowCount;
        if (!kan) throw new AppFout(409, "geen-recht", "Dit account heeft het recht platform.meldingen niet.");
      }
      await inTransactie(d.pool, async (c) => {
        await c.query("UPDATE accounts SET meldingen_mailen = $2 WHERE id = $1", [a.id, req.body.aan]);
        await schrijfAudit(c, { account: p.id, email: p.email, actie: "account.alertmails", doel: a.id, ip: req.ip, resultaat: "ok", details: { aan: req.body.aan } });
      });
      return { aan: req.body.aan };
    },
  );

  /** Een account toevoegen. Nooit door zelf aan te melden; de persoon logt in via Keycloak met dit e-mailadres. */
  app.post<{ Body: { email: string; naam: string; taal: "nl" | "en"; groepen: string[]; reden: string } }>(
    "/api/accounts",
    {
      schema: {
        body: {
          type: "object",
          required: ["email", "naam", "taal", "groepen", "reden"],
          additionalProperties: false,
          properties: {
            email: { type: "string", minLength: 3, maxLength: 254, pattern: "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$" },
            naam: { type: "string", minLength: 1, maxLength: 200 },
            taal: { enum: ["nl", "en"] },
            groepen: { type: "array", maxItems: 20, items: UUID, uniqueItems: true },
            reden: REDEN,
          },
        },
      },
    },
    async (req, antwoord) => {
      vereis(req, "accounts.manage");
      const p = req.persoon!;
      const groepen = await laadGroepen(d.pool, req.body.groepen);
      for (const g of groepen) weigerAls(magGroepGeven(p, g));
      const email = req.body.email.toLowerCase();
      const id = await inTransactie(d.pool, async (c) => {
        const bestaat = await c.query("SELECT 1 FROM accounts WHERE email = $1", [email]);
        if (bestaat.rowCount) throw new AppFout(409, "bestaat-al", "Er is al een account met dit e-mailadres.");
        const nieuw = (await c.query("INSERT INTO accounts (email, naam, taal, aangemaakt_door) VALUES ($1, $2, $3, $4) RETURNING id", [email, req.body.naam, req.body.taal, p.id])).rows[0].id;
        for (const g of groepen) await c.query("INSERT INTO lidmaatschappen (account, groep) VALUES ($1, $2)", [nieuw, g.id]);
        await schrijfAudit(c, { account: p.id, email: p.email, actie: "account.aangemaakt", doel: nieuw, ip: req.ip, resultaat: "ok", details: { email, naam: req.body.naam, groepen: groepen.map((g) => g.naam), reden: req.body.reden } });
        return nieuw;
      });
      // Het inlogaccount in Keycloak, en de mail om wachtwoord en authenticator in te stellen.
      let inlogmail: "verstuurd" | "bestond" | "mislukt" | "uit" = "uit";
      if (d.keycloak) {
        try {
          const k = await d.keycloak.zorgVoor(email, req.body.naam);
          if (k.nieuw) {
            await d.keycloak.stuurMail(k.id, ["wachtwoord", "authenticator"]);
            inlogmail = "verstuurd";
          } else {
            inlogmail = "bestond";
          }
          await schrijfAudit(d.pool, { account: p.id, email: p.email, actie: "account.inlogmail", doel: id, ip: req.ip, resultaat: "ok", details: { nieuw: k.nieuw, wat: k.nieuw ? ["wachtwoord", "authenticator"] : [] } });
        } catch (e) {
          inlogmail = "mislukt";
          req.log.error({ fout: (e as Error).message }, "inlogaccount of mail van Keycloak mislukt");
        }
      }
      const link = inlogmail === "verstuurd";
      const b = req.body.taal === "nl"
        ? bericht([email], "Je hebt toegang tot het portaal van het Datafundament", [
            `${p.naam} heeft je toegang gegeven tot ${d.config.herkomst}.`,
            link
              ? "Je krijgt een aparte mail van Keycloak met een link (drie dagen geldig). Daarmee kies je een wachtwoord en koppel je een authenticator-app: je scant een QR-code met bijvoorbeeld Microsoft Authenticator, Google Authenticator of FreeOTP."
              : "Je logt in met je account in Keycloak. Heb je daar nog geen tweestapsverificatie, dan stel je die bij de eerste aanmelding in.",
            `Daarna inloggen: ${d.config.herkomst}/`])
        : bericht([email], "You have access to the Datafundament portal", [
            `${p.naam} has given you access to ${d.config.herkomst}.`,
            link
              ? "You will receive a separate e-mail from Keycloak with a link (valid for three days). With it you choose a password and link an authenticator app by scanning a QR code."
              : "You sign in with your Keycloak account. If you do not have two-factor authentication yet, you set it up at your first sign-in.",
            `Then sign in: ${d.config.herkomst}/`]);
      await d.mailer.verstuur(b).catch((e) => req.log.error({ fout: (e as Error).message }, "uitnodiging niet verstuurd"));
      return antwoord.code(201).send({ id, inlogmail });
    },
  );

  /**
   * De uitnodiging opnieuw, of herstel: Keycloak stuurt een mail met een link om een
   * (nieuw) wachtwoord en/of een (nieuwe) authenticator in te stellen. Bestaat het
   * inlogaccount nog niet, dan maakt het portaal het eerst aan (beide stappen).
   */
  app.post<{ Params: { id: string }; Body: { wat: Herstel[]; reden: string } }>(
    "/api/accounts/:id/inlogmail",
    {
      schema: {
        params: { type: "object", properties: { id: UUID } },
        body: {
          type: "object", required: ["wat", "reden"], additionalProperties: false,
          properties: { wat: { type: "array", minItems: 1, maxItems: 2, uniqueItems: true, items: { enum: ["wachtwoord", "authenticator"] } }, reden: REDEN },
        },
      },
    },
    async (req) => {
      vereis(req, "accounts.manage");
      const p = req.persoon!;
      const a = await laadDoel(d.pool, req.params.id);
      weigerAls(magBeheren(p, a));
      if (!d.keycloak) throw new AppFout(503, "keycloak-uit", "Het portaal beheert geen inlogaccounts in Keycloak (KEYCLOAK_INTERN ontbreekt).");
      if (a.hoofdaccount) throw new AppFout(409, "hoofdaccount", "Het hoofdaccount logt niet in via Keycloak; gebruik nood-instellen.");
      if (a.status !== "actief") throw new AppFout(409, "niet-actief", "Dit account is niet actief.");
      const k = await d.keycloak.zorgVoor(a.email, a.naam);
      const wat: Herstel[] = k.nieuw ? ["wachtwoord", "authenticator"] : req.body.wat;
      try {
        await d.keycloak.stuurMail(k.id, wat);
      } catch (e) {
        await schrijfAudit(d.pool, { account: p.id, email: p.email, actie: "account.inlogmail", doel: a.id, ip: req.ip, resultaat: "fout", details: { wat, nieuw: k.nieuw, reden: req.body.reden } });
        throw e;
      }
      await schrijfAudit(d.pool, { account: p.id, email: p.email, actie: "account.inlogmail", doel: a.id, ip: req.ip, resultaat: "ok", details: { wat, nieuw: k.nieuw, reden: req.body.reden } });
      return { wat, nieuw: k.nieuw };
    },
  );

  app.put<{ Params: { id: string }; Body: { naam: string; taal: "nl" | "en" } }>(
    "/api/accounts/:id",
    { schema: { params: { type: "object", properties: { id: UUID } }, body: { type: "object", required: ["naam", "taal"], additionalProperties: false, properties: { naam: { type: "string", minLength: 1, maxLength: 200 }, taal: { enum: ["nl", "en"] } } } } },
    async (req) => {
      vereis(req, "accounts.manage");
      const p = req.persoon!;
      const a = await laadDoel(d.pool, req.params.id);
      weigerAls(magBeheren(p, a));
      await d.pool.query("UPDATE accounts SET naam = $2, taal = $3 WHERE id = $1", [a.id, req.body.naam, req.body.taal]);
      await schrijfAudit(d.pool, { account: p.id, email: p.email, actie: "account.gewijzigd", doel: a.id, ip: req.ip, resultaat: "ok", details: { oud: { naam: a.naam }, nieuw: { naam: req.body.naam, taal: req.body.taal } } });
      return {};
    },
  );

  /** Groepen van een account vervangen. Elke groep die erbij komt of eraf gaat, moet je mogen geven. */
  app.put<{ Params: { id: string }; Body: { groepen: string[]; reden: string } }>(
    "/api/accounts/:id/groepen",
    { schema: { params: { type: "object", properties: { id: UUID } }, body: { type: "object", required: ["groepen", "reden"], additionalProperties: false, properties: { groepen: { type: "array", maxItems: 20, items: UUID, uniqueItems: true }, reden: REDEN } } } },
    async (req) => {
      vereis(req, "accounts.manage");
      const p = req.persoon!;
      const a = await laadDoel(d.pool, req.params.id);
      weigerAls(magBeheren(p, a));
      await inTransactie(d.pool, async (c) => {
        const huidig = (await c.query("SELECT groep FROM lidmaatschappen WHERE account = $1", [a.id])).rows.map((r) => r.groep as string);
        const erbij = req.body.groepen.filter((g) => !huidig.includes(g));
        const eraf = huidig.filter((g) => !req.body.groepen.includes(g));
        const betrokken = await laadGroepen(c, [...erbij, ...eraf]);
        for (const g of betrokken) weigerAls(magGroepGeven(p, g));
        for (const g of eraf) await c.query("DELETE FROM lidmaatschappen WHERE account = $1 AND groep = $2", [a.id, g]);
        for (const g of erbij) await c.query("INSERT INTO lidmaatschappen (account, groep) VALUES ($1, $2)", [a.id, g]);
        const naam = (id: string) => betrokken.find((g) => g.id === id)?.naam ?? id;
        await schrijfAudit(c, { account: p.id, email: p.email, actie: "account.groepen", doel: a.id, ip: req.ip, resultaat: "ok", details: { erbij: erbij.map(naam), eraf: eraf.map(naam), reden: req.body.reden } });
      });
      return {};
    },
  );

  /** Status wijzigen, nu of later. Blokkeren of deactiveren beëindigt alle sessies. */
  app.post<{ Params: { id: string }; Body: { status: "actief" | "geblokkeerd" | "gedeactiveerd"; reden: string; ingang?: string } }>(
    "/api/accounts/:id/status",
    { schema: { params: { type: "object", properties: { id: UUID } }, body: { type: "object", required: ["status", "reden"], additionalProperties: false, properties: { status: STATUS, reden: REDEN, ingang: { type: "string", format: "date-time" } } } } },
    async (req) => {
      vereis(req, "accounts.manage");
      const p = req.persoon!;
      const a = await laadDoel(d.pool, req.params.id);
      weigerAls(magBeheren(p, a));
      const nu = d.nu();
      const ingang = req.body.ingang ? new Date(req.body.ingang) : nu;
      if (Number.isNaN(ingang.getTime()) || ingang.getTime() > nu.getTime() + 366 * 24 * 3600_000) throw new AppFout(400, "verzoek-ongeldig", "Ongeldig moment.");
      await d.pool.query("INSERT INTO statuswijzigingen (account, status, reden, ingang, door) VALUES ($1, $2, $3, $4, $5)", [a.id, req.body.status, req.body.reden, ingang < nu ? nu : ingang, p.id]);
      await schrijfAudit(d.pool, { account: p.id, email: p.email, actie: "account.status.gepland", doel: a.id, ip: req.ip, resultaat: "ok", details: { status: req.body.status, reden: req.body.reden, ingang: (ingang < nu ? nu : ingang).toISOString() } });
      await voerStatuswijzigingenUit(d.pool, nu);
      return {};
    },
  );

  /** Overal uitloggen, bijvoorbeeld bij een verloren laptop. */
  app.post<{ Params: { id: string }; Body: { reden: string } }>(
    "/api/accounts/:id/uitloggen",
    { schema: { params: { type: "object", properties: { id: UUID } }, body: { type: "object", required: ["reden"], additionalProperties: false, properties: { reden: REDEN } } } },
    async (req) => {
      vereis(req, "accounts.manage");
      const p = req.persoon!;
      const a = await laadDoel(d.pool, req.params.id);
      weigerAls(magBeheren(p, a));
      const n = await beeindigAlle(d.pool, a.id, "door-beheerder", d.nu());
      await schrijfAudit(d.pool, { account: p.id, email: p.email, actie: "account.uitgelogd", doel: a.id, ip: req.ip, resultaat: "ok", details: { sessies: n, reden: req.body.reden } });
      return { beeindigd: n };
    },
  );

  /** Alle geplande statuswijzigingen die nog niet zijn ingegaan. */
  app.get("/api/accounts/gepland", async (req) => {
    vereis(req, "accounts.view");
    const p = req.persoon!;
    const r = await d.pool.query(
      `SELECT w.id, w.status, w.reden, w.ingang, w.aangemaakt, b.naam AS door,
              a.id AS account, a.naam, a.email, a.hoofdaccount,
              (SELECT coalesce(max(g.niveau), 0)::int FROM lidmaatschappen l JOIN groepen g ON g.id = l.groep WHERE l.account = a.id) AS niveau
         FROM statuswijzigingen w JOIN accounts a ON a.id = w.account JOIN accounts b ON b.id = w.door
        WHERE w.uitgevoerd IS NULL AND w.geannuleerd IS NULL
        ORDER BY w.ingang`,
    );
    return r.rows.map(({ hoofdaccount, niveau, ...w }) => ({ ...w, beheerbaar: p.rechten.has("accounts.manage") && magBeheren(p, { id: w.account, hoofdaccount, niveau }) === null }));
  });

  /** Een geplande statuswijziging annuleren; de rij blijft, met wie en waarom. */
  app.post<{ Params: { id: string }; Body: { reden: string } }>(
    "/api/accounts/gepland/:id/annuleren",
    { schema: { params: { type: "object", properties: { id: UUID } }, body: { type: "object", required: ["reden"], additionalProperties: false, properties: { reden: REDEN } } } },
    async (req) => {
      vereis(req, "accounts.manage");
      const p = req.persoon!;
      const w = (await d.pool.query("SELECT id, account, status, ingang FROM statuswijzigingen WHERE id = $1 AND uitgevoerd IS NULL AND geannuleerd IS NULL", [req.params.id])).rows[0];
      if (!w) throw new AppFout(404, "niet-gevonden", "Deze wijziging is al ingegaan of geannuleerd.");
      const a = await laadDoel(d.pool, w.account);
      weigerAls(magBeheren(p, a));
      const r = await d.pool.query(
        "UPDATE statuswijzigingen SET geannuleerd = $2, geannuleerd_door = $3, reden_annulering = $4 WHERE id = $1 AND uitgevoerd IS NULL AND geannuleerd IS NULL",
        [w.id, d.nu(), p.id, req.body.reden],
      );
      if (!r.rowCount) throw new AppFout(409, "al-ingegaan", "Deze wijziging is net ingegaan.");
      await schrijfAudit(d.pool, { account: p.id, email: p.email, actie: "account.status.geannuleerd", doel: a.id, ip: req.ip, resultaat: "ok", details: { status: w.status, ingang: new Date(w.ingang).toISOString(), reden: req.body.reden } });
      return {};
    },
  );

  /**
   * Alle actieve sessies, voor wie accounts mag zien en minstens niveau 3
   * heeft (zoals het getal op het overzicht). Zonder token.
   */
  app.get("/api/sessies", async (req) => {
    vereis(req, "accounts.view");
    const p = req.persoon!;
    if (p.niveau < 3) throw new AppFout(403, "niveau", "Dit overzicht is er vanaf niveau 3.");
    const r = await d.pool.query(
      `SELECT s.id, s.apparaat, s.ip, s.aangemaakt, s.laatst_actief, s.hard_einde, s.nood,
              a.id AS account, a.naam, a.email, a.hoofdaccount,
              (SELECT coalesce(max(g.niveau), 0)::int FROM lidmaatschappen l JOIN groepen g ON g.id = l.groep WHERE l.account = a.id) AS niveau
         FROM sessies s JOIN accounts a ON a.id = s.account
        WHERE s.beeindigd IS NULL AND s.hard_einde > $1
        ORDER BY s.laatst_actief DESC`,
      [d.nu()],
    );
    return r.rows.map(({ hoofdaccount, niveau, ...s }) => ({
      ...s,
      eigen: s.account === p.id,
      beheerbaar: p.rechten.has("accounts.manage") && magBeheren(p, { id: s.account, hoofdaccount, niveau }) === null,
    }));
  });

  /** Eén sessie van iemand anders beëindigen (een verloren of gedeelde laptop). */
  app.post<{ Params: { id: string }; Body: { reden: string } }>(
    "/api/sessies/:id/beeindigen",
    { schema: { params: { type: "object", properties: { id: UUID } }, body: { type: "object", required: ["reden"], additionalProperties: false, properties: { reden: REDEN } } } },
    async (req) => {
      vereis(req, "accounts.manage");
      const p = req.persoon!;
      const s = (await d.pool.query("SELECT id, account, apparaat FROM sessies WHERE id = $1 AND beeindigd IS NULL", [req.params.id])).rows[0];
      if (!s) throw new AppFout(404, "niet-gevonden", "Deze sessie is al beëindigd.");
      const a = await laadDoel(d.pool, s.account);
      weigerAls(magBeheren(p, a));
      await d.pool.query("UPDATE sessies SET beeindigd = $2, reden_einde = 'door-beheerder' WHERE id = $1 AND beeindigd IS NULL", [s.id, d.nu()]);
      await schrijfAudit(d.pool, { account: p.id, email: p.email, actie: "sessie.beeindigd", doel: a.id, ip: req.ip, resultaat: "ok", details: { apparaat: s.apparaat, reden: req.body.reden } });
      return {};
    },
  );
}
