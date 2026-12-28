#!/usr/bin/env bash
# Sets IMPEX's own computer up beside the model server (ADR-0469); install.sh calls it: `disk` keeps room for it, `build` makes and starts it.
# It can be run again without harm: what the computer holds stays.
set -euo pipefail
HERE=/opt/impex-computer; DATA=/var/lib/impex-computer; GB="${COMPUTER_GB:-25}"

case "${1:-}" in
  disk)
    install -d -m 700 "$DATA"
    if [ ! -f "$DATA/disk.img" ]; then
      # A disk of its own: whatever is stored in it can never fill the machine's.
      fallocate -l "${GB}G" "$DATA/disk.new"
      mkfs.ext4 -q -F -m 0 "$DATA/disk.new"
      mv "$DATA/disk.new" "$DATA/disk.img"
    fi
    mkdir -p "$DATA/disk"
    grep -q " $DATA/disk " /etc/fstab || echo "$DATA/disk.img $DATA/disk ext4 loop,nofail 0 2" >> /etc/fstab
    mountpoint -q "$DATA/disk" || mount "$DATA/disk"
    ;;
  build)
    mountpoint -q "$DATA/disk" || { echo "its disk is not there"; exit 1; }
    chmod 755 "$HERE/run.sh"
    apt-get install -yq podman
    for try in 1 2 3; do
      # The machine's own network: Oracle's rules let nothing through that is passed on, and the computer's rules come with its start.
      if podman --root "$DATA/disk/store" build --network host --pull=newer -t localhost/impex-computer "$HERE"; then break; fi
      [ "$try" = 3 ] && exit 1; sleep 30
    done
    podman --root "$DATA/disk/store" image prune -f >/dev/null
    install -m 644 "$HERE/impex-computer.service" /etc/systemd/system/impex-computer.service
    systemctl daemon-reload
    systemctl enable impex-computer
    systemctl restart impex-computer
    for _ in $(seq 1 90); do curl -fs --max-time 5 -H 'x-impex-door: 1' http://127.0.0.1:8090/computer/status >/dev/null && exit 0; sleep 2; done
    echo "it does not answer"; journalctl -u impex-computer --no-pager -n 20; exit 1
    ;;
  *) echo "setup.sh disk|build"; exit 1 ;;
esac
