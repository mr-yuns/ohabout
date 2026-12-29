// 폰 작업 공간 화면(docs/features.md "작업 공간"): 다리(remote.ws.info·open·ws 이벤트), 작업 공간이 없을 때 [작업 공간 열기]·[작업 공간 열기로 이어 가기],
// ⋯ 정보의 폴더·브랜치·크기와 숨김 안내, Mac 작업 공간 패널과 같은 문구·순서, 경로를 보이지 않음
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { e2ee, openSigned as openFromSelf, sealSigned as sealToSelf } from '@core/index.mjs';
import { WS_TEXT, openButtons } from '@core/workspaceText.mjs';
import { RemoteAi } from '../src/bridge/remote.js';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const pair = e2ee.generateKeyPair();
const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const MAC = '1'.repeat(24);

test('다리: ws.info·ws.open 요청 모양, ws 이벤트는 그 방에만, 해제하면 받지 않음', async () => {
  const sent = [];
  const remote = new RemoteAi({ authorizeAi: () => true, send: (m) => sent.push(m), me: () => ME, timeoutMs: 2000 });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online: true, lastSeen: '2026-12-01T00:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  const fromMac = (value) => { const s = sealToSelf(value, ME, { dir: 'm2p', from: 'mac-dev' }); remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC, body: s.body }); };
  const info = remote.ws.info(7);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(opened(sent.at(-1)), { op: 'ws.info', args: { roomId: 7 } });
  fromMac({ t: 'result', re: sent.at(-1).id, ok: true, value: { workspace: { has: false, carry: true, available: true, folderLabel: 'shop' } } });
  assert.deepEqual(await info, { has: false, carry: true, available: true, folderLabel: 'shop' });
  for (const [value, want] of [[{ workspace: { has: true }, stops: { jobs: 1, repeats: 0 } }, { jobs: 1, repeats: 0 }], [{ workspace: { has: true } }, null]]) { // 둘째: 셈을 모르는 옛 Mac
    const stops = remote.ws.stops(7);
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(opened(sent.at(-1)), { op: 'ws.info', args: { roomId: 7, stops: true } }, '나가기·삭제를 물을 때만 셈을 부탁함');
    fromMac({ t: 'result', re: sent.at(-1).id, ok: true, value });
    assert.deepEqual(await stops, want);
  }
  const open = remote.ws.open(7, { carry: true });
  fromMac({ t: 'result', re: sent.at(-1).id, ok: true, value: { provider: 'claude' } });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(opened(sent.at(-1)), { op: 'ws.open', args: { consentProvider: 'claude', roomId: 7, carry: true } });
  fromMac({ t: 'result', re: sent.at(-1).id, ok: true, value: { workspace: { has: true, mode: 'direct' } } });
  assert.equal((await open).mode, 'direct');
  const got = [];
  const off = remote.ws.on(7, (w) => got.push(w.state));
  fromMac({ t: 'event', ev: 'ws', scope: { kind: 'room', roomId: 8 }, workspace: { state: 'other' } });
  fromMac({ t: 'event', ev: 'ws', scope: { kind: 'room', roomId: 7 }, workspace: { state: 'working' } });
  off();
  fromMac({ t: 'event', ev: 'ws', scope: { kind: 'room', roomId: 7 }, workspace: { state: 'idle' } });
  assert.deepEqual(got, ['working']);
});

