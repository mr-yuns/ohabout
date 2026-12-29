// 앱이 어디서 열렸는지, 그 자리에서 스스로 업데이트할 수 있는지, 켤 때 무엇을 물을지 정합니다(시험: test/appPlace.test.mjs).
// 웹에서 받은 압축 파일을 풀어 다운로드 폴더에서 바로 열면 macOS 가 앱을 읽기 전용 임시 위치(App Translocation)에서 돌립니다.
// 그 자리에서는 앱이 자기를 바꿔 넣을 수 없으니, 응용 프로그램 폴더로 옮기도록(app.moveToApplicationsFolder) 이끕니다.
// 이 파일은 electron 을 불러오지 않습니다(경로·버전만 보고 정함).
import { resolve, join } from 'node:path';
import { newerVersion } from './update.mjs';

export const BUNDLE_ID = 'com.ohabout';

/** 실행 파일(…/ohabout.app/Contents/MacOS/ohabout) → 앱 묶음 경로(…/ohabout.app) */
export const bundleOf = (execPath) => resolve(String(execPath || '/'), '..', '..', '..');

const under = (path, dir) => !!dir && path.startsWith(`${dir}/`);

/**
 * 앱이 있는 곳. home 은 사용자 홈 폴더, electronInApps 는 app.isInApplicationsFolder() 의 값.
 * 'translocated'(macOS 임시 위치) · 'applications'(/Applications 아래) · 'userApplications'(~/Applications 아래)
 * · 'downloads'(~/Downloads 아래) · 'other'(그 밖)
 */
export function appPlace(bundle, home, { electronInApps = false } = {}) {
  const path = resolve(String(bundle || '/'));
  const h = home ? resolve(String(home)) : '';
  // Electron 의 app.isInApplicationsFolder() 가 true 면(이름이 Applications 인 폴더 어디든, 예: /Volumes/Data/Applications,
  // ~/Downloads/Applications) moveToApplicationsFolder 는 옮기지 않고 true 만 돌려줍니다. 그런 곳은 응용 프로그램 폴더로 보고 옮기기를 묻지 않습니다.
  if (electronInApps) return 'applications';
  if (path.includes('/AppTranslocation/')) return 'translocated';
  if (under(path, '/Applications')) return 'applications';
  if (h && under(path, join(h, 'Applications'))) return 'userApplications';
  if (h && under(path, join(h, 'Downloads'))) return 'downloads';
  return 'other';
}

export const inApplications = (place) => place === 'applications' || place === 'userApplications';

/**
 * 업데이트 길. parentWritable: 앱이 든 폴더에 쓸 수 있는지.
 * → { canInstall: 앱 안에서 바로 바꿔 넣음, moveNeeded: 먼저 응용 프로그램 폴더로 옮겨야 함 }
 *   둘 다 false 면 설치 명령을 복사해 터미널에서 설치합니다(개발 실행, 쓸 수 없는 응용 프로그램 폴더).
 */
export function updatePlan({ packaged, place, parentWritable }) {
  if (!packaged) return { canInstall: false, moveNeeded: false };
  // 임시 위치는 읽기 전용이고, 다운로드 폴더에 둔 앱은 다시 열 때 임시 위치로 옮겨질 수 있어 옮기기를 권합니다.
  if (place === 'translocated' || place === 'downloads') return { canInstall: false, moveNeeded: true };
  if (inApplications(place)) return { canInstall: !!parentWritable, moveNeeded: false };
  // 그 밖의 폴더: 쓸 수 있으면 그 자리에서 바꾸고, 쓸 수 없으면(읽기 전용 디스크 이미지 등) 옮깁니다.
  return parentWritable ? { canInstall: true, moveNeeded: false } : { canInstall: false, moveNeeded: true };
}

const VERSION = /^\d+\.\d+\.\d+$/;

/**
 * 응용 프로그램 폴더에 있는 다른 ohabout 사본 가운데 가장 새 것. 이 앱 자신과 다른 앱(번들 식별자가 다름)은 뺍니다.
 * copies: [{ path, id, version }] (읽지 못한 것은 id·version 이 비어 있음) → { path, version } | null
 */
