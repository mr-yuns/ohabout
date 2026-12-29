// 앱 안 업데이트의 무결성 확인(순수 함수: 네트워크·화면을 쓰지 않습니다).
// 배포자가 따로 보관하는 개인 키(Ed25519)로 version.json 에 서명하고, 앱은 소스에 넣어 둔 공개 키로 확인합니다.
// 방 서버나 통신 구간을 손에 넣은 사람이 파일을 바꿔도, 개인 키가 없으면 서명을 만들 수 없어 앱이 받지 않습니다.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readdirSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { t } from '../core/i18n/index.mjs';
import { isLocale } from '../core/i18n/locale.mjs';
import { localError } from './localError.mjs';

// 내려받기 파일 이름: "<이름>-<버전>-arm64.zip" 꼴만 받습니다(경로·다른 확장자를 넣을 수 없게).
// 지금 배포본은 ohabout-<버전>-arm64.zip 입니다. 앞의 이름은 글자·숫자만 받되 고정하지 않아, 나중에 이름이 바뀌어도 서명만 맞으면 받습니다.
export const RELEASE_FILE = /^[A-Za-z][A-Za-z0-9]{0,31}-\d+\.\d+\.\d+-arm64\.zip$/;
export const RELEASE_NAME = 'ohabout';
const VERSION = /^\d+\.\d+\.\d+$/;
// 받아들이는 번들 식별자. 식별자를 바꿀 때는 새 식별자를 이 목록에 더한 버전을 먼저 배포합니다.
export const BUNDLE_ID = 'com.ohabout';
export const BUNDLE_IDS = [BUNDLE_ID];
// 번들(.app) 이름에 쓸 수 있는 글자: 경로를 벗어나거나 셸에서 뜻이 달라지는 글자는 받지 않습니다.
const BUNDLE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,60}\.app$/;
// 받기 제한 시간은 전체 시간이 아니라 "데이터가 이만큼 오지 않으면 끊기"입니다(느린 연결이어도 받는 동안은 끝까지 받게).
export const IDLE_TIMEOUT_MS = 30_000;
// 받는 속도로 본 남은 시간이 이보다 길면 진행 줄에 "연결이 느려요"를 보입니다. 남은 시간 숫자는 SHOWN_ETA_MS 까지만 보입니다.
export const SLOW_ETA_MS = 10 * 60_000;
const SHOWN_ETA_MS = 60 * 60_000;
// 느리다고 판단하려면 이만큼 고르게 잰 속도가 있어야 합니다(첫 패킷 몇 개로 판단하지 않게).
const SLOW_SPAN_MS = 8000;
export const slowText = () => t('main.update.slow');
export const droppedText = () => t('main.update.dropped');
const unreachableText = () => t('main.update.unreachable');
export const MAX_ZIP_BYTES = 600 * 1024 * 1024;

/** 이 앱이 이미 지금 언어로 만든 오류(friendlyUpdateError 가 그대로 보여 줘요) */
export { localError };

