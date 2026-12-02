-- Testdata van de gemeente zelf, bovenop die van het platform (transformatie/ci/testdata.py).
-- DuckDB-SQL. Alleen verzonnen gegevens. Voorbeeld:
--
-- CREATE SCHEMA IF NOT EXISTS ruw_sociaal_stand;
-- CREATE TABLE ruw_sociaal_stand.wmo_voorziening AS SELECT * FROM (VALUES
--   ('{P1}', 'huishoudelijke hulp', 'ZIN', DATE '2026-01-05', NULL::DATE)
-- ) t(pseudoniem, voorziening, leveringsvorm, startdatum, einddatum);
SELECT 1;
