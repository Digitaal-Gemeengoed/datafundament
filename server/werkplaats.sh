#!/usr/bin/env bash
# De werkplekken van de Werkplaats bijwerken (DF-ADR-028).
#
# Wie een werkplek krijgt, bepaalt het portaal: actieve accounts in een groep met
# het recht 'ontwikkelen'. Het portaal schrijft die lijst naar
# compose/poort/werkplaats.txt; dit script maakt er per persoon een container van,
# elk op een eigen afgeschermd netwerk, en zet Caddy en de lijst voor het portaal
# klaar. Draai het na het geven of afnemen van het recht:
#
#   sudo ./server/werkplaats.sh
#
# Een werkplek die niet meer op de lijst staat, wordt gestopt; de map (volume)
# blijft, zodat niets verloren gaat. Weggooien: docker volume rm datafundament_werkplek-<naam>.
set -euo pipefail
DF_REPO="$(cd "$(dirname "$0")/.." && pwd)"
C="$DF_REPO/compose"
LIJST="$C/poort/werkplaats.txt"
OVERRIDE="$C/compose.override.yml"
EXTRA="$C/caddy/extra"
install -d -m 755 "$EXTRA"
[ -f "$LIJST" ] || install -m 644 -o 1000 -g 1000 /dev/null "$LIJST"

# naam: het deel voor de @, alleen a-z0-9, plus vier tekens van een hash (uniek en stabiel).
naam() { local e="$1"; local v="${e%@*}"; v="$(printf '%s' "$v" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9' '-' | sed 's/-\+/-/g;s/^-//;s/-$//' | cut -c1-20)";
         printf '%s-%s' "${v:-werkplek}" "$(printf '%s' "$e" | tr 'A-Z' 'a-z' | sha256sum | cut -c1-4)"; }

mapfile -t EMAILS < <(grep -E '^[^#[:space:]]+@[^[:space:]]+$' "$LIJST" | tr 'A-Z' 'a-z' | sort -u)

{
  echo "# Gemaakt door server/werkplaats.sh; niet met de hand wijzigen (DF-ADR-028)."
  if [ "${#EMAILS[@]}" -eq 0 ]; then echo "services: {}"; else echo "services:"; fi
  if [ "${#EMAILS[@]}" -gt 0 ]; then
    echo "  caddy:"
    echo "    networks: [default$(for e in "${EMAILS[@]}"; do printf ', wp-%s' "$(naam "$e")"; done)]"
    echo "  werkplaats-uitgang:"
    echo "    networks: [default$(for e in "${EMAILS[@]}"; do printf ', wp-%s' "$(naam "$e")"; done)]"
  fi
  for e in "${EMAILS[@]}"; do
    n="$(naam "$e")"
    cat <<YML
  werkplek-$n:
    image: datafundament-werkplaats:latest
    restart: unless-stopped
    environment:
      WERKPLEK_EMAIL: "$e"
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
  if [ "${#EMAILS[@]}" -gt 0 ]; then
    echo "networks:"
    for e in "${EMAILS[@]}"; do echo "  wp-$(naam "$e"):"; echo "    internal: true"; done
    echo "volumes:"
    for e in "${EMAILS[@]}"; do echo "  werkplek-$(naam "$e"):"; done
  fi
} > "$OVERRIDE.nieuw"
mv "$OVERRIDE.nieuw" "$OVERRIDE"

# Caddy: inloggen via de eigen poort (oauth2-proxy, lijst werkplaats.txt), dan naar
# de eigen werkplek; wie geen werkplek heeft, krijgt 403. De kop met het e-mailadres
# komt alleen van de poort: wat een bezoeker zelf meestuurt, gaat eerst weg.
{
  echo "# Gemaakt door server/werkplaats.sh (DF-ADR-028)."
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
  for e in "${EMAILS[@]}"; do echo "				$e werkplek-$(naam "$e"):8080"; done
  echo "				default \"\""
  echo "			}"
  echo "			@geen expression \`{werkplek} == \"\"\`"
  echo "			respond @geen \"Je hebt nog geen werkplek. Vraag het recht 'ontwikkelen' aan; daarna maakt de beheerder hem aan (sudo ./server/werkplaats.sh).\" 403"
  echo "			reverse_proxy {werkplek}"
  echo "		}"
  echo "	}"
  echo "}"
} > "$EXTRA/werkplaats.caddy"

# Voor het portaal: welke werkplekken er zijn (de pagina Ontwikkelen).
printf '%s\n' "${EMAILS[@]}" > "$C/poort/werkplekken.txt.nieuw"
chown 1000:1000 "$C/poort/werkplekken.txt.nieuw" 2>/dev/null || true
mv "$C/poort/werkplekken.txt.nieuw" "$C/poort/werkplekken.txt"

cd "$C"
if [ "${1:-}" != "--alleen-bestanden" ]; then
  [ "${#EMAILS[@]}" -eq 0 ] || docker compose --profile bouw build werkplaats-beeld >/dev/null
  docker compose up -d --remove-orphans werkplaats-uitgang caddy $(for e in "${EMAILS[@]}"; do printf 'werkplek-%s ' "$(naam "$e")"; done) >/dev/null
  docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 || docker compose restart caddy >/dev/null
  echo "  ✓ Werkplaats: ${#EMAILS[@]} werkplek(ken)"
fi
