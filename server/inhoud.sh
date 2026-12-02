#!/usr/bin/env bash
# De eigen inhoud van de gemeente op dfc bijwerken (DF-ADR-032).
#
# Welke repository dat is, stelt de beheerder in het portaal in (Forgejo op het platform,
# GitHub of Bitbucket). Het portaal schrijft compose/inhoud/repo.json en, als er een
# token is, compose/inhoud/token. Dit script haalt de tak op in
# transformatie/gemeente/inhoud, bouwt het image van het werk opnieuw (dbt en Dagster
# kennen dan de nieuwe modellen) en start het werk opnieuw. De stand gaat terug naar
# het portaal in compose/inhoud/stand.json.
#
#   sudo ./server/inhoud.sh                 ophalen, opnieuw bouwen en herstarten
#   ./server/inhoud.sh --volg               systemd (df-inhoud): alleen als het portaal erom vraagt
#   ./server/inhoud.sh --alleen-ophalen     alleen de repository bijwerken (installatiescript)
set -euo pipefail
DF_REPO="$(cd "$(dirname "$0")/.." && pwd)"
C="$DF_REPO/compose"
I="$C/inhoud"
DOEL="$DF_REPO/transformatie/gemeente/inhoud"
MODUS="${1:-}"
install -d -m 750 -o root -g 1000 "$I"
exec 9>/run/lock/df-inhoud.lock
flock -w 1800 9

stand() {  # STATUS MELDING
  local commit="" onderwerp="" tijd=""
  if [ -d "$DOEL/.git" ]; then
    commit="$(git -C "$DOEL" rev-parse --short HEAD 2>/dev/null || true)"
    onderwerp="$(git -C "$DOEL" log -1 --format=%s 2>/dev/null || true)"
    tijd="$(git -C "$DOEL" log -1 --format=%cI 2>/dev/null || true)"
  fi
  jq -n --arg status "$1" --arg melding "$2" --arg commit "$commit" --arg onderwerp "$onderwerp" \
    --arg tijd "$tijd" --arg bijgewerkt "$(date -Is)" \
    '{status: $status, melding: $melding, commit: $commit, onderwerp: $onderwerp, commitTijd: $tijd, bijgewerkt: $bijgewerkt}' \
    > "$I/stand.json.nieuw"
  chmod 644 "$I/stand.json.nieuw"; mv "$I/stand.json.nieuw" "$I/stand.json"
}

if [ "$MODUS" = "--volg" ]; then
  [ -f "$I/verzoek" ] || exit 0
  rm -f "$I/verzoek"
fi
if [ ! -f "$I/repo.json" ]; then
  [ "$MODUS" = "--alleen-ophalen" ] && exit 0
  stand fout "Er is nog geen repository ingesteld (portaal: Werkplaatsen → Repository van de gemeente)."
  exit 0
fi

SOORT="$(jq -r '.soort // ""' "$I/repo.json")"
URL="$(jq -r '.cloneUrl // ""' "$I/repo.json")"
TAK="$(jq -r '.tak // "main"' "$I/repo.json")"
# Alleen wat precies klopt: dit script draait als root.
[[ "$SOORT" =~ ^(forgejo|github|bitbucket)$ ]] || { stand fout "Onbekende soort repository: $SOORT"; exit 1; }
[[ "$URL" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/[A-Za-z0-9._/-]+$ ]] || { stand fout "Ongeldig adres van de repository."; exit 1; }
[[ "$TAK" =~ ^[A-Za-z0-9._/-]{1,100}$ ]] || { stand fout "Ongeldige tak."; exit 1; }
KOP=()
if [ -s "$I/token" ]; then
  TOKEN="$(tr -d '\r\n' < "$I/token")"
  case "$SOORT" in
    forgejo) KOP=(-c "http.extraHeader=Authorization: token $TOKEN") ;;
    github) KOP=(-c "http.extraHeader=Authorization: Basic $(printf 'x-access-token:%s' "$TOKEN" | base64 -w0)") ;;
    bitbucket) KOP=(-c "http.extraHeader=Authorization: Basic $(printf 'x-token-auth:%s' "$TOKEN" | base64 -w0)") ;;
  esac
fi

stand bezig "Ophalen van $TAK"
fout() { stand fout "$1"; exit 1; }
if [ -d "$DOEL/.git" ] && [ "$(git -C "$DOEL" remote get-url origin 2>/dev/null)" = "$URL" ]; then
  git -C "$DOEL" "${KOP[@]}" fetch -q --depth 1 origin "$TAK" 2>/dev/null || fout "Ophalen lukte niet (adres, tak of token?)."
  git -C "$DOEL" reset -q --hard FETCH_HEAD
  git -C "$DOEL" clean -qfdx
else
  rm -rf "$DOEL"
  mkdir -p "$(dirname "$DOEL")"
  git "${KOP[@]}" clone -q --depth 1 --branch "$TAK" "$URL" "$DOEL" 2>/dev/null || fout "Ophalen lukte niet (adres, tak of token?)."
fi

if [ "$MODUS" = "--alleen-ophalen" ]; then
  stand ok "Opgehaald; wordt meegenomen bij de installatie."
  exit 0
fi

stand bezig "Het werk opnieuw bouwen (een paar minuten)"
cd "$C"
docker compose build -q werk 2>/dev/null || fout "Bouwen mislukte; vaak een fout in een model. Zie: sudo docker compose build werk"
# Runs die nog lopen, afmelden; anders blijven ze in Dagster als bezig staan.
docker compose stop dagster-daemon >/dev/null 2>&1 || true
docker compose exec -T dagster-webserver python -c '
from dagster import DagsterInstance, DagsterRunStatus, RunsFilter
i = DagsterInstance.get()
for r in i.get_runs(filters=RunsFilter(statuses=[DagsterRunStatus.STARTING, DagsterRunStatus.STARTED, DagsterRunStatus.CANCELING])):
    i.report_run_canceled(r, message="Afgebroken: de eigen inhoud van de gemeente is bijgewerkt.")' >/dev/null 2>&1 || true
docker compose up -d werk dagster-daemon dagster-webserver >/dev/null || fout "Herstarten van het werk mislukte."
stand ok "Bijgewerkt en het werk herstart."
[ "$MODUS" = "" ] && echo "  ✓ Eigen inhoud bijgewerkt: $(git -C "$DOEL" log -1 --format='%h %s')"
exit 0
