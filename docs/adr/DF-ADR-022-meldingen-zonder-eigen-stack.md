# DF-ADR-022 — Meldingen vanuit het portaal, zonder eigen monitoringstack

- **Status:** aanvaard
- **Datum:** 30 november 2026
- **Besloten door:** Erik Hoekstra, op voorstel van Claude

## Context

Een keten die vastliep, bleef een uur onopgemerkt. In die tijd stonden alle ingesties in de rij. Er was geen enkele melding: alleen wie het platformscherm opende, zag het. De vraag kwam of alerting een complete ELK-stack vraagt.

## Besluit

- **Het portaal bewaakt het platform zelf.** Het weet al wat er op het platformscherm staat: de onderdelen, de runs in Dagster en de versheid van de lagen. Elke minuut maakt het daar meldingen van:
  - een **mislukte run**: meteen, en één keer;
  - een **run die veel langer loopt dan normaal**: ingestie 20 minuten, keten 45, metadata 60;
  - **runs die langer dan een half uur in de rij wachten**;
  - een **onderdeel dat niet antwoordt**;
  - een **laag die niet wordt bijgewerkt of tabellen mist**.

  Op de laatste vier reageert het portaal pas als ze twee keer achter elkaar mis zijn: een herstart van een minuut geeft geen mail.
- **Eén mail als het begint, één als het over is,** met alles van die ronde in één mail. De mail gaat via de mailserver die het portaal al gebruikt.
- **Ontvangers:** wie het nieuwe recht `platform.meldingen` heeft ("meldingen per mail ontvangen"), en de superadmins. *Aangescherpt in DF-ADR-034: alleen wie dat recht heeft én bij het account de alertmails aan heeft staan.*
- **De meldingen staan ook op het platformscherm:** wat open staat, en wat de laatste tijd misging.
- **Geen ELK, Prometheus of Grafana.** Die zijn er om logs te doorzoeken en grafieken te maken. Voor deze vijf signalen zijn ze niet nodig, en ze vragen zelf beheer, geheugen en opslag.

## Gevolgen

- Het portaal bewaakt, dus als het portaal zelf niet draait, komt er geen mail. Een kleine externe controle op `https://admin.<domein>/` vangt dat op: een gratis uptime-dienst, of Uptime Kuma op een andere server.
- Datakwaliteit (tests van dbt) meldt OpenMetadata zelf. Dat stel je daar in, met dezelfde mailserver.
- Moeten logs centraal en lang bewaard worden, bijvoorbeeld voor de BIO, dan sturen we ze naar de SIEM van de gemeente. Een eigen ELK naast het platform zetten we daar niet voor neer.
