// 폰 작업 공간 화면(docs/features.md "작업 공간"): 다리(remote.ws.info·open·ws 이벤트), 작업 공간이 없을 때 [작업 공간 열기]·[작업 공간 열기로 이어 가기],
// 머리줄 칩(폴더·브랜치·플랫폼·크기)과 숨김 안내, Mac 작업 공간 패널과 같은 문구·순서, 경로를 보이지 않음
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

test('화면: 없으면 열기·이어 가기 단추, 있으면 폴더·브랜치·크기 칩과 숨김 안내(경로 없음)', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { OpenBar, WorkspaceChips } = await server.ssrLoadModule('/src/ui/WorkspaceScreen.jsx');
    const none = renderToStaticMarkup(React.createElement(OpenBar, { ws: { has: false, carry: false, folderLabel: 'shop' }, onOpen: () => {} }));
    assert.match(none, new RegExp(WS_TEXT.openButton));
    assert.ok(!none.includes(WS_TEXT.carryText), '빈 화면 제목과 같은 글을 되풀이하지 않음');
    const carry = renderToStaticMarkup(React.createElement(OpenBar, { ws: { has: false, carry: true, folderLabel: 'shop' }, onOpen: () => {} }));
    assert.ok(carry.includes(WS_TEXT.carryButton) && carry.includes(WS_TEXT.carryText));
    const noFolder = renderToStaticMarkup(React.createElement(OpenBar, { ws: { has: false, carry: false, folderLabel: '' }, onOpen: () => {} }));
    // 폴더가 없어도 같은 [작업 공간 열기]가 보이고, 누르면 폴더 고르기 시트를 먼저 띄워요(3b 검토 F9). 안내는 "먼저 폴더를 선택해요"
    assert.ok(noFolder.includes(WS_TEXT.pickFirst) && noFolder.includes(WS_TEXT.openButton) && !noFolder.includes(WS_TEXT.pickOnMac));
    const chips = renderToStaticMarkup(React.createElement(WorkspaceChips, { ws: { has: true, mode: 'worktree', folderLabel: 'shop', branch: 'ohabout/r7-login-very-long-branch-name', platform: 'kiro', bytes: 2048, hidden: ['.kiro/steering/ohabout-work.md'] } }));
    const order = ['shop', 'ohabout/r7-login', '2KB'].map((t) => chips.indexOf(t));
    assert.ok(order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1])), `차례 ${order}`);
    assert.ok(chips.includes('원래 저장소에서'));
    assert.ok(!chips.replace(/<(img|link) [^>]*>/g, '').includes('/Users/'), '폴더 경로 없음(개발 서버의 플랫폼 아이콘 그림 주소·미리 읽기 줄은 빼고 봄)');
    assert.ok(!chips.includes('Kiro') && !chips.includes('ws-chip-platform'), '플랫폼은 머리줄이 아니라 입력칸의 칩(Mac 과 같음)');
    const direct = renderToStaticMarkup(React.createElement(WorkspaceChips, { ws: { has: true, mode: 'direct', folderLabel: 'notes', platform: 'claude', bytes: 0 } }));
    assert.ok(direct.includes(WS_TEXT.directChip));
    assert.equal(renderToStaticMarkup(React.createElement(WorkspaceChips, { ws: { has: false } })), '');
  } finally { await server.close(); }
});