test('화면: 없으면 열기·이어 가기 단추, 있으면 ⋯ 정보에 폴더·브랜치·크기와 숨김 안내(경로 없음)', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { OpenBar, WorkspaceInfo } = await server.ssrLoadModule('/src/ui/WorkspaceScreen.jsx');
    const none = renderToStaticMarkup(React.createElement(OpenBar, { ws: { has: false, carry: false, folderLabel: 'shop' }, onOpen: () => {} }));
    assert.match(none, new RegExp(WS_TEXT.openButton));
    assert.ok(!none.includes(WS_TEXT.carryText), '빈 화면 제목과 같은 글을 되풀이하지 않음');
    const carry = renderToStaticMarkup(React.createElement(OpenBar, { ws: { has: false, carry: true, folderLabel: 'shop' }, onOpen: () => {} }));
    assert.ok(carry.includes(WS_TEXT.carryButton) && carry.includes(WS_TEXT.carryText));
    const noFolder = renderToStaticMarkup(React.createElement(OpenBar, { ws: { has: false, carry: false, folderLabel: '' }, onOpen: () => {} }));
    // 폴더가 없어도 같은 [작업 공간 열기]가 보이고, 누르면 폴더 고르기 시트를 먼저 띄워요(3b 검토 F9)
    assert.ok(noFolder.includes(WS_TEXT.openButton) && !noFolder.includes('선택'));
    const chips = renderToStaticMarkup(React.createElement(WorkspaceInfo, { ws: { has: true, mode: 'worktree', folderLabel: 'shop', branch: 'ohabout/r7-login-very-long-branch-name', platform: 'kiro', bytes: 2048, hidden: ['.kiro/steering/ohabout-work.md'] } }));
    const order = ['shop', 'ohabout/r7-login', '2KB'].map((t) => chips.indexOf(t));
    assert.ok(order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1])), `차례 ${order}`);
    assert.ok(chips.includes('원래 저장소에서'));
    assert.ok(!chips.replace(/<(img|link) [^>]*>/g, '').includes('/Users/'), '폴더 경로 없음(개발 서버의 플랫폼 아이콘 그림 주소·미리 읽기 줄은 빼고 봄)');
    assert.ok(!chips.includes('Kiro'), '플랫폼은 머리줄이 아니라 입력칸의 칩(Mac 과 같음)');
    const direct = renderToStaticMarkup(React.createElement(WorkspaceInfo, { ws: { has: true, mode: 'direct', folderLabel: 'notes', platform: 'claude', bytes: 0 } }));
    assert.ok(direct.includes('이 폴더에서 바로 일해요') && !direct.includes('브랜치'), '브랜치를 만들지 않았으면 빈 줄 대신 어디서 일하는지');
    assert.equal(renderToStaticMarkup(React.createElement(WorkspaceInfo, { ws: { has: false } })), '');
  } finally { await server.close(); }
});

// 화면에 보이는 글을 차례대로(말풍선 속 숨은 글·아이콘 빼고). 두 화면이 같은 상태에서 같은 글을 같은 차례로 그리는지 견줘요.
const visible = (html) => html.replace(/<span id="[^"]*" hidden="">[\s\S]*?<\/span>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<!-- -->/g, '')
  .split(/<[^>]+>/).map((t) => t.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').trim()).filter(Boolean);

test('Mac 과 같은 문구·차례(실제로 그려 견줌): 열기 줄의 안내·단추, 폴더·브랜치·크기와 안내가 같은 상태에서 같은 글, 폰은 닫기를 하지 않음', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const mac = await server.ssrLoadModule(`${here}../app/src/components/WorkspaceParts.jsx`);
    const phone = await server.ssrLoadModule('/src/ui/WorkspaceScreen.jsx');
    const draw = (C, props) => visible(renderToStaticMarkup(React.createElement(C, props)));
    const again = { has: false, available: true, carry: true, folderLabel: 'shop' };
    const m = draw(mac.WorkspaceOpenBar, { ws: again, roomId: 1, needFolder: false });
    assert.deepEqual(draw(phone.OpenBar, { ws: again, onOpen: () => {} }), m);
    assert.deepEqual(m, [WS_TEXT.carryText, WS_TEXT.carryButton, WS_TEXT.freshButton], '이어 가기(주) 다음 새 작업 공간(보조), 안내는 한 줄');
    for (const ws of [{ has: false, available: true, carry: false, folderLabel: 'shop' }, { has: false, available: true, carry: false, folderLabel: '' }]) {
      const labels = openButtons(ws).map((b) => b.label);
      assert.deepEqual(draw(phone.OpenBar, { ws, onOpen: () => {} }).slice(-1), labels, '단추는 공용 openButtons');
      assert.deepEqual(draw(mac.WorkspaceOpenBar, { ws, roomId: 1, needFolder: !ws.folderLabel }).slice(-1), labels);
    }
    for (const ws of [
      { has: true, mode: 'worktree', folder: '/u/shop', folderLabel: 'shop', branch: 'ohabout/r7-login', platform: 'kiro', bytes: 2048, hidden: ['.kiro/steering/ohabout-work.md'] },
      { has: true, mode: 'direct', folder: '/u/notes', folderLabel: 'notes', platform: 'antigravity', bytes: 0, missing: true },
      { has: true, mode: 'worktree', folder: '/u/shop', folderLabel: 'shop', branch: 'ohabout/r7-x', platform: 'kiro', bytes: 10, linkChanged: true, hidden: ['GEMINI.md'] },
    ]) {
      const p = draw(phone.WorkspaceInfo, { ws });
      for (const text of draw(mac.WorkspaceHead, { ws })) assert.ok(p.includes(text), `${text} · ${p}`);
    }
  } finally { await server.close(); }
  const phoneSrc = read('src/ui/WorkspaceScreen.jsx');
  assert.doesNotMatch(phoneSrc, /wsClose|ws\.close/);
  assert.match(read('src/ui/routes.jsx'), /<WorkspaceScreen /);
  assert.doesNotMatch(phoneSrc, /AI/);
});

