import type { FastifyInstance } from "fastify";
import { vereis } from "../toegang.js";
import { AppFout } from "../app.js";
import { MAX_SQL } from "../trinoquery.js";

/**
 * SQL uitvoeren vanuit het portaal (DF-ADR-024). Trino bepaalt wat je ziet: de
 * query loopt op jouw naam, met jouw rechten. Eén query tegelijk per persoon.
 */
export async function queryRoutes(app: FastifyInstance): Promise<void> {
  const d = app.diensten;
  const bezig = new Set<string>();

  app.post("/api/query", { bodyLimit: MAX_SQL * 4 }, async (req) => {
    vereis(req, "dataproducten.view");
    const p = req.persoon!;
    if (p.hoofdaccount || p.nood) throw new AppFout(403, "hoofdaccount", "Het hoofdaccount voert geen queries uit; log in met je eigen account.");
    if (!d.query) throw new AppFout(503, "geen-trino", "Het portaal is niet ingericht om queries uit te voeren.");
    const sql = String((req.body as { sql?: unknown } | null)?.sql ?? "").trim().replace(/;\s*$/, "");
    if (!sql) throw new AppFout(400, "leeg", "Er is geen query.");
    if (sql.length > MAX_SQL) throw new AppFout(400, "te-lang", `Een query mag hoogstens ${MAX_SQL} tekens zijn.`);
    if (bezig.has(p.id)) throw new AppFout(409, "bezig", "Je vorige query loopt nog.");
    bezig.add(p.id);
    try {
      return await d.query.voerUit(p.email, sql);
    } finally {
      bezig.delete(p.id);
    }
  });
}
