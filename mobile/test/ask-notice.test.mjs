// 폰에서 처음 묻기 전 안내: Mac 과 같은 안내를 폰에서 보여 주고, [물어보기]를 누른 때만 Mac 에 저장하고 그 질문을 물어요.
// 보내기 동의(내 계정의 기록)까지 아직이면 한 장에 함께 묻고, 누른 때만 두 기록을 각각 남겨요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { askNoticeKey } from '../../app/core/appActions.mjs';
import { focusNotice, markMore, needsNotice, saveAskConsent, showFold, showLatest } from '../src/ui/ask.js';
import { askNoticeFacts, askNoticeSum } from '../../app/src/lib/askNotice.js';
import { createI18n } from '../../app/core/i18n/index.mjs';
import { ko } from './support/dict.mjs';
import { mount, read as source, server } from './support/stage.mjs';

test.after(() => server.close());
const { default: Ask } = await server.ssrLoadModule('/src/ui/Ask.jsx');
const AGENT = { id: 'codex', name: 'Codex', maker: 'OpenAI', via: 'native' };
const KEY = askNoticeKey('codex');
const FIRST = { enabled: true, noticed: false, agent: AGENT, ready: 'ok', reason: '', noticeKey: KEY };
const PLAIN = { ...FIRST, assist: false, noticeKey: askNoticeKey('codex', false) }; // 지금의 Codex: 도구 없이 답해 목록·설정을 보내지 않음
const SAVED = { provider: 'codex', scope: 'ask', roomId: null, version: 1 }; // 이미 허용한 보내기 동의
const fail = (code) => Object.assign(new Error(`오류 ${code}`), { code });

// 그린 요소에서 찾기(화면 요소를 만들지 않고 Ask 가 돌려준 것을 그대로 봄)
const kids = (n) => (Array.isArray(n) ? n.flatMap(kids) : React.isValidElement(n) ? [n, ...kids(n.props.children)] : []);
const words = (n) => (Array.isArray(n) ? n.map(words).join('') : React.isValidElement(n) ? words(n.props.children) : typeof n === 'string' || typeof n === 'number' ? String(n) : '');

async function screen(t, { status = FIRST, now = [status], start = async () => ({ id: 'run-1' }), notice = async () => ({ noticed: true }), grants = [SAVED], put = () => {}, get = () => {} } = {}) {
  const calls = [];
  const toasts = [];
  const answers = [...now];
  const remote = {
    mac: { sid: 'mac-a' }, on() {}, off() {},
    ask: {
      on() {}, off() {}, stop: async () => true,
      status: async () => { calls.push(['status']); return answers.length > 1 ? answers.shift() : answers[0]; },
      notice: async (key, sid) => { calls.push(['notice', key, sid]); return notice(calls); },
      start: async (o) => { calls.push(['start', o.question]); return start(calls); },
    },
  };
  let back = 0;
  const kept = [...grants];
  const api = async (method, path, body) => {
    assert.equal(path, '/api/me/ai-consents');
    if (method === 'PUT') { calls.push(['consent', body]); await put(calls); const { allowed, ...grant } = body; if (allowed) kept.push(grant); } else await get(calls);
    return { grants: [...kept] };
  };
  const room = { remote, api, epoch: 1, user: { id: 1 } };
  const c = { room, rooms: [], space: null, askContext: () => null, back: () => { back += 1; }, toast: (...a) => toasts.push(a) };
  let tree;
  const Probe = () => { tree = Ask({ c, question: '배포 일정은?', spaceId: null, status }); return null; };
  await mount(t, Probe);
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  await settle();
  const note = () => kids(tree).find((n) => n.props.className === 'ak-a ak-note');
  const button = (label) => [...(note() ? kids([note()]) : []), ...kids(tree)].find( // 안내 카드가 있으면 그 카드의 단추부터
    (n) => typeof n.props.onClick === 'function' && words(n) === label);
  // Busy 단추는 던진 오류를 onError 로 넘겨요(parts.jsx)
  const press = async (label) => { const b = button(label); assert.ok(b, `단추 없음: ${label}`); await act(async () => { try { await b.props.onClick(); } catch (e) { b.props.onError(e); } }); await settle(); };
  const tap = (label) => act(async () => { void button(label).props.onClick(); }); // 누르고 끝나기를 기다리지 않음
  return {
    calls, toasts, remote, room, kept, press, tap, button, backs: () => back, text: () => words(tree),
    note,
    submit: async (text) => {
      const field = () => kids(tree).find((n) => n.props.className === 'composer-input');
      await act(async () => field().props.onChange({ target: { value: text } }));
      await act(async () => kids(tree).find((n) => n.type === 'form').props.onSubmit({ preventDefault() {} }));
      await settle();
      return field().props.value;
    },
    write: (text) => act(async () => kids(tree).find((n) => n.props.className === 'composer-input').props.onChange({ target: { value: text } })),
    goBack: () => act(async () => kids(tree).find((n) => typeof n.props.onBack === 'function').props.onBack()),
    body: () => kids(tree).find((n) => n.props.className === 'scroll ak-body'),
    footHidden: () => kids(tree).find((n) => n.props.className === 'ak-foot').props.hidden,
    field: () => kids(tree).find((n) => n.props.className === 'composer-input').props.value,
  };
}
const names = (s) => s.calls.map(([x]) => x);

