# De twee servers inrichten, stap voor stap

Dit is de basis: bijwerken, beheerder, firewall, SSH dicht, Docker en een versleuteld netwerk tussen de twee servers. Daarna komt de software (compose), in een volgende stap. Reken op een uur, waarvan veel wachten.

De werkwijze en de scripts komen uit [`oa-uitrol`](https://github.com/Digitaal-Gemeengoed/oa-uitrol/blob/main/server/INRICHTING.md), aangepast voor twee servers (DF-ADR-009).

| Server | Rol | Publiek adres | Privénetwerk | WireGuard | Open op internet |
|---|---|---|---|---|---|
| **dfc** (Datafundament Core, Cloud VPS 12) | platform: het lakehouse, Caddy | 207.180.253.52 | 10.0.24.2 | 10.67.0.1 | SSH, HTTP, HTTPS |
| **dfw** (Cloud VPS 6) | bron: PostgreSQL met de testdata van VrijBRP | 164.68.127.248 | 10.0.24.1 | 10.67.0.2 | alleen SSH |

WireGuard loopt over het privénetwerk van de provider. Het privénetwerk is afgeschermd maar niet versleuteld; WireGuard versleutelt en laat alleen de andere server toe. De WireGuard-poort gaat niet open op internet. Het netwerk 10.67.0.0/24 is bewust anders dan dat van de Office Assistent (10.66.0.0/24).

## 0. Wat je klaar moet hebben

- De **root-wachtwoorden** van dfc en dfw (uit de mail van de provider).
- Je **SSH-sleutel**. Heb je er nog geen, zie stap 1 van de inrichting in `oa-uitrol`.
- Een **wachtwoordmanager**, voor het sudo-wachtwoord van `beheer`.
- **Kladblok**, voor de twee koppelregels.

Beide servers draaien Ubuntu 24.04.

## 1. Inloggen en de repo ophalen (op beide servers)

```
ssh root@207.180.253.52        # dfc
ssh root@164.68.127.248        # dfw
```

Dan op elke server:

```
git clone https://github.com/Digitaal-Gemeengoed/datafundament /opt/datafundament
```

> Zolang de scripts nog niet op `main` staan, gebruik je de branch:
> `git clone --branch server-inrichting https://github.com/Digitaal-Gemeengoed/datafundament /opt/datafundament`
>
> Wordt de repo privé, dan heeft de server een *deploy key* nodig om te kunnen ophalen. Dat komt bij de uitrol (de server haalt zelf op uit GitHub).

## 2. De basis (op beide servers, als root)

```
/opt/datafundament/server/inrichten.sh
```

- Op **dfc** kies je **1** (platform), op **dfw** **2** (bron).
- Het script vraagt een wachtwoord voor de gebruiker `beheer` (voor `sudo`). Bewaar het in je wachtwoordmanager.
- Aan het eind staat een **koppelregel** (`DF-KOPPEL …`). Kopieer die van elke server naar Kladblok. Er staat geen geheim in, alleen de publieke WireGuard-sleutel.

Wat het script doet: alles bijwerken; de gebruiker `beheer` met je SSH-sleutel; de firewall (op dfc SSH, HTTP en HTTPS; op dfw alleen SSH); fail2ban; strengere netwerkinstellingen; dagelijkse beveiligingsupdates met zo nodig een herstart om 04:30; 4 GB wisselgeheugen; Docker met een filter op containerpoorten; een WireGuard-sleutel.

## 3. SSH dichtzetten (op beide servers)

Log in een **nieuw venster** in als `beheer`:

```
ssh beheer@207.180.253.52      # of 164.68.127.248
sudo /opt/datafundament/server/ssh-afsluiten.sh
```

Het script controleert eerst dat je met je sleutel bent ingelogd; zo kun je jezelf niet buitensluiten. Test daarna in nog een venster dat `ssh beheer@…` werkt en `ssh root@…` geweigerd wordt. Meldt het script een nieuwe kernel: `sudo reboot`.

## 4. Koppelen (op beide servers)

Op **dfc**:

```
sudo /opt/datafundament/server/koppelen.sh
```

Plak de koppelregel van **dfw**.

Op **dfw**:

```
sudo /opt/datafundament/server/koppelen.sh
```

Plak de koppelregel van **dfc**. Na de tweede server melden beide dat de ander bereikbaar is.

## 5. Controleren (op beide servers)

```
sudo /opt/datafundament/server/controleer.sh
```

Dit loopt SSH, firewall, WireGuard, de verbinding met de andere server, Docker en het poortfilter na. Het verandert niets.

## 6. De bron starten (op dfw)

```
cd /opt/datafundament/bron
sudo ./bron.sh start
sudo ./bron.sh laden
sudo ./bron.sh status
```

Zie [`bron/README.md`](../bron/README.md). De bron luistert alleen op 10.67.0.2 en laat alleen dfc toe.

## 7. Het platform installeren (op dfc)

Eerst de bron op dfw (stap 6). Dan op dfc:

```
sudo /opt/datafundament/server/installeer-platform.sh
```

Het script vraagt één keer het wachtwoord van `dlt_lezer` (op dfw: `sudo ./bron.sh dlt-wachtwoord`) en maakt alle andere geheimen zelf, in `compose/.env` (alleen leesbaar voor root). Daarna:

- haalt het de images op (vastgepinde versies) en bouwt de code;
- start PostgreSQL met PostGIS en Garage, en zet in Garage een eigen sleutel per onderdeel (Lakekeeper en de schrijvers lezen en schrijven, Trino leest alleen);
- richt Lakekeeper in, met het warehouse `datafundament` op Garage. Lakekeeper logt in via Keycloak en houdt de rechten bij in OpenFGA: dlt en dbt mogen schrijven, Trino alleen lezen (DF-ADR-019). Wie in het portaal het recht 'Dagster en catalogus bedienen' heeft, ziet er de metadata; een superadmin beheert het project (DF-ADR-020);
- start Trino, Dagster en Caddy.

Aan het eind toont het de adressen en het wachtwoord voor de websites. Opnieuw draaien kan altijd; geheimen en data blijven staan.

| Adres | Wat |
|---|---|
| `https://datafundament.haarlem.dev/` | startpagina |
| `https://dagster.datafundament.haarlem.dev/` | Dagster: de keten, runs en lineage |
| `https://catalogus.datafundament.haarlem.dev/ui/` | Lakekeeper: de Iceberg-catalogus (inloggen via Keycloak; de eerste beheerder is er beheerder) |
| `https://trino.datafundament.haarlem.dev/ui/` | Trino; JDBC `jdbc:trino://trino.datafundament.haarlem.dev:443?SSL=true` |

De ingestie van de bron draait elke 5 minuten.

## 8. De kluis, het portaal en Keycloak

Eerst op **dfw**: de kluis (OpenBao) starten en inrichten.

```
cd /opt/datafundament/bron
sudo ./bron.sh start               # poortfilter bijwerken, de kluis starten
sudo ./bron.sh kluis-inrichten     # één keer
sudo ./bron.sh publicaties         # de publicaties voor CDC, per tabel met kolommen (DF-ADR-006)
```

Neemt `start` de nieuwe instelling `max_replication_slots=20` niet over, herstart dan de database: `sudo docker compose up -d --force-recreate db`.

`kluis-inrichten` toont één keer vier dingen. Zet ze in je wachtwoordmanager, buiten de server:

- de **sleutel voor automatisch ontzegelen** (staat ook in `bron/.env`): na een herstart gaat de kluis daarmee vanzelf open (DF-ADR-033). Raakt hij kwijt, dan is de kluis kwijt;
- de **herstelsleutel**: die opent de kluis niet, maar is nodig voor beheer, zoals een nieuw root-token;
- een **token voor de ingestie**;
- een **token voor het portaal**.

Dan op **dfc**:

```
sudo /opt/datafundament/server/installeer-platform.sh
```

Het script:

- vraagt om de twee tokens van de kluis;
- maakt de databases voor Keycloak, het portaal en de kluis;
- start Keycloak en het portaal;
- draait bij de eerste keer `server/keycloak.sh`, dat vraagt of je een Keycloak-gebruiker voor jezelf wilt.

DNS: `admin.datafundament.haarlem.dev` en `id.datafundament.haarlem.dev` vallen onder het wildcard-record.

Daarna:

1. Het noodaccount instellen. Je krijgt het wachtwoord en het TOTP-geheim één keer te zien:
   ```
   sudo docker compose -f /opt/datafundament/compose/compose.yml run --rm portaal-migreer node backend/dist/cli.js nood-instellen
   ```
2. Inloggen op `https://admin.datafundament.haarlem.dev/emergency`.
3. Maak een groep met superadmin en een account met het e-mailadres van je Keycloak-gebruiker.
4. Daarna log je in via Keycloak.

**Eén keer bij de overstap naar pseudoniemen (DF-ADR-015).** De ruwe lagen van daarvoor bevatten BSN's en namen. Leeg ze; de ingestie laadt daarna alles opnieuw, gepseudonimiseerd. Dit gooit ook de replicatieslots weg; de ingestie maakt ze opnieuw en gaat dan verder met echte CDC:

```
sudo docker compose -f /opt/datafundament/compose/compose.yml exec werk python -m beheer.opnieuw_laden --ja
```

**Meldingen per mail (DF-ADR-022).** Het portaal mailt bij een mislukte of vastgelopen run, een lange rij, een onderdeel dat niet antwoordt of een laag die niet wordt bijgewerkt: één mail als het begint, één als het over is. De ontvangers zijn de superadmins en wie het recht "meldingen per mail ontvangen" heeft; geef dat recht in het portaal aan een groep, onder Groepen. De meldingen staan ook op het platformscherm. Of het portaal zelf draait, bewaakt het niet: zet daarvoor een externe controle op `https://admin.<domein>/`.

Hetzelfde voor één bron, als dlt de rijen weigert na een wijziging in het schema van die bron (bijvoorbeeld "Column 'id' is declared non-nullable but contains nulls"):

```
sudo docker compose -f /opt/datafundament/compose/compose.yml exec werk python -m beheer.opnieuw_laden --ja --bron belastingen
```

Het beheerscherm van Keycloak is van buiten dicht. Je bereikt het via een SSH-tunnel:

```
ssh -L 8088:127.0.0.1:8088 beheer@207.180.253.52
```

Ga daarna naar `http://localhost:8088/admin` (gebruiker `beheer`; het wachtwoord staat als `KC_BEHEERDER_WACHTWOORD` in `compose/.env`).

## Inloggen: uitnodigen, wachtwoord vergeten, authenticator kwijt

Met een mailserver regelt Keycloak dit zelf. Zet de gegevens onderaan in `compose/.env` op dfc:

```
SMTP_HOST=smtp.jouwprovider.nl
SMTP_POORT=587
SMTP_TLS=starttls            # bij poort 465: tls
SMTP_GEBRUIKER=...
SMTP_WACHTWOORD=...
SMTP_AFZENDER=Datafundament <noreply@haarlem.dev>
```

Draai daarna `sudo /opt/datafundament/server/installeer-platform.sh`. Het portaal en Keycloak gebruiken dan dezelfde mailserver.

- **Nieuw account in het portaal:** het portaal maakt ook het inlogaccount in Keycloak aan. Keycloak stuurt een mail met een link, drie dagen geldig. Daarmee kiest de gebruiker een wachtwoord en scant hij de QR-code voor zijn authenticator-app.
- **Op de pagina van een account**, onder *Inloggen (Keycloak)*, zie je of het wachtwoord en de app zijn ingesteld. Een beheerder kan daar Keycloak een mail laten sturen:
  - de uitnodiging opnieuw;
  - alleen een nieuw wachtwoord;
  - alleen een nieuwe koppeling van de app.

  Een nieuwe app komt naast de oude. De oude verwijdert de gebruiker zelf in zijn account. Stuur een herstel alleen als vaststaat dat de vraag van de gebruiker zelf komt.
- **Zelf herstellen:** op de inlogpagina van Keycloak staat *Wachtwoord vergeten?*. De link in de mail vraagt een nieuw wachtwoord en toont ook de QR-code opnieuw. Zo komt wie zijn app kwijt is weer binnen, maar alleen met toegang tot zijn eigen mailbox.

**Herstelcodes.** Na het koppelen van de app maakt iedereen twaalf herstelcodes aan. Bewaar ze buiten je telefoon: printen, of in een wachtwoordmanager. Ben je je app kwijt, kies dan bij het inloggen *Op een andere manier inloggen → Herstelcode*. Koppel daarna in je account (`https://id.datafundament.haarlem.dev/realms/datafundament/account`) een nieuwe app. Elke code werkt één keer.

**Dagster en de catalogus** gaan via de poort (DF-ADR-018). Inloggen gaat via Keycloak, en alleen met het recht *Dagster en catalogus bedienen* of superadmin. Het oude gedeelde wachtwoord van Caddy bestaat niet meer.

Zonder mailserver werkt geen van deze routes. Een nieuwe gebruiker krijgt dan van de beheerder een tijdelijk wachtwoord via `server/keycloak.sh`.

## 9. OpenMetadata

Het installatiescript zet OpenMetadata al neer, op `https://metadata.datafundament.haarlem.dev`. Het doet daarbij:

- eigen sleutels maken;
- de database aanmaken;
- `vm.max_map_count` zetten voor OpenSearch;
- de client in Keycloak aanmaken.

De beheerder ben jij: de Keycloak-gebruiker uit stap 8, met het deel vóór de @ als naam.

Eén keer, na je eerste inlog op OpenMetadata:

1. Ga naar Settings → Bots → **ingestion-bot** en kopieer het token.
2. Op dfc:
   ```
   sudo /opt/datafundament/server/metadata-token.sh
   ```

Daarna werkt Dagster OpenMetadata bij na elke geslaagde keten, hoogstens één keer per uur (job `metadata`). Bijgewerkt worden de catalogus uit Trino, de beschrijvingen, lineage en tests van dbt, en de jobs en runs uit Dagster. Wil je niet wachten, start de job dan zelf in Dagster.

Kom je bij de eerste inlog niet als beheerder binnen? Kijk dan of `OM_BEHEERDER` in `compose/.env` gelijk is aan het deel vóór de @ van je e-mailadres. Daarna: `sudo docker compose -f /opt/datafundament/compose/compose.yml up -d openmetadata`.

## 10. Trino via Keycloak

Ook dit zet het installatiescript neer:

- de client `df-trino` in Keycloak;
- het wachtwoord voor de dienst `openmetadata`;
- een leeg regelbestand: tot het portaal het vult, mag niemand iets.

Trino vraagt daarna geen wachtwoord van Caddy meer. Je logt in via Keycloak:

- **web-UI:** `https://trino.datafundament.haarlem.dev/ui/`
- **DBeaver of JDBC:** `jdbc:trino://trino.datafundament.haarlem.dev:443?SSL=true&externalAuthentication=true`. Bij het verbinden opent de browser.
- **In het portaal:** Data → Query (DF-ADR-024). Op jouw naam en met jouw rechten, hoogstens 1000 rijen.

### Bronbestanden aanleveren (DF-ADR-027)

Onder Data → Bronbestanden. Eerst beschrijft iemand met het recht *bronnen beheren* een bron: formaat, sleutel, BSN-kolommen en kolommen die er niet in gaan. Daarna kan iedereen met *bronbestanden uploaden* bestanden aanleveren. Binnen vijf minuten leest de ingestie ze in, in `ruw_<bron>` en `ruw_<bron>_stand`. Daarna wordt het bestand uit de landing gewist. De status staat bij het bestand: wacht, ingelezen (met het aantal rijen) of fout (met de reden).

Wie wat mag, regel je in het portaal:

- **Data-engineers:** een groep met het recht *Alle lagen via Trino*. Superadmin geeft dit recht niet vanzelf.
- **Anderen:** een toegangsaanvraag per dataproduct. Kolommen die in dbt als persoonsgegeven zijn gelabeld, zijn gemaskeerd, tenzij de beoordelaar *Met persoonsgegevens* aanvinkt.

Onder Toegang → Regels voor Trino zie je wat Trino nu krijgt.

## 11. Ontwikkelen en de Werkplaats

Zie DF-ADR-028 en DF-ADR-029. Wie scripts of dataproducten bouwt, krijgt het recht **ontwikkelen** via een groep (Groepen in het portaal; superadmin telt niet mee). De werkplek zelf maak je in het portaal onder **Werkplaatsen** (recht *Werkplaatsen beheren*). Daar zie je ook welke werkplekken actief zijn, welke al 20 minuten stil liggen, en hoeveel geheugen ze gebruiken.

De DNS-naam `werkplaats` moet naar de server wijzen, net als de andere namen. Het installatiescript zet de beheerdienst `df-werkplaats` aan; die voert uit wat het portaal vraagt. Controleren: `sudo systemctl status df-werkplaats.timer`, logboek: `sudo journalctl -u df-werkplaats`.

In `compose/.env`, optioneel:

- `WERKPLEKKEN_MAX=4`: hoeveel werkplekken er tegelijk aan mogen staan (elk tot 3 GB geheugen);
- `WERKPLAATS_INACTIEF_MIN=20`: na hoeveel minuten zonder verbinding een werkplek "inactief" heet.

Na een nieuwe versie van het image (map `werkplaats/`): `sudo ./server/werkplaats.sh`.

De eigen inhoud van de gemeente (dataproducten, eigen modellen, testdata) staat niet in deze repository maar in een eigen, privé repository (DF-ADR-032). Standaard is dat Forgejo op het platform: `https://git.<domein>/gemeente/inhoud`. Het installatiescript richt Forgejo in (`server/git.sh`); de DNS-naam `git` moet daarvoor naar dfc wijzen. Een andere repository (GitHub of Bitbucket) stel je in het portaal in, onder Werkplaatsen → Repository van de gemeente. Na het samenvoegen van een pull request zet je het op het platform met **Bijwerken vanaf de hoofdtak** (of `sudo ./server/inhoud.sh`).

Lokaal werken kan ook: open de repo in VS Code met de extensie Dev Containers, en gebruik `./ontwikkel.sh`.

## Daarna

- **DNS:** het domein is `datafundament.haarlem.dev`. Twee A-records, beide naar 207.180.253.52 (dfc):
  - `datafundament.haarlem.dev`
  - `*.datafundament.haarlem.dev`

  Caddy haalt per naam een certificaat op. De namen: `datafundament.` (startpagina, later het portaal), `dagster.`, `metadata.` (OpenMetadata), `catalogus.` (Lakekeeper), `trino.` en `id.` (Keycloak). dfw krijgt geen publieke naam.
- **Volgt:** zie de lijst 'nog niet gebouwd' in het opleveringsdocument.
