#!/bin/bash
# Moves the public iMessage line and its broker to the release folders that prepare.sh made. Run on the server as root, in the foreground, watched:
#   sudo bash <backup folder>/switch.sh; cat <backup folder>/result
# A lost connection does not stop it (HUP is ignored): it finishes, or it goes back. It ends within about 10 minutes.
# Safe to run again when it ended without a quiet moment. Progress: switch.log, the end: result.
# Nothing here prints a text, a name, a number or a key.
set -u
trap '' HUP PIPE
LINE=impex-imessage-pilot.service BROKER=impex-pilot-broker.service
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/release.env" || exit 1 # OLD and SHA, the short names of the two releases, and DROPIN, the file that chooses the new one
exec >>"$HERE/switch.log" 2>&1
say() { echo "$(date -u +%FT%TZ) $*"; }
end() { say "RESULT: $1"; echo "$1" >"$HERE/result"; exit "$2"; }
NODE=${MOVE_NODE:-/usr/bin/node} R=${MOVE_ROOT:-} # both only for the test, which runs this on a made-up server
STATE=$R/var/lib/$(systemctl show -p StateDirectory --value $LINE)
drop() { echo "$R/etc/systemd/system/$1.d/$2"; }
running() { systemctl show -p MainPID --value "$1"; }
# Active, the same process for 8 seconds, and started from the folder it should be.
steady() { # unit, folder
  local pid i
  for i in $(seq 1 45); do systemctl is-active -q "$1" && break; sleep 1; done
  pid=$(running "$1"); sleep 8
  [ "$pid" != 0 ] && [ "$(running "$1")" = "$pid" ] && { tr '\0' ' ' <"/proc/$pid/cmdline"; readlink "/proc/$pid/cwd"; echo /; } | tr '\n' '/' | grep -qF "$2/"
}
listening() { # since (epoch)
  local i; for i in $(seq 1 60); do journalctl -u $LINE --since "@$1" --no-pager -o cat | grep -q "listening on loopback" && return 0; sleep 1; done; return 1
}

say "start: $OLD -> $SHA"
[ -f "$STATE/accounts.sqlite" ] || end "stopped before any change: no database where it should be" 1
for k in line broker; do [ -f "$R/opt/impex-imessage-$k-main-$SHA/.hashes-ok" ] || end "stopped before any change: the new $k folder is not checked" 1; done
[ -f "$HERE/media-ok" ] || end "stopped before any change: the try with voice notes and files has not passed" 1
for f in line-99.conf broker-99.conf line-90-memory.conf rollback.sh state.mjs compare.mjs; do [ -s "$HERE/$f" ] || end "stopped before any change: $f is missing" 1; done
steady $LINE "$R/opt/impex-imessage-line-main-$OLD" || end "stopped before any change: the line does not run $OLD" 1
moved=no; steady $BROKER "$R/opt/impex-imessage-broker-main-$SHA" && moved=yes
[ $moved = yes ] || steady $BROKER "$R/opt/impex-imessage-broker-main-$OLD" || end "stopped before any change: the broker runs neither release" 1

quiet() { "$NODE" "$HERE/state.mjs" "$STATE" --quiet >"$HERE/state-now.json" 2>/dev/null && [ "$(journalctl -u $LINE --since "@$(($(date +%s) - 60))" --no-pager -o cat | grep -c typing_status)" = 0 ]; }
wait_quiet() { local i; for i in $(seq 1 "$1"); do quiet && return 0; sleep 10; done; return 1; }
wait_quiet 20 || end "stopped before any change: somebody was talking for 4 minutes" 2

# 1. The broker: the old line works with the new broker, not every job of the new line with the old one.
if [ $moved = no ]; then
  say "broker: switching"
  # Its database is copied while it runs (SQLite's own way); it has a socket in front, so a request would start it again during a stop.
  rm -f "$HERE/broker.sqlite"
  "$NODE" -e 'const { DatabaseSync, backup } = require("node:sqlite"); backup(new DatabaseSync(process.argv[1], { readOnly: true }), process.argv[2]).then(() => { const ok = new DatabaseSync(process.argv[2]).prepare("PRAGMA quick_check").get(); if (ok.quick_check !== "ok") process.exit(1); }, () => process.exit(1))' \
    "$R/var/lib/$(systemctl show -p StateDirectory --value $BROKER)/billing.sqlite" "$HERE/broker.sqlite" 2>/dev/null || end "stopped before any change: the broker's database could not be copied" 1
  cp "$HERE/broker-99.conf" "$(drop $BROKER $DROPIN)" && systemctl daemon-reload && systemctl restart $BROKER
  if ! steady $BROKER "$R/opt/impex-imessage-broker-main-$SHA"; then
    rm -f "$(drop $BROKER $DROPIN)"; systemctl daemon-reload; systemctl restart $BROKER
    steady $BROKER "$R/opt/impex-imessage-broker-main-$OLD" && end "went back: the new broker did not stay up; the line was never stopped" 3
    end "BROKEN: the broker does not start on either release" 9
  fi
fi
say "broker: runs $SHA"

# 2. The line, when it is quiet again. Without a quiet moment the old line goes on with the new broker, which works.
wait_quiet 20 || end "half: the broker runs $SHA, the line still $OLD, somebody was talking for 4 minutes; run again or rollback.sh" 4
cp "$HERE/state-now.json" "$HERE/state-before.json"
since=$(date +%s)
say "line: stopping"
systemctl stop $LINE
mkdir -p -m 700 "$HERE/data"
cp -a "$STATE"/*.sqlite* "$HERE/data/"
same=yes; n=0
for f in "$STATE"/*.sqlite*; do n=$((n + 1)); cmp -s "$f" "$HERE/data/$(basename "$f")" || same=no; done
if [ $same = no ] || [ $n -lt 3 ]; then systemctl start $LINE; end "line stayed on $OLD: the copy of the data was not equal ($n files); the broker runs $SHA" 5; fi
cp "$HERE/line-99.conf" "$(drop $LINE $DROPIN)"
cp "$HERE/line-90-memory.conf" "$(drop $LINE 90-memory.conf)"
systemctl daemon-reload && systemctl start $LINE
say "line: started, $n files copied, $(($(date +%s) - since)) s since the stop"
good=yes
steady $LINE "$R/opt/impex-imessage-line-main-$SHA" || good="the line did not stay up"
[ "$good" = yes ] && { listening "$since" || good="the line does not listen"; }
[ "$good" = yes ] && { say "line: listens after at most $(($(date +%s) - since)) s"; "$NODE" "$HERE/state.mjs" "$STATE" >"$HERE/state-after.json" && "$NODE" "$HERE/compare.mjs" "$HERE/state-before.json" "$HERE/state-after.json" || good="something is missing in the database"; }
if [ "$good" = yes ]; then end "done: line and broker run $SHA" 0; fi
say "going back: $good"
bash "$HERE/rollback.sh"
steady $LINE "$R/opt/impex-imessage-line-main-$OLD" && end "went back to $OLD: $good" 6
end "BROKEN: $good, and the old line does not start either" 9
