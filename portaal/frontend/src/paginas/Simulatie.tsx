import { useEffect, useRef } from "react";
import {
  Alert, Heading1, Heading2, Paragraph, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow,
} from "@utrecht/component-library-react";
import { api } from "../api";
import { t } from "../i18n";
import { relatief, useLaden } from "./gedeeld";
import { useVerversen } from "./Werkplaatsen";

interface Stand {
  gekoppeld: boolean; fout?: string; toestand?: "niet-ingericht" | "loopt" | "staat-stil" | "klaar";
  ingericht?: boolean; nu?: string; klok?: string; start?: string; eind?: string;
  export?: { bron: string; tot: string }[];
  totalen?: Record<string, number>;
  bouw?: Record<string, number>;
  sinds_start?: Record<string, number>;
  per_dag?: { dag: string; soort: string; n: number }[];
  recent?: { tijdstip: string; soort: string; tekst: string }[];
}

const TZ = "Europe/Amsterdam";
const tijd = (w: string, metJaar = false) => new Date(w).toLocaleString("nl-NL", {
  timeZone: TZ, day: "numeric", month: "short", ...(metJaar ? { year: "numeric" } : {}), hour: "2-digit", minute: "2-digit" });
const SOORTEN = ["geboorte", "overlijden", "verhuizing", "vestiging", "vertrek", "melding", "zaak", "bouwproject", "oplevering", "woz", "aanslagen"];
const soortNaam = (s: string) => { try { return t(`simS_${s}` as never); } catch { return s; } };

/** Gebeurtenissen per dag, gestapeld per soort (Observable Plot, pas geladen als hij nodig is). */
function PerDag({ rijen }: { rijen: NonNullable<Stand["per_dag"]> }) {
  const vak = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let weg = false;
    import("@observablehq/plot").then((Plot) => {
      if (weg || !vak.current) return;
      const data = rijen.map((r) => ({ ...r, datum: new Date(`${r.dag}T12:00:00`), soortNaam: soortNaam(r.soort) }));
      const grafiek = Plot.plot({
        width: vak.current.clientWidth || 720, height: 260, marginLeft: 44,
        x: { type: "band", label: null, tickFormat: (d: Date) => d.toLocaleDateString("nl-NL", { day: "numeric", month: "short" }) },
        y: { label: t("simAantal"), grid: true },
        color: { legend: true, domain: SOORTEN.filter((s) => data.some((r) => r.soort === s)).map(soortNaam) },
        marks: [Plot.barY(data, { x: "datum", y: "n", fill: "soortNaam", title: (r: { soortNaam: string; n: number }) => `${r.soortNaam}: ${r.n}` }), Plot.ruleY([0])],
      });
      // Plot zet een <style> in de grafiek; de CSP van het portaal staat dat niet toe (regels in stijl.css).
      grafiek.querySelectorAll("style").forEach((x) => x.remove());
      vak.current.replaceChildren(grafiek);
    });
    return () => { weg = true; };
  }, [rijen]);
  return <div ref={vak} className="gr-vak sim-grafiek" />;
}

