/**
 * Meldingen over het platform (DF-ADR-022).
 *
 * Elke minuut kijkt het portaal naar wat het al weet voor het platformscherm:
 * de onderdelen, de runs in Dagster en de versheid van de lagen. Wat misgaat,
 * wordt een melding. Bij het begin en bij het einde gaat er één mail naar wie het
 * recht platform.meldingen heeft (of superadmin is) én bij het account de mails
 * aan heeft staan (DF-ADR-034); alles in één mail per ronde.
 *
 *   run:<id>        een run is mislukt (alleen runs die na het starten van het portaal eindigden)
 *   vast:<id>       een run draait veel langer dan normaal (een spookrun, of iets hangt)
 *   rij             runs wachten al meer dan een half uur in de rij
 *   onderdeel:<x>   een onderdeel antwoordt niet (twee keer achter elkaar)
 *   laag:<laag>     een ruwe laag is verouderd of mist tabellen (twee keer achter elkaar)
 *
 * Dat "twee keer achter elkaar" voorkomt een mail bij een herstart van een minuut.
 */
import type pg from "pg";
import type { Mailer } from "./mail.js";
import { bericht } from "./mail.js";
import type { Run } from "./koppelingen.js";
import type { Versheid } from "./routes/platform.js";

export type Soort = "run" | "vast" | "rij" | "onderdeel" | "laag";
export interface Toestand { sleutel: string; soort: Soort; onderwerp: string; toelichting: string; eenmalig: boolean }
export interface Stand {
  onderdelen: { naam: string; stand: string; toelichting?: string }[];
  runs: Run[] | null;
  versheid: Versheid[];
}

/** Hoe lang een run van een job mag duren voordat hij als vastgelopen geldt, in minuten. */
const MAX_DUUR: Record<string, number> = { ingestie: 20, keten: 45, metadata: 60, verwijderen: 30, onderhoud: 120 };
const RIJ_MINUTEN = 30;

/** Wat er nu mis is, uit de stand van het platform. Zuiver: makkelijk te testen. */
export function bepaal(stand: Stand, nu: Date, sinds: Date): Toestand[] {
  const uit: Toestand[] = [];
  const t = nu.getTime() / 1000;
  for (const o of stand.onderdelen) {
    if (o.stand !== "ok") uit.push({ sleutel: `onderdeel:${o.naam}`, soort: "onderdeel", onderwerp: `${o.naam} antwoordt niet`, toelichting: o.toelichting ?? "", eenmalig: false });
  }
  const wachtend: Run[] = [];
  for (const r of stand.runs ?? []) {
    if (r.status === "FAILURE" && r.endTime && r.endTime * 1000 >= sinds.getTime()) {
      uit.push({ sleutel: `run:${r.runId}`, soort: "run", onderwerp: `Run ${r.jobName} mislukt`, toelichting: `Run ${r.runId.slice(0, 8)}; de fout staat in Dagster.`, eenmalig: true });
    }
    const max = (MAX_DUUR[r.jobName] ?? 60) * 60;
    if ((r.status === "STARTED" || r.status === "STARTING") && r.startTime && t - r.startTime > max) {
      uit.push({
        sleutel: `vast:${r.runId}`, soort: "vast", onderwerp: `Run ${r.jobName} loopt al ${Math.round((t - r.startTime) / 60)} minuten`,
        toelichting: `Normaal hooguit ${max / 60} minuten. Andere runs wachten zolang. Breek hem af in Dagster als hij niet meer loopt.`, eenmalig: false,
      });
    }
    if (r.status === "QUEUED" && r.creationTime && t - r.creationTime > RIJ_MINUTEN * 60) wachtend.push(r);
  }
  if (wachtend.length) {
    uit.push({ sleutel: "rij", soort: "rij", onderwerp: `${wachtend.length} run(s) wachten langer dan ${RIJ_MINUTEN} minuten`, toelichting: wachtend.map((r) => r.jobName).join(", "), eenmalig: false });
  }
  for (const v of stand.versheid) {
    if (v.stand === "verouderd") uit.push({ sleutel: `laag:${v.laag}`, soort: "laag", onderwerp: `${v.laag} wordt niet bijgewerkt`, toelichting: v.ritme === "nacht" ? "Vannacht kwam er geen nieuw bestand." : "Al meer dan een half uur geen nieuwe gegevens.", eenmalig: false });
    if (v.stand === "onvolledig") uit.push({ sleutel: `laag:${v.laag}`, soort: "laag", onderwerp: `${v.laag} mist tabellen`, toelichting: `${v.in_lakekeeper} van de ${v.tabellen} tabellen staan in de catalogus.`, eenmalig: false });
  }
  return uit;
}

