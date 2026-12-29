import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { editAskKeys, editPicks, mayChangeOwnMessage, mayEditOwnMessage, mergeMessageRevision, receiveMessageWindow, submitOwnMessageChange } from '../src/ui/messageEdit.js';
import { readFileSync } from 'node:fs';
import { ko } from './support/dict.mjs';

const BASE = { id: 11, roomId: 6, authorId: 7, kind: 'chat', body: '이전 메시지', bodyRev: 0, meta: {} };
const scope = { roomId: 6, userId: 7, canWrite: true };
const path = '/api/rooms/6/messages/11';
const error = (code) => Object.assign(new Error(code), { code });

function fixture(respond) {
  const calls = [];
  const room = {
    epoch: 0,
    user: { id: scope.userId },
    api: async (...args) => { calls.push(args); return respond(...args); },
  };
  return { room, calls };
}

test('현재 방의 쓰기 가능한 본인 일반 채팅에만 수정·삭제 동작을 제공한다', () => {
  assert.equal(mayChangeOwnMessage(BASE, scope), true);
  assert.equal(mayChangeOwnMessage({ ...BASE, threadId: 4 }, scope), true);
  assert.equal(mayChangeOwnMessage(BASE, { ...scope, canWrite: false }), false);
  assert.equal(mayChangeOwnMessage(BASE, { ...scope, roomId: 8 }), false);
  for (const draft of [
    { id: -1 }, { deleted: true }, { locked: 'waiting' }, { pending: true }, { authorId: 9 },
    { kind: 'question' }, { kind: 'decision_request' }, { kind: 'ai_note' }, { kind: 'system' }, { authorIsAi: true },
    { meta: { poll: {} } }, { meta: { ladder: {} } }, { meta: { direct: true } },
  ]) assert.equal(mayChangeOwnMessage({ ...BASE, ...draft }, scope), false, JSON.stringify(draft));
});

test('메시지 수정은 현재 판을 읽고 멘션을 다시 계산한 본문만 PATCH로 보내며 실제 응답을 반영한다', async () => {
  const updated = { ...BASE, body: '@철수 알림', bodyRev: 1, editedAt: '2026-11-27T00:00:00Z', meta: { mentions: [8] } };
  const f = fixture((method) => ({ message: method === 'GET' ? BASE : updated }));
  const result = await submitOwnMessageChange(f.room, { ...scope, message: BASE, mode: 'edit', text: ' @철수 알림 ', members: [{ userId: 8, name: '철수' }] });
  assert.deepEqual(f.calls, [['GET', path], ['PATCH', path, { body: '@철수 알림', mentions: [8], mentionAll: false, aiMentions: [], expectedBodyRev: BASE.bodyRev }]]);
  assert.deepEqual(result, updated);
});

// Mac 의 고치기(app/src/lib/mentionPick.js editMentions·editRequest)와 같은 요청: 봇 호출 표기는 사람 멘션이 아니고, 부른 봇은 aiMentions 로 다시 불러요.
const BOT_MEMBERS = [{ userId: 7, name: '나주인' }, { userId: 8, name: '이동료', ai: 'claude', aiMentionStatus: 'online' }, { userId: 9, name: '박서준' }];
const withBot = (respond, consent = async (req) => req.meta) => {
  const f = fixture(respond);
  f.consents = [];
  f.room.authorizeBotCalls = async (req) => { f.consents.push(req); f.calls.push(['CONSENT']); return consent(req); };
  return f;
};

test('고친 글의 봇 호출은 사용 동의를 받은 뒤 aiMentions 로 보내고, 그 표기는 사람 멘션으로 세지 않는다(Mac 과 같은 요청)', async () => {
  const called = { ...BASE, body: '@이동료님의 봇 배포 정리해 줘', meta: { aiMentions: [8] } };
  const body = '@이동료님의 봇 배포 정리해 줘 @박서준';
  const updated = { ...called, body, bodyRev: 1, editedAt: '2026-12-20T00:00:00Z' };
  const f = withBot((method) => ({ message: method === 'GET' ? called : updated }));
  await submitOwnMessageChange(f.room, { ...scope, message: called, mode: 'edit', text: body, members: BOT_MEMBERS });
  assert.deepEqual(f.calls.map(([x]) => x), ['GET', 'CONSENT', 'PATCH']);
  assert.deepEqual(f.consents, [{ roomId: 6, meta: { aiMentions: [8] }, members: BOT_MEMBERS, userId: 7, how: 'save' }]);
  assert.deepEqual(f.calls[2][2], { body, expectedBodyRev: 0, mentionAll: false, mentions: [9], aiMentions: [8] });
  assert.deepEqual(editPicks(called, body, BOT_MEMBERS, 7), { mentions: [9], mentionAll: false, aiMentions: [8] });
});

