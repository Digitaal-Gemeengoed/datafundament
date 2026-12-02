# DF-ADR-032 — Eigen inhoud van de gemeente in een eigen repository

- **Status:** aanvaard
- **Datum:** 2 december 2026
- **Besloten door:** Erik Hoekstra, op voorstel van Claude
- **Wijzigt:** DF-ADR-028 (pull requests uit het portaal gingen naar de repository van het platform)

## Context

De repository van Digitaal Gemeengoed is voor het platform, dat alle gemeenten (en anderen) kunnen gebruiken. Wat een gemeente daarop bouwt, hoort daar niet in: eigen dataproducten, welke overzichten ze maakt, de testdata daarvoor. Dat bleek toen de eerste opdrachten voor data engineers (meldingen per buurt, sociaal domein) als openbare issues in die repository kwamen te staan.

## Besluit

- **Twee repositories.**
  - Het platform blijft in Digitaal Gemeengoed. Daar staan ook de uniforme laag en een paar voorbeelden op synthetische data.
  - De eigen inhoud van de gemeente staat in een eigen, privé repository, opgebouwd volgens `gemeente-sjabloon/`:
    - `dbt/models/dataproduct/` en `dbt/models/uniform/`;
    - `dbt/macros/` en `dbt/tests/`;
    - `testdata.sql`;
    - `ci/controle.sh`, met de controle voor Forgejo, GitHub en Bitbucket.
- **Het platform bouwt de eigen inhoud mee.**
  - dbt kijkt ook in `transformatie/gemeente/inhoud/dbt/...`, en de testdata neemt `testdata.sql` mee. Zonder die map bouwt het platform alleen zichzelf.
  - Op dfc haalt `server/inhoud.sh` de hoofdtak op. Daarna bouwt hij het image van het werk opnieuw en herstart hij Dagster.
  - Dat gebeurt bij elke installatie, en als iemand met *platform bedienen* in het portaal op **Bijwerken vanaf de hoofdtak** klikt (systemd `df-inhoud`).
- **Standaard Forgejo op het platform**, op `git.<domein>`. Inloggen gaat via Keycloak; een account ontstaat bij de eerste keer inloggen. Alles is privé.
  - `server/git.sh` richt de organisatie `gemeente` in, met de repository `inhoud` (gevuld uit het sjabloon) en het team `ontwikkelaars`.
  - Het portaal houdt dat team bij uit het recht *Ontwikkelen*.
  - De hoofdtak is beschermd: wijzigen kan alleen via een pull request, met een goedkeuring van een ander.
  - **De controle** draait op een eigen runner. Die gebruikt het image van een werkplek en is net zo afgeschermd: een eigen intern netwerk, naar buiten alleen via de uitgang, geen Docker en geen opslag. Hij draait immers code uit een pull request.
- **GitHub of Bitbucket kan ook.** In het portaal (Werkplaatsen → Repository van de gemeente, recht *instellingen beheren*) kies je de aanbieder, het adres, de hoofdtak en een token.
  - Het token wordt versleuteld bewaard (AES-GCM, met een sleutel uit `ADMIN_SECRET`). Het gaat nooit naar de browser of in de audit.
  - Voor de server schrijft het portaal `compose/inhoud/repo.json` en het token (alleen leesbaar voor het portaal en root).
- **Het portaal werkt met de repository van de gemeente.**
  - Ontwikkelen toont de pull requests van die repository, met de uitkomst van de controle.
  - *Nieuw dataproduct* zet zijn bestanden in `dbt/models/dataproduct/` in een eigen tak, en opent daar een pull request.
  - Naar de repository van het platform gaat niets meer.
- **De Werkplaats** zet beide repositories naast elkaar in één venster: `~/gemeente` (de eigen inhoud, daar werk je) en `~/datafundament` (het platform). De uitgang laat ook `git.<domein>` en Bitbucket door.

## Gevolgen

- Gemeenten delen het platform, niet hun eigen keuzes. Een goed voorbeeld kan alsnog als pull request naar Digitaal Gemeengoed, bewust en zonder gegevens van de gemeente.
- Er komen twee onderdelen bij op dfc: Forgejo (met een eigen database) en de runner.
- Eigen ingestiebronnen in Python staan nog in het platform. Bestanden aanleveren kan al via het portaal (DF-ADR-027). Eigen dlt-bronnen in de repository van de gemeente zijn een volgende stap.
- De controle in de repository van de gemeente gebruikt de hoofdtak van het platform. Wie een vaste versie wil, zet `PLATFORM_TAK` op een tag.
