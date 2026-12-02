import { useRef, useState, type DragEvent, type FormEvent } from "react";
import {
  Alert, FormField, FormLabel, Heading1, Heading2, Paragraph, PrimaryActionButton, SecondaryActionButton,
  Select, SelectOption, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Textarea, Textbox,
} from "@utrecht/component-library-react";
import { api, ApiFout } from "../api";
import { t, tijd } from "../i18n";
import { foutTekst, MeldingVak, relatief, useLaden, type Melding } from "./gedeeld";
import { L } from "../App";

interface Bron {
  naam: string; titel: string; omschrijving: string; formaat: "csv" | "xlsx"; schrijfwijze: "vervangen" | "aanvullen";
  sleutel: string[]; bsn: string[]; weg: string[]; eigenaar?: string | null; eigenaar_email?: string | null;
  bestanden?: number; laatste_upload?: string | null; laatste_status?: string | null;
}
interface VasteBron {
  naam: string; omschrijving: string; soort: "database" | "api" | "bestand"; tabellen: string[]; vervangen: string[];
  lagen: Record<string, string>; cdc: boolean; landing: string | null;
  privacy: Record<string, { pseudoniem_voor: Record<string, string>; genest: string[] | null; weg: string[]; persoonsgebonden: boolean }>;
}
interface Lijst { bronnen: Bron[]; vasteBronnen?: VasteBron[]; kanBeheren: boolean; kanUploaden: boolean; landing: boolean }
interface MapInhoud {
  map: string; meer: boolean;
  mappen: { pad: string; naam: string }[];
  bestanden: { pad: string; naam: string; grootte: number; gewijzigd: string; oorspronkelijk?: string; door?: string; status?: Bestand["status"] }[];
}
type Keuze = { soort: "upload"; naam: string } | { soort: "vast"; naam: string } | { soort: "landing"; map: string } | null;
interface Bestand {
  id: string; naam: string; formaat: string; grootte: number; sha256: string; kolommen: string[]; op: string;
  status: "wacht" | "ingelezen" | "fout" | "weg"; rijen: number | null; fout: string | null; verwerkt_op: string | null; door: string; eigen: boolean;
}
interface Details { bron: Bron; bestanden: Bestand[]; maxGrootte: number }

