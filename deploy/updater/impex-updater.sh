#!/bin/sh
# Starts the updater. When it has just replaced itself and its first run fails, the version before comes back (ADR-0409).
dir=/usr/local/lib/impex-updater
home=/var/lib/impex-updater
timeout -k 10 2400 /usr/bin/node "$dir/impex-updater.mjs" "$dir/server.json" && exit 0
code=$?
if [ -e "$home/unproven" ]; then
  for f in impex-updater.mjs server.json; do [ -e "$dir/$f.prev" ] && cp -p "$dir/$f.prev" "$dir/$f"; done
  rm -f "$home/unproven"
  : > "$home/reverted"
  echo "the new updater failed on its first run: the version before is back" >&2
fi
exit "$code"
