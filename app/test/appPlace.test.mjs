// 앱 위치와 업데이트 길: 응용 프로그램 폴더 밖(다운로드·macOS 임시 위치)에서 열린 앱은 옮기기를 권하고, 터미널 명령은 쓸 수 없는 설치에만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { appPlace, bundleOf, updatePlan, pickInstalled, placePlan, openKey, moveBodyKey, moveConflict, openInstalledArgs } from '../electron/appPlace.mjs';

const HOME = '/Users/sam';
const PATHS = {
  applications: '/Applications/ohabout.app',
  userApplications: `${HOME}/Applications/ohabout.app`,
  translocated: '/private/var/folders/x1/abc123/T/AppTranslocation/0A1B2C3D-1111-2222-3333-444455556666/d/ohabout.app',
  downloads: `${HOME}/Downloads/ohabout.app`,
  downloadsSub: `${HOME}/Downloads/ohabout-1.0.61-arm64/ohabout.app`,
  desktop: `${HOME}/Desktop/ohabout.app`,
};

test('bundleOf: 실행 파일 경로에서 앱 묶음 경로', () => {
  assert.equal(bundleOf('/Applications/ohabout.app/Contents/MacOS/ohabout'), '/Applications/ohabout.app');
  assert.equal(bundleOf(`${PATHS.translocated}/Contents/MacOS/ohabout`), PATHS.translocated);
});

test('appPlace: 응용 프로그램 폴더 두 곳, macOS 임시 위치, 다운로드, 그 밖', () => {
  assert.equal(appPlace(PATHS.applications, HOME), 'applications');
  assert.equal(appPlace('/Applications/Utilities/ohabout.app', HOME), 'applications');
  assert.equal(appPlace(PATHS.userApplications, HOME), 'userApplications');
  assert.equal(appPlace(PATHS.translocated, HOME), 'translocated');
  assert.equal(appPlace(PATHS.downloads, HOME), 'downloads');
  assert.equal(appPlace(PATHS.downloadsSub, HOME), 'downloads');
  assert.equal(appPlace(PATHS.desktop, HOME), 'other');
  // 이름만 비슷한 폴더는 응용 프로그램 폴더가 아님
  assert.equal(appPlace('/ApplicationsOld/ohabout.app', HOME), 'other');
  assert.equal(appPlace(`${HOME}/DownloadsOld/ohabout.app`, HOME), 'other');
  // Electron 이 응용 프로그램 폴더로 보는 곳(이름이 Applications 인 폴더 어디든·심볼릭 링크로 이은 곳): 옮기기는 아무것도 하지 않으니 응용 프로그램 폴더로 봄
  assert.equal(appPlace('/Volumes/Data/Applications/ohabout.app', HOME), 'other');
  assert.equal(appPlace('/Volumes/Data/Applications/ohabout.app', HOME, { electronInApps: true }), 'applications');
  assert.equal(appPlace(`${HOME}/Downloads/Applications/ohabout.app`, HOME, { electronInApps: true }), 'applications');
  assert.equal(appPlace('/ApplicationsOld/ohabout.app', HOME, { electronInApps: true }), 'applications');
  // 다운로드 폴더 안에서 임시 위치로 옮겨진 경우에도 임시 위치로 봄
  assert.equal(appPlace(`${HOME}/Downloads/AppTranslocation/x/d/ohabout.app`, HOME), 'translocated');
});

