// 앱이 대신 방에 올리는 메모(notes.*, 3.3a): 한국어 글(text)은 예전과 한 글자도 같고, 번역 칸(l10n)으로 보는 사람 언어로 그려요.
// 화면이 메모 본문을 읽어 알아보던 곳(flowDoneNote·isLimitNote·파일만 보낸 글·서비스 봇 카드)은 키로 먼저, 옛 글은 한국어 본문으로 알아봐요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './support/flowHarness.mjs'; // electron 대역(조정부를 가져오기 전에)
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { createI18n, getLocale, koT, setLocale } from '../core/i18n/index.mjs';
import { l10nMatches, messageText } from '../core/l10n.mjs';
import { doneBody, doneNote } from '../electron/flow.mjs';
import { flowDoneNote } from '../src/lib/flow.js';
import { questionStates } from '../src/lib/questionStates.js';
import { queueNote } from '../src/lib/aiParts.js';
import { extAskTitle, extReplyText, failText, CONN_STATUS, EXT_ACT_DONE, extActLoop } from '../core/serviceBotText.mjs';

const { limitNote } = await import('../electron/orchestrator.mjs');
const original = getLocale();
after(() => setLocale(original));
const en = createI18n('en').t;
const ko = createI18n('ko').t;
const note = (key, params = {}) => ({ text: koT(key, params), l10n: { key, params, lang: 'ko' } });

// 메모마다: 예전 한국어 글, 같은 메모의 영어 글
const NOTES = [
  ['notes.question.limit', { name: '윤답변', asker: '김질문' }, '질문이 많아 윤답변님의 에이전트가 김질문 님의 질문을 잠시 조사하지 않아요.', "Too many questions, so 윤답변's agent is pausing research on 김질문's questions for now."],
  ['notes.question.stopped', { name: 'Dana' }, '조사를 멈췄어요. Dana 님이 직접 답하거나 다시 조사할 거예요.', 'Research stopped. Dana will answer directly or research it again.'],
  ['notes.question.failed', { name: 'Dana' }, '질문을 조사하지 못했어요. Dana 님이 직접 답하거나 다시 조사할 거예요.', "Couldn't research the question. Dana will answer directly or research it again."],
  ['notes.question.changed', { name: 'Dana' }, '질문이 수정되어 Dana님의 에이전트가 이번 조사 결과를 올리지 않았어요. 수정된 질문으로 다시 조사할 수 있어요.', "The question was edited, so Dana's agent didn't post this research. The edited question can be researched again."],
  ['notes.question.redraft', {}, '답을 다시 조사해 달라고 했어요.', 'Asked to research the answer again.'],
  ['notes.bot.refereeOff', { dm: true }, '이 다이렉트 메시지에서는 다른 사람이 봇을 부르지 못하게 해 두어 심판을 볼 수 없어요. 다른 분의 봇에게 부탁해 주세요.', "Bot calls from others are off in this direct message, so I can't referee. Please ask someone else's bot."],
  ['notes.bot.refereeOff', { dm: false }, '이 채널에서는 다른 사람이 봇을 부르지 못하게 해 두어 심판을 볼 수 없어요. 다른 분의 봇에게 부탁해 주세요.', "Bot calls from others are off in this channel, so I can't referee. Please ask someone else's bot."],
  ['notes.flow.done', { title: '시안 정리', summary: '메인 시안을 정리했어요.', handoff: true }, '「시안 정리」 할 일을 끝냈어요.\n\n메인 시안을 정리했어요.\n\n넘길 내용은 진행 단계에서 볼 수 있어요.', 'Finished the to-do "시안 정리".\n\n메인 시안을 정리했어요.\n\nHandoff notes are in the progress stages.'],
  ['notes.flow.done', { title: '시안 정리', summary: '', handoff: false }, '「시안 정리」 할 일을 끝냈어요.', 'Finished the to-do "시안 정리".'],
  ['notes.files.count', { n: 3 }, '파일 3개', '3 files'],
  ['notes.svc.card.cancelled', {}, '⏹ 실행을 멈췄어요.', '⏹ Run stopped.'],
  ['notes.svc.card.requeued', {}, '⏸ 주인 Mac이 실행을 멈춰 다시 기다려요.', "⏸ The owner's Mac stopped the run. Waiting again."],
];

