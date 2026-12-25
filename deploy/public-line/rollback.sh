#!/bin/bash
# Back to the release before: the line first, then its broker (a new line may ask an old broker for things it does not know).
# Never touches data: the old release reads what the new one wrote. Run on the server as root.
set -u
. "$(cd "$(dirname "$0")" && pwd)/release.env" || exit 1
LINE=impex-imessage-pilot.service BROKER=impex-pilot-broker.service
rm -f "/etc/systemd/system/$LINE.d/99-release-main-$SHA.conf" "/etc/systemd/system/$BROKER.d/99-release-main-$SHA.conf"
[ -f "$(dirname "$0")/memory-is-new" ] && rm -f "/etc/systemd/system/$LINE.d/90-memory.conf"
systemctl daemon-reload
systemctl restart $LINE
systemctl restart $BROKER
systemctl is-active $LINE $BROKER
