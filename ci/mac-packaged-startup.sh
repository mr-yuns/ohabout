#!/bin/bash
# Run only on a disposable GitHub-hosted macOS GUI runner. A packaged app uses
# the OS user's real profile and keychain even when ROOM_USER_DATA is set.
set -euo pipefail
if [[ ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != macOS || ${GITHUB_ACTIONS:-} != true ]]; then
  echo 'Packaged startup requires a disposable GitHub-hosted macOS runner.' >&2
  exit 1
fi
cd "$(dirname "$0")/../app"
bundle="$HOME/Applications/ohabout.app"
profile="$HOME/Library/Application Support/ohabout"
[[ ! -e "$bundle" && ! -e "$bundle.old" && ! -e "$profile" ]] || { echo 'Expected an unused app location and profile.' >&2; exit 1; }

npm run pack
mkdir -p "$HOME/Applications" "$profile"
mv release/mac-arm64/ohabout.app "$bundle"
# electron-builder skips signing on pull requests. Sign only this disposable
# test copy with an ad-hoc identity. Release signing runs on the publishing Mac.
codesign --force --deep --sign - "$bundle"
codesign --verify --deep --strict "$bundle"
test -f "$bundle/Contents/Resources/app.asar"

# Packaged builds always use their configured public origin. Resolve it to
# loopback in this VM before launching, including the background update check.
service_host=$(node --input-type=module -e "import { PUBLIC_SITE_ORIGIN } from './core/brand.mjs'; console.log(new URL(PUBLIC_SITE_ORIGIN).hostname)")
printf '127.0.0.1 %s\n::1 %s\n' "$service_host" "$service_host" | sudo -n tee -a /etc/hosts >/dev/null
node --input-type=module -e '
  import { lookup } from "node:dns/promises";
  const results = await lookup(process.argv[1], { all: true });
  if (!results.length || results.some(({address}) => !["127.0.0.1", "::1"].includes(address))) {
    throw Error("The production origin must resolve only to loopback");
  }
' "$service_host"

# The real updater clears this marker ten seconds after the main frame finishes
# loading. Both the marker and the bundle live only on this throwaway runner.
version=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$bundle/Contents/Info.plist")
marker="$profile/update-pending.json"
node -e 'const [bundle, to] = process.argv.slice(1); console.log(JSON.stringify({bundle, to}))' "$bundle" "$version" > "$marker"
"$bundle/Contents/MacOS/ohabout" > "$RUNNER_TEMP/ohabout-startup.log" 2>&1 &
app_pid=$!
trap 'kill "$app_pid" 2>/dev/null || true' EXIT
for ((attempt=0; attempt<60; attempt++)); do
  [[ ! -e "$marker" ]] && break
  kill -0 "$app_pid" 2>/dev/null || break
  sleep 1
done
if [[ -e "$marker" ]] || ! kill -0 "$app_pid" 2>/dev/null; then
  echo 'Packaged app exited or did not acknowledge main-frame startup.' >&2
  tail -30 "$RUNNER_TEMP/ohabout-startup.log" >&2
  exit 1
fi

# WindowServer ownership and bounds are available without UI automation,
# screen recording or a remote-debugging port. Ignore panels and menu windows.
swift - "$app_pid" <<'SWIFT'
import Cocoa
let pid = Int(CommandLine.arguments[1])!
let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
let visible = windows.contains { window in
    guard window[kCGWindowOwnerPID as String] as? Int == pid,
          window[kCGWindowLayer as String] as? Int == 0,
          let bounds = window[kCGWindowBounds as String] as? [String: Double] else { return false }
    return (bounds["Width"] ?? 0) >= 900 && (bounds["Height"] ?? 0) >= 550
}
if !visible { fputs("No visible primary window for packaged app\n", stderr); exit(1) }
SWIFT
echo "Packaged OhAbout $version displayed its primary window and acknowledged startup."
