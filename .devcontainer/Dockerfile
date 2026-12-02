# Eén ontwikkelomgeving voor het Datafundament (DF-ADR-028): dezelfde Python,
# dlt, dbt en Dagster als in het werk-image, plus de tests. Voor VS Code
# (Dev Containers) en als basis voor de Werkplaats (code-server) in het platform.
FROM python:3.13-slim

RUN apt-get update && apt-get install -y --no-install-recommends git curl ca-certificates less \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 1000 --shell /bin/bash ontwikkelaar

COPY werk/requirements.txt werk/ontwikkelen.txt /tmp/
RUN pip install --no-cache-dir --root-user-action=ignore -r /tmp/requirements.txt -r /tmp/ontwikkelen.txt

USER ontwikkelaar
# De DuckDB-extensies alvast, zodat dbt ook zonder internet werkt.
RUN python -c "import duckdb; [duckdb.install_extension(e) for e in ('httpfs', 'iceberg', 'spatial', 'postgres')]"
ENV DBT_TARGET=lokaal
