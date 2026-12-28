#!/usr/bin/env bash
# Starts IMPEX's own computer (ADR-0469); the service impex-computer calls it. The computer is a container with users of its own, a share of
# the machine and a wall around it: it reaches the internet, and nothing of Oracle's or this machine's. That matters because
# 169.254.169.254, Oracle's address for a machine's own data, holds the password of the model server.
set -euo pipefail
NET=10.89.77.0/24
pod() { podman --root /var/lib/impex-computer/disk/store "$@"; }
rule() { local table=$1 chain=$2; shift 2; iptables -w -t "$table" -C "$chain" "$@" 2>/dev/null || iptables -w -t "$table" -I "$chain" 1 "$@"; }

case "${1:-}" in
  prepare)
    # "mangle" comes before every rule that lets something through, whoever wrote it. The computer has no IPv6 (below).
    for to in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16 224.0.0.0/3; do
      rule mangle FORWARD -s $NET -d $to -j DROP
    done
    rule mangle FORWARD -s $NET -p tcp -m multiport --dports 25,465,587 -j DROP # no mail from here: IMPEX sends mail with its own tools
    rule mangle FORWARD -d $NET -m conntrack --ctstate NEW -j DROP
    rule mangle INPUT -s $NET -m conntrack ! --ctstate ESTABLISHED,RELATED -j DROP
    rule filter FORWARD -s $NET -j ACCEPT # before Oracle's own closing rule
    rule filter FORWARD -d $NET -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
    pod network exists impex-computer || pod network create --subnet $NET --disable-dns impex-computer
    # A newer image: a new computer from it, with the same home folder.
    if pod container exists impex-computer && [ "$(pod container inspect -f '{{.Image}}' impex-computer)" != "$(pod image inspect -f '{{.Id}}' localhost/impex-computer)" ]; then pod rm -f impex-computer; fi
    # Without this it has an IPv6 address on its own line to this machine, which the wall above does not cover.
    six=(); if [ -e /proc/sys/net/ipv6/conf/all/disable_ipv6 ]; then six=(--sysctl net.ipv6.conf.all.disable_ipv6=1); fi
    pod container exists impex-computer || pod create --name impex-computer --init --hostname impex --uidmap 0:200000:65536 --gidmap 0:200000:65536 \
      --network impex-computer --publish 127.0.0.1:8090:8090 --dns 1.1.1.1 --dns 8.8.8.8 --volume impex-home:/home/impex \
      --memory 3g --memory-swap 4g --cpus 1.5 --pids-limit 1000 --shm-size 512m --oom-score-adj 500 --cap-drop NET_RAW "${six[@]}" \
      --log-driver k8s-file --log-opt max-size=1mb localhost/impex-computer
    ;;
  start) exec podman --root /var/lib/impex-computer/disk/store start --attach impex-computer ;;
  after)
    pod stop -t 5 impex-computer || true
    # 86: IMPEX asked for a fresh one. Everything in it goes, and the next start makes it anew.
    if [ "${EXIT_STATUS:-}" = 86 ]; then pod rm -f impex-computer; pod volume rm -f impex-home; fi
    ;;
  *) echo "run.sh prepare|start|after"; exit 1 ;;
esac
