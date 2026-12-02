import { useEffect, useState } from "react";
import {
  Alert, Heading1, Paragraph, PrimaryActionButton, SecondaryActionButton, SubtleButton,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow,
} from "@utrecht/component-library-react";
import { api } from "../api";
import { t } from "../i18n";
import { foutTekst, MeldingVak, relatief, useLaden, type Melding } from "./gedeeld";
import { RepoBeheer } from "./RepoBeheer";
import { NaarHandleiding } from "./Handleiding";

export type Toestand = "geen" | "actief" | "inactief" | "gestopt" | "starten" | "stoppen" | "verwijderen" | "geen-recht" | "limiet" | "onbekend";
interface Persoon {
  account: string; naam: string; email: string; recht: boolean; gewenst: "aan" | "uit" | "weg" | null; aangemaakt: string | null;
  toestand: Toestand; activiteit: string | null; gestart: string | null; geheugen: string | null;
}
interface Overzicht {
  ingericht: boolean; url?: string; inactiefNaMin?: number; personen?: Persoon[];
  stand?: { bijgewerkt: string; oud: boolean; max: number } | null;
}

const KLEUR: Record<Toestand, string> = {
  geen: "", actief: "ow-goed", inactief: "ow-bezig", gestopt: "", starten: "wp-bezig", stoppen: "wp-bezig",
  verwijderen: "wp-bezig", "geen-recht": "ow-fout", limiet: "ow-bezig", onbekend: "",
};

export function ToestandLabel({ toestand, inactiefNaMin }: { toestand: Toestand; inactiefNaMin: number }) {
  if (toestand === "geen") return <span className="ab-grijs">—</span>;
  const tekst = t(`wpT_${toestand}` as Parameters<typeof t>[0]).replace("{min}", String(inactiefNaMin));
  return <span className={`bb-status ${KLEUR[toestand]}`}>{tekst}</span>;
}

