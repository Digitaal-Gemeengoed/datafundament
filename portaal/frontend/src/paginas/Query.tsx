import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import {
  Alert, FormField, FormLabel, Heading1, Paragraph, PrimaryActionButton, SecondaryActionButton,
  Select, SelectOption, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Textarea, Textbox,
} from "@utrecht/component-library-react";
import { api, ApiFout } from "../api";
import { t } from "../i18n";
import { eersteQuery, mijnData, type MijnTabel } from "./MijnData";
import { gokType, TYPES, vindParameters, type ParamType, type Parameter } from "./parameters";
// Observable Plot is groot: pas laden als iemand de grafiek opent.
const Grafiek = lazy(() => import("./Grafiek").then((m) => ({ default: m.Grafiek })));

interface Uitkomst {
  queryId: string | null;
  kolommen: { naam: string; type: string }[];
  rijen: unknown[][];
  afgekapt: boolean;
  duurMs: number;
  fout: { melding: string; soort: string | null } | null;
}

const VOORBEELDEN: [string, string][] = [
  ["qSchemas", "SHOW SCHEMAS FROM lakehouse"],
  ["qDataproducten", "SHOW TABLES FROM lakehouse.dataproduct"],
  ["qPerBuurt", "SELECT buurtnaam, testpersonen, aantal_inwoners_cbs\nFROM lakehouse.dataproduct.testpersonen_per_buurt\nORDER BY testpersonen DESC\nLIMIT 20"],
  ["qDossier", "SELECT datum, datum_tot, domein, gebeurtenis, omschrijving, bedrag, status\nFROM lakehouse.dataproduct.persoonsdossier\nWHERE pseudoniem = (SELECT min(pseudoniem) FROM lakehouse.dataproduct.persoonsdossier)\n  AND (:domein IS NULL OR domein = :domein)\nORDER BY datum"],
];
const SLEUTEL = "df-query";

function perSchema(l: MijnTabel[]): [string, MijnTabel[]][] {
  const m = new Map<string, MijnTabel[]>();
  for (const x of l) {
    const k = `${x.catalog}.${x.schema}`;
    m.set(k, [...(m.get(k) ?? []), x]);
  }
  return [...m.entries()];
}