test('updatePlan: 임시 위치·다운로드는 옮기기, 쓸 수 없는 응용 프로그램 폴더만 설치 명령, 개발 실행은 바꿔 넣지 않음', () => {
  const plan = (key, parentWritable) => updatePlan({ packaged: true, place: appPlace(PATHS[key], HOME), parentWritable });
  assert.deepEqual(plan('applications', true), { canInstall: true, moveNeeded: false });
  assert.deepEqual(plan('userApplications', true), { canInstall: true, moveNeeded: false });
  assert.deepEqual(plan('applications', false), { canInstall: false, moveNeeded: false }); // 관리자가 넣어 둔 앱: 명령 복사
  assert.deepEqual(plan('translocated', false), { canInstall: false, moveNeeded: true });
  assert.deepEqual(plan('translocated', true), { canInstall: false, moveNeeded: true });
  assert.deepEqual(plan('downloads', true), { canInstall: false, moveNeeded: true }); // 쓸 수 있어도 옮기기
  assert.deepEqual(plan('desktop', true), { canInstall: true, moveNeeded: false });
  assert.deepEqual(plan('desktop', false), { canInstall: false, moveNeeded: true });
  assert.deepEqual(updatePlan({ packaged: false, place: 'downloads', parentWritable: true }), { canInstall: false, moveNeeded: false });
  // Electron 이 응용 프로그램 폴더로 보는 곳: 옮기기를 권하지 않고, 쓸 수 있으면 바로·없으면 명령 복사(업데이트 단추가 죽지 않음)
  const electron = (path, parentWritable) => updatePlan({ packaged: true, place: appPlace(path, HOME, { electronInApps: true }), parentWritable });
  for (const path of ['/Volumes/Data/Applications/ohabout.app', `${HOME}/Downloads/Applications/ohabout.app`, '/ApplicationsOld/ohabout.app']) {
    assert.deepEqual(electron(path, true), { canInstall: true, moveNeeded: false }, path);
    assert.deepEqual(electron(path, false), { canInstall: false, moveNeeded: false }, path);
  }
});

test('pickInstalled: 이 앱 자신·다른 앱·읽지 못한 사본은 빼고 가장 새 것', () => {
  const copies = [
    { path: PATHS.applications, id: 'com.ohabout', version: '1.0.60' },
    { path: PATHS.userApplications, id: 'com.ohabout', version: '1.0.62' },
  ];
  assert.deepEqual(pickInstalled(copies, PATHS.downloads), { path: PATHS.userApplications, version: '1.0.62' });
  assert.deepEqual(pickInstalled(copies, PATHS.userApplications), { path: PATHS.applications, version: '1.0.60' });
  assert.equal(pickInstalled([{ path: PATHS.applications, id: 'com.other', version: '9.0.0' }], PATHS.downloads), null);
  assert.equal(pickInstalled([{ path: PATHS.applications, id: '', version: '' }], PATHS.downloads), null);
  assert.equal(pickInstalled([], PATHS.downloads), null);
});

test('placePlan: 켤 때 옮기기·설치된 사본 열기·묻지 않음', () => {
  const at = (key, extra = {}) => placePlan({ packaged: true, place: appPlace(PATHS[key], HOME), current: '1.0.61', ...extra });
  assert.deepEqual(at('downloads'), { ask: 'askMove' });
  assert.deepEqual(at('translocated'), { ask: 'askMove' });
  assert.deepEqual(at('applications'), { ask: 'none' });
  assert.deepEqual(at('userApplications'), { ask: 'none' });
  assert.deepEqual(placePlan({ packaged: false, place: 'downloads', current: '1.0.61' }), { ask: 'none' });
  // Electron 이 응용 프로그램 폴더로 보는 곳에서는 켤 때 옮기기를 묻지 않음(옮기기를 눌러도 아무 일이 없고 창 없이 남던 길)
  for (const path of ['/Volumes/Data/Applications/ohabout.app', `${HOME}/Downloads/Applications/ohabout.app`, '/ApplicationsOld/ohabout.app']) {
    assert.deepEqual(placePlan({ packaged: true, place: appPlace(path, HOME, { electronInApps: true }), current: '1.0.61' }), { ask: 'none' }, path);
  }
  // [나중에]를 기억함(켤 때만 넘김)
  assert.deepEqual(at('downloads', { declined: { move: true } }), { ask: 'none' });
  // 다운로드에 남은 옛 사본: 응용 프로그램 폴더에 같거나 더 새 사본이 있으면 그것을 열지 묻고, 옮기기(옛 사본으로 덮기)는 묻지 않음
  const same = { path: PATHS.applications, version: '1.0.61' };
  const newer = { path: PATHS.applications, version: '1.0.62' };
  const older = { path: PATHS.applications, version: '1.0.60' };
  assert.deepEqual(at('translocated', { installed: same }), { ask: 'openInstalled', installed: same });
  assert.deepEqual(at('downloads', { installed: newer }), { ask: 'openInstalled', installed: newer });
  assert.deepEqual(at('downloads', { installed: older }), { ask: 'askMove' });
  assert.deepEqual(at('downloads', { installed: newer, declined: { move: true, open: openKey(newer) } }), { ask: 'none' });
  // 그 사본이 다시 바뀌면(새 버전) 다시 물음
  assert.deepEqual(at('downloads', { installed: { ...newer, version: '1.0.63' }, declined: { open: openKey(newer) } }).ask, 'openInstalled');
  // 응용 프로그램 폴더 안에서는 다른 응용 프로그램 폴더의 더 새 사본만(예: 터미널 설치로 ~/Applications 에 새로 생긴 사본)
  assert.deepEqual(at('applications', { installed: { path: PATHS.userApplications, version: '1.0.62' } }).ask, 'openInstalled');
  assert.deepEqual(at('applications', { installed: { path: PATHS.userApplications, version: '1.0.61' } }).ask, 'none');
});

