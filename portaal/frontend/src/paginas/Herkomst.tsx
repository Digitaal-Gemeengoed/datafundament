import { useMemo, useState } from "react";
import {
  Alert, Heading2, Heading3, Paragraph, SecondaryActionButton,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow,
} from "@utrecht/component-library-react";
import { api } from "../api";
import { t, tijd } from "../i18n";
import { useLaden } from "./gedeeld";
import { L } from "../App";

type Soort = "bron" | "ruw" | "stand" | "geodata" | "uniform" | "dataproduct";
interface ModelInfo {
  naam: string; plek: string; materialisatie: string | null; bestand: string | null; sql: string | null;
  kolommen: { naam: string; omschrijving: string | null; privacy: string | null; tests: string[] }[]; tests: string[];
}
interface Stap {
  id: string; soort: Soort; kolom: number; naam: string; omschrijving: string | null; bron: string | null;
  tabellen: { naam: string; laatst: number | null }[]; laatst: number | null; model: ModelInfo | null;
}
interface Privacy { pseudoniem_voor: Record<string, string>; genest: string[] | null; weg: string[]; persoonsgebonden: boolean }
interface BronInfo {
  omschrijving: string; soort: "database" | "api" | "bestand" | "upload"; tabellen: string[]; vervangen: string[];
  lagen: Record<string, "append" | "upsert" | "vervangen">; cdc: boolean; privacy: Record<string, Privacy>; code: string[];
}
interface Herkomst {
  stappen: Stap[]; lijnen: { van: string; naar: string }[];
  ingestie: { bronnen: Record<string, BronInfo>; schemas: { naam: string; job: string; cron: string; uitleg: string }[] } | null;
  bestanden: Record<string, string>; stand: string;
}

const B = 196, H = 50, TUSSEN_X = 64, TUSSEN_Y = 14, MARGE = 16, KOP = 34;
const KOLOMMEN = ["hkBron", "hkRuw", "hkStand", "hkUniform", "hkDataproduct"] as const;
const GITHUB = "https://github.com/Digitaal-Gemeengoed/datafundament/blob/main/";

/** Vandaag alleen de tijd, anders de datum: past in een vakje. */
function kort(ms: number): string {
  const d = new Date(ms), nu = new Date();
  const vandaag = d.toDateString() === nu.toDateString();
  return new Intl.DateTimeFormat(document.documentElement.lang === "en" ? "en-GB" : "nl-NL", vandaag ? { timeStyle: "short" } : { dateStyle: "short" }).format(d);
}

const naamVan = (s: Stap) =>
  s.soort === "bron" ? s.naam.toUpperCase()
  : s.soort === "geodata" ? "PDOK / CBS"
  : s.soort === "ruw" || s.soort === "stand" ? s.naam
  : s.model?.naam ?? s.naam.split("/").at(-1)!;
const onder = (s: Stap) =>
  s.soort === "uniform" || s.soort === "dataproduct"
    ? (s.id.includes(":dwh/") ? "PostGIS (dwh)" : "Iceberg")
    : `${s.tabellen.length} ${s.tabellen.length === 1 ? t("hkTabel") : t("tabellen").toLowerCase()}`;

