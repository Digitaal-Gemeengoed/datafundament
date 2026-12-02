"""Bestandsbronnen: bronbestanden die iemand in het portaal uploadt (DF-ADR-027).

Het portaal legt per bron vast hoe het bestand gelezen wordt en zet de bestanden
in de landingsbucket:

  landing/bestanden/<bron>/bron.json          de beschrijving (zie hieronder)
  landing/bestanden/<bron>/nieuw/<id>.<ext>    een aangeleverd bestand (CSV of Excel)
  landing/bestanden/<bron>/status/<id>.json    door het werk: ingelezen of fout

De beschrijving: {"naam", "titel", "omschrijving", "formaat": "csv"|"xlsx",
"schrijfwijze": "vervangen"|"aanvullen", "sleutel": [kolom...], "bsn": [kolom...],
"weg": [kolom...]}. Kolomnamen zoals in de kop, klein en met _ (zie kolom()).

Twee lagen, zoals bij elke bron:
  ruw_<bron>         elke regel uit elk bestand, met het id van het bestand erbij
  ruw_<bron>_stand   'vervangen': de inhoud van het laatste bestand;
                     'aanvullen': per sleutel de laatst aangeleverde regel

Een BSN-kolom wordt bij het inlezen een pseudoniem (`bsn` → `pseudoniem`, anders
`<kolom>` → `<kolom>_pseudoniem`), kolommen in "weg" gaan er niet in. Na een
geslaagde inlezing wist het werk het ruwe bestand: in de landing staat een BSN
niet langer dan nodig. Een bestand dat niet klopt (kolommen ontbreken), krijgt
status "fout" en blijft staan tot iemand het opnieuw aanbiedt of verwijdert.
"""

import csv
import io
import json
import os
import re
from datetime import datetime, timezone

import dlt

from ingestie import landing

MAP = "landing/bestanden"
NAAM = re.compile(r"^[a-z][a-z0-9_]{1,29}$")


def kolom(kop):
    return landing.kolom(str(kop if kop is not None else ""))


def _fs():
    fs, _ = landing.bestandssysteem()
    basis = MAP if not os.environ.get("LANDING_MAP") else os.path.join(os.environ["LANDING_MAP"], "bestanden")
    return fs, basis


def definities():
    """Alle beschreven bestandsbronnen. Leeg als de landing (nog) niet bereikbaar is."""
    try:
        fs, basis = _fs()
        paden = fs.glob(f"{basis}/*/bron.json")
    except Exception:  # pylint: disable=broad-except  # geen landing: dan geen bestandsbronnen
        return []
    uit = []
    for p in sorted(paden):
        try:
            with fs.open(p, "rb") as f:
                d = json.load(f)
        except (OSError, ValueError):
            continue
        if NAAM.match(d.get("naam", "")) and d["naam"] == p.rstrip("/").split("/")[-2]:
            uit.append(d)
    return uit


def lagen(d):
    return [f"ruw_{d['naam']}", f"ruw_{d['naam']}_stand"]


def bestaat(laag, naam):
    """Staat de tabel al in de catalogus? Bij twijfel ja (dan meldt het portaal een echt gat)."""
    try:
        from pyiceberg.catalog import load_catalog  # pylint: disable=import-outside-toplevel
        return load_catalog("default").table_exists((laag, naam))
    except Exception:  # pylint: disable=broad-except
        return True


def nieuwe_bestanden(fs, basis, naam):
    """(id, pad) van de aangeleverde bestanden zonder status, oudste eerst."""
    try:
        nieuw = fs.ls(f"{basis}/{naam}/nieuw", detail=True, refresh=True)
    except FileNotFoundError:
        return []
    try:
        klaar = {os.path.basename(p).removesuffix(".json") for p in fs.ls(f"{basis}/{naam}/status", detail=False, refresh=True)}
    except FileNotFoundError:
        klaar = set()
    rijen = []
    for x in nieuw:
        pad = x["name"] if isinstance(x, dict) else x
        bestand = os.path.basename(pad)
        id_ = bestand.split(".")[0]
        if id_ not in klaar and bestand.lower().endswith((".csv", ".xlsx")):
            rijen.append((x.get("LastModified") or x.get("mtime") or "", id_, pad))
    return [(i, p) for _, i, p in sorted(rijen, key=lambda r: (str(r[0]), r[1]))]


def lees(fs, pad):
    """De regels van een CSV- of Excel-bestand, als dicts met genormaliseerde kolomnamen (alles tekst)."""
    with fs.open(pad, "rb") as f:
        data = f.read()
    if pad.lower().endswith(".xlsx"):
        from openpyxl import load_workbook  # pylint: disable=import-outside-toplevel
        blad = load_workbook(io.BytesIO(data), read_only=True, data_only=True).worksheets[0]
        regels = blad.iter_rows(values_only=True)
        kop = [kolom(k) for k in next(regels, [])]
        for r in regels:
            if r is None or all(v is None or str(v).strip() == "" for v in r):
                continue
            yield {k: (None if v is None else v.isoformat() if hasattr(v, "isoformat") else str(v))
                   for k, v in zip(kop, r) if k}
        return
    tekst = data.decode("utf-8-sig")
    eerste = tekst.split("\n", 1)[0]
    teken = max([";", ",", "\t", "|"], key=eerste.count)
    for regel in csv.DictReader(io.StringIO(tekst, newline=""), delimiter=teken):
        yield {kolom(k): v for k, v in regel.items() if k}