test('방 메모: ko 글은 예전 글과 같고, 번역 칸으로 영어 화면은 영어·한국어 화면은 오늘의 한국어', () => {
  for (const [key, params, koText, enText] of NOTES) {
    const n = note(key, params);
    assert.equal(n.text, koText, key);
    assert.ok(l10nMatches(n.l10n, n.text), `${key} 받는 쪽이 칸을 남김`);
    assert.equal(messageText({ body: n.text, l10n: n.l10n }, en), enText, `${key} en`);
    assert.equal(messageText({ body: n.text, l10n: n.l10n }, ko), koText, `${key} ko`);
  }
  // 조정부가 내보내는 한도 안내도 같은 모양
  assert.deepEqual(limitNote('윤답변', '김질문'), note('notes.question.limit', { name: '윤답변', asker: '김질문' }));
  // 봇 답 끝에 붙는 한 줄(답 본문에 섞여 번역 칸이 없음)은 예전 한국어
  assert.equal(koT('notes.bot.readBusy', { owner: '윤' }), '윤님의 확인을 기다리는 요청이 많아 파일을 읽지 못했어요');
  assert.equal(koT('notes.bot.readDenied', { owner: '윤' }), '윤님이 파일 읽기를 허용하지 않았어요');
});

test('할 일 끝 글(flow.mjs doneNote): 글은 doneBody 와 같고 번역 칸을 함께 내요', () => {
  const n = doneNote('시안 정리', '  메인 시안을 정리했어요.  ', true);
  assert.equal(n.text, doneBody('시안 정리', '  메인 시안을 정리했어요.  ', true));
  assert.equal(n.text, '「시안 정리」 할 일을 끝냈어요.\n\n메인 시안을 정리했어요.\n\n넘길 내용은 진행 단계에서 볼 수 있어요.');
  assert.deepEqual(n.l10n, { key: 'notes.flow.done', params: { title: '시안 정리', summary: '메인 시안을 정리했어요.', handoff: true }, lang: 'ko' });
  assert.match(readFileSync(new URL('../electron/flowRunner.mjs', import.meta.url), 'utf8'), /doneNote\(d\.title, d\.share, !!handoff\)/);
});

