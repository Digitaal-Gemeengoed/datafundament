/**
 * Handleidingen in het portaal: lezen, downloaden als Markdown, afdrukken als PDF.
 * De tekst staat in backend/handleidingen/ en gaat mee in het image; {{domein}} wordt
 * het domein van dit platform.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { readFile } from "node:fs/promises";
import { AppFout } from "../app.js";
import { vereis } from "../toegang.js";

const MAP = new URL("../../handleidingen/", import.meta.url);
const HANDLEIDINGEN: Record<string, { bestand: string; rechten: string[] }> = {
  werkplaats: { bestand: "werkplaats.md", rechten: ["ontwikkelen", "werkplaatsen.beheren"] },
};

export async function handleidingRoutes(app: FastifyInstance): Promise<void> {
  const d = app.diensten;
  const lees = async (req: FastifyRequest, naam: string) => {
    const h = HANDLEIDINGEN[naam];
    if (!h) throw new AppFout(404, "onbekend", "Deze handleiding bestaat niet.");
    if (!h.rechten.some((r) => req.persoon!.rechten.has(r as never))) vereis(req, h.rechten[0] as never);
    const tekst = await readFile(new URL(h.bestand, MAP), "utf8");
    return tekst.replaceAll("{{domein}}", d.config.host.replace(/^admin\./, ""));
  };

  app.get<{ Params: { naam: string } }>("/api/handleidingen/:naam", async (req) => ({ markdown: await lees(req, req.params.naam) }));

  app.get<{ Params: { naam: string } }>("/api/handleidingen/:naam/download", async (req, antwoord) => {
    const tekst = await lees(req, req.params.naam);
    return antwoord
      .header("content-type", "text/markdown; charset=utf-8")
      .header("content-disposition", `attachment; filename="handleiding-${req.params.naam}.md"`)
      .send(tekst);
  });
}