// 묻고 시작: 작업 공간을 열어도 첫 요청은 나가지 않고, 열린 작업 공간이 기다리는 동안(offered) [채널 내용 먼저 살펴보기]. Mac 과 같은 글.
test('묻고 시작: offered 일 때만 [채널 내용 먼저 살펴보기](Mac 과 같은 글), 누르면 작업 공간 동의를 거친 ws.continueChannelWork', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const mac = await server.ssrLoadModule(`${here}../app/src/components/WorkspaceParts.jsx`);
    const phone = await server.ssrLoadModule('/src/ui/WorkspaceScreen.jsx');
    const { t } = await server.ssrLoadModule('@core/i18n/index.mjs');
    const draw = (C, props) => visible(renderToStaticMarkup(React.createElement(C, props)));
    const offered = { has: true, available: true, folderLabel: 'shop', collaborationStart: 'offered' };
    const m = draw(mac.WorkspaceLookBar, { ws: offered, roomId: 7 });
    assert.deepEqual(m, [t('workspace.collaboration.lookHint'), t('workspace.collaboration.look')]);
    assert.deepEqual(draw(phone.LookFirst, { remote: {}, roomId: 7, ws: offered }), [t('workspace.collaboration.look'), t('mobile.wsScreen.askNow')], '할 일 하나와 입력칸으로 가는 글자 단추');
    for (const collaborationStart of [undefined, 'running', 'done', 'failed']) {
      const ws = { ...offered, collaborationStart };
      assert.equal(renderToStaticMarkup(React.createElement(mac.WorkspaceLookBar, { ws, roomId: 7 })), '', String(collaborationStart));
      assert.equal(renderToStaticMarkup(React.createElement(phone.LookFirst, { remote: {}, roomId: 7, ws })), '', String(collaborationStart));
    }
    assert.match(renderToStaticMarkup(React.createElement(mac.WorkspaceLookBar, { ws: offered, roomId: 7, blocked: 'busy' })), /disabled/);
  } finally { await server.close(); }
  const sent = [];
  const remote = new RemoteAi({ authorizeAi: () => true, send: (m) => sent.push(m), me: () => ME, timeoutMs: 2000 });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online: true, lastSeen: '2026-12-01T00:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  const fromMac = (value) => { const s = sealToSelf(value, ME, { dir: 'm2p', from: 'mac-dev' }); remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC, body: s.body }); };
  const look = remote.ws.continueChannelWork(7);
  fromMac({ t: 'result', re: sent.at(-1).id, ok: true, value: { provider: 'claude' } });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(opened(sent.at(-1)), { op: 'ws.continueChannelWork', args: { consentProvider: 'claude', roomId: 7 } });
  fromMac({ t: 'result', re: sent.at(-1).id, ok: true, value: { workspace: { has: true, collaborationStart: 'running' } } });
  assert.equal((await look).collaborationStart, 'running');
  // 폰도 열기(ws.open)는 그대로이고, 기록이 비었으면 빈 화면 가운데, 기록이 있으면 머리 아래 한 줄에서
  assert.match(read('src/ui/WorkspaceScreen.jsx'), /offered \? <LookFirst remote=\{remote\} roomId=\{roomId\} ws=\{ws\}/);
  assert.match(read('src/ui/WorkspaceScreen.jsx'), /hasLog && offered \? <NoticeLine text=\{t\('mobile\.wsScreen\.lookLine'\)\}/);
});

