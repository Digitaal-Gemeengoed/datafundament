{{
  config(
    database='dwh',
    schema='dataproduct',
    alias='testpersonen_per_buurt',
    materialized='table',
    pre_hook=[
      "CALL postgres_execute('dwh', 'DO $$ BEGIN
        ALTER TABLE IF EXISTS dataproduct.testpersonen_per_buurt DROP CONSTRAINT IF EXISTS testpersonen_per_buurt_pkey;
        DROP INDEX IF EXISTS dataproduct.testpersonen_per_buurt_geom;
      END $$')",
      "CALL postgres_clear_cache()"
    ],
    post_hook=[
      "CALL postgres_execute('dwh', 'ALTER TABLE dataproduct.testpersonen_per_buurt ADD COLUMN IF NOT EXISTS geom geometry(Geometry, 28992)')",
      "CALL postgres_execute('dwh', 'UPDATE dataproduct.testpersonen_per_buurt SET geom = ST_SetSRID(ST_GeomFromWKB(geometrie_wkb), 28992)')",
      "CALL postgres_execute('dwh', 'ALTER TABLE dataproduct.testpersonen_per_buurt ADD PRIMARY KEY (buurtcode)')",
      "CALL postgres_execute('dwh', 'CREATE INDEX IF NOT EXISTS testpersonen_per_buurt_geom ON dataproduct.testpersonen_per_buurt USING gist (geom)')",
      "CALL postgres_execute('dwh', 'ALTER TABLE dataproduct.testpersonen_per_buurt ADD COLUMN IF NOT EXISTS geom_wkt text')",
      "CALL postgres_execute('dwh', 'UPDATE dataproduct.testpersonen_per_buurt SET geom_wkt = ST_AsText(geom)')"
    ]
  )
}}
-- Hetzelfde dataproduct in PostGIS (DF-ADR-001): met een echte geometriekolom,
-- een sleutel en een ruimtelijke index, voor QGIS en ruimtelijke vragen.
-- geom_wkt is er voor Trino, dat geometrie uit PostgreSQL niet kent (DF-ADR-008).
--
-- De pre-hook haalt sleutel en index van de vorige tabel weg, en leegt de cache
-- van DuckDB. Anders faalt elke run na de eerste: dbt-duckdb gooit de vorige tabel
-- weg en daarbij eerst haar indexen, en PostgreSQL weigert de index van een
-- primaire sleutel los weg te gooien ("cannot drop index ..._pkey"). De post-hooks
-- zetten ze terug op de nieuwe tabel.
select * from {{ ref('testpersonen_per_buurt') }}
