# DF-ADR-025 — De herkomst van de data in het portaal

- **Status:** aanvaard
- **Datum:** 1 december 2026
- **Besloten door:** Erik Hoekstra, op voorstel van Claude

## Context

Gevraagd: het proces van brondata via ingestie en transformatie naar dataproduct inzichtelijk maken, met de scripts erbij, visueel en klikbaar. De pagina Datamodel toont de tabellen per laag (DF-ADR-021), maar niet hoe ze tot stand komen.

## Besluit

- **Een tab Herkomst op de pagina Datamodel.** Een schema in vijf kolommen: bron, ruwe laag (alles), ruwe laag (stand), uniforme laag, dataproduct. Geodata van PDOK en CBS staat bij de stand. Tabellen van één bron in één laag vormen samen één stap. Een model van dbt is een eigen stap.
- **De stappen en lijnen komen uit Dagster:** de assets en hun afhankelijkheden, dus wat er echt draait. Een nieuwe bron of een nieuw model staat er vanzelf in.
- **Klik op een stap** en het pad ervoor en erna licht op. Onder het schema verschijnt dan:
  - bij een bron: hoe die wordt ingelezen (database met CDC, API of bestand), de lagen met hun schrijfwijze, wat er met BSN's en namen gebeurt, en de code van de ingestie;
  - bij een laag: de tabellen met hun laatste bijwerking, en een knop naar de tab Tabellen;
  - bij een model: de SQL, de kolommen met labels en kwaliteitsregels, en "Openen in Query".
- **De uitleg komt uit de code zelf, niet uit een handboek.**
  - Voor de ingestie schrijft het werk bij het laden een beschrijving naast het manifest van dbt (`orkestratie/beschrijving.py`): bronnen, tabellen, lagen, pseudonimiseringsregels, CDC, de schema's in Dagster, en de broncode.
  - Voor de transformatie leest het portaal het manifest van dbt.
- Wie dataproducten mag bekijken, ziet de herkomst. In de code staan geen geheimen: die komen uit de omgeving.

## Gevolgen

- Wat het schema toont, loopt niet achter op de code. De beschrijving van de ingestie wordt bij elke start van het werk opnieuw geschreven, het manifest bij elke keten.
- De code is te lezen, niet te wijzigen. Wijzigen gaat via de repository.
