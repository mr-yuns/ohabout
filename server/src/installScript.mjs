// 설치 스크립트(/install.sh): macOS 터미널에서 도는 bash 스크립트. 방 서버 주소가 들어간 채로 내려갑니다.
// curl 로 받는 쪽은 언어 머리를 보내지 않으므로 언어는 주소의 ?lang= 으로만 정해요(없거나 등록되지 않은 값이면 한국어, 옛 명령 그대로).
// 글은 사전 server.install.<키>: c 로 시작하는 키는 # 주석 한 줄, 나머지는 echo "…" 안에 들어가는 한 줄이에요.
import { createI18n } from './i18n/index.mjs';
import { LOCALES } from './i18n/packs.mjs';
import { matchLocale } from './i18n/locale.mjs';

const OLD_CONF_NAME = '협업방'; // hangul-ok: 예전 이름의 설정 폴더(저장된 데이터)
// 스크립트 틀: @@키@@ 자리에 사전의 글이 들어갑니다.
const TEMPLATE = `#!/bin/bash
# @@head@@
set -euo pipefail
SERVER="__ORIGIN__"
SUPPORT="$HOME/Library/Application Support"
OLD_CONF="$SUPPORT/__OLD_CONF_NAME__"
DEST="\${INSTALL_DIR:-/Applications}"
[ "$(uname -s)" = "Darwin" ] || { echo "@@macOnly@@"; exit 1; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
# @@cInfo@@
CODE="$(curl -sSL -o "$TMP/version.json" -w '%{http_code}' "$SERVER/download/version.json")" || { echo "@@noConnect@@"; exit 1; }
[ "$CODE" != 404 ] || { echo "@@noApp@@"; exit 1; }
[ "$CODE" = 200 ] || { echo "@@noInfo@@"; exit 1; }
INFO="$(cat "$TMP/version.json")"
field() { echo "$INFO" | sed -n "s/.*\\"$1\\": *\\"\\([^\\"]*\\)\\".*/\\1/p" | head -1; }
VERSION="$(field version)"; FILE="$(field file)"; SHA="$(field sha256)"; ARCH="$(field arch)"
[ -n "$FILE" ] || { echo "@@noApp@@"; exit 1; }
# @@cChecksum@@
[ -n "$SHA" ] || { echo "@@noChecksum@@"; exit 1; }
# @@cRosetta@@
MACHINE="$(uname -m)"
if [ "$MACHINE" = "x86_64" ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = "1" ]; then MACHINE="arm64"; fi
[ "$MACHINE" = "$ARCH" ] || { echo "@@wrongArch@@"; exit 1; }
# @@cRelease@@
case "$FILE" in
  ohabout-*) ;;
  *) echo "@@notRelease@@"; exit 1 ;;
esac
LABEL=ohabout
CONF="$SUPPORT/ohabout"
APP_NAME="$LABEL.app"
INSTALL_SERVER="$SERVER"
echo "@@downloading@@"
curl -fL --progress-bar "$SERVER/download/$FILE" -o "$TMP/app.zip" || { RC=$?; echo "@@noDownload@@"; exit "$RC"; }
echo "$SHA  $TMP/app.zip" | shasum -a 256 -c - >/dev/null 2>&1 || { echo "@@badDownload@@"; exit 1; }
ditto -x -k "$TMP/app.zip" "$TMP/app" || { RC=$?; echo "@@noUnzip@@"; exit "$RC"; }
[ -d "$TMP/app/$APP_NAME" ] || { echo "@@noAppInZip@@"; exit 1; }
is_ohabout_bundle() {
  [ "$(defaults read "$1/Contents/Info.plist" CFBundleIdentifier 2>/dev/null || true)" = "com.ohabout" ]
}
if ! is_ohabout_bundle "$TMP/app/$APP_NAME"; then
  echo "@@badId@@"; exit 1
fi
# @@cMinA@@
# @@cMinB@@
version_code() { local a b c; IFS=. read -r a b c <<< "$1"; printf '%03d%03d%03d' "\${a:-0}" "\${b:-0}" "\${c:-0}"; }
if [ -f "$TMP/app/$APP_NAME/Contents/Info.plist" ]; then
  MIN_MACOS=""
  if command -v defaults >/dev/null 2>&1; then
    MIN_MACOS="$(defaults read "$TMP/app/$APP_NAME/Contents/Info.plist" LSMinimumSystemVersion 2>/dev/null || true)"
  fi
  CURRENT_MACOS="$(sw_vers -productVersion 2>/dev/null || true)"
  if [[ "$MIN_MACOS" =~ ^[0-9]+([.][0-9]+){0,2}$ && "$CURRENT_MACOS" =~ ^[0-9]+([.][0-9]+){0,2}$ ]] && [ "$(version_code "$CURRENT_MACOS")" -lt "$(version_code "$MIN_MACOS")" ]; then
    echo "@@needMacos@@"; exit 1
  fi
fi
[ -d "$DEST" ] && [ -w "$DEST" ] || DEST="$HOME/Applications"
mkdir -p "$DEST"
if [ -e "$DEST/$APP_NAME" ] && ! is_ohabout_bundle "$DEST/$APP_NAME"; then
  echo "@@otherApp@@"; exit 1
fi
# @@cStop@@
STOPPED=""
stop_bundle() {
  local name="$1" dir path
  for dir in "$DEST" "\${INSTALL_DIR:-/Applications}" "$HOME/Applications"; do
    path="$dir/$name"
    [ -d "$path" ] || continue
    if ! is_ohabout_bundle "$path"; then continue; fi
    local escaped
    escaped="$(printf '%s' "$path/Contents/MacOS/" | sed 's/[][\\.^$*+?(){}|]/\\\\&/g')"
    pkill -f "^$escaped" >/dev/null 2>&1 && { STOPPED=1; sleep 1; } || true
  done
}
stop_bundle "$APP_NAME"
[ -z "$STOPPED" ] || echo "@@stopped@@"
# @@cSwapA@@
# @@cSwapB@@
NEW="$DEST/.$APP_NAME.new.$$"; KEEP="$DEST/.$APP_NAME.old.$$"
rm -rf "$NEW" "$KEEP"
mv "$TMP/app/$APP_NAME" "$NEW" || { rm -rf "$NEW"; echo "@@noPlace@@"; exit 1; }
if [ -e "$DEST/$APP_NAME" ]; then mv "$DEST/$APP_NAME" "$KEEP" || { rm -rf "$NEW"; echo "@@noReplace@@"; exit 1; }; fi
if ! mv "$NEW" "$DEST/$APP_NAME"; then
  if [ -e "$KEEP" ]; then mv "$KEEP" "$DEST/$APP_NAME" || true; fi
  rm -rf "$NEW"; echo "@@noSwap@@"; exit 1
fi
rm -rf "$KEEP"
xattr -dr com.apple.quarantine "$DEST/$APP_NAME" 2>/dev/null || true
# @@cMove@@
MOVE_FAILED=""
if [ -n "$OLD_CONF" ] && [ -d "$OLD_CONF" ] && [ ! -e "$CONF" ]; then
  if mv "$OLD_CONF" "$CONF" 2>/dev/null; then echo "@@moved@@"; else MOVE_FAILED=1; echo "@@moveFail@@"; fi
fi
# @@cAddr@@
if [ -z "$MOVE_FAILED" ]; then
  mkdir -p "$CONF"
  [ -f "$CONF/config.json" ] || printf '{\\n  "serverUrl": "%s"\\n}\\n' "$INSTALL_SERVER" > "$CONF/config.json"
  # @@cAddrA@@
  # @@cAddrB@@
  printf '%s\\n' "$INSTALL_SERVER" > "$CONF/install-server"
fi
echo ""
echo "@@installed@@"
if [ -z "\${NO_OPEN:-}" ]; then open "$DEST/$APP_NAME"; echo "@@opened@@"; fi
`;

