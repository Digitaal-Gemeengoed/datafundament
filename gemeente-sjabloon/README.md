# Eigen inhoud van de gemeente

Dit is de repository met wat de gemeente zelf bouwt op het Datafundament: eigen
dataproducten, eigen modellen in de uniforme laag, en de testdata daarvoor. Het platform
zelf staat in de repository van Digitaal Gemeengoed en is voor alle gemeenten
(DF-ADR-032). Deze repository is van de gemeente en staat niet openbaar.

## Opbouw

| Map of bestand | Wat erin hoort |
| --- | --- |
| `dbt/models/dataproduct/` | Dataproducten: SQL plus een YAML met omschrijving, privacylabels en tests |
| `dbt/models/uniform/` | Eigen modellen in de uniforme laag, als dataproducten die nodig hebben |
| `dbt/macros/`, `dbt/tests/` | Eigen macro's en tests voor dbt |
| `testdata.sql` | Verzonnen testdata in DuckDB-SQL, bovenop die van het platform |
| `ci/controle.sh` | De controle bij elke pull request |

De namen van modellen moeten anders zijn dan die van het platform. Verwijs naar het
platform met `{{ ref('persoon') }}`, `{{ ref('adres') }}` en `{{ source('ruw_mor_stand', 'melding') }}`;
zie `transformatie/models/` in de repository van het platform.

## Werkwijze

1. Werk in de Werkplaats (portaal → Ontwikkelen). Daar staat deze repository in `~/gemeente`
   en het platform in `~/datafundament`.
2. Maak een eigen tak, bouw en test met `./ontwikkel.sh` in `~/datafundament`.
3. Open een pull request. De controle draait `ci/controle.sh`: het platform ophalen, deze
   inhoud erin, testdata maken en `dbt build`.
4. Een tweede persoon keurt goed. Daarna zet de beheerder het op het platform met
   "Bijwerken vanaf main" in het portaal.

## Spelregels

- Geen echte data in deze repository; testdata is verzonnen.
- Een kolom die tot een persoon kan leiden, krijgt `config: {meta: {privacy: persoonsgegeven}}`;
  gegevens uit het sociaal domein `bijzonder`.
- Vier ogen: niemand voegt zijn eigen pull request samen.
