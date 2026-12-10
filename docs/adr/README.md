# Architectuurbesluiten (ADR's)

Elk besluit over de architectuur van het Datafundament staat hier in een eigen bestand. Het voorvoegsel **DF** voorkomt botsingen met de ADR's van de Office Assistent (OA), XENA en OpenDOP.

## Vorm

Elk ADR heeft:

- **Status:** *voorgesteld*, *aanvaard*, *vervangen door DF-ADR-xxx* of *vervallen*.
- **Datum** en **wie besliste**.
- **Context:** waarom er iets te beslissen viel.
- **Besluit:** wat we doen.
- **Gevolgen:** wat dat oplevert en wat het kost.
- **Overwogen:** de alternatieven, en waarom die het niet werden.

Een besluit wordt niet herschreven. Verandert het, dan komt er een nieuw ADR, en het oude krijgt de status *vervangen door*.

## Overzicht

| Nr | Besluit | Status |
|---|---|---|
| [001](DF-ADR-001-lichte-lakehouse-stack.md) | Een lichte lakehouse-stack zonder Spark | aanvaard |
| [002](DF-ADR-002-garage-als-s3-opslag.md) | Garage als S3-opslag, niet MinIO | aanvaard |
| [003](DF-ADR-003-lakekeeper-als-iceberg-catalogus.md) | Lakekeeper als Iceberg REST-catalogus | aanvaard |
| [004](DF-ADR-004-schrijfpad-naar-iceberg.md) | Schrijven naar Iceberg met dbt en DuckDB, met dbt-trino als terugval | aanvaard |
| [005](DF-ADR-005-historie-met-scd2.md) | Historie met SCD2, niet met time travel | aanvaard |
| [006](DF-ADR-006-cdc-in-de-poc.md) | CDC in de PoC alleen op een Postgres-bron | aanvaard |
| [007](DF-ADR-007-openmetadata-via-dagster.md) | OpenMetadata-ingestie als job in Dagster, zonder Airflow | aanvaard |
| [008](DF-ADR-008-trino-enige-voordeur.md) | Trino als enige voordeur; QGIS eerst testen | aanvaard, met open punt |
| [009](DF-ADR-009-twee-vps-platform-en-bron.md) | Twee VPS'en: platform en bron, verbonden via WireGuard | aanvaard |
| [010](DF-ADR-010-testdata.md) | Alleen test- en open data: VrijBRP, BAG, CBS | aanvaard |
| [011](DF-ADR-011-ai-als-versneller.md) | AI als versneller; het resultaat is gewone, leesbare code | aanvaard |
| [012](DF-ADR-012-identiteit-via-keycloak.md) | Identiteit via een eigen Keycloak | aanvaard |
| [013](DF-ADR-013-portaal-op-fundament-oa-beheer.md) | Een portaal op het fundament van oa-beheer | aanvaard |
| [014](DF-ADR-014-simulatie-en-drie-ingestiepatronen.md) | Een gesimuleerd jaar, en drie manieren waarop data binnenkomt | aanvaard |
| [015](DF-ADR-015-pseudonimisering-en-verwijderen.md) | Pseudoniemen bij de poort, een sleutelkluis, en verwijderen met crypto-shredding | aanvaard |
| [016](DF-ADR-016-elke-datavraag-vastleggen.md) | Elke datavraag vastleggen, door Trino zelf | aanvaard |
| [017](DF-ADR-017-trino-via-keycloak-met-kolomrechten.md) | Trino via Keycloak, met rechten per kolom uit het portaal | aanvaard |
| [018](DF-ADR-018-poort-voor-dagster-en-catalogus.md) | Een poort via Keycloak voor Dagster en de catalogus | aanvaard |
| [019](DF-ADR-019-lakekeeper-via-keycloak-met-openfga.md) | Lakekeeper via Keycloak, met rechten in OpenFGA | aanvaard |
| [020](DF-ADR-020-groepstoegang-en-rechten-in-lakekeeper.md) | Toegang tot data voor een groep, en rechten in Lakekeeper uit het portaal | aanvaard |
| [021](DF-ADR-021-datamodel-in-het-portaal.md) | Het datamodel in het portaal | aanvaard |
| [022](DF-ADR-022-meldingen-zonder-eigen-stack.md) | Meldingen vanuit het portaal, zonder eigen monitoringstack | aanvaard |
| [023](DF-ADR-023-persoonsdossier.md) | Een persoonsdossier als dataproduct, zonder sociaal domein | voorgesteld (demonstratie) |
| [024](DF-ADR-024-query-in-het-portaal.md) | SQL uitvoeren in het portaal, namens wie is ingelogd | aanvaard |
| [025](DF-ADR-025-herkomst-in-het-portaal.md) | De herkomst van de data in het portaal | aanvaard |
| [026](DF-ADR-026-parameters-en-grafiek.md) | Parameters en een grafiek bij een query | aanvaard |
| [027](DF-ADR-027-bronbestanden-uploaden.md) | Bronbestanden uploaden via het portaal | aanvaard |
| [028](DF-ADR-028-ontwikkelen-testen-uitrollen.md) | Ontwikkelen, testen en uitrollen | aanvaard |
| [029](DF-ADR-029-werkplekken-beheren.md) | Werkplekken beheren vanuit het portaal | aanvaard |
| [030](DF-ADR-030-werkplek-bewaren.md) | De staat van een werkplek bewaren bij stoppen | aanvaard |
| [031](DF-ADR-031-simulatie-in-het-portaal.md) | De simulatie volgen in het portaal | aanvaard |
| [032](DF-ADR-032-eigen-inhoud-in-eigen-repository.md) | Eigen inhoud van de gemeente in een eigen repository | aanvaard |
| [033](DF-ADR-033-kluis-automatisch-ontzegelen.md) | De kluis ontzegelt zichzelf na een herstart | aanvaard |
| [034](DF-ADR-034-alertmails-per-account.md) | Alertmails per account aanzetten | aanvaard |
