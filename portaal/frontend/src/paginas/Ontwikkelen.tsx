import { useMemo, useState, type FormEvent } from "react";
import {
  Alert, Checkbox, FormField, FormLabel, Heading1, Heading2, Paragraph, PrimaryActionButton, SecondaryActionButton,
  Select, SelectOption, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Textarea, Textbox,
} from "@utrecht/component-library-react";
import { api } from "../api";
import { t } from "../i18n";
import { foutTekst, MeldingVak, relatief, useLaden, type Melding } from "./gedeeld";
import { ToestandLabel, useVerversen, type Toestand } from "./Werkplaatsen";
import { NaarHandleiding } from "./Handleiding";

interface PR { nummer: number; titel: string; door: string; url: string; concept: boolean; bijgewerkt: string; controle: "goed" | "fout" | "bezig" | null }
interface Stand { werkplaatsUrl: string | null; werkplek: { toestand: Toestand; activiteit: string | null } | null; inactiefNaMin?: number; repo: { soort: string; naam: string; url: string; tak: string } | null; kanVoorstellen: boolean; prs: PR[]; main: PR["controle"]; fout: string | null }
interface Model { naam: string; omschrijving: string; kolommen: { naam: string; privacy: string | null }[] }

function Controle({ c }: { c: PR["controle"] }) {
  if (!c) return <span className="ab-grijs">—</span>;
  return <span className={`bb-status ow-${c}`}>{t(`owControle_${c}` as Parameters<typeof t>[0])}</span>;
}