const mb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} kB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Bronbestanden: bronnen beschrijven, bestanden aanleveren, zien wat ermee gebeurde (DF-ADR-027). */
export function Bronbestanden() {
  const lijst = useLaden(() => api<Lijst>("GET", "/api/bronbestanden"));
  const [keuze, zetKeuze] = useState<Keuze>(() => {
    const q = new URLSearchParams(location.search);
    return q.get("bron") ? { soort: "upload", naam: q.get("bron")! } : q.get("vast") ? { soort: "vast", naam: q.get("vast")! }
      : q.has("map") ? { soort: "landing", map: q.get("map") ?? "" } : null;
  });
  const [bewerk, zetBewerk] = useState<Bron | "nieuw" | null>(null);
  const [m, zetM] = useState<Melding>(null);
  const kiesK = (k: Keuze) => {
    zetKeuze(k); zetBewerk(null);
    const q = !k ? "" : k.soort === "upload" ? `?bron=${k.naam}` : k.soort === "vast" ? `?vast=${k.naam}` : `?map=${encodeURIComponent(k.map)}`;
    history.replaceState(null, "", q || location.pathname);
  };
  const kies = (n: string | null) => kiesK(n ? { soort: "upload", naam: n } : null);
  const gekozen = keuze?.soort === "upload" ? keuze.naam : null;
  const data = lijst.data;
  const huidig = data?.bronnen.find((b) => b.naam === gekozen) ?? null;
  const vast = keuze?.soort === "vast" ? data?.vasteBronnen?.find((b) => b.naam === keuze.naam) ?? null : null;

  return (
    <>
      <Heading1>{t("bronbestanden")}</Heading1>
      <Paragraph className="ab-klein">{t("bbUitleg")}</Paragraph>
      <MeldingVak m={m} />
      {lijst.fout && <Alert type="error"><Paragraph>{lijst.fout}</Paragraph></Alert>}
      {data && !data.landing && <Alert type="warning"><Paragraph>{t("bbGeenLanding")}</Paragraph></Alert>}
      {data && (
        <div className="bb-indeling">
          <aside className="bb-bronnen" aria-label={t("bbBronnen")}>
            <div className="bb-bronnen-kop">
              <strong>{t("bbBronnen")}</strong>
              {data.kanBeheren && <SecondaryActionButton onClick={() => { zetBewerk("nieuw"); zetKeuze(null); }}>{t("bbNieuw")}</SecondaryActionButton>}
            </div>
            <div className="bb-groepkop">{t("bbUploadbronnen")}</div>
            {!data.bronnen.length && <Paragraph className="ab-klein">{data.kanBeheren ? t("bbNogGeenBeheer") : t("bbNogGeen")}</Paragraph>}
            <ul>
              {data.bronnen.map((b) => (
                <li key={b.naam}>
                  <button type="button" className={`bb-bron${b.naam === gekozen ? " bb-aan" : ""}`} aria-current={b.naam === gekozen} onClick={() => kies(b.naam)}>
                    <span className="bb-bron-titel">{b.titel}</span>
                    <span className="ab-klein ab-grijs">
                      <span className="ab-mono">ruw_{b.naam}</span> · {b.formaat.toUpperCase()}
                      {b.laatste_upload && <> · {relatief(b.laatste_upload)}</>}
                    </span>
                    {b.laatste_status && <StatusLabel s={b.laatste_status as Bestand["status"]} />}
                  </button>
                </li>
              ))}
            </ul>
            {(data.vasteBronnen?.length ?? 0) > 0 && <div className="bb-groepkop">{t("bbVasteBronnen")}</div>}
            <ul>
              {(data.vasteBronnen ?? []).map((b) => (
                <li key={b.naam}>
                  <button type="button" className={`bb-bron${vast?.naam === b.naam ? " bb-aan" : ""}`} aria-current={vast?.naam === b.naam} onClick={() => kiesK({ soort: "vast", naam: b.naam })}>
                    <span className="bb-bron-titel">{b.naam === "pdok" ? "PDOK / CBS" : b.naam.toUpperCase()}</span>
                    <span className="ab-klein ab-grijs">{t(`bbSoort_${b.soort}` as Parameters<typeof t>[0])} · {b.tabellen.length + b.vervangen.length} {b.tabellen.length + b.vervangen.length === 1 ? t("hkTabel") : t("tabellen").toLowerCase()}</span>
                  </button>
                </li>
              ))}
            </ul>
            {data.landing && (
              <>
                <div className="bb-groepkop">{t("bbOpslag")}</div>
                <ul>
                  <li>
                    <button type="button" className={`bb-bron${keuze?.soort === "landing" ? " bb-aan" : ""}`} onClick={() => kiesK({ soort: "landing", map: "" })}>
                      <span className="bb-bron-titel">{t("bbLanding")}</span>
                      <span className="ab-klein ab-grijs">{t("bbLandingUitleg")}</span>
                    </button>
                  </li>
                </ul>
              </>
            )}
          </aside>
          <section className="bb-werk">
            {bewerk && (
              <BronFormulier bron={bewerk === "nieuw" ? null : bewerk}
                klaar={(naam, tekst) => { zetM({ soort: "ok", tekst }); lijst.herlaad(); kies(naam); }}
                annuleer={() => zetBewerk(null)} />
            )}
            {!bewerk && huidig && (
              <BronDetails naam={huidig.naam} kanBeheren={data.kanBeheren} kanUploaden={data.kanUploaden && data.landing}
                bewerk={(b) => zetBewerk(b)} gewijzigd={() => lijst.herlaad()} />
            )}
            {!bewerk && vast && <VasteBronDetails b={vast} landing={data.landing} />}
            {!bewerk && keuze?.soort === "landing" && <Verkenner map={keuze.map} wissel={(map) => kiesK({ soort: "landing", map })} />}
            {!bewerk && !keuze && <Paragraph className="ab-klein">{t("bbKies")}</Paragraph>}
          </section>
        </div>
      )}
    </>
  );
}

function StatusLabel({ s }: { s: Bestand["status"] }) {
  return <span className={`bb-status bb-status-${s}`}>{t(`bbStatus_${s}` as Parameters<typeof t>[0])}</span>;
}

