# De runner van Forgejo (DF-ADR-032): het image van een werkplek (Python, dbt, dlt,
# DuckDB-extensies) met forgejo-runner erbij. Jobs draaien in dit image zelf
# (label datafundament:host), zonder Docker.
ARG BASIS=datafundament-werkplaats:latest
FROM ${BASIS}
USER root
ARG RUNNER_VERSIE=12.12.0
RUN set -eu; cd /tmp; \
    f="forgejo-runner-${RUNNER_VERSIE}-linux-amd64"; \
    curl -fsSLO "https://code.forgejo.org/forgejo/runner/releases/download/v${RUNNER_VERSIE}/${f}"; \
    curl -fsSLO "https://code.forgejo.org/forgejo/runner/releases/download/v${RUNNER_VERSIE}/${f}.sha256"; \
    sha256sum -c "${f}.sha256"; \
    install -m 755 "${f}" /usr/local/bin/forgejo-runner; rm -f "${f}" "${f}.sha256"; \
    install -d -o ontwikkelaar -g ontwikkelaar /data
USER ontwikkelaar
WORKDIR /data
ENTRYPOINT []
CMD ["forgejo-runner", "daemon", "--config", "/etc/runner/config.yml"]