// 화면에 보이는 글을 차례대로(말풍선 속 숨은 글·아이콘 빼고). 두 화면이 같은 상태에서 같은 글을 같은 차례로 그리는지 견줘요.
const visible = (html) => html.replace(/<span id="[^"]*" hidden="">[\s\S]*?<\/span>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<!-- -->/g, '')
  .split(/<[^>]+>/).map((t) => t.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').trim()).filter(Boolean);

test('Mac 과 같은 문구·차례(실제로 그려 견줌): 열기 줄의 안내·단추, 머리줄 칩·안내가 같은 상태에서 같은 글·차례, 폰은 닫기를 하지 않음', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const mac = await server.ssrLoadModule(`${here}../app/src/components/WorkspaceParts.jsx`);
    const phone = await server.ssrLoadModule('/src/ui/WorkspaceScreen.jsx');
    const draw = (C, props) => visible(renderToStaticMarkup(React.createElement(C, props)));
    for (const ws of [{ has: false, available: true, carry: true, folderLabel: 'shop' }, { has: false, available: true, carry: false, folderLabel: 'shop' }]) {
      const m = draw(mac.WorkspaceOpenBar, { ws, roomId: 1, needFolder: false });
      const p = draw(phone.OpenBar, { ws, onOpen: () => {} });
      assert.deepEqual(p, m, JSON.stringify(ws));
      assert.deepEqual(m.slice(-openButtons(ws).length), openButtons(ws).map((b) => b.label), '단추 차례는 공용 openButtons');
    }
    assert.deepEqual(draw(mac.WorkspaceOpenBar, { ws: { has: false, available: true, carry: true }, roomId: 1 }).slice(-2), [WS_TEXT.carryButton, WS_TEXT.freshButton], '이어 가기(주) 다음 새 작업 공간(보조)');
    // 폴더가 없으면 두 화면 모두 같은 안내 먼저(폰은 폴더를 Mac 에서 고르라고 덧붙임)
    assert.equal(draw(phone.OpenBar, { ws: { has: false, carry: false, folderLabel: '' }, onOpen: () => {} })[0], draw(mac.WorkspaceOpenBar, { ws: { has: false, available: true, carry: false }, roomId: 1, needFolder: true })[0]);
    for (const ws of [
      { has: true, mode: 'worktree', folder: '/u/shop', folderLabel: 'shop', branch: 'ohabout/r7-login', platform: 'kiro', bytes: 2048, hidden: ['.kiro/steering/ohabout-work.md'] },
      { has: true, mode: 'direct', folder: '/u/notes', folderLabel: 'notes', platform: 'antigravity', bytes: 0, missing: true },
      { has: true, mode: 'worktree', folder: '/u/shop', folderLabel: 'shop', branch: 'ohabout/r7-x', platform: 'kiro', bytes: 10, linkChanged: true, hidden: ['GEMINI.md'] },
    ]) assert.deepEqual(draw(phone.WorkspaceChips, { ws }), draw(mac.WorkspaceHead, { ws }), JSON.stringify(ws));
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
    assert.deepEqual(draw(phone.LookBar, { remote: {}, roomId: 7, ws: offered }), m);
    assert.deepEqual(m, [t('workspace.collaboration.lookHint'), t('workspace.collaboration.look')]);
    for (const collaborationStart of [undefined, 'running', 'done', 'failed']) {
      const ws = { ...offered, collaborationStart };
      assert.equal(renderToStaticMarkup(React.createElement(mac.WorkspaceLookBar, { ws, roomId: 7 })), '', String(collaborationStart));
      assert.equal(renderToStaticMarkup(React.createElement(phone.LookBar, { remote: {}, roomId: 7, ws })), '', String(collaborationStart));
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
  // 폰도 열기(ws.open)는 그대로이고, 단추는 열린 뒤 머리줄에서만
  assert.match(read('src/ui/WorkspaceScreen.jsx'), /<LookBar remote=\{remote\} roomId=\{roomId\} ws=\{ws\}/);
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
  assert.deepEqual(opened(sent.at(-1)), { op: 'ws.platform', args: { roomId: 7, platform: 'claude' } });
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
  assert.match(src, /SW\.oldMac/, '옛 Mac 이 요청을 모르면(bad_op) 업데이트 안내');
  assert.match(src, /<PickRow key=\{p\.id\} role="radio"/, '플랫폼 줄은 채널 봇 시트와 같은 PickRow');
  assert.match(src, /<ModelPane ai=\{ai\} ais=\{ais\} opts=\{opts\} save=\{wsOpts\.save\} name="ws-model" \/>/, '모델·추론 강도는 공용 ModelPane');
  assert.match(src, /detail=\{opts && !opts\.error \? modelText\(ais, ai, opts\) : ''\}/, '칩에 모델 · 추론 강도');
  assert.match(src, /composerChip=\{ws\?\.has \? <WorkspacePlatformChip /, '칩은 입력칸 오른쪽(보내기 앞) 자리');
  assert.match(src, /aiCheckLabel\(p, label\)/, 'Mac 봇 플랫폼 고르기와 같은 상태 글');
  assert.match(src, /const label = aiLabelOf\(p\.id\) \|\| p\.name;/, 'Mac 고르기 줄과 같은 이름');
});

// 5단계 옛 앱 조합 확인에서 찾음: 새 폰이 작업 공간을 모르는 옛 Mac 에 붙으면(ws.info 가 bad_op) 날 오류 글 대신 업데이트 안내, 새 칩·고르기·열기 줄은 없음
test('옛 Mac 에 붙은 새 폰: ws.info 가 bad_op 이면 업데이트 안내만 보이고 작업 공간 칩·열기 줄은 그리지 않음', async () => {
  const src = read('src/ui/WorkspaceScreen.jsx');
  assert.match(src, /e\?\.code === 'bad_op' \? \{ text: wsText\(t\)\.oldMac, retry: false \}/);
  // 다시 물을 수 있는 실패(Mac 켜짐)는 앱 맨 위 안내 띠(↻), 다시 할 수 없는 까닭(옛 Mac 등)만 화면에 글로(2026-12-15)
  assert.match(src, /const retryable = !!\(failed\?\.text && !ws && failed\.retry && remote\.mac\);\n\s*useScreenFail\(active && retryable \? failed\.text : '', \(\) => read\(\)\);/);
  assert.match(src, /<ErrorLine className="ws-note" text=\{failed\.text\} \/>/);
  assert.doesNotMatch(src, /\{failed \? ` \(\$\{failed\}\)` : ''\}/);
  assert.equal(WS_TEXT.oldMac, 'Mac을 최신 버전으로 업데이트하면 폰에서도 작업 공간 정보를 볼 수 있어요.');
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { WorkspaceChips } = await server.ssrLoadModule('/src/ui/WorkspaceScreen.jsx');
    assert.equal(renderToStaticMarkup(React.createElement(WorkspaceChips, { ws: null })), '', '정보를 못 받으면 칩 없음');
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
      const user = { id: 5, name: 'Reviewer', features: available ? { decisionReply: true } : {} };
      const ctx = { room: {}, user, me: { id: user.id, name: user.name }, rooms: [{ id: 1, title: 'Policy' }] };
      const view = ROUTES['channelAi.room']({ roomId: 1, active: true }, ctx);
      assert.equal(view.props.me.features?.decisionReply === true, available);
    }
  } finally { await server.close(); }
});
