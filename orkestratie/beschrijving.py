"""Hoe de ingestie werkt, als JSON voor het portaal (pagina Datamodel → Herkomst).

Uit de code zelf, niet met de hand bijgehouden: per bron de tabellen, de lagen
en hun schrijfwijze, wat er met BSN's en namen gebeurt (DF-ADR-015), of CDC aan
staat, de schema's in Dagster, en de broncode van de ingestie. Het werk schrijft
dit bij het laden van de code naast het manifest van dbt; het portaal leest het
daar (alleen lezen).
"""

import json
import os
from pathlib import Path

from ingestie import bestandsbronnen, bronnen, landing, pseudoniem

CODE = Path(__file__).resolve().parent.parent
BESTANDEN = ["ingestie/bestandsbronnen.py", "ingestie/bronnen.py", "ingestie/pseudoniem.py", "ingestie/cdc.py", "ingestie/landing.py",
             "ingestie/zaken_api.py", "ingestie/pdok.py", "ingestie/iceberg_upsert.py", "orkestratie/definitions.py"]
PER_SOORT = {"database": ["ingestie/bronnen.py", "ingestie/cdc.py", "ingestie/pseudoniem.py", "ingestie/iceberg_upsert.py"],
             "api": ["ingestie/zaken_api.py", "ingestie/bronnen.py", "ingestie/pseudoniem.py", "ingestie/iceberg_upsert.py"],
             "bestand": ["ingestie/landing.py", "ingestie/bronnen.py", "ingestie/pseudoniem.py", "ingestie/iceberg_upsert.py"]}


def _privacy(bron):
    uit = {}
    r = pseudoniem.REGELS.get(bron) or {}
    for tabel, regel in r.items():
        if not regel:
            continue
        uit[tabel] = {
            "pseudoniem_voor": {k: v for k, v in regel.get("bsn", {}).items()},
            "genest": list(regel["genest"]) if "genest" in regel else None,
            "weg": list(regel.get("weg", [])),
            "persoonsgebonden": bool(regel.get("persoonsgebonden")),
        }
    return uit


def beschrijving(schemas):
    uit = {"bronnen": {}, "schemas": schemas, "bestanden": {}}
    for b, info in bronnen.BRONNEN.items():
        soort = info.get("soort", "database")
        lagen = {}
        for laag, wijze in bronnen.lagen(b).items():
            lagen[laag] = "append" if wijze == "append" else "upsert"
        uit["bronnen"][b] = {
            "omschrijving": info["omschrijving"],
            "soort": soort,
            "tabellen": list(info["tabellen"]),
            "vervangen": list(info.get("vervangen", {})),
            "lagen": lagen,
            "cdc": bronnen.cdc_aan(b),
            "privacy": _privacy(b),
            "code": PER_SOORT[soort],
            # Waar de bestanden van deze bron in de landingsbucket staan (voor de verkenner in het portaal).
            "landing": (landing.MAP.removeprefix("landing/") + "/") if soort == "bestand" else None,
        }
    uit["bronnen"]["pdok"] = {
        "omschrijving": "geodata van PDOK: de Locatieserver (adres naar punt en buurt) en CBS Wijken en Buurten 2025",
        "soort": "api", "tabellen": ["adres_locatie", "cbs_buurten"], "vervangen": [],
        "lagen": {"ruw_pdok": "upsert"}, "cdc": False, "privacy": {}, "code": ["ingestie/pdok.py"],
    }
    for d in bestandsbronnen.definities():
        uit["bronnen"][d["naam"]] = {
            "omschrijving": d.get("omschrijving") or d.get("titel") or d["naam"],
            "soort": "upload",
            "tabellen": [d["naam"]], "vervangen": [],
            "lagen": {f"ruw_{d['naam']}": "append",
                      f"ruw_{d['naam']}_stand": "vervangen" if d.get("schrijfwijze") == "vervangen" else "upsert"},
            "cdc": False,
            "privacy": ({d["naam"]: {"pseudoniem_voor": {k: bestandsbronnen.pseudoniemnaam(k) for k in d.get("bsn", [])},
                                     "genest": None, "weg": list(d.get("weg", [])), "persoonsgebonden": False}}
                        if d.get("bsn") or d.get("weg") else {}),
            "code": ["ingestie/bestandsbronnen.py", "ingestie/pseudoniem.py"],
            "landing": f"bestanden/{d['naam']}/",
        }
    for pad in BESTANDEN:
        p = CODE / pad
        if p.exists():
            uit["bestanden"][pad] = p.read_text(encoding="utf-8")
    return uit


def schrijf(schemas, doel=None):
    """Atomair naar <DBT_UIT>/ingestie.json. Mislukt het, dan draait Dagster gewoon door."""
    try:
        doel = Path(doel or os.environ.get("DBT_UIT", "/var/lib/dbt")) / "ingestie.json"
        doel.parent.mkdir(parents=True, exist_ok=True)
        tijdelijk = doel.with_name(".ingestie.json")
        tijdelijk.write_text(json.dumps(beschrijving(schemas), ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tijdelijk, doel)
        return doel
    except OSError:
        return None
