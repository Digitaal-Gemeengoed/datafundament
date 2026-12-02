#!/bin/sh
# Alleen deze adressen (reguliere expressies op de hostnaam); de rest weigert de proxy.
set -eu
D=$(printf '%s' "${DOMEIN:?}" | sed 's/\./\\./g')
cat > /etc/tinyproxy/filter <<FILTER
^github\.com$
\.github\.com$
\.githubusercontent\.com$
^pypi\.org$
^files\.pythonhosted\.org$
^open-vsx\.org$
\.open-vsx\.org$
^openvsxorg\.blob\.core\.windows\.net$
^extensions\.duckdb\.org$
^trino\.${D}$
^id\.${D}$
^git\.${D}$
^bitbucket\.org$
\.bitbucket\.org$
FILTER
cat > /etc/tinyproxy/tinyproxy.conf <<CONF
User nobody
Group nobody
Port 8888
Listen 0.0.0.0
Timeout 600
MaxClients 50
LogLevel Notice
ConnectPort 443
Filter "/etc/tinyproxy/filter"
FilterType ere
FilterDefaultDeny Yes
FilterCaseSensitive Off
DisableViaHeader Yes
CONF
exec tinyproxy -d -c /etc/tinyproxy/tinyproxy.conf
