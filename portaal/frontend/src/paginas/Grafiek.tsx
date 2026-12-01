import { useEffect, useMemo, useRef, useState } from "react";
import * as Plot from "@observablehq/plot";
import { FormField, FormLabel, Paragraph, SecondaryActionButton, Select, SelectOption } from "@utrecht/component-library-react";
import { t } from "../i18n";

interface Kolom { naam: string; type: string }
type Soort = "staaf" | "lijn" | "punt" | "vlak";
type Opties = { soort: Soort; x: string; y: string; kleur: string; samen: "geen" | "som" | "gemiddelde" | "aantal" };

const BLAUW = "#2f6fd6"; // --ab-blauw
const isGetal = (type: string) => /^(tinyint|smallint|integer|bigint|real|double|decimal)/.test(type);
const isTijd = (type: string) => /^(date|timestamp)/.test(type);

/** Rijen van Trino als objecten, met getallen als getal en datums als datum. */
function alsObjecten(kolommen: Kolom[], rijen: unknown[][]): Record<string, unknown>[] {
  return rijen.map((r) => Object.fromEntries(kolommen.map((k, i) => {
    const v = r[i];
    if (v === null || v === undefined) return [k.naam, null];
    if (isGetal(k.type)) return [k.naam, Number(v)];
    if (isTijd(k.type)) return [k.naam, new Date(String(v).replace(" ", "T"))];
    return [k.naam, v];
  })));
}

/** Een eerste voorstel: tijd of tekst op x, het eerste getal op y. */
function voorstel(kolommen: Kolom[]): Opties {
  const tijd = kolommen.find((k) => isTijd(k.type));
  const teksten = kolommen.filter((k) => !isGetal(k.type) && !isTijd(k.type) && !/^varbinary/.test(k.type));
  const tekst = teksten.find((k) => /naam|omschrijving/.test(k.naam)) ?? teksten[0];
  const getallen = kolommen.filter((k) => isGetal(k.type));
  const x = tijd ?? tekst ?? getallen[0];
  const y = getallen.find((k) => k !== x);
  return { soort: tijd ? "lijn" : getallen.length >= 2 && !tekst ? "punt" : "staaf", x: x?.naam ?? "", y: y?.naam ?? "", kleur: "", samen: y ? "geen" : "aantal" };
}