// 4단계: 작업 공간 플랫폼 고르기(docs/ACP.md "작업 공간 플랫폼 전환"). 실제 바꾸기는 Mac 이 해요(ws.platform).
test('플랫폼 고르기: 다리 ws.platform 요청 모양, 입력칸의 칩 하나에서 시트로 고르기, 옛 Mac(목록 없음)·원격이 없으면 누를 수 없는 칩', async () => {
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, timeoutMs: 2000 });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online: true, lastSeen: '2026-12-01T00:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  const fromMac = (value) => { const s = sealToSelf(value, ME, { dir: 'm2p' }); remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC, body: s.body }); };
  const ask = remote.ws.platform(7, 'claude');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(opened(sent.at(-1)), { op: 'ws.platform', args: { roomId: 7, platform: 'claude', stops: true } });
  fromMac({ t: 'result', re: sent.at(-1).id, ok: true, value: { changed: true, count: 3, workspace: { has: true, platform: 'claude' } } });
  assert.deepEqual(await ask, { changed: true, count: 3, workspace: { has: true, platform: 'claude' } });

  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const phone = await server.ssrLoadModule('/src/ui/WorkspaceScreen.jsx');
    const platforms = [{ id: 'kiro', name: 'Kiro', ok: true, connected: true, available: true, login: '' }, { id: 'claude', name: 'Claude Code', ok: true, connected: true, available: true, login: '' }];
    const ws = { has: true, mode: 'worktree', folder: '/u/shop', folderLabel: 'shop', branch: 'ohabout/r7-login', platform: 'kiro', bytes: 2048, platforms, switchBusy: '' };
    const chip = (props) => renderToStaticMarkup(React.createElement(phone.WorkspacePlatformChip, props));
    const html = chip({ ws, remote, roomId: 7 });
    assert.match(html, /<button[^>]*class="ai-chip"[^>]*>[\s\S]*<b class="ai-chip-name">Kiro<\/b>/, '입력칸의 칩 하나: 플랫폼 아이콘·굵은 이름(Mac 입력칸 칩과 같은 모양)');
    assert.doesNotMatch(html, /disabled/, '목록과 원격이 있으면 누를 수 있음');
    const plain = { ...ws };
    delete plain.platforms;
    assert.match(chip({ ws: plain, remote, roomId: 7 }), /<button[^>]*disabled/, '옛 Mac(목록 없음): 칩만');
    assert.match(chip({ ws }), /<button[^>]*disabled/, '원격이 없으면 칩만');
    assert.equal(chip({ ws: { has: false } }), '', '작업 공간이 없으면 칩 없음');
    const { AiChip } = await server.ssrLoadModule('/src/ui/AiChip.jsx');
    const named = renderToStaticMarkup(React.createElement(AiChip, { icon: 'claude', name: 'Claude', model: 'Opus 5.6', effort: '높음', onOpen() {} }));
    assert.match(named, /aria-label="Claude · Opus 5\.6 · 높음"/, '화면 읽기에는 플랫폼 이름까지');
    assert.ok(!named.includes('ai-chip-name') && named.includes('<b class="ai-chip-model main">Opus 5.6</b>') && named.includes('· 높음'), '보이는 글은 모델과 강도만');
    // 작업 공간 모델·추론 강도(2026-12-16 소유자): 다리 ws.options 요청 모양, 시트는 채널 봇·에이전트 작업과 같은 공용 칸(PickRow 플랫폼 줄 + ModelPane)
    const getOpts = remote.wsOptions(7, 'kiro');
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(opened(sent.at(-1)), { op: 'ws.options', args: { roomId: 7, ai: 'kiro' } });
    fromMac({ t: 'result', re: sent.at(-1).id, ok: true, value: { model: 'm1', effort: 'high' } });
    assert.deepEqual(await getOpts, { model: 'm1', effort: 'high' });
    void remote.wsOptions(7, 'kiro', { model: 'm2' }).catch(() => {});
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(opened(sent.at(-1)), { op: 'ws.options', args: { roomId: 7, ai: 'kiro', options: { model: 'm2' } } });
  } finally { await server.close(); }
  const src = read('src/ui/WorkspaceScreen.jsx');
  assert.match(src, /\{opts\?\.old \? null : opts\?\.error \?/, '모델 요청을 모르는 옛 Mac 이면 모델 칸을 그리지 않음');
  assert.match(src, /<PickRow key=\{p\.id\} role="radio"/, '플랫폼 줄은 채널 봇 시트와 같은 PickRow');
  assert.match(src, /<ModelPane remote=\{remote\} ai=\{ai\} ais=\{ais\} opts=\{opts\} save=\{wsOpts\.save\} name="ws-model" \/>/, '모델·추론 강도는 공용 ModelPane');
  assert.match(src, /const parts = opts && !opts\.error \? modelParts\(ais, ai, opts\) : \{\};[\s\S]*<AiChip icon=\{ai\} name=\{name\} model=\{show\.model \? parts\.model : ''\} effort=\{show\.effort \? parts\.effort : ''\}/, '칩에 모델 · 추론 강도(플랫폼 이름은 아이콘이 말해요)');
  assert.match(src, /composerChip=\{ws\?\.has \? <WorkspacePlatformChip /, '칩은 입력칸 오른쪽(보내기 앞) 자리');
  assert.match(src, /aiPickLabel\(p, label\)/, 'Mac 봇 플랫폼 고르기와 같은 상태 글');
  assert.match(src, /p\.ok \? aiPickNote\(s\) : /, '쓸 수 있는 줄에는 글을 두지 않음');
  assert.match(src, /const label = aiLabelOf\(p\.id\) \|\| p\.name;/, 'Mac 고르기 줄과 같은 이름');
});