def controleer(d, kop):
    """Ontbrekende kolommen ten opzichte van de beschrijving; leeg als het klopt."""
    nodig = list(d.get("sleutel", [])) + list(d.get("bsn", []))
    return [k for k in nodig if k not in kop]


def pseudoniemnaam(k):
    return "pseudoniem" if k == "bsn" else f"{k}_pseudoniem"


def bewerk(d, rij, kluis):
    for k in d.get("weg", []):
        rij.pop(k, None)
    for k in d.get("bsn", []):
        waarde = rij.pop(k, None)
        rij[pseudoniemnaam(k)] = kluis.pseudoniem(waarde) if kluis is not None else None
    return rij


def schrijf_status(fs, basis, naam, id_, **status):
    status["op"] = datetime.now(timezone.utc).isoformat()
    if os.environ.get("LANDING_MAP"):  # lokaal; in S3 bestaan mappen niet
        os.makedirs(f"{basis}/{naam}/status", exist_ok=True)
    with fs.open(f"{basis}/{naam}/status/{id_}.json", "wb") as f:
        f.write(json.dumps(status, ensure_ascii=False).encode())


def laad(d, kluis=None):
    """Leest de nieuwe bestanden van één bron in beide lagen. Geeft (rijen per laag, verslag)."""
    from ingestie import bronnen, pseudoniem  # pylint: disable=import-outside-toplevel
    naam = d["naam"]
    fs, basis = _fs()
    bestanden = nieuwe_bestanden(fs, basis, naam)
    if not bestanden:
        return {laag: 0 for laag in lagen(d)}, {"bestanden": 0, "fout": 0}
    if d.get("bsn") and kluis is None:
        kluis = pseudoniem.Kluis()

    goed, fout = [], []
    regels_per_bestand = {}
    for id_, pad in bestanden:
        try:
            regels = list(lees(fs, pad))
        except Exception as e:  # pylint: disable=broad-except  # een onleesbaar bestand stopt de rest niet
            fout.append((id_, f"Het bestand is niet te lezen: {e}"))
            continue
        kop = set(regels[0]) if regels else set()
        mist = controleer(d, kop)
        if not regels:
            fout.append((id_, "Het bestand bevat geen regels."))
        elif mist:
            fout.append((id_, f"Kolommen ontbreken: {', '.join(mist)}."))
        else:
            regels_per_bestand[id_] = regels
            goed.append(id_)

    sleutel = [kolom(k) for k in d.get("sleutel", [])]
    aangeleverd = datetime.now(timezone.utc).isoformat()

    def regels(stand):
        laatste = {}
        ids = goed[-1:] if stand and d.get("schrijfwijze") == "vervangen" else goed
        for id_ in ids:
            for r in regels_per_bestand[id_]:
                rij = bewerk(d, dict(r), kluis)
                rij["bestand"] = id_
                rij["aangeleverd_op"] = aangeleverd
                if stand and sleutel and d.get("schrijfwijze") != "vervangen":
                    laatste[tuple(rij.get(k) for k in sleutel)] = rij
                else:
                    yield rij
        yield from laatste.values()

    rijen = {}
    if goed:
        for laag, stand in zip(lagen(d), (False, True)):
            if stand:
                wijze = "replace" if d.get("schrijfwijze") == "vervangen" or not sleutel \
                    else {"disposition": "merge", "strategy": "upsert"}
            else:
                wijze = "append"
            res = dlt.resource(regels(stand), name=naam, write_disposition=wijze,
                               primary_key=sleutel if (stand and sleutel and wijze != "replace") else None)
            pijp = bronnen.pijplijn(naam, laag)
            pijp.run(res, table_format="iceberg").raise_on_failed_jobs()
            norm = pijp.last_trace.last_normalize_info
            rijen[laag] = (norm.row_counts if norm else {}).get(naam, 0)
    else:
        rijen = {laag: 0 for laag in lagen(d)}

    # Pas als beide lagen gelukt zijn: status, en het ruwe bestand weg.
    for id_ in goed:
        schrijf_status(fs, basis, naam, id_, status="ingelezen", rijen=len(regels_per_bestand[id_]), gewist=True)
        pad = dict(bestanden)[id_]
        fs.rm(pad)
    for id_, melding in fout:
        schrijf_status(fs, basis, naam, id_, status="fout", fout=melding, gewist=False)
    return rijen, {"bestanden": len(goed), "fout": len(fout)}
