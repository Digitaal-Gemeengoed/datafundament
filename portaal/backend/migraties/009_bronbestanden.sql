-- df-portaal, migratie 009: bronbestanden uploaden (DF-ADR-027).
-- Een bestandsbron beschrijft hoe een soort bestand gelezen wordt; elk geüpload
-- bestand staat in het register (wat, van wie, SHA-256). De bytes staan in de
-- landingsbucket in Garage, tot het werk ze heeft ingelezen.
SET search_path = beheer, public;

ALTER TABLE groepen DROP CONSTRAINT IF EXISTS groepen_rechten_check;
ALTER TABLE groepen ADD CONSTRAINT groepen_rechten_check CHECK (rechten <@ ARRAY[
  'accounts.view', 'accounts.manage', 'groups.view', 'groups.manage', 'audit.view', 'settings.view', 'settings.manage',
  'platform.view', 'dataproducten.view', 'toegang.aanvragen', 'toegang.beoordelen',
  'verwijderen.aanvragen', 'verwijderen.beoordelen', 'datavragen.view', 'lagen.lezen', 'platform.bedienen',
  'platform.meldingen', 'bronnen.beheren', 'bronnen.uploaden'
]::text[]);

CREATE TABLE bestandsbronnen (
  naam          text PRIMARY KEY CHECK (naam ~ '^[a-z][a-z0-9_]{1,29}$'),
  titel         text NOT NULL CHECK (length(titel) BETWEEN 1 AND 120),
  omschrijving  text NOT NULL DEFAULT '' CHECK (length(omschrijving) <= 2000),
  formaat       text NOT NULL CHECK (formaat IN ('csv', 'xlsx')),
  schrijfwijze  text NOT NULL CHECK (schrijfwijze IN ('vervangen', 'aanvullen')),
  sleutel       text[] NOT NULL DEFAULT '{}',
  bsn           text[] NOT NULL DEFAULT '{}',
  weg           text[] NOT NULL DEFAULT '{}',
  eigenaar      uuid REFERENCES accounts(id),
  gemaakt_door  uuid REFERENCES accounts(id),
  gemaakt_op    timestamptz NOT NULL DEFAULT now(),
  gewijzigd_op  timestamptz NOT NULL DEFAULT now(),
  -- Aanvullen zonder sleutel kan niet: dan is er geen 'laatste regel per sleutel'.
  CHECK (schrijfwijze = 'vervangen' OR cardinality(sleutel) > 0)
);

CREATE TABLE bronbestanden (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bron         text NOT NULL REFERENCES bestandsbronnen(naam),
  naam         text NOT NULL CHECK (length(naam) BETWEEN 1 AND 255),
  formaat      text NOT NULL CHECK (formaat IN ('csv', 'xlsx')),
  grootte      bigint NOT NULL CHECK (grootte >= 0),
  sha256       text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  kolommen     text[] NOT NULL DEFAULT '{}',
  door         uuid NOT NULL REFERENCES accounts(id),
  op           timestamptz NOT NULL DEFAULT now(),
  -- wacht: staat in de landing; ingelezen: in het lakehouse en uit de landing gewist;
  -- fout: niet in te lezen (staat nog in de landing); weg: zonder inlezen verwijderd.
  status       text NOT NULL DEFAULT 'wacht' CHECK (status IN ('wacht', 'ingelezen', 'fout', 'weg')),
  rijen        integer,
  fout         text,
  verwerkt_op  timestamptz
);
CREATE INDEX bronbestanden_bron ON bronbestanden (bron, op DESC);

GRANT SELECT, INSERT, UPDATE ON bestandsbronnen TO df_portaal_app;
GRANT SELECT, INSERT, UPDATE ON bronbestanden TO df_portaal_app;
