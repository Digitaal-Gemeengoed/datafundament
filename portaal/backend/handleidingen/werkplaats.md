# Werkplaats — handleiding

## In het kort

De Werkplaats geeft elke data engineer een eigen VS Code in de browser, op `werkplaats.{{domein}}`. Daarin bouw je ingestie (Python met dlt) en transformatie (SQL met dbt) op testdata. Niets gaat rechtstreeks live: elke wijziging is een pull request die een tweede persoon goedkeurt. Wat de gemeente zelf bouwt, staat in een eigen, privé repository (standaard Forgejo op `git.{{domein}}`); het platform zelf blijft in de openbare repository van Digitaal Gemeengoed.

| Wie | Doet |
| --- | --- |
| Beheerder (recht *Werkplaatsen beheren*) | Geeft toegang, maakt werkplekken aan, start, stopt en verwijdert ze, en zet samengevoegde wijzigingen op het platform |
| Data engineer (recht *Ontwikkelen*) | Bouwt en test in de eigen werkplek, opent pull requests, start en stopt de eigen werkplek |
| Reviewer | Keurt een pull request goed; bij persoonsgegevens iemand die op privacy let |

## Voor de beheerder

### Eenmalig inrichten

1. Laat de DNS-namen `werkplaats.{{domein}}` en `git.{{domein}}` naar dfc wijzen, net als de andere namen.
2. Draai op dfc het installatiescript: `cd /opt/datafundament && sudo git pull && sudo ./server/installeer-platform.sh`. Dat bouwt het image van de werkplek, zet de inlog-URL in Keycloak, installeert de beheerdiensten en richt Forgejo in met de repository `gemeente/inhoud`.
3. Optioneel, in `compose/.env` op dfc (daarna het installatiescript opnieuw):
    - `WERKPLEKKEN_MAX=4`: hoeveel werkplekken er tegelijk aan mogen staan (elk tot 3 GB geheugen);
    - `WERKPLAATS_INACTIEF_MIN=20`: na hoeveel minuten zonder verbinding een werkplek inactief heet.

### Iemand toegang geven

1. Zet de persoon in het portaal (Groepen) in een groep met het recht **Ontwikkelen**. Superadmin geeft dit recht niet vanzelf.
2. Ga naar **Werkplaatsen** en kies **Aanmaken** bij die persoon. De eerste start duurt enkele minuten.
3. Laat de persoon één keer inloggen op `git.{{domein}}` (via Keycloak). Het portaal zet hem daarna vanzelf in het team ontwikkelaars, met schrijfrecht op `gemeente/inhoud`. Staat de eigen inhoud op GitHub of Bitbucket, geef hem daar toegang.

### Werkplekken beheren

Op de pagina **Werkplaatsen** zie je per persoon de toestand, de laatste activiteit en het geheugen. De pagina ververst elke 30 seconden.

| Toestand | Betekenis | Wat je kunt doen |
| --- | --- | --- |
| actief | Verbonden in de laatste 20 minuten; een open tabblad telt mee | Stoppen |
| inactief | Draait, maar al langer dan 20 minuten geen verbinding | Stoppen, om geheugen vrij te maken |
| gestopt | Geen container; de gegevens staan bewaard | Starten |
| wordt gestart / gestopt | De beheerdienst is ermee bezig | Even wachten |
| wacht: maximum bereikt | Er staan al `WERKPLEKKEN_MAX` werkplekken aan | Een andere stoppen |

**Stoppen** kost niets: alles in de werkplek blijft bewaard en is er weer na starten. **Verwijderen** gooit ook de gegevens weg; werk dat niet naar de repository is gepusht, is dan weg. Alles komt in de audit.

### Repository van de gemeente

Wat de gemeente zelf bouwt (dataproducten, eigen modellen, testdata) staat in een eigen, privé repository, niet in die van het platform. Standaard is dat `gemeente/inhoud` in Forgejo op `git.{{domein}}`. De hoofdtak is beschermd: wijzigen kan alleen via een pull request met een goedkeuring van een ander.

Onderaan de pagina **Werkplaatsen** staat het paneel *Repository van de gemeente*:

