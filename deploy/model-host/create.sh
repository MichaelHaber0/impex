#!/usr/bin/env bash
# Makes IMPEX's own model server in your Oracle account, inside what Oracle gives for free (ADR-0416).
# Run it in Oracle's Cloud Shell (the >_ button at the top of the Oracle page), which is signed in as you already:
#   bash <(curl -fsSL https://raw.githubusercontent.com/MichaelHaber0/impex/main/deploy/model-host/create.sh)
#
# With --unattended at the end it does not wait for a free server itself: it lets your running server ask (ask.mjs), so the page
# can be closed. It also lets Oracle keep copies of your running server's whole disk, at most 4 of the 5 that are free.
#
# It never goes above the free allowance: 2 Arm cores and 12 GB of memory in all, and 200 GB of disk in all, counting what
# you have already. If that is used up, it stops and says so. It changes nothing on the servers you have. If Oracle lists its paid
# A2 servers for the account, --unattended locks that kind first (a rule named impex-free-only, which costs nothing).
set -euo pipefail
NAME=impex-models
FREE_CORES=2; FREE_MEMORY=12; FREE_DISK=200; LEAST_DISK=50; MOST_DISK=150
FROM="${MODEL_HOST_FROM:-https://raw.githubusercontent.com/MichaelHaber0/impex/main/deploy/model-host}"
UNATTENDED=""; [ "${1:-}" != --unattended ] || UNATTENDED=yes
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
# Names what this account may have that costs money; nothing for one that Oracle keeps inside the free kinds.
paid_kinds() {
  local limits some more
  limits="$(list limits value list --compartment-id "$TENANCY" --service-name compute)" || return 1
  some="$(jq -r '[.data[] | select((.name | test("(core|gpu|bm|dvh|vm).*count")) and (.name | test("-a1-|micro|reserv|regional") | not) and (.value // 0) > 0) | .name] | unique | join(" ")' <<<"$limits")" || return 1
  # A free account has 2 cores of the free kind, older ones 4. More than that is an account that pays for the rest.
  more="$(jq -r '[.data[] | select((.name | test("^standard-a1-core.*count")) and (.value // 0) > 4) | " \(.name)=\(.value)"] | unique | join("")' <<<"$limits")" || return 1
  # Oracle lists this one newer Arm kind for the owner's free account too (2026-12-28). Alone it is no sign of a paying account, which has many
  # kinds: it is locked, and counts as gone only when Oracle itself says that none can be made any more.
  if [ "$some$more" = "$LOCKABLE" ]; then
    if locked "$limits" || { lock && WAIT=yes locked "$limits"; }; then return 0; fi
  fi
  printf '%s' "$some$more"
}
LOCKABLE=standard-a2-core-count
# True when Oracle says, for every place the kind is listed for, that the account's own rule leaves none of it.
locked() {
  local zones z left n zone
  zones="$(jq -r --arg k "$LOCKABLE" '.data[] | select(.name == $k and (.value // 0) > 0) | ."availability-domain" // "-"' <<<"$1")" || return 1
  [ -n "$zones" ] || return 1
  for ((n = 0; n < 20; n++)); do
    left=""
    for z in $zones; do
      zone=(); [ "$z" = - ] || zone=(--availability-domain "$z")
      o limits resource-availability get --compartment-id "$TENANCY" --service-name compute --limit-name "$LOCKABLE" "${zone[@]}" 2>/dev/null | jq -e '.data."effective-quota-value" == 0' >/dev/null || left=yes
    done
    [ -n "$left" ] || return 0
    [ -n "${WAIT:-}" ] || return 1
    sleep "$((PAUSE < 15 ? PAUSE : 15))"
  done
  echo "Oracle took the lock but does not confirm it yet. Paste the same line again in ten minutes." >&2; return 1
}
# The account's own rule (Oracle calls it a quota, and it is free): no server of that kind, anywhere in the account. It touches nothing that runs.
lock() {
  local id rule="[\"set compute-core quota $LOCKABLE to 0 in tenancy\"]"
  echo "Locking the one paid kind of server Oracle lists for this account, so that nobody can make one by mistake. This can take five minutes ..." >&2
  id="$(list limits quota list --compartment-id "$TENANCY" --name impex-free-only | jq -r '.data[0].id // empty')" || return 1
  if [ -z "$id" ]; then o limits quota create --compartment-id "$TENANCY" --name impex-free-only --description "Keeps this account free: no paid servers. Made by IMPEX." --statements "$rule" >/dev/null
  else o limits quota update --quota-id "$id" --statements "$rule" --force >/dev/null; fi
}
# Oracle copies the running server's whole disk by itself: one a day kept a day, one a week kept eight days, so never more than 4 at once.
# It is extra: when a step fails it says so, and everything else goes on. (Every step returns by itself: bash ignores "set -e" in here.)
copies() {
  local paid server volume has c n used=0 policy
  paid="$(paid_kinds)" || return 1
  [ -z "$paid" ] || { echo "No daily copies of your server: this account may also have things that cost money."; return 0; }
  server="$(jq -c --arg n "$NAME" '[.[] | select(."lifecycle-state"=="RUNNING" and ."display-name"!=$n)] | if length == 1 then .[0] else empty end' <<<"$SERVERS")" || return 1
  [ -n "$server" ] || { echo "No daily copies: they are set up for an account with one running server only."; return 0; }
  volume="$(list compute boot-volume-attachment list --compartment-id "$(jq -r '."compartment-id"' <<<"$server")" --availability-domain "$(jq -r '."availability-domain"' <<<"$server")" --instance-id "$(jq -r .id <<<"$server")" | jq -r '[.data[] | select(."lifecycle-state"=="ATTACHED")][0]."boot-volume-id" // empty')" || return 1
  [ -n "$volume" ] || return 1
  has="$(o bv volume-backup-policy-assignment get-volume-backup-policy-asset-assignment --asset-id "$volume")" || return 1
  [ -n "$has" ] || has='{"data":[]}'
  has="$(jq '.data | length' <<<"$has")" || return 1
  [ "$has" = 0 ] || { echo "Copies of your server's disk are set up already."; return 0; }
  for c in $COMPARTMENTS; do
    n="$(list bv boot-volume-backup list --compartment-id "$c" | jq '[.data[] | select(."lifecycle-state" | test("^TERMINAT") | not)] | length')" || return 1; used=$((used + n))
    n="$(list bv backup list --compartment-id "$c" | jq '[.data[] | select(."lifecycle-state" | test("^TERMINAT") | not)] | length')" || return 1; used=$((used + n))
  done
  [ "$used" -le 1 ] || { echo "No daily copies: $used of the 5 free ones are in use already."; return 0; }
  policy="$(list bv volume-backup-policy list --compartment-id "$TENANCY" | jq -r '[.data[] | select(."display-name"=="impex-copies")][0].id // empty')" || return 1
  if [ -z "$policy" ]; then
    policy="$(o bv volume-backup-policy create --compartment-id "$TENANCY" --display-name impex-copies --schedules '[{"backupType":"INCREMENTAL","period":"ONE_DAY","offsetType":"STRUCTURED","hourOfDay":9,"timeZone":"UTC","retentionSeconds":86400},{"backupType":"INCREMENTAL","period":"ONE_WEEK","offsetType":"STRUCTURED","dayOfWeek":"SUNDAY","hourOfDay":7,"timeZone":"UTC","retentionSeconds":691200}]' | jq -r '.data.id // empty')" || return 1
    [ -n "$policy" ] || return 1
  fi
  o bv volume-backup-policy-assignment create --asset-id "$volume" --policy-id "$policy" >/dev/null || return 1
  echo "Oracle now copies your running server's whole disk every night, for free."
}
with_copies() { [ -z "$UNATTENDED" ] || copies || echo "The daily copies could not be set up this time. Nothing else depends on them; the same line tries again."; }
KEYFILE="$HOME/.impex-models-key"

