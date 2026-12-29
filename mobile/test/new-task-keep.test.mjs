// 폰 새 작업 시트에서 쓰던 것(글·파일·고른 에이전트·폴더·모델·승인 방식)이 닫았다 열어도, 앱을 껐다 켜도 함께 남는지(전체 QA PA5-02).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { aiDraft } from '../src/ui/aiDraft.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let vite;
let openStart; let startOn; let startFolder; let beginTask; let own;
test.before(async () => {
  vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  ({ openStart, startOn, startFolder, beginTask } = await vite.ssrLoadModule('/src/ui/HomeAi.jsx'));
  own = await vite.ssrLoadModule('/src/ui/aiDraft.js'); // 화면이 쓰는 보관
});
test.after(() => vite?.close());

const at = { sid: 'mac1', agents: ['claude', 'codex', 'grok'], platform: 'claude', writing: false };
const kept = { sid: 'mac1', ai: 'grok', from: 'claude', folder: '/w/b', picks: { grok: { model: 'm', effort: '' } }, modes: { grok: 'acceptEdits' }, changed: true };

test('쓰던 글이나 파일이 있으면 고른 에이전트·폴더·모델·승인 방식 그대로 열어요', () => {
  assert.equal(openStart(kept, { ...at, writing: true }), kept);
  assert.equal(openStart(kept, { ...at, writing: true, platform: 'codex' }), kept, '목록에서 보던 에이전트를 바꿨어도 쓰던 것이 먼저');
});

test('글이 없어도 바꿔 둔 것은 승인 방식만 빼고 남고, 보던 에이전트를 바꿨으면 그 에이전트로 새로 열어요', () => {
  const { modes: _m, ...rest } = kept;
  assert.deepEqual(openStart(kept, at), rest, '덜 묻는 승인 방식이 다음 새 작업에 말없이 남지 않음');
  assert.deepEqual(openStart(kept, { ...at, platform: 'codex' }), { sid: 'mac1', ai: 'codex', from: 'codex' });
  assert.deepEqual(openStart({ sid: 'mac1', ai: 'claude', from: 'claude' }, { ...at, platform: 'all' }), { sid: 'mac1', ai: 'claude', from: 'all' });
});

// "묻지 않기"를 물어 [바꾸기]까지 받아 둔 것(sure)
const wide = { sid: 'mac1', ai: 'claude', from: 'claude', folder: '/w/b', modes: { claude: 'bypassPermissions' }, sure: { claude: 'bypassPermissions' }, changed: true };
const room = () => ({ epoch: 1, user: { id: 7 }, drafts: undefined });
const picked = (draft) => { const { modes, sure, others } = draft.snapshot().start; return [modes, sure, others]; };

test('글이 없으면 어느 길로 열어도 승인 방식과 그 확인이 함께 없어져요(에이전트가 아직 연결되지 않은 때, 다른 Mac 에서 고른 것)', () => {
  for (const agents of [at.agents, []]) {
    const { modes, sure, ...rest } = openStart(wide, { ...at, agents });
    assert.deepEqual([modes, sure, rest], [undefined, undefined, { sid: 'mac1', ai: 'claude', from: 'claude', folder: '/w/b', changed: true }], `연결된 에이전트 ${agents.length}`);
  }
  // 쓰던 글이 있을 때 다른 Mac 으로 옮겨 남겨 둔 것(others)도 글을 지운 뒤에는 이어 쓰지 않아요
  const moved = { ...startOn(wide, 'mac2'), ai: 'claude', from: 'claude', changed: true };
  for (const agents of [at.agents, []]) assert.equal(JSON.stringify(openStart(moved, { ...at, sid: 'mac2', agents })).includes('bypass'), false);
  assert.equal(openStart(wide, { ...at, writing: true }), wide, '쓰던 글이 있으면 그대로');
});

