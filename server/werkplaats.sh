#!/usr/bin/env bash
# De beheerdienst van de Werkplaats (DF-ADR-028, DF-ADR-029).
#
# Wat er moet zijn, bepaalt het portaal (pagina Werkplaatsen). Het schrijft
# compose/poort/werkplekken-gewenst.txt, per regel "e-mail aan|uit|weg". Dit script
# voert dat uit en schrijft de stand terug naar compose/poort/werkplekken-stand.json.
# Het portaal zelf kan niet bij Docker, en krijgt dat ook niet.
#
#   aan  een eigen container (code-server), op een eigen afgeschermd netwerk;
#   uit  de container weg, de gegevens (volume) blijven;
#   weg  container, netwerk en gegevens weg.
#
# Een werkplek draait alleen voor wie ook het recht 'ontwikkelen' heeft
# (compose/poort/werkplaats.txt, ook van het portaal), en niet meer dan
# WERKPLEKKEN_MAX tegelijk (compose/.env, standaard 4).
#
# Aanroepen:
#   sudo ./server/werkplaats.sh                     alles: image bouwen, uitvoeren, stand
#   ./server/werkplaats.sh --volg                   systemd (df-werkplaats): uitvoeren als er
#                                                   iets veranderd is, en de stand
#   ./server/werkplaats.sh --alleen-bestanden       alleen de bestanden voor compose en Caddy
set -euo pipefail
DF_REPO="$(cd "$(dirname "$0")/.." && pwd)"
C="$DF_REPO/compose"
P="$C/poort"
LIJST="$P/werkplaats.txt"
GEWENST="$P/werkplekken-gewenst.txt"
STAND="$P/werkplekken-stand.json"
OVERRIDE="$C/compose.override.yml"
EXTRA="$C/caddy/extra"
STAAT=/var/lib/df-werkplaats
MODUS="${1:-}"
HARTSLAG=/home/ontwikkelaar/.local/share/code-server/heartbeat

install -d -m 755 "$EXTRA"
[ -f "$LIJST" ] || install -m 644 -o 1000 -g 1000 /dev/null "$LIJST"
[ -f "$GEWENST" ] || install -m 644 -o 1000 -g 1000 /dev/null "$GEWENST"
if [ "$MODUS" != "--alleen-bestanden" ]; then
  install -d -m 700 "$STAAT"
  exec 9>/run/lock/df-werkplaats.lock
  flock -w 300 9
fi

MAX="$(sed -n 's/^WERKPLEKKEN_MAX=\([0-9]\+\)$/\1/p' "$C/.env" 2>/dev/null | tail -1)"
MAX="${MAX:-4}"
# De repository met de eigen inhoud van de gemeente (DF-ADR-032), zoals het portaal hem instelt.
INHOUD_URL=""
if [ -f "$C/inhoud/repo.json" ]; then
  INHOUD_URL="$(jq -r '.cloneUrl // ""' "$C/inhoud/repo.json" 2>/dev/null || true)"
  [[ "$INHOUD_URL" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/[A-Za-z0-9._/-]+$ ]] || INHOUD_URL=""
fi

# naam: het deel voor de @, alleen a-z0-9, plus vier tekens van een hash (uniek en stabiel).
naam() { local e="$1"; local v="${e%@*}"; v="$(printf '%s' "$v" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9' '-' | sed 's/-\+/-/g;s/^-//;s/-$//' | cut -c1-20)";
         printf '%s-%s' "${v:-werkplek}" "$(printf '%s' "$e" | tr 'A-Z' 'a-z' | sha256sum | cut -c1-4)"; }

# Wat het portaal wil. Alleen regels die precies kloppen: dit script draait als root.
EMAILRE='^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$'
declare -A WENS=() RECHT=() OPM=()
while read -r e w rest; do
  e="$(printf '%s' "${e:-}" | tr 'A-Z' 'a-z')"
  if [[ "$e" =~ $EMAILRE ]] && [[ "${w:-}" =~ ^(aan|uit|weg)$ ]] && [ -z "${rest:-}" ]; then WENS[$e]="$w"; fi
