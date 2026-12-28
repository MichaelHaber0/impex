#!/usr/bin/env bash
# Sets up IMPEX's own model server on a fresh Ubuntu 24.04 machine (ADR-0416). create.sh hands it to the new Oracle server,
# which runs it once by itself; it can be run again without harm. Needs: MODEL_HOST_KEY (the password), and optionally
# MODEL_HOST_NAME (its name; by default made from its public address) and MODEL_HOST_FROM (where these files are);
# MODEL_HOST_BIND (one address to listen on) is for the test on GitHub's machine.
set -euo pipefail
FROM="${MODEL_HOST_FROM:-https://raw.githubusercontent.com/MichaelHaber0/impex/main/deploy/model-host}"
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
[ "${#MODEL_HOST_KEY}" -ge 32 ] || { echo "MODEL_HOST_KEY must have 32 signs or more"; exit 1; }
export DEBIAN_FRONTEND=noninteractive

if [ -z "${MODEL_HOST_NAME:-}" ]; then
  IP=""
  for _ in $(seq 1 30); do IP="$(curl -4fsS --max-time 10 https://checkip.amazonaws.com || true)"; [ -n "$IP" ] && break; sleep 5; done
  [[ "$IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "no public address found"; exit 1; }
  MODEL_HOST_NAME="${IP//./-}.sslip.io"
fi

apt-get update -q
apt-get install -yq curl ca-certificates zstd nodejs caddy unattended-upgrades

# 4 GB of swap, so a big model beside the system slows down instead of being killed.
if ! swapon --show | grep -q /swapfile; then
  [ -f /swapfile ] || { fallocate -l 4G /swapfile; chmod 600 /swapfile; mkswap /swapfile >/dev/null; }
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# IMPEX's own computer (ADR-0469) gets its part of the disk now, before the gateway fills the rest with models.
install -d -m 755 /opt/impex-computer
for f in Dockerfile computer.mjs setup.sh run.sh impex-computer.service; do curl -fsSL --retry 5 "$FROM/computer/$f" -o "/opt/impex-computer/$f"; done
bash /opt/impex-computer/setup.sh disk || echo "no room was made for IMPEX's own computer"

# Ollama, from its makers. Its installer leaves the service off on a machine that is still starting; it is switched on below. It listens on this computer only and keeps one model loaded.
curl -fsSL https://ollama.com/install.sh | sh
mkdir -p /etc/systemd/system/ollama.service.d
cat > /etc/systemd/system/ollama.service.d/impex.conf <<'UNIT'
[Service]
Environment=OLLAMA_HOST=127.0.0.1:11434 OLLAMA_MAX_LOADED_MODELS=1 OLLAMA_NUM_PARALLEL=1 OLLAMA_NO_CLOUD=1 OLLAMA_KV_CACHE_TYPE=q8_0 OLLAMA_FLASH_ATTENTION=1
UNIT

install -d -m 755 /opt/impex-models
for f in gateway.mjs models.json; do curl -fsSL --retry 5 "$FROM/$f" -o "/opt/impex-models/$f.new"; mv "/opt/impex-models/$f.new" "/opt/impex-models/$f"; done
id impex-models >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin impex-models
install -d -m 750 -o root -g impex-models /etc/impex-models
(umask 077; printf '%s\n' "$MODEL_HOST_KEY" > /etc/impex-models/key)
chown root:impex-models /etc/impex-models/key; chmod 640 /etc/impex-models/key

cat > /etc/systemd/system/impex-models.service <<'UNIT'
[Unit]
Description=IMPEX model server: the door before Ollama (ADR-0416)
After=network-online.target ollama.service
Wants=network-online.target ollama.service
[Service]
User=impex-models
StateDirectory=impex-models
ExecStart=/usr/bin/node /opt/impex-models/gateway.mjs
Restart=always
RestartSec=5
NoNewPrivileges=yes
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
MemoryMax=300M
[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/caddy/Caddyfile <<CADDY
$MODEL_HOST_NAME {${MODEL_HOST_BIND:+
	bind $MODEL_HOST_BIND}
	reverse_proxy 127.0.0.1:8080 {
		flush_interval -1
	}
}
CADDY

# Ubuntu's own unit gives up for good when Caddy fails to start once. Seen on 2026-12-27: port 443 was taken for a moment.
mkdir -p /etc/systemd/system/caddy.service.d
cat > /etc/systemd/system/caddy.service.d/impex.conf <<'UNIT'
[Unit]
StartLimitIntervalSec=0
[Service]
Restart=always
RestartSec=5
UNIT

# Oracle's Ubuntu closes every port but 22 in the machine itself as well: open the two web ports, before its closing rule.
for p in 80 443; do
  iptables -C INPUT -p tcp --dport "$p" -m state --state NEW -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport "$p" -m state --state NEW -j ACCEPT
done
# Without the computer's own rules: they are set again at each of its starts.
mkdir -p /etc/iptables && iptables-save | grep -vi -e netavark -e '10\.89\.77\.' > /etc/iptables/rules.v4

systemctl daemon-reload
systemctl enable ollama impex-models caddy
systemctl restart ollama impex-models
systemctl restart caddy || echo "the web server did not start at once, it tries again by itself"
for _ in $(seq 1 60); do systemctl is-active -q caddy && break; sleep 2; done
systemctl is-active -q caddy || { echo "the web server does not start; on its ports now:"; ss -ltnp '( sport = :80 or sport = :443 )'; journalctl -u caddy --no-pager -n 20; exit 1; }
echo "IMPEX model server is set up at https://$MODEL_HOST_NAME"

# Last, because the models must work without it. It takes about ten minutes; the setup may be run again when it fails.
bash /opt/impex-computer/setup.sh build && echo "IMPEX's own computer is set up beside it" || echo "IMPEX's own computer could not be set up; the model server works without it"