function waarde(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Een CSV met puntkomma's, zoals Excel in het Nederlands hem opent. */
function csv(u: Uitkomst): string {
  const cel = (v: unknown) => {
    const s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + [u.kolommen.map((k) => cel(k.naam)), ...u.rijen.map((r) => r.map(cel))].map((r) => r.join(";")).join("\r\n");
}

/** SQL uitvoeren in Trino, namens jezelf en met je eigen rechten (DF-ADR-024). */
export function Query() {
  const [sql, zetSql] = useState(() => {
    const uitLink = new URLSearchParams(location.search).get("sql");
    if (uitLink) return uitLink;
    try { return localStorage.getItem(SLEUTEL) ?? VOORBEELDEN[0][1]; } catch { return VOORBEELDEN[0][1]; }
  });
  const [tabellen, zetTabellen] = useState<MijnTabel[] | null>(null);
  const [tabelFout, zetTabelFout] = useState<string | null>(null);
  useEffect(() => { mijnData().then(zetTabellen, (e) => zetTabelFout(e instanceof ApiFout ? e.message : String(e))); }, []);
  const [bezig, zetBezig] = useState(false);
  const [u, zetU] = useState<Uitkomst | null>(null);
  const [fout, zetFout] = useState<string | null>(null);
  const [weergave, zetWeergave] = useState<"tabel" | "grafiek">("tabel");
  // Parameters (DF-ADR-026): :naam in de SQL wordt een veld; type, keuzes en uitleg uit dbt als die er zijn.
  const namen = useMemo(() => vindParameters(sql), [sql]);
  const uitDbt = useMemo(() => {
    const m = new Map<string, Parameter>();
    for (const x of tabellen ?? []) for (const p of x.parameters ?? []) if (!m.has(p.naam.toLowerCase())) m.set(p.naam.toLowerCase(), p);
    return m;
  }, [tabellen]);
  const [waarden, zetWaarden] = useState<Record<string, { type: ParamType; waarde: string }>>({});
  const waardeVan = (n: string) => waarden[n] ?? { type: (TYPES as readonly string[]).includes(uitDbt.get(n)?.type ?? "") ? uitDbt.get(n)!.type as ParamType : gokType(n), waarde: "" };
  const ontbreekt = namen.filter((n) => uitDbt.get(n)?.verplicht && !waardeVan(n).waarde.trim());

  const zet = (s: string) => { zetSql(s); try { localStorage.setItem(SLEUTEL, s); } catch { /* niet bewaren */ } };
  const voerUit = async () => {
    if (bezig || !sql.trim() || ontbreekt.length) return;
    zetBezig(true); zetFout(null); zetU(null);
    try {
      zetU(await api<Uitkomst>("POST", "/api/query", { sql, parameters: Object.fromEntries(namen.map((n) => [n, waardeVan(n)])) }));
    } catch (e) {
      zetFout(e instanceof ApiFout ? e.message : String(e));
    } finally {
      zetBezig(false);
    }
  };
  const download = () => {
    if (!u) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv(u)], { type: "text/csv;charset=utf-8" }));
    a.download = `query-${u.queryId ?? "uitkomst"}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <Heading1>{t("query")}</Heading1>
      <Paragraph className="ab-klein">{t("queryUitleg")}</Paragraph>
      <div className="ab-q-indeling">
      <aside className="ab-q-mijn">
        <strong>{t("mijnData")}</strong>
        {tabelFout && <div className="ab-klein">{tabelFout}</div>}
        {tabellen === null && !tabelFout && <div className="ab-klein">{t("laden")}</div>}
        {tabellen?.length === 0 && <div className="ab-klein">{t("mijnDataLeeg")}</div>}
        {perSchema(tabellen ?? []).map(([schema, lijst]) => (
          <details key={schema} open={(tabellen?.length ?? 0) <= 12}>
            <summary className="ab-mono">{schema}</summary>
            {lijst.map((x) => (
              <details key={x.volledig} className="ab-q-tabel">
                <summary>
                  <button type="button" className="ab-linkknop ab-mono" title={t("qTabelKiezen")} onClick={(e) => { e.preventDefault(); zet(eersteQuery(x, x.volledig)); }}>{x.tabel}</button>
                </summary>
                <ul className="ab-klein">
                  {x.kolommen.map((k) => <li key={k.naam}><span className="ab-mono">{k.naam}</span> <span className="ab-grijs">{k.type}</span>{k.gemaskeerd && <> · <strong>{t("gemaskeerd")}</strong></>}</li>)}
                </ul>
              </details>
            ))}
          </details>
        ))}
      </aside>
      <div className="ab-q-werk">
      <div className="ab-q-voorbeelden">
        <span className="ab-klein">{t("qVoorbeelden")}</span>
        {VOORBEELDEN.map(([k, s]) => <SecondaryActionButton key={k} onClick={() => zet(s)}>{t(k as Parameters<typeof t>[0])}</SecondaryActionButton>)}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void voerUit(); }}>
        <FormField label={<FormLabel htmlFor="q-sql">SQL</FormLabel>}>
          <Textarea id="q-sql" className="ab-mono ab-q-sql" rows={Math.min(20, Math.max(8, sql.split("\n").length + 1))} spellCheck={false} value={sql}
            onChange={(e) => zet(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void voerUit(); } }} />
        </FormField>
        {namen.length > 0 && (
          <fieldset className="ab-q-param">
            <legend>{t("qParameters")}</legend>
            {namen.map((n) => {
              const w = waardeVan(n), d = uitDbt.get(n);
              const zetW = (x: Partial<{ type: ParamType; waarde: string }>) => zetWaarden({ ...waarden, [n]: { ...w, ...x } });
              return (
                <div key={n} className="ab-q-veld">
                  <label htmlFor={`qp-${n}`} className="ab-mono">:{n}{d?.verplicht && " *"}</label>
                  {d?.keuzes?.length ? (
                    <Select id={`qp-${n}`} value={w.waarde} onChange={(e) => zetW({ waarde: e.target.value })}>
                      <SelectOption value="">{t("qAlle")}</SelectOption>
                      {d.keuzes.map((k) => <SelectOption key={k} value={k}>{k}</SelectOption>)}
                    </Select>
                  ) : (
                    <Textbox id={`qp-${n}`} value={w.waarde} maxLength={1000}
                      type={w.type === "datum" ? "date" : w.type === "tijdstip" ? "datetime-local" : "text"}
                      inputMode={w.type === "getal" ? "decimal" : undefined}
                      placeholder={d?.verplicht ? "" : t("qLeegIsAlles")}
                      onChange={(e) => zetW({ waarde: e.target.value })} />
                  )}
                  <Select aria-label={t("qType")} value={w.type} onChange={(e) => zetW({ type: e.target.value as ParamType, waarde: "" })}>
                    {TYPES.map((x) => <SelectOption key={x} value={x}>{t(`qt_${x}` as Parameters<typeof t>[0])}</SelectOption>)}
                  </Select>
                  {d?.omschrijving && <span className="ab-klein">{d.omschrijving}</span>}
                </div>
              );
            })}
          </fieldset>
        )}
        <div className="ab-q-knoppen">
          <PrimaryActionButton type="submit" disabled={bezig || ontbreekt.length > 0}>{bezig ? t("qBezig") : t("qUitvoeren")}</PrimaryActionButton>
          <span className="ab-klein">{ontbreekt.length ? `${t("qVulIn")}: ${ontbreekt.map((n) => `:${n}`).join(", ")}` : t("qSneltoets")}</span>
        </div>
      </form>
      {fout && <Alert type="error"><Paragraph>{fout}</Paragraph></Alert>}
      {u?.fout && <Alert type="error"><Paragraph className="ab-mono">{u.fout.melding}</Paragraph></Alert>}
      {u && !u.fout && (
        <>
          <Paragraph className="ab-klein">
            {u.rijen.length} {t("rijen")}{u.afgekapt ? ` — ${t("qAfgekapt")}` : ""} · {(u.duurMs / 1000).toFixed(1)} s
            {u.queryId && <> · <span className="ab-mono">{u.queryId}</span></>}
            {" "}{u.rijen.length > 0 && <SecondaryActionButton onClick={download}>{t("qCsv")}</SecondaryActionButton>}
          </Paragraph>
          {u.kolommen.length > 0 && u.rijen.length > 0 && (
            <div className="hk-tabs" role="tablist">
              {(["tabel", "grafiek"] as const).map((x) => (
                <button key={x} type="button" role="tab" aria-selected={weergave === x} className={`hk-tab${weergave === x ? " hk-tab-aan" : ""}`} onClick={() => zetWeergave(x)}>
                  {t(x === "tabel" ? "qTabel" : "qGrafiek")}
                </button>
              ))}
            </div>
          )}
          {weergave === "grafiek" && u.rijen.length > 0 && (
            <Suspense fallback={<Paragraph className="ab-klein">{t("laden")}</Paragraph>}>
              <Grafiek key={u.queryId ?? ""} kolommen={u.kolommen} rijen={u.rijen} naam={`query-${u.queryId ?? "uitkomst"}`} />
            </Suspense>
          )}
          {(weergave === "tabel" || !u.rijen.length) && u.kolommen.length > 0 && (
            <div className="ab-tabel ab-q-uitkomst">
              <Table>
                <TableHeader>
                  <TableRow>{u.kolommen.map((k, i) => <TableHeaderCell key={i}>{k.naam}<div className="ab-klein">{k.type}</div></TableHeaderCell>)}</TableRow>
                </TableHeader>
                <TableBody>
                  {u.rijen.map((r, i) => (
                    <TableRow key={i}>{r.map((v, j) => <TableCell key={j} className={v === null ? "ab-q-leeg" : undefined}>{waarde(v)}</TableCell>)}</TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}
      </div>
      </div>
    </>
  );
}
