-- df-portaal, migratie 010: het recht 'ontwikkelen' (DF-ADR-028): een werkplek in
-- de Werkplaats, en dataproducten voorstellen als pull request.
SET search_path = beheer, public;

ALTER TABLE groepen DROP CONSTRAINT IF EXISTS groepen_rechten_check;
ALTER TABLE groepen ADD CONSTRAINT groepen_rechten_check CHECK (rechten <@ ARRAY[
  'accounts.view', 'accounts.manage', 'groups.view', 'groups.manage', 'audit.view', 'settings.view', 'settings.manage',
  'platform.view', 'dataproducten.view', 'toegang.aanvragen', 'toegang.beoordelen',
  'verwijderen.aanvragen', 'verwijderen.beoordelen', 'datavragen.view', 'lagen.lezen', 'platform.bedienen',
  'platform.meldingen', 'bronnen.beheren', 'bronnen.uploaden', 'ontwikkelen'
]::text[]);