export function pickInstalled(copies, ownBundle) {
  const own = resolve(String(ownBundle || '/'));
  let best = null;
  for (const c of copies || []) {
    if (!c || c.id !== BUNDLE_ID || !VERSION.test(String(c.version || '')) || resolve(String(c.path)) === own) continue;
    if (!best || newerVersion(c.version, best.version)) best = { path: String(c.path), version: String(c.version) };
  }
  return best;
}

/** 다른 사본을 열지 않겠다고 한 답을 기억할 열쇠(그 사본·그 버전에만). */
export const openKey = (installed) => (installed ? `${installed.path}@${installed.version}` : '');

/**
 * 무엇을 물을지. → { ask: 'none' } | { ask: 'openInstalled', installed } | { ask: 'askMove' }
 * - 응용 프로그램 폴더에 이 앱과 같거나 더 새 사본이 있으면(이 앱이 그 폴더 밖일 때), 또는 더 새 사본이 다른 응용 프로그램 폴더에 있으면
 *   그 사본을 열지 묻습니다. 다운로드 폴더에 남은 옛 사본이 계속 업데이트를 권하지 않게 합니다.
 * - 응용 프로그램 폴더 밖이면 옮길지 묻습니다.
 * declined: 켤 때 [나중에]로 답한 것 { move: true, open: openKey } — 켤 때만 넘깁니다(업데이트 단추로 물을 때는 늘 물음).
 */
export function placePlan({ packaged, place, current, installed = null, declined = {} }) {
  if (!packaged) return { ask: 'none' };
  const inApps = inApplications(place);
  if (installed && (inApps ? newerVersion(installed.version, current) : !newerVersion(current, installed.version))) {
    return declined?.open === openKey(installed) ? { ask: 'none' } : { ask: 'openInstalled', installed };
  }
  if (inApps || declined?.move) return { ask: 'none' };
  return { ask: 'askMove' };
}

/** 옮기기 묻는 창의 본문 열쇠(사전 main.move.*): 어디서 열렸는지 쉬운 말로(실제 /private/var/… 경로는 보이지 않음). */
export function moveBodyKey(place, why) {
  if (why === 'update') return 'main.move.forUpdate';
  // 임시 위치(App Translocation)는 사용자가 모르는 곳이라 "지금 위치"로 말합니다.
  return place === 'downloads' ? 'main.move.fromDownloads' : 'main.move.fromHere';
}

/**
 * app.moveToApplicationsFolder 의 conflictHandler 답. existing: 옮길 자리에 이미 있는 앱 { id, version } | null
 * - 'exists': 옮길 자리의 앱이 이 앱보다 옛 ohabout 이면 휴지통으로 보내고 바꿉니다(Electron 기본 동작).
 *   다른 앱이거나 같거나 더 새 ohabout 이면 건드리지 않습니다(false).
 * - 'existsAndRunning': 그 앱이 켜져 있으면 그 앱을 앞으로 가져오고 이 앱은 끕니다(기본 동작).
 */
export function moveConflict(type, existing, current) {
  if (type === 'existsAndRunning') return true;
  if (type !== 'exists') return false;
  return !!existing && existing.id === BUNDLE_ID && VERSION.test(String(existing.version || '')) && newerVersion(current, existing.version);
}

// 이 앱이 꺼지기를(최대 60초) 기다렸다가 다른 사본의 격리 표시를 지우고(다시 임시 위치에서 돌지 않게) 엽니다.
// 끄기를 취소해 60초 안에 꺼지지 않으면 아무것도 하지 않습니다(같은 데이터 폴더로 두 앱이 뜨지 않게).
const OPEN_SCRIPT = [
  'i=0',
  'while kill -0 "$1" 2>/dev/null; do i=$((i+1)); [ "$i" -gt 300 ] && exit 0; sleep 0.2; done',
  '/usr/bin/xattr -dr com.apple.quarantine "$2" 2>/dev/null',
  '/usr/bin/open "$2"',
].join('\n');

/** spawn('/bin/sh', openInstalledArgs(...)) 에 넘길 인자. 경로는 인자로 넘겨 스크립트 글에 섞이지 않게 합니다. */
export function openInstalledArgs({ pid, path }) {
  return ['-c', OPEN_SCRIPT, 'ohabout-open', String(Number(pid)), String(path)];
}
