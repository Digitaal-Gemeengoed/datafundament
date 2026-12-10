# DF-ADR-033 — De kluis ontzegelt zichzelf na een herstart

- **Status:** aanvaard
- **Datum:** 10 december 2026
- **Besloten door:** Erik Hoekstra, op voorstel van Claude
- **Wijzigt:** DF-ADR-015 (ontzegelen met de hand)

## Context

De kluis (OpenBao op dfw, DF-ADR-015) werd met de hand ontzegeld. Na elke herstart van dfw, ook de automatische nachtelijke herstart na updates (`server/inrichten.sh`), bleef de kluis dicht. Alle laadstappen met BSN's (brp, woz, zaken) mislukten dan tot iemand `bron.sh kluis-ontzegel` deed. Dat gebeurde op 10 december 2026.

Voor bedrijfskritische toepassingen is dat niet werkbaar. De eis voor de PoC: een herstart van de kluis leidt in geen enkel geval tot handwerk.

Wat OpenBao biedt (Auto Unseal):

| Mechanisme | Waar zit de sleutel | Oordeel |
|---|---|---|
| PKCS#11 | Een HSM (bijvoorbeeld Nitrokey NetHSM, Securosys, Thales) | Doel voor productie; maar zwaar voor de PoC |
| Transit | Een tweede OpenBao | Verschuift het probleem: herstart die, dan kan de eerste niet bij zijn sleutel |
| Cloud-KMS | AWS, Azure, GCP, OCI, KMIP | Vraagt een afweging over soevereiniteit; geen KMS in de PoC |
| Static | Een vaste sleutel, uit een bestand of omgevingsvariabele | Licht, zonder afhankelijkheden; de sleutel staat bij de kluis |

## Besluit

- **De kluis gebruikt de static seal van OpenBao** (`seal "static"` in `bron/openbao/config.hcl`, sinds OpenBao 2.6 ingebouwd).
  - De sleutel (32 bytes, hex) staat als `KLUIS_ONTZEGELSLEUTEL` in `bron/.env` op dfw (root, 0600). `bron.sh` maakt hem; hij staat niet in git.
  - Compose geeft hem aan de container als `BAO_ONTZEGELSLEUTEL`.
- **Een bestaande kluis wordt eenmalig omgezet**: `sudo ./bron.sh kluis-automatisch` vraagt de oude ontzegelsleutel en doet `bao operator unseal -migrate`. De transitsleutel blijft dezelfde, dus de pseudoniemen ook. Het script herstart de kluis daarna en controleert dat hij vanzelf opengaat.
- **Een nieuwe kluis** wordt meteen zo ingericht. Er komt dan geen ontzegelsleutel maar een herstelsleutel. Die opent de kluis niet, maar is nodig voor beheer (een nieuw root-token).
- **Productie: een HSM via PKCS#11**, met 3 van 5 herstelsleutels en de kluis als cluster van drie nodes (Raft), zodat een herstart van één node de ingestie niet stillegt.

## Gevolgen

- Een herstart van dfw of van de kluis vraagt geen handwerk meer. De nachtelijke herstart na updates blijft aan.
- **De kluis beschermt niet meer tegen wie root heeft op dfw.** De sleutel staat naast de versleutelde gegevens. Wie alleen het volume `baodata` heeft (bijvoorbeeld uit een back-up), kan er niets mee zonder `.env`. Dat was met de hand ontzegelen al grotendeels zo: wie root heeft op een draaiende, ontzegelde kluis, kan ook veel.
- **De scheiding uit DF-ADR-015 blijft**: de sleutel voor de HMAC staat op dfw, de koppeling pseudoniem ↔ HMAC op dfc. Geen van beide servers heeft alles.
- **De sleutel uit `.env` moet ook buiten de server bewaard worden.** Zonder hem is de kluis verloren, en daarmee de reeks pseudoniemen: nieuwe ladingen krijgen dan andere pseudoniemen dan de oude.
- Roteren kan met `previous_key` en een nieuw `current_key_id`; voor de PoC is dat niet uitgewerkt.
- Is de kluis toch dicht, dan zeggen de ingestie en het portaal nu: kijk met `sudo ./bron.sh kluis-status` op dfw.
