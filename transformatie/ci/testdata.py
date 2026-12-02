"""Testdata voor de controle bij een pull request (en lokaal in de devcontainer).

Maakt een DuckDB-bestand dat dbt als "lakehouse" koppelt: dezelfde schema's en
kolommen als de ruwe lagen in Iceberg, met een handvol regels die op elkaar
aansluiten (één persoon met een pseudoniem, een adres, een buurt, een WOZ-object,
een aanslag, een melding en een zaak). Geen echte gegevens: alles is verzonnen.

    python transformatie/ci/testdata.py [pad]     # standaard transformatie/ci/lakehouse.duckdb

Een nieuw model dat een nieuwe brontabel of kolom gebruikt? Zet die hier ook neer,
anders faalt de controle met "Table ... does not exist".
"""

import sys
from pathlib import Path

import duckdb

P1 = "11111111-1111-4111-8111-111111111111"
P2 = "22222222-2222-4222-8222-222222222222"

SQL = f"""
CREATE SCHEMA ruw_brp; CREATE SCHEMA ruw_brp_stand; CREATE SCHEMA ruw_pdok;
CREATE SCHEMA ruw_bag_stand; CREATE SCHEMA ruw_woz_stand; CREATE SCHEMA ruw_belastingen_stand;
CREATE SCHEMA ruw_mor_stand; CREATE SCHEMA ruw_zaken_stand;

-- BRP (stand)
CREATE TABLE ruw_brp_stand.persoonslijst AS SELECT * FROM (VALUES
  (1::BIGINT, '{P1}', 'basis'), (2::BIGINT, '{P2}', 'basis')) t(id, pseudoniem, testsets);
CREATE TABLE ruw_brp_stand.persoon AS SELECT * FROM (VALUES
  (1::BIGINT, '19800501', 'V', true), (2::BIGINT, '19420101', 'M', true)) t(pl_id, geboortedatum, geslachtsaanduiding, actueel);
CREATE TABLE ruw_brp_stand.codetabel AS SELECT * FROM (VALUES
  ('04.10', 'M', 'man'), ('04.10', 'V', 'vrouw'), ('09.10', '0392', 'Haarlem')) t(element, code, omschrijving);
CREATE TABLE ruw_brp_stand.overlijden AS SELECT * FROM (VALUES
  (2::BIGINT, '20240302', true)) t(pl_id, datum_overlijden, actueel);
CREATE TABLE ruw_brp_stand.verblijfplaats AS SELECT * FROM (VALUES
  (10::BIGINT, 1::BIGINT, 'Grote Markt', '2', '', '2011RD', 'Haarlem', true),
  (11::BIGINT, 2::BIGINT, 'Dorpsstraat', '5', 'A', '2011AB', 'Haarlem', true)
) t(id, pl_id, straatnaam, huisnummer, huisletter, postcode, woonplaatsnaam, actueel);

-- BRP (ruw, insert-only met CDC)
CREATE TABLE ruw_brp.verblijfplaats AS SELECT * FROM (VALUES
  (10::BIGINT, 1::BIGINT, 0, 0, true, false, 'Grote Markt', '2', '', '', '2011RD', 'Haarlem', '0392', '', '20150601', '20150601',
   TIMESTAMPTZ '2026-11-01 10:00:00+00', NULL::TIMESTAMPTZ, NULL::VARCHAR, NULL::BIGINT, '1764000000.1'),
  (11::BIGINT, 2::BIGINT, 0, 0, true, false, 'Dorpsstraat', '5', 'A', '', '2011AB', 'Haarlem', '0392', '', '20010101', '20010101',
   TIMESTAMPTZ '2026-11-01 10:00:00+00', NULL::TIMESTAMPTZ, NULL::VARCHAR, NULL::BIGINT, '1764000000.1')
) t(id, pl_id, stapel, volgnr, actueel, onjuist, straatnaam, huisnummer, huisletter, huisnummertoevoeging, postcode,
    woonplaatsnaam, gemeente_van_inschrijving, land_waarnaar_vertrokken, datum_aanvang_adreshouding, ingangsdatum_geldigheid,
    gewijzigd_op, _cdc_tijdstip, _cdc_bewerking, _cdc_lsn, _dlt_load_id);

-- Geodata
CREATE TABLE ruw_pdok.adres_locatie AS SELECT * FROM (VALUES
  ('2011RD|2|', true, 'Grote Markt 2, 2011RD Haarlem', '0392200000000001', 'BU03920000', 'Centrum', 'WK039200', 'GM0392', 'Haarlem', 'POINT(103900 488400)'),
  ('2011AB|5|A', true, 'Dorpsstraat 5A, 2011AB Haarlem', '0392200000000002', 'BU03920000', 'Centrum', 'WK039200', 'GM0392', 'Haarlem', 'POINT(103950 488450)')
) t(sleutel, gevonden, weergavenaam, nummeraanduiding_id, buurtcode, buurtnaam, wijkcode, gemeentecode, gemeentenaam, centroide_rd);
CREATE TABLE ruw_pdok.cbs_buurten AS SELECT * FROM (VALUES
  ('BU03920000', 'Centrum', 'WK039200', 'GM0392', 'Haarlem', 2500, 1400, 2025, 'EPSG:28992',
   '{{"type":"Polygon","coordinates":[[[103800,488300],[104000,488300],[104000,488500],[103800,488500],[103800,488300]]]}}'),
  ('BU03920001', 'Vijfhoek', 'WK039200', 'GM0392', 'Haarlem', -99997, 600, 2025, 'EPSG:28992',
   '{{"type":"Polygon","coordinates":[[[103600,488300],[103800,488300],[103800,488500],[103600,488500],[103600,488300]]]}}')
) t(buurtcode, buurtnaam, wijkcode, gemeentecode, gemeentenaam, aantal_inwoners, aantal_huishoudens, jaar, crs, geometrie_geojson);

-- BAG, WOZ, belastingen, meldingen, zaken
CREATE TABLE ruw_bag_stand.verblijfsobject AS SELECT * FROM (VALUES ('0392010000000001', '0392200000000001')) t(identificatie, hoofdadres_identificatie);
CREATE TABLE ruw_bag_stand.nummeraanduiding AS SELECT * FROM (VALUES
  ('0392200000000001', 2, NULL::VARCHAR, NULL::VARCHAR, '2011RD', '0392300000000001')) t(identificatie, huisnummer, huisletter, huisnummertoevoeging, postcode, openbare_ruimte_identificatie);
CREATE TABLE ruw_bag_stand.openbare_ruimte AS SELECT * FROM (VALUES ('0392300000000001', 'Grote Markt')) t(identificatie, naam);
CREATE TABLE ruw_woz_stand.object AS SELECT * FROM (VALUES ('039200000001', '0392010000000001', 'woning')) t(wozobjectnummer, verblijfsobject_identificatie, soort_object);
CREATE TABLE ruw_woz_stand.belanghebbende AS SELECT * FROM (VALUES
  ('039200000001', 'eigenaar', '{P1}', DATE '2015-06-01', NULL::DATE)) t(wozobjectnummer, rol, pseudoniem, begindatum, einddatum);
CREATE TABLE ruw_woz_stand.waarde AS SELECT * FROM (VALUES
  ('039200000001', DATE '2025-01-01', 412000)) t(wozobjectnummer, waardepeildatum, vastgestelde_waarde);
CREATE TABLE ruw_belastingen_stand.aanslag AS SELECT * FROM (VALUES
  ('A2026-1', '2026', 'OZB eigenaren', '{P1}', '039200000001', '512,40', '28-02-2026', 'betaald')
) t(aanslagnummer, belastingjaar, soort_belasting, pseudoniem, woz_objectnummer, bedrag, dagtekening, status);
CREATE TABLE ruw_mor_stand.melding AS SELECT * FROM (VALUES
  ('SIG-1', 'Afval', 'Grofvuil', '{P1}', TIMESTAMPTZ '2026-03-03 09:00:00+00', NULL::TIMESTAMPTZ, 'gemeld')
) t(signaalnummer, hoofdcategorie, subcategorie, melder_pseudoniem, aangemaakt_op, afgehandeld_op, status);
CREATE TABLE ruw_zaken_stand.zaken AS SELECT * FROM (VALUES
  ('http://zaken/1', 'ZAAK-2026-000001', 'Omgevingsvergunning', '2026-04-01', NULL::VARCHAR, NULL::VARCHAR)
) t(url, identificatie, omschrijving, registratiedatum, einddatum, resultaattoelichting);
CREATE TABLE ruw_zaken_stand.rollen AS SELECT * FROM (VALUES
  ('http://zaken/1', 'Aanvrager', '{P1}')) t(zaak, roltoelichting, betrokkene_identificatie__pseudoniem);
"""


def maak(pad):
    pad = Path(pad)
    pad.unlink(missing_ok=True)
    con = duckdb.connect(str(pad))
    con.execute(SQL)
    # De testdata van de gemeente zelf (DF-ADR-032), als die er is.
    eigen = Path(__file__).resolve().parent.parent / "gemeente" / "inhoud" / "testdata.sql"
    if eigen.exists():
        con.execute(eigen.read_text(encoding="utf-8"))
    con.close()
    return pad


if __name__ == "__main__":
    print(maak(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).with_name("lakehouse.duckdb")))
