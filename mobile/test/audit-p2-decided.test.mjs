// 전수 검사 P2 소유자 결정(2026-12-20) 폰 항목: PH-018 새 작업의 승인 방식 칩·첨부, PH-027 방해 금지·알림 받는 시간,
// PH-028 기본 플랫폼을 설정 › 에이전트로, C-014 열 수 없는 파일을 다른 앱으로 열기.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { en, ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const withVite = async (fn) => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { return await fn(server); } finally { await server.close(); }
};

// ---------- PH-018

test('PH-018 새 작업 승인 방식(순수): 받는 Mac(startMode)이 시작할 값을 알려 줬을 때만 칩, 바꿨을 때만 보냄', async () => {
  await withVite(async (server) => {
    const { startMode } = await server.ssrLoadModule('/src/ui/HomeAi.jsx');
    const info = { startMode: true, ais: [{ id: 'claude', last: { model: '', effort: '', mode: 'default' } }, { id: 'kiro', last: { model: '', mode: '' } }] };
    assert.deepEqual(startMode(info, 'claude'), { on: true, shown: 'default', send: undefined }, '고르지 않으면 보내지 않음(Mac 이 기억한 값으로 시작)');
    assert.deepEqual(startMode(info, 'claude', { claude: 'acceptEdits' }), { on: true, shown: 'acceptEdits', send: 'acceptEdits' });
    assert.deepEqual(startMode(info, 'claude', { claude: 'default' }), { on: true, shown: 'default', send: undefined }, '같은 값으로 돌아오면 보내지 않음');
    assert.deepEqual(startMode(info, 'kiro', { kiro: 'acceptEdits' }), { on: true, shown: 'acceptEdits', send: 'acceptEdits' }, 'ACP 도 같은 규칙');
    assert.equal(startMode({ ...info, startMode: false }, 'claude').on, false, '옛 Mac: 칩 없음');
    assert.equal(startMode({ startMode: true, ais: [{ id: 'codex', last: { model: '' } }] }, 'codex').on, false, '시작할 값을 모르면 칩 없음');
  });
});

test('PH-018 새 작업 승인 방식 칩: Mac 과 같은 이름·아이콘, 위험 표시 방식은 확인을 다시 보는 Mac 에서만 고를 수 있고 아니면 흐리게, Codex 계획 모드 없음', async () => {
  await withVite(async (server) => {
    const { StartModeChip } = await server.ssrLoadModule('/src/ui/AiTaskMeter.jsx');
    const html = renderToStaticMarkup(React.createElement(StartModeChip, { ai: 'claude', mode: 'acceptEdits', onPick() {} }));
    assert.match(html, /<button type="button" class="ai-meter"[^>]*aria-label="[^"]*파일 수정은 묻지 않기/);
    const danger = renderToStaticMarkup(React.createElement(StartModeChip, { ai: 'claude', mode: 'bypassPermissions', onPick() {} }));
    assert.match(danger, /class="ai-meter danger"/, '내 Claude 설정이 위험 방식이면 그 값 그대로 빨간 글자');
  });
  const meter = read('../src/ui/AiTaskMeter.jsx');
  // 목록은 시작한 작업과 함께 쓰는 ModeSheet(D-34). 위험한 방식을 Mac 에서만 고르는 것은 확인을 다시 보지 않는 Mac 의 새 작업(wideMacOnly)뿐이에요
  const chip = meter.slice(meter.indexOf('function ModeSheet('), meter.indexOf('const wideNow ='));
  assert.match(chip, /modesOf\(ai\)\.filter\(\(m\) => !m\.collab \|\| m\.value === now\)/, 'Codex 계획 모드는 Mac 목록처럼 빼요(지금 값일 때만 보임)');
  assert.match(chip, /const macOnly = wideMacOnly && !!m\.danger && m\.value !== now;/);
  assert.match(meter.slice(meter.indexOf('export function StartModeChip(')), /<ModePick [^\n]*name="start-mode" wideMacOnly=\{!wide\} /);
  assert.match(chip, /disabled=\{macOnly\} label=\{m\.label\} hint=\{macOnly \? t\('mobile\.aiHome\.modeWideMacOnly'\) : m\.desc\}/);
  for (const d of [ko, en]) assert.notEqual(d('mobile.aiHome.modeWideMacOnly'), 'mobile.aiHome.modeWideMacOnly');
});