/** Ontwikkelen (DF-ADR-028): de Werkplaats, wat er openstaat, en een nieuw dataproduct voorstellen. */
export function Ontwikkelen() {
  const s = useLaden(() => api<Stand>("GET", "/api/ontwikkelen"));
  const [assistent, zetAssistent] = useState(false);
  useVerversen(s.herlaad);
  const [wm, zetWm] = useState<Melding>(null);
  const [wBezig, zetWBezig] = useState(false);
  const eigen = async (actie: "starten" | "stoppen") => {
    zetWBezig(true); zetWm(null);
    try { await api("POST", "/api/ontwikkelen/werkplek", { actie }); s.herlaad(); }
    catch (e) { zetWm({ soort: "fout", tekst: foutTekst(e) }); }
    finally { zetWBezig(false); }
  };
  return (
    <>
      <Heading1>{t("ontwikkelen")}</Heading1>
      <Paragraph className="ab-klein">{t("owUitleg")}</Paragraph>
      <div className="hd-knoppen"><NaarHandleiding naam="werkplaats" /></div>
      {s.fout && <Alert type="error"><Paragraph>{s.fout}</Paragraph></Alert>}
      {s.data && (
        <>
          <div className="ow-kaarten">
            <section className="ow-kaart">
              <Heading2>{t("owWerkplaats")}</Heading2>
              <Paragraph className="ab-klein">{t("owWerkplaatsUitleg")}</Paragraph>
              <MeldingVak m={wm} />
              {s.data.werkplek ? (
                <>
                  <Paragraph className="ab-klein">
                    {t("owJouwWerkplek")} <ToestandLabel toestand={s.data.werkplek.toestand} inactiefNaMin={s.data.inactiefNaMin ?? 20} />
                    {s.data.werkplek.activiteit && <> · {t("wpLaatsteActiviteit").toLowerCase()} {relatief(s.data.werkplek.activiteit)}</>}
                  </Paragraph>
                  <div className="wp-acties wp-links">
                    {s.data.werkplaatsUrl && ["actief", "inactief", "starten"].includes(s.data.werkplek.toestand) &&
                      <a className="utrecht-button utrecht-button--primary-action ow-knop" href={s.data.werkplaatsUrl} target="_blank" rel="noreferrer">{t("owOpenWerkplaats")}</a>}
                    {["gestopt"].includes(s.data.werkplek.toestand) && <PrimaryActionButton disabled={wBezig} onClick={() => eigen("starten")}>{t("wpStarten")}</PrimaryActionButton>}
                    {["actief", "inactief", "starten"].includes(s.data.werkplek.toestand) && <SecondaryActionButton disabled={wBezig} onClick={() => eigen("stoppen")}>{t("wpStoppen")}</SecondaryActionButton>}
                  </div>
                  {s.data.werkplek.toestand === "starten" && <Paragraph className="ab-klein">{t("owStartUitleg")}</Paragraph>}
                </>
              ) : <Paragraph className="ab-klein"><strong>{t("owNogGeenWerkplek")}</strong></Paragraph>}
              {s.data.repo
                ? <Paragraph className="ab-klein">{t("owRepo")} <a href={s.data.repo.url} target="_blank" rel="noreferrer">{s.data.repo.url.replace("https://", "")}</a> ({s.data.repo.naam}, {t("owTak")} {s.data.repo.tak})</Paragraph>
                : <Paragraph className="ab-klein">{t("owGeenRepo")}</Paragraph>}
            </section>
            <section className="ow-kaart">
              <Heading2>{t("owNieuwDataproduct")}</Heading2>
              <Paragraph className="ab-klein">{t("owNieuwUitleg")}</Paragraph>
              <SecondaryActionButton onClick={() => zetAssistent(true)}>{t("owBegin")}</SecondaryActionButton>
            </section>
          </div>
          {assistent && <Assistent kanVoorstellen={s.data.kanVoorstellen} klaar={() => s.herlaad()} sluit={() => zetAssistent(false)} />}
          <Heading2>{t("owOpenstaand")}</Heading2>
          <Paragraph className="ab-klein">{t("owOpenstaandUitleg")} {t("owMain")}: <Controle c={s.data.main} /></Paragraph>
          {s.data.fout && <Alert type="warning"><Paragraph>{s.data.fout}</Paragraph></Alert>}
          <div className="ab-tabel">
            <Table>
              <TableHeader><TableRow>
                <TableHeaderCell>{t("owWijziging")}</TableHeaderCell><TableHeaderCell>{t("owDoor")}</TableHeaderCell>
                <TableHeaderCell>{t("owBijgewerkt")}</TableHeaderCell><TableHeaderCell>{t("owControle")}</TableHeaderCell>
              </TableRow></TableHeader>
              <TableBody>
                {!s.data.prs.length && <TableRow><TableCell colSpan={4} className="ab-klein">{t("owGeenPrs")}</TableCell></TableRow>}
                {s.data.prs.map((p) => (
                  <TableRow key={p.nummer}>
                    <TableCell className="bb-naam"><a href={p.url} target="_blank" rel="noreferrer">#{p.nummer} {p.titel}</a>{p.concept && <span className="ab-klein ab-grijs"> · {t("owConcept")}</span>}</TableCell>
                    <TableCell className="ab-klein">{p.door}</TableCell>
                    <TableCell className="ab-klein">{relatief(p.bijgewerkt)}</TableCell>
                    <TableCell><Controle c={p.controle} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </>
  );
}

function Assistent({ kanVoorstellen, klaar, sluit }: { kanVoorstellen: boolean; klaar: () => void; sluit: () => void }) {
  const basis = useLaden(() => api<{ modellen: Model[] }>("GET", "/api/ontwikkelen/basis"));
  const [v, zetV] = useState({ naam: "", omschrijving: "", bron: "", filter: "" });
  const [gekozen, zetGekozen] = useState<Record<string, { aan: boolean; privacy: string; groep: boolean }>>({});
  const [m, zetM] = useState<Melding>(null);
  const [uitkomst, zetUitkomst] = useState<{ bestanden: Record<string, string>; pr?: { nummer: number; url: string } } | null>(null);
  const [bezig, zetBezig] = useState(false);
  const model = useMemo(() => basis.data?.modellen.find((x) => x.naam === v.bron) ?? null, [basis.data, v.bron]);
  const groeperen = Object.entries(gekozen).filter(([, x]) => x.aan && x.groep).map(([k]) => k);

  const stuur = async (indienen: boolean, e?: FormEvent) => {
    e?.preventDefault();
    zetBezig(true); zetM(null);
    try {
      const kolommen = Object.entries(gekozen).filter(([, x]) => x.aan).map(([naam, x]) => ({ naam, privacy: x.privacy }));
      const r = await api<{ bestanden: Record<string, string>; pr?: { nummer: number; url: string } }>("POST", "/api/ontwikkelen/dataproduct",
        { ...v, kolommen, groeperen, indienen });
      zetUitkomst(r);
      if (r.pr) { zetM({ soort: "ok", tekst: `${t("owPrGemaakt")} #${r.pr.nummer}` }); klaar(); }
    } catch (er) {
      zetM({ soort: "fout", tekst: foutTekst(er) });
    } finally {
      zetBezig(false);
    }
  };

  return (
    <form className="bb-formulier ow-assistent" onSubmit={(e) => stuur(kanVoorstellen, e)}>
      <div className="bb-kop"><Heading2>{t("owNieuwDataproduct")}</Heading2><SecondaryActionButton type="button" onClick={sluit}>{t("annuleren")}</SecondaryActionButton></div>
      <Paragraph className="ab-klein">{t("owAssistentUitleg")}</Paragraph>
      <MeldingVak m={m} />
      {basis.fout && <Alert type="error"><Paragraph>{basis.fout}</Paragraph></Alert>}
      <div className="bb-twee">
        <FormField label={<FormLabel htmlFor="ow-naam">{t("bbNaam")}</FormLabel>} description={t("owNaamUitleg")}>
          <Textbox id="ow-naam" required pattern="[a-z][a-z0-9_]{2,40}" value={v.naam} onChange={(e) => zetV({ ...v, naam: e.target.value })} />
        </FormField>
        <FormField label={<FormLabel htmlFor="ow-bron">{t("owBasis")}</FormLabel>} description={model?.omschrijving}>
          <Select id="ow-bron" required value={v.bron} onChange={(e) => { zetV({ ...v, bron: e.target.value }); zetGekozen({}); }}>
            <SelectOption value="">{t("owKiesBasis")}</SelectOption>
            {(basis.data?.modellen ?? []).map((x) => <SelectOption key={x.naam} value={x.naam}>{x.naam}</SelectOption>)}
          </Select>
        </FormField>
      </div>
      <FormField label={<FormLabel htmlFor="ow-omschrijving">{t("omschrijving")}</FormLabel>} description={t("owOmschrijvingUitleg")}>
        <Textarea id="ow-omschrijving" required rows={2} value={v.omschrijving} onChange={(e) => zetV({ ...v, omschrijving: e.target.value })} />
      </FormField>
      {model && (
        <>
          <Paragraph className="ab-klein"><strong>{t("owKolommen")}</strong> {t("owKolommenUitleg")}</Paragraph>
          <div className="ab-tabel">
            <Table>
              <TableHeader><TableRow>
                <TableHeaderCell>{t("kolom")}</TableHeaderCell><TableHeaderCell>{t("owLabel")}</TableHeaderCell><TableHeaderCell>{t("owTellenPer")}</TableHeaderCell>
              </TableRow></TableHeader>
              <TableBody>
                {model.kolommen.map((k) => {
                  const g = gekozen[k.naam] ?? { aan: false, privacy: "", groep: false };
                  const zet = (x: Partial<typeof g>) => zetGekozen({ ...gekozen, [k.naam]: { ...g, ...x } });
                  return (
                    <TableRow key={k.naam}>
                      <TableCell><label className="ow-kolom"><Checkbox checked={g.aan} onChange={(e) => zet({ aan: e.target.checked })} /> <span className="ab-mono">{k.naam}</span></label></TableCell>
                      <TableCell className="ab-klein">
                        {k.privacy ? <span className="hk-privacy">{k.privacy} ({t("owVast")})</span> : (
                          <Select aria-label={t("owLabel")} value={g.privacy} disabled={!g.aan} onChange={(e) => zet({ privacy: e.target.value })}>
                            <SelectOption value="">{t("owGeenLabel")}</SelectOption>
                            <SelectOption value="persoonsgegeven">persoonsgegeven</SelectOption>
                            <SelectOption value="bijzonder">bijzonder</SelectOption>
                          </Select>
                        )}
                      </TableCell>
                      <TableCell><Checkbox aria-label={t("owTellenPer")} checked={g.groep} disabled={!g.aan} onChange={(e) => zet({ groep: e.target.checked })} /></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <FormField label={<FormLabel htmlFor="ow-filter">{t("owFilter")}</FormLabel>} description={t("owFilterUitleg")}>
            <Textbox id="ow-filter" className="ab-mono" value={v.filter} placeholder="leeftijd_ongeveer >= 18" onChange={(e) => zetV({ ...v, filter: e.target.value })} />
          </FormField>
          {groeperen.length > 0 && <Paragraph className="ab-klein">{t("owGroeperenUitleg")} <span className="ab-mono">{groeperen.join(", ")}</span></Paragraph>}
        </>
      )}
      <div className="ab-q-knoppen">
        {kanVoorstellen && <PrimaryActionButton type="submit" disabled={bezig}>{t("owIndienen")}</PrimaryActionButton>}
        <SecondaryActionButton type="button" disabled={bezig} onClick={() => stuur(false)}>{t("owVoorbeeld")}</SecondaryActionButton>
      </div>
      {!kanVoorstellen && <Paragraph className="ab-klein">{t("owGeenToken")}</Paragraph>}
      {uitkomst && (
        <div className="ow-bestanden">
          {uitkomst.pr && <Paragraph><a href={uitkomst.pr.url} target="_blank" rel="noreferrer">{t("owBekijkPr")} #{uitkomst.pr.nummer}</a></Paragraph>}
          {Object.entries(uitkomst.bestanden).map(([pad, inhoud]) => (
            <div key={pad}>
              <Paragraph className="ab-klein ab-mono">{pad}</Paragraph>
              <pre className="ab-mono hk-code">{inhoud}</pre>
            </div>
          ))}
        </div>
      )}
    </form>
  );
}
