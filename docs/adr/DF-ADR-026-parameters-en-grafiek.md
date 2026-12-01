# DF-ADR-026 — Parameters en een grafiek bij een query

- **Status:** aanvaard
- **Datum:** 1 december 2026
- **Besloten door:** Erik Hoekstra, op voorstel van Claude

## Context

Gevraagd: invoervelden voor dataproducten die een parameter nodig hebben, en een grafiekgenerator bij de uitkomst, bijvoorbeeld met D3.js.

## Besluit

- **`:naam` in de SQL wordt een invoerveld** op de pagina Query, met een type: tekst, getal, datum, tijdstip of ja/nee.
  - Het portaal zet de waarde als letterlijke waarde in de SQL, per type gecontroleerd. Een getal moet een getal zijn, een datum een datum. Tekst komt tussen aanhalingstekens, met elke `'` verdubbeld. Zo kan een waarde nooit zelf SQL worden.
  - Onder Datavragen staat de query zoals hij echt liep, met de waarden erin.
  - Een leeg veld wordt NULL van het juiste type. Zo werkt een optioneel filter als `(:buurt IS NULL OR buurtcode = :buurt)`.
- **Parameters per dataproduct staan in dbt**, in `meta.parameters` van het model: naam, kolom, type, verplicht, vergelijking (`=`, `>=`, ...), keuzes en omschrijving. Wie in Mijn data of bij "Zo vraag je het op" een dataproduct kiest, krijgt een query met die filters en de velden erbij, met keuzelijst en uitleg. Als eerste voorbeelden:
  - het persoonsdossier: pseudoniem (verplicht), domein en vanaf-datum;
  - testpersonen per buurt: gemeente en minimaal aantal.
- **Een tab Grafiek bij de uitkomst, met Observable Plot** (ISC, van de makers van D3). Je kiest:
  - de soort: staaf, lijn, punt of vlak;
  - x en y;
  - samenvatten per x: som, gemiddelde of aantal;
  - kleur per kolom.

  De pagina doet een eerste voorstel op basis van de kolomtypen. Downloaden kan als SVG of PNG. Plot wordt pas geladen als iemand de grafiek opent.
- **Niet D3 zelf:** dat is een bouwdoos, waarin elke grafiek code is. Plot geeft goede grafieken uit een paar keuzes.
- **Niet Superset of Metabase:** dat is een extra onderdeel met eigen logins, waarbuiten de rechten per kolom en de logging per persoon vallen.

## Gevolgen

- De CSP van het portaal blijft streng. Plot zet een eigen `<style>` in de grafiek. Die haalt het portaal weg voordat de grafiek op de pagina komt, en dezelfde regels staan in `stijl.css`.
- Een opzoekveld BSN → pseudoniem bij het persoonsdossier komt er niet zonder een doel (DF-ADR-023).
- Een kaart bij tabellen met een geometrie kan later, met dezelfde aanpak.