function BronDetails({ naam, kanBeheren, kanUploaden, bewerk, gewijzigd }: {
  naam: string; kanBeheren: boolean; kanUploaden: boolean; bewerk: (b: Bron) => void; gewijzigd: () => void;
}) {
  const d = useLaden(() => api<Details>("GET", `/api/bronbestanden/${naam}`), [naam]);
  const [m, zetM] = useState<Melding>(null);
  const [bezig, zetBezig] = useState<string | null>(null);
  const [over, zetOver] = useState(false);
  const kiezer = useRef<HTMLInputElement>(null);
  if (d.fout) return <Alert type="error"><Paragraph>{d.fout}</Paragraph></Alert>;
  if (!d.data) return <Paragraph>{t("laden")}</Paragraph>;
  const { bron, bestanden, maxGrootte } = d.data;

  const upload = async (lijst: FileList | File[]) => {
    for (const f of Array.from(lijst)) {
      if (f.size > maxGrootte) { zetM({ soort: "fout", tekst: `${f.name}: ${t("bbTeGroot")} (${mb(maxGrootte)})` }); continue; }
      zetBezig(f.name); zetM(null);
      try {
        const r = await fetch(`/api/bronbestanden/${naam}/bestanden?bestandsnaam=${encodeURIComponent(f.name)}`, {
          method: "PUT", body: f, credentials: "same-origin", headers: { "content-type": "application/octet-stream", accept: "application/json" },
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new ApiFout(r.status, j.fout ?? "fout", j.melding ?? t("geweigerd"));
        zetM({ soort: "ok", tekst: `${f.name}: ${t("bbGeupload")}` });
      } catch (e) {
        zetM({ soort: "fout", tekst: `${f.name}: ${foutTekst(e)}` });
      } finally {
        zetBezig(null);
      }
    }
    d.herlaad(); gewijzigd();
  };
  const actie = async (methode: "POST" | "DELETE", pad: string, tekst: string) => {
    try { await api(methode, pad); zetM({ soort: "ok", tekst }); d.herlaad(); gewijzigd(); }
    catch (e) { zetM({ soort: "fout", tekst: foutTekst(e) }); }
  };
  const neerzetten = (e: DragEvent) => { e.preventDefault(); zetOver(false); if (kanUploaden && e.dataTransfer.files.length) void upload(e.dataTransfer.files); };

  return (
    <>
      <div className="bb-kop">
        <Heading2>{bron.titel}</Heading2>
        {kanBeheren && <SecondaryActionButton onClick={() => bewerk(bron)}>{t("bbBewerken")}</SecondaryActionButton>}
      </div>
      {bron.omschrijving && <Paragraph>{bron.omschrijving}</Paragraph>}
      <dl className="bb-eigenschappen ab-klein">
        <dt>{t("bbLagen")}</dt><dd><span className="ab-mono">ruw_{bron.naam}</span>, <span className="ab-mono">ruw_{bron.naam}_stand</span> · <L naar="/datamodel?tab=herkomst">{t("dmTabHerkomst")}</L></dd>
        <dt>{t("bbFormaat")}</dt><dd>{bron.formaat === "csv" ? "CSV" : "Excel (.xlsx)"}</dd>
        <dt>{t("bbSchrijfwijze")}</dt><dd>{t(bron.schrijfwijze === "vervangen" ? "bbVervangenUitleg" : "bbAanvullenUitleg")}</dd>
        {bron.sleutel.length > 0 && <><dt>{t("bbSleutel")}</dt><dd className="ab-mono">{bron.sleutel.join(", ")}</dd></>}
        <dt>{t("bbBsn")}</dt><dd>{bron.bsn.length ? <span className="ab-mono">{bron.bsn.join(", ")}</span> : t("bbGeen")}</dd>
        <dt>{t("bbWeg")}</dt><dd>{bron.weg.length ? <span className="ab-mono">{bron.weg.join(", ")}</span> : t("bbGeen")}</dd>
        {bron.eigenaar_email && <><dt>{t("eigenaar")}</dt><dd>{bron.eigenaar_email}</dd></>}
      </dl>
      <MeldingVak m={m} />
      {kanUploaden && (
        <div className={`bb-zone${over ? " bb-zone-over" : ""}`} onDragOver={(e) => { e.preventDefault(); zetOver(true); }} onDragLeave={() => zetOver(false)} onDrop={neerzetten}>
          <Paragraph><strong>{bezig ? `${t("bbBezig")} ${bezig}…` : t("bbSleep")}</strong></Paragraph>
          <Paragraph className="ab-klein">{t("bbSleepUitleg")} {bron.formaat === "csv" ? "CSV (UTF-8, ; of ,)" : "Excel (.xlsx, eerste blad)"} · max. {mb(maxGrootte)}</Paragraph>
          <input ref={kiezer} type="file" hidden multiple accept={bron.formaat === "csv" ? ".csv,text/csv" : ".xlsx"} onChange={(e) => { if (e.target.files) void upload(e.target.files); e.target.value = ""; }} />
          <SecondaryActionButton disabled={!!bezig} onClick={() => kiezer.current?.click()}>{t("bbKiesBestand")}</SecondaryActionButton>
        </div>
      )}
      <Paragraph className="ab-klein">{t("bbWatGebeurt")}</Paragraph>
      <div className="ab-tabel">
        <Table>
          <TableHeader><TableRow>
            <TableHeaderCell>{t("bbBestand")}</TableHeaderCell><TableHeaderCell>{t("bbAangeleverd")}</TableHeaderCell>
            <TableHeaderCell>{t("status")}</TableHeaderCell><TableHeaderCell><span className="ab-klein">{t("acties")}</span></TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>
            {!bestanden.length && <TableRow><TableCell colSpan={4} className="ab-klein">{t("bbNogNiets")}</TableCell></TableRow>}
            {bestanden.map((f) => (
              <TableRow key={f.id}>
                <TableCell className="bb-naam">
                  {f.naam}
                  <div className="ab-klein ab-grijs">{mb(f.grootte)} · <span className="ab-mono" title={f.sha256}>sha256 {f.sha256.slice(0, 12)}…</span></div>
                </TableCell>
                <TableCell className="ab-klein">{f.door}<div className="ab-grijs" title={tijd(f.op)}>{relatief(f.op)}</div></TableCell>
                <TableCell className="ab-klein">
                  <StatusLabel s={f.status} />
                  {f.status === "ingelezen" && f.rijen !== null && <div>{f.rijen} {t("rijen")}{f.verwerkt_op ? ` · ${relatief(f.verwerkt_op)}` : ""}</div>}
                  {f.status === "fout" && f.fout && <div className="bb-fout">{f.fout}</div>}
                  {f.status === "wacht" && <div className="ab-grijs">{t("bbWachtUitleg")}</div>}
                </TableCell>
                <TableCell className="ab-klein">
                  {f.status === "fout" && kanBeheren && <button type="button" className="ab-linkknop" onClick={() => actie("POST", `/api/bronbestanden/${naam}/bestanden/${f.id}/opnieuw`, t("bbOpnieuwGedaan"))}>{t("bbOpnieuw")}</button>}{" "}
                  {(f.status === "wacht" || f.status === "fout") && (f.eigen || kanBeheren) && (
                    <button type="button" className="ab-linkknop" onClick={() => actie("DELETE", `/api/bronbestanden/${naam}/bestanden/${f.id}`, t("bbTeruggetrokken"))}>{t("bbTerugtrekken")}</button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

function BronFormulier({ bron, klaar, annuleer }: { bron: Bron | null; klaar: (naam: string, tekst: string) => void; annuleer: () => void }) {
  const [v, zetV] = useState({
    naam: bron?.naam ?? "", titel: bron?.titel ?? "", omschrijving: bron?.omschrijving ?? "",
    formaat: bron?.formaat ?? "csv", schrijfwijze: bron?.schrijfwijze ?? "vervangen",
    sleutel: (bron?.sleutel ?? []).join(", "), bsn: (bron?.bsn ?? []).join(", "), weg: (bron?.weg ?? []).join(", "),
  });
  const [m, zetM] = useState<Melding>(null);
  const [bezig, zetBezig] = useState(false);
  const opslaan = async (e: FormEvent) => {
    e.preventDefault();
    zetBezig(true); zetM(null);
    try {
      const r = bron ? await api<{ naam: string }>("PUT", `/api/bronbestanden/${bron.naam}`, v) : await api<{ naam: string }>("POST", "/api/bronbestanden", v);
      klaar(r.naam, bron ? t("bbBijgewerkt") : t("bbGemaakt"));
    } catch (er) {
      zetM({ soort: "fout", tekst: foutTekst(er) });
    } finally {
      zetBezig(false);
    }
  };
  const veld = (k: keyof typeof v, label: string, uitleg?: string, extra: Record<string, unknown> = {}) => (
    <FormField label={<FormLabel htmlFor={`bb-${k}`}>{label}</FormLabel>} description={uitleg}>
      <Textbox id={`bb-${k}`} value={v[k]} onChange={(e) => zetV({ ...v, [k]: e.target.value })} {...extra} />
    </FormField>
  );
  return (
    <form className="bb-formulier" onSubmit={opslaan}>
      <Heading2>{bron ? `${t("bbBewerken")}: ${bron.titel}` : t("bbNieuwTitel")}</Heading2>
      <Paragraph className="ab-klein">{t("bbFormUitleg")}</Paragraph>
      <MeldingVak m={m} />
      {!bron && veld("naam", t("bbNaam"), t("bbNaamUitleg"), { required: true, pattern: "[a-z][a-z0-9_]{1,29}", maxLength: 30 })}
      {veld("titel", t("bbTitel"), undefined, { required: true, maxLength: 120 })}
      <FormField label={<FormLabel htmlFor="bb-omschrijving">{t("omschrijving")}</FormLabel>}>
        <Textarea id="bb-omschrijving" rows={3} maxLength={2000} value={v.omschrijving} onChange={(e) => zetV({ ...v, omschrijving: e.target.value })} />
      </FormField>
      <div className="bb-twee">
        <FormField label={<FormLabel htmlFor="bb-formaat">{t("bbFormaat")}</FormLabel>}>
          <Select id="bb-formaat" value={v.formaat} onChange={(e) => zetV({ ...v, formaat: e.target.value as "csv" | "xlsx" })}>
            <SelectOption value="csv">CSV</SelectOption><SelectOption value="xlsx">Excel (.xlsx)</SelectOption>
          </Select>
        </FormField>
        <FormField label={<FormLabel htmlFor="bb-schrijfwijze">{t("bbSchrijfwijze")}</FormLabel>}
          description={t(v.schrijfwijze === "vervangen" ? "bbVervangenUitleg" : "bbAanvullenUitleg")}>
          <Select id="bb-schrijfwijze" value={v.schrijfwijze} onChange={(e) => zetV({ ...v, schrijfwijze: e.target.value as "vervangen" | "aanvullen" })}>
            <SelectOption value="vervangen">{t("bbVervangen")}</SelectOption><SelectOption value="aanvullen">{t("bbAanvullen")}</SelectOption>
          </Select>
        </FormField>
      </div>
      {veld("sleutel", t("bbSleutel"), t("bbSleutelUitleg"), { required: v.schrijfwijze === "aanvullen" })}
      {veld("bsn", t("bbBsn"), t("bbBsnUitleg"))}
      {veld("weg", t("bbWeg"), t("bbWegUitleg"))}
      <div className="ab-q-knoppen">
        <PrimaryActionButton type="submit" disabled={bezig}>{bron ? t("opslaan") : t("bbMaak")}</PrimaryActionButton>
        <SecondaryActionButton type="button" onClick={annuleer}>{t("annuleren")}</SecondaryActionButton>
      </div>
    </form>
  );
}

/** Een vaste bron: alleen te bekijken. Bij een bestandsbron (belastingen) ook de bestanden in de landing. */
function VasteBronDetails({ b, landing }: { b: VasteBron; landing: boolean }) {
  const [map, zetMap] = useState<string | null>(b.landing);
  return (
    <>
      <div className="bb-kop"><Heading2>{b.naam === "pdok" ? "PDOK / CBS" : b.naam.toUpperCase()}</Heading2></div>
      <Paragraph>{b.omschrijving}</Paragraph>
      <dl className="bb-eigenschappen ab-klein">
        <dt>{t("bbHoe")}</dt><dd>{t(`hkBronSoort_${b.soort}` as Parameters<typeof t>[0])}{b.cdc ? ` ${t("hkCdc")}` : ""}</dd>
        <dt>{t("bbLagen")}</dt><dd>{Object.keys(b.lagen).map((l, i) => <span key={l}>{i > 0 && ", "}<span className="ab-mono">{l}</span></span>)} · <L naar="/datamodel?tab=herkomst">{t("dmTabHerkomst")}</L></dd>
        <dt>{t("tabellen")}</dt><dd className="ab-mono">{[...b.tabellen, ...b.vervangen].join(", ")}</dd>
        <dt>{t("bbBsn")}</dt>
        <dd>{Object.keys(b.privacy).length === 0 ? t("bbGeen") : Object.entries(b.privacy).map(([tabel, p]) => (
          <div key={tabel}><span className="ab-mono">{tabel === "*" ? t("hkAlleTabellen") : tabel}</span>: {Object.entries(p.pseudoniem_voor).map(([v, n]) => `${v} → ${n}`).join(", ") || (p.genest ? `${p.genest.join(".")} → pseudoniem` : "—")}
            {p.weg.length > 0 && <> · {t("bbWeg").toLowerCase()}: <span className="ab-mono">{p.weg.join(", ")}</span></>}</div>
        ))}</dd>
      </dl>
      <Paragraph className="ab-klein">{t("bbVastUitleg")}</Paragraph>
      {b.landing && landing && map !== null && (
        <>
          <Heading2>{t("bbBestandenInLanding")}</Heading2>
          <Verkenner map={map} wissel={zetMap} wortel={b.landing} />
        </>
      )}
    </>
  );
}

/** De verkenner over de landingsbucket: mappen en bestanden, zoals in de verkenner van Digitaal Gemeengoed. */
function Verkenner({ map, wissel, wortel = "" }: { map: string; wissel: (map: string) => void; wortel?: string }) {
  const d = useLaden(() => api<MapInhoud>("GET", `/api/landing?map=${encodeURIComponent(map)}`), [map]);
  const delen = map.slice(wortel.length).split("/").filter(Boolean);
  return (
    <div className="bb-verkenner">
      <nav className="bb-kruimels ab-klein" aria-label={t("bbPad")}>
        <button type="button" className="ab-linkknop" onClick={() => wissel(wortel)}>{wortel ? wortel.replace(/\/$/, "") : "landing"}</button>
        {delen.map((x, i) => (
          <span key={i}> / <button type="button" className="ab-linkknop" onClick={() => wissel(wortel + delen.slice(0, i + 1).join("/") + "/")}>{x}</button></span>
        ))}
      </nav>
      {d.fout && <Alert type="error"><Paragraph>{d.fout}</Paragraph></Alert>}
      {!d.data && !d.fout && <Paragraph className="ab-klein">{t("laden")}</Paragraph>}
      {d.data && (
        <div className="ab-tabel">
          <Table>
            <TableHeader><TableRow>
              <TableHeaderCell>{t("naam")}</TableHeaderCell><TableHeaderCell>{t("bbGrootte")}</TableHeaderCell>
              <TableHeaderCell>{t("bbGewijzigd")}</TableHeaderCell><TableHeaderCell>{t("bbRegister")}</TableHeaderCell>
            </TableRow></TableHeader>
            <TableBody>
              {map !== wortel && (
                <TableRow><TableCell colSpan={4}>
                  <button type="button" className="ab-linkknop bb-map" onClick={() => wissel(map.replace(/[^/]+\/$/, ""))}>{t("bbOmhoog")}</button>
                </TableCell></TableRow>
              )}
              {d.data.mappen.map((x) => (
                <TableRow key={x.pad}><TableCell colSpan={4}>
                  <button type="button" className="ab-linkknop bb-map" onClick={() => wissel(x.pad)}><span className="bb-icoon bb-icoon-map" aria-hidden="true" />{x.naam}</button>
                </TableCell></TableRow>
              ))}
              {d.data.bestanden.map((x) => (
                <TableRow key={x.pad}>
                  <TableCell className="bb-naam"><span className="bb-icoon bb-icoon-bestand" aria-hidden="true" />{x.oorspronkelijk ?? x.naam}
                    {x.oorspronkelijk && <div className="ab-klein ab-grijs ab-mono">{x.naam}</div>}</TableCell>
                  <TableCell className="ab-klein">{mb(x.grootte)}</TableCell>
                  <TableCell className="ab-klein" title={x.gewijzigd}>{x.gewijzigd ? relatief(x.gewijzigd) : "—"}</TableCell>
                  <TableCell className="ab-klein">{x.door ? <>{x.door} {x.status && <StatusLabel s={x.status} />}</> : "—"}</TableCell>
                </TableRow>
              ))}
              {!d.data.mappen.length && !d.data.bestanden.length && <TableRow><TableCell colSpan={4} className="ab-klein">{t("bbLeeg")}</TableCell></TableRow>}
            </TableBody>
          </Table>
          {d.data.meer && <Paragraph className="ab-klein">{t("bbMeer")}</Paragraph>}
        </div>
      )}
      <Paragraph className="ab-klein">{t("bbVerkennerUitleg")}</Paragraph>
    </div>
  );
}
