#!/usr/bin/env bash
# De controle bij elke pull request (DF-ADR-032): het platform ophalen, deze inhoud
# erin zetten, testdata maken en alles bouwen en testen met dbt. Draait in Forgejo,
# GitHub Actions of Bitbucket Pipelines, en ook gewoon lokaal.
#
#   PLATFORM_REPO  de repository van het platform (standaard die van Digitaal Gemeengoed)
#   PLATFORM_TAK   welke tak of tag van het platform (standaard main)
set -euo pipefail
INHOUD="$(cd "$(dirname "$0")/.." && pwd)"
PLATFORM_REPO="${PLATFORM_REPO:-https://github.com/Digitaal-Gemeengoed/datafundament}"
PLATFORM_TAK="${PLATFORM_TAK:-main}"
WERK="$(mktemp -d)"
trap 'rm -rf "$WERK"' EXIT

echo "== Platform ophalen: $PLATFORM_REPO ($PLATFORM_TAK)"
git clone --quiet --depth 1 --branch "$PLATFORM_TAK" "$PLATFORM_REPO" "$WERK/platform"
mkdir -p "$WERK/platform/transformatie/gemeente"
ln -s "$INHOUD" "$WERK/platform/transformatie/gemeente/inhoud"
cd "$WERK/platform"

if ! python -c "import dbt.cli, duckdb" 2>/dev/null; then
  echo "== Afhankelijkheden installeren"
  python -m pip install --quiet -r werk/requirements.txt
fi

echo "== Testdata (platform en gemeente)"
python transformatie/ci/testdata.py

echo "== dbt build op testdata"
cd transformatie
export DBT_TARGET=lokaal
dbt build --profiles-dir . --exclude config.database:dwh