test('넘어온 맡기기 글에는 버려 둔 승인 방식이 붙지 않아요(시트를 열 때 넘어와도, 열기 전에 넘어와 있어도)', () => {
  const { aiDraft, takeHandoff } = own;
  for (const early of [false, true]) {
    const r = room(); const draft = aiDraft(r, 7, 'new'); draft.set('start', wide);
    aiDraft(r, 7, 'handoff').set('text', '질문에서 온 글');
    if (early) takeHandoff(r, 7);
    beginTask(r, draft, { sid: 'mac1', agents: ['claude'], platform: 'claude' });
    assert.equal(draft.snapshot().text, '질문에서 온 글');
    assert.deepEqual(picked(draft), [undefined, undefined, undefined], `먼저 넘어옴 ${early}`);
    assert.equal(draft.snapshot().start.folder, '/w/b', '고른 폴더는 그대로');
  }
  // 쓰던 글이 있던 시트면 그 글에 고른 방식이라 그대로예요
  const r = room(); const draft = aiDraft(r, 7, 'new'); draft.set('text', '쓰던 글'); draft.set('start', wide);
  aiDraft(r, 7, 'handoff').set('text', '질문에서 온 글');
  beginTask(r, draft, { sid: 'mac1', agents: ['claude'], platform: 'claude' });
  assert.deepEqual([draft.snapshot().text, draft.snapshot().start], ['쓰던 글\n\n질문에서 온 글', wide]);
});

test('다른 Mac 에서 고른 것은 쓰지 않고, 쓸 수 없게 된 에이전트는 바꾸되 폴더는 지켜요', () => {
  const { others, ...second } = openStart(kept, { ...at, sid: 'mac2', writing: true });
  assert.deepEqual(second, { sid: 'mac2', ai: 'claude', from: 'claude' });
  assert.deepEqual(others, { mac1: kept });
  assert.deepEqual(openStart(kept, { ...at, sid: 'mac2' }), { sid: 'mac2', ai: 'claude', from: 'claude' }, '쓰던 것이 없으면 남기지 않아요');
  const next = openStart(kept, { ...at, agents: ['claude'], writing: true });
  assert.equal(next.ai, 'claude'); assert.equal(next.folder, '/w/b'); assert.equal(next.modes, undefined);
  assert.equal(openStart(kept, { ...at, agents: [], writing: true }), kept, 'Mac 정보를 받기 전에는 버리지 않아요');
});

test('다른 Mac 의 새 작업을 열었다 돌아와도 처음 고른 폴더 그대로(검토 F2)', () => {
  const b = openStart(kept, { ...at, sid: 'mac2', writing: true });
  const picked = { ...startOn(b, 'mac2'), folder: '/w/z', changed: true };
  const back = openStart(picked, { ...at, writing: true });
  assert.deepEqual([back.sid, back.ai, back.folder, back.picks, back.modes], ['mac1', 'grok', '/w/b', kept.picks, kept.modes]);
  assert.equal(openStart(back, { ...at, sid: 'mac2', writing: true }).folder, '/w/z');
  // 시트를 연 채 Mac 이 바뀌어도(choose 가 쓰는 길) 앞 Mac 에서 고른 것을 남겨요
  assert.equal(startOn(startOn(kept, 'mac2'), 'mac1').folder, '/w/b');
  assert.equal(startOn(null, 'mac1'), null);
});

test('고른 폴더가 Mac 의 목록에서 빠졌으면 다른 폴더로 바꾸지 않고 다시 고르게 해요', () => {
  const opts = [{ value: '' }, { value: '/w/c' }];
  assert.deepEqual([startFolder(undefined, opts), startFolder('', opts), startFolder('/w/c', opts), startFolder('/w/b', opts), startFolder(undefined, [])], ['', '', '/w/c', undefined, undefined]);
  const src = readFileSync(new URL('../src/ui/HomeAi.jsx', import.meta.url), 'utf8');
  assert.match(src, /const canStart = [^\n]*value !== undefined/);
  assert.match(src, /value=\{value \?\? '-'\}[^\n]*value === undefined \? <option value="-" disabled>/);
});

test('앱을 껐다 켜도 글과 함께 고른 것이 돌아오고, 글이 없으면 기기에 남기지 않아요', () => {
  let live; const rows = new Map();
  const store = { attach: (scope, l) => { live = l; return rows.get(scope) ?? null; }, touch: (scope, none) => { if (none) rows.delete(scope); else rows.set(scope, live.read()); } };
  const first = aiDraft({ epoch: 1, drafts: store }, 7, 'new');
  first.set('start', kept);
  assert.equal(rows.size, 0);
  first.set('text', '고쳐 줘');
  const again = aiDraft({ epoch: 1, drafts: store }, 7, 'new').snapshot();
  assert.equal(again.text, '고쳐 줘'); assert.deepEqual(again.start, kept);
  first.set('text', ''); first.set('start', null);
  assert.equal(rows.size, 0);
});

