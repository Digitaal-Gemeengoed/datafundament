import { readFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { vereis } from "../toegang.js";
import { bouwDatamodel, soortLaag, uitlegUitManifest, type Laag } from "../datamodel.js";
import { AppFout } from "../app.js";
import { bouwHerkomst, type Herkomst } from "../herkomst.js";

/** Het datamodel per laag (DF-ADR-021): kolommen uit Lakekeeper, uitleg uit dbt. Tien minuten bewaard. */
export async function datamodelRoutes(app: FastifyInstance): Promise<void> {
  const d = app.diensten;
  let bewaard: { tot: number; lagen: Laag[]; stand: string } | null = null;

  app.get("/api/datamodel", async (req) => {
    vereis(req, "dataproducten.view");
    if (bewaard && bewaard.tot > Date.now()) return { lagen: bewaard.lagen, stand: bewaard.stand };
    if (!d.catalogus?.kolommen) throw new AppFout(503, "geen-catalogus", "Het portaal heeft geen verbinding met de catalogus (Lakekeeper).");
    const kolommen = await d.catalogus.kolommen((laag) => soortLaag(laag) !== null);
    const manifest = await readFile(d.config.dbtManifest, "utf8").then(JSON.parse).catch(() => ({}));
    const lagen = bouwDatamodel(kolommen, uitlegUitManifest(manifest));
    bewaard = { tot: Date.now() + 10 * 60_000, lagen, stand: d.nu().toISOString() };
    return { lagen, stand: bewaard.stand };
  });

  /** De herkomst (DF-ADR-025): stappen uit Dagster, uitleg en code uit de ingestie en dbt. Vijf minuten bewaard. */
  let herkomst: { tot: number; h: Herkomst; stand: string } | null = null;
  app.get("/api/datamodel/herkomst", async (req) => {
    vereis(req, "dataproducten.view");
    if (herkomst && herkomst.tot > Date.now()) return { ...herkomst.h, stand: herkomst.stand };
    let assets;
    try {
      assets = await d.koppelingen.assets();
    } catch {
      throw new AppFout(503, "geen-dagster", "Het portaal krijgt de stappen niet uit Dagster.");
    }
    const lees = (pad: string) => readFile(pad, "utf8").then(JSON.parse).catch(() => null);
    const [manifest, ingestie] = await Promise.all([lees(d.config.dbtManifest), lees(d.config.ingestieBeschrijving)]);
    const h = bouwHerkomst(assets, manifest, ingestie);
    herkomst = { tot: Date.now() + 5 * 60_000, h, stand: d.nu().toISOString() };
    return { ...h, stand: herkomst.stand };
  });
}
