import { useMemo, useState } from "react";
import {
  Alert, Checkbox, FormField, FormLabel, Heading1, Heading2, Paragraph, Select, SelectOption,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow,
} from "@utrecht/component-library-react";
import { api } from "../api";
import { t, tijd } from "../i18n";
import { useLaden } from "./gedeeld";
import { Herkomst } from "./Herkomst";

interface Kolom { naam: string; type: string; verplicht: boolean; sleutel: boolean; privacy: string | null; omschrijving: string | null }
interface Tabel { naam: string; omschrijving: string | null; kolommen: Kolom[] }
interface Plek { laag: string; tabel: string; kolom: string }
interface Relatie { van: Plek; naar: Plek }
interface Laag { laag: string; soort: "bron" | "geodata" | "uniform" | "dataproduct"; tabellen: Tabel[]; relaties: Relatie[]; extern: Relatie[] }

const RIJ = 18, KOP = 26, MARGE = 24, TUSSEN_X = 70, TUSSEN_Y = 28, TEKEN = 7.2;

/** De naam van een laag zoals mensen hem kennen: BRP, WOZ, uniform. */
function laagNaam(l: Laag): string {
  if (l.soort === "bron") return l.laag.replace(/^ruw_/, "").replace(/_stand$/, "").toUpperCase();
  if (l.soort === "geodata") return "PDOK / CBS";
  return l.laag === "uniform" ? t("dmUniform") : t("dmDataproduct");
}

