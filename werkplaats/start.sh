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
# Instellingen. Wat hier staat, komt erbij als het ontbreekt; wat de ontwikkelaar zelf
# heeft ingesteld, blijft. Opslaan na een seconde, zodat er bij stoppen niets
# onopgeslagen is (DF-ADR-030).
mkdir -p "$HOME/.local/share/code-server/User"
python3 - "$HOME/.local/share/code-server/User/settings.json" <<'PY'
import json, sys, os
pad = sys.argv[1]
try:
    s = json.load(open(pad)) if os.path.exists(pad) else {}
except ValueError:
    s = {}
for k, v in {
    "workbench.startupEditor": "readme",
    "python.defaultInterpreterPath": "/usr/local/bin/python",
    "python.testing.pytestEnabled": True,
    "python.testing.pytestArgs": ["tests"],
    "files.associations": {"*.sql": "jinja-sql"},
    "telemetry.telemetryLevel": "off",
    "files.autoSave": "afterDelay",
    "files.autoSaveDelay": 1000,
    "files.hotExit": "onExitAndWindowClose",
    "workbench.editor.restoreViewState": True,
}.items():
    s.setdefault(k, v)
json.dump(s, open(pad, "w"), indent=2)
PY
# De geschiedenis van de terminal na elk commando wegschrijven, niet pas bij afsluiten.
grep -q 'history -a' "$HOME/.bashrc" 2>/dev/null || cat >> "$HOME/.bashrc" <<'SH'
# Werkplaats (DF-ADR-030): geschiedenis bewaren, ook als de werkplek wordt gestopt.
HISTSIZE=10000; HISTFILESIZE=20000; shopt -s histappend
PROMPT_COMMAND="history -a${PROMPT_COMMAND:+; $PROMPT_COMMAND}"
SH
exec code-server --bind-addr 0.0.0.0:8080 --auth none --disable-telemetry --disable-update-check \
  --disable-workspace-trust "$HOME/datafundament"
