import type { FastifyInstance } from "fastify";
import { vereis } from "../toegang.js";
import { AppFout } from "../app.js";
import { MAX_SQL } from "../trinoquery.js";
import { mijnData, type MijnTabel } from "../mijndata.js";
import { ParameterFout, vulIn, type Waarde } from "../parameters.js";

/**
 * SQL uitvoeren vanuit het portaal (DF-ADR-024). Trino bepaalt wat je ziet: de
 * query loopt op jouw naam, met jouw rechten. Eén query tegelijk per persoon.
 */
export async function queryRoutes(app: FastifyInstance): Promise<void> {
  const d = app.diensten;
  const bezig = new Set<string>();
  const bewaard = new Map<string, { tot: number; tabellen: MijnTabel[] }>();

  /** De tabellen die ik mag lezen, met kolommen en wat gemaskeerd is. Een minuut bewaard. */
  app.get("/api/query/tabellen", async (req) => {
    vereis(req, "dataproducten.view");
    const p = req.persoon!;
    if (p.hoofdaccount || p.nood || !d.query) return { tabellen: [] };
    const b = bewaard.get(p.id);
    if (b && b.tot > Date.now()) return { tabellen: b.tabellen };
    const tabellen = await mijnData(d, p.email);
    bewaard.set(p.id, { tot: Date.now() + 60_000, tabellen });
    return { tabellen };
  });

  app.post("/api/query", { bodyLimit: MAX_SQL * 4 }, async (req) => {
    vereis(req, "dataproducten.view");
    const p = req.persoon!;
    if (p.hoofdaccount || p.nood) throw new AppFout(403, "hoofdaccount", "Het hoofdaccount voert geen queries uit; log in met je eigen account.");
    if (!d.query) throw new AppFout(503, "geen-trino", "Het portaal is niet ingericht om queries uit te voeren.");
    const lijf = (req.body ?? {}) as { sql?: unknown; parameters?: Record<string, Waarde> };
    let sql = String(lijf.sql ?? "").trim().replace(/;\s*$/, "");
    if (!sql) throw new AppFout(400, "leeg", "Er is geen query.");
    if (sql.length > MAX_SQL) throw new AppFout(400, "te-lang", `Een query mag hoogstens ${MAX_SQL} tekens zijn.`);
    try {
      sql = vulIn(sql, lijf.parameters && typeof lijf.parameters === "object" ? lijf.parameters : {});
    } catch (e) {
      if (e instanceof ParameterFout) throw new AppFout(400, "parameter", e.message);
      throw e;
    }
    if (bezig.has(p.id)) throw new AppFout(409, "bezig", "Je vorige query loopt nog.");
    bezig.add(p.id);
    try {
      return await d.query.voerUit(p.email, sql);
    } finally {
      bezig.delete(p.id);
    }
  });
}
