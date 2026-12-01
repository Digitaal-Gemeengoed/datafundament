# DF-ADR-024 — SQL uitvoeren in het portaal, namens wie is ingelogd

- **Status:** aanvaard
- **Datum:** 1 december 2026
- **Besloten door:** Erik Hoekstra, op voorstel van Claude

## Context

SQL draaien kon alleen met een programma op de eigen computer (DBeaver, de CLI). De web-UI van Trino toont lopende queries, maar heeft geen editor. Gevraagd: een eenvoudige querypagina in het portaal, en CloudBeaver als dat Keycloak ondersteunt.

## Besluit

- **Een pagina Query in het portaal** (menu Data), voor wie dataproducten mag bekijken. SQL invoeren, uitvoeren, de uitkomst als tabel en als CSV.
- **De query loopt op naam van de persoon.** Het portaal meldt zich bij Trino als de dienstgebruiker `portaal` en geeft de persoon mee (X-Trino-User). Trino past diens eigen regels toe, dus dezelfde tabellen en gemaskeerde kolommen als in DBeaver. De query komt op diens naam onder Datavragen (DF-ADR-016).
- **Wie het portaal mag vertegenwoordigen, staat in de regels die het portaal schrijft** (impersonation in Trino): alle actieve accounts, niet het hoofdaccount. Niemand anders mag namens een ander. `portaal` leest zelf niets.
- **Grenzen:** alleen lezen (Trino staat schrijven niet toe), hoogstens 1000 rijen en 2 minuten, één query tegelijk per persoon. Daarboven breekt het portaal de query in Trino af. Voor meer is er DBeaver of de CLI.
- **Mijn data:** naast de editor staan de tabellen die je mag lezen, met hun kolommen en wat voor jou gemaskeerd is. De tabellen en kolommen komen van Trino zelf (information_schema, als jij), de maskers uit dezelfde regels die het portaal aan Trino geeft. Een klik zet een eerste query klaar.
- **Bij een toegekende aanvraag "Zo vraag je het op":** de naam in Trino, de kolommen, een eerste query en een link naar de pagina Query.
- **Mail bij aanvraag en besluit.** Een nieuwe aanvraag gaat naar wie mag beoordelen, behalve de aanvrager en de leden van de groep (die mogen het toch niet). Het besluit gaat naar de aanvrager en, bij een groep, naar de leden. In de mail staan alleen het dataproduct, voor wie en een link. Doel en grondslag blijven in het portaal.
- **Geen CloudBeaver.** Inloggen via OpenID Connect of Keycloak zit alleen in de Enterprise-editie. De Community Edition kent alleen inloggen via een kop van een reverse proxy. Dan logt iemand wel in via Keycloak, maar verbindt CloudBeaver met Trino als één gedeelde gebruiker. Rechten per kolom en vastleggen per persoon (DF-ADR-016, -017) zouden dan niet meer werken.

## Gevolgen

- Het portaal kan namens iedereen queries uitvoeren. Wie het portaal overneemt, kan dus alles lezen waar iemand recht op heeft. Dat kon die al: het portaal schrijft de regels van Trino.
- Het wachtwoord van `portaal` staat in `compose/.env` (TRINO_PORTAAL_WACHTWOORD) en, als bcrypt, in het wachtwoordbestand van Trino.
- Het portaal spreekt Trino aan via het openbare adres, zoals OpenMetadata, want een wachtwoord vraagt HTTPS.