/** Plaats per stap: bron, ruw en stand op één rij per bron; daarna op het gemiddelde van wie ervoor komt. */
function indeling(h: Herkomst) {
  const plek = new Map<string, { x: number; y: number }>();
  const ouders = new Map<string, string[]>();
  for (const l of h.lijnen) ouders.set(l.naar, [...(ouders.get(l.naar) ?? []), l.van]);
  const bronnen = [...new Set(h.stappen.filter((s) => s.bron && s.soort !== "geodata").map((s) => s.bron!))].sort();
  const rijVanBron = new Map(bronnen.map((b, i) => [b, i]));
  const x = (k: number) => MARGE + k * (B + TUSSEN_X);
  const y = (r: number) => KOP + MARGE + r * (H + TUSSEN_Y);
  let maxRij = bronnen.length - 1;
  for (const s of h.stappen) {
    if (s.soort === "bron" || s.soort === "ruw" || s.soort === "stand") plek.set(s.id, { x: x(s.kolom), y: y(rijVanBron.get(s.bron!) ?? 0) });
  }
  // Geodata in de kolom van de stand, onder de bronnen.
  const geo = h.stappen.filter((s) => s.soort === "geodata");
  geo.forEach((s, i) => { plek.set(s.id, { x: x(2), y: y(bronnen.length + i) }); maxRij = Math.max(maxRij, bronnen.length + i); });
  for (const k of [3, 4]) {
    // Eerst wie uit een eerdere kolom komt, daarna wie in dezelfde kolom volgt (dwh na het dataproduct).
    const hier = h.stappen.filter((s) => s.kolom === k);
    const binnen = (s: Stap) => (ouders.get(s.id) ?? []).some((o) => hier.some((x) => x.id === o));
    const gewenst = [...hier.filter((s) => !binnen(s)), ...hier.filter(binnen)].map((s) => {
      const ys = (ouders.get(s.id) ?? []).map((o) => plek.get(o)?.y).filter((v): v is number => v !== undefined);
      const yy = ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : y(0);
      if (binnen(s)) plek.set(s.id, { x: x(k), y: yy }); // voorlopig, voor wie hierna komt
      return { s, y: yy };
    });
    const eerst = gewenst.filter((g) => !binnen(g.s)).sort((a, b) => a.y - b.y);
    // Wie in dezelfde kolom volgt, direct onder zijn ouder.
    const volgend = gewenst.filter((g) => binnen(g.s));
    let vrij = y(0);
    const rij: { s: Stap; y: number }[] = [];
    for (const g of eerst) {
      rij.push(g);
      for (const v of volgend) if ((ouders.get(v.s.id) ?? []).includes(g.s.id) && !rij.includes(v)) rij.push({ s: v.s, y: 0 });
    }
    for (const v of volgend) if (!rij.some((r) => r.s.id === v.s.id)) rij.push(v);
    for (const g of rij) {
      const yy = Math.max(vrij, g.y);
      plek.set(g.s.id, { x: x(k), y: yy });
      vrij = yy + H + TUSSEN_Y;
      maxRij = Math.max(maxRij, Math.round((yy - KOP - MARGE) / (H + TUSSEN_Y)));
    }
  }
  return { plek, breedte: x(5) - TUSSEN_X + MARGE, hoogte: y(maxRij + 1) + MARGE };
}

/** Alles wat ervoor en erna komt: het pad door de keten. */
function keten(h: Herkomst, id: string): Set<string> {
  const uit = new Set([id]);
  const loop = (richting: "van" | "naar") => {
    const rij = [id];
    while (rij.length) {
      const n = rij.pop()!;
      for (const l of h.lijnen) {
        const [a, b] = richting === "naar" ? [l.van, l.naar] : [l.naar, l.van];
        if (a === n && !uit.has(b)) { uit.add(b); rij.push(b); }
      }
    }
  };
  loop("naar"); loop("van");
  return uit;
}

