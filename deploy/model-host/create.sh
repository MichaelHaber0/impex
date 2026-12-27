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
# Oracle's program prints nothing for an empty list. A call that failed is never read as "nothing there": what is not
# counted could cost money, so it stops the script.
list() { local out; out="$(o "$@" --all)" || return 1; [ -n "$out" ] || out='{"data":[]}'; printf '%s' "$out"; }
UNSURE="Oracle did not answer one of the questions about what you use already, so nothing more is made. Paste the same line again in a few minutes."
# Every server of the account that still exists, in every compartment.
servers() {
  local all='[]' c here
  for c in $COMPARTMENTS; do
    here="$(list compute instance list --compartment-id "$c" | jq '[.data[] | select(."lifecycle-state" != "TERMINATED" and ."lifecycle-state" != "TERMINATING")]')" || return 1
    all="$(jq -n --argjson a "$all" --argjson b "$here" '$a + $b')" || return 1
  done
  printf '%s' "$all"
}
# The server this script makes, when it exists; and how much of the free Arm allowance any server takes.
ours() { jq -r --arg n "$NAME" '[.[] | select(."display-name"==$n)][0].id // empty' <<<"$SERVERS"; }
arm() { jq "[.[] | select(.shape | startswith(\"VM.Standard.A1\")) | .\"shape-config\".\"$1\"] | add // 0 | ceil" <<<"$SERVERS"; }
# Waits for the server's address and prints the line for IMPEX.
finish() {
  local ip=""
  for _ in $(seq 1 60); do
    ip="$(o compute instance list-vnics --instance-id "$1" 2>/dev/null | jq -r '.data[0]."public-ip" // empty' || true)"
    [ -n "$ip" ] && break; sleep "$((PAUSE < 10 ? PAUSE : 10))"
  done
  [ -n "$ip" ] || stop "the server is there, but it has no public address yet. Paste the same line again in a few minutes."
  say "DONE. The server sets itself up and downloads its models, which takes about an hour; it needs nothing more from you.

In about 10 minutes, open IMPEX, Settings, Models, \"Your own model server\", and paste this line there. It is a password: put it nowhere else.

${ip//./-}.sslip.io:$(cat "$KEYFILE")
"
  exit 0
}
KEYFILE="$HOME/.impex-models-key"

say "Looking at what your account uses already ..."
COMPARTMENTS="$TENANCY $(list iam compartment list --compartment-id "$TENANCY" --compartment-id-in-subtree true --access-level ACCESSIBLE | jq -r '.data[] | select(."lifecycle-state"=="ACTIVE") | .id' | tr '\n' ' ')" || stop "$UNSURE"
ZONES="$(list iam availability-domain list --compartment-id "$TENANCY" | jq -r '.data[].name')" || stop "$UNSURE"
[ -n "$ZONES" ] || stop "$UNSURE"
SERVERS="$(servers)" || stop "$UNSURE"
MADE="$(ours)"
if [ -n "$MADE" ]; then
  # Made by an earlier run that was cut off: its password is still here, so only the last line is missing.
  [ -s "$KEYFILE" ] && { say "The server is there already. Nothing was changed."; finish "$MADE"; }
  stop "there is a server named $NAME already, and its password is not in this Cloud Shell. Nothing was changed."
fi
DISK=0
for c in $COMPARTMENTS; do
  volumes="$(list bv volume list --compartment-id "$c" | jq '[.data[] | select(."lifecycle-state" != "TERMINATED") | ."size-in-gbs"] | add // 0')" || stop "$UNSURE"
  DISK=$((DISK + volumes))
  for z in $ZONES; do
    boots="$(list bv boot-volume list --compartment-id "$c" --availability-domain "$z" | jq '[.data[] | select(."lifecycle-state" != "TERMINATED") | ."size-in-gbs"] | add // 0')" || stop "$UNSURE"
    DISK=$((DISK + boots))
  done
done
CORES=$((FREE_CORES - $(arm ocpus))); MEMORY=$((FREE_MEMORY - $(arm memory-in-gbs))); ROOM=$((FREE_DISK - DISK))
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
fi
# Asked again also for a group that exists: a run cut off between the two steps leaves one without rules.
RULES="$(list network nsg rules list --nsg-id "$GROUP" | jq '.data | length')" || stop "$UNSURE"
if [ "$RULES" = 0 ]; then
  o network nsg rules add --nsg-id "$GROUP" --security-rules '[{"direction":"INGRESS","protocol":"6","source":"0.0.0.0/0","sourceType":"CIDR_BLOCK","tcpOptions":{"destinationPortRange":{"min":80,"max":80}}},{"direction":"INGRESS","protocol":"6","source":"0.0.0.0/0","sourceType":"CIDR_BLOCK","tcpOptions":{"destinationPortRange":{"min":443,"max":443}}}]' >/dev/null
fi

IMAGE="$(o compute image list --compartment-id "$TENANCY" --operating-system "Canonical Ubuntu" --operating-system-version "24.04" --shape VM.Standard.A1.Flex --sort-by TIMECREATED --sort-order DESC | jq -r '.data[0].id // empty')"
[ -n "$IMAGE" ] || stop "Oracle's Ubuntu 24.04 for Arm was not found."

DIR="$(mktemp -d)"; trap 'rm -rf "$DIR"' EXIT; umask 077
[ -s "$KEYFILE" ] || openssl rand -hex 32 > "$KEYFILE"
KEY="$(cat "$KEYFILE")"
# RSA: Oracle's Cloud Shell runs in FIPS mode, which refuses the newer ed25519 keys.
mkdir -p "$HOME/.ssh"; [ -f "$HOME/.ssh/$NAME" ] || ssh-keygen -q -t rsa -b 3072 -N '' -C "$NAME" -f "$HOME/.ssh/$NAME"
cat > "$DIR/start.sh" <<START
#!/bin/bash
export MODEL_HOST_KEY='$KEY' MODEL_HOST_FROM='$FROM'
for i in 1 2 3 4 5 6; do
  if curl -fsSL --retry 5 "\$MODEL_HOST_FROM/install.sh" -o /root/impex-models-install.sh && bash /root/impex-models-install.sh >> /var/log/impex-models-install.log 2>&1; then break; fi
  sleep 60
done
START

say "Asking Oracle for the free server (2 Arm cores, 12 GB, $SIZE GB of disk). Free ones are often all taken; then this asks again every minute. Leave the page open."
FIRST=yes
for ((n = 1; n <= TRIES; n++)); do
  for z in $ZONES; do
    # A launch that "timed out" may have worked all the same: before every further one, look what is there now.
    if [ -z "$FIRST" ]; then
      SERVERS="$(servers)" || { echo "$(date +%H:%M)  Oracle does not answer, waiting"; break; }
      MADE="$(ours)"; [ -z "$MADE" ] || finish "$MADE"
      [ "$(arm ocpus)" = 0 ] || stop "another Arm server appeared meanwhile, so one more could cost money. Nothing was made."
    fi
    FIRST=""
    if o compute instance launch --compartment-id "$TENANCY" --availability-domain "$z" --display-name "$NAME" \
        --shape VM.Standard.A1.Flex --shape-config "{\"ocpus\":$FREE_CORES,\"memoryInGBs\":$FREE_MEMORY}" \
        --image-id "$IMAGE" --boot-volume-size-in-gbs "$SIZE" --subnet-id "$SUBNET" --nsg-ids "[\"$GROUP\"]" --assign-public-ip true \
        --user-data-file "$DIR/start.sh" --ssh-authorized-keys-file "$HOME/.ssh/$NAME.pub" --no-retry > "$DIR/made.json" 2> "$DIR/error.txt"; then
      finish "$(jq -r .data.id "$DIR/made.json")"
    fi
    if grep -qiE 'out of (host )?capacity' "$DIR/error.txt"; then
      printf '%s  no free server in %s right now (try %s)\n' "$(date +%H:%M)" "$z" "$n"
    elif grep -qiE 'TooManyRequests|"status": (429|500|502|503|504)|timed? ?out|connection' "$DIR/error.txt"; then
      printf '%s  no clear answer from Oracle (try %s), waiting before the next look\n' "$(date +%H:%M)" "$n"; break
    else
      cat "$DIR/error.txt" >&2; stop "Oracle refused, for the reason above. No server was made."
    fi
  done
  sleep "$PAUSE"
done
stop "Oracle had no free server the whole time. Paste the same line again later."