test('PH-018 새 작업 시트: 입력창 카드 아랫줄에 [그림 붙이기]·승인 방식 칩 ……… 모델 칩, 그림은 첫 요청에 붙이고 작업 입력칸과 같은 부품', () => {
  const home = read('../src/ui/HomeAi.jsx');
  const box = home.slice(home.indexOf('function StartBox('), home.indexOf('/** 홈 대화 하나 */'));
  assert.match(box, /<AiAttachButton ask=\{picking\} disabled=\{busy\}[^\n]*\n\s*\{mode\.on \? <StartModeChip ai=\{kind\} mode=\{mode\.shown\}[^\n]*\n\s*<span className="grow" \/>/, '왼쪽 [＋]·승인 방식, 가운데 빈 칸, 오른쪽 모델 칩');
  assert.match(box, /<div className="composer-card" \{\.\.\.writeArea\}>\n\s*<AiFileTiles files=\{attach\.files\} busy=\{busy\} filing=\{filing\} onRemove=\{attach\.remove\} \/>\n\s*<AiImageChip image=\{image\} onRemove=\{\(\) => setImage\(null\)\} \/>/, '새 Mac 은 파일 타일, 옛 Mac 은 그림 칩: 입력창 카드 맨 위(작업 화면과 같은 자리)');
  assert.match(box, /if \(!fileLimits\) return image \? \{ image: \{ name: image\.name, bytes: image\.bytes, placeOk: image\.placeOk \} \} : undefined;/, '옛 Mac 은 그림 한 장 그대로');
  assert.match(box, /files: attached, c: \{ body, typed: text, list: attach\.files, img: image \}/);
  assert.match(readFileSync(new URL('../src/ui/startTask.js', import.meta.url), 'utf8'), /\(askId\) => remote\.solo\.send\(key, c\.body, \{ \.\.\.files\(key\), askId \}\)/, '다시 눌러도 같은 번호(send-once.test.mjs)');
  assert.match(box, /beginTask\(room, draft, \{ sid, agents: [^\n]*\n\s*uploaded\.current = null;/, '쓰던 것이 남아 있으면 고른 모델·승인 방식도 그대로(new-task-keep.test.mjs)');
  assert.doesNotMatch(box, /filesClearedMac/, '글·그림·파일은 닫거나 다른 Mac 을 골라도 남기고, 받지 못하는 Mac 이면 누를 때 까닭을 알림');
  assert.match(box, /settings: JSON\.stringify\(\[kind, value, selectedModel, withEffort \? sel\.effort : null, mode\.send \?\? null\]\),/, '승인 방식을 바꾸면 새 작업을 다시 만듦');
  const parts = read('../src/ui/AiParts.jsx');
  const composer = parts.slice(parts.indexOf('export function AiComposer('), parts.indexOf('// ---------- 대화 화면'));
  assert.match(composer, /useAiImage\(\(why\) => toast\(why, 'bad'\), draft\)/, '작업 입력칸도 같은 부품');
  assert.match(composer, /<AiImageChip image=\{image\} onRemove=\{\(\) => setImage\(null\)\} \/>/);
  // 2026-12-20: 새 Mac(info.attach, 채널은 attach.room)이면 같은 단추가 [파일 첨부](여러 파일), 옛 Mac 은 그림 한 장. 줄 배치(PH-004)는 그대로
  assert.match(composer, /<AiAttachButton disabled=\{disabled \|\| \(!!limits && sending\)\} \{\.\.\.\(limits \? \{ onFiles: attach\.add, limits, added: attach\.files, onRemove: attach\.remove, toast \} : \{ onFile: pick \}\)\} \/>\n\s*\{foot\}/, '작업 입력칸 줄(PH-004 배치)은 그대로');
  assert.match(parts, /accept="image\/\*"/);
});

// ---------- PH-027

test('PH-027 폰 알림: 방해 금지(바로 켜고 끄기) + 알림 받는 시간(Mac 과 같은 이름·항상·평일만·매일), 옛 서버는 예전 칸', () => {
  const me = read('../src/ui/Me.jsx');
  const page = me.slice(me.indexOf('export function PushPage('), me.indexOf('function DeviceText('));
  assert.match(page, /<Switch checked=\{!!prefs\.dnd\} disabled=\{!on\} onChange=\{\(v\) => save\(\{ dnd: v \}\)\} label=\{t\('settings\.notify\.dnd'\)\}/);
  assert.match(page, /<Section title=\{t\('settings\.notify\.hours'\)\} footer=\{dayLong \? t\('settings\.notify\.allDay'\) : null\}>/);
  assert.match(page, /save\(\{ hours: \{ \.\.\.prefs\.hours, mode \} \}\)/);
  assert.match(page, /prefs\.hours\.mode !== 'off' \? \(\n\s*<div className="time-row">/, '항상이면 시각 칸 없음(Mac 과 같음)');
  assert.match(page, /\{prefs\.hours \? \(/, '옛 서버(hours 없음)는 예전 방해 금지 시간 칸');
  assert.match(me, /const PUSH_HOURS_MODES = \[\['off', 'settings\.notify\.always'\], \['weekdays', 'settings\.notify\.weekdays'\], \['daily', 'settings\.notify\.daily'\]\];/);
  assert.equal(ko('settings.notify.hours'), '알림 받는 시간');
  assert.equal(ko('settings.notify.dnd'), '방해 금지');
  for (const d of [ko, en]) assert.notEqual(d('settings.notify.allDay'), 'settings.notify.allDay');
});

// ---------- PH-028

test('PH-028 기본 플랫폼은 설정 › 에이전트 맨 위 기본값(Mac 과 같은 자리·이름), 봇 화면에는 없음', async () => {
  const me = read('../src/ui/Me.jsx');
  const bot = me.slice(me.indexOf('export function BotPage('), me.indexOf('export function DefaultPlatformSection('));
  assert.doesNotMatch(bot, /settings\.bot\.cPlatform|platformOpen|\/api\/me\/bot', \{ platform/, '봇 화면에서 뺌');
  const routes = read('../src/ui/routes.jsx');
  assert.match(routes, /<AgentConnectionsPage room=\{c\.room\} user=\{c\.user\} shared=\{c\.shared\} toast=\{c\.toast\}/);
  await withVite(async (server) => {
    const { AgentConnectionsPage } = await server.ssrLoadModule('/src/ui/AgentConnections.jsx');
    const room = { remote: null, api: async () => ({ bot: { platform: 'claude' } }), on() {}, off() {} };
    const html = renderToStaticMarkup(React.createElement(AgentConnectionsPage, { room, user: { features: { botPlatform: true } }, shared: { bot: { platform: 'claude' } }, onBack() {} }));
    assert.match(html, /기본값[\s\S]*기본 플랫폼[\s\S]*Claude[\s\S]*보기 방식/, '기본값 묶음이 보기 방식보다 먼저(Mac 과 같은 차례)');
    const old = renderToStaticMarkup(React.createElement(AgentConnectionsPage, { room, user: { features: {} }, onBack() {} }));
    assert.doesNotMatch(old, /기본 플랫폼/, '옛 서버(botPlatform 없음)면 없음');
  });
  assert.equal(ko('settings.agents.platform'), ko('settings.bot.cPlatform'), '같은 이름');
});

// ---------- C-014

test('C-014 다른 앱으로 열기(아이폰·안드로이드 같은 길): 공유 플러그인이 있는 폰 앱에서 받은 내용이 있을 때만 단추', async () => {
  await withVite(async (server) => {
    const { shareFileOf, shareBytes } = await server.ssrLoadModule('/src/ui/shareOut.jsx');
    const { canShareFiles } = await server.ssrLoadModule('/src/bridge/shareFile.js');
    const file = { name: 'a.zip', mime: 'application/zip', bytes: new Uint8Array([1, 2, 3]) };
    assert.deepEqual(shareFileOf(file, true), { name: 'a.zip', file });
    assert.equal(shareFileOf(file, false), null, '웹 화면·플러그인이 없는 앱: 단추 없음');
    assert.equal(shareFileOf({ ...file, bytes: null }, true), null, '아직 받지 않음');
    assert.equal(shareFileOf({ ...file, loading: true }, true), null);
    assert.deepEqual([...await shareBytes({ blob: new Blob([new Uint8Array([4, 5])]) })], [4, 5], '사진처럼 blob 만 있어도 넘김');
    const env = (native, plugins) => ({ native, available: (n) => plugins.includes(n) });
    assert.equal(canShareFiles(env(true, ['Filesystem', 'Share'])), true, '아이폰·안드로이드 앱');
    assert.equal(canShareFiles(env(false, ['Filesystem', 'Share'])), false, '웹 화면');
    assert.equal(canShareFiles(env(true, ['Share'])), false, '플러그인이 아직 동기화되지 않은 앱');
  });
  const viewer = read('../src/ui/FileViewer.jsx');
  assert.match(viewer, /\{out \? <div className="empty-actions"><button type="button" className="btn primary" disabled=\{out\.busy\} onClick=\{out\.go\}><Icon\.Share size=\{16\} \/> \{t\('mobile\.viewer\.share'\)\}<\/button><\/div> : null\}/, '사람이 눌렀을 때만');
  assert.doesNotMatch(viewer, /navigator\.share/, '웹 공유 대신 공식 플러그인 한 길');
  assert.match(read('../src/ui/shareOut.jsx'), /return \(\) => \{ cleanup\.current\?\.\(\); cleanup\.current = null; \}; \}, \[what\]\);/, '닫을 때 임시 파일 지우기');
  assert.match(read('../src/bridge/platform.js'), /cleanShared\(\);\n\s+room\.on\('user', \(user\) => \{ if \(!user\) cleanShared\(\{ all: true \}\); \}\);/, '앱 시작·로그아웃 때도 정리(감사 P2-6)');
  assert.equal(ko('mobile.viewer.share'), '다른 앱으로 열기');
  for (const d of [ko, en]) for (const k of ['mobile.viewer.share', 'mobile.viewer.shareFailed', 'mobile.viewer.unsupported']) assert.notEqual(d(k), k);
  const pkg = JSON.parse(read('../package.json'));
  assert.equal(pkg.dependencies['@capacitor/share'], '8.0.3', 'Capacitor 8 에 맞는 공식 판');
  assert.equal(pkg.dependencies['@capacitor/filesystem'], '8.1.6');
  assert.match(read('../android/app/src/main/res/xml/file_paths.xml'), /<cache-path /, '안드로이드는 캐시 폴더 파일을 FileProvider 로 넘김');
  assert.match(read('../ios/App/App/PrivacyInfo.xcprivacy'), /NSPrivacyAccessedAPICategoryFileTimestamp<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>\s*<string>C617\.1/, '파일 시스템 플러그인의 개인정보 사유');
});

test('C-014 공유 시트: 임시 파일을 캐시에 써서 넘기고, 취소·실패면 바로, 넘긴 뒤에는 닫을 때 지움. 남은 것은 다음 공유·앱 시작 때 오래된 것만, 로그아웃 때 모두 지움', async () => {
  await withVite(async (server) => {
    const { shareFile, shareName, bytesToBase64, SHARE_DIR, SHARE_KEEP_MS, cleanShared, sweepShared } = await server.ssrLoadModule('/src/bridge/shareFile.js');
    const make = (shareImpl, left = []) => {
      const log = [];
      const fs = {
        readdir: async (o) => { log.push(['readdir', o.path, o.directory]); return { files: left }; },
        rmdir: async (o) => { log.push(['rmdir', o.path, o.directory, o.recursive]); },
        writeFile: async (o) => { log.push(['write', o.path, o.data, o.directory, o.recursive]); return { uri: `file:///cache/${o.path}` }; },
      };
      const share = { share: async (o) => { log.push(['share', o.files]); return shareImpl(); } };
      return { log, env: { fs, share } };
    };
    // 지난번에 남은 것 가운데 오래된(10분 넘은) 것만 먼저 지움: 다른 앱이 아직 읽고 있을 수 있는 최근 것은 남김(감사 P2-6)
    const left = [{ name: 'old1', type: 'directory', mtime: Date.now() - SHARE_KEEP_MS - 1000 }, { name: 'fresh1', type: 'directory', mtime: Date.now() - 1000 }];
    const ok = make(() => ({ activityType: 'x' }), left);
    const out = await shareFile({ name: '../a.zip', bytes: new Uint8Array([1, 2, 3]) }, ok.env);
    assert.equal(out.shared, true);
    assert.deepEqual(ok.log.slice(0, 2), [['readdir', SHARE_DIR, 'CACHE'], ['rmdir', `${SHARE_DIR}/old1`, 'CACHE', true]], '폴더째 지우지 않고 오래된 것만');
    assert.ok(!ok.log.some((l) => l[0] === 'rmdir' && (l[1] === SHARE_DIR || l[1].endsWith('fresh1'))));
    const dir = ok.log[2][1].split('/').slice(0, 2).join('/');
    assert.deepEqual(ok.log[2], ['write', `${dir}/_a.zip`, 'AQID', 'CACHE', true], '앱 캐시 폴더에 base64 로');
    assert.deepEqual(ok.log[3], ['share', [`file:///cache/${dir}/_a.zip`]]);
    assert.equal(ok.log.length, 4, '넘긴 뒤 바로 지우지 않음(받는 앱이 나중에 읽을 수 있음)');
    await out.cleanup();
    assert.deepEqual(ok.log[4], ['rmdir', dir, 'CACHE', true], '닫을 때 지움');
    // 앱 시작(오래된 것만)·로그아웃(모두). 웹 화면은 아무것도 하지 않음
    const start = make(() => ({}), left);
    await cleanShared({}, { ...start.env, native: true, available: () => true });
    assert.deepEqual(start.log.filter((l) => l[0] === 'rmdir').map((l) => l[1]), [`${SHARE_DIR}/old1`]);
    const out2 = make(() => ({}), left);
    await cleanShared({ all: true }, { ...out2.env, native: true, available: () => true });
    assert.deepEqual(out2.log, [['rmdir', SHARE_DIR, 'CACHE', true]]);
    const web = make(() => ({}), left);
    await cleanShared({ all: true }, { ...web.env, native: false, available: () => true });
    assert.deepEqual(web.log, []);
    const missing = make(() => ({}));
    missing.env.fs.readdir = async () => { throw new Error('Folder does not exist.'); };
    await sweepShared({}, missing.env);
    assert.deepEqual(missing.log, [], '폴더가 없으면 조용히');
    const cancel = make(() => { throw new Error('Share canceled'); });
    assert.deepEqual(await shareFile({ name: 'a', bytes: new Uint8Array([1]) }, cancel.env), { shared: false, cancelled: true });
    assert.equal(cancel.log.at(-1)[0], 'rmdir', '취소면 바로 지움');
    const fail = make(() => { throw new Error('boom'); });
    await assert.rejects(shareFile({ name: 'a', bytes: new Uint8Array([1]) }, fail.env), /boom/);
    assert.equal(fail.log.at(-1)[0], 'rmdir', '실패면 바로 지움');
    assert.equal(shareName(''), 'attachment');
    assert.equal(shareName('a/b:c'), 'a_b_c');
    assert.equal(bytesToBase64(new Uint8Array(70000).fill(255)).length, Math.ceil(70000 / 3) * 4, '큰 파일도 나눠 변환');
  });
});

// PH-018 후속: 새 작업의 여러 파일
test('PH-018 여러 파일(순수): 새 Mac 이 알려 준 한도로 첨부, 큰 파일·넘치는 개수는 빼고 까닭, 옛 Mac 은 한도 없음(그림 한 장)', async () => {
  await withVite(async (server) => {
    const { fileProblems } = await server.ssrLoadModule('/src/ui/aiState.js');
    const { attachLimits } = await server.ssrLoadModule('/src/ui/HomeAi.jsx');
    const limits = { size: 20 * 1024 * 1024, count: 3 };
    const f = (name, size) => ({ name, size });
    assert.deepEqual(fileProblems([f('a', 1), f('b', 2)], 0, limits), { add: [f('a', 1), f('b', 2)], problem: '' });
    const big = fileProblems([f('큰.mov', limits.size + 1), f('a', 1)], 0, limits);
    assert.deepEqual(big.add, [f('a', 1)]);
    assert.match(big.problem, /20MB/);
    assert.match(big.problem, /큰\.mov/);
    const many = fileProblems([f('a', 1), f('b', 1), f('c', 1)], 1, limits);
    assert.deepEqual(many.add.map((x) => x.name), ['a', 'b']);
    assert.match(many.problem, /3개/);
    assert.deepEqual(attachLimits({ attach: { size: 10, count: 2, part: 1 } }), { size: 10, count: 2 });
    assert.deepEqual(attachLimits({ attach: { size: 10, count: 2, part: 1, total: 30 } }), { size: 10, count: 2, total: 30 }, '받아 두는 전체 상한(감사 P2-5)');
    // 모두 합친 크기: 넘기는 파일은 빼고 Mac 과 같은 글(이미 첨부한 크기도 셈)
    const capped = fileProblems([f('a', 10), f('b', 15), f('c', 5)], 1, { size: 20, count: 5, total: 30 }, 10);
    assert.deepEqual(capped.add.map((x) => x.name), ['a', 'c']);
    assert.equal(capped.problem, ko('main.remoteAi.filesTotalTooBig', { mb: 0 }));
    assert.equal(attachLimits({}), null, '옛 Mac');
    assert.equal(attachLimits({ attach: { size: 'x', count: 2 } }), null);
  });
  const home = read('../src/ui/HomeAi.jsx');
  const box = home.slice(home.indexOf('function StartBox('), home.indexOf('/** 홈 대화 하나 */'));
  assert.match(box, /<AiAttachButton ask=\{picking\} disabled=\{busy\} \{\.\.\.\(fileLimits \? \{ onFiles:/, '새 Mac 은 여러 파일 고르개');
  assert.match(box, /<AiFileTiles files=\{attach\.files\} busy=\{busy\} filing=\{filing\} onRemove=\{attach\.remove\} \/>/, '진행은 타일의 고리로');
  assert.match(box, /\{busy && !attach\.files\.length \? <Spinner small \/> : <Icon\.Up/, '파일을 보낼 때는 단추가 돌지 않음(타일 고리 하나)');
  assert.doesNotMatch(box, /fileSending/);
  assert.match(box, /e\?\.file \? t\('mobile\.aiParts\.fileSendFailed', \{ name: e\.file, reason: errorText\(e\) \}\)/, '실패한 파일 이름');
  // 다시 시도(감사 P2-4): 그 작업에 Mac 이 받아 준 번호를 파일마다 기억해 다시 올리지 않고, 묶음 번호는 작업이 바뀌거나 시트를 새로 열면 새로
  assert.match(box, /if \(uploaded\.current\?\.key !== key\) uploaded\.current = \{ key, batch: newBatch\(\), ids: new Map\(\) \};/);
  assert.match(box, /\.\.\.\(memo\.ids\.has\(x\.key\) \? \{ id: memo\.ids\.get\(x\.key\) \} : \{\}\)/);
  assert.match(box, /if \(e\?\.code === 'bad_request' && !e\?\.file\) uploaded\.current = null;/, 'Mac 이 번호를 잊었으면 다음엔 다시 올림');
  assert.match(box, /beginTask\([^\n]*\n\s+uploaded\.current = null;/, '시트를 새로 열면 새 묶음(붙인 파일은 그대로 둠)');
  const parts = read('../src/ui/AiParts.jsx');
  assert.match(parts, /<PhotoSheet open=\{open\}[^\n]*onPhotos=\{onFiles\} onFiles=\{onFiles\}/, '사진 판의 사진도 파일도 여러 개');
  assert.match(read('../src/ui/PhotoSheet.jsx'), /<input ref=\{files\} type="file" multiple hidden/, '종류를 가리지 않고 여러 개');
  assert.match(parts, /<ul className="composer-files">/, '채널 입력칸과 같은 타일');
  for (const d of [ko, en]) for (const k of ['mobile.aiParts.attachFiles', 'mobile.aiParts.fileTooBig', 'mobile.aiParts.fileSendFailed', 'composer.consent.facts.title.files', 'composer.consent.scope.files']) assert.notEqual(d(k), k);
});
