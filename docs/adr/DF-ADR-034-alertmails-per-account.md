# DF-ADR-034 — Alertmails per account aanzetten

- **Status:** aanvaard
- **Datum:** 10 december 2026
- **Besloten door:** Erik Hoekstra, op voorstel van Claude
- **Wijzigt:** DF-ADR-022 (ontvangers van de meldingen)

## Context

De mails over meldingen (DF-ADR-022) gingen naar iedereen met het recht `platform.meldingen` en naar alle leden van een superbeheergroep. Om collega's alles van het platform te laten zien, zijn veel mensen lid geworden van de groep Superbeheerder. Zij kregen daardoor ook elke alertmail, en daar kwamen klachten over.

Wat iemand mag zien en wie gealarmeerd wordt, zijn twee verschillende vragen. Ze aan één groep koppelen werkt niet.

## Besluit

- **Een vinkje per account: Alertmails** (kolom op de pagina Accounts; kolom `meldingen_mailen` in `accounts`).
- **Een mail gaat naar wie het recht heeft én het vinkje aan heeft.** Het recht blijft nodig: wie de pagina Platform niet mag zien, krijgt ook geen mails erover.
- **Wie mag het vinkje zetten:**
  - je eigen account altijd, als je het recht hebt;
  - een ander account alleen met `accounts.manage` en volgens de gewone beheerregels (niveau, niet het hoofdaccount).
  - Uitzetten kan altijd; elke wijziging staat in het auditlog (`account.alertmails`).
- **Bij de invoering staat het voor niemand aan.** De beheerder kiest wie de mails krijgt. Staat het bij niemand aan, dan waarschuwt de pagina Accounts.

## Gevolgen

- Lid maken van Superbeheerder om alles te kunnen zien, levert geen mails meer op.
- Na de update krijgt niemand mails tot er iemand is aangevinkt. De meldingen zelf blijven op de pagina Platform staan.
- Verliest iemand het recht (andere groep), dan stoppen de mails vanzelf. Het vinkje blijft staan en werkt weer als het recht terugkomt.
