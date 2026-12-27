#!/usr/bin/env bash
# Makes IMPEX's own model server in your Oracle account, inside what Oracle gives for free (ADR-0416).
# Run it in Oracle's Cloud Shell (the >_ button at the top of the Oracle page), which is signed in as you already:
#   bash <(curl -fsSL https://raw.githubusercontent.com/MichaelHaber0/impex/main/deploy/model-host/create.sh)
#
# It never goes above the free allowance: 2 Arm cores and 12 GB of memory in all, and 200 GB of disk in all, counting what
# you have already. If that is used up, it stops and says so. It changes nothing of the servers you have.
set -euo pipefail
NAME=impex-models
FREE_CORES=2; FREE_MEMORY=12; FREE_DISK=200; LEAST_DISK=50; MOST_DISK=150
FROM="${MODEL_HOST_FROM:-https://raw.githubusercontent.com/MichaelHaber0/impex/main/deploy/model-host}"
PAUSE="${MODEL_HOST_PAUSE:-60}"; TRIES="${MODEL_HOST_TRIES:-600}"
say() { printf '\n%s\n' "$*"; }
stop() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }
command -v oci >/dev/null && command -v jq >/dev/null || stop "run this in Oracle's Cloud Shell: the >_ button at the top of the Oracle page."

TENANCY="${OCI_TENANCY:-$(awk -F= '/^tenancy/{gsub(/ /,"",$2);print $2;exit}' "${OCI_CLI_CONFIG_FILE:-$HOME/.oci/config}" 2>/dev/null || true)}"
[ -n "$TENANCY" ] || stop "your Oracle account was not found. Open Cloud Shell again and retry."
# Free servers exist only in the account's home region: everything below is done there.
HOME_REGION="$(oci iam region-subscription list --tenancy-id "$TENANCY" | jq -r '.data[] | select(."is-home-region") | ."region-name"')"
[ -n "$HOME_REGION" ] || stop "the home region of your account was not found."
o() { oci --region "$HOME_REGION" "$@"; }
list() { local out; out="$(o "$@" --all)"; [ -n "$out" ] || out='{"data":[]}'; printf '%s' "$out"; }

say "Looking at what your account uses already ..."
COMPARTMENTS="$TENANCY $(list iam compartment list --compartment-id "$TENANCY" --compartment-id-in-subtree true --access-level ACCESSIBLE | jq -r '.data[] | select(."lifecycle-state"=="ACTIVE") | .id' | tr '\n' ' ')"
ZONES="$(list iam availability-domain list --compartment-id "$TENANCY" | jq -r '.data[].name')"
SERVERS='[]'; CORES=0; MEMORY=0; DISK=0
for c in $COMPARTMENTS; do
  here="$(list compute instance list --compartment-id "$c" | jq '[.data[] | select(."lifecycle-state" != "TERMINATED" and ."lifecycle-state" != "TERMINATING")]')"
  SERVERS="$(jq -n --argjson a "$SERVERS" --argjson b "$here" '$a + $b')"
  volumes="$(list bv volume list --compartment-id "$c" | jq '[.data[] | select(."lifecycle-state" != "TERMINATED") | ."size-in-gbs"] | add // 0')"
  DISK=$((DISK + volumes))
  for z in $ZONES; do
    boots="$(list bv boot-volume list --compartment-id "$c" --availability-domain "$z" | jq '[.data[] | select(."lifecycle-state" != "TERMINATED") | ."size-in-gbs"] | add // 0')"
    DISK=$((DISK + boots))
  done
done
if [ "$(jq --arg n "$NAME" '[.[] | select(."display-name"==$n)] | length' <<<"$SERVERS")" != 0 ]; then stop "there is a server named $NAME already. Nothing was changed."; fi
CORES="$(jq '[.[] | select(.shape | startswith("VM.Standard.A1")) | ."shape-config".ocpus] | add // 0 | ceil' <<<"$SERVERS")"
MEMORY="$(jq '[.[] | select(.shape | startswith("VM.Standard.A1")) | ."shape-config"."memory-in-gbs"] | add // 0 | ceil' <<<"$SERVERS")"
CORES=$((FREE_CORES - CORES)); MEMORY=$((FREE_MEMORY - MEMORY)); ROOM=$((FREE_DISK - DISK))
echo "Free and unused: $CORES Arm cores, $MEMORY GB of memory, $ROOM GB of disk."
[ "$CORES" -ge "$FREE_CORES" ] && [ "$MEMORY" -ge "$FREE_MEMORY" ] || stop "the free Arm server is in use already, so another one could cost money. Nothing was made."
[ "$ROOM" -ge "$LEAST_DISK" ] || stop "only $ROOM GB of the free 200 GB of disk are left, and $LEAST_DISK are needed. Nothing was made."
SIZE=$((ROOM < MOST_DISK ? ROOM : MOST_DISK))

# The new server goes into the network your running server uses; that network's own rules stay as they are.
SUBNET=""
for id in $(jq -r '.[] | select(."lifecycle-state"=="RUNNING") | .id' <<<"$SERVERS"); do
  SUBNET="$(o compute instance list-vnics --instance-id "$id" | jq -r '[.data[] | select(."public-ip" != null)][0]."subnet-id" // empty')"
  [ -n "$SUBNET" ] && break
