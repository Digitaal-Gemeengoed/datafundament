# De Werkplaats (DF-ADR-028): VS Code in de browser (code-server, MIT) met dezelfde
# Python, dlt, dbt en Dagster als het werk en de devcontainer. Eén container per
# ontwikkelaar, op een eigen afgeschermd netwerk: alleen naar buiten via de
# uitgang (GitHub, PyPI, Open VSX, Trino en Keycloak van het platform), niet naar
# de database, Garage, de kluis of Lakekeeper. Bouwen vanuit de root van de repo.
FROM python:3.13-slim

ARG CODE_SERVER=4.146.0
RUN apt-get update && apt-get install -y --no-install-recommends git curl ca-certificates less openssh-client procps \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 1000 --shell /bin/bash ontwikkelaar \
 && curl -fsSL "https://github.com/coder/code-server/releases/download/v${CODE_SERVER}/code-server-${CODE_SERVER}-linux-amd64.tar.gz" \
    | tar -xz -C /opt \
 && ln -s "/opt/code-server-${CODE_SERVER}-linux-amd64/bin/code-server" /usr/local/bin/code-server

COPY werk/requirements.txt werk/ontwikkelen.txt /tmp/
RUN pip install --no-cache-dir --root-user-action=ignore -r /tmp/requirements.txt -r /tmp/ontwikkelen.txt

COPY werkplaats/start.sh /usr/local/bin/werkplaats-start
USER ontwikkelaar
RUN python -c "import duckdb; [duckdb.install_extension(e) for e in ('httpfs', 'iceberg', 'spatial', 'postgres')]" \
 && for e in ms-python.python innoverio.vscode-dbt-power-user redhat.vscode-yaml; do code-server --install-extension "$e" || true; done
ENV DBT_TARGET=lokaal
EXPOSE 8080
ENTRYPOINT ["werkplaats-start"]