/** Een grafiek bij de uitkomst van een query (DF-ADR-026), met Observable Plot. */
export function Grafiek({ kolommen, rijen, naam }: { kolommen: Kolom[]; rijen: unknown[][]; naam: string }) {
  const [o, zetO] = useState<Opties>(() => voorstel(kolommen));
  const vak = useRef<HTMLDivElement>(null);
  const data = useMemo(() => alsObjecten(kolommen, rijen), [kolommen, rijen]);
  const kol = (n: string) => kolommen.find((k) => k.naam === n);
  const [fout, zetFout] = useState<string | null>(null);

  useEffect(() => {
    const el = vak.current;
    if (!el) return;
    el.replaceChildren();
    zetFout(null);
    if (!o.x || (o.samen !== "aantal" && !o.y)) return;
    try {
      const kleur = o.kleur || undefined;
      const tijdOpX = isTijd(kol(o.x)?.type ?? "");
      const yKanaal = o.samen === "aantal" ? undefined : o.y;
      const groepeer = o.samen !== "geen";
      const reduce = o.samen === "som" ? "sum" : o.samen === "gemiddelde" ? "mean" : "count";
      const merk = (() => {
        const lijnig = o.soort === "lijn" || o.soort === "punt";
        const basis = { x: o.x, y: yKanaal, fill: lijnig ? undefined : kleur ?? BLAUW, stroke: lijnig ? kleur ?? BLAUW : undefined, tip: true };
        if (o.soort === "staaf") {
          return groepeer ? Plot.barY(data, Plot.groupX({ y: reduce }, { ...basis, sort: tijdOpX ? undefined : { x: "-y" } }))
            : Plot.barY(data, { ...basis, sort: tijdOpX ? undefined : { x: "-y" } });
        }
        if (o.soort === "lijn") return groepeer ? Plot.lineY(data, Plot.groupX({ y: reduce }, { ...basis, sort: o.x, marker: true })) : Plot.lineY(data, { ...basis, sort: o.x, marker: true });
        if (o.soort === "vlak") return groepeer ? Plot.areaY(data, Plot.groupX({ y: reduce }, { ...basis, sort: o.x })) : Plot.areaY(data, { ...basis, sort: o.x });
        return Plot.dot(data, { ...basis, r: 3 });
      })();
      const grafiek = Plot.plot({
        width: Math.max(480, el.clientWidth || 800),
        height: 380,
        marginLeft: 64,
        marginBottom: tijdOpX ? 40 : 80,
        x: { label: o.x, tickRotate: tijdOpX || o.soort === "punt" ? 0 : -35, ...(o.soort === "staaf" && !tijdOpX ? { type: "band" as const } : {}) },
        y: { label: o.samen === "aantal" ? t("gAantal") : o.y, grid: true },
        color: kleur ? { legend: true } : undefined,
        marks: [merk, Plot.ruleY([0])],
      });
      // Plot zet een <style> in de grafiek; de CSP van het portaal staat dat niet toe. Die regels staan in stijl.css.
      grafiek.querySelectorAll("style").forEach((x) => x.remove());
      el.append(grafiek);
    } catch (e) {
      zetFout(String(e instanceof Error ? e.message : e));
    }
  }, [o, data]); // eslint-disable-line react-hooks/exhaustive-deps

  const svg = () => vak.current?.querySelector("svg");
  const downloadSvg = () => {
    const s = svg();
    if (!s) return;
    const blob = new Blob([new XMLSerializer().serializeToString(s)], { type: "image/svg+xml" });
    bewaar(URL.createObjectURL(blob), `${naam}.svg`);
  };
  const downloadPng = () => {
    const s = svg();
    if (!s) return;
    const { width, height } = s.getBoundingClientRect();
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = width * 2; c.height = height * 2;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      ctx.scale(2, 2); ctx.drawImage(img, 0, 0, width, height);
      c.toBlob((b) => b && bewaar(URL.createObjectURL(b), `${naam}.png`));
    };
    img.src = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(s)], { type: "image/svg+xml" }));
  };

  const keuze = (id: string, label: string, waarde: string, zet: (v: string) => void, lijst: Kolom[], leeg?: string) => (
    <FormField label={<FormLabel htmlFor={id}>{label}</FormLabel>}>
      <Select id={id} value={waarde} onChange={(e) => zet(e.target.value)}>
        {leeg !== undefined && <SelectOption value="">{leeg}</SelectOption>}
        {lijst.map((k) => <SelectOption key={k.naam} value={k.naam}>{k.naam}</SelectOption>)}
      </Select>
    </FormField>
  );
  const bruikbaar = kolommen.filter((k) => !/^varbinary/.test(k.type));
  return (
    <div className="gr">
      <div className="gr-keuzes">
        <FormField label={<FormLabel htmlFor="gr-soort">{t("gSoort")}</FormLabel>}>
          <Select id="gr-soort" value={o.soort} onChange={(e) => zetO({ ...o, soort: e.target.value as Soort })}>
            {(["staaf", "lijn", "punt", "vlak"] as const).map((s) => <SelectOption key={s} value={s}>{t(`g_${s}`)}</SelectOption>)}
          </Select>
        </FormField>
        {keuze("gr-x", "x", o.x, (v) => zetO({ ...o, x: v }), bruikbaar)}
        {o.soort !== "punt" && (
          <FormField label={<FormLabel htmlFor="gr-samen">{t("gSamen")}</FormLabel>}>
            <Select id="gr-samen" value={o.samen} onChange={(e) => zetO({ ...o, samen: e.target.value as Opties["samen"] })}>
              {(["geen", "som", "gemiddelde", "aantal"] as const).map((s) => <SelectOption key={s} value={s}>{t(`g_${s}`)}</SelectOption>)}
            </Select>
          </FormField>
        )}
        {o.samen !== "aantal" && keuze("gr-y", "y", o.y, (v) => zetO({ ...o, y: v }), bruikbaar.filter((k) => isGetal(k.type)))}
        {keuze("gr-kleur", t("gKleur"), o.kleur, (v) => zetO({ ...o, kleur: v }), bruikbaar.filter((k) => !isGetal(k.type) && !isTijd(k.type)), t("gGeen"))}
      </div>
      {fout && <Paragraph className="ab-klein">{fout}</Paragraph>}
      <div ref={vak} className="gr-vak" />
      <div className="gr-knoppen">
        <SecondaryActionButton onClick={downloadSvg}>{t("gSvg")}</SecondaryActionButton>
        <SecondaryActionButton onClick={downloadPng}>{t("gPng")}</SecondaryActionButton>
      </div>
    </div>
  );
}

function bewaar(href: string, naam: string) {
  const a = document.createElement("a");
  a.href = href; a.download = naam; a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