test('안내를 보여 줄 때: 안 봤고, 폰이 아는 안내와 같은 에이전트·같은 판일 때만', () => {
  assert.equal(needsNotice(FIRST), true);
  assert.equal(needsNotice({ ...FIRST, noticed: true }), false);
  assert.equal(needsNotice({ ...FIRST, noticeKey: undefined }), false, '안내 값을 주지 않는 옛 Mac');
  assert.equal(needsNotice({ ...FIRST, noticeKey: 'codex@999' }), false, '폰이 모르는 새 안내');
  assert.equal(needsNotice({ ...FIRST, noticeKey: askNoticeKey('claude') }), false, '다른 에이전트의 안내');
  assert.equal(needsNotice(PLAIN), true, '도구 없이 답하는 에이전트의 좁은 안내');
  assert.equal(needsNotice({ ...PLAIN, assist: undefined }), false, '좁은 안내인데 도구를 쓰는지 모르면 넓은 글을 보이고 좁게 적게 돼요');
  assert.equal(needsNotice({ ...PLAIN, noticeKey: KEY }), false, '좁은 글을 보이고 넓게 봤다고 적지 않음');
  assert.equal(needsNotice({ ...FIRST, assist: true }), true);
  assert.equal(needsNotice({ ...FIRST, agent: null }), false);
  assert.equal(needsNotice(null), false);
});

test('처음 묻기: 안내를 보이는 동안에는 묻지도 저장하지도 않고, [물어보기]를 누르면 저장한 다음 그 질문을 이어서 물음', async (t) => {
  const s = await screen(t);
  assert.deepEqual(names(s), ['status']);
  const text = words(s.note());
  assert.ok(text.startsWith('Codex에게 물어볼까요?질문과 채널 메시지, 필요하면 사람 목록과 설정 등도 OpenAI로 보내 답을 만들고, 웹도 찾아볼 수 있어요. 다음부터는 바로 보내요.'), text);
  assert.equal(await s.submit('다른 질문'), '다른 질문', '안내에 답하기 전에는 이어서 묻지 않고 쓰던 글은 남김');
  assert.deepEqual(names(s), ['status']);
  await s.press('물어보기');
  assert.deepEqual(s.calls, [['status'], ['notice', KEY, 'mac-a'], ['start', '배포 일정은?']]);
  assert.equal(s.note(), undefined);
});