/** Het datamodel per laag: tabellen, kolommen en verwijzingen (DF-ADR-021). */
export function Datamodel() {
  const { data, fout } = useLaden(() => api<{ lagen: Laag[]; stand: string }>("GET", "/api/datamodel"));
  const [keuze, zetKeuze] = useState("");
  const [alles, zetAlles] = useState(false);
  const laag = data?.lagen.find((l) => l.laag === keuze) ?? data?.lagen[0];
  const [tab, zetTab] = useState<"tabellen" | "herkomst">(() => (new URLSearchParams(location.search).get("tab") === "herkomst" ? "herkomst" : "tabellen"));
  const kiesTab = (x: "tabellen" | "herkomst") => { zetTab(x); history.replaceState(null, "", x === "herkomst" ? "?tab=herkomst" : location.pathname); };

  return (
    <>
      <Heading1>{t("datamodel")}</Heading1>
      <div className="hk-tabs" role="tablist">
        {(["tabellen", "herkomst"] as const).map((x) => (
          <button key={x} type="button" role="tab" aria-selected={tab === x} className={`hk-tab${tab === x ? " hk-tab-aan" : ""}`} onClick={() => kiesTab(x)}>
            {t(x === "tabellen" ? "dmTabTabellen" : "dmTabHerkomst")}
          </button>
        ))}
      </div>
      {tab === "herkomst" && <Herkomst naarTabellen={(l) => { zetKeuze(l); kiesTab("tabellen"); }} />}
      {tab === "tabellen" && <Paragraph className="ab-klein">{t("datamodelUitleg")}</Paragraph>}
      {tab === "tabellen" && fout && <Alert type="error"><Paragraph>{fout}</Paragraph></Alert>}
      {tab === "tabellen" && data && laag && (
        <>
          <div className="dm-keuze">
            <FormField label={<FormLabel htmlFor="dm-laag">{t("laag")}</FormLabel>}>
              <Select id="dm-laag" value={laag.laag} onChange={(e) => zetKeuze(e.target.value)}>
                {data.lagen.map((l) => (
                  <SelectOption key={l.laag} value={l.laag}>
                    {l.soort === "bron" ? `${t("dmBron")}: ` : ""}{laagNaam(l)} ({l.laag}, {l.tabellen.length} {t("tabellen").toLowerCase()})
                  </SelectOption>
                ))}
              </Select>
            </FormField>
            <label className="dm-vink"><Checkbox checked={alles} onChange={() => zetAlles(!alles)} /> {t("dmAlleKolommen")}</label>
          </div>
          <Diagram laag={laag} alles={alles} />
          <Paragraph className="ab-klein">{t("dmLegenda")} {t("dmStand")} {tijd(data.stand)}.</Paragraph>

          {laag.extern.length > 0 && (
            <>
              <Heading2>{t("dmExtern")}</Heading2>
              <ul className="dm-extern">
                {laag.extern.map((r) => (
                  <li key={`${r.van.tabel}.${r.van.kolom}`}>
                    <span className="ab-mono">{r.van.tabel}.{r.van.kolom}</span> → <button type="button" className="ab-linkknop dm-naar" onClick={() => zetKeuze(r.naar.laag)}>
                      <span className="ab-mono">{r.naar.laag}.{r.naar.tabel}.{r.naar.kolom}</span></button>
                  </li>
                ))}
              </ul>
            </>
          )}

          <Heading2>{t("dmTabellen")}</Heading2>
          {laag.tabellen.map((tab) => (
            <details key={tab.naam} className="dm-details">
              <summary><span className="ab-mono">{tab.naam}</span> <span className="ab-klein">{tab.kolommen.length} {t("dmKolommen")}{tab.omschrijving ? ` — ${tab.omschrijving}` : ""}</span></summary>
              <Table>
                <TableHeader><TableRow>
                  <TableHeaderCell>{t("dmKolom")}</TableHeaderCell><TableHeaderCell>{t("dmType")}</TableHeaderCell>
                  <TableHeaderCell>{t("dmKenmerken")}</TableHeaderCell><TableHeaderCell>{t("dmOmschrijving")}</TableHeaderCell>
                </TableRow></TableHeader>
                <TableBody>
                  {tab.kolommen.map((k) => {
                    const naar = [...laag.relaties, ...laag.extern].find((r) => r.van.tabel === tab.naam && r.van.kolom === k.naam)?.naar;
                    return (
                      <TableRow key={k.naam}>
                        <TableCell className="ab-mono">{k.naam}</TableCell>
                        <TableCell className="ab-mono">{k.type}</TableCell>
                        <TableCell className="ab-klein">
                          {[k.sleutel && t("dmSleutel"), k.verplicht && t("dmVerplicht"), k.privacy && `${t("dmLabel")}: ${k.privacy}`,
                            naar && `→ ${naar.laag === laag.laag ? "" : `${naar.laag}.`}${naar.tabel}.${naar.kolom}`].filter(Boolean).join(" · ")}
                        </TableCell>
                        <TableCell className="ab-klein">{k.omschrijving ?? ""}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </details>
          ))}
        </>
      )}
    </>
  );
}

/**
 * Het diagram, zelf getekend in SVG: zonder inline stijlen, zodat het werkt met
 * de strenge Content-Security-Policy van het portaal. Tabellen waarnaar verwezen
 * wordt staan links, wie verwijst staat rechts daarvan.
 */
function Diagram({ laag, alles }: { laag: Laag; alles: boolean }) {
  const teken = useMemo(() => opmaak(laag, alles), [laag, alles]);
  return (
    <div className="dm-diagram">
      <svg viewBox={`0 0 ${teken.breedte} ${teken.hoogte}`} width={teken.breedte} height={teken.hoogte} role="img" aria-label={`${t("datamodel")} ${laag.laag}`}>
        <defs>
          <marker id="dm-pijl" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" className="dm-pijlpunt" />
          </marker>
        </defs>
        {teken.lijnen.map((l, i) => <path key={i} d={l} className="dm-lijn" markerEnd="url(#dm-pijl)" />)}
        {teken.dozen.map((d) => (
          <g key={d.naam}>
            <rect x={d.x} y={d.y} width={d.b} height={d.h} rx="6" className="dm-doos" />
            <rect x={d.x} y={d.y} width={d.b} height={KOP} rx="6" className="dm-kop" />
            <rect x={d.x} y={d.y + KOP - 6} width={d.b} height="6" className="dm-kop" />
            <text x={d.x + 10} y={d.y + 17} className="dm-kopnaam">{d.naam}</text>
            {d.regels.map((r, i) => (
              <g key={r.naam}>
                <text x={d.x + 10} y={d.y + KOP + 13 + i * RIJ} className={`dm-kolom${r.sleutel ? " dm-sleutel" : ""}${r.privacy ? " dm-privacy" : ""}`}>
                  {r.sleutel ? "🔑 " : r.verwijst ? "↗ " : ""}{r.naam}
                </text>
                <text x={d.x + d.b - 10} y={d.y + KOP + 13 + i * RIJ} textAnchor="end" className="dm-type">{r.privacy ? "● " : ""}{r.type}</text>
              </g>
            ))}
            {d.verborgen > 0 && <text x={d.x + 10} y={d.y + d.h - 7} className="dm-meer">+ {d.verborgen} {t("dmKolommen")}</text>}
          </g>
        ))}
      </svg>
    </div>
  );
}

interface Doos { naam: string; x: number; y: number; b: number; h: number; regels: (Kolom & { verwijst: boolean })[]; verborgen: number }

function opmaak(laag: Laag, alles: boolean) {
  const verwijst = new Set([...laag.relaties, ...laag.extern].map((r) => `${r.van.tabel}.${r.van.kolom}`));
  const doel = new Set(laag.relaties.map((r) => `${r.naar.tabel}.${r.naar.kolom}`));
  // Rang: wie nergens naar verwijst staat links; wie verwijst, rechts van zijn doel.
  const rang = new Map<string, number>();
  const bezig = new Set<string>();
  const bepaal = (tab: string): number => {
    if (rang.has(tab)) return rang.get(tab)!;
    if (bezig.has(tab)) return 0;
    bezig.add(tab);
    const naar = laag.relaties.filter((r) => r.van.tabel === tab && r.naar.tabel !== tab).map((r) => bepaal(r.naar.tabel) + 1);
    const r = Math.max(0, ...naar);
    rang.set(tab, r);
    return r;
  };
  laag.tabellen.forEach((tab) => bepaal(tab.naam));
  // Een tabel die zelf nergens naar verwijst, schuift op tot naast wie naar hem verwijst: kortere lijnen.
  for (const tab of laag.tabellen) {
    if (laag.relaties.some((r) => r.van.tabel === tab.naam && r.naar.tabel !== tab.naam)) continue;
    const van = laag.relaties.filter((r) => r.naar.tabel === tab.naam && r.van.tabel !== tab.naam).map((r) => rang.get(r.van.tabel)!);
    if (van.length) rang.set(tab.naam, Math.max(0, Math.min(...van) - 1));
  }
  const kolommen: Doos[][] = [];
  for (const tab of laag.tabellen) {
    const regels = tab.kolommen
      .map((k) => ({ ...k, verwijst: verwijst.has(`${tab.naam}.${k.naam}`) }))
      .filter((k) => alles || tab.kolommen.length <= 10 || k.sleutel || k.verwijst || k.privacy || doel.has(`${tab.naam}.${k.naam}`));
    const b = Math.max(190, ...[tab.naam, ...regels.map((r) => `${r.naam}  ${r.type}  ●`)].map((s) => s.length * TEKEN + 34));
    const verborgen = tab.kolommen.length - regels.length;
    const doos: Doos = { naam: tab.naam, x: 0, y: 0, b, h: KOP + regels.length * RIJ + (verborgen ? RIJ : 0) + 8, regels, verborgen };
    (kolommen[rang.get(tab.naam)!] ??= []).push(doos);
  }
  // Te lange kolommen in tweeën, zodat het diagram niet een toren wordt.
  const opgedeeld: Doos[][] = [];
  for (const k of kolommen.filter(Boolean)) {
    for (let i = 0; i < k.length; i += 8) opgedeeld.push(k.slice(i, i + 8));
  }
  let x = MARGE, hoogte = 0;
  const dozen: Doos[] = [];
  for (const k of opgedeeld) {
    const b = Math.max(...k.map((d) => d.b));
    let y = MARGE;
    for (const d of k) { d.x = x; d.y = y; d.b = b; y += d.h + TUSSEN_Y; dozen.push(d); }
    hoogte = Math.max(hoogte, y);
    x += b + TUSSEN_X;
  }
  const plek = (tab: string, kolom: string) => {
    const d = dozen.find((x) => x.naam === tab);
    if (!d) return null;
    const i = d.regels.findIndex((r) => r.naam === kolom);
    return { d, y: d.y + KOP + 9 + Math.max(0, i) * RIJ };
  };
  const lijnen: string[] = [];
  for (const r of laag.relaties) {
    const a = plek(r.van.tabel, r.van.kolom), b = plek(r.naar.tabel, r.naar.kolom);
    if (!a || !b) continue;
    if (a.d.x === b.d.x) { // in dezelfde kolom: via de rechterkant
      const xr = a.d.x + a.d.b;
      lijnen.push(`M${xr} ${a.y} C${xr + 50} ${a.y}, ${xr + 50} ${b.y}, ${xr} ${b.y}`);
      continue;
    }
    const links = b.d.x + b.d.b <= a.d.x; // doel links van de bron: van linkerrand naar rechterrand
    const x1 = links ? a.d.x : a.d.x + a.d.b, x2 = links ? b.d.x + b.d.b : b.d.x;
    const bocht = Math.max(40, Math.abs(x1 - x2) / 2);
    lijnen.push(`M${x1} ${a.y} C${x1 + (links ? -bocht : bocht)} ${a.y}, ${x2 + (links ? bocht : -bocht)} ${b.y}, ${x2} ${b.y}`);
  }
  return { dozen, lijnen, breedte: Math.max(x - TUSSEN_X + MARGE, 300), hoogte: Math.max(hoogte, 120) };
}