/** Simulatie (DF-ADR-031): loopt de klok, wat er is gebeurd, en wat er nu in de gemeente is. */
export function Simulatie() {
  const s = useLaden(() => api<Stand>("GET", "/api/simulatie"));
  useVerversen(s.herlaad, 60_000);
  const d = s.data;
  const tot = d?.totalen ?? {};
  const voortgang = d?.klok && d.start && d.eind
    ? Math.min(1, Math.max(0, (Date.parse(d.klok) - Date.parse(d.start)) / (Date.parse(d.eind) - Date.parse(d.start)))) : 0;
  const dagNr = d?.klok && d.start ? Math.floor((Date.parse(d.klok) - Date.parse(d.start)) / 86_400_000) + 1 : 0;
  return (
    <>
      <Heading1>{t("simulatie")}</Heading1>
      <Paragraph className="ab-klein">{t("simUitleg")}</Paragraph>
      {s.fout && <Alert type="error"><Paragraph>{s.fout}</Paragraph></Alert>}
      {d && !d.gekoppeld && <Alert type="info"><Paragraph>{t("simNietGekoppeld")}</Paragraph></Alert>}
      {d?.fout && <Alert type="error"><Paragraph>{d.fout}</Paragraph></Alert>}
      {d?.toestand === "niet-ingericht" && <Alert type="info"><Paragraph>{t("simNietIngericht")}</Paragraph></Alert>}
      {d?.ingericht && d.klok && (
        <>
          {d.toestand === "staat-stil" && <Alert type="warning"><Paragraph>{t("simStaatStil").replace("{wanneer}", relatief(d.klok))}</Paragraph></Alert>}
          <div className="ab-getallen">
            <div className={`ab-kaart ab-getalkaart${d.toestand === "staat-stil" ? " let-op" : ""}`}>
              <span className="ab-getal">{t(`simT_${d.toestand}` as never)}</span>
              <span className="ab-getal-titel">{t("simKlokStaatOp")} {tijd(d.klok, true)}</span>
            </div>
            <div className="ab-kaart ab-getalkaart">
              <span className="ab-getal">{t("simDag")} {dagNr}</span>
              <span className="ab-getal-titel">{t("simVanDe")} 365 · {Math.round(voortgang * 100)}%</span>
            </div>
            <div className="ab-kaart ab-getalkaart">
              <span className="ab-getal">{(tot.synthetisch ?? 0).toLocaleString("nl-NL")}</span>
              <span className="ab-getal-titel">{t("simSynthetischeInwoners")} ({(tot.persoonslijsten ?? 0).toLocaleString("nl-NL")} {t("simPersoonslijsten")})</span>
            </div>
            <div className="ab-kaart ab-getalkaart">
              <span className="ab-getal">{d.export?.length ? relatief(d.export[0].tot) : "—"}</span>
              <span className="ab-getal-titel">{t("simLaatsteExport")}</span>
            </div>
          </div>
          <progress className="sim-voortgang" max={1} value={voortgang} aria-label={t("simVoortgang")} />

          <Heading2>{t("simPerDag")}</Heading2>
          {d.per_dag?.length ? <PerDag rijen={d.per_dag} /> : <Paragraph className="ab-klein">{t("simNogNiets")}</Paragraph>}

          <div className="sim-twee">
            <section>
              <Heading2>{t("simSindsStart")}</Heading2>
              <div className="ab-tabel">
                <Table>
                  <TableBody>
                    {SOORTEN.filter((x) => d.sinds_start?.[x]).map((x) => (
                      <TableRow key={x}><TableCell>{soortNaam(x)}</TableCell><TableCell className="ab-rechts">{d.sinds_start![x].toLocaleString("nl-NL")}</TableCell></TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>
            <section>
              <Heading2>{t("simNu")}</Heading2>
              <div className="ab-tabel">
                <Table>
                  <TableBody>
                    <TableRow><TableCell>{t("simMeldingen")}</TableCell><TableCell className="sim-waarde">{tot.meldingen_open} {t("simOpen")} · {tot.meldingen} {t("simTotaal")}</TableCell></TableRow>
                    <TableRow><TableCell>{t("simZaken")}</TableCell><TableCell className="sim-waarde">{tot.zaken_open} {t("simOpen")} · {tot.zaken} {t("simTotaal")}</TableCell></TableRow>
                    <TableRow><TableCell>{t("simBouw")}</TableCell><TableCell className="sim-waarde">
                      {["vergunning", "bouw", "gereed", "ingemeten"].filter((f) => d.bouw?.[f]).map((f) => `${d.bouw![f]} ${t(`simF_${f}` as never)}`).join(" · ") || "0"}
                    </TableCell></TableRow>
                    <TableRow><TableCell>{t("simSociaal")}</TableCell><TableCell className="sim-waarde">
                      {tot.wmo_lopend} Wmo · {tot.jeugdhulp_lopend} {t("simJeugdhulp")} · {tot.bijstand_lopend} {t("simBijstand")}
                    </TableCell></TableRow>
                  </TableBody>
                </Table>
              </div>
            </section>
          </div>

          <Heading2>{t("simLaatste")}</Heading2>
          <Paragraph className="ab-klein">{t("simLaatsteUitleg")}</Paragraph>
          <div className="ab-tabel">
            <Table>
              <TableHeader><TableRow>
                <TableHeaderCell>{t("simTijdstip")}</TableHeaderCell><TableHeaderCell>{t("simSoort")}</TableHeaderCell><TableHeaderCell>{t("simWat")}</TableHeaderCell>
              </TableRow></TableHeader>
              <TableBody>
                {(d.recent ?? []).map((r, i) => (
                  <TableRow key={i}>
                    <TableCell className="ab-klein sim-tijd">{tijd(r.tijdstip)}</TableCell>
                    <TableCell><span className="bb-status">{soortNaam(r.soort)}</span></TableCell>
                    <TableCell className="ab-klein">{r.tekst}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Paragraph className="ab-klein">{t("simStandVan")} {relatief(d.nu)}.</Paragraph>
        </>
      )}
    </>
  );
}