export class UpdateError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** a 가 b 보다 높은 버전인지 봅니다(숫자 세 자리). */
export function newerVersion(a, b) {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

/** 현재 macOS 버전이 번들이 요구하는 최소 버전 이상인지 봅니다. */
export function macosVersionAtLeast(current, minimum) {
  const version = /^\d+(?:\.\d+){0,2}$/;
  if (!version.test(current) || !version.test(minimum)) return true;
  return !newerVersion(minimum, current);
}

// 공개 키는 base64 로 적은 SPKI(DER) 입니다.
function keyOf(b64) {
  return createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
}

/** version.json 의 글자 그대로(bytes)와 서명(base64)이 공개 키 가운데 하나와 맞는지 봅니다. */
export function signatureOk(bytes, sigB64, publicKeys) {
  let sig;
  try {
    const text = String(sigB64 || '').trim();
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return false;
    sig = Buffer.from(text, 'base64');
  } catch {
    return false;
  }
  if (sig.length !== 64) return false; // Ed25519 서명은 64바이트
  for (const k of publicKeys || []) {
    try {
      if (verify(null, bytes, keyOf(k), sig)) return true;
    } catch {}
  }
  return false;
}

/**
 * 받은 version.json 을 확인하고 내용을 돌려줍니다. 하나라도 맞지 않으면 UpdateError 를 던집니다.
 * - 서명이 없거나 틀림 → 업데이트하지 않음
 * - 버전이 지금보다 높지 않음(같거나 낮음) → 업데이트하지 않음(옛 버전으로 되돌리기 금지)
 * - 파일 이름·sha256·크기 형식이 맞지 않음 → 업데이트하지 않음
 * @param {{ jsonBytes: Buffer, signature: string|null, publicKeys: string[], currentVersion: string }} input
 */
export function verifyRelease({ jsonBytes, signature, publicKeys, currentVersion }) {
  if (!publicKeys?.length) throw new UpdateError('no_key', t('main.update.unverified'));
  if (!signature || !String(signature).trim()) throw new UpdateError('no_signature', t('main.update.unverified'));
  if (!signatureOk(jsonBytes, signature, publicKeys)) throw new UpdateError('bad_signature', t('main.update.unverified'));
  let rel;
  try {
    rel = JSON.parse(Buffer.from(jsonBytes).toString('utf8'));
  } catch {
    throw new UpdateError('bad_manifest', t('main.update.couldntReadNewVersions'));
  }
  if (!rel || typeof rel !== 'object' || !VERSION.test(String(rel.version)) || !RELEASE_FILE.test(String(rel.file)) || !/^[0-9a-f]{64}$/.test(String(rel.sha256)) || !Number.isInteger(rel.size) || rel.size <= 0 || rel.size > MAX_ZIP_BYTES) {
    throw new UpdateError('bad_manifest', t('main.update.newVersionsInformationIsnt'));
  }
  if (!rel.file.endsWith(`-${rel.version}-arm64.zip`)) throw new UpdateError('bad_manifest', t('main.update.fileNameVersionNew'));
  if (!newerVersion(rel.version, currentVersion)) throw new UpdateError('not_newer', t('main.update.versionServerIsntNewer', { version: rel.version, currentVersion }));
  return rel;
}

/** 내려받은 zip 이 서명된 정보(크기·sha256)와 같은지 봅니다. */
export function checkZip(buf, rel) {
  if (buf.length !== rel.size) throw new UpdateError('bad_size', t('main.update.downloadedFileWrongSize'));
  if (createHash('sha256').update(buf).digest('hex') !== rel.sha256) throw new UpdateError('bad_hash', t('main.update.updateFileDamagedTry'));
  return true;
}

/**
 * 응답 본문을 흘려 받으면서 크기를 봅니다. 상한을 넘는 순간 받기를 끊습니다
 * (Content-Length 없이 큰 본문을 흘려보내도 메모리를 다 쓰지 않게. 서명을 확인하기 전 단계에도 적용됩니다).
 * @param {{ body: ReadableStream, headers?: Headers }} res fetch 응답
 */
export async function readCapped(res, maxBytes, onChunk = null) {
  const tooBig = () => new UpdateError('too_big', t('main.update.fileDownloadBiggerThan'));
  if (Number(res.headers?.get?.('content-length') || 0) > maxBytes) {
    await res.body?.cancel?.().catch(() => {});
    throw tooBig();
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooBig();
    }
    chunks.push(Buffer.from(value));
    onChunk?.(size);
  }
  return Buffer.concat(chunks);
}

/**
 * 내려받기 하나(새 버전 정보·파일). 본문을 흘려 받으며(readCapped) 데이터가 idleMs 동안 오지 않으면 끊습니다. 전체 시간은 묶지 않습니다.
 * 다른 주소로 넘기는 응답은 따르지 않고, 없으면(404) null 입니다.
 * 데이터가 오지 않아 끊으면 'slow', 받다가 연결이 끊기면 'dropped', 연결하지 못하거나 서버 오류면 'network' 코드의 UpdateError 를 던집니다.
 */