- **Bewerken** (recht *instellingen beheren*): kies Forgejo, GitHub of Bitbucket, het adres, de hoofdtak en een token. Het token wordt versleuteld bewaard en nooit getoond. Geef het alleen lezen en schrijven op de inhoud en op pull requests.
- **Verbinding testen**: kijkt of de repository bereikbaar is en de hoofdtak bestaat.
- **Bijwerken vanaf de hoofdtak** (recht *platform bedienen*): haalt de hoofdtak op dfc op, bouwt het werk opnieuw en herstart Dagster. Lopende runs worden afgebroken. De uitkomst staat in het paneel, bij *Op het platform*.
- **Terug naar Forgejo op het platform**: als je eerder een andere repository had gekozen.

### Uitrollen

Er zijn twee soorten wijzigingen. **De eigen inhoud** (een samengevoegde pull request in de repository van de gemeente) zet je op het platform met *Bijwerken vanaf de hoofdtak*, of op dfc met `sudo ./server/inhoud.sh`. **Het platform zelf** (een nieuwe versie van Digitaal Gemeengoed) haal je op met `cd /opt/datafundament && sudo git pull && sudo ./server/installeer-platform.sh`. Is er daarbij iets in de map `werkplaats/` veranderd, draai dan ook `sudo ./server/werkplaats.sh`: dat bouwt het image opnieuw en start de werkplekken die aan staan opnieuw.

### Als er iets misgaat

| Wat je ziet | Wat je doet |
| --- | --- |
| Het portaal meldt dat de stand oud is | De beheerdienst draait niet: `sudo systemctl status df-werkplaats.timer`; logboek met `sudo journalctl -u df-werkplaats` |
| Een werkplek blijft op *wordt gestart* | `sudo journalctl -u df-werkplaats -n 50`; vaak is het image er nog niet: `sudo ./server/werkplaats.sh` |
| Iemand krijgt “Je hebt nog geen werkplek” | Maak hem aan op de pagina Werkplaatsen |
| Iemand komt niet langs de inlog | Controleer het recht Ontwikkelen en of het account actief is; de lijst wordt binnen 30 seconden bijgewerkt |
| De server raakt vol met geheugen | Stop inactieve werkplekken, of verlaag `WERKPLEKKEN_MAX` |
| Bijwerken vanaf de hoofdtak mislukt | De reden staat in het paneel; het logboek met `sudo journalctl -u df-inhoud`. Vaak een fout in een model, die de controle bij de pull request ook had moeten vinden |
| De controle in Forgejo start niet | Kijk of de runner draait: `sudo docker compose logs forgejo-runner`; opnieuw inrichten met `sudo ./server/git.sh` |

Er is nog geen back-up van de werkplekken. Vraag data engineers vaak te pushen.

## Voor de data engineer

### Je werkplek openen

Ga in het portaal naar **Ontwikkelen** en kies **Open je werkplek**. Je logt in via Keycloak, net als in het portaal. Staat je werkplek uit, kies dan **Starten** en wacht een halve minuut. Heb je nog geen werkplek, vraag de beheerder er een aan te maken.

De werkplek opent twee mappen naast elkaar: **Gemeente** (`~/gemeente`, de eigen inhoud; daar werk je) en **Platform** (`~/datafundament`, van Digitaal Gemeengoed). Python, dlt, dbt, Dagster en testdata in DuckDB zijn er al, net als de extensies voor Python, dbt en YAML. De eerste keer moet je de repository van de gemeente zelf ophalen met een token; in `~/gemeente/LEESMIJ.txt` staat hoe.

### Werken met ./ontwikkel.sh

Alles draait op testdata, nooit op het platform. Open een terminal (menu Terminal → New Terminal) en ga naar het platform met `cd ~/datafundament`: daar bouwt `./ontwikkel.sh` het platform én de eigen inhoud.

| Opdracht | Wat het doet |
| --- | --- |
| `./ontwikkel.sh testdata` | Maakt de testdata (opnieuw): die van het platform en `testdata.sql` van de gemeente |
| `./ontwikkel.sh model NAAM` | Bouwt één model met zijn tests |
| `./ontwikkel.sh bekijk NAAM` | Toont de eerste 20 rijen van een model |
| `./ontwikkel.sh bouw` | Bouwt alle modellen op de testdata |
| `./ontwikkel.sh test` | Draait de tests van de ingestie (pytest) |
| `./ontwikkel.sh alles` | Doet wat de controle bij een pull request ook doet |
| `./ontwikkel.sh dagster` | Start Dagster in je werkplek, om de keten te bekijken |

Echte data bekijk je in het portaal onder **Query**, met je eigen rechten. Daar zie je ook welke kolommen een tabel echt heeft: `DESCRIBE lakehouse.<schema>.<tabel>`.

