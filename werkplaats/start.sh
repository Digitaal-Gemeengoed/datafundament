#!/usr/bin/env bash
# Start van een werkplek (DF-ADR-028): de repo de eerste keer ophalen, testdata
# klaarzetten, Git op naam van de ontwikkelaar, dan VS Code in de browser.
# Inloggen gebeurt ervoor (Caddy en de poort); code-server zelf vraagt niets.
set -euo pipefail
cd "$HOME"
REPO="${WERKPLEK_REPO:-https://github.com/Digitaal-Gemeengoed/datafundament}"
if [ ! -d datafundament/.git ]; then
  git clone "$REPO" datafundament || echo "Ophalen van $REPO lukte niet; probeer later: git clone $REPO"
fi
git config --global user.email "${WERKPLEK_EMAIL:-}"
git config --global user.name "${WERKPLEK_NAAM:-${WERKPLEK_EMAIL:-}}"
git config --global init.defaultBranch main
if [ -x datafundament/ontwikkel.sh ]; then
  (cd datafundament && ./ontwikkel.sh testdata && cd transformatie && dbt parse --quiet) || true
fi
mkdir -p "$HOME/.local/share/code-server/User"
[ -f "$HOME/.local/share/code-server/User/settings.json" ] || cat > "$HOME/.local/share/code-server/User/settings.json" <<'JSON'
{
  "workbench.startupEditor": "readme",
  "python.defaultInterpreterPath": "/usr/local/bin/python",
  "python.testing.pytestEnabled": true,
  "python.testing.pytestArgs": ["tests"],
  "files.associations": { "*.sql": "jinja-sql" },
  "telemetry.telemetryLevel": "off"
}
JSON
exec code-server --bind-addr 0.0.0.0:8080 --auth none --disable-telemetry --disable-update-check \
  --disable-workspace-trust "$HOME/datafundament"
