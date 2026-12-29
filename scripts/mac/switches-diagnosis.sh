#!/bin/bash
# Diagnosis (E-2524), goes out again before the merge: does a Mac of GitHub's stop letting anybody in after a switch was written by hand, without any IMPEX?
D="/Library/Application Support/com.apple.TCC"; T=$(mktemp -d); A=$T/Ask.app; R=${1:-out}; mkdir -p "$R"
mkdir -p "$A/Contents/MacOS"
cat > "$T/ask.swift" <<'S'
import ApplicationServices
import Foundation
_ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
_ = CGRequestScreenCaptureAccess()
while true { FileManager.default.createFile(atPath: CommandLine.arguments[1], contents: "\(AXIsProcessTrusted()) \(CGPreflightScreenCaptureAccess())".data(using: .utf8)); Thread.sleep(forTimeInterval: 0.5) }
S
swiftc -O "$T/ask.swift" -o "$A/Contents/MacOS/Ask" || exit 3
printf '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.example.ask</string><key>CFBundleExecutable</key><string>Ask</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/></dict></plist>' > "$A/Contents/Info.plist"
codesign -s - -f "$A" 2>/dev/null
shot() { screencapture -x "$R/$1.png" 2>/dev/null; stat -f%z "$R/$1.png" 2>/dev/null || echo none; }
db() { sudo sqlite3 "$D/TCC.db" "$1" 2>&1 | tr '\n' '|'; echo; }
facts() { echo "  $1: app $(cat "$T/says" 2>/dev/null), picture $(shot "$1"), tccd $(pgrep -x tccd | tr '\n' ' '), rows $(db 'select count(*) from access')"; }
echo "before: $(sudo ls -ln "$D" | tail -n +2 | tr '\n' ';')"; echo "journal $(db 'pragma journal_mode; pragma integrity_check;')"; db "select service,client,auth_value,auth_reason,last_modified from access where service in ('kTCCServiceAccessibility','kTCCServiceScreenCapture')"
facts 0-start
open -n -a "$A" --args "$T/says"
for i in $(seq 30); do [ -s "$T/says" ] && break; sleep 0.5; done
sleep "${2:-4}"; facts 1-asked
codesign -d -r- "$A" 2>&1 | sed -n 's/.*designated => //p' > "$T/rule"; csreq -r="$(cat "$T/rule")" -b "$T/bin"; X=$(xxd -p "$T/bin" | tr -d '\n')
for s in Accessibility ScreenCapture; do echo "INSERT OR REPLACE INTO access (service, client, client_type, auth_value, auth_reason, auth_version, csreq, indirect_object_identifier_type, indirect_object_identifier, flags) VALUES ('kTCCService$s', 'org.example.ask', 0, 2, 4, 1, X'$X', 0, 'UNUSED', 0);"; done > "$T/sql"
sudo sqlite3 "$D/TCC.db" "$(cat "$T/sql")"; echo "written: $?"
osascript -l JavaScript -e "ObjC.import('Foundation'); \$.NSDistributedNotificationCenter.defaultCenter.postNotificationNameObjectUserInfoDeliverImmediately('com.apple.accessibility.api', \$(), \$(), true)" >/dev/null
for i in $(seq 40); do [ "$(cat "$T/says")" = "true true" ] && break; sleep 0.5; done
facts 2-written
if [ "$(cat "$T/says")" = "true true" ]; then echo "RESULT let in"; exit 0; fi
echo "RESULT REFUSED"; db "select service,client,auth_value,auth_reason,last_modified from access where service in ('kTCCServiceAccessibility','kTCCServiceScreenCapture')"; sudo ls -ln "$D"; df -h / | tail -1; uptime
sudo log show --last 3m --style compact --info --debug --predicate 'subsystem == "com.apple.TCC" OR process == "tccd"' > "$R/tcc.log" 2>&1; wc -l "$R/tcc.log"
grep -iE "sqlite|database|fail|error|corrupt|csreq|requirement|invalid|denied" "$R/tcc.log" | grep -v "error:(null)" | cut -c1-300 | sort -k5 -u | tail -60
sudo killall tccd; sleep 3; facts 3-tccd-again
exit 1
