import { useState, type FormEvent } from "react";
import {
  Alert, FormField, FormLabel, Heading2, Paragraph, PrimaryActionButton, SecondaryActionButton, SubtleButton, Select, SelectOption, Textbox,
} from "@utrecht/component-library-react";
import { api } from "../api";
import { t } from "../i18n";
import { foutTekst, MeldingVak, relatief, useLaden, type Melding } from "./gedeeld";

interface Stand {
  instelling: { soort: string; naam: string; url: string; tak: string; heeftToken: boolean; standaard: boolean } | null;
  forgejo: string | null;
  stand: { status: string; melding: string; commit: string; onderwerp: string; bijgewerkt: string } | null;
  kanInstellen: boolean; kanBijwerken: boolean;
}

/** De repository met de eigen inhoud van de gemeente (DF-ADR-032): instellen en bijwerken. */
export function RepoBeheer() {
  const s = useLaden(() => api<Stand>("GET", "/api/codebron"));
  const [bewerk, zetBewerk] = useState<{ soort: string; url: string; tak: string; token: string; reden: string } | null>(null);
  const [m, zetM] = useState<Melding>(null);
  const [bezig, zetBezig] = useState(false);
  const doe = async (f: () => Promise<string | void>) => {
    zetBezig(true); zetM(null);
    try { const tekst = await f(); if (tekst) zetM({ soort: "ok", tekst }); s.herlaad(); }
    catch (e) { zetM({ soort: "fout", tekst: foutTekst(e) }); }
    finally { zetBezig(false); }
  };
  const opslaan = (e: FormEvent) => {
    e.preventDefault();
    if (!bewerk) return;
    void doe(async () => {
      await api("PUT", "/api/codebron", { soort: bewerk.soort, url: bewerk.url, tak: bewerk.tak, reden: bewerk.reden, ...(bewerk.token ? { token: bewerk.token } : {}) });
      zetBewerk(null);
      return t("rbOpgeslagen");
    });
  };
  const d = s.data;
  const i = d?.instelling;
  return (
    <section className="ow-kaart rb-kaart">
      <Heading2>{t("rbTitel")}</Heading2>
      <Paragraph className="ab-klein">{t("rbUitleg")}</Paragraph>
      {s.fout && <Alert type="error"><Paragraph>{s.fout}</Paragraph></Alert>}
      <MeldingVak m={m} />
      {d && !bewerk && (
        <>
          {i ? (
            <dl className="bb-eigenschappen">
              <dt>{t("rbSoort")}</dt><dd>{i.naam}{i.standaard && <span className="ab-klein"> ({t("rbStandaard")})</span>}</dd>
              <dt>{t("rbAdres")}</dt><dd><a href={i.url} target="_blank" rel="noreferrer">{i.url.replace("https://", "")}</a></dd>
              <dt>{t("rbTak")}</dt><dd className="ab-mono">{i.tak}</dd>
              <dt>{t("rbToken")}</dt><dd>{i.heeftToken ? t("rbHeeftToken") : t("rbGeenToken")}</dd>
              <dt>{t("rbOpPlatform")}</dt>
              <dd>{d.stand
                ? <><span className={`bb-status ${d.stand.status === "ok" ? "ow-goed" : d.stand.status === "fout" ? "ow-fout" : "wp-bezig"}`}>{t(`rbS_${d.stand.status}` as never)}</span>{" "}
                    <span className="ab-klein">{d.stand.commit && <span className="ab-mono">{d.stand.commit}</span>} {d.stand.onderwerp} · {relatief(d.stand.bijgewerkt)}</span>
                    {d.stand.status === "fout" && <><br /><span className="ab-klein">{d.stand.melding}</span></>}</>
                : <span className="ab-klein">{t("rbNogNiets")}</span>}</dd>
            </dl>
          ) : <Paragraph className="ab-klein">{t("owGeenRepo")}</Paragraph>}
          <div className="wp-acties wp-links">
            {d.kanBijwerken && i && <PrimaryActionButton disabled={bezig} onClick={() => doe(async () => { await api("POST", "/api/codebron/bijwerken"); return t("rbBijwerkenGevraagd"); })}>{t("rbBijwerken")}</PrimaryActionButton>}
            {d.kanInstellen && <SecondaryActionButton disabled={bezig} onClick={() => zetBewerk({ soort: i?.soort ?? "forgejo", url: i?.url ?? d.forgejo ?? "", tak: i?.tak ?? "main", token: "", reden: "" })}>{t("bewerken")}</SecondaryActionButton>}
            {d.kanInstellen && i && <SubtleButton disabled={bezig} onClick={() => doe(async () => { const r = await api<{ melding: string }>("POST", "/api/codebron/test"); return r.melding; })}>{t("rbTesten")}</SubtleButton>}
            {d.kanInstellen && i && !i.standaard && d.forgejo && <SubtleButton disabled={bezig} onClick={() => doe(async () => { await api("DELETE", "/api/codebron"); return t("rbOpgeslagen"); })}>{t("rbNaarStandaard")}</SubtleButton>}
          </div>
          {d.kanBijwerken && i && <Paragraph className="ab-klein">{t("rbBijwerkenUitleg")}</Paragraph>}
        </>
      )}
      {bewerk && (
        <form className="bb-formulier" onSubmit={opslaan}>
          <div className="bb-twee">
            <FormField label={<FormLabel htmlFor="rb-soort">{t("rbSoort")}</FormLabel>}>
              <Select id="rb-soort" value={bewerk.soort} onChange={(e) => zetBewerk({ ...bewerk, soort: e.target.value })}>
                <SelectOption value="forgejo">Forgejo</SelectOption>
                <SelectOption value="github">GitHub</SelectOption>
                <SelectOption value="bitbucket">Bitbucket</SelectOption>
              </Select>
            </FormField>
            <FormField label={<FormLabel htmlFor="rb-tak">{t("rbTak")}</FormLabel>}>
              <Textbox id="rb-tak" required value={bewerk.tak} onChange={(e) => zetBewerk({ ...bewerk, tak: e.target.value })} />
            </FormField>
          </div>
          <FormField label={<FormLabel htmlFor="rb-url">{t("rbAdres")}</FormLabel>} description={t("rbAdresUitleg")}>
            <Textbox id="rb-url" type="url" required value={bewerk.url} onChange={(e) => zetBewerk({ ...bewerk, url: e.target.value })} />
          </FormField>
          <FormField label={<FormLabel htmlFor="rb-token">{t("rbToken")}</FormLabel>} description={t("rbTokenUitleg")}>
            <Textbox id="rb-token" type="password" autoComplete="off" value={bewerk.token} onChange={(e) => zetBewerk({ ...bewerk, token: e.target.value })} />
          </FormField>
          <FormField label={<FormLabel htmlFor="rb-reden">{t("rbReden")}</FormLabel>}>
            <Textbox id="rb-reden" required minLength={5} value={bewerk.reden} onChange={(e) => zetBewerk({ ...bewerk, reden: e.target.value })} />
          </FormField>
          <div className="wp-acties wp-links">
            <PrimaryActionButton type="submit" disabled={bezig}>{t("rbOpslaan")}</PrimaryActionButton>
            <SecondaryActionButton type="button" onClick={() => zetBewerk(null)}>{t("annuleren")}</SecondaryActionButton>
            {i?.heeftToken && <SubtleButton type="button" disabled={bezig} onClick={() => doe(async () => {
              await api("PUT", "/api/codebron", { soort: bewerk.soort, url: bewerk.url, tak: bewerk.tak, reden: bewerk.reden || "token weghalen", token: "" });
              zetBewerk(null); return t("rbOpgeslagen");
            })}>{t("rbTokenWeg")}</SubtleButton>}
          </div>
        </form>
      )}
    </section>
  );
}