test('flowDoneNote: 번역 칸의 키로 나누고(넘길 내용 안내는 보는 사람 언어), 번역 칸이 없는 옛 글은 한국어 본문으로', () => {
  const n = doneNote('시안 정리', '메인 시안을 정리했어요.', true);
  assert.deepEqual(flowDoneNote(n.text, n.l10n), { title: '시안 정리', summary: '메인 시안을 정리했어요.\n\n넘길 내용은 진행 단계에서 볼 수 있어요.' });
  setLocale('en');
  try {
    assert.deepEqual(flowDoneNote(n.text, n.l10n), { title: '시안 정리', summary: '메인 시안을 정리했어요.\n\nHandoff notes are in the progress stages.' });
    // 본문이 한국어 모양이 아니어도 키로 알아봐요
    assert.deepEqual(flowDoneNote('anything', { key: 'notes.flow.done', params: { title: 'T', summary: '' } }), { title: 'T', summary: '' });
    // 옛 글(번역 칸 없음)
    assert.deepEqual(flowDoneNote('「시안 정리」 할 일을 끝냈어요.\n\n요약'), { title: '시안 정리', summary: '요약' });
    assert.equal(flowDoneNote('그냥 글', { key: 'notes.question.redraft', params: {} }), null);
  } finally { setLocale(original); }
  // 방 화면이 번역 칸을 넘겨요
  assert.match(readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8'), /flowDoneNote\(m\.body, m\.l10n\)/);
});

test('질문 한도 안내(isLimitNote): 번역 칸의 키로, 옛 글은 한국어 머리말로 알아봐요', () => {
  const now = new Date().toISOString();
  const q = { id: 5, kind: 'question', authorId: 2, targetUserId: 1, targetName: '윤답변', createdAt: now, meta: {} };
  const members = [{ userId: 1, name: '윤답변', ai: 'claude', aiStatus: 'online', aiFromId: 0 }];
  const stateWith = (limit) => questionStates([q, { id: 6, kind: 'ai_note', authorId: 1, createdAt: now, meta: { error: true, replyTo: 5 }, ...limit }], members, new Map(), new Set()).get(5)?.map((s) => s.state).join();
  const n = limitNote('윤답변', '김질문');
  assert.equal(stateWith({ body: n.text, l10n: n.l10n }), 'limited');
  assert.equal(stateWith({ body: 'Too many questions', l10n: n.l10n }), 'limited');
  assert.equal(stateWith({ body: n.text }), 'limited'); // 옛 글
  assert.notEqual(stateWith({ body: 'Too many questions' }), 'limited');
});

test('파일만 보낸 글: 둘 이상이면 "파일 N개"와 번역 칸을 함께 잠그고, 화면은 키로(옛 글은 본문으로) 숨겨요', async () => {
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('서버 없음'); } });
  vault.open({ userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  vault.roomKeys.set(7, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(7, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  const content = new Content({ vault, api: async () => ({ members: [] }) });
  for (const id of ['f1', 'f2']) content.files.set(id, { roomId: 7, name: `${id}.png`, mime: 'image/png', size: 3, key: e2ee.newKey() });
  const two = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '', files: ['f1', 'f2'] });
  const one = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '', files: ['f1'] });
  const row = (body) => ({ id: 9, roomId: 7, kind: 'chat', authorId: 1, authorName: 'Dana', keyVersion: 1, body, meta: { files: [{ id: 'f1' }, { id: 'f2' }] }, createdAt: '2026-12-08T01:00:00Z' });
  const opened = content.openMessage(row(two.body));
  assert.equal(opened.body, '파일 2개');
  assert.deepEqual(opened.l10n, { key: 'notes.files.count', params: { n: 2 }, lang: 'ko' });
  assert.equal(messageText(opened, en), '2 files');
  const single = content.openMessage(row(one.body));
  assert.equal(single.body, 'f1.png');
  assert.equal(single.l10n, undefined);
  // 글을 함께 쓰면 번역 칸 없이 그 글
  const withText = content.openMessage(row((await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '봐 주세요', files: ['f1', 'f2'] })).body));
  assert.equal(withText.l10n, undefined);
  for (const file of ['../src/components/Message.jsx', '../../mobile/src/ui/Message.jsx']) {
    assert.match(readFileSync(new URL(file, import.meta.url), 'utf8'), /m\.l10n\?\.key === 'notes\.files\.count' \|\| \/\^파일 \\d\+개\$\/\.test\(m\.body\)/, file);
  }
});

test('줄 선 요청 안내: 지금 도는 일의 종류(activity.why)로 고르고 일 이름 글을 읽지 않아요', () => {
  setLocale('en');
  try {
    assert.equal(queueNote({}, 'question'), 'Sends when the current task finishes (researching a question).');
    assert.equal(queueNote({}, ''), 'Sends when the current task finishes.');
  } finally { setLocale(original); }
  const orch = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  assert.match(orch, /why = questionId \? 'question' : ''/);
  assert.match(orch, /why: 'summary'/);
  assert.match(orch, /why: 'polish'/);
  assert.match(readFileSync(new URL('../electron/flowRunner.mjs', import.meta.url), 'utf8'), /why: 'flow'/);
});

test('서비스 봇 core 글(serviceBotText): 값은 사전(bots.*)에서 읽을 때 이 기기의 지금 언어로 그려요', () => {
  assert.equal(failText('secret_withheld'), '결과에 비밀값처럼 보이는 것이 있어 올리지 않았어요.');
  assert.equal(failText('zzz'), failText('run_error'));
  assert.equal(CONN_STATUS.admin.label, '관리자 승인 대기');
  assert.equal(CONN_STATUS.admin.tone, 'warn');
  assert.equal(EXT_ACT_DONE.ignore, '무시했어요.');
  assert.equal(extActLoop(), '이어서 실행해요.');
  assert.equal(extAskTitle({}), '외부 사람 님이 ‘서비스 봇’을 불렀어요');
  assert.equal(extAskTitle({ botName: '릴리스 봇', reason: 'loop' }), '‘릴리스 봇’이 같은 곳에서 너무 자주 불려 멈췄어요');
  assert.equal(extReplyText({ extReply: 'sent' }), '원본에 답함');
  // 저장하지 않는 글이라 앱 언어를 따라요(실패 까닭은 코드로 저장하고 화면이 다시 그려요)
  setLocale('en');
  try { assert.equal(failText('empty'), 'The bot sent an empty reply.'); } finally { setLocale(original); }
});

