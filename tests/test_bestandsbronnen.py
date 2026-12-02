"""Bestandsbronnen inlezen (DF-ADR-027), van begin tot eind op een lokale map.

Geen platform nodig: de landing is een map (LANDING_MAP), de kluis gebruikt een
testgeheim, dlt schrijft Iceberg naar een lokale map.
"""

import json
import os

import duckdb
import pytest


@pytest.fixture()
def omgeving(tmp_path, monkeypatch):
    monkeypatch.setenv("LANDING_MAP", str(tmp_path / "landing"))
    monkeypatch.setenv("KLUIS_GEHEIM", "test")
    monkeypatch.setenv("DESTINATION__FILESYSTEM__BUCKET_URL", f"file://{tmp_path / 'lakehouse'}")
    monkeypatch.setenv("DLT_DATA_DIR", str(tmp_path / "dlt"))
    monkeypatch.setenv("RUNTIME__LOG_LEVEL", "WARNING")
    return tmp_path


def bron(tmp_path, naam, beschrijving, bestanden):
    map_ = tmp_path / "landing" / "bestanden" / naam
    (map_ / "nieuw").mkdir(parents=True)
    (map_ / "bron.json").write_text(json.dumps({"naam": naam, **beschrijving}))
    for bestandsnaam, inhoud in bestanden.items():
        (map_ / "nieuw" / bestandsnaam).write_text(inhoud)
    return map_


def lees(tmp_path, laag):
    paden = [str(p) for p in (tmp_path / "lakehouse" / laag).rglob("*.parquet")]
    return duckdb.sql(f"SELECT * EXCLUDE (_dlt_load_id, _dlt_id) FROM read_parquet({paden!r}, union_by_name=true)").fetchall() if paden else []


def test_bsn_wordt_pseudoniem_en_naam_gaat_eruit(omgeving):
    from ingestie import bestandsbronnen as b
    map_ = bron(omgeving, "mantelzorg",
                {"titel": "Mantelzorg", "formaat": "csv", "schrijfwijze": "aanvullen", "sleutel": ["id"], "bsn": ["bsn"], "weg": ["naam"]},
                {"a.csv": "ID;BSN;Naam;Wijk\n1;999993653;Jan;Noord\n2;999990019;Piet;Zuid\n",
                 "b.csv": "ID;Wijk\n1;Oost\n"})
    (d,) = b.definities()
    rijen, verslag = b.laad(d)
    assert verslag == {"bestanden": 1, "fout": 1}
    assert rijen["ruw_mantelzorg"] == 2

    status = {p.stem: json.loads(p.read_text()) for p in (map_ / "status").iterdir()}
    assert status["a"]["status"] == "ingelezen" and status["a"]["gewist"] is True
    assert status["b"]["status"] == "fout" and "bsn" in status["b"]["fout"]
    # Het ingelezen bestand is weg uit de landing; het foute blijft staan.
    assert sorted(os.listdir(map_ / "nieuw")) == ["b.csv"]

    stand = lees(omgeving, "ruw_mantelzorg_stand")
    kolommen = duckdb.sql(f"DESCRIBE SELECT * FROM read_parquet({[str(p) for p in (omgeving / 'lakehouse' / 'ruw_mantelzorg_stand').rglob('*.parquet')]!r})").fetchall()
    namen = {k[0] for k in kolommen}
    assert "bsn" not in namen and "naam" not in namen and "pseudoniem" in namen
    assert len(stand) == 2
    assert all("999993653" not in str(r) for r in stand)


def test_niets_nieuw_is_niets_te_doen(omgeving):
    from ingestie import bestandsbronnen as b
    bron(omgeving, "leeg", {"titel": "Leeg", "formaat": "csv", "schrijfwijze": "vervangen"}, {})
    (d,) = b.definities()
    assert b.laad(d) == ({"ruw_leeg": 0, "ruw_leeg_stand": 0}, {"bestanden": 0, "fout": 0})
