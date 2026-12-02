# DF-ADR-028 — Ontwikkelen, testen en uitrollen van ingestie en transformatie

- **Status:** aanvaard; gewijzigd door DF-ADR-032 (voorstellen gaan naar de repository van de gemeente, niet naar die van het platform)
- **Datum:** 2 december 2026
- **Besloten door:** Erik Hoekstra, op voorstel van Claude

## Context

Na de bronbestanden is de vraag hoe data engineers zelf ingestie- en transformatiescripts ontwikkelen, testen en uitrollen, en of zij eigen dataproducten kunnen bouwen. De talen liggen vast: **Python met dlt** voor ingestie, **SQL met dbt** voor transformatie, en Dagster voor de orkestratie. Er was nog geen controle bij een pull request en geen ontwikkelomgeving.

## Besluit

- **Alles gaat via Git.** Een wijziging is een pull request; niemand schrijft rechtstreeks naar main, ook het portaal niet. Uitrollen blijft `sudo git pull` plus het installatiescript.
- **Controle bij elke pull request** (GitHub Actions, `.github/workflows/controle.yml`):
  - Python compileren, pytest, de Dagster-definities importeren;
  - `dbt build --target ci` op **testdata** (`transformatie/ci/testdata.py`): een DuckDB-bestand als lakehouse en een PostGIS-dienst als dwh. Er gaat geen echte data naar GitHub;
  - het portaal bouwen en testen.
- **Lokaal ontwikkelen met een devcontainer** (`.devcontainer/`), met `./ontwikkel.sh` voor testdata, bouwen, bekijken en testen.
- **De Werkplaats**: VS Code in de browser (code-server, open source), per ontwikkelaar een eigen container op `werkplaats.<domein>`:
  - toegang via Keycloak met een eigen poort (oauth2-proxy). De lijst komt uit het portaal: wie het recht *ontwikkelen* expliciet via een groep heeft. Superadmin geeft dit recht níet vanzelf;
  - elke werkplek zit in een eigen intern netwerk. Naar buiten alleen via een filterende proxy: GitHub, PyPI, Open VSX, DuckDB-extensies, Trino en Keycloak. Geen toegang tot de database, Garage, de kluis of Lakekeeper; echte data lezen gaat via Trino met de eigen rechten;
  - begrensd op 3 GB geheugen en 2 cpu's; geen Docker-socket, geen extra rechten;
  - de beheerder maakt de werkplekken aan met `sudo ./server/werkplaats.sh`.
- **Portaalpagina Ontwikkelen**: de Werkplaats openen, openstaande pull requests met de uitkomst van de controle, en een assistent **Nieuw dataproduct**:
  - kies een basis uit de uniforme laag of een bestaand dataproduct, de kolommen, een filter en eventueel tellen per kolom;
  - het portaal schrijft de SQL en een YAML met omschrijving, privacylabels en een test. Een label uit de basis kan niet worden weggenomen;
  - met een token voor GitHub (`GITHUB_PORTAAL_TOKEN`, alleen rechten op deze repo: contents en pull requests) wordt het een concept-pull request op een eigen tak; zonder token toont het portaal de bestanden om zelf in te zetten.
- **Vier ogen**: een tweede persoon keurt de pull request goed voordat hij wordt samengevoegd. Na uitrollen staat het dataproduct onder Dataproducten en loopt toegang via de gewone aanvraag (DF-ADR-024).

## Gevolgen

- Data engineers kunnen zelf ingestie, modellen en dataproducten bouwen, zonder dat de platformbeheerder ertussen zit, en zonder bij de opslag te kunnen.
- Elke werkplek kost geheugen. Voor een team van meer dan een paar mensen: de Werkplaats op een eigen VPS.
- Uitrollen is nog handwerk. Automatisch uitrollen na samenvoegen is een volgende stap.