done < <(grep -v '^#' "$GEWENST" || true)
while read -r e; do e="$(printf "%s" "$e" | tr "A-Z" "a-z")"; if [[ "$e" =~ $EMAILRE ]]; then RECHT[$e]=1; fi; done < <(grep -v '^#' "$LIJST" || true)

AAN=() UIT=() WEG=()
for e in $(printf '%s\n' "${!WENS[@]}" | sort); do
  case "${WENS[$e]}" in
    aan)
      if [ -z "${RECHT[$e]:-}" ]; then OPM[$e]=geen-recht; UIT+=("$e")
      elif [ "${#AAN[@]}" -ge "$MAX" ]; then OPM[$e]=limiet; UIT+=("$e")
      else AAN+=("$e"); fi ;;
    uit) UIT+=("$e") ;;
    weg) WEG+=("$e") ;;
  esac
done

schrijf_bestanden() {
  {
    echo "# Gemaakt door server/werkplaats.sh; niet met de hand wijzigen (DF-ADR-029)."
    echo "# Alleen de werkplekken die aan staan. Netwerken maakt het script zelf."
    if [ "${#AAN[@]}" -eq 0 ]; then echo "services: {}"; else echo "services:"; fi
    for e in "${AAN[@]}"; do
      n="$(naam "$e")"
      cat <<YML
  werkplek-$n:
    image: datafundament-werkplaats:latest
    container_name: df-werkplek-$n
    restart: unless-stopped
    # Netjes stoppen (DF-ADR-030): tini geeft het signaal door aan code-server, dat
    # dan zijn staat wegschrijft; daarna pas weg. Alles in /home/ontwikkelaar blijft.
    init: true
    stop_grace_period: 30s
    environment:
      WERKPLEK_EMAIL: "$e"
      WERKPLEK_INHOUD_URL: "$INHOUD_URL"
      HTTPS_PROXY: http://werkplaats-uitgang:8888
      HTTP_PROXY: http://werkplaats-uitgang:8888
      https_proxy: http://werkplaats-uitgang:8888
      http_proxy: http://werkplaats-uitgang:8888
      NO_PROXY: localhost,127.0.0.1
    volumes:
      - werkplek-$n:/home/ontwikkelaar
    networks: [wp-$n]
    mem_limit: 3g
    cpus: 2
    pids_limit: 512
    security_opt: ["no-new-privileges:true"]
    cap_drop: [ALL]
YML
    done
    if [ "${#AAN[@]}" -gt 0 ]; then
      echo "networks:"
      for e in "${AAN[@]}"; do n="$(naam "$e")"; printf '  wp-%s:\n    name: df-wp-%s\n    external: true\n' "$n" "$n"; done
      echo "volumes:"
      for e in "${AAN[@]}"; do echo "  werkplek-$(naam "$e"):"; done
    fi
  } > "$OVERRIDE.nieuw"
  mv "$OVERRIDE.nieuw" "$OVERRIDE"

  # Caddy: inloggen via de eigen poort (oauth2-proxy, lijst werkplaats.txt), dan naar
  # de eigen werkplek. De kop met het e-mailadres komt alleen van de poort: wat een
  # bezoeker zelf meestuurt, gaat eerst weg.
  {
    echo "# Gemaakt door server/werkplaats.sh (DF-ADR-029)."
    echo "werkplaats.{\$DOMEIN} {"
    echo "	header {"
    echo "		X-Robots-Tag \"noindex, nofollow\""
    echo "		Referrer-Policy no-referrer"
    echo "		Strict-Transport-Security \"max-age=31536000\""
    echo "		-Server"
    echo "	}"
    echo "	handle /oauth2/* {"
    echo "		reverse_proxy poort-werkplaats:4180 {"
    echo "			header_up X-Real-IP {remote_host}"
    echo "			header_up X-Forwarded-Uri {uri}"
    echo "		}"
    echo "	}"
    echo "	handle {"
    echo "		route {"
    echo "			request_header -X-Auth-Request-Email"
    echo "			forward_auth poort-werkplaats:4180 {"
    echo "				uri /oauth2/auth"
    echo "				header_up X-Real-IP {remote_host}"
    echo "				copy_headers X-Auth-Request-Email"
    echo "				@uit status 401"
    echo "				handle_response @uit {"
    echo "					redir * /oauth2/start?rd={scheme}://{host}{uri}"
    echo "				}"
    echo "			}"
    echo "			map {http.request.header.X-Auth-Request-Email} {werkplek} {"
    for e in "${AAN[@]}"; do echo "				$e df-werkplek-$(naam "$e"):8080"; done
    for e in "${UIT[@]}"; do echo "				$e uit"; done
    echo "				default \"\""
    echo "			}"
    echo "			@geen expression \`{werkplek} == \"\"\`"
    echo "			respond @geen \"Je hebt nog geen werkplek. De beheerder maakt hem aan in het portaal (Werkplaatsen).\" 403"
    echo "			@gestopt expression \`{werkplek} == \"uit\"\`"
    echo "			respond @gestopt \"Je werkplek staat uit. Start hem in het portaal, onder Ontwikkelen; na een halve minuut kun je hier verder.\" 503"
    echo "			reverse_proxy {werkplek}"
    echo "		}"
    echo "	}"
    echo "}"
  } > "$EXTRA/werkplaats.caddy.nieuw"
  if cmp -s "$EXTRA/werkplaats.caddy.nieuw" "$EXTRA/werkplaats.caddy"; then rm "$EXTRA/werkplaats.caddy.nieuw"; CADDY_ANDERS=0
  else mv "$EXTRA/werkplaats.caddy.nieuw" "$EXTRA/werkplaats.caddy"; CADDY_ANDERS=1; fi
}