export async function fetchCapped(url, { maxBytes, idleMs = IDLE_TIMEOUT_MS, onChunk = null, headers = {}, fetchImpl = globalThis.fetch } = {}) {
  const ctl = new AbortController();
  let timer = null;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => ctl.abort(new UpdateError('slow', slowText())), idleMs); };
  // 시간 초과(DOMException TimeoutError 는 code 23 이 붙어 있어 code 만 보고 다시 던지면 안 됨)와 끊김을 우리 오류로 바꿉니다.
  const fail = (e, code, text) => {
    if (e instanceof UpdateError) return e;
    if (ctl.signal.aborted || e?.name === 'TimeoutError') return new UpdateError('slow', slowText());
    return new UpdateError(code, text);
  };
  arm();
  try {
    let res;
    try {
      res = await fetchImpl(url, { redirect: 'error', signal: ctl.signal, headers });
    } catch (e) {
      throw fail(e, 'network', unreachableText());
    }
    if (res.status === 404) { await res.body?.cancel?.().catch(() => {}); return null; }
    if (!res.ok) { await res.body?.cancel?.().catch(() => {}); throw new UpdateError('network', unreachableText()); }
    arm();
    try {
      return await readCapped(res, maxBytes, (n) => { arm(); onChunk?.(n); });
    } catch (e) {
      throw fail(e, 'dropped', droppedText());
    }
  } finally {
    clearTimeout(timer);
  }
}

// 최근 수신 구간의 앞·뒤 속도가 비슷할 때만 남은 시간을 추정합니다.
// 첫 바이트까지 기다린 시간과 한꺼번에 도착한 첫 청크는 전송 속도의 근거가 되지 않습니다.
function measuredDownloadRate(samples) {
  if (samples.length < 4) return 0;
  const first = samples[0], middle = samples[Math.floor(samples.length / 2)], last = samples.at(-1);
  const rate = (a, b) => (b.received - a.received) * 1000 / (b.at - a.at);
  const earlier = rate(first, middle), recent = rate(middle, last);
  if (Math.max(earlier, recent) > 2 * Math.min(earlier, recent)) return 0;
  return rate(first, last);
}

export async function downloadWithProgress(total, download, report, now = () => performance.now()) {
  const stallMs = 3000;
  const startedAt = now();
  const samples = [];
  let received = 0;
  let lastDataAt = null;
  let rate = 0;
  let previous;

  function publish(at) {
    const last = samples.at(-1);
    if (last && lastDataAt - last.at >= 1000 && last.received < received) {
      samples.push({ at: lastDataAt, received });
      if (samples.length > 9) samples.shift();
      rate = measuredDownloadRate(samples);
    }
    const waiting = received < total && at - (lastDataAt ?? startedAt) >= stallMs;
    const moving = !waiting && received < total && rate > 0;
    const eta = moving ? (total - received) / rate * 1000 : Infinity;
    // 남은 시간이 너무 길면 숫자 대신 측정 상태를, 충분히 잰 속도로도 아주 오래 걸리면 "연결이 느려요"를 보입니다.
    const bytesPerSec = moving && eta <= SHOWN_ETA_MS ? rate : 0;
    const slow = moving && eta > SLOW_ETA_MS && samples.at(-1).at - samples[0].at >= SLOW_SPAN_MS;
    if (previous?.received === received && previous.bytesPerSec === bytesPerSec && previous.waiting === waiting && previous.slow === slow) return;
    previous = { stage: 'download', received, total, bytesPerSec, waiting, slow };
    report(previous);
  }

  publish(startedAt);
  const timer = setInterval(() => publish(now()), 250);
  try {
    return await download(bytes => {
      if (bytes <= received) return;
      const at = now();
      received = bytes;
      if (lastDataAt === null || at - lastDataAt >= stallMs) {
        samples.length = 0;
        samples.push({ at, received });
        rate = 0;
      }
      lastDataAt = at;
      if (received === total) publish(at);
    });
  } finally {
    clearInterval(timer);
  }
}

