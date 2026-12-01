# DF-ADR-023 — Een persoonsdossier als dataproduct, zonder sociaal domein

- **Status:** voorgesteld. Voor nu in het platform als demonstratie; het besluit voor productie volgt (1 december 2026).
- **Datum:** 1 december 2026
- **Besloten door:** Erik Hoekstra, op voorstel van Claude

## Context

De vraag kwam of we het dossier van één persoon kunnen volgen: wat de gemeente over iemand weet, over de bronnen heen. Alle bronnen dragen hetzelfde pseudoniem (DF-ADR-015). Technisch is een dossier dus een join. De vraag is vooral hoe ver het mag gaan.

## Besluit

- **Een dataproduct `persoonsdossier`**, als tijdlijn met één rij per gebeurtenis:
  - BRP: geboorte, elk adres met begin en eind, overlijden;
  - WOZ: eigenaar of gebruiker van een object, en de vastgestelde waarden in die periode;
  - belastingen: de aanslagen;
  - meldingen openbare ruimte: de meldingen die de persoon zelf deed;
  - zaken: de zaken waarin de persoon betrokkene is.

  Kolommen: pseudoniem, domein, gebeurtenis, datum, datum_tot, omschrijving, bedrag, status en bronsleutel.
- **Een persoon volgen vraagt persoonsgegevens.** Pseudoniem, omschrijving en bronsleutel zijn gelabeld als persoonsgegeven. Wie een gewone toekenning heeft, ziet ze gemaskeerd en kan alleen tellen. Volgen kan alleen met een toekenning "met persoonsgegevens", via een aanvraag met vier ogen (DF-ADR-016, -017).
- **Het sociaal domein zit er niet in.** Wmo, jeugdhulp en Participatiewet zijn bijzondere persoonsgegevens (art. 9 AVG). Ze in één profiel naast belastingen en WOZ zetten is precies de koppeling die zonder een eigen doel en grondslag niet mag. Een dossier met sociaal domein wordt, als er een doel voor is, een eigen dataproduct met een eigen toekenning.
- **Alleen personen die in de BRP staan.** Na een verwijderverzoek is de persoon daar weg. Rijen in WOZ, belastingen, meldingen en zaken met zijn (vernietigde) pseudoniem komen dan niet terug in het dossier.
- **De verwijderjob haalt de persoon ook uit dataproducten** met een kolom pseudoniem, met de oude snapshots. Anders bleef hij tot de volgende keten, en via time travel daarna, te volgen.

## Gevolgen

- Volgen gaat op pseudoniem. Wie bij een burger aan de balie staat, heeft een BSN, geen pseudoniem. Een opzoekfunctie BSN → pseudoniem in het portaal, met elke opzoeking gelogd, is een logische volgende stap. Die bouwen we pas als er een doel is dat zo'n opzoeking rechtvaardigt.
- Een dossier is per definitie een profiel. Elke toekenning op dit dataproduct vraagt een doel en een grondslag. De beoordelaar in het portaal toetst daarop.
- Eigenaren en melders die niet in de BRP van de gemeente staan, hebben geen dossier.
- Iceberg houdt per keten een snapshot. Een vroegere stand van een dossier is daarmee op te vragen (time travel), tot het onderhoud oude snapshots opruimt.