done
[ -n "$SUBNET" ] || stop "no running server with a public address was found in $HOME_REGION, so there is no network to join. Tell IMPEX's developer this line."
VCN="$(o network subnet get --subnet-id "$SUBNET" | jq -r '.data."vcn-id"')"

GROUP="$(list network nsg list --compartment-id "$TENANCY" --vcn-id "$VCN" --display-name "$NAME" | jq -r '[.data[] | select(."lifecycle-state"=="AVAILABLE")][0].id // empty')"
if [ -z "$GROUP" ]; then
  say "Making the rule that opens the two web ports for the new server only ..."
  GROUP="$(o network nsg create --compartment-id "$TENANCY" --vcn-id "$VCN" --display-name "$NAME" --wait-for-state AVAILABLE | jq -r .data.id)"
  o network nsg rules add --nsg-id "$GROUP" --security-rules '[{"direction":"INGRESS","protocol":"6","source":"0.0.0.0/0","sourceType":"CIDR_BLOCK","tcpOptions":{"destinationPortRange":{"min":80,"max":80}}},{"direction":"INGRESS","protocol":"6","source":"0.0.0.0/0","sourceType":"CIDR_BLOCK","tcpOptions":{"destinationPortRange":{"min":443,"max":443}}}]' >/dev/null
fi

IMAGE="$(o compute image list --compartment-id "$TENANCY" --operating-system "Canonical Ubuntu" --operating-system-version "24.04" --shape VM.Standard.A1.Flex --sort-by TIMECREATED --sort-order DESC | jq -r '.data[0].id // empty')"
[ -n "$IMAGE" ] || stop "Oracle's Ubuntu 24.04 for Arm was not found."

DIR="$(mktemp -d)"; trap 'rm -rf "$DIR"' EXIT; umask 077
KEYFILE="$HOME/.impex-models-key"
[ -s "$KEYFILE" ] || openssl rand -hex 32 > "$KEYFILE"
KEY="$(cat "$KEYFILE")"
mkdir -p "$HOME/.ssh"; [ -f "$HOME/.ssh/$NAME" ] || ssh-keygen -q -t ed25519 -N '' -C "$NAME" -f "$HOME/.ssh/$NAME"
cat > "$DIR/start.sh" <<START
#!/bin/bash
export MODEL_HOST_KEY='$KEY' MODEL_HOST_FROM='$FROM'
for i in 1 2 3 4 5 6; do
  if curl -fsSL --retry 5 "\$MODEL_HOST_FROM/install.sh" -o /root/impex-models-install.sh && bash /root/impex-models-install.sh >> /var/log/impex-models-install.log 2>&1; then break; fi
  sleep 60
done
START

say "Asking Oracle for the free server (2 Arm cores, 12 GB, $SIZE GB of disk). Free ones are often all taken; then this asks again every minute. Leave the page open."
ID=""
for ((n = 1; n <= TRIES; n++)); do
  for z in $ZONES; do
    if o compute instance launch --compartment-id "$TENANCY" --availability-domain "$z" --display-name "$NAME" \
        --shape VM.Standard.A1.Flex --shape-config "{\"ocpus\":$FREE_CORES,\"memoryInGBs\":$FREE_MEMORY}" \
        --image-id "$IMAGE" --boot-volume-size-in-gbs "$SIZE" --subnet-id "$SUBNET" --nsg-ids "[\"$GROUP\"]" --assign-public-ip true \
        --user-data-file "$DIR/start.sh" --ssh-authorized-keys-file "$HOME/.ssh/$NAME.pub" --no-retry > "$DIR/made.json" 2> "$DIR/error.txt"; then
      ID="$(jq -r .data.id "$DIR/made.json")"; break 2
    fi
    if grep -qiE 'out of (host )?capacity|TooManyRequests|"status": (429|500|502|503|504)|timed out' "$DIR/error.txt"; then
      printf '%s  no free server in %s right now (try %s)\n' "$(date +%H:%M)" "$z" "$n"
    else
      cat "$DIR/error.txt" >&2; stop "Oracle refused, for the reason above. No server was made."
    fi
  done
  sleep "$PAUSE"
done
[ -n "$ID" ] || stop "Oracle had no free server the whole time. Run the same line again later."

say "Oracle gave you the server. Waiting for its address ..."
IP=""
for _ in $(seq 1 60); do
  IP="$(o compute instance list-vnics --instance-id "$ID" 2>/dev/null | jq -r '.data[0]."public-ip" // empty' || true)"
  [ -n "$IP" ] && break; sleep "$((PAUSE < 10 ? PAUSE : 10))"
done
[ -n "$IP" ] || stop "the server was made, but it has no public address yet. Look at it in the Oracle page under Compute, Instances."
say "DONE. The server now sets itself up and downloads its models, which takes about an hour; it needs nothing more from you.

In about 10 minutes, open IMPEX, Models page, \"Your own model server\", and paste this line there. It is a password: put it nowhere else.

${IP//./-}.sslip.io:$KEY
"
