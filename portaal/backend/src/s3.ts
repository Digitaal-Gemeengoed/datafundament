/**
 * Een kleine S3-client voor Garage (DF-ADR-027): PUT, GET, DELETE en LIST, met
 * AWS Signature V4. Alleen binnen het compose-netwerk (http://garage:3900),
 * pad-stijl, regio "garage". Geen SDK: dit is alles wat het portaal nodig heeft.
 * De inhoud wordt niet ondertekend (UNSIGNED-PAYLOAD); het verkeer blijft intern.
 */
import { createHash, createHmac } from "node:crypto";
import type { Readable } from "node:stream";

export interface S3Instelling { url: string; sleutel: string; geheim: string; regio?: string }

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const hmac = (k: Buffer | string, s: string) => createHmac("sha256", k).update(s).digest();
/** Coderen zoals S3 het wil (RFC 3986), / in het pad laten staan. */
const codeer = (s: string, pad = false) => {
  const c = encodeURIComponent(s).replace(/[!'()*]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`);
  return pad ? c.replace(/%2F/g, "/") : c;
};

export class S3Fout extends Error {
  /** De foutcode en uitleg van Garage (uit de XML), zonder de rest. */
  readonly code: string;
  constructor(public status: number, tekst: string) {
    const code = /<Code>([^<]*)<\/Code>/.exec(tekst)?.[1] ?? `HTTP ${status}`;
    const uitleg = /<Message>([^<]*)<\/Message>/.exec(tekst)?.[1] ?? tekst.slice(0, 200);
    super(`${code}: ${uitleg}`.trim());
    this.code = code;
  }
}

export class S3 {
  constructor(private c: S3Instelling, private haal: typeof fetch = fetch, private nu: () => Date = () => new Date()) {}

  /** Kopregels met handtekening voor één verzoek. */
  ondertekend(methode: string, bucket: string, sleutel: string, query: Record<string, string> = {}, extra: Record<string, string> = {}) {
    const url = new URL(this.c.url);
    const regio = this.c.regio ?? "garage";
    const d = this.nu().toISOString().replace(/[-:]|\.\d{3}/g, "");
    const dag = d.slice(0, 8);
    const pad = `/${bucket}${sleutel ? `/${codeer(sleutel, true)}` : ""}`;
    const qs = Object.keys(query).sort().map((k) => `${codeer(k)}=${codeer(query[k]!)}`).join("&");
    const koppen: Record<string, string> = { host: url.host, "x-amz-content-sha256": "UNSIGNED-PAYLOAD", "x-amz-date": d, ...extra };
    const namen = Object.keys(koppen).map((k) => k.toLowerCase()).sort();
    const kop = (n: string) => Object.entries(koppen).find(([k]) => k.toLowerCase() === n)![1].trim();
    const canoniek = [methode, pad, qs, namen.map((n) => `${n}:${kop(n)}\n`).join(""), namen.join(";"), "UNSIGNED-PAYLOAD"].join("\n");
    const bereik = `${dag}/${regio}/s3/aws4_request`;
    const teTekenen = ["AWS4-HMAC-SHA256", d, bereik, sha(canoniek)].join("\n");
    const k = hmac(hmac(hmac(hmac(`AWS4${this.c.geheim}`, dag), regio), "s3"), "aws4_request");
    const handtekening = createHmac("sha256", k).update(teTekenen).digest("hex");
    koppen.authorization = `AWS4-HMAC-SHA256 Credential=${this.c.sleutel}/${bereik}, SignedHeaders=${namen.join(";")}, Signature=${handtekening}`;
    delete koppen.host;
    return { url: `${url.origin}${pad}${qs ? `?${qs}` : ""}`, koppen };
  }

  private async vraag(methode: string, bucket: string, sleutel: string, opties: { query?: Record<string, string>; kop?: Record<string, string>; lijf?: unknown } = {}) {
    const { url, koppen } = this.ondertekend(methode, bucket, sleutel, opties.query, opties.kop);
    const init: RequestInit & { duplex?: string } = { method: methode, headers: koppen };
    if (opties.lijf !== undefined) { init.body = opties.lijf as BodyInit; init.duplex = "half"; }
    return this.haal(url, init);
  }

  async zet(bucket: string, sleutel: string, lijf: Buffer | string | Readable, grootte: number, type = "application/octet-stream"): Promise<void> {
    const r = await this.vraag("PUT", bucket, sleutel, { lijf, kop: { "content-length": String(grootte), "content-type": type } });
    if (!r.ok) throw new S3Fout(r.status, await r.text());
  }

  /** De inhoud, of null als het object er niet is. */
  async lees(bucket: string, sleutel: string): Promise<Buffer | null> {
    const r = await this.vraag("GET", bucket, sleutel);
    if (r.status === 404) return null;
    if (!r.ok) throw new S3Fout(r.status, await r.text());
    return Buffer.from(await r.arrayBuffer());
  }

  async wis(bucket: string, sleutel: string): Promise<void> {
    const r = await this.vraag("DELETE", bucket, sleutel);
    if (!r.ok && r.status !== 404) throw new S3Fout(r.status, await r.text());
  }

  /** Wat er direct in een map staat: submappen en bestanden (ListObjectsV2 met delimiter /). */
  async inhoud(bucket: string, map: string, max = 2000): Promise<{ mappen: string[]; bestanden: { sleutel: string; grootte: number; gewijzigd: string }[]; meer: boolean }> {
    const mappen: string[] = [], bestanden: { sleutel: string; grootte: number; gewijzigd: string }[] = [];
    let vervolg: string | undefined;
    do {
      const query: Record<string, string> = { "list-type": "2", prefix: map, delimiter: "/", ...(vervolg ? { "continuation-token": vervolg } : {}) };
      const r = await this.vraag("GET", bucket, "", { query });
      const tekst = await r.text();
      if (!r.ok) throw new S3Fout(r.status, tekst);
      for (const m of tekst.matchAll(/<CommonPrefixes>\s*<Prefix>([^<]*)<\/Prefix>\s*<\/CommonPrefixes>/g)) mappen.push(ontsnap(m[1]!));
      for (const m of tekst.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const deel = m[1]!;
        const sleutel = ontsnap(/<Key>([^<]*)<\/Key>/.exec(deel)?.[1] ?? "");
        if (!sleutel || sleutel === map) continue;
        bestanden.push({ sleutel, grootte: Number(/<Size>(\d+)<\/Size>/.exec(deel)?.[1] ?? 0), gewijzigd: /<LastModified>([^<]*)</.exec(deel)?.[1] ?? "" });
      }
      vervolg = /<IsTruncated>true<\/IsTruncated>/.test(tekst) ? ontsnap(/<NextContinuationToken>([^<]*)</.exec(tekst)?.[1] ?? "") : undefined;
    } while (vervolg && mappen.length + bestanden.length < max);
    return { mappen, bestanden, meer: !!vervolg };
  }

  /** De sleutels onder een voorvoegsel (ListObjectsV2, alle pagina's). */
  async lijst(bucket: string, voorvoegsel: string): Promise<string[]> {
    const uit: string[] = [];
    let vervolg: string | undefined;
    do {
      const query: Record<string, string> = { "list-type": "2", prefix: voorvoegsel, ...(vervolg ? { "continuation-token": vervolg } : {}) };
      const r = await this.vraag("GET", bucket, "", { query });
      const tekst = await r.text();
      if (!r.ok) throw new S3Fout(r.status, tekst);
      for (const m of tekst.matchAll(/<Key>([^<]*)<\/Key>/g)) uit.push(ontsnap(m[1]!));
      vervolg = /<IsTruncated>true<\/IsTruncated>/.test(tekst) ? ontsnap(/<NextContinuationToken>([^<]*)</.exec(tekst)?.[1] ?? "") : undefined;
    } while (vervolg);
    return uit;
  }
}

const ontsnap = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

export { sha as sha256Hex };