test('내 차례 제목·흐름 질문 글·MCP 입력 요청: 번역 칸·서버 이름으로 보는 사람 언어로 그려요', async () => {
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('서버 없음'); } });
  vault.open({ userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  vault.roomKeys.set(7, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(7, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  const content = new Content({ vault, api: async () => ({ members: [] }) });
  const n = note('notes.question.stopped', { name: 'Dana' });
  const body = e2ee.encryptText(vault.roomKey(7, 1), JSON.stringify({ by: 1, mid: 'q-1', rev: 0, text: n.text, l10n: n.l10n }), { roomId: 7, kind: 'msg.question', keyVersion: 1 });
  const out = content.open('GET', '/api/my-turn', { questions: [{ id: 3, messageId: 3, roomId: 7, kind: 'question', authorId: 1, keyVersion: 1, body }] });
  assert.equal(out.questions[0].title, n.text);
  assert.deepEqual(out.questions[0].l10n, n.l10n);
  assert.equal(messageText({ body: out.questions[0].title, l10n: out.questions[0].l10n }, en), 'Research stopped. Dana will answer directly or research it again.');
  const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(src('../src/dialogs/MyTurnDialog.jsx'), /const itemTitle = \(item\) => plainPreview\(item\.l10n \? messageText\(/);
  assert.doesNotMatch(src('../src/dialogs/MyTurnDialog.jsx'), /plainPreview\(item\.title\)/);
  assert.match(src('../src/components/FlowPanel.jsx'), /\{lockedText\(m\) \|\| messageText\(m, t\)\}/);
  // MCP 입력 요청: 메인이 한국어로 지은 tool 대신 서버 이름으로 그 자리에서 그려요
  assert.match(src('../src/dialogs/ApprovalDialog.jsx'), /export const toolLabel = \(x\) => \(x\?\.form && x\?\.server \? tNow\('desktop\.notify\.formTool', \{ server: x\.server \}\)/);
  assert.equal((src('../src/components/AiParts.jsx').match(/toolLabel\((p|req)\)/g) || []).length, 4); // 카드 3곳 + 승인 칸으로 올라간 말풍선 한 줄
  assert.match(src('../src/lib/aiParts.js'), /\.\.\.\(a\.form \? \{ form: true, server: a\.server \|\| '' \} : \{\}\)/);
  assert.match(src('../../mobile/src/ui/Approvals.jsx'), /a\.kind === 'form' && a\.server \? t\('desktop\.notify\.formTool', \{ server: a\.server \}\)/);
  assert.equal(en('desktop.notify.formTool', { server: 'linear' }), 'linear input request');
});

test('멈춘 할 일의 까닭(flow.held): 코드로 두고 보는 사람 언어로, 옛 한국어 값은 그대로', async () => {
  const { heldText, heldStopped } = await import('../src/lib/flow.js');
  assert.equal(heldText('@timeout'), '20분이 넘게 걸려 멈췄어요.');
  assert.equal(heldText('옛 까닭'), '옛 까닭');
  assert.equal(heldText('@nope'), '@nope');
  assert.ok(heldStopped('@stopped') && heldStopped('멈췄어요.') && !heldStopped('@timeout'));
  setLocale('en');
  try {
    assert.equal(heldText('@askFailed'), "The agent of the person asked couldn't research the question.");
    assert.equal(heldText('@timeout'), 'Stopped after taking more than 20 minutes.');
  } finally { setLocale(original); }
  // 알림 한 줄: ko 는 예전 글(「제목」 + retryHint)과 같아요
  assert.equal(koT('notes.local.flow.retry', { title: '시안 정리', why: koT('notes.local.flow.held.fails') }), '「시안 정리」 할 일을 두 번 연달아 끝내지 못했어요. [시작]을 누르면 다시 해요.');
  const src = readFileSync(new URL('../electron/flowRunner.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /this\.hold\([^)]*'[가-힣]/);
  assert.match(readFileSync(new URL('../src/components/FlowPanel.jsx', import.meta.url), 'utf8'), /heldStopped\(held\) \? t\('flow\.panel\.task\.paused'\) : t\('flow\.panel\.task\.pausedWith', \{ held: heldText\(held\) \}\)/);
});
