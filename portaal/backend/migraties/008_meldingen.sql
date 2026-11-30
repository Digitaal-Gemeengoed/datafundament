-- df-portaal, migratie 008: meldingen over het platform (DF-ADR-022).
-- Het portaal bewaakt elke minuut Dagster, de onderdelen en de versheid van de
-- lagen. Wat misgaat, wordt een melding: één mail als het begint, één als het
-- over is, aan wie het recht platform.meldingen heeft.
SET search_path = beheer, public;

ALTER TABLE groepen DROP CONSTRAINT IF EXISTS groepen_rechten_check;
ALTER TABLE groepen ADD CONSTRAINT groepen_rechten_check CHECK (rechten <@ ARRAY[
  'accounts.view', 'accounts.manage', 'groups.view', 'groups.manage', 'audit.view', 'settings.view', 'settings.manage',
  'platform.view', 'dataproducten.view', 'toegang.aanvragen', 'toegang.beoordelen',
  'verwijderen.aanvragen', 'verwijderen.beoordelen', 'datavragen.view', 'lagen.lezen', 'platform.bedienen',
  'platform.meldingen'
]::text[]);

CREATE TABLE meldingen (
  id          bigserial PRIMARY KEY,
  -- Wat er aan de hand is, zodat hetzelfde niet twee keer open staat:
  -- run:<id> (mislukt), vast:<id>, rij, onderdeel:<naam>, laag:<laag>.
  sleutel     text NOT NULL CHECK (length(sleutel) BETWEEN 1 AND 200),
  soort       text NOT NULL CHECK (soort IN ('run', 'vast', 'rij', 'onderdeel', 'laag')),
  onderwerp   text NOT NULL,
  toelichting text,
  sinds       timestamptz NOT NULL DEFAULT now(),
  opgelost    timestamptz,
  gemaild     int NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX meldingen_open ON meldingen (sleutel) WHERE opgelost IS NULL;
CREATE INDEX meldingen_sinds ON meldingen (sinds DESC);
GRANT SELECT, INSERT, UPDATE ON meldingen TO df_portaal_app;
GRANT USAGE ON SEQUENCE meldingen_id_seq TO df_portaal_app;