export async function restartCountdown(report, now = () => performance.now(), wait = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  const deadline = now() + 3000;
  let shown;
  for (;;) {
    const remaining = Math.max(0, deadline - now());
    const seconds = Math.ceil(remaining / 1000);
    if (seconds !== shown) report(seconds);
    shown = seconds;
    if (!seconds) return;
    await wait(Math.ceil(remaining - (seconds - 1) * 1000));
  }
}

/**
 * 풀어 놓은 폴더에서 앱 번들(.app)을 찾습니다. 번들 이름을 정해 두지 않고, 맨 위에 하나뿐인 .app 을 씁니다
 * (이름이 바뀐 배포본도 받을 수 있게. 진짜 이 앱인지는 번들 식별자와 버전으로 따로 확인합니다).
 */
export function findBundle(dir) {
  const apps = readdirSync(dir).filter((name) => name.endsWith('.app') && lstatSync(join(dir, name)).isDirectory());
  if (apps.length !== 1) throw new UpdateError('no_bundle', apps.length ? t('main.update.downloadContainsMoreThan') : t('main.update.downloadDoesntContainApp'));
  if (!BUNDLE_NAME.test(apps[0])) throw new UpdateError('no_bundle', t('main.update.downloadedAppsNameCant'));
  return { name: apps[0], path: join(dir, apps[0]) };
}

/** 번들 식별자와 버전이 서명된 정보와 맞는지 봅니다. */
export function checkBundle({ bundleId, version, minimumSystemVersion = '', currentMacos = '' }, rel) {
  if (!BUNDLE_IDS.includes(bundleId)) throw new UpdateError('bad_bundle', t('main.update.unverified'));
  if (version !== rel.version) throw new UpdateError('bad_bundle', t('main.update.unverified'));
  if (minimumSystemVersion && currentMacos && !macosVersionAtLeast(currentMacos, minimumSystemVersion)) throw new UpdateError('unsupported_os', t('main.update.appNeedsMacosLater', { minimumSystemVersion, currentMacos }));
  return true;
}

/**
 * 업데이트가 실패한 까닭을 짧은 우리말로(영어 원문을 진행 줄에 보이지 않게). 이미 우리말인 안내는 그대로 둡니다.
 */
export function friendlyUpdateError(e) {
  const raw = `${e?.code || ''} ${e?.message || ''}`;
  // 받는 단계의 시간 초과·끊김은 설치 실패가 아니라 연결 문제로 알립니다.
  if (e?.name === 'TimeoutError' || e?.code === 'slow') return slowText();
  if (e?.code === 'dropped' || e?.name === 'AbortError' || /ECONNRESET|ETIMEDOUT|UND_ERR|socket hang up/i.test(raw)) return droppedText();
  if (/ENOSPC|No space left/i.test(raw)) return t('main.update.thereIsntEnoughDisk');
  if (/EACCES|EPERM|Permission denied|Operation not permitted/i.test(raw)) return t('main.update.dontHavePermissionChange');
  // 이 앱이 직접 만든 안내(UpdateError·localError)와 예전 우리말 안내는 그대로 둡니다.
  if (e instanceof UpdateError || e?.local === true || /[가-힣]/.test(String(e?.message || ''))) return String(e.message); // hangul-ok: legacy match: older Korean messages already carry Hangul
  return t('main.update.couldntInstallNewVersion');
}

/**
 * 업데이트하고 다시 열었는데 옛 버전이 켜졌을 때 진행 줄에 보일 이유(update-pending.json 의 표시로 압니다).
 * failedStart: 새 앱이 켜지지 않아 시작 단계(boot.cjs)가 옛 앱으로 되돌렸는지(<앱>.failed 가 남음). 아니면 바꿔 넣기부터 실패한 것입니다.
 */
