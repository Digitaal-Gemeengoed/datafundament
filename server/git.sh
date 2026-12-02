#!/usr/bin/env bash
# Forgejo inrichten: de Git-server van de gemeente voor de eigen inhoud (DF-ADR-032).
# Draait vanuit installeer-platform.sh; opnieuw draaien kan, alles is idempotent.
#
#   - een beheerder 'beheer' (alleen voor inrichten) en een token voor het portaal;
#   - inloggen via Keycloak (client df-git); een account ontstaat bij de eerste keer;
#   - de organisatie 'gemeente' met de repository 'inhoud', gevuld uit gemeente-sjabloon/;
#   - het team 'ontwikkelaars' (schrijven), dat het portaal bijhoudt uit het recht Ontwikkelen;
#   - main beschermd: alleen via een pull request met een goedkeuring van een ander;
#   - de runner voor de controle, met een vast geheim (offline registratie).
HIER="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HIER/lib.sh"
moet_root
cd "$DF_REPO/compose"
ENV=.env
waarde() { grep -m1 "^$1=" "$ENV" 2>/dev/null | cut -d= -f2- | sed "s/^'//; s/'$//"; }
zet() {  # NAAM WAARDE: zetten of vervangen
  if grep -q "^$1=" "$ENV"; then sed -i "s|^$1=.*|$1=$2|" "$ENV"; else printf '%s=%s\n' "$1" "$2" >> "$ENV"; fi
}
D="$(waarde DOMEIN)"
GIT="https://git.$D"
fj() { docker compose exec -T forgejo forgejo "$@"; }

docker compose up -d forgejo >/dev/null
for _ in $(seq 1 60); do
  docker compose exec -T forgejo wget -qO- http://localhost:3000/api/healthz >/dev/null 2>&1 && break
  sleep 3
done
docker compose exec -T forgejo wget -qO- http://localhost:3000/api/healthz >/dev/null 2>&1 \
  || { waarschuw "Forgejo start niet; zie: sudo docker compose -f $DF_REPO/compose/compose.yml logs forgejo"; exit 1; }

# De beheerder en het token voor het portaal.
if ! fj admin user list --admin 2>/dev/null | awk '{print $2}' | grep -qx beheer; then
  fj admin user create --admin --username beheer --email "beheer@$D" --random-password \
    --must-change-password=false >/dev/null
  ok "Forgejo: beheerder aangemaakt"
fi
if [ -z "$(waarde FORGEJO_PORTAAL_TOKEN)" ]; then
  T="$(fj admin user generate-access-token --username beheer --token-name "portaal-$(date +%s)" --scopes all --raw | tr -d '\r\n')"
  [ -n "$T" ] || stop "Forgejo gaf geen token voor het portaal."
  zet FORGEJO_PORTAAL_TOKEN "$T"
  ok "Forgejo: token voor het portaal in compose/.env"
fi
T="$(waarde FORGEJO_PORTAAL_TOKEN)"
api() {  # PAD [curl-opties]
  local pad="$1"; shift
  curl -fsS -H "Authorization: token $T" -H "Content-Type: application/json" "$GIT/api/v1$pad" "$@"
}
api /version >/dev/null || stop "Forgejo is niet bereikbaar via $GIT (DNS-naam git.$D? Caddy?)."

# Inloggen via Keycloak.
DISCOVERY="https://id.$D/realms/datafundament/.well-known/openid-configuration"
GEHEIM="$(waarde GIT_OIDC_GEHEIM)"
if [ -n "$GEHEIM" ]; then
  BRON_ID="$(fj admin auth list 2>/dev/null | awk -F'\t' '$2 ~ /^keycloak *$/ {print $1}' | tr -d ' ' | head -1)"
  if [ -z "$BRON_ID" ]; then
    fj admin auth add-oauth --name keycloak --provider openidConnect --key df-git --secret "$GEHEIM" \
      --auto-discover-url "$DISCOVERY" --scopes "openid email profile" --skip-local-2fa >/dev/null
    ok "Forgejo: inloggen via Keycloak"
  else
    fj admin auth update-oauth --id "$BRON_ID" --key df-git --secret "$GEHEIM" --auto-discover-url "$DISCOVERY" >/dev/null
  fi
else
  waarschuw "Forgejo: nog geen client df-git in Keycloak (GIT_OIDC_GEHEIM); draai sudo ./server/keycloak.sh"