/** Van bron via ingestie en transformatie naar dataproduct, met de code van elke stap (DF-ADR-025). */
export function Herkomst({ naarTabellen }: { naarTabellen: (laag: string) => void }) {
  const { data, fout } = useLaden(() => api<Herkomst>("GET", "/api/datamodel/herkomst"));
  const [keuze, zetKeuze] = useState<string | null>(null);
  const [bestand, zetBestand] = useState<string | null>(null);
  const ind = useMemo(() => (data ? indeling(data) : null), [data]);
  const pad = useMemo(() => (data && keuze ? keten(data, keuze) : null), [data, keuze]);
  const stap = data?.stappen.find((s) => s.id === keuze) ?? null;
  const kies = (id: string) => { zetKeuze(id === keuze ? null : id); zetBestand(null); };

  if (fout) return <Alert type="error"><Paragraph>{fout}</Paragraph></Alert>;
  if (!data || !ind) return <Paragraph>{t("laden")}</Paragraph>;
  return (
    <>
      <Paragraph className="ab-klein">{t("hkUitleg")}</Paragraph>
      <div className="dm-diagram hk-diagram">
        <svg width={ind.breedte} height={ind.hoogte} viewBox={`0 0 ${ind.breedte} ${ind.hoogte}`} role="img" aria-label={t("hkHerkomst")}>
          <defs>
            <marker id="hk-pijl" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" className="dm-pijlpunt" />
            </marker>
          </defs>
          {KOLOMMEN.map((k, i) => (
            <text key={k} x={MARGE + i * (B + TUSSEN_X)} y={MARGE + 12} className="hk-kolomkop">{t(k)}</text>
          ))}
          {data.lijnen.map((l) => {
            const a = ind.plek.get(l.van), b = ind.plek.get(l.naar);
            if (!a || !b) return null;
            const aan = !pad || (pad.has(l.van) && pad.has(l.naar));
            let d: string;
            if (a.x === b.x && b.y === a.y + H + TUSSEN_Y) {
              // Direct eronder in dezelfde kolom: recht naar beneden.
              d = `M${a.x + B / 2},${a.y + H} L${b.x + B / 2},${b.y - 2}`;
            } else if (a.x === b.x) {
              const x1 = a.x + B, y1 = a.y + H / 2, y2 = b.y + H / 2;
              d = `M${x1},${y1} C${x1 + 40},${y1} ${x1 + 40},${y2} ${x1 + 2},${y2}`;
            } else if (b.x - a.x > B + TUSSEN_X) {
              // Over een kolom heen: door de ruimte onder de rij, niet dwars door de vakjes.
              const x1 = a.x + B, y1 = a.y + H / 2, x2 = b.x - 2, y2 = b.y + H / 2, gy = a.y + H + TUSSEN_Y / 2;
              const xa = x1 + TUSSEN_X / 2, xb = b.x - TUSSEN_X / 2;
              d = `M${x1},${y1} C${xa},${y1} ${xa - 10},${gy} ${xa + 6},${gy} L${xb - 6},${gy} C${xb + 10},${gy} ${xb},${y2} ${x2},${y2}`;
            } else {
              const x1 = a.x + B, y1 = a.y + H / 2, x2 = b.x - 2, y2 = b.y + H / 2, m = (x1 + x2) / 2;
              d = `M${x1},${y1} C${m},${y1} ${m},${y2} ${x2},${y2}`;
            }
            return <path key={`${l.van}>${l.naar}`} d={d} className={`dm-lijn${aan ? "" : " hk-uit"}`} markerEnd="url(#hk-pijl)" />;
          })}
          {data.stappen.map((s) => {
            const p = ind.plek.get(s.id);
            if (!p) return null;
            const aan = !pad || pad.has(s.id);
            return (
              <g key={s.id} className={`hk-stap hk-${s.soort}${s.id === keuze ? " hk-gekozen" : ""}${aan ? "" : " hk-uit"}`}
                transform={`translate(${p.x},${p.y})`} role="button" tabIndex={0} aria-pressed={s.id === keuze}
                onClick={() => kies(s.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); kies(s.id); } }}>
                <title>{s.omschrijving ?? naamVan(s)}</title>
                <rect width={B} height={H} rx="6" className="hk-doos" />
                <rect width="5" height={H} rx="2" className="hk-band" />
                <text x="14" y="20" className="hk-naam">{naamVan(s).length > 23 ? `${naamVan(s).slice(0, 22)}…` : naamVan(s)}</text>
                <text x="14" y="38" className="hk-onder">{onder(s)}{s.laatst ? ` · ${kort(s.laatst)}` : ""}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <Paragraph className="ab-klein">{t("hkKlik")} {t("dmStand")} {tijd(data.stand)}.</Paragraph>
      {data.ingestie && data.ingestie.schemas.length > 0 && (
        <ul className="ab-klein hk-schemas">
          {data.ingestie.schemas.map((s) => <li key={s.naam}><span className="ab-mono">{s.naam}</span> ({s.cron}): {s.uitleg}</li>)}
        </ul>
      )}
      {stap && <Details h={data} s={stap} kies={kies} bestand={bestand} zetBestand={zetBestand} naarTabellen={naarTabellen} />}
    </>
  );
}

function Details({ h, s, kies, bestand, zetBestand, naarTabellen }: {
  h: Herkomst; s: Stap; kies: (id: string) => void; bestand: string | null; zetBestand: (b: string | null) => void; naarTabellen: (laag: string) => void;
}) {
  const bron = s.bron ? h.ingestie?.bronnen[s.bron] : undefined;
  const ervoor = h.lijnen.filter((l) => l.naar === s.id).map((l) => h.stappen.find((x) => x.id === l.van)).filter(Boolean) as Stap[];
  const erna = h.lijnen.filter((l) => l.van === s.id).map((l) => h.stappen.find((x) => x.id === l.naar)).filter(Boolean) as Stap[];
  const code = s.model ? [] : (bron?.code ?? []).filter((c) => h.bestanden[c] !== undefined);
  const stapKnop = (x: Stap) => <button key={x.id} type="button" className="ab-linkknop hk-stapknop" onClick={() => kies(x.id)}>{naamVan(x)}</button>;

  return (
    <section className="hk-details" aria-live="polite">
      <Heading2>{naamVan(s)} <span className="hk-soortlabel">{t(`hkSoort_${s.soort}` as Parameters<typeof t>[0])}</span></Heading2>
      {s.omschrijving && <Paragraph>{s.omschrijving}</Paragraph>}
      <Paragraph className="ab-klein">{t(`hkWat_${s.soort}` as Parameters<typeof t>[0])}</Paragraph>
      <div className="hk-buren ab-klein">
        {ervoor.length > 0 && <div>{t("hkErvoor")}: {ervoor.map(stapKnop)}</div>}
        {erna.length > 0 && <div>{t("hkErna")}: {erna.map(stapKnop)}</div>}
      </div>

      {s.soort === "bron" && bron && (
        <>
          <Heading3>{t("hkHoe")}</Heading3>
          <ul className="ab-klein">
            <li>{t(`hkBronSoort_${bron.soort}` as Parameters<typeof t>[0])}{bron.cdc ? ` ${t("hkCdc")}` : ""}</li>
            {Object.entries(bron.lagen).map(([laag, wijze]) => (
              <li key={laag}><span className="ab-mono">{laag}</span>: {t(wijze === "append" ? "hkAppend" : wijze === "vervangen" ? "hkVervangenLaag" : "hkUpsert")}</li>
            ))}
            {bron.vervangen.length > 0 && <li>{t("hkVervangen")}: <span className="ab-mono">{bron.vervangen.join(", ")}</span></li>}
          </ul>
          <Heading3>{t("hkPrivacy")}</Heading3>
          {Object.keys(bron.privacy).length === 0 ? <Paragraph className="ab-klein">{t("hkGeenPersonen")}</Paragraph> : (
            <div className="ab-tabel">
              <Table>
                <TableHeader><TableRow>
                  <TableHeaderCell>{t("tabel")}</TableHeaderCell><TableHeaderCell>{t("hkPseudoniem")}</TableHeaderCell><TableHeaderCell>{t("hkWeg")}</TableHeaderCell>
                </TableRow></TableHeader>
                <TableBody>
                  {Object.entries(bron.privacy).map(([tabel, p]) => (
                    <TableRow key={tabel}>
                      <TableCell className="ab-mono">{tabel === "*" ? t("hkAlleTabellen") : tabel}</TableCell>
                      <TableCell className="ab-klein">
                        {Object.entries(p.pseudoniem_voor).map(([van, naar]) => <div key={van}><span className="ab-mono">{van}</span> → <span className="ab-mono">{naar}</span></div>)}
                        {p.genest && <div><span className="ab-mono">{p.genest.join(".")}</span> → <span className="ab-mono">{p.genest[0]}.pseudoniem</span></div>}
                        {p.persoonsgebonden && <div>{t("hkPersoonsgebonden")}</div>}
                      </TableCell>
                      <TableCell className="ab-mono ab-klein">{p.weg.join(", ") || "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <Paragraph className="ab-klein">{t("hkTabellenBron")}: <span className="ab-mono">{bron.tabellen.join(", ")}</span></Paragraph>
        </>
      )}

      {(s.soort === "ruw" || s.soort === "stand" || s.soort === "geodata") && (
        <>
          <Heading3>{t("tabellen")}</Heading3>
          <ul className="ab-klein hk-tabellen">
            {s.tabellen.map((x) => <li key={x.naam}><span className="ab-mono">{x.naam}</span>{x.laatst ? ` · ${tijd(new Date(x.laatst).toISOString())}` : ""}</li>)}
          </ul>
          {(s.soort === "stand" || s.soort === "geodata") && (
            <SecondaryActionButton onClick={() => naarTabellen(s.naam)}>{t("hkNaarTabellen")}</SecondaryActionButton>
          )}
        </>
      )}

      {s.model && (
        <>
          <Paragraph className="ab-klein">
            {t("inTrino")}: <span className="ab-mono">{s.model.plek}</span>
            {s.model.materialisatie && <> · {t("hkMaterialisatie")}: <span className="ab-mono">{s.model.materialisatie}</span></>}
            {" · "}<L naar={`/query?sql=${encodeURIComponent(`SELECT *\nFROM ${s.model.plek}\nLIMIT 100`)}`}>{t("openenInQuery")}</L>
          </Paragraph>
          {s.model.sql && (
            <>
              <Heading3>{t("hkSql")} {s.model.bestand && <a className="hk-github ab-klein" href={GITHUB + s.model.bestand} target="_blank" rel="noreferrer">{s.model.bestand}</a>}</Heading3>
              <pre className="ab-mono hk-code">{s.model.sql}</pre>
            </>
          )}
          {s.model.kolommen.length > 0 && (
            <>
              <Heading3>{t("hkRegels")}</Heading3>
              <div className="ab-tabel">
                <Table>
                  <TableHeader><TableRow>
                    <TableHeaderCell>{t("kolom")}</TableHeaderCell><TableHeaderCell>{t("omschrijving")}</TableHeaderCell><TableHeaderCell>{t("hkTests")}</TableHeaderCell>
                  </TableRow></TableHeader>
                  <TableBody>
                    {s.model.kolommen.map((k) => (
                      <TableRow key={k.naam}>
                        <TableCell className="ab-mono">{k.naam}{k.privacy && <div className="ab-klein hk-privacy">{k.privacy}</div>}</TableCell>
                        <TableCell className="ab-klein">{k.omschrijving ?? "—"}</TableCell>
                        <TableCell className="ab-mono ab-klein">{k.tests.join(", ") || "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </>
      )}

      {code.length > 0 && (
        <>
          <Heading3>{t("hkCode")}</Heading3>
          <div className="hk-bestanden">
            {code.map((c) => (
              <SecondaryActionButton key={c} aria-pressed={bestand === c} onClick={() => zetBestand(bestand === c ? null : c)}>{c.split("/").at(-1)}</SecondaryActionButton>
            ))}
          </div>
          {bestand && (
            <>
              <Paragraph className="ab-klein"><span className="ab-mono">{bestand}</span> · <a href={GITHUB + bestand} target="_blank" rel="noreferrer">GitHub</a></Paragraph>
              <pre className="ab-mono hk-code">{h.bestanden[bestand]}</pre>
            </>
          )}
        </>
      )}
    </section>
  );
}