test('[파일 빼고 저장]이면 끈 표시를 함께 보내고, 이미 끈 글의 파일은 다시 묻지 않는다', async () => {
  const files = [{ id: 'f1', name: '회의록.md', size: 9 }], body = '@나주인님의 봇 다시 정리해 줘';
  const members = [{ userId: 7, name: '나주인', ai: 'claude', aiMentionStatus: 'online' }];
  for (const [meta, asked] of [[{ files }, files], [{ files, aiFiles: false }, undefined]]) {
    const called = { ...BASE, body: '@나주인님의 봇 정리해 줘', meta: { aiMentions: [7], ...meta } };
    const f = withBot((method) => ({ message: method === 'GET' ? called : { ...called, body, bodyRev: 1, editedAt: '2026-12-20T00:00:00Z' } }), async (req) => ({ ...req.meta, ...(req.files ? { aiFiles: false } : {}) }));
    await submitOwnMessageChange(f.room, { ...scope, message: called, mode: 'edit', text: body, members });
    assert.deepEqual(f.consents[0].files, asked);
    assert.equal(f.calls.at(-1)[2].aiFiles, asked ? false : undefined);
  }
});

test('[봇 빼고 저장]이면 글만 고치고 봇은 부르지 않는다(정함 154)', async () => {
  const called = { ...BASE, body: '@이동료님의 봇 배포 정리해 줘', meta: { aiMentions: [8] } };
  const body = '@이동료님의 봇 다시 정리해 줘';
  const f = withBot((method) => ({ message: method === 'GET' ? called : { ...called, body, bodyRev: 1, editedAt: '2026-12-20T00:00:00Z' } }), async () => ({}));
  await submitOwnMessageChange(f.room, { ...scope, message: called, mode: 'edit', text: body, members: BOT_MEMBERS });
  assert.deepEqual(f.calls.at(-1)[2].aiMentions, []);
  assert.equal(f.calls.at(-1)[2].body, body);
});

test('봇 사용 동의를 받지 못하면 고치지 않는다', async () => {
  const called = { ...BASE, body: '@이동료님의 봇 배포 정리해 줘', meta: { aiMentions: [8] } };
  const f = withBot(() => ({ message: called }), async () => { throw error('consent_required'); });
  await assert.rejects(submitOwnMessageChange(f.room, { ...scope, message: called, mode: 'edit', text: '@이동료님의 봇 다시 정리해 줘', members: BOT_MEMBERS }), { code: 'consent_required' });
  assert.deepEqual(f.calls.map(([x]) => x), ['GET', 'CONSENT']);
});

test('부를 수 없는 봇이 든 고친 글은 까닭을 보이고 보내지 않는다', async () => {
  const resting = BOT_MEMBERS.map((m) => (m.userId === 8 ? { ...m, aiMentionStatus: 'offline' } : m));
  const called = { ...BASE, body: '@이동료님의 봇 배포 정리해 줘', meta: { aiMentions: [8] } };
  const f = withBot(() => ({ message: called }));
  await assert.rejects(submitOwnMessageChange(f.room, { ...scope, message: called, mode: 'edit', text: '@이동료님의 봇 다시 정리해 줘', members: resting }), (e) => e.code === 'ai_mention' && !!e.message);
  assert.deepEqual(f.calls.map(([x]) => x), ['GET']);
});

test('봇을 부르지 않는 다이렉트 메시지 수정은 동의 없이 보내고 @ALL 은 켜지 않는다', async () => {
  const updated = { ...BASE, body: '@ALL 내일 봬요', bodyRev: 1 };
  const f = withBot((method) => ({ message: method === 'GET' ? BASE : updated }));
  await submitOwnMessageChange(f.room, { ...scope, message: BASE, mode: 'edit', text: '@ALL 내일 봬요', members: BOT_MEMBERS, dm: true });
  assert.deepEqual(f.calls.map(([x]) => x), ['GET', 'PATCH']);
  assert.deepEqual(f.calls[1][2], { body: '@ALL 내일 봬요', expectedBodyRev: 0, mentionAll: false, mentions: [], aiMentions: [] });
});