test('옮기지 못한 까닭은 한 문장: 진행 줄·설정의 실패 줄(첫 문장만 보임)에도 Finder 안내가 남음', async () => {
  const { failReason } = await import('../src/lib/updateProgress.js');
  const { t, setLocale } = await import('../core/i18n/index.mjs');
  for (const lang of ['ko', 'en']) {
    setLocale(lang);
    const text = t('main.move.failed');
    assert.equal(failReason({ stage: 'failed', reason: text }), text, lang);
    assert.match(text, /Finder/);
  }
  setLocale('ko');
});

test('moveBodyKey: 실제 경로 대신 쉬운 말', () => {
  assert.equal(moveBodyKey('downloads', 'launch'), 'main.move.fromDownloads');
  assert.equal(moveBodyKey('translocated', 'launch'), 'main.move.fromHere');
  assert.equal(moveBodyKey('other', 'launch'), 'main.move.fromHere');
  assert.equal(moveBodyKey('translocated', 'update'), 'main.move.forUpdate');
});

test('moveConflict: 옛 ohabout 만 바꾸고, 다른 앱·같거나 더 새 사본은 건드리지 않음', () => {
  assert.equal(moveConflict('exists', { id: 'com.ohabout', version: '1.0.60' }, '1.0.61'), true);
  assert.equal(moveConflict('exists', { id: 'com.ohabout', version: '1.0.61' }, '1.0.61'), false);
  assert.equal(moveConflict('exists', { id: 'com.ohabout', version: '1.0.62' }, '1.0.61'), false);
  assert.equal(moveConflict('exists', { id: 'com.other', version: '0.1.0' }, '1.0.61'), false);
  assert.equal(moveConflict('exists', null, '1.0.61'), false);
  assert.equal(moveConflict('existsAndRunning', null, '1.0.61'), true);
});

test('openInstalledArgs: 경로는 인자로만, 스크립트는 sh 문법에 맞음', () => {
  const args = openInstalledArgs({ pid: 123, path: '/Applications/o"$(x).app' });
  assert.equal(args[0], '-c');
  assert.deepEqual(args.slice(2), ['ohabout-open', '123', '/Applications/o"$(x).app']);
  assert.ok(!args[1].includes('Applications'));
  const syntax = spawnSync('/bin/sh', ['-n', '-c', args[1]]);
  if (syntax.error?.code !== 'ENOENT') assert.equal(syntax.status, 0, String(syntax.stderr));
});