export function rollbackReason(mark, current, failedStart = false) {
  const to = VERSION.test(String(mark?.to || '')) ? String(mark.to) : '';
  return t(failedStart ? 'main.update.rollbackNoStart' : 'main.update.rollbackNoSwap', { to, current });
}

/**
 * 앱을 바꿔 넣는 셸 스크립트. 경로는 스크립트 글에 끼워 넣지 않고 인자($1…)로만 넘깁니다
 * (설치 경로에 $·`·" 가 있어도 명령으로 해석되지 않게).
 * 인자: $1 지금 앱의 프로세스 번호, $2 지금 앱(.app) 경로, $3 새 앱 경로, $4 임시 폴더, $5 새 앱을 둘 경로
 * 새 앱을 둘 경로는 보통 지금 앱과 같습니다. 번들 이름이 바뀐 배포본이면 같은 폴더의 새 이름을 씁니다.
 * 옛 앱은 새 앱 경로 옆의 $target.old 로 남깁니다. 새 앱이 정상으로 켜지면 새 앱이 지우고(update-pending 표시를 보고),
 * 새 앱이 켜지지 않으면 그 앱의 시작 단계(boot.cjs)가 .old 로 되돌릴지 묻습니다.
 * 지금 앱이 끝나기를 60초까지만 기다립니다(앱 끄기가 취소되면 바꾸지 않고 그만둠).
 */
export const SWAP_WAIT = 'n=0; while kill -0 "$pid" 2>/dev/null; do ((n+=1)); if [ "$n" -ge 200 ]; then rm -rf -- "$dir"; exit 1; fi; sleep 0.3; done';
export const SWAP_SCRIPT = [
  'pid="$1"; bundle="$2"; fresh="$3"; dir="$4"; target="${5:-$2}"',
  SWAP_WAIT,
  'backup="$target.old"',
  'if [ "$target" = "$bundle" ]; then rm -rf -- "$backup"; fi',
  'ok=0',
  // 다른 이름으로 바꿀 때 그 이름의 앱이나 복구 사본이 이미 있으면 보존합니다.
  'if [ "$target" = "$bundle" ] || { [ ! -e "$target" ] && [ ! -L "$target" ]; }; then',
  '  if [ ! -e "$backup" ] && [ ! -L "$backup" ] && mv -- "$bundle" "$backup"; then',
  '    if mv -- "$fresh" "$target"; then ok=1; else mv -- "$backup" "$bundle"; fi',
  '  fi',
  'fi',
  'if [ "$ok" = 1 ]; then',
  // 서명을 확인한 배포본이므로 격리 표시를 지웁니다(임시 서명 앱은 격리 표시가 있으면 열리지 않습니다).
  '  xattr -dr com.apple.quarantine "$target" 2>/dev/null',
  '  open -- "$target"',
  'else',
  '  open -- "$bundle"',
  'fi',
  'rm -rf -- "$dir"',
].join('\n');

export function swapArgs({ pid, bundle, fresh, dir, target = bundle }) {
  return ['-c', SWAP_SCRIPT, 'ohabout-update', String(Number(pid)), String(bundle), String(fresh), String(dir), String(target)];
}

/** 처음 설치·수동 업데이트 명령: 한국어(서버가 쿼리 없이 주는 언어)면 예전 그대로 짧은 주소, 다른 등록된 언어면 서버가 그 언어로 주는 ?lang=<언어 코드>. */
export function installCommand(serverUrl, locale) {
  if (!(isLocale(locale) && locale !== 'ko')) return `curl -fsSL ${serverUrl}/install.sh | bash`;
  return `curl -fsSL "${serverUrl}/install.sh?lang=${encodeURIComponent(locale)}" | bash`; // 따옴표: zsh 가 ? 를 글로브로 읽지 않게(서버 설치 안내와 같은 꼴)
}