test('삭제 확인 이후에도 최신 판이 다르면 수정이나 삭제를 전송하지 않는다', async () => {
  const newer = { ...BASE, body: '다른 기기에서 수정함', bodyRev: 1 };
  for (const mode of ['edit', 'delete']) {
    const f = fixture(() => ({ message: newer }));
    await assert.rejects(submitOwnMessageChange(f.room, { ...scope, message: BASE, mode, text: '내가 수정' }), { code: 'message_changed' });
    assert.deepEqual(f.calls, [['GET', path]]);
  }
});

test('그사이 바뀐 글: 알려 줄 때 지금 글을 함께 주어, 쓰던 글을 두고 기준만 바꿔 다시 저장할 수 있다', async () => {
  const newer = { ...BASE, body: '다른 기기에서 수정함', bodyRev: 1 };
  let stored = newer;
  const f = fixture((method, p, b) => {
    if (method === 'PATCH') stored = { ...newer, body: b.body, bodyRev: 2 };
    return { message: stored };
  });
  const change = (message) => submitOwnMessageChange(f.room, { ...scope, message, mode: 'edit', text: '내가 쓰던 글' });
  const e = await change(BASE).then(() => null, (x) => x);
  assert.deepEqual([e.code, e.current], ['message_changed', newer]);
  assert.equal((await change(e.current)).body, '내가 쓰던 글');
  assert.equal(f.calls.at(-1)[2].expectedBodyRev, 1, '지금 글을 기준으로 저장');
});

test('처리한 뒤 응답을 잃은 삭제와 수정은 다시 조회해 확인하고 추가 쓰기 요청을 보내지 않는다', async () => {
  for (const [mode, stored] of [
    ['delete', { ...BASE, body: '', deleted: true }],
    ['edit', { ...BASE, body: '바꾼 메시지', bodyRev: 1 }],
  ]) {
    let actual = BASE;
    const f = fixture((method) => {
      if (method === 'GET') return { message: actual };
      actual = stored;
      throw error('offline');
    });
    const submit = () => submitOwnMessageChange(f.room, { ...scope, message: BASE, mode, text: '바꾼 메시지' });
    await assert.rejects(submit(), { code: 'offline' });
    assert.deepEqual(await submit(), actual);
    assert.deepEqual(f.calls.map(([method]) => method), ['GET', mode === 'delete' ? 'DELETE' : 'PATCH', 'GET']);
  }
});

test('서버 답이 기대와 다르면 다시 쓰지 않고 지금 글을 한 번 읽어, 바뀌었으면 그대로 끝내고 아니면 못 했다고 말한다', async () => {
  for (const [mode, applied, said] of [['edit', { ...BASE, body: '바꾼 메시지', bodyRev: 1 }, '메시지를 수정하지 못했어요.'], ['delete', { ...BASE, body: '', deleted: true, bodyRev: 1 }, '메시지를 삭제하지 못했어요.']]) {
    const run = (now) => {
      let read = 0;
      const f = fixture((method) => (method === 'GET' ? { message: read++ ? now : BASE } : { message: null }));
      return { f, done: submitOwnMessageChange(f.room, { ...scope, message: BASE, mode, text: '바꾼 메시지' }) };
    };
    const ok = run(applied);
    assert.deepEqual(await ok.done, applied);
    assert.deepEqual(ok.f.calls.map(([method]) => method), ['GET', mode === 'delete' ? 'DELETE' : 'PATCH', 'GET']);
    await assert.rejects(run(BASE).done, { code: 'message_change_unconfirmed', message: said });
  }
});

test('요청 전 대상 계정이나 판을 잘못 읽었으면 수정·삭제를 전송하지 않는다', async () => {
  const f = fixture(() => {
    f.room.epoch++;
    return { message: BASE };
  });
  await assert.rejects(submitOwnMessageChange(f.room, { ...scope, message: BASE, mode: 'delete' }), { code: 'session_changed', quiet: true, message: '' });
  assert.deepEqual(f.calls, [['GET', path]]);

  const other = fixture(() => ({ message: { ...BASE, authorId: 9 } }));
  await assert.rejects(submitOwnMessageChange(other.room, { ...scope, message: BASE, mode: 'delete' }), { code: 'message_unavailable' });
  assert.deepEqual(other.calls, [['GET', path]]);
});

test('읽기 전용·타인 메시지·공백 수정은 요청을 보내지 않는다', async () => {
  const f = fixture(() => assert.fail('메시지 요청이 없어야 해요.'));
  for (const [input, code] of [
    [{ canWrite: false, mode: 'delete' }, 'message_unavailable'],
    [{ message: { ...BASE, authorId: 12 }, mode: 'delete' }, 'message_unavailable'],
    [{ mode: 'edit', text: ' \n ' }, 'empty'],
  ]) {
    await assert.rejects(submitOwnMessageChange(f.room, { ...scope, message: BASE, ...input }), { code });
  }
  assert.deepEqual(f.calls, []);
});