say "Looking at what your account uses already ..."
COMPARTMENTS="$TENANCY $(list iam compartment list --compartment-id "$TENANCY" --compartment-id-in-subtree true --access-level ACCESSIBLE | jq -r '.data[] | select(."lifecycle-state"=="ACTIVE") | .id' | tr '\n' ' ')" || stop "$UNSURE"
ZONES="$(list iam availability-domain list --compartment-id "$TENANCY" | jq -r '.data[].name')" || stop "$UNSURE"
[ -n "$ZONES" ] || stop "$UNSURE"
SERVERS="$(servers)" || stop "$UNSURE"
MADE="$(ours)"
if [ -n "$MADE" ]; then
  # Made by an earlier run that was cut off: its password is still here, so only the last line is missing.
  [ -s "$KEYFILE" ] && { say "The model server is there already."; with_copies; finish "$MADE"; }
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

# Lets the account's running servers ask for this one server, for 30 days, and nothing else. The exact order lies in a private bucket.
unattended() {
  local paid until rule group policy when askers
  # Whoever may ask for a server could ask for a bigger one. So only in an account that cannot have one that costs money.
  paid="$(paid_kinds)" || stop "$UNSURE"
  [ -z "$paid" ] || stop "this account may also have servers that cost money ($paid), so your server gets no right to ask. Nothing was made. Tell IMPEX's developer this line; the way with the open page still works."
  until="$(date -u -d '+30 days' +%Y-%m-%dT%H:%MZ)"
  askers="$(jq -r '[.[] | select(."lifecycle-state"=="RUNNING") | "instance.id = '"'"'\(.id)'"'"'"] | join(", ")' <<<"$SERVERS")"
  jq -n --arg c "$TENANCY" --arg n "$NAME" --arg image "$IMAGE" --arg subnet "$SUBNET" --arg group "$GROUP" --arg until "$until" --arg zones "$ZONES" --arg parts "$COMPARTMENTS" \
    --argjson cores "$FREE_CORES" --argjson memory "$FREE_MEMORY" --argjson size "$SIZE" --rawfile ssh "$HOME/.ssh/$NAME.pub" --arg start "$(base64 -w0 "$DIR/start.sh")" '
    {until: $until, zones: ($zones | split("\n") | map(select(. != ""))), compartments: ($parts | split(" ") | map(select(. != "")) | unique),
     order: {compartmentId: $c, displayName: $n, shape: "VM.Standard.A1.Flex", shapeConfig: {ocpus: $cores, memoryInGBs: $memory},
       sourceDetails: {sourceType: "image", imageId: $image, bootVolumeSizeInGBs: $size},
       createVnicDetails: {subnetId: $subnet, assignPublicIp: true, nsgIds: [$group]}, metadata: {ssh_authorized_keys: $ssh, user_data: $start}}}' > "$DIR/job.json"

  say "Letting your running server ask for the free one, and for nothing else, until $until ..."
  [ -n "$(list os bucket list --compartment-id "$TENANCY" | jq -r --arg n "$NAME" '.data[] | select(.name==$n) | .name')" ] || o os bucket create --compartment-id "$TENANCY" --name "$NAME" --public-access-type NoPublicAccess >/dev/null
  o os object put --bucket-name "$NAME" --name job.json --file "$DIR/job.json" --force >/dev/null 2> "$DIR/error.txt" || { cat "$DIR/error.txt" >&2; stop "Oracle did not take the order, for the reason above. Paste the same line again in a few minutes."; }
  rule="Any {$askers}"
  group="$(list iam dynamic-group list --compartment-id "$TENANCY" --name "$NAME-ask" | jq -r '.data[0].id // empty')"
  if [ -z "$group" ]; then o iam dynamic-group create --name "$NAME-ask" --description "The server that asks for IMPEX's free model server" --matching-rule "$rule" >/dev/null
  else o iam dynamic-group update --dynamic-group-id "$group" --matching-rule "$rule" --force >/dev/null; fi
  when="request.utc-timestamp before '$until'"
  # What Oracle's tables name for making a server, for listing them, and for reading the order. Nothing can be changed or deleted. The plain reads
  # matter: with the seven single permissions alone Oracle answered his server's order with 404 (E-2187); its table of verbs asks for more than its table of calls.
  # The two wide ones are Oracle's own recipe for launching, tied to that one call: stopping, changing and deleting are other calls and stay shut.
  jq -n --arg g "Allow dynamic-group $NAME-ask to" --arg w "$when" --arg n "$NAME" '[
    "\($g) read objects in tenancy where all {target.bucket.name = \u0027\($n)\u0027, \($w)}",
    (("instances", "instance-images", "app-catalog-listing", "vcns", "subnets", "vnics", "network-security-groups") | "\($g) read \(.) in tenancy where \($w)"),
    (("manage instance-family", "use virtual-network-family") | "\($g) \(.) in tenancy where all {request.operation = \u0027LaunchInstance\u0027, \($w)}"),
    "\($g) {INSTANCE_CREATE, INSTANCE_IMAGE_READ, VNIC_CREATE, VNIC_ATTACH, SUBNET_ATTACH, NETWORK_SECURITY_GROUP_LIST_MEMBERS, NETWORK_SECURITY_GROUP_LIST_SECURITY_RULES, NETWORK_SECURITY_GROUP_UPDATE_MEMBERS, VNIC_ASSOCIATE_NETWORK_SECURITY_GROUP} in tenancy where \($w)"]' > "$DIR/policy.json"
  policy="$(list iam policy list --compartment-id "$TENANCY" --name "$NAME-ask" | jq -r '.data[0].id // empty')"
  if [ -z "$policy" ]; then o iam policy create --compartment-id "$TENANCY" --name "$NAME-ask" --description "May ask for IMPEX's free model server until $until" --statements "file://$DIR/policy.json" >/dev/null
  else o iam policy update --policy-id "$policy" --statements "file://$DIR/policy.json" --version-date "" --force >/dev/null; fi
  say "Looking after copies of the server you have ..."
  with_copies
  say "THAT IS ALL. You can close this page: your server asks Oracle every few minutes from now on, day and night
(if it had stopped before, within six hours). When the free server is there, IMPEX tells you;
then paste this same line once more, and it prints the last line for IMPEX."
  exit 0
}
[ -z "$UNATTENDED" ] || unattended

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