// 5단계 옛 앱 조합 확인에서 찾음: 새 폰이 작업 공간을 모르는 옛 Mac 에 붙으면(ws.info 가 bad_op) 날 오류 글 대신 업데이트 안내, 새 칩·고르기·열기 줄은 없음
test('옛 Mac 에 붙은 새 폰: ws.info 가 bad_op 이면 업데이트 안내만 보이고 작업 공간 칩·열기 줄은 그리지 않음', async () => {
  const src = read('src/ui/WorkspaceScreen.jsx');
  assert.match(src, /e\?\.code === 'bad_op' \? \{ text: errorText\(e\), retry: false \}/);
  // 다시 물을 수 있는 실패(Mac 켜짐)는 대화 자리에서 알리고 누르면 다시, 다시 할 수 없는 까닭(옛 Mac 등)만 화면에 글로(2026-12-15)
  assert.match(src, /const retryable = !!\(failed\?\.text && !ws && failed\.retry && remote\.mac\);/);
  assert.match(src, /problem=\{retryable \? failed\.text : ''\} onReload=\{\(\) => read\(\)\}/);
  assert.match(src, /<div className="ws-line"><ErrorLine text=\{failed\.text\} \/><\/div>/);
  assert.doesNotMatch(src, /\{failed \? ` \(\$\{failed\}\)` : ''\}/);
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { WorkspaceInfo } = await server.ssrLoadModule('/src/ui/WorkspaceScreen.jsx');
    assert.equal(renderToStaticMarkup(React.createElement(WorkspaceInfo, { ws: null })), '', '정보를 못 받으면 보일 것 없음');
  } finally { await server.close(); }
});

test('작업 공간 대화의 답 얼굴은 작업 공간 플랫폼의 에이전트 아이콘("작" 글자 하나가 아님, 최종 검토 S18)', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/ui/WorkspaceScreen.jsx', import.meta.url)), 'utf8');
  assert.match(src, /<AiChat[\s\S]*?scope=\{roomScope\(roomId\)\} ai=\{ws\?\.platform \|\| ''\}/);
});

test('the channel work area receives the decision capability of the signed-in account', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { ROUTES } = await server.ssrLoadModule('/src/ui/routes.jsx');
    for (const available of [true, false]) {
      const user = { id: 5, name: 'Reviewer', features: available ? { decisionReplyOutcome: true } : {} };
      const ctx = { room: {}, user, me: { id: user.id, name: user.name }, rooms: [{ id: 1, title: 'Policy' }] };
      const view = ROUTES['channelAi.room']({ roomId: 1, active: true }, ctx);
      assert.equal(view.props.me.features?.decisionReplyOutcome === true, available);
    }
  } finally { await server.close(); }
});