/** Elke 30 seconden opnieuw: de stand op de server verandert elke minuut. */
export function useVerversen(herlaad: () => void, ms = 30_000) {
  useEffect(() => {
    const i = setInterval(() => { if (document.visibilityState === "visible") herlaad(); }, ms);
    return () => clearInterval(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Werkplaatsen (DF-ADR-029): werkplekken aanmaken, starten, stoppen en weggooien, en zien wat in gebruik is. */
export function Werkplaatsen() {
  const o = useLaden(() => api<Overzicht>("GET", "/api/werkplekken"));
  useVerversen(o.herlaad);
  const [m, zetM] = useState<Melding>(null);
  const [bezig, zetBezig] = useState<string | null>(null);
  const [zeker, zetZeker] = useState<string | null>(null);

  const doe = async (p: Persoon, actie: "aanmaken" | "starten" | "stoppen" | "verwijderen") => {
    zetBezig(p.account); zetM(null); zetZeker(null);
    try {
      await api("POST", `/api/werkplekken/${p.account}`, { actie });
      zetM({ soort: "ok", tekst: t(`wpGedaan_${actie}` as Parameters<typeof t>[0]).replace("{naam}", p.naam) });
      o.herlaad();
    } catch (e) {
      zetM({ soort: "fout", tekst: foutTekst(e) });
    } finally {
      zetBezig(null);
    }
  };

  const d = o.data;
  const min = d?.inactiefNaMin ?? 20;
  const tel = (...x: Toestand[]) => (d?.personen ?? []).filter((p) => x.includes(p.toestand)).length;
  return (
    <>
      <Heading1>{t("werkplaatsen")}</Heading1>
      <Paragraph className="ab-klein">{t("wpUitleg").replace("{min}", String(min))}</Paragraph>
      <div className="hd-knoppen"><NaarHandleiding naam="werkplaats" /></div>
      {o.fout && <Alert type="error"><Paragraph>{o.fout}</Paragraph></Alert>}
      {d && !d.ingericht && <Alert type="info"><Paragraph>{t("wpNietIngericht")}</Paragraph></Alert>}
      {d?.ingericht && (
        <>
          {(!d.stand || d.stand.oud) && (
            <Alert type="warning"><Paragraph>
              {d.stand ? t("wpStandOud").replace("{wanneer}", relatief(d.stand.bijgewerkt)) : t("wpGeenStand")}
            </Paragraph></Alert>
          )}
          <div className="ab-getallen">
            <div className="ab-kaart ab-getalkaart"><span className="ab-getal">{tel("actief")}</span><span className="ab-getal-titel">{t("wpActief")}</span></div>
            <div className={`ab-kaart ab-getalkaart${tel("inactief") ? " let-op" : ""}`}><span className="ab-getal">{tel("inactief")}</span><span className="ab-getal-titel">{t("wpInactief").replace("{min}", String(min))}</span></div>
            <div className="ab-kaart ab-getalkaart"><span className="ab-getal">{tel("gestopt", "geen-recht", "limiet")}</span><span className="ab-getal-titel">{t("wpGestopt")}</span></div>
            <div className="ab-kaart ab-getalkaart"><span className="ab-getal">{tel("actief", "inactief", "starten")}{d.stand?.max ? ` / ${d.stand.max}` : ""}</span><span className="ab-getal-titel">{t("wpAanVanMax")}</span></div>
          </div>
          <MeldingVak m={m} />
          <div className="ab-tabel">
            <Table>
              <TableHeader><TableRow>
                <TableHeaderCell>{t("wpPersoon")}</TableHeaderCell>
                <TableHeaderCell>{t("wpToestand")}</TableHeaderCell>
                <TableHeaderCell>{t("wpLaatsteActiviteit")}</TableHeaderCell>
                <TableHeaderCell>{t("wpGeheugen")}</TableHeaderCell>
                <TableHeaderCell><span className="ab-verborgen">{t("acties")}</span></TableHeaderCell>
              </TableRow></TableHeader>
              <TableBody>
                {!d.personen?.length && <TableRow><TableCell colSpan={5} className="ab-klein">{t("wpNiemand")}</TableCell></TableRow>}
                {d.personen?.map((p) => {
                  const heeft = p.gewenst === "aan" || p.gewenst === "uit";
                  return (
                    <TableRow key={p.account}>
                      <TableCell className="bb-naam">{p.naam}<br /><span className="ab-klein">{p.email}</span></TableCell>
                      <TableCell>
                        <ToestandLabel toestand={p.toestand} inactiefNaMin={min} />
                        {!p.recht && p.gewenst && p.gewenst !== "weg" && <><br /><span className="ab-klein">{t("wpGeenRechtMeer")}</span></>}
                      </TableCell>
                      <TableCell className="ab-klein">
                        {p.activiteit ? relatief(p.activiteit) : p.gestart ? t("wpNogNiet") : ""}
                        {p.gestart && <><br />{t("wpGestart")} {relatief(p.gestart)}</>}
                      </TableCell>
                      <TableCell className="ab-klein wp-geheugen">{p.geheugen ?? ""}</TableCell>
                      <TableCell className="ab-rechts">
                        {zeker === p.account ? (
                          <span className="wp-zeker">
                            <span className="ab-klein">{t("wpZeker")}</span>
                            <PrimaryActionButton disabled={!!bezig} onClick={() => doe(p, "verwijderen")}>{t("wpJaVerwijderen")}</PrimaryActionButton>
                            <SubtleButton onClick={() => zetZeker(null)}>{t("annuleren")}</SubtleButton>
                          </span>
                        ) : (
                          <span className="wp-acties">
                            {!p.gewenst && p.recht && <SecondaryActionButton disabled={!!bezig} onClick={() => doe(p, "aanmaken")}>{t("wpAanmaken")}</SecondaryActionButton>}
                            {p.gewenst === "uit" && p.recht && <SecondaryActionButton disabled={!!bezig} onClick={() => doe(p, "starten")}>{t("wpStarten")}</SecondaryActionButton>}
                            {p.gewenst === "aan" && <SecondaryActionButton disabled={!!bezig} onClick={() => doe(p, "stoppen")}>{t("wpStoppen")}</SecondaryActionButton>}
                            {heeft && <SubtleButton disabled={!!bezig} onClick={() => zetZeker(p.account)}>{t("wpVerwijderen")}</SubtleButton>}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <Paragraph className="ab-klein">
            {d.stand && <>{t("wpStandVan")} {relatief(d.stand.bijgewerkt)}. </>}
            {t("wpVoetnoot")}
          </Paragraph>
        </>
      )}
      <RepoBeheer />
    </>
  );
}
