/**
 * Parameters in een query (DF-ADR-026): `:naam` in de SQL wordt een invoerveld.
 *
 * Het portaal zet de waarde als letterlijke waarde in de SQL, per type
 * gecontroleerd: een getal moet een getal zijn, een datum een datum, tekst komt
 * tussen enkele aanhalingstekens met elke ' verdubbeld. Zo kan een waarde nooit
 * zelf SQL worden. En onder Datavragen staat de query zoals hij echt liep.
 *
 * `:naam` binnen een tekst ('...'), een naam tussen dubbele aanhalingstekens of
 * commentaar telt niet mee. Een leeg veld wordt NULL, van het juiste type: zo
 * werkt een optioneel filter als `(:buurt IS NULL OR buurtcode = :buurt)`.
 */
export const TYPES = ["tekst", "getal", "datum", "tijdstip", "ja-nee"] as const;
export type ParamType = (typeof TYPES)[number];
export interface Waarde { type: ParamType; waarde: string }

const NULL: Record<ParamType, string> = {
  tekst: "CAST(NULL AS varchar)", getal: "CAST(NULL AS double)", datum: "CAST(NULL AS date)",
  tijdstip: "CAST(NULL AS timestamp)", "ja-nee": "CAST(NULL AS boolean)",
};

/** De plekken van :naam in de SQL, buiten teksten, namen en commentaar. */
export function vindParameters(sql: string): { naam: string; van: number; tot: number }[] {
  const uit: { naam: string; van: number; tot: number }[] = [];
  let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    if (c === "'" || c === '"') {
      i++;
      while (i < sql.length) {
        if (sql[i] === c) { if (sql[i + 1] === c) { i += 2; continue; } break; }
        i++;
      }
      i++;
    } else if (c === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
    } else if (c === "/" && sql[i + 1] === "*") {
      const eind = sql.indexOf("*/", i + 2);
      i = eind < 0 ? sql.length : eind + 2;
    } else if (c === ":" && sql[i + 1] === ":") {
      i += 2;
    } else if (c === ":" && /[A-Za-z_]/.test(sql[i + 1] ?? "") && !/[A-Za-z0-9_]/.test(sql[i - 1] ?? "")) {
      let j = i + 1;
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j]!)) j++;
      uit.push({ naam: sql.slice(i + 1, j).toLowerCase(), van: i, tot: j });
      i = j;
    } else {
      i++;
    }
  }
  return uit;
}

export class ParameterFout extends Error {}

/** Een waarde als letterlijke waarde in SQL; gooit bij een waarde die niet bij het type past. */
export function letterlijk(naam: string, w: Waarde): string {
  const v = String(w.waarde ?? "").trim();
  if (!TYPES.includes(w.type)) throw new ParameterFout(`Onbekend type voor :${naam}.`);
  if (v.length > 1000) throw new ParameterFout(`De waarde voor :${naam} is te lang.`);
  if (!v) return NULL[w.type];
  switch (w.type) {
    case "tekst": return `'${v.replace(/'/g, "''")}'`;
    case "getal":
      if (!/^-?\d+(\.\d+)?$/.test(v.replace(",", "."))) throw new ParameterFout(`:${naam} moet een getal zijn.`);
      return v.replace(",", ".");
    case "datum":
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ParameterFout(`:${naam} moet een datum zijn (jjjj-mm-dd).`);
      return `DATE '${v}'`;
    case "tijdstip":
      if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(v)) throw new ParameterFout(`:${naam} moet een tijdstip zijn (jjjj-mm-dd uu:mm).`);
      return `TIMESTAMP '${v.replace("T", " ")}'`;
    case "ja-nee":
      if (/^(ja|true|waar|1)$/i.test(v)) return "TRUE";
      if (/^(nee|false|onwaar|0)$/i.test(v)) return "FALSE";
      throw new ParameterFout(`:${naam} moet ja of nee zijn.`);
  }
}

/** De SQL met de waarden erin. Elke :naam moet een waarde (of een leeg veld) hebben. */
export function vulIn(sql: string, waarden: Record<string, Waarde>): string {
  const plekken = vindParameters(sql);
  if (new Set(plekken.map((p) => p.naam)).size > 50) throw new ParameterFout("Hoogstens 50 parameters.");
  const per = new Map(Object.entries(waarden).map(([k, v]) => [k.toLowerCase(), v]));
  let uit = "", vanaf = 0;
  for (const p of plekken) {
    const w = per.get(p.naam);
    if (!w) throw new ParameterFout(`Geef een waarde voor :${p.naam}.`);
    uit += sql.slice(vanaf, p.van) + letterlijk(p.naam, w);
    vanaf = p.tot;
  }
  return uit + sql.slice(vanaf);
}
