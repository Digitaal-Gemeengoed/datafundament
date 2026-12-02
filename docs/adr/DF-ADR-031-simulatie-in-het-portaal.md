# DF-ADR-031 — De simulatie volgen in het portaal

- **Status:** aanvaard
- **Datum:** 2 december 2026
- **Besloten door:** Erik Hoekstra, op voorstel van Claude

## Context

De simulatie (DF-ADR-014) draait op dfw. Of hij loopt en wat hij maakt, was alleen te zien met `sudo ./bron.sh simulatie-status` op die server. De vraag is dit in het portaal te volgen.

Het portaal staat op dfc en hoort niet in de bron te lezen. In het logboek van de simulatie staan bovendien BSN's van de verzonnen inwoners.

## Besluit

- **Een eigen rol `portaal_sim` op dfw, die alleen de functie `sim.stand()` mag aanroepen.**
  - De rol heeft geen rechten op tabellen. De functie draait als eigenaar en geeft alleen dit terug: tot waar de klok is, aantallen, gebeurtenissen per dag, en de laatste 50 regels van het logboek.
  - BSN's zijn in de regels van het logboek vervangen door puntjes. Uit de BRP, de meldingen, de zaken en het sociaal domein komen alleen tellingen.
  - Verbinden kan alleen vanaf dfc (pg_hba), met hoogstens 3 verbindingen en 15 seconden per vraag.
- **Een pagina Simulatie in het portaal** (menu Data, recht *platform bekijken*):
  - of de klok loopt; ruim twee uur achter betekent dat hij stilstaat;
  - de dag van het gesimuleerde jaar, het aantal synthetische inwoners en de laatste export van de belastingen;
  - een grafiek van de gebeurtenissen per dag over de laatste 30 dagen;
  - wat er sinds de start is gemaakt en wat er nu is: meldingen, zaken, bouwprojecten en lopende zaken in het sociaal domein;
  - de laatste gebeurtenissen.
- **Geen ingestie van het logboek in het lakehouse.** Het logboek beschrijft de simulatie en is geen brondata. Het hoort niet tussen de lagen.

## Gevolgen

- Op dfw: `sudo ./bron.sh start` maakt de rol en de functie. `sudo ./bron.sh sim-wachtwoord` toont het wachtwoord. Op dfc vraagt het installatiescript het één keer; het mag leeg blijven.
- Verandert er iets aan de simulatie, dan past `sim.stand()` mee aan, in `bron/sql/04-simulatie-stand.sql`.