fi

# De organisatie, de repository en het team.
api /orgs/gemeente >/dev/null 2>&1 || {
  api /orgs -X POST -d '{"username":"gemeente","full_name":"Gemeente","visibility":"private"}' >/dev/null
  ok "Forgejo: organisatie gemeente"
}
if ! api /repos/gemeente/inhoud >/dev/null 2>&1; then
  api /orgs/gemeente/repos -X POST -d '{"name":"inhoud","private":true,"default_branch":"main","description":"Eigen inhoud van de gemeente op het Datafundament (DF-ADR-032)"}' >/dev/null
  W="$(mktemp -d)"
  cp -r "$DF_REPO/gemeente-sjabloon/." "$W/"
  ( cd "$W" && git init -q -b main && git add -A \
    && git -c user.name="Datafundament" -c user.email="beheer@$D" commit -qm "Begin: sjabloon voor de eigen inhoud (DF-ADR-032)" \
    && git -c http.extraHeader="Authorization: token $T" push -q "$GIT/gemeente/inhoud.git" main )
  rm -rf "$W"
  ok "Forgejo: repository gemeente/inhoud, gevuld uit het sjabloon"
fi
if ! api /orgs/gemeente/teams | jq -e '.[] | select(.name == "ontwikkelaars")' >/dev/null; then
  api /orgs/gemeente/teams -X POST -d '{"name":"ontwikkelaars","description":"Recht Ontwikkelen in het portaal (bijgehouden door het portaal)","permission":"write","includes_all_repositories":true,"can_create_org_repo":false,"units":["repo.code","repo.pulls","repo.issues","repo.actions"],"units_map":{"repo.code":"write","repo.pulls":"write","repo.issues":"write","repo.actions":"read"}}' >/dev/null
  ok "Forgejo: team ontwikkelaars"
fi
# Vier ogen: niets rechtstreeks op main, een pull request heeft een goedkeuring van een ander nodig.
if ! api /repos/gemeente/inhoud/branch_protections | jq -e '.[] | select(.rule_name == "main")' >/dev/null; then
  api /repos/gemeente/inhoud/branch_protections -X POST \
    -d '{"rule_name":"main","enable_push":false,"required_approvals":1,"block_on_rejected_reviews":true,"dismiss_stale_approvals":true}' >/dev/null
  ok "Forgejo: main beschermd (pull request met een goedkeuring)"
fi

# De runner: offline registratie met een vast geheim; de configuratie leest de runner uit compose/runner.
S="$(waarde FORGEJO_RUNNER_GEHEIM)"
UUID="$(fj forgejo-cli actions register --name dfc --scope gemeente --secret "$S" 2>/dev/null | tail -1 | tr -d '\r\n')"
if [ -n "$UUID" ]; then
  install -d -m 750 -o root -g 1000 runner
  umask 027
  cat > runner/config.yml.nieuw <<YML
# Gemaakt door server/git.sh (DF-ADR-032). Bevat het geheim van de runner.
log:
  level: info
runner:
  capacity: 1
  timeout: 1h
  labels:
    - "datafundament:host"
  envs:
    HTTPS_PROXY: http://werkplaats-uitgang:8888
    https_proxy: http://werkplaats-uitgang:8888
    NO_PROXY: localhost,127.0.0.1
cache:
  enabled: false
host:
  workdir_parent: /data/werk
server:
  connections:
    forgejo:
      url: $GIT/
      uuid: $UUID
      token: $S
YML
  umask 022
  chown root:1000 runner/config.yml.nieuw && chmod 640 runner/config.yml.nieuw
  if ! cmp -s runner/config.yml.nieuw runner/config.yml; then
    mv runner/config.yml.nieuw runner/config.yml
    docker compose up -d --force-recreate forgejo-runner >/dev/null
  else
    rm runner/config.yml.nieuw
    docker compose up -d forgejo-runner >/dev/null
  fi
  ok "Forgejo: runner 'dfc' voor de controle (label datafundament)"
else
  waarschuw "Forgejo: de runner kon niet worden geregistreerd; zie de logs van forgejo."
fi

# Het portaal kent Forgejo pas na een herstart met het token.
docker compose up -d portaal >/dev/null
ok "Forgejo draait op $GIT (repository gemeente/inhoud)"