test('글 없이 파일만 붙여 두었어도 앱을 껐다 켜면 파일과 고른 폴더가 함께 돌아와요', () => {
  let live; const rows = new Map();
  const store = { files: { has: () => true, drop() {} }, attach: (scope, l) => { live = l; return rows.get(scope) ?? null; }, touch: (scope, none) => { if (none) rows.delete(scope); else rows.set(scope, live.read()); } };
  const first = aiDraft({ epoch: 1, drafts: store }, 7, 'new');
  first.set('start', kept);
  first.set('files', [{ key: 'f1', name: 'a.pdf', mime: 'application/pdf', size: 3, image: false, kept: true, url: '' }]);
  const again = aiDraft({ epoch: 1, drafts: store }, 7, 'new').snapshot();
  assert.deepEqual([again.text, again.files.map((f) => f.name), again.start], ['', ['a.pdf'], kept]);
});

/** 진짜 보관(DraftStore)처럼 기다렸다 쓰는 저장: now 가 아니면 later() 를 불러야 적혀요. files: 읽을 수 있는 파일 번호들 */
const slowStore = (files = new Set()) => {
  const rows = new Map(); const live = new Map(); const dirty = new Set();
  const save = (scope) => rows.set(scope, structuredClone(live.get(scope).read()));
  return {
    rows, later: () => { for (const s of dirty) save(s); dirty.clear(); },
    files: { has: (k) => files.has(k), read: async () => null, drop() {} },
    attach: (scope, l) => { live.set(scope, l); return structuredClone(rows.get(scope) ?? null); },
    touch: (scope, none, now) => { if (none || now) dirty.delete(scope); if (none) rows.delete(scope); else if (now) save(scope); else dirty.add(scope); },
  };
};

test('승인 방식을 바꾼 것은 기다리지 않고 바로 남아, 바로 앱이 꺼져도 되돌린 "묻지 않기"가 돌아오지 않아요', () => {
  const store = slowStore(); const draft = aiDraft({ epoch: 1, drafts: store }, 7, 'new');
  draft.set('start', wide); draft.set('text', '고쳐 줘'); store.later();
  draft.set('start', (cur) => ({ ...cur, modes: { claude: 'default' }, sure: { claude: undefined } }));
  const again = aiDraft({ epoch: 1, drafts: store }, 7, 'new').snapshot();
  assert.deepEqual([again.text, again.start.modes, again.start.sure?.claude], ['고쳐 줘', { claude: 'default' }, undefined]);
});

test('붙인 파일을 읽지 못해 빠지고 시트가 비면 고른 승인 방식도 함께 없어지고, 글이나 다른 파일이 남으면 그대로', async () => {
  const file = (key, more = {}) => ({ key, name: `${key}.pdf`, mime: 'application/pdf', size: 3, image: false, kept: true, url: '', ...more });
  for (const [text, more, left] of [['', [], false], ['고쳐 줘', [], true], ['', [file('mac-1', { onMac: 'x'.repeat(22) })], true]]) {
    const files = new Set(['f1', 'f2']); const store = slowStore(files);
    const first = aiDraft({ epoch: 1, drafts: store }, 7, 'new');
    first.set('start', wide); if (text) first.set('text', text); first.set('files', [file('f1'), file('f2'), ...more]);
    const again = aiDraft({ epoch: 1, drafts: store }, 7, 'new'); assert.equal(again.snapshot().files.length, 2 + more.length);
    beginTask({ ...room(), user: { id: 7 } }, again, { sid: 'mac1', agents: ['claude'], platform: 'claude' });
    assert.deepEqual(again.snapshot().start.modes, wide.modes, '파일이 있는 동안은 이어 씀');
    files.clear(); const told = []; await again.load((x) => told.push(x));
    assert.equal(told.length, 2);
    const { start } = again.snapshot(); assert.deepEqual([start.modes, start.sure, start.folder], left ? [wide.modes, wide.sure, '/w/b'] : [undefined, undefined, '/w/b'], `글 '${text}' 남은 파일 ${more.length}`);
    assert.equal(JSON.stringify([...store.rows.values()]).includes('bypass'), left, '기기에도');
  }
});
