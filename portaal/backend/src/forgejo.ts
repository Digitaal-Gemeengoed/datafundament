/**
 * Het team 'ontwikkelaars' in Forgejo bijhouden uit het recht Ontwikkelen (DF-ADR-032).
 *
 * Wie in het portaal het recht Ontwikkelen via een groep heeft, mag in de repository
 * gemeente/inhoud schrijven; wie het verliest, niet meer. Een account in Forgejo ontstaat
 * pas bij de eerste keer inloggen (via Keycloak); tot dan is er niemand om toe te voegen.
 * De koppeling is het e-mailadres.
 */
export class ForgejoTeam {
  private teamId: number | null = null;
  constructor(private basis: string, private token: string, private haal: typeof fetch = fetch, private org = "gemeente", private team = "ontwikkelaars") {}

  private async vraag<T>(pad: string, init: RequestInit = {}): Promise<T> {
    const r = await this.haal(`${this.basis}/api/v1${pad}`, { ...init, headers: { accept: "application/json", authorization: `token ${this.token}` } });
    if (!r.ok) throw new Error(`Forgejo ${init.method ?? "GET"} ${pad}: ${r.status}`);
    return (r.status === 204 ? null : r.json()) as Promise<T>;
  }

  private async alles<T>(pad: string): Promise<T[]> {
    const uit: T[] = [];
    for (let pagina = 1; pagina < 50; pagina++) {
      const deel = await this.vraag<T[]>(`${pad}${pad.includes("?") ? "&" : "?"}limit=50&page=${pagina}`);
      uit.push(...deel);
      if (deel.length < 50) break;
    }
    return uit;
  }

  /** Geeft het aantal wijzigingen terug. */
  async bijwerken(emails: string[]): Promise<number> {
    if (this.teamId === null) {
      const t = (await this.vraag<{ id: number; name: string }[]>(`/orgs/${this.org}/teams`)).find((x) => x.name === this.team);
      if (!t) return 0;
      this.teamId = t.id;
    }
    const gewenst = new Set(emails.map((e) => e.toLowerCase()));
    const gebruikers = await this.alles<{ login: string; email: string; is_admin?: boolean }>("/admin/users");
    const leden = new Set((await this.alles<{ login: string }>(`/teams/${this.teamId}/members`)).map((x) => x.login));
    let n = 0;
    for (const g of gebruikers) {
      if (g.login === "beheer") continue;
      const moet = gewenst.has(g.email.toLowerCase());
      if (moet && !leden.has(g.login)) { await this.vraag(`/teams/${this.teamId}/members/${encodeURIComponent(g.login)}`, { method: "PUT" }); n++; }
      if (!moet && leden.has(g.login)) { await this.vraag(`/teams/${this.teamId}/members/${encodeURIComponent(g.login)}`, { method: "DELETE" }); n++; }
    }
    return n;
  }
}