test('스레드 원글과 답글에 늦게 도착한 이전 수정 응답은 새 판이나 삭제를 되돌리지 않는다', () => {
  const newer = { ...BASE, body: '새 판', bodyRev: 2, thread: { unread: 3, count: 5 } };
  assert.equal(mergeMessageRevision(newer, { ...BASE, body: '예전 판', bodyRev: 1 }), newer);
  const deleted = mergeMessageRevision(newer, { ...newer, body: '', deleted: true, thread: { count: 5 } });
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.body, '');
  assert.equal(deleted.thread.unread, 3);
  assert.equal(mergeMessageRevision(deleted, newer), deleted);
  assert.equal(mergeMessageRevision(newer, { ...newer, id: 20 }), newer);
});

test('메시지를 새로 읽는 동안 받은 최신 판과 삭제는 남기고 받아온 범위만 유지한다', () => {
  const latest = { ...BASE, body: '최신 본문', bodyRev: 3 };
  const deleted = { ...BASE, id: 12, body: '', deleted: true };
  const outside = { ...BASE, id: 2 };
  const inserted = { ...BASE, id: 13, body: '새 글' };
  assert.deepEqual(receiveMessageWindow([outside, latest, deleted], [BASE, { ...BASE, id: 12 }, inserted]), [latest, deleted, inserted]);
});

