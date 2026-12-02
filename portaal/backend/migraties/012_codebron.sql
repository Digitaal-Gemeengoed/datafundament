-- df-portaal, migratie 012: de repository met de eigen inhoud van de gemeente (DF-ADR-032).
-- Geen rij = de standaard: Forgejo op het platform (gemeente/inhoud). Het token staat
-- versleuteld (AES-GCM, sleutel uit ADMIN_SECRET) en gaat nooit naar de browser.
SET search_path = beheer, public;

CREATE TABLE codebron (
  id              int PRIMARY KEY CHECK (id = 1),
  soort           text NOT NULL CHECK (soort IN ('forgejo', 'github', 'bitbucket')),
  web_url         text NOT NULL CHECK (web_url ~ '^https://[A-Za-z0-9.:-]+/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$'),
  tak             text NOT NULL DEFAULT 'main' CHECK (tak ~ '^[A-Za-z0-9._/-]{1,100}$'),
  token           bytea,
  gewijzigd       timestamptz NOT NULL DEFAULT now(),
  gewijzigd_door  uuid REFERENCES accounts (id) ON DELETE SET NULL
);
GRANT SELECT, INSERT, UPDATE, DELETE ON codebron TO df_portaal_app;
