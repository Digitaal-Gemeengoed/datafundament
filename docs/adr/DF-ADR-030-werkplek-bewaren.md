# DF-ADR-030 — De staat van een werkplek bewaren bij stoppen

- **Status:** aanvaard
- **Datum:** 2 december 2026
- **Besloten door:** Erik Hoekstra, op voorstel van Claude

## Context

Een werkplek stoppen moet geheugen vrijmaken (DF-ADR-029), maar mag geen werk kosten. Na opnieuw starten moet de ontwikkelaar verder kunnen waar hij was.

## Besluit

- **Alles wat bewaard moet blijven, staat in de thuismap** `/home/ontwikkelaar`. Dat is een eigen Docker-volume per werkplek, op de schijf van de server. Stoppen verwijdert alleen de container; het volume blijft, tot iemand de werkplek *verwijdert*. Bij starten krijgt de nieuwe container hetzelfde volume.
- **Wat er in de thuismap staat:**
  - de repo met alle takken, commits en niet-gecommitte wijzigingen;
  - de testdata, de `target/` van dbt en Python-pakketten die met `pip install --user` zijn geïnstalleerd;
  - de instellingen, extensies en sneltoetsen van VS Code;
  - de staat van de editor: open bestanden, tabbladen, cursorposities en de indeling;
  - de geschiedenis van de terminal.
- **Niets onopgeslagen.**
  - VS Code slaat een bestand een seconde na een wijziging op (`files.autoSave`). Dat wordt aangevuld bij elke start; wat de ontwikkelaar zelf anders heeft ingesteld, blijft staan.
  - De terminal schrijft zijn geschiedenis na elk commando weg, niet pas bij afsluiten.
- **Netjes stoppen.** De werkplek draait met een init-proces (`init: true`) en krijgt 30 seconden om te stoppen. code-server kan zo zijn staat wegschrijven voordat de container weggaat.
- **Wat niet terugkomt:** lopende processen. Een draaiende `dbt build` of Dagster stopt, en open terminals beginnen opnieuw, al blijft hun geschiedenis bewaard. Een proces bevriezen en later hervatten (een checkpoint) kan Docker alleen experimenteel; dat is te broos voor deze PoC.

## Gevolgen

- Stoppen kost niets. Er is daarom geen bezwaar om stille werkplekken automatisch te stoppen.
- Het volume staat op de server, niet in Garage. Een back-up van de server neemt het mee. Zonder back-up geldt: wat niet naar GitHub is gepusht, kan bij verlies van de server weg zijn.
