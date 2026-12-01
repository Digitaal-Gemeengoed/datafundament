-- Dataproduct: het dossier van één persoon, als tijdlijn over de bronnen heen.
-- Eén rij per gebeurtenis: geboorte, adressen, overlijden (BRP), WOZ-objecten en
-- hun waarde (WOZ), aanslagen (belastingen), meldingen openbare ruimte en zaken.
-- Alles hangt aan het pseudoniem (DF-ADR-015); een persoon volgen is dus:
--
--   SELECT * FROM lakehouse.dataproduct.persoonsdossier
--   WHERE pseudoniem = '...' ORDER BY datum
--
-- Pseudoniem, omschrijving en bronsleutel zijn persoonsgegevens: wie geen
-- toekenning 'met persoonsgegevens' heeft, ziet ze gemaskeerd (DF-ADR-017) en kan
-- dus geen persoon volgen, alleen tellen. Het sociaal domein (art. 9 AVG) zit er
-- bewust niet in (DF-ADR-023).
--
-- Alleen personen die in de BRP staan. Na een verwijderverzoek is de persoon uit
-- de BRP-lagen weg; zijn rijen in WOZ, belastingen, meldingen en zaken (met een
-- pseudoniem dat nergens meer naartoe leidt) komen dan ook niet terug in het dossier.
--
-- Een vroegere stand van een dossier: time travel op de Iceberg-tabel.

with personen as (
    select pl_id, pseudoniem, geboortedatum, datum_overlijden
    from {{ ref('persoon') }}
    where pseudoniem is not null
),

-- --- BRP --------------------------------------------------------------------------
brp as (
    select pseudoniem, 'BRP' as domein, 'geboorte' as gebeurtenis, geboortedatum as datum,
           cast(null as date) as datum_tot, cast(null as varchar) as omschrijving,
           cast(null as decimal(12, 2)) as bedrag, cast(null as varchar) as status,
           cast(pl_id as varchar) as bronsleutel
    from personen where geboortedatum is not null
    union all
    select pseudoniem, 'BRP', 'overlijden', datum_overlijden, null, null, null, null, cast(pl_id as varchar)
    from personen where datum_overlijden is not null
),
adressen as (
    -- Elk adres uit de BRP (actueel en historisch), met de datum van aanvang;
    -- het volgende adres sluit het vorige af.
    select distinct
        p.pseudoniem,
        v.datum_aanvang_adreshouding as datum,
        coalesce(
            nullif(concat_ws(' ', v.straatnaam,
                             v.huisnummer || coalesce(v.huisletter, '') || coalesce('-' || v.huisnummertoevoeging, ''),
                             coalesce(v.woonplaatsnaam, v.gemeente)), ''),
            'buitenland (landcode ' || v.land_vertrokken_code || ')'
        ) as omschrijving,
        cast(v.record_id as varchar) as bronsleutel
    from {{ ref('verblijfplaats_historie') }} as v
    join personen as p using (pl_id)
    where v.huidige_versie and not coalesce(v.onjuist, false)
      and v.datum_aanvang_adreshouding is not null
),
brp_adres as (
    select pseudoniem, 'BRP' as domein, 'adres' as gebeurtenis, datum,
           lead(datum) over (partition by pseudoniem order by datum, bronsleutel) as datum_tot,
           omschrijving, cast(null as decimal(12, 2)) as bedrag, cast(null as varchar) as status, bronsleutel
    from adressen
),

-- --- WOZ --------------------------------------------------------------------------
bag_adres as (
    -- Het adres van een verblijfsobject, uit de BAG van de gemeente.
    select
        vo.identificatie as verblijfsobject,
        concat_ws(' ', o.naam, cast(n.huisnummer as varchar) || coalesce(n.huisletter, '')
                  || coalesce('-' || n.huisnummertoevoeging, ''), n.postcode) as adres
    from {{ source('ruw_bag_stand', 'verblijfsobject') }} as vo
    join {{ source('ruw_bag_stand', 'nummeraanduiding') }} as n on n.identificatie = vo.hoofdadres_identificatie
    left join {{ source('ruw_bag_stand', 'openbare_ruimte') }} as o on o.identificatie = n.openbare_ruimte_identificatie
),
belang as (
    select
        b.pseudoniem, b.wozobjectnummer, b.rol,
        cast(b.begindatum as date) as begindatum,
        cast(b.einddatum as date) as einddatum,
        coalesce(a.adres, 'WOZ-object ' || b.wozobjectnummer) || coalesce(' (' || ob.soort_object || ')', '') as object
    from {{ source('ruw_woz_stand', 'belanghebbende') }} as b
    left join {{ source('ruw_woz_stand', 'object') }} as ob on ob.wozobjectnummer = b.wozobjectnummer
    left join bag_adres as a on a.verblijfsobject = ob.verblijfsobject_identificatie
    where b.pseudoniem is not null
),
woz as (
    select pseudoniem, 'WOZ' as domein, rol as gebeurtenis, begindatum as datum, einddatum as datum_tot,
           object as omschrijving, cast(null as decimal(12, 2)) as bedrag, cast(null as varchar) as status,
           wozobjectnummer as bronsleutel
    from belang
    union all
    -- De vastgestelde waarde, voor de jaren waarin de persoon belanghebbende was.
    select b.pseudoniem, 'WOZ', 'WOZ-waarde', cast(w.waardepeildatum as date), null,
           b.object, cast(w.vastgestelde_waarde as decimal(12, 2)), null, b.wozobjectnummer
    from belang as b
    join {{ source('ruw_woz_stand', 'waarde') }} as w on w.wozobjectnummer = b.wozobjectnummer
    where cast(w.waardepeildatum as date) between b.begindatum - interval 1 year
                                              and coalesce(b.einddatum, date '9999-12-31')
),