test('도구 없이 답하는 에이전트: 보내지 않는 목록·설정·카드는 말하지 않고, 좁게 알렸다고 저장함. 답 아래의 목록도 같음', async (t) => {
  const s = await screen(t, { status: PLAIN });
  const text = words(s.note());
  assert.ok(text.startsWith('Codex에게 물어볼까요?질문과 채널 메시지 등을 OpenAI로 보내 답을 만들고, 웹도 찾아볼 수 있어요. 다음부터는 바로 보내요.'), text);
  assert.doesNotMatch(text, /사람 목록|내 설정|서비스 봇|카드/);
  await s.press('물어보기');
  assert.deepEqual(s.calls, [['status'], ['notice', askNoticeKey('codex', false), 'mac-a'], ['start', '배포 일정은?']]);
  assert.doesNotMatch(s.text(), /사람 목록|내 설정|서비스 봇/);
});

test('안내를 닫으면: 묻지도 저장하지도 않고 찾기 화면으로 돌아감(찾던 글은 그 화면에 그대로)', async (t) => {
  const s = await screen(t);
  await s.press('취소');
  assert.equal(s.backs(), 1);
  assert.deepEqual(names(s), ['status']);
  assert.match(readFileSync(new URL('../src/ui/Search.jsx', import.meta.url), 'utf8'), /const ask = \(text\) => \{ haptic\('tap'\); remember\(\); c\.go\('ask'/, '찾기 칸을 비우지 않고 위에 엶');
});

test('이미 본 Mac: 찾기 화면의 상태가 오래돼 안 본 것으로 남아 있어도 두 번 묻지 않음', async (t) => {
  const s = await screen(t, { now: [{ ...FIRST, noticed: true, noticeKey: undefined }] });
  assert.deepEqual(names(s), ['status', 'start']);
});

test('본 것으로 알았는데 Mac 이 안내부터 보라고 거절하면 그 자리에서 안내를 보임', async (t) => {
  let n = 0;
  const s = await screen(t, { status: { ...FIRST, noticed: true, noticeKey: undefined }, now: [FIRST], start: async () => { n += 1; if (n === 1) throw fail('notice'); return { id: 'run-2' }; } });
  assert.deepEqual(names(s), ['start', 'status']);
  await s.press('물어보기');
  assert.deepEqual(names(s), ['start', 'status', 'notice', 'start']);
});

test('보내기 동의를 묻는 시트에서 취소하면: 오류 대신 안내를 닫을 때처럼 찾기 화면으로 돌아감', async (t) => {
  const s = await screen(t, { status: { ...FIRST, noticed: true, noticeKey: undefined }, start: async () => { throw fail('consent_declined'); } });
  assert.deepEqual(names(s), ['start']);
  assert.equal(s.backs(), 1);
});

test('안내 값을 모르는 옛 Mac: 폰에서 동의를 받지 않고 지금 글 그대로 알림', async (t) => {
  const old = { ...FIRST, noticeKey: undefined };
  const s = await screen(t, { status: old, start: async () => { throw fail('notice'); } });
  assert.deepEqual(names(s), ['start', 'status'], '한 번만 묻고 되풀이하지 않음');
  assert.equal(s.note(), undefined);
  assert.ok(s.text().includes(ko('mobile.ask.errNotice')));
});

test('동의를 저장하지 못하면: 묻지 않고 안내를 그대로 둔 채 까닭을 알림', async (t) => {
  const s = await screen(t, { notice: async () => { throw fail('offline'); } });
  await s.press('물어보기');
  assert.deepEqual(names(s), ['status', 'notice']);
  assert.ok(s.note());
  assert.equal(s.toasts.length, 1);
});

for (const [code, why] of [['bad_op', '저장을 모르는 Mac'], ['notice', '그사이 안내가 바뀐 Mac']]) test(`동의를 받아 주지 않으면(${why}): 묻지 않고 지금 글 그대로 알림`, async (t) => {
  const s = await screen(t, { notice: async () => { throw fail(code); } });
  await s.press('물어보기');
  assert.deepEqual(names(s), ['status', 'notice']);
  assert.equal(s.note(), undefined);
  assert.ok(s.text().includes(ko('mobile.ask.errNotice')));
});

test('안내를 읽는 사이 다른 Mac 으로 바뀌면 그 Mac 에는 저장하지 않고 그 Mac 의 안내부터 다시 보임', async (t) => {
  const s = await screen(t, { notice: async (calls) => { if (calls.filter(([x]) => x === 'notice').length === 1) { s.remote.mac = { sid: 'mac-b' }; throw fail('mac_changed'); } return { noticed: true }; } });
  await s.press('물어보기');
  assert.deepEqual(names(s), ['status', 'notice', 'status']);
  assert.ok(s.note());
  await s.press('물어보기');
  assert.deepEqual(s.calls.slice(3), [['notice', KEY, 'mac-b'], ['start', '배포 일정은?']]);
});

test('[물어보기]를 누르고 저장이 끝나기 전에 그만두면 그 질문은 묻지 않음(첫 질문·이어서 묻기)', async (t) => {
  let saved;
  const s = await screen(t, { now: [{ ...FIRST, noticed: true, noticeKey: undefined }, FIRST], notice: () => new Promise((resolve) => { saved = resolve; }) });
  assert.deepEqual(names(s), ['status', 'start']);
  await s.submit('다른 질문');
  assert.ok(s.note());
  await s.tap('물어보기');
  await s.press('취소');
  assert.deepEqual([s.note(), s.field(), s.backs()], [undefined, '다른 질문', 0]);
  await act(async () => saved({ noticed: true }));
  assert.deepEqual(names(s), ['status', 'start', 'status', 'notice']);
});

test('첫 질문도 같음: 화면이 빠지는 동안 저장이 끝나도 묻지 않음', async (t) => {
  let saved;
  const s = await screen(t, { notice: () => new Promise((resolve) => { saved = resolve; }) });
  await s.tap('물어보기');
  await s.press('취소');
  await act(async () => saved({ noticed: true }));
  assert.deepEqual([s.backs(), names(s)], [1, ['status', 'notice']]);
});

test('머리줄 [뒤로]도 그만두기와 같음: 저장을 기다리는 사이 떠나면 보내기 동의를 저장하지도 묻지도 않음', async (t) => {
  let saved;
  const s = await screen(t, { grants: [], notice: () => new Promise((resolve) => { saved = resolve; }) });
  await s.tap('물어보기');
  await s.goBack();
  await act(async () => saved({ noticed: true }));
  assert.deepEqual([s.backs(), names(s), s.kept], [1, ['status', 'notice'], []]);
});

test('첫 질문의 안내에서 그만둘 때 그사이 써 둔 다음 질문은 잃지 않음', async (t) => {
  const s = await screen(t);
  await s.write('그럼 다음 주는?');
  await s.press('취소');
  assert.deepEqual([s.backs(), s.note(), s.field(), s.footHidden(), names(s)], [0, undefined, '그럼 다음 주는?', false, ['status']]);
  await s.submit('그럼 다음 주는?');
  assert.ok(s.note(), '남은 글을 보내면 안내부터 다시');
  await s.press('취소');
  assert.equal(s.backs(), 1, '써 둔 글이 없으면 찾기로');
});

test('답을 기다리다 그만둘 때도 같음', async (t) => {
  const s = await screen(t, { status: { ...FIRST, noticed: true, noticeKey: undefined } });
  assert.deepEqual(names(s), ['start']);
  await s.write('그럼 다음 주는?');
  await s.press('취소');
  assert.deepEqual([s.backs(), s.field()], [0, '그럼 다음 주는?']);
});

// --- 보내기 동의까지 아직일 때: 한 장에 함께
const NEXT = ko('mobile.ask.factNext', { name: 'Codex' });
const PUT = ['consent', { ...SAVED, allowed: true }];

test('둘 다 아직이면 한 장: 받는 곳·보내는 자료·철회를 함께 보이고, 누르기 전에는 아무것도 저장하지 않으며, 한 번 누르면 두 기록을 각각 남기고 물음', async (t) => {
  const s = await screen(t, { grants: [] });
  const text = words(s.note());
  for (const part of ['Codex에게 물어볼까요?', '설정 등도 OpenAI로 보내 답을 만들고, 웹도 찾아볼 수 있어요. 다음부터는 바로 보내요.', '지금 질문과 이전 질문', '동의한 사람이 쓴 관련 메시지와 최근 메시지 일부(채널 이름·보낸 사람·시각 포함)', '만든 곳(OpenAI)으로 보내', '잠근 채로 Oh! About 서버를 거쳐요', '다이렉트 메시지는 제외', '필요할 때 채널·사람 목록, 내 설정, 서비스 봇 정보', NEXT]) assert.ok(text.includes(part), part);
  assert.match(NEXT, /^이 계정에서 앞으로 Codex에 하는 질문도 허용해요\..*언제든 철회할 수 있지만, 이미 보낸 자료는 회수할 수 없어요/);
  assert.deepEqual([names(s), s.kept], [['status'], []]);
  await s.press('물어보기');
  assert.deepEqual(s.calls, [['status'], ['notice', KEY, 'mac-a'], PUT, ['start', '배포 일정은?']]);
  assert.equal(s.note(), undefined);
});

test('하나만 필요하면 그것만: 보내기를 이미 허용했으면 안내만, 안내를 이미 봤으면 카드 없이(보내기 동의는 보낼 때 물음)', async (t) => {
  const s = await screen(t);
  const text = words(s.note());
  assert.ok(text.includes('Codex에게 물어볼까요?') && !text.includes(NEXT));
  await s.press('물어보기');
  assert.deepEqual(names(s), ['status', 'notice', 'start'], '허용한 것은 다시 저장하지 않음');
});

test('안내를 이미 본 Mac: 보내기 동의가 없어도 카드를 보이거나 저장하지 않고 보내는 길에 맡김', async (t) => {
  const s = await screen(t, { grants: [], now: [{ ...FIRST, noticed: true, noticeKey: undefined }] });
  assert.deepEqual([names(s), s.note(), s.kept], [['status', 'start'], undefined, []]);
});

test('허용했는지 확인하지 못하면 안내만 보이고 동의를 저장하지 않음(보낼 때 다시 확인)', async (t) => {
  const s = await screen(t, { grants: [], get: () => { throw fail('offline'); } });
  assert.ok(!words(s.note()).includes(NEXT));
  await s.press('물어보기');
  assert.deepEqual([names(s), s.kept], [['status', 'notice', 'start'], []]);
});

test('그만두면 둘 다 저장하지 않음', async (t) => {
  const s = await screen(t, { grants: [] });
  await s.press('취소');
  assert.deepEqual([s.backs(), names(s), s.kept], [1, ['status'], []]);
});

test('보내기 동의를 저장하지 못하면: 묻지 않고, 저장된 안내는 그대로 둔 채 카드에서 다시 누를 수 있음', async (t) => {
  let down = true;
  const s = await screen(t, { grants: [], put: () => { if (down) throw fail('offline'); } });
  await s.press('물어보기');
  assert.deepEqual([names(s), s.kept], [['status', 'notice', 'consent'], []]);
  assert.ok(s.note());
  assert.deepEqual(s.toasts.map(([text]) => text), [ko('mobile.aiConsent.required')]);
  down = false;
  await s.press('물어보기');
  assert.deepEqual([names(s).slice(3), s.kept], [['notice', 'consent', 'start'], [SAVED]]);
});

for (const code of ['offline', 'notice', 'bad_op']) test(`Mac 이 안내를 받아 주지 않으면(${code}) 보내기 동의도 저장하지 않음`, async (t) => {
  const s = await screen(t, { grants: [], notice: async () => { throw fail(code); } });
  await s.press('물어보기');
  assert.deepEqual([names(s), s.kept], [['status', 'notice'], []]);
});

test('다른 Mac 으로 바뀌면: 안내를 저장하기 전이든 뒤든 보내기 동의를 저장하지 않고, 바뀐 Mac 의 안내부터 다시 보임', async (t) => {
  let n = 0;
  const s = await screen(t, { grants: [], notice: async () => { n += 1; if (n === 1) { s.remote.mac = { sid: 'mac-b' }; throw fail('mac_changed'); } if (n === 2) s.remote.mac = { sid: 'mac-c' }; return { noticed: true }; } });
  await s.press('물어보기');
  assert.deepEqual([names(s), s.kept, !!s.note()], [['status', 'notice', 'status'], [], true]);
  await s.press('물어보기');
  assert.deepEqual([names(s).slice(3), s.kept, !!s.note()], [['notice', 'status'], [], true]);
  await s.press('물어보기');
  assert.deepEqual(s.calls.slice(5), [['notice', KEY, 'mac-c'], PUT, ['start', '배포 일정은?']]);
});

test('안내를 저장하는 사이 그만두거나 계정이 바뀌면 보내기 동의를 저장하지 않음', async (t) => {
  let saved;
  const s = await screen(t, { grants: [], notice: () => new Promise((resolve) => { saved = resolve; }) });
  await s.tap('물어보기');
  await s.press('취소');
  await act(async () => saved({ noticed: true }));
  assert.deepEqual([names(s), s.kept], [['status', 'notice'], []]);
  for (const change of [(room) => { room.epoch += 1; }, (room) => { room.user = { id: 2 }; }]) {
    const kept = [];
    const room = { epoch: 1, user: { id: 1 }, api: async (method, path, body) => { if (method === 'PUT') kept.push(body); else change(room); return { grants: [] }; } };
    assert.equal(await saveAskConsent(room, 'codex', () => true), false);
    assert.deepEqual(kept, []);
  }
});

test('요약은 접힌 채로도 보내는 자료와 받는 곳을 말하고, 자세히는 Mac·폰이 같은 목록(가는 길·카드·끄는 곳만 기기에 맞는 말)', () => {
  const acp = { id: 'opencode', name: 'OpenCode', maker: 'SST', via: 'acp' };
  const none = { id: 'x', name: 'Codex', maker: '', via: 'native' };
  assert.equal(askNoticeSum(ko, acp), '질문과 채널 메시지, 필요하면 사람 목록과 설정 등도 OpenCode가 쓰는 서비스로 보내 답을 만들고, 웹도 찾아볼 수 있어요. 다음부터는 바로 보내요.');
  assert.equal(askNoticeSum(ko, acp, false), '질문과 채널 메시지 등을 OpenCode가 쓰는 서비스로 보내 답을 만들고, 웹도 찾아볼 수 있어요. 다음부터는 바로 보내요.');
  assert.match(askNoticeSum(ko, none), /Codex를 만든 곳으로 보내/);
  const en = createI18n('en').t;
  assert.equal(askNoticeSum(en, AGENT), 'Sends your question and channel messages, plus people and settings if needed, to OpenAI, and may search the web. Next time it sends right away.');
  assert.equal(askNoticeSum(en, AGENT, false), 'Sends your question, channel messages, etc. to OpenAI, and may search the web. Next time it sends right away.');
  assert.match(askNoticeSum(en, acp), / to the service OpenCode uses, and may search the web\. Next time it sends right away\.$/);
  const mac = askNoticeFacts(ko, { agent: acp, spaceId: 4 }), phone = askNoticeFacts(ko, { agent: acp, spaceId: 4, phone: true });
  assert.ok(phone[0][1].includes('앞서 답에 나온 카드의 내용'), '폰도 이어 물을 때 앞선 카드를 보내요(Mac 이 그 폰에 보낸 기록으로)');
  assert.deepEqual(phone[0][1], mac[0][1], '보내는 것은 Mac 과 같음');
  assert.deepEqual([mac[0][1].length, mac[1][1].length, phone[1][1].length], [7, 5, 5]);
  const plain = askNoticeFacts(ko, { agent: AGENT, spaceId: 4, assist: false });
  assert.deepEqual(plain.map(([, lines]) => lines.length), [5, 3]);
  assert.doesNotMatch(plain.flat(2).join(' '), /목록|내 설정|서비스 봇|카드/);
  assert.ok(mac[0][1].includes('지금 워크스페이스의 채널만(다이렉트 메시지는 제외)'));
  assert.deepEqual([mac[1][1][1], phone[1][1][1], plain[1][1][1]], Array(3).fill('웹을 찾을 때는 찾는 말과 여는 주소가 그 사이트로 가요.'));
  assert.match(mac[1][1][0], /OpenCode가 쓰는 서비스로 보내요\. Oh! About 서버로는 가지 않아요/);
  assert.match(phone[1][1][0], /OpenCode가 쓰는 서비스로 보내요\. 잠근 채로 Oh! About 서버를 거쳐요/);
  assert.equal(phone[1][1][3], mac[1][1][3], '카드는 폰에서도 Mac 과 같이 눌러서 실행해요(같은 글)');
  assert.match(phone[1][1][3], /설정은 답에 나온 카드에서 내가 단추를 눌러야 바뀌어요/);
  for (const [rel, call, sum] of [['../../app/src/dialogs/AskPanel.jsx', 'askNoticeFacts(t, { agent, spaceId, assist: now.assist })', 'askNoticeSum(t, agent, now.assist)'], ['ui/Ask.jsx', 'askNoticeFacts(t, { agent, spaceId, assist: mac.assist, phone: true, both })', 'askNoticeSum(t, agent, mac.assist)']]) {
    const file = rel.startsWith('..') ? readFileSync(new URL(rel, import.meta.url), 'utf8') : source(rel);
    assert.ok(file.includes(call) && file.includes(sum), rel);
  }
});

test('안내가 떠 있는 동안에는 쓸 수 없는 입력칸을 접고, 답하면 다시 보임', async (t) => {
  const s = await screen(t, { now: [{ ...FIRST, noticed: true, noticeKey: undefined }, FIRST] });
  assert.equal(s.footHidden(), false);
  await s.submit('다른 질문');
  assert.equal(s.footHidden(), true);
  await s.press('취소');
  assert.deepEqual([s.footHidden(), s.field()], [false, '다른 질문']);
});

test('안내가 화면보다 길면 제목부터, 다 들어가면 맨 아래 그대로. 단추는 늘 아래 끝에 붙어 있음', () => {
  // 화면 높이 500, 안내의 자리(at)를 정하면 스크롤에 따라 보이는 자리가 바뀌는 가짜 칸
  const pane = (height, at) => {
    const el = { scrollHeight: height, top: 0, get scrollTop() { return this.top; }, set scrollTop(v) { this.top = Math.max(0, Math.min(v, height - 500)); }, getBoundingClientRect: () => ({ top: 100 }) };
    el.querySelector = (q) => { assert.equal(q, '.ak-note'); return at === null ? null : { getBoundingClientRect: () => ({ top: 100 + at - el.top }) }; };
    showLatest(el);
    return el.top;
  };
  assert.equal(pane(900, null), 400, '안내가 없으면 맨 아래');
  assert.equal(pane(900, 410), 400, '제목부터 다 보이면 맨 아래');
  assert.equal(pane(900, 76), 68, '길면 제목이 위에 보임');
  assert.equal(pane(2000, 1260), 1252, '이어서 물을 때도 그 제목부터');
  assert.equal(showLatest(null), null);
  assert.match(source('ui/ask.css'), /\.ak-tail, \.ak-tail > \.ak-acts \{ position: sticky; bottom: 0;/);
  assert.match(source('ui/ask.css'), /\.ak-tail:has\(> \.ak-more\[open\]\) \{ position: static;/, '접힌 동안에는 자세히 줄도 단추와 함께 붙어 있음');
});

test('큰 글씨에서 자세히를 펼치면 목록의 첫 줄들이 보이게 올리고, 이미 보이면 그대로. 답 아래의 목록은 건드리지 않음', () => {
  const at = (bottom, { open = true, tail = true } = {}) => {
    const el = { scrollTop: 10, getBoundingClientRect: () => ({ bottom: 600 }) };
    const acts = { offsetHeight: 100 };
    showFold({ open, closest: (q) => (q === '.ak-tail' ? tail && { querySelector: () => acts } : el), querySelector: () => ({ getBoundingClientRect: () => ({ bottom, height: 50 }) }) });
    return el.scrollTop;
  };
  assert.equal(at(700), 310);
  assert.equal(at(400), 10);
  assert.equal(at(700, { open: false }), 10);
  assert.equal(at(700, { tail: false }), 10);
});

test('아래에 글이 더 남았을 때만 단추 위 마지막 줄을 흐리게', () => {
  const more = (scrollTop) => { let on; markMore({ scrollHeight: 900, clientHeight: 500, scrollTop, toggleAttribute: (name, value) => { on = [name, value]; } }); return on; };
  assert.deepEqual([more(0), more(380), more(400)], [['data-more', true], ['data-more', true], ['data-more', false]]);
  assert.equal(markMore(null), undefined);
});

test('새 안내가 뜨면 그 제목으로 초점을 옮김', async (t) => {
  const s = await screen(t, { now: [{ ...FIRST, noticed: true, noticeKey: undefined }, FIRST] });
  const seen = [];
  const note = { offsetTop: 0, getBoundingClientRect: () => ({ top: 0 }), closest: () => ({ contains: () => false }), querySelector: () => ({ focus: () => seen.push('초점') }) };
  s.body().props.ref.current = { toggleAttribute() {}, scrollTop: 0, scrollHeight: 900, getBoundingClientRect: () => ({ top: 0 }), querySelector: () => (s.note() ? note : null) };
  await s.submit('다른 질문');
  assert.deepEqual(seen, ['초점']);
});

test('안내의 자리는 새로 뜬 때 한 번만: 읽는 중에는 되돌리지 않고 위의 답이 길어진 만큼만 따라감', () => {
  const note = { offsetTop: 700, getBoundingClientRect: () => ({ top: 40 }) };
  const el = { scrollHeight: 1500, scrollTop: 0, querySelector: () => note, getBoundingClientRect: () => ({ top: 100 }) };
  let seen = showLatest(el);
  assert.deepEqual([el.scrollTop, seen], [1432, { note, top: 700 }]);
  el.scrollTop = 900; // 읽으며 내림
  seen = showLatest(el, seen);
  assert.equal(el.scrollTop, 900, '진행 글만 바뀜');
  note.offsetTop = 1000; // 위의 답이 도착해 300 길어짐
  seen = showLatest(el, seen);
  assert.deepEqual([el.scrollTop, seen.top], [1200, 1000]);
  const next = { ...note };
  el.querySelector = () => next;
  assert.equal(showLatest(el, seen).note, next);
  assert.equal(el.scrollTop, 1432, '새 안내는 다시 맞춤');
});

test('새 안내의 제목으로 초점을 옮김: 이 화면에서 쓰던 중이거나 초점이 없을 때만(시트·위에 연 화면에서는 뺏지 않음)', () => {
  const field = {}, body = {}, moved = [];
  const note = { closest: () => ({ contains: (n) => n === field }), querySelector: (q) => ({ focus: (o) => moved.push([q, o]) }) };
  const before = globalThis.document;
  globalThis.document = { body };
  try { for (const at of [null, body, field, {}]) focusNotice(note, at); } finally { if (before === undefined) delete globalThis.document; else globalThis.document = before; }
  assert.deepEqual(moved, Array(3).fill(['b', { preventScroll: true }]));
});

test('ACP 에이전트의 제목은 이름만: 받는 회사는 에이전트가 쓰는 서비스마다 달라요(묻는 카드와 보낼 때의 시트가 같음)', async (t) => {
  const acp = { id: 'opencode', name: 'OpenCode', maker: 'SST', via: 'acp' };
  const s = await screen(t, { status: { ...FIRST, agent: acp, noticeKey: askNoticeKey('opencode') }, grants: [] });
  const text = words(s.note());
  assert.match(text, /^OpenCode에게 물어볼까요\?.*OpenCode가 쓰는 서비스로 보내 답을/);
  assert.doesNotMatch(text, /SST/);
  assert.match(source('ui/AiConsentPrompt.jsx'), /consentFacts\(t, [^\n]*provider: receiverName\(provider\)/);
});
