# DF-ADR-029 — Werkplekken beheren vanuit het portaal

- **Status:** aanvaard
- **Datum:** 2 december 2026
- **Besloten door:** Erik Hoekstra, op voorstel van Claude
- **Wijzigt:** DF-ADR-028 (werkplekken niet meer met de hand aanmaken)

## Context

In DF-ADR-028 kreeg iedereen met het recht *ontwikkelen* een werkplek, nadat de beheerder op de server `sudo ./server/werkplaats.sh` had gedraaid. De vraag is dit vanuit het portaal te doen, en daar ook te zien welke werkplekken in gebruik zijn en welke al 20 minuten stil liggen.

Een werkplek is een container. Wie containers kan maken, kan via Docker de hele server overnemen. Het portaal staat open naar internet en mag dat dus niet kunnen.

## Besluit

- **Het portaal legt vast wat er moet zijn; een beheerdienst op de server voert het uit.**
  - Het portaal schrijft `compose/poort/werkplekken-gewenst.txt` met per regel `e-mail aan|uit|weg`.
  - De beheerdienst is `server/werkplaats.sh --volg`, via systemd: `df-werkplaats.path` reageert op een wijziging en `df-werkplaats.timer` draait elke minuut.
  - De beheerdienst voert dat uit en schrijft `compose/poort/werkplekken-stand.json` terug: of de container draait, sinds wanneer, de laatste activiteit en het geheugen.
  - Hij leest alleen regels die precies kloppen, want hij draait als root.
  - Het portaal krijgt geen toegang tot Docker.
- **Aan, uit, weg.**
  - *Aan*: de werkplek draait.
  - *Uit*: de container wordt opgeruimd, maar de gegevens (het volume) blijven.
  - *Weg*: de container, het netwerk en de gegevens gaan weg. Het portaal vraagt daar eerst om bevestiging.
  - Alleen gestarte werkplekken staan in `compose.override.yml`, dus het installatiescript start nooit per ongeluk een gestopte werkplek.
  - Het netwerk per werkplek maakt de beheerdienst zelf. Caddy en de uitgang worden erop aangesloten voordat de werkplek start; zo hoeft Caddy niet opnieuw te worden gemaakt.
- **Nieuw recht *Werkplaatsen beheren*** (`werkplaatsen.beheren`, superadmin heeft het): de pagina Werkplaatsen.
  - Je ziet iedereen met het recht *ontwikkelen* en iedereen die een werkplek heeft.
  - Per persoon zie je de toestand (actief, inactief, gestopt, wordt gestart of gestopt), de laatste activiteit en het geheugen.
  - De beheerder kan een werkplek aanmaken, starten, stoppen en verwijderen. Alles komt in de audit.
- **Wie ontwikkelt, kan de eigen werkplek starten en stoppen** op de pagina Ontwikkelen.
- **Actief** betekent: verbonden in de laatste 20 minuten (`WERKPLAATS_INACTIEF_MIN`).
  - De maat is de hartslag van code-server. Die slaat elke minuut zolang er een verbinding open is, dus een open tabblad telt mee.
  - Toetsaanslagen meten kan alleen met een eigen extensie in de werkplek. Dat is meer dan nodig om het geheugen in de gaten te houden.
- **Grenzen.**
  - Er draaien hoogstens `WERKPLEKKEN_MAX` werkplekken tegelijk (in `compose/.env`, standaard 4).
  - Starten kan alleen bij een actief account met het recht *ontwikkelen*. Wie het recht verliest, wordt gestopt, maar de gegevens blijven.

## Gevolgen

- Werkplekken beheren gaat zonder de server op. `sudo ./server/werkplaats.sh` doet nog steeds alles in één keer: het image opnieuw bouwen, alles uitvoeren en de stand bijwerken. Dat is nodig na een nieuwe versie van het image.
- Een wijziging is binnen enkele seconden uitgevoerd. De stand loopt tot een minuut achter.
- Draait de beheerdienst niet, dan meldt het portaal na drie minuten dat de stand oud is.
- Inactieve werkplekken automatisch stoppen is een kleine volgende stap: de stand is er al.