-- --- Belastingen (CSV van de leverancier: alles tekst, komma's en dd-mm-jjjj) ---------
belastingen as (
    select
        pseudoniem, 'Belastingen' as domein,
        'aanslag ' || lower(cast(soort_belasting as varchar)) as gebeurtenis,
        try_strptime(cast(dagtekening as varchar), '%d-%m-%Y')::date as datum,
        cast(null as date) as datum_tot,
        concat_ws(', ', 'belastingjaar ' || cast(belastingjaar as varchar),
                  'WOZ-object ' || nullif(cast(woz_objectnummer as varchar), '')) as omschrijving,
        try_cast(replace(replace(cast(bedrag as varchar), '.', ''), ',', '.') as decimal(12, 2)) as bedrag,
        cast(status as varchar) as status,
        cast(aanslagnummer as varchar) as bronsleutel
    from {{ source('ruw_belastingen_stand', 'aanslag') }}
    where pseudoniem is not null
),

-- --- Meldingen openbare ruimte (de persoon als melder) ------------------------------
meldingen as (
    select
        melder_pseudoniem as pseudoniem, 'Meldingen' as domein, 'melding' as gebeurtenis,
        cast(aangemaakt_op as date) as datum, cast(afgehandeld_op as date) as datum_tot,
        hoofdcategorie || ' – ' || subcategorie as omschrijving,
        cast(null as decimal(12, 2)) as bedrag, status, signaalnummer as bronsleutel
    from {{ source('ruw_mor_stand', 'melding') }}
    where melder_pseudoniem is not null
),

-- --- Zaken (de persoon als betrokkene) ----------------------------------------------
-- Uit een API: een kolom die (nog) overal leeg is, maakt dlt niet aan. UNION BY NAME
-- vult zo'n kolom aan met NULL, zodat dit model daar niet op stukloopt.
rollen as (
    select * from {{ source('ruw_zaken_stand', 'rollen') }}
    union all by name
    select null as zaak, null as roltoelichting, null as betrokkene_identificatie__pseudoniem where false
),
zaken_api as (
    select * from {{ source('ruw_zaken_stand', 'zaken') }}
    union all by name
    select null as url, null as identificatie, null as omschrijving, null as registratiedatum,
           null as einddatum, null as resultaattoelichting where false
),
zaken as (
    select
        cast(r.betrokkene_identificatie__pseudoniem as varchar) as pseudoniem, 'Zaken' as domein,
        'zaak (' || lower(coalesce(cast(r.roltoelichting as varchar), 'betrokkene')) || ')' as gebeurtenis,
        try_cast(left(cast(z.registratiedatum as varchar), 10) as date) as datum,
        try_cast(left(cast(z.einddatum as varchar), 10) as date) as datum_tot,
        cast(z.omschrijving as varchar) as omschrijving,
        cast(null as decimal(12, 2)) as bedrag,
        coalesce(cast(z.resultaattoelichting as varchar), case when z.einddatum is null then 'lopend' end) as status,
        cast(z.identificatie as varchar) as bronsleutel
    from rollen as r
    join zaken_api as z on z.url = r.zaak
    where r.betrokkene_identificatie__pseudoniem is not null
),

alles as (
    select * from brp
    union all select * from brp_adres
    union all select * from woz
    union all select * from belastingen
    union all select * from meldingen
    union all select * from zaken
)
select
    md5(concat_ws('|', pseudoniem, domein, gebeurtenis, bronsleutel, cast(datum as varchar))) as regel_id,
    cast(pseudoniem as varchar)  as pseudoniem,
    domein,
    gebeurtenis,
    datum,
    datum_tot,
    omschrijving,
    bedrag,
    status,
    bronsleutel,
    current_timestamp            as gemaakt_op
from alles
where pseudoniem in (select pseudoniem from personen)
