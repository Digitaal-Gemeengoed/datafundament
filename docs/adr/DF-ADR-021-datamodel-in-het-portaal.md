# DF-ADR-021 — Het datamodel in het portaal

- **Status:** aanvaard
- **Datum:** 30 november 2026
- **Besloten door:** Erik Hoekstra, op voorstel van Claude

## Context

De vraag kwam of de datastructuren van de tabellen en de bronnen ergens te zien zijn. OpenMetadata toont per tabel de kolommen en de lineage. Het toont niet hoe de tabellen naar elkaar verwijzen: een ER-diagram tekent OpenMetadata alleen uit sleutels in de database, en Iceberg-tabellen hebben die niet.

## Besluit

- Het portaal krijgt de pagina **Datamodel**, voor wie dataproducten mag bekijken. Per laag staat er een diagram met de tabellen, hun kolommen en de verwijzingen, en daaronder per tabel de kolommen met type, sleutel, label en omschrijving.
- **Lagen:** per bron de huidige stand (`ruw_<bron>_stand`, de vorm van het bronsysteem zonder namen en BSN's), de geodata, de uniforme laag en de dataproducten.
- **De kolommen komen uit Lakekeeper:** het huidige schema in Iceberg, dus wat er echt staat. Kolommen van dlt en CDC (`_dlt_*`, `_cdc_*`) zijn techniek en staan er niet bij.
- **Omschrijvingen, labels en sleutels komen uit dbt:** de modellen en bronnen in `transformatie/models/*.yml`, via het manifest.
- **Verwijzingen volgen uit afspraken over namen,** zodat een nieuwe bron zonder extra werk in het diagram staat:
  - `<tabel>_id` verwijst naar `<tabel>.id`;
  - `<tabel>_<sleutel>` verwijst naar `<tabel>.<sleutel>`, bijvoorbeeld `woonplaats_identificatie`;
  - een kolom met dezelfde naam als de sleutel van een andere tabel verwijst daarnaar, bijvoorbeeld `wozobjectnummer`;
  - in de BRP verwijst `pl_id` naar `persoonslijst.id`;
  - een pseudoniem verwijst naar de persoon in de BRP, over de bronnen heen;
  - een test `relationships` in dbt is ook een verwijzing.

  Wat niet uit de naam volgt, staat als `meta.verwijst_naar` of `meta.sleutel` bij de bron in `bronnen.yml`. Een voorbeeld is `hoofdadres_identificatie`, die naar `nummeraanduiding` verwijst.
- **Het diagram tekent het portaal zelf in SVG,** met klassen uit de eigen stylesheet. Een bibliotheek als Mermaid zet inline stijlen in de pagina, en die staat de Content-Security-Policy van het portaal niet toe. Die CSP verruimen we daarvoor niet.

## Gevolgen

- Het datamodel loopt niet achter op de code: kolommen komen uit de catalogus, uitleg uit dbt. Het portaal bewaart het tien minuten.
- Een verwijzing op naam is een afspraak, geen gecontroleerde sleutel. Waar het ertoe doet, hoort er ook een test `relationships` in dbt bij.
- Het dataproduct in PostGIS staat er niet apart in; het is dezelfde tabel als in het lakehouse.
