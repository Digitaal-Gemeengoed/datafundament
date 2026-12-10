-- df-portaal, migratie 013: wie de mails over meldingen krijgt, per account (DF-ADR-034).
-- Voorheen kreeg iedereen met het recht platform.meldingen (of in een superbeheergroep)
-- elke mail. Nu alleen wie dat recht heeft én bij het account aangevinkt staat.
-- Bij de start staat het voor niemand aan: de beheerder kiest wie.
SET search_path = beheer, public;

ALTER TABLE accounts ADD COLUMN meldingen_mailen boolean NOT NULL DEFAULT false;