export class Bewaker {
  private vorige = new Set<string>(); // wat de vorige ronde ook al mis was (voor "twee keer achter elkaar")
  private readonly sinds: Date;

  constructor(private pool: pg.Pool, private mailer: Mailer, private portaalUrl: string, private nu: () => Date = () => new Date()) {
    this.sinds = this.nu();
  }

  /** Eén ronde. Geeft wat er nieuw en wat er opgelost is. */
  async ronde(stand: Stand): Promise<{ nieuw: Toestand[]; opgelost: { onderwerp: string }[] }> {
    const nu = this.nu();
    const nuMis = bepaal(stand, nu, this.sinds);
    const dezeKeer = new Set(nuMis.map((x) => x.sleutel));
    // Eenmalig (een mislukte run) telt meteen; de rest pas als het de vorige ronde ook al zo was.
    const echt = nuMis.filter((x) => x.eenmalig || this.vorige.has(x.sleutel));
    this.vorige = dezeKeer;

    const open = (await this.pool.query("SELECT id, sleutel, onderwerp FROM meldingen WHERE opgelost IS NULL")).rows as { id: number; sleutel: string; onderwerp: string }[];
    const openSleutels = new Set(open.map((o) => o.sleutel));
    const nieuw: Toestand[] = [];
    for (const x of echt) {
      if (openSleutels.has(x.sleutel)) continue;
      if (x.eenmalig) {
        // Een mislukte run meldt het portaal één keer, en hij is meteen "afgehandeld".
        const r = await this.pool.query(
          `INSERT INTO meldingen (sleutel, soort, onderwerp, toelichting, sinds, opgelost)
           SELECT $1, $2, $3, $4, $5, $5 WHERE NOT EXISTS (SELECT 1 FROM meldingen WHERE sleutel = $1) RETURNING id`,
          [x.sleutel, x.soort, x.onderwerp, x.toelichting, nu]);
        if (r.rowCount) nieuw.push(x);
      } else {
        await this.pool.query("INSERT INTO meldingen (sleutel, soort, onderwerp, toelichting, sinds) VALUES ($1, $2, $3, $4, $5)", [x.sleutel, x.soort, x.onderwerp, x.toelichting, nu]);
        nieuw.push(x);
      }
    }
    // Opgelost: open, maar nu niet meer mis (ook niet in de eerste ronde, om flapperen te voorkomen).
    const opgelost = open.filter((o) => !dezeKeer.has(o.sleutel));
    for (const o of opgelost) await this.pool.query("UPDATE meldingen SET opgelost = $2 WHERE id = $1", [o.id, nu]);

    if (nieuw.length || opgelost.length) await this.mail(nieuw, opgelost);
    return { nieuw, opgelost };
  }

  private async mail(nieuw: Toestand[], opgelost: { onderwerp: string }[]) {
    const aan = (await this.pool.query(
      `SELECT DISTINCT a.email FROM accounts a JOIN lidmaatschappen l ON l.account = a.id JOIN groepen g ON g.id = l.groep
        WHERE a.status = 'actief' AND a.meldingen_mailen AND (g.superadmin OR 'platform.meldingen' = ANY (g.rechten)) ORDER BY a.email`)).rows.map((r) => r.email as string);
    if (!aan.length) return;
    const delen = [nieuw.length && `${nieuw.length} nieuwe melding${nieuw.length > 1 ? "en" : ""}`, opgelost.length && `${opgelost.length} opgelost`].filter(Boolean);
    const regels = [
      ...nieuw.map((x) => `⚠ ${x.onderwerp}. ${x.toelichting}`),
      ...opgelost.map((o) => `✓ Opgelost: ${o.onderwerp}.`),
      `Het platform: ${this.portaalUrl}/platform`,
      "Je krijgt deze mail omdat een beheerder dit bij je account in het portaal heeft aangezet (Accounts, kolom Alertmails).",
    ];
    await this.mailer.verstuur(bericht(aan, `Datafundament: ${delen.join(", ")}`, regels));
    await this.pool.query("UPDATE meldingen SET gemaild = gemaild + 1 WHERE sleutel = ANY ($1)", [[...nieuw.map((x) => x.sleutel)]]);
  }
}