CADDY_ANDERS=0
schrijf_bestanden
if [ "$MODUS" = "--alleen-bestanden" ]; then
  # De override verwijst naar de netwerken van de werkplekken: die moeten er zijn,
  # anders weigert 'docker compose up' de hele stack.
  if command -v docker >/dev/null; then
    for e in "${AAN[@]}"; do
      net="df-wp-$(naam "$e")"
      docker network inspect "$net" >/dev/null 2>&1 || docker network create --internal --label nl.datafundament.werkplaats=1 "$net" >/dev/null
    done
  fi
  exit 0
fi

cd "$C"
cid() { docker compose ps -q "$1" 2>/dev/null | head -1; }
heeft_net() { docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$1" 2>/dev/null | tr ' ' '\n' | grep -qx "$2"; }
# Caddy en de uitgang horen op het netwerk van elke werkplek die aan staat. Ook na het
# opnieuw maken van Caddy (installatiescript): daarom bij elke ronde nagelopen.
verbind() {
  local caddy uitgang
  caddy="$(cid caddy)"; uitgang="$(cid werkplaats-uitgang)"
  for e in "${AAN[@]}"; do
    local net="df-wp-$(naam "$e")"
    docker network inspect "$net" >/dev/null 2>&1 || docker network create --internal --label nl.datafundament.werkplaats=1 "$net" >/dev/null
    for c in $caddy $uitgang; do heeft_net "$c" "$net" || docker network connect "$net" "$c"; done
  done
}

toepassen() {
  if [ "${#AAN[@]}" -gt 0 ]; then
    if [ "$MODUS" = "" ] || ! docker image inspect datafundament-werkplaats:latest >/dev/null 2>&1; then
      docker compose --profile bouw build werkplaats-beeld >/dev/null
    fi
  fi
  docker compose up -d werkplaats-uitgang >/dev/null
  verbind
  # Wat aan staat, start; wat niet meer in de override staat (uit, weg), gaat weg.
  docker compose up -d --remove-orphans werkplaats-uitgang $(for e in "${AAN[@]}"; do printf 'werkplek-%s ' "$(naam "$e")"; done) >/dev/null
  # Netwerken van werkplekken die niet meer aan staan: opruimen (gegevens blijven).
  local caddy uitgang aan=" "
  caddy="$(cid caddy)"; uitgang="$(cid werkplaats-uitgang)"
  for e in "${AAN[@]}"; do aan+="df-wp-$(naam "$e") "; done
  for net in $(docker network ls --filter label=nl.datafundament.werkplaats=1 --format '{{.Name}}'); do
    case "$aan" in *" $net "*) continue ;; esac
    for c in $caddy $uitgang; do if heeft_net "$c" "$net"; then docker network disconnect -f "$net" "$c"; fi; done
    docker network rm "$net" >/dev/null 2>&1 || true
  done
  # Weggooien: ook de gegevens.
  touch "$STAAT/verwijderd"
  for e in "${WEG[@]}"; do
    n="$(naam "$e")"
    docker rm -f "df-werkplek-$n" >/dev/null 2>&1 || true
    docker volume ls -q --filter "label=com.docker.compose.volume=werkplek-$n" | xargs -r docker volume rm >/dev/null
    grep -qx "$e" "$STAAT/verwijderd" || echo "$e" >> "$STAAT/verwijderd"
  done
  if [ "$CADDY_ANDERS" = 1 ] || [ "$MODUS" = "" ]; then
    docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 || docker compose restart caddy >/dev/null
  fi
}

