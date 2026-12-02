-- De stand van de simulatie voor het portaal (DF-ADR-031).
--
-- Het portaal op dfc mag niet in de bron lezen. Het krijgt een eigen rol,
-- portaal_sim, die alleen deze ene functie mag aanroepen. De functie geeft
-- aantallen en het logboek van de simulatie terug, met BSN's onleesbaar; geen
-- rijen uit de BRP, de meldingen, de zaken of het sociaal domein.
--
-- bron.sh draait dit bij start en simulatie-aan, met het wachtwoord als
-- psql-variabele :ww (uit .env, SIM_WACHTWOORD).
CREATE SCHEMA IF NOT EXISTS sim;

CREATE OR REPLACE FUNCTION sim.stand() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $f$
DECLARE
  klok timestamptz;
  uit jsonb;
BEGIN
  IF to_regclass('sim.voortgang') IS NULL OR to_regclass('mor.melding') IS NULL THEN
    RETURN jsonb_build_object('ingericht', false, 'nu', now());
  END IF;
  SELECT v.tot INTO klok FROM sim.voortgang v WHERE v.id = 1;
  IF klok IS NULL THEN
    RETURN jsonb_build_object('ingericht', false, 'nu', now());
  END IF;
  SELECT jsonb_build_object(
    'ingericht', true,
    'nu', now(),
    'klok', klok,
    'start', '2026-11-27 00:00 Europe/Amsterdam'::timestamptz,
    'eind', '2027-11-27 00:00 Europe/Amsterdam'::timestamptz,
    'export', coalesce((SELECT jsonb_agg(jsonb_build_object('bron', e.bron, 'tot', e.tot) ORDER BY e.bron) FROM sim.export e), '[]'::jsonb),
    'totalen', jsonb_build_object(
      'persoonslijsten', (SELECT count(*) FROM brp.persoonslijst),
      'synthetisch', (SELECT count(*) FROM brp.persoonslijst WHERE 'synthetisch' = ANY (testsets)),
      'meldingen', (SELECT count(*) FROM mor.melding),
      'meldingen_open', (SELECT count(*) FROM mor.melding WHERE status <> 'afgehandeld'),
      'zaken', (SELECT count(*) FROM zaken.zaak),
      'zaken_open', (SELECT count(*) FROM zaken.zaak WHERE einddatum IS NULL),
      'wmo_lopend', (SELECT count(*) FROM sociaal.wmo_voorziening WHERE einddatum IS NULL OR einddatum > klok::date),
      'jeugdhulp_lopend', (SELECT count(*) FROM sociaal.jeugdhulp_traject WHERE einddatum IS NULL OR einddatum > klok::date),
      'bijstand_lopend', (SELECT count(*) FROM sociaal.participatiewet_uitkering WHERE einddatum IS NULL OR einddatum > klok::date)),
    'bouw', coalesce((SELECT jsonb_object_agg(b.fase, b.n) FROM (SELECT fase, count(*) AS n FROM sim.bouwproject GROUP BY fase) b), '{}'::jsonb),
    -- Sinds de start van de simulatie: wat het logboek bijhoudt, plus nieuwe meldingen en zaken.
    'sinds_start', coalesce((SELECT jsonb_object_agg(s.soort, s.n) FROM (
        SELECT soort, count(*) AS n FROM sim.logboek GROUP BY soort
        UNION ALL SELECT 'melding', count(*) FROM mor.melding WHERE aangemaakt_op >= '2026-11-27 00:00 Europe/Amsterdam'
        UNION ALL SELECT 'zaak', count(*) FROM zaken.zaak WHERE registratiedatum >= DATE '2026-11-27') s), '{}'::jsonb),
    -- Per dag (simulatietijd), de laatste 30 dagen.
    'per_dag', coalesce((SELECT jsonb_agg(jsonb_build_object('dag', d.dag, 'soort', d.soort, 'n', d.n) ORDER BY d.dag, d.soort) FROM (
        SELECT (l.tijdstip AT TIME ZONE 'Europe/Amsterdam')::date AS dag, l.soort, count(*) AS n
          FROM sim.logboek l WHERE l.tijdstip > klok - interval '30 days' GROUP BY 1, 2
        UNION ALL
        SELECT (m.aangemaakt_op AT TIME ZONE 'Europe/Amsterdam')::date, 'melding', count(*)
          FROM mor.melding m WHERE m.aangemaakt_op > klok - interval '30 days' AND m.aangemaakt_op <= klok GROUP BY 1
        UNION ALL
        SELECT z.registratiedatum, 'zaak', count(*)
          FROM zaken.zaak z WHERE z.registratiedatum > (klok - interval '30 days')::date AND z.registratiedatum <= klok::date GROUP BY 1) d), '[]'::jsonb),
    'recent', coalesce((SELECT jsonb_agg(jsonb_build_object('tijdstip', r.tijdstip, 'soort', r.soort, 'tekst', r.tekst) ORDER BY r.tijdstip DESC, r.id DESC) FROM (
        SELECT l.id, l.tijdstip, l.soort, regexp_replace(l.tekst, '\m[0-9]{9}\M', '•••••••••', 'g') AS tekst
          FROM sim.logboek l ORDER BY l.tijdstip DESC, l.id DESC LIMIT 50) r), '[]'::jsonb)
  ) INTO uit;
  RETURN uit;
END
$f$;

DO $r$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'portaal_sim') THEN
    CREATE ROLE portaal_sim LOGIN CONNECTION LIMIT 3;
  END IF;
END $r$;
ALTER ROLE portaal_sim PASSWORD :'ww';
ALTER ROLE portaal_sim SET statement_timeout = '15s';
GRANT CONNECT ON DATABASE bron TO portaal_sim;
GRANT USAGE ON SCHEMA sim TO portaal_sim;
REVOKE ALL ON FUNCTION sim.stand() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sim.stand() TO portaal_sim;