test('수정 시트에는 기존 본문을 입력값으로 보여 주고, 삭제는 방 화면의 확인 시트 [취소][삭제](U-104)', async () => {
  const vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: MessageChange } = await vite.ssrLoadModule('/src/ui/MobileMessageEdit.jsx');
    const draw = (mode) => renderToStaticMarkup(React.createElement(MessageChange, { change: { mode, message: BASE }, canWrite: true, onApply() {} }));
    assert.match(draw('edit'), /<textarea[^>]*>이전 메시지<\/textarea>/);
    assert.match(draw('edit'), /저장/);
    assert.doesNotMatch(draw('edit'), /삭제/);
  } finally { await vite.close(); }
  const screen = readFileSync(new URL('../src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  assert.match(screen, /<DeleteMessageSheet open=\{active\} message=\{deleteAsk\}[^\n]*onDelete=\{deleteOwnMessage\}/); // 시트의 글과 동작은 message-delete.test.mjs
  assert.match(screen, /submitOwnMessageChange\(room, \{ \.\.\.changeScope, mode: 'delete', message, text: ''/);
});

// 메시지 수정 규칙(Mac 과 같음, app/core/editRule.mjs·app/src/lib/msgEdit.js): 수정은 보낸 지 5분 안의 사람 글만, 삭제는 5분이 지나도 남음.
const NOW = Date.parse('2026-11-29T03:00:00.000Z');
const at = (msAgo) => new Date(NOW - msAgo).toISOString();

test('수정 노출: 보낸 지 5분 안의 내 사람 글만(서버 시각 기준), 삭제는 5분이 지나도 남음', () => {
  const fresh = { ...BASE, createdAt: at(4 * 60e3) };
  const old = { ...BASE, createdAt: at(5 * 60e3) };
  assert.equal(mayEditOwnMessage(fresh, scope, NOW), true);
  assert.equal(mayEditOwnMessage(old, scope, NOW), false);
  assert.equal(mayChangeOwnMessage(old, scope), true, '삭제는 그대로');
  assert.equal(mayEditOwnMessage({ ...fresh, createdAt: undefined }, scope, NOW), false, '보낸 시각을 모르면 수정을 보이지 않음');
  // 서버 시각이 앞서 있으면(이 폰 시계가 늦음) 서버 기준으로 감춥니다.
  assert.equal(mayEditOwnMessage(fresh, scope, NOW + 2 * 60e3), false);
  // AI 글·읽기 전용·남의 글은 시간과 상관없이 수정 없음
  for (const extra of [{ authorIsAi: true }, { authorId: 9 }, { kind: 'ai_note' }]) assert.equal(mayEditOwnMessage({ ...fresh, ...extra }, scope, NOW), false, JSON.stringify(extra));
  assert.equal(mayEditOwnMessage(fresh, { ...scope, canWrite: false }, NOW), false);
  // 방 화면이 메뉴의 [수정]과 [삭제]를 따로 판단하고, 방을 불러올 때 서버 시각을 맞춥니다.
  const screen = readFileSync(new URL('../src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  // 메시지 시트는 Mac 과 같은 목록(msgActions): 5분 안이면 [수정], 지나면 숨김(D8), [삭제]는 그대로
  assert.match(screen, /canEdit: mayEditOwnMessage\(m, changeScope\),/);
  assert.doesNotMatch(screen, /editExpired/);
  assert.match(screen, /canDelete: mayChangeOwnMessage\(m, changeScope\)/);
  assert.equal((screen.match(/setRoomClockSkew\(Date\.parse\((?:info|out)\.now\) - Date\.now\(\)\)/g) || []).length, 2);
});

test('시트를 연 채 5분이 지나 저장하면 서버 거절(edit_window_passed)의 안내를 그대로 보임', async () => {
  const refuse = Object.assign(new Error('보낸 지 5분이 지난 메시지는 수정할 수 없어요.'), { code: 'edit_window_passed' });
  const f = fixture((method) => { if (method === 'GET') return { message: BASE }; throw refuse; });
  await assert.rejects(submitOwnMessageChange(f.room, { ...scope, message: BASE, mode: 'edit', text: '늦은 수정' }), { code: 'edit_window_passed', message: refuse.message });
  assert.deepEqual(f.calls.map(([method]) => method), ['GET', 'PATCH']);
});

test('답이 달린 메시지 수정: 첫 [저장]은 확인 문구를 보이고 한 번 더 눌러야 저장(Mac 의 확인 창과 같은 뜻)', async () => {
  const src = readFileSync(new URL('../src/ui/MobileMessageEdit.jsx', import.meta.url), 'utf8');
  assert.match(src, /const keys = editAskKeys\(answers \|\| \{\}, recall \? recall\(text\) : \[\]\);\n\s+if \(keys\) \{ setAsking\(keys\); return; \}/);
  assert.match(src, /const again = !!asking \|\| changed;[\s\S]*\{again \? t\('mobile\.edit\.saveAnyway'\) : /);
  assert.match(src, /asking\.map\(\(key\) => t\(key\)\)/);
  const ask = ko('mobile.edit.answered');
  assert.match(ask, /원문이 수정됨/);
  assert.ok([...ask].length <= 50 && (ask.match(/[.?!]/g) || []).length <= 2, ask);
  const screen = readFileSync(new URL('../src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  assert.match(screen, /answers=\{messageChange\.mode === 'edit' \? editAnswers\(/);
  assert.match(screen, /recall=\{\(text\) => editPicks\(/);
});

test('저장 전 확인 줄: Mac editConfirmText 와 같은 판단(답이 달림 / 다시 부르는 봇의 투표 진행 중)', () => {
  assert.equal(editAskKeys({ answered: false, openPolls: [] }, []), null);
  assert.equal(editAskKeys({}, [7]), null);
  assert.deepEqual(editAskKeys({ answered: true, openPolls: [] }, []), ['mobile.edit.answered']);
  // 투표를 만든 봇을 다시 부르지 않으면 투표 줄은 없어요
  assert.deepEqual(editAskKeys({ answered: true, openPolls: [{ id: 30, ownerId: 7 }] }, [8]), ['mobile.edit.answered']);
  // 다시 부르면 Mac 과 같은 세 줄이 더해져요(답이 달렸다는 표시가 없어도 물어요)
  const both = ['mobile.edit.answered', 'misc.msg.pollOpen', 'misc.msg.pollClose', 'misc.msg.botRedo'];
  assert.deepEqual(editAskKeys({ answered: true, openPolls: [{ id: 30, ownerId: 7 }] }, [7]), both);
  assert.deepEqual(editAskKeys({ answered: false, openPolls: [{ id: 30, ownerId: 7 }] }, [7]), both);
  // 이미 답한 봇을 다시 부르면 다시 답한다고 알려요(S2B-07)
  assert.deepEqual(editAskKeys({ answered: true, openPolls: [], bots: [7] }, [7]), ['mobile.edit.answered', 'misc.msg.botAgain']);
  assert.deepEqual(editAskKeys({ answered: true, openPolls: [], bots: [7] }, [8]), ['mobile.edit.answered']);
  for (const key of [...both, 'misc.msg.botAgain']) assert.ok(ko(key), key);
});

test('고치기를 시작하면 고치는 글을 고치기 카드에 가리지 않는 곳으로 옮긴다', () => {
  const screen = readFileSync(new URL('../src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  assert.match(screen, /const editingId = messageChange\?\.message\.id;/);
  assert.match(screen, /querySelector\(`\[id="m-\$\{Number\(editingId\)\}"\]`\)\?\.scrollIntoView\(\{ block: 'nearest' \}\)/);
});