### Van idee tot productie

1. Maak in `~/gemeente` een eigen tak: `git switch -c dataproduct/<naam>`.
2. Zet het model in `dbt/models/dataproduct/` (SQL en YAML met tests en labels), en breid `testdata.sql` uit zodat het iets te doen heeft. Verwijs naar het platform met `ref()` en `source()`.
3. Draai in `~/datafundament` `./ontwikkel.sh alles`. Als dat slaagt, slaagt de controle meestal ook.
4. Commit en push in `~/gemeente`: `git push -u origin dataproduct/<naam>`.
5. Open in Forgejo (of GitHub of Bitbucket) een pull request. De controle draait vanzelf; de uitkomst zie je ook in het portaal onder Ontwikkelen.
6. Een tweede persoon keurt goed en voegt samen. De beheerder zet het op het platform met *Bijwerken vanaf de hoofdtak*; daarna staat het dataproduct onder Dataproducten.

**Een token om te pushen.** Log één keer in op `git.{{domein}}` (via Keycloak) en maak onder *Instellingen → Toepassingen* een token met lezen en schrijven op repositories. Laat Git het onthouden met `git config --global credential.helper store`; het staat dan in je werkplek, niet op het platform. Git vraagt bij de eerste keer om je gebruikersnaam en, als wachtwoord, het token. Staat de eigen inhoud op GitHub of Bitbucket, maak het token daar.

**Zonder code.** Voor een eenvoudig dataproduct (kolommen kiezen, filteren, tellen per kolom) is er de assistent **Nieuw dataproduct** onder Ontwikkelen. Die schrijft de SQL en de YAML en opent een pull request in de repository van de gemeente; je kunt ze daarna in de werkplek verder aanpassen.

### Stoppen en weer verder

Stop je werkplek als je klaar bent; dat maakt geheugen vrij op de server. Na stoppen en starten komt terug: de repositories met niet-gecommit werk, je open bestanden en tabbladen, instellingen en extensies, met `pip install --user` geïnstalleerde pakketten, en de geschiedenis van de terminal. Wat niet terugkomt: programma's die nog draaiden, zoals `dbt build` of Dagster. Een werkplek die 20 minuten stil ligt, kan de beheerder stoppen.

VS Code slaat een bestand een seconde na elke wijziging op. Push toch vaak: er is nog geen back-up van de werkplekken.

## Spelregels

- **Geen echte data in de repository of de testdata.** Testdata is verzonnen; echte data blijft op het platform.
- **Label wat tot een persoon kan leiden.** Een kolom met persoonsgegevens krijgt `config: {meta: {privacy: persoonsgegeven}}`, gegevens uit het sociaal domein `bijzonder`. Een label uit de basis neem je nooit weg.
- **Tel liever dan dat je personen toont.** Een dataproduct met aantallen is voor veel meer mensen bruikbaar dan een met rijen per persoon.
- **Vier ogen.** Je voegt je eigen pull request niet zelf samen. Gaat het om persoonsgegevens, laat dan iemand meekijken die op privacy let.

## Veelgestelde vragen

**Waarom kan ik niet bij de database of de opslag?** Een werkplek draait jouw code op de server van het platform. Daarom bereikt hij alleen Forgejo, GitHub, Bitbucket, PyPI, Open VSX, DuckDB-extensies, Trino en Keycloak. Echte data lees je via Trino, met je eigen rechten.

**Een pakket installeren?** `pip install --user <pakket>` werkt, en blijft bewaard. Moet het pakket ook op het platform draaien, dan is dat een wijziging aan het platform zelf: een pull request naar Digitaal Gemeengoed, voor alle gemeenten.

**Mijn pull request faalt in de controle.** Draai `./ontwikkel.sh alles` in je werkplek; dat doet hetzelfde, zonder PostGIS. De foutmelding staat bij de pull request: in Forgejo onder *Actions*, op GitHub onder *Checks*, in Bitbucket onder *Pipelines*.

**Ik zie mijn dataproduct niet onder Dataproducten.** Het staat er pas nadat de beheerder het op het platform heeft gezet. Toegang vraag je daarna aan zoals voor elk ander dataproduct.

**Waar staan de besluiten?** In `docs/adr/` van het platform: DF-ADR-028 (ontwikkelen, testen en uitrollen), 029 (werkplekken beheren), 030 (staat bewaren bij stoppen) en 032 (eigen inhoud in een eigen repository).