// 글 안의 {자리}가 가리키는 셸 변수. 글에는 셸 변수 이름이 아니라 {자리}만 있어요.
const SHELL_VARS = { server: '$SERVER', code: '$CODE', arch: '$ARCH', machine: '$MACHINE', file: '$FILE', label: '$LABEL', version: '$VERSION', versionBraced: '\${VERSION}', minMacos: '$MIN_MACOS', currentMacos: '$CURRENT_MACOS', dest: '$DEST', app: '$APP_NAME', oldConf: '$OLD_CONF' };
const SENTINEL = (name) => `\u0001${name}\u0002`;
const SENTINEL_PARAMS = Object.fromEntries(Object.keys(SHELL_VARS).map((name) => [name, SENTINEL(name)]));
// 큰따옴표 안에서 뜻이 있는 글자(\ " $ 백틱)는 글 쪽에 있어도 글자 그대로 나오게 막아요(언어 팩의 글이 스크립트를 깨지 못하게).
const quoteSafe = (s) => s.replace(/[\\"$`]/g, '\\$&');

/** ?lang= 값 → 등록된 언어 코드. 없거나 모양이 틀리거나 등록되지 않았으면 null(한국어). 값은 코드 목록에서 고르므로 스크립트에 그대로 들어가지 않아요. */
export function installLang(value) {
  const tag = String(value ?? '').trim();
  if (!tag || tag.length > 35 || !/^[A-Za-z0-9_-]+$/.test(tag)) return null;
  return matchLocale(tag, LOCALES) || null;
}

/** 설치 스크립트 본문. origin 은 originOf 로 검증한 이 서버 주소, locale 은 installLang 의 결과(없으면 한국어). */
export function installScript(origin, locale) {
  const i18n = createI18n(locale || 'ko');
  const body = TEMPLATE.replace(/@@(\w+)@@/g, (_, key) => {
    const text = i18n.t(`server.install.${key}`, SENTINEL_PARAMS);
    return /^(c[A-Z]|head$)/.test(key) ? text.replace(/\s*\n\s*/g, ' ') : quoteSafe(text);
  }).replace(/\u0001(\w+)\u0002/g, (_, name) => SHELL_VARS[name]);
  return body.replace('__OLD_CONF_NAME__', () => OLD_CONF_NAME).replace('__ORIGIN__', () => origin);
}
