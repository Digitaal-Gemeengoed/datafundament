# De uitgang van de Werkplaats (DF-ADR-028): een proxy (tinyproxy) die alleen naar
# een vaste lijst adressen doorlaat. De werkplekken hebben geen andere weg naar buiten.
FROM alpine:3.22
RUN apk add --no-cache tinyproxy
COPY start.sh /start.sh
EXPOSE 8888
ENTRYPOINT ["/bin/sh", "/start.sh"]
