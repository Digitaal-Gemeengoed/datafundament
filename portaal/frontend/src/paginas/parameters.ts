/** :naam in de SQL vinden, zoals de backend dat doet (portaal/backend/src/parameters.ts, DF-ADR-026). */
export const TYPES = ["tekst", "getal", "datum", "tijdstip", "ja-nee"] as const;
export type ParamType = (typeof TYPES)[number];
export interface Parameter { naam: string; kolom: string; type: string; verplicht?: boolean; vergelijking?: string; keuzes?: string[]; omschrijving?: string }

export function vindParameters(sql: string): string[] {
  const uit: string[] = [];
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
      const naam = sql.slice(i + 1, j).toLowerCase();
      if (!uit.includes(naam)) uit.push(naam);
      i = j;
    } else {
      i++;
    }
  }
  return uit;
}

/** Een eerste gok voor het type, op de naam. */
export function gokType(naam: string): ParamType {
  if (/datum|vanaf|tot$|^van$|dag/.test(naam)) return "datum";
  if (/tijd|moment/.test(naam)) return "tijdstip";
  if (/aantal|minimaal|maximaal|min_|max_|jaar|bedrag|getal/.test(naam)) return "getal";
  return "tekst";
}
