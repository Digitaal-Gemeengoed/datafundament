import { useMemo } from "react";
import { Alert, Paragraph, PrimaryActionButton, SecondaryActionButton } from "@utrecht/component-library-react";
import { marked } from "marked";
import { api } from "../api";
import { t } from "../i18n";
import { useLaden } from "./gedeeld";
import { ga } from "../App";

/** Een handleiding uit het portaal: lezen, downloaden (Markdown) en afdrukken of opslaan als PDF. */
export function Handleiding({ naam }: { naam: string }) {
  const h = useLaden(() => api<{ markdown: string }>("GET", `/api/handleidingen/${naam}`), [naam]);
  // De tekst komt uit het image van het portaal zelf, niet van gebruikers.
  const html = useMemo(() => (h.data ? marked.parse(h.data.markdown, { async: false }) as string : ""), [h.data]);
  return (
    <>
      <div className="hd-knoppen">
        <a className="utrecht-button utrecht-button--secondary-action" href={`/api/handleidingen/${naam}/download`} download>{t("hdDownload")}</a>
        <PrimaryActionButton onClick={() => window.print()}>{t("hdAfdrukken")}</PrimaryActionButton>
      </div>
      {h.fout && <Alert type="error"><Paragraph>{h.fout}</Paragraph></Alert>}
      <article className="hd-tekst" dangerouslySetInnerHTML={{ __html: html }} />
    </>
  );
}

/** Een knop naar de handleiding, voor op de pagina's Ontwikkelen en Werkplaatsen. */
export function NaarHandleiding({ naam }: { naam: string }) {
  return <SecondaryActionButton onClick={() => ga(`/handleiding/${naam}`)}>{t("hdOpen")}</SecondaryActionButton>;
}
