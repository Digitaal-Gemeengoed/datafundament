# OpenBao op dfw: de sleutel van de kluis (DF-ADR-015). Naar het voorbeeld van
# oa-uitrol/openbao. Luistert zonder TLS, alleen op het WireGuard-adres
# (WireGuard versleutelt). Voor productie: TLS, en ontzegelen met een HSM (DF-ADR-033).

ui = false
disable_mlock = true

storage "raft" {
  path    = "/openbao/file"
  node_id = "df-kluis-1"
}

listener "tcp" {
  address     = "0.0.0.0:8200"
  tls_disable = true
}

# Automatisch ontzegelen met een vaste sleutel (DF-ADR-033): na een herstart gaat
# de kluis vanzelf open. De sleutel staat in .env op dfw (KLUIS_ONTZEGELSLEUTEL),
# niet in dit bestand en niet in git. Alleen voor de PoC: de sleutel staat op
# dezelfde server als de kluis. Productie: seal "pkcs11" met een HSM.
seal "static" {
  current_key_id = "df-kluis-1"
  current_key    = "env://BAO_ONTZEGELSLEUTEL"
}

api_addr     = "http://127.0.0.1:8200"
cluster_addr = "http://127.0.0.1:8201"

# Elke vraag om een HMAC in het auditlog (de invoer staat er gehasht in, niet als
# BSN). OpenBao 2 wil auditapparaten in de configuratie, niet via de API.
audit "file" "auditlog" {
  options {
    file_path = "/openbao/logs/audit.log"
  }
}
