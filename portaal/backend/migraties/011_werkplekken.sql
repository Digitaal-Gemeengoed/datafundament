-- df-portaal, migratie 011: werkplekken van de Werkplaats beheren vanuit het portaal
-- (DF-ADR-029). Het portaal legt vast wat er moet zijn; de beheerdienst op de server
-- (server/werkplaats.sh, via systemd) voert het uit en meldt de stand terug.
SET search_path = beheer, public;

ALTER TABLE groepen DROP CONSTRAINT IF EXISTS groepen_rechten_check;
ALTER TABLE groepen ADD CONSTRAINT groepen_rechten_check CHECK (rechten <@ ARRAY[
  'accounts.view', 'accounts.manage', 'groups.view', 'groups.manage', 'audit.view', 'settings.view', 'settings.manage',
  'platform.view', 'dataproducten.view', 'toegang.aanvragen', 'toegang.beoordelen',
  'verwijderen.aanvragen', 'verwijderen.beoordelen', 'datavragen.view', 'lagen.lezen', 'platform.bedienen',
  'platform.meldingen', 'bronnen.beheren', 'bronnen.uploaden', 'ontwikkelen', 'werkplaatsen.beheren'
]::text[]);

CREATE TABLE werkplekken (
  account     uuid PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  -- aan: draait; uit: gestopt, gegevens blijven; weg: container, netwerk en gegevens weg.
  gewenst     text NOT NULL CHECK (gewenst IN ('aan', 'uit', 'weg')),
  aangemaakt  timestamptz NOT NULL DEFAULT now(),
  bijgewerkt  timestamptz NOT NULL DEFAULT now(),
  door        uuid REFERENCES accounts (id) ON DELETE SET NULL
);
GRANT SELECT, INSERT, UPDATE, DELETE ON werkplekken TO df_portaal_app;