test('main.mjs: 업데이트는 위치에 따라 옮기기·명령·바로 설치로 나뉘고, 옮겨야 할 때 권한 오류를 내지 않음', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /const updateInfo = \(\) => \(\{[^\n]*\.\.\.installPlan\(\)/);
  const install = main.slice(main.indexOf("handle('update:install'"), main.indexOf("handle('update:install'") + 1500);
  assert.ok(install.indexOf('info.moveNeeded') >= 0 && install.indexOf("placeAsk('update')") > install.indexOf('info.moveNeeded'));
  assert.ok(install.indexOf('info.moveNeeded') < install.indexOf('noPermissionChangeApps'));
  // 켤 때 첫 창보다 먼저 묻고, 옮기거나 다른 사본을 열면 창을 만들지 않되 꺼지지 않으면 20초 뒤 엶
  const ready = main.slice(main.indexOf('app.whenReady().then(async'));
  assert.match(ready, /if \(\(await placeAsk\('launch'\)\) === 'stay'\) startMain\(\);\n  else setTimeout\(\(\) => \{ if \(!quitReady\) startMain\(\); \}, 20e3\);/);
  // 묻는 사이에 Dock·다시 열기·초대 링크로 창이 생겼으면 새로 만들지 않음(주 창 하나), 바탕 일은 한 번만
  assert.match(main, /function startMain\(\) \{\n  if \(mainStarted\) return;\n  mainStarted = true;\n  if \(!win \|\| win\.isDestroyed\(\)\) createWindow\(\); else showPrimaryWindow\(\);/);
  assert.equal((main.match(/^  createWindow\(\);$/gm) || []).length, 0);
  // Electron 의 판정을 넣고, 이미 응용 프로그램 폴더라고 보면 moveToApplicationsFolder 를 부르지 않음
  assert.match(main, /const ownPlace = \(bundle\) => appPlace\(bundle, homedir\(\), \{ electronInApps: electronInApps\(\) \}\);/);
  assert.match(main, /if \(!electronInApps\(\) && app\.moveToApplicationsFolder\(/);
  const ask = main.slice(main.indexOf('async function placeAsk'), main.indexOf("handle('app:moveToApplications'"));
  // 옮길 자리에 다른 앱·읽지 못한 앱이 있으면 옮기기 전에 멈춤(관리자 권한 길은 conflictHandler 없이 지우므로)
  assert.ok(ask.indexOf("if (existing && !moveConflict('exists', existing, app.getVersion())) return failed();") < ask.indexOf('app.moveToApplicationsFolder('));
  // 업데이트 단추로 옮길 때는 평소 업데이트처럼 내 AI 가 일하는 중인지 먼저 묻고, 옮기지 못하면 되돌림
  assert.ok(ask.indexOf("askBusy('update')") > 0 && ask.indexOf("askBusy('update')") < ask.indexOf('app.moveToApplicationsFolder('));
  assert.match(ask, /if \(why === 'update'\) \{ quitDecided = false; orchestrator\.resumeAfterQuit\(\); \}/);
  // 내가 미룬 업데이트는 오류(throw)가 아니라 알림
  assert.match(install, /=== 'cancel'\) return \{ postponed: true, notice: t\('main\.app\.updatePostponedWhatWork'\) \};/);
});

test('화면: 옮겨야 하면 [응용 프로그램 폴더로 옮기기], 설정 › 앱 정보는 업데이트 실패를 알림 줄 대신 카드 아래에 남김', () => {
  const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  assert.match(preload, /moveApp: \(\) => call\('app:moveToApplications'\)/);
  const settings = readFileSync(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');
  assert.match(settings, /const updateButton = how\.moveNeeded\s*\? <BusyButton className="btn sm primary" onClick=\{move\}>\{t\('settings\.about\.moveApp'\)\}/);
  assert.match(settings, /!how\.canInstall\s*\? <BusyButton className="btn sm primary" onClick=\{copyCommand\}>\{t\('nav\.app\.copyCommand'\)\}/);
  assert.match(settings, /setUpdFail\(p\?\.stage === 'failed' \? failReason\(p\) : ''\)/);
  assert.match(settings, /\{updFail && <ErrorLine text=\{updFail\} \/>\}/);
  assert.doesNotMatch(settings, /installUpdate\(true\)\.catch\(\(e\) => onToast/);
  assert.match(settings, /installUpdate\(true\)\.then\(\(r\) => \{ if \(r\?\.postponed\) onToast\?\.\(r\.notice\); \}\)/);
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /if \(progress\?\.postponed\) notify\(progress\.notice\);\n\s*if \(updateRevision\.current === revision\) setUpdateProg\(progress\?\.stage \? progress : null\);/);
});
