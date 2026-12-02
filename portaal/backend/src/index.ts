import { bouwApp } from "./app.js";
import { leesConfig } from "./config.js";
import { maakPool } from "./db.js";
import { maakMailer } from "./mail.js";
import { Oidc } from "./oidc.js";
import { voerStatuswijzigingenUit } from "./persoon.js";
import { ruimPogingenOp } from "./pogingen.js";
import { routes } from "./routes/index.js";
import { dagelijks } from "./routes/audit.js";
import { ontvanger } from "./datavragen.js";
import { RegelSchrijver } from "./trinoregels.js";
import { PoortSchrijver, bouwLijst } from "./poort.js";
import { leesStand, ruimOp, schrijfGewenst } from "./werkplekken.js";
import { leesInstelling, schrijfVoorServer } from "./codebron.js";
import { ForgejoTeam } from "./forgejo.js";
import { LakekeeperRechten } from "./lakekeeper.js";
import { Bewaker } from "./bewaker.js";
import { TrinoQuery } from "./trinoquery.js";
import { S3 } from "./s3.js";
import { Simulatie } from "./simulatie.js";
import { platformStand } from "./routes/platform.js";

const config = leesConfig();
const pool = maakPool(config.databaseUrl);
const oidc = config.oidc ? new Oidc(config.oidc, `${config.herkomst}/api/auth/terug`) : null;
const app = await bouwApp({ config, pool, oidc, mailer: maakMailer(config, (s) => console.log(s)) }, routes);
const d = app.diensten;
const poort = config.poortPad ? new PoortSchrijver(pool, config.poortPad) : null;
const werkplaats = config.werkplaats ? new PoortSchrijver(pool, config.werkplaats.lijstPad, "ontwikkelen", false) : null;
const lakekeeper = config.lakekeeperRechten
  ? new LakekeeperRechten(pool, { url: config.koppelingen.lakekeeper, ...config.lakekeeperRechten },
      async (email) => (await d.keycloak?.inlogaccount(email))?.id ?? null)
  : null;
d.catalogus = lakekeeper;
d.query = config.trinoQuery ? new TrinoQuery(config.trinoQuery) : null;
d.landing = config.landing ? new S3(config.landing) : null;
d.simulatie = config.simulatie ? new Simulatie(config.simulatie.url) : null;
const forgejoTeam = config.forgejo?.token ? new ForgejoTeam(config.forgejo.intern, config.forgejo.token) : null;
const regels = config.trinoRegels ? new RegelSchrijver(pool, config.trinoRegels.pad, config.trinoRegels.manifest, d.nu) : null;

// Elke 30 seconden: geplande statuswijzigingen, en pogingen ouder dan een dag weg.
const taken = async () => {
  try {
    await voerStatuswijzigingenUit(pool, d.nu());
    await ruimPogingenOp(d);
    await dagelijks(d);
    if (regels && await regels.schrijf()) app.log.info("regels voor Trino bijgewerkt");
    if (poort && await poort.schrijf()) app.log.info("lijst voor de poort bijgewerkt");
    if (werkplaats && await werkplaats.schrijf()) app.log.info("lijst voor de Werkplaats bijgewerkt");
    // De repository van de gemeente voor de server, en het team in Forgejo (DF-ADR-032).
    if (config.inhoudMap && await schrijfVoorServer(config.inhoudMap, await leesInstelling(pool, config, d.sleutels))) app.log.info("repository van de gemeente voor de server bijgewerkt");
    if (forgejoTeam) {
      const n = await forgejoTeam.bijwerken(await bouwLijst(pool, "ontwikkelen", false)).catch((e) => { app.log.warn({ fout: (e as Error).message }, "team in Forgejo bijwerken mislukt"); return 0; });
      if (n) app.log.info({ wijzigingen: n }, "team ontwikkelaars in Forgejo bijgewerkt");
    }
    if (config.werkplaats) {
      const weg = await ruimOp(pool, await leesStand(config.werkplaats.standPad));
      if (weg) app.log.info({ weg }, "weggegooide werkplekken opgeruimd");
      if (await schrijfGewenst(pool, config.werkplaats.gewenstPad)) app.log.info("gewenste werkplekken bijgewerkt");
    }
    if (lakekeeper) {
      const n = await lakekeeper.bijwerken().catch((e) => { app.log.warn({ fout: (e as Error).message }, "rechten in Lakekeeper bijwerken mislukt"); return 0; });
      if (n) app.log.info({ wijzigingen: n }, "rechten in Lakekeeper bijgewerkt");
    }
  } catch (e) {
    app.log.error({ fout: (e as Error).message }, "periodieke taak mislukt");
  }
};
setInterval(taken, 30_000).unref();
await taken();

// Elke minuut: meldingen over het platform (DF-ADR-022).
const bewaker = new Bewaker(pool, d.mailer, config.herkomst, d.nu);
const bewaak = async () => {
  try {
    const { nieuw, opgelost } = await bewaker.ronde(await platformStand(d));
    if (nieuw.length || opgelost.length) app.log.info({ nieuw: nieuw.map((x) => x.sleutel), opgelost: opgelost.length }, "meldingen");
  } catch (e) {
    app.log.warn({ fout: (e as Error).message }, "bewaken mislukt");
  }
};
setInterval(bewaak, 60_000).unref();

// Het token van de kluis is periodiek (768 uur): bij het starten en elke dag verlengen.
const verleng = () => d.koppelingen.verlengKluisToken().then((ok) => { if (config.koppelingen.kluis && !ok) app.log.warn("token van de kluis verlengen lukte niet"); });
verleng();
setInterval(verleng, 24 * 3600_000).unref();

await app.listen({ host: "0.0.0.0", port: config.poort });

// De ontvanger van Trino, op een eigen poort binnen het compose-netwerk (niet via Caddy).
const trino = config.datavragen ? ontvanger(pool, config.datavragen.token) : null;
if (trino && config.datavragen) await trino.listen({ host: "0.0.0.0", port: config.datavragen.poort });
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => Promise.all([app.close(), trino?.close()]).then(() => pool.end()).finally(() => process.exit(0)));
