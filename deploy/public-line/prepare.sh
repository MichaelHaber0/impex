#!/bin/bash
# Lays out the two new folders and the backup folder. The line keeps running; nothing it uses is changed. Run as root on the server.
# Usage: bash prepare.sh <old short commit> <new short commit> <release.tgz made by git archive> <fingerprint of its src/>
# Fingerprint, from a checkout of the release: find src -type f | LC_ALL=C sort | xargs sha256sum | sha256sum
set -eu
OLD=$1 SHA=$2 TGZ=$(realpath "$3") WANT=$4 FROM=$(cd "$(dirname "$0")" && pwd)
LINE=impex-imessage-pilot.service BROKER=impex-pilot-broker.service R=${MOVE_ROOT:-}
[ "$(df --output=avail -BM "$R/opt" | tail -1 | tr -dc 0-9)" -gt 2000 ] || { echo "less than 2 GB free"; exit 1; }
for k in line broker; do
  new=$R/opt/impex-imessage-$k-main-$SHA was=$R/opt/impex-imessage-$k-main-$OLD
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
B=$R/home/ubuntu/impex-backups/pre-public-line-$SHA-$(date -u +%Y%m%dT%H%M%SZ)
mkdir -m 700 "$B"
# The last drop-in in alphabetical order wins: "release-r<time>" sorts after the "release-main-" names of the first moves, and later times after earlier ones.
DROPIN=99-release-r$(date -u +%Y%m%d%H%M)-$SHA.conf
echo "OLD=$OLD SHA=$SHA DROPIN=$DROPIN" >"$B/release.env"
cp "$FROM"/{switch.sh,rollback.sh,state.mjs,compare.mjs,media-try.mjs} "$B/"
for u in $LINE $BROKER; do
  ls "$R/etc/systemd/system/$u.d/"
  last=$(ls "$R/etc/systemd/system/$u.d/" | LC_ALL=C sort | tail -1)
  [[ "$last" == 9[0-9]-release-*"-$OLD.conf" ]] && [ "$(printf '%s\n' "$last" "$DROPIN" | LC_ALL=C sort | tail -1)" = "$DROPIN" ] || { echo "$u: the last drop-in is $last, not one of $OLD that sorts before $DROPIN: look before going on"; exit 1; }
  cat "$R/etc/systemd/system/$u.d/$last" >"$B/$u.now"
done
sed "s/$OLD/$SHA/g" "$B/$LINE.now" >"$B/line-99.conf"
sed "s/$OLD/$SHA/g" "$B/$BROKER.now" >"$B/broker-99.conf"
cp "$R/opt/impex-imessage-line-main-$SHA/deploy/impex-public-memory.conf" "$B/line-90-memory.conf"
[ -f "$R/etc/systemd/system/$LINE.d/90-memory.conf" ] || touch "$B/memory-is-new"
grep -c "$SHA" "$B/line-99.conf" "$B/broker-99.conf"
echo "prepared: $B"