# Uitvoeren: altijd bij de volledige aanroep; via systemd alleen als er iets veranderd is.
HASH="$( { cat "$GEWENST" "$LIJST"; echo "$MAX $INHOUD_URL"; } | sha256sum | cut -c1-64)"
if [ "$MODUS" = "" ] || [ "$(cat "$STAAT/toegepast" 2>/dev/null)" != "$HASH" ]; then
  toepassen
  echo "$HASH" > "$STAAT/toegepast"
else
  verbind
fi

# De stand voor het portaal.
touch "$STAAT/verwijderd"
grep -xF -f <(for e in "${WEG[@]}"; do echo "$e"; done; echo "#geen#") "$STAAT/verwijderd" > "$STAAT/verwijderd.nieuw" || true
mv "$STAAT/verwijderd.nieuw" "$STAAT/verwijderd"
declare -A GEHEUGEN=()
DRAAIT="$(docker ps --filter 'name=^df-werkplek-' --format '{{.Names}}')"
if [ -n "$DRAAIT" ]; then
  while IFS='|' read -r c m; do GEHEUGEN[$c]="$m"; done < <(docker stats --no-stream --format '{{.Name}}|{{.MemUsage}}' $DRAAIT 2>/dev/null || true)
fi
json_tekst() { if [ -n "$1" ]; then printf '"%s"' "$1"; else printf 'null'; fi; }
{
  printf '{"bijgewerkt": %s, "max": %s, "werkplekken": [' "$(date +%s)" "$MAX"
  eerste=1
  for e in "${AAN[@]}" "${UIT[@]}"; do
    n="$(naam "$e")"; c="df-werkplek-$n"
    staat="$(docker inspect -f '{{.State.Status}}|{{.State.StartedAt}}' "$c" 2>/dev/null || echo 'ontbreekt|')"
    status="${staat%%|*}"; gestart="${staat#*|}"
    activiteit=""
    if [ "$status" = running ]; then activiteit="$(timeout 5 docker exec "$c" stat -c %Y "$HARTSLAG" 2>/dev/null || true)"; fi
    [[ "$activiteit" =~ ^[0-9]+$ ]] || activiteit=null
    [ "$eerste" = 1 ] || printf ','
    eerste=0
    printf '\n  {"email": "%s", "naam": "%s", "container": "%s", "gestart": %s, "activiteit": %s, "geheugen": %s, "opmerking": %s}' \
      "$e" "$n" "$status" "$(json_tekst "$([ "$status" = ontbreekt ] || echo "$gestart")")" "$activiteit" \
      "$(json_tekst "${GEHEUGEN[$c]:-}")" "$(json_tekst "${OPM[$e]:-}")"
  done
  printf '\n], "verwijderd": ['
  eerste=1
  while read -r e; do [ -n "$e" ] || continue; [ "$eerste" = 1 ] || printf ', '; eerste=0; printf '"%s"' "$e"; done < "$STAAT/verwijderd"
  printf ']}\n'
} > "$STAND.nieuw"
chmod 644 "$STAND.nieuw"
mv "$STAND.nieuw" "$STAND"

[ "$MODUS" = "" ] && echo "  ✓ Werkplaats: ${#AAN[@]} werkplek(ken) aan, ${#UIT[@]} uit (maximum $MAX)"
exit 0
