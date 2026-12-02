# DF-ADR-027 — Bronbestanden uploaden via het portaal

- **Status:** aanvaard
- **Datum:** 2 december 2026
- **Besloten door:** Erik Hoekstra, op voorstel van Claude

## Context

Een collega vroeg om meer bronbestanden via het portaal te kunnen aanleveren: losse lijsten en vaste aanleveringen, ook met persoonsgegevens. Voor het platform Digitaal Gemeengoed (repo `gemeenschap`, map `documenten/`) bestaat al een verkenner: een lichte Go-dienst met een register naast onveranderlijke objecten in Garage, versies, SHA-256 en een logboek.

## Besluit

- **Het ontwerp van die verkenner overnemen, in het portaal; de dienst zelf niet.** Het register naast de opslag, wat er wanneer door wie is aangeleverd (met SHA-256), en de bediening (links de bronnen, rechts de bestanden, slepen en neerzetten) komen terug. De Go-dienst zelf past niet, om drie redenen:
  - hij gaat uit van "geen persoonsgegevens";
  - zijn rechten komen uit Redmine;
  - hij kent geen koppeling met de ingestie.

  In het portaal gelden dezelfde login, dezelfde groepen en dezelfde audit als voor de rest.
- **Een bestandsbron beschrijft hoe een soort bestand gelezen wordt** (recht *bronnen beheren*):
  - naam (wordt de laag `ruw_<naam>`), titel en omschrijving;
  - formaat: CSV of Excel;
  - schrijfwijze: *vervangen* (de stand is het laatste bestand) of *aanvullen* (per sleutel de laatste regel);
  - de sleutel, de kolommen met een BSN, en de kolommen die er niet in gaan.
- **Uploaden** (recht *bronbestanden uploaden*):
  - Het portaal controleert vooraf het formaat. Bij CSV controleert het ook of de sleutel- en BSN-kolommen in de kop staan.
  - Het bestand gaat naar `landing/bestanden/<bron>/nieuw/<id>`, met grootte, SHA-256, wie en wanneer in het register.
  - Wat nog niet is ingelezen, kan worden teruggetrokken.
- **De bestanden staan in S3**: de bestaande landingsbucket in Garage, waar ook de belastingbestanden binnenkomen (DF-ADR-014). Het portaal krijgt een eigen sleutel met lezen en schrijven, alleen op `landing`. De handtekening (SigV4) zit in het portaal zelf en is getoetst tegen botocore.
- **Het werk maakt van elke beschreven bron vanzelf een stap in Dagster** (`ingestie/bestandsbronnen.py`).
  - Elke stap levert twee lagen: `ruw_<bron>` (elke regel uit elk bestand) en `ruw_<bron>_stand`.
  - Een BSN-kolom wordt bij het inlezen een pseudoniem (DF-ADR-015). Kolommen in "weg" gaan er niet in.
  - Na een geslaagde inlezing **wist het werk het ruwe bestand uit de landing**. In het lakehouse staat dan alleen het pseudoniem, en het register in het portaal blijft.
  - Een bestand dat niet klopt, krijgt status *fout* met de reden. Wie bronnen beheert, kan het na een aanpassing opnieuw laten inlezen.
- **Dagster herladen:** werk draait nu als `dagster code-server`, zodat het portaal de definities opnieuw kan laten laden zodra er een bron bij komt. Een herstart is niet nodig.

## Gevolgen

- Een nieuwe bron staat binnen een minuut in Dagster, onder Herkomst en (na het eerste bestand) in het Datamodel. Er een dataproduct van maken vraagt nog steeds een dbt-model.
- Alle waarden komen binnen als tekst, zoals bij de belastingen. dlt herkent datums en tijden. Bedragen met een komma en dergelijke worden in dbt uniform gemaakt.
- Het ruwe bestand met BSN's staat alleen in de landing tot het is ingelezen, meestal minder dan vijf minuten. Een bestand met een fout blijft staan tot iemand het terugtrekt of opnieuw laat inlezen.
- Er is bewust geen download van een geüpload bestand: het bevat mogelijk BSN's, en na het inlezen is het weg.
- De rechten *bronnen beheren* en *bronbestanden uploaden* zijn los te geven. Een aanleverende afdeling kan uploaden zonder de beschrijving te kunnen wijzigen.
