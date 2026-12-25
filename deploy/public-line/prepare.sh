#!/bin/bash
# Lays out the two new folders and the backup folder. The line keeps running; nothing it uses is changed. Run as root on the server.
# Usage: bash prepare.sh <old short commit> <new short commit> <release.tgz made by git archive> <fingerprint of its src/>
# Fingerprint, from a checkout of the release: find src -type f | LC_ALL=C sort | xargs sha256sum | sha256sum
set -eu
OLD=$1 SHA=$2 TGZ=$(realpath "$3") WANT=$4 FROM=$(cd "$(dirname "$0")" && pwd)
LINE=impex-imessage-pilot.service BROKER=impex-pilot-broker.service
[ "$(df --output=avail -BM /opt | tail -1 | tr -dc 0-9)" -gt 2000 ] || { echo "less than 2 GB free"; exit 1; }
for k in line broker; do
  new=/opt/impex-imessage-$k-main-$SHA was=/opt/impex-imessage-$k-main-$OLD
  [ -e "$new" ] && { echo "$new exists already"; exit 1; }
  mkdir "$new"; tar -xzf "$TGZ" -C "$new"
  cmp "$new/package-lock.json" "$was/package-lock.json"
  cp -a "$was/node_modules" "$new/node_modules"
  chown -R --reference="$was/src" "$new"; chmod --reference="$was" "$new"
  got=$(cd "$new" && find src -type f | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -d' ' -f1)
  [ "$got" = "$WANT" ] || { echo "$k: the source files are not those of the release"; exit 1; }
  touch "$new/.hashes-ok"
  echo "$k: $(find "$new/src" -type f | wc -l) source files, the release's own"
done
B=/home/ubuntu/impex-backups/pre-public-line-$SHA-$(date -u +%Y%m%dT%H%M%SZ)
mkdir -m 700 "$B"
echo "OLD=$OLD SHA=$SHA" >"$B/release.env"
cp "$FROM"/{switch.sh,rollback.sh,state.mjs,compare.mjs,media-try.mjs} "$B/"
for u in $LINE $BROKER; do
  ls "/etc/systemd/system/$u.d/"
  last=$(ls "/etc/systemd/system/$u.d/" | LC_ALL=C sort | tail -1) # e.g. 98-release-main-58890260.conf
  [ "${last#*-}" = "release-main-$OLD.conf" ] && [[ "99-release-main-$SHA.conf" > "$last" ]] || { echo "$u: the last drop-in is $last, not the one of $OLD: look before going on"; exit 1; }
done
sed "s/$OLD/$SHA/g" /etc/systemd/system/$LINE.d/*-release-main-$OLD.conf >"$B/line-99.conf"
sed "s/$OLD/$SHA/g" /etc/systemd/system/$BROKER.d/*-release-main-$OLD.conf >"$B/broker-99.conf"
cp "/opt/impex-imessage-line-main-$SHA/deploy/impex-public-memory.conf" "$B/line-90-memory.conf"
[ -f "/etc/systemd/system/$LINE.d/90-memory.conf" ] || touch "$B/memory-is-new"
grep -c "$SHA" "$B/line-99.conf" "$B/broker-99.conf"
echo "prepared: $B"
