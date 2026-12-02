/** De pagina Simulatie (DF-ADR-031): wat er in de gesimuleerde gemeente gebeurt. */
import type { FastifyInstance } from "fastify";
import { vereis } from "../toegang.js";
import { toestand } from "../simulatie.js";

export async function simulatieRoutes(app: FastifyInstance): Promise<void> {
  const d = app.diensten;
  app.get("/api/simulatie", async (req) => {
    vereis(req, "platform.view");
    if (!d.simulatie) return { gekoppeld: false };
    try {
      const s = await d.simulatie.stand();
      return { gekoppeld: true, toestand: toestand(s), ...s };
    } catch (e) {
      return { gekoppeld: true, fout: `De bron op dfw antwoordt niet: ${(e as Error).message}` };
    }
  });
}
