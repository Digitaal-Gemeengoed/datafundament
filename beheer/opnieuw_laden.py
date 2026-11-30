"""De ruwe lagen (en de uniforme laag) leegmaken, zodat de ingestie alles opnieuw laadt.

Nodig bij de overstap naar pseudoniemen (DF-ADR-015): de lagen van daarvoor
bevatten nog BSN's en namen. En als het schema van een bron zo veranderde dat
dlt de nieuwe rijen weigert, bijvoorbeeld "Column 'id' is declared non-nullable
but contains nulls" nadat belastingen van database naar bestand ging. Gebruik
voor één persoon een verwijderverzoek in het portaal.

    python -m beheer.opnieuw_laden --ja                    alle bronnen, en uniform
    python -m beheer.opnieuw_laden --ja --bron belastingen  één bron

Gooit in Lakekeeper de tabellen weg (met purge: ook de bestanden in Garage) in
ruw_* behalve ruw_pdok (geen persoonsgegevens), en zonder --bron ook in uniform;
de keten bouwt uniform elke keer helemaal opnieuw. Wist daarnaast wat dlt van
die lagen bewaart:

  - de staat en de nog niet geladen pakketten (/var/lib/dlt/pipelines);
  - het schema, de staat en de laadgeschiedenis in Garage (de tabellen _dlt_*
    staan als gewone bestanden naast het lakehouse, niet in Lakekeeper). Zonder
    dit haalt dlt bij de volgende run het oude schema terug;
  - de replicatieslots op de bron (df_ruw_*): de volgende ingestie maakt ze
    opnieuw en laadt dan eerst alles (DF-ADR-006).
"""

import argparse
import os
import shutil

from pyiceberg.catalog import load_catalog


def hoort_erbij(naam, bron):
    """Hoort deze namespace (laag) erbij?"""
    if bron:
        return naam in (f"ruw_{bron}", f"ruw_{bron}_stand")
    return (naam.startswith("ruw_") and naam != "ruw_pdok") or naam == "uniform"


def leegmaken(bron=None, catalogus=None):
    catalogus = catalogus or load_catalog("default")
    weg, lagen = 0, []
    for ns in catalogus.list_namespaces():
        naam = ".".join(ns)
        if not hoort_erbij(naam, bron):
            continue
        for ident in catalogus.list_tables(ns):
            catalogus.purge_table(ident)
            weg += 1
        lagen.append(naam)
        print(f"  {naam}: leeg")
    if bron:  # ook een laag die nog niet in Lakekeeper staat (de eerste laadpoging mislukte)
        lagen = sorted(set(lagen) | {f"ruw_{bron}", f"ruw_{bron}_stand"})
    pijpen = os.path.join(os.environ.get("DLT_DATA_DIR", "/var/lib/dlt"), "pipelines")
    gewist = 0
    if os.path.isdir(pijpen):
        for p in os.listdir(pijpen):
            if (p.startswith(f"{bron}_ruw_") if bron else "_ruw_" in p):
                shutil.rmtree(os.path.join(pijpen, p))
                gewist += 1
    mappen = sum(dlt_map_weg(laag) for laag in lagen if laag.startswith("ruw_"))
    slots = slots_weg(bron)
    print(f"{weg} tabellen weg (met bestanden); staat van {gewist} dlt-pijplijnen gewist; "
          f"bewaard schema van dlt weg voor {mappen} lagen; {slots} replicatieslots weg.")
    print("De volgende ingestie (elke 5 minuten) laadt alles opnieuw, met pseudoniemen.")


def bestandssysteem():
    """De plek waar dlt schrijft (DESTINATION__FILESYSTEM__BUCKET_URL), als fsspec."""
    import fsspec  # pylint: disable=import-outside-toplevel
    url = os.environ.get("DESTINATION__FILESYSTEM__BUCKET_URL", "")
    if url.startswith("s3://"):
        c = "DESTINATION__FILESYSTEM__CREDENTIALS__"
        return fsspec.filesystem(
            "s3", key=os.environ[c + "AWS_ACCESS_KEY_ID"], secret=os.environ[c + "AWS_SECRET_ACCESS_KEY"],
            client_kwargs={"endpoint_url": os.environ.get(c + "ENDPOINT_URL"), "region_name": os.environ.get(c + "REGION_NAME")},
            config_kwargs={"s3": {"addressing_style": "path"}}), url[len("s3://"):]
    if url.startswith("file://"):
        return fsspec.filesystem("file"), url[len("file://"):]
    return None, None


def dlt_map_weg(laag):
    """Gooit de map van een laag weg op de plek waar dlt schrijft, met _dlt_version en _dlt_pipeline_state."""
    fs, basis = bestandssysteem()
    if not fs:
        return 0
    pad = f"{basis.rstrip('/')}/{laag}"
    if not fs.exists(pad):
        return 0
    fs.rm(pad, recursive=True)
    return 1


def slots_weg(bron=None):
    """De replicatieslots van de ingestie op de bron weggooien (alleen die niet in gebruik zijn)."""
    if not os.environ.get("DLT_WACHTWOORD"):
        return 0
    import psycopg2  # pylint: disable=import-outside-toplevel
    from ingestie import bronnen  # pylint: disable=import-outside-toplevel
    patroon = f"df\\_ruw\\_{bron}%" if bron else "df\\_ruw\\_%"
    with psycopg2.connect(bronnen.bron_dsn()) as con, con.cursor() as cur:
        cur.execute("SELECT count(pg_drop_replication_slot(slot_name)) FROM pg_replication_slots "
                    "WHERE slot_name LIKE %s AND NOT active", (patroon,))
        return cur.fetchone()[0]


if __name__ == "__main__":
    a = argparse.ArgumentParser(description=__doc__.split("\n\n", 1)[0])
    a.add_argument("--ja", action="store_true", help="bevestigen")
    a.add_argument("--bron", help="alleen deze bron, bijvoorbeeld belastingen")
    args = a.parse_args()
    if not args.ja:
        raise SystemExit("Dit gooit lagen weg. Bevestig met: --ja")
    leegmaken(args.bron)
