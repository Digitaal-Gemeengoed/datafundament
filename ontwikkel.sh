#!/usr/bin/env bash
# Ontwikkelen aan ingestie en transformatie, in de devcontainer of de Werkplaats (DF-ADR-028).
# Werkt op testdata (transformatie/ci/testdata.py), nooit op het platform.
#
#   ./ontwikkel.sh testdata     testdata (opnieuw) maken
#   ./ontwikkel.sh bouw [...]   dbt build op de testdata (extra argumenten gaan naar dbt)
#   ./ontwikkel.sh model NAAM   één model en zijn tests: dbt build --select NAAM
#   ./ontwikkel.sh bekijk NAAM  de eerste 20 rijen van een model (dbt show)
#   ./ontwikkel.sh test         de tests van de ingestie (pytest)
#   ./ontwikkel.sh alles        wat de controle bij een pull request ook doet (zonder PostGIS)
#   ./ontwikkel.sh dagster      Dagster lokaal, op http://localhost:3000
set -euo pipefail
cd "$(dirname "$0")"
export DBT_TARGET=lokaal DBT_PROFILES_DIR="$PWD/transformatie"
ZONDER_DWH=(--exclude config.database:dwh)

testdata() { python transformatie/ci/testdata.py >/dev/null && echo "testdata: transformatie/ci/lakehouse.duckdb"; }
[ -f transformatie/ci/lakehouse.duckdb ] || testdata

case "${1:-help}" in
  testdata) testdata ;;
  bouw) shift; (cd transformatie && dbt build "${ZONDER_DWH[@]}" "$@") ;;
  model) (cd transformatie && dbt build --select "${2:?naam van het model}" "${ZONDER_DWH[@]}") ;;
  bekijk) (cd transformatie && dbt show --select "${2:?naam van het model}" --limit 20) ;;
  test) python -m pytest -q tests ;;
  alles)
    python -m compileall -q ingestie orkestratie beheer
    python -m pytest -q tests
    (cd transformatie && dbt build "${ZONDER_DWH[@]}")
    echo "Alles goed. Op GitHub draait de controle ook de modellen in PostGIS." ;;
  dagster)
    export LANDING_MAP="${LANDING_MAP:-/tmp/landing}" DBT_UIT="${DBT_UIT:-/tmp/dbt}"
    mkdir -p "$LANDING_MAP" "$DBT_UIT"
    (cd transformatie && dbt parse >/dev/null)
    exec dagster dev -m orkestratie.definitions -h 0.0.0.0 -p 3000 ;;
  *) sed -n '2,13p' "$0" ;;
esac
