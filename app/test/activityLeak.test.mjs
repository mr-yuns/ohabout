// AI 가 투표·사다리를 제안하며 붙이는 ```ohabout-activity 블록(JSON)이 어느 경로로도 대화·화면에 날것으로 남지 않는지 봅니다.
// 두 겹: (보내는 쪽) AI 글이 서버로 가기 전의 본문, (보이는 쪽) 마크다운 렌더·한 줄 미리보기·알림·복사·내보내기.
// 공통 함수는 core/activityRequest.mjs(activityBlocks·activityForPost·activityPlainText·withoutActivity) 하나입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readKoSource } from './koSource.mjs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import './support/flowHarness.mjs';
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content, KIND } from '../electron/content.mjs';
import {
  ACTIVITY_ELSEWHERE_NOTE, ACTIVITY_UNREADABLE_NOTE, activityBlocks, activityForPost, activityPlainText, parseActivityDraft, withoutActivity,
} from '../core/activityRequest.mjs';
import { messagePreview, notificationLine, notificationToast, plainPreview } from '../core/notificationPreview.mjs';
import { parseAnswer } from '../electron/draft.mjs';
import { parseWork } from '../electron/flow.mjs';
import { validateRewriteResult } from '../electron/rewrite.mjs';
import { chatMarkdown } from '../electron/exportChat.mjs';
import { decisionsMarkdown } from '../src/lib/exportDecisions.js';
import { summaryLine, NO_ACTIVITY_RULE, ACTIVITY_RULE, HOME_ACTIVITY_RULE, SYSTEM_RULES } from '../electron/prompts.mjs';
import { shouldTellMain } from '../electron/notifyRules.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');

const poll = { kind: 'poll', question: '점심 메뉴', options: ['국밥', '피자'] };
const ladder = { kind: 'ladder', title: '커피쓰기', players: ['가', '나'], results: ['커피쓰기', '통과'] };
const fenced = (value, open = '```ohabout-activity', close = '```') => `${open}\n${JSON.stringify(value)}\n${close}`;
// 날것의 블록·JSON 이 남았는지: 블록 표지, JSON 의 kind 키, 선택지 배열
const RAW = /ohabout[-_ ]?activity|"kind"\s*:|"options"\s*:|"players"\s*:/i;
const noRaw = (text, where) => assert.doesNotMatch(String(text), RAW, `${where}: ${text}`);

// AI 가 규칙과 조금 다르게 쓴 모양들. 모두 블록 하나로 읽혀야 합니다.
const VARIANTS = {
  기본: `투표를 준비했어요.\n\n${fenced(poll)}`,
  json앞: `투표를 준비했어요.\n${fenced(poll, '```json ohabout-activity')}`,
  json뒤: `투표를 준비했어요.\n${fenced(poll, '```ohabout-activity json')}`,
  대문자밑줄: `투표를 준비했어요.\n${fenced(poll, '```OHABOUT_ACTIVITY')}`,
  앞공백: `투표를 준비했어요.\n   ${fenced(poll, '```ohabout-activity', '   ```')}`,
  물결: `투표를 준비했어요.\n${fenced(poll, '~~~ohabout-activity', '~~~')}`,
  한줄: `투표를 준비했어요.\n\`\`\`ohabout-activity ${JSON.stringify(poll)}\`\`\``,
  닫는줄붙음: `투표를 준비했어요.\n\`\`\`ohabout-activity\n${JSON.stringify(poll)}\`\`\``,
  울타리네개: `투표를 준비했어요.\n${fenced(poll, '````ohabout-activity', '````')}`,
};

// 첫 시험보다 먼저 준비해요: 시험 사이에서 기다리면 앞의 시험이 끝난 것을 파일의 끝으로 볼 때가 있어요
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-md-activity-'));
const out = path.join(dir, 'md.mjs');
await build({ entryPoints: [new URL('../src/lib/markdown.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const { Markdown } = await import(pathToFileURL(out).href);
fs.rmSync(dir, { recursive: true, force: true });
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

test('블록 찾기: 언어 표시·대소문자·밑줄·앞 공백·~~~·한 줄·닫는 줄 붙음 변형을 모두 하나의 제안으로 읽는다', () => {
  for (const [name, text] of Object.entries(VARIANTS)) {
    const found = parseActivityDraft(text);
    assert.equal(found?.kind, 'poll', name);
    assert.deepEqual(found.draft, { question: '점심 메뉴', options: ['국밥', '피자'] }, name);
    assert.equal(found.text, '투표를 준비했어요.', name);
    noRaw(activityPlainText(text), name);
    assert.match(activityPlainText(text), /\[투표 제안\]/, name);
    noRaw(withoutActivity(text), name);
  }
  // 블록 표지는 줄 맨 앞에서만 봅니다(문장 안에서 이름을 말한 것은 그대로).
  assert.deepEqual(activityBlocks('설정 이름은 ohabout-activity 예요.'), []);
});

test('깨진 블록·닫히지 않은 블록·여러 블록은 제안으로 쓰지 않고, 어느 경우든 블록은 남기지 않는다', () => {
  const broken = '투표예요.\n```ohabout-activity\n{"kind":"poll","question":"점심",}\n```';
  const open = '투표예요.\n```ohabout-activity\n{"kind":"ladder","title":"커피"';
  const many = `둘 다 준비했어요.\n${fenced(poll)}\n중간 글\n${fenced(ladder)}\n끝 글`;
  for (const text of [broken, open, many]) {
    const found = parseActivityDraft(text);
    assert.equal(found.kind, null);
    assert.equal(found.invalid, true);
    noRaw(found.text, 'parse');
    noRaw(activityPlainText(text), 'plain');
  }
  assert.equal(parseActivityDraft(many).text, '둘 다 준비했어요.\n\n중간 글\n\n끝 글');
  assert.equal(activityPlainText(open), '투표예요.\n\n[사다리 제안]');
  assert.equal(activityPlainText(many), '둘 다 준비했어요.\n\n[투표 제안]\n\n중간 글\n\n[사다리 제안]\n\n끝 글');
  assert.equal(activityPlainText('```ohabout-activity\n{"oops"}\n```'), '[투표·사다리 제안]');
});

test('보내기 공통 함수: 올릴 수 있는 곳은 규칙대로의 블록 하나로, 올릴 수 없는 곳은 블록을 빼고 짧게 안내한다', () => {
  const allowed = activityForPost(VARIANTS.json앞, { allow: true });
  assert.equal(allowed.text, `투표를 준비했어요.\n\n${fenced(poll)}`);
  assert.equal(allowed.proposal.kind, 'poll');
  const denied = activityForPost(VARIANTS.한줄);
  assert.equal(denied.text, `투표를 준비했어요.\n\n${ACTIVITY_ELSEWHERE_NOTE}`);
  assert.equal(denied.dropped, true);
  const broken = activityForPost('```ohabout-activity\n{"kind":"poll"}', { allow: true });
  assert.equal(broken.text, ACTIVITY_UNREADABLE_NOTE);
  assert.equal(activityForPost('그냥 글').text, '그냥 글');
  assert.equal(activityForPost(VARIANTS.기본, { note: false }).text, '투표를 준비했어요.');
});

test('한 줄 미리보기(대화 목록·고정 글·찾기·내 차례)·알림 줄·앱 안 알림·메인 알림 판단에 JSON 대신 "투표 제안"이 보인다', () => {
  for (const [name, text] of Object.entries(VARIANTS)) {
    noRaw(plainPreview(text), name);
    assert.match(notificationLine(text), /^투표를 준비했어요\. \[투표 제안\]$/, name);
  }
  const message = { kind: 'chat', authorIsAi: true, body: VARIANTS.기본 };
  assert.equal(messagePreview(message), '투표를 준비했어요. [투표 제안]');
  assert.equal(messagePreview({ kind: 'chat', body: fenced(ladder) }), '[사다리 제안]');
  noRaw(notificationToast('새 메시지', { roomTitle: '점심', body: VARIANTS.물결 }), 'toast');
  // 앞부분만 잘라 보낸 글(대화 목록의 마지막 글처럼 90자에서 자름)도 닫히지 않은 블록으로 읽어 가립니다.
  noRaw(plainPreview(VARIANTS.기본.slice(0, 40)), 'cut');
  const tell = shouldTellMain({ id: 9, kind: 'chat', authorId: 2, authorName: '가', authorIsAi: true, body: VARIANTS.json뒤 }, { id: 3, title: '방', joined: true }, { id: 1, name: '나' }, []);
  if (tell) noRaw(tell.body, 'shouldTellMain');
});

// 마크다운(lib/markdown.jsx)을 한 파일로 묶어 서버 쪽 렌더로 봅니다(markdownParagraph.test.mjs 와 같은 방식).
const render = (text, props = {}) => renderToStaticMarkup(React.createElement(Markdown, { text, ...props }));

test('마크다운 안전망: 본문에 블록이 남아도 코드 블록 대신 "투표 제안 · 질문" 같은 짧은 표시로 그린다(쓰는 중·깨짐·여러 개 포함)', () => {
  for (const [name, text] of Object.entries(VARIANTS)) {
    const html = render(text);
    noRaw(html, name);
    assert.match(html, /<div class="md-activity" role="note">투표 제안 · 점심 메뉴<\/div>/, name);
    assert.doesNotMatch(html, /code-wrap/, name);
  }
  // AI 가 답을 쓰는 중(닫히지 않은 블록): 종류만 보입니다.
  const live = render('사다리를 만들게요.\n```ohabout-activity\n{"kind":"ladder","title":"커', { streaming: true });
  noRaw(live, 'streaming');
  assert.match(live, /md-activity[^>]*>사다리 제안</);
  const many = render(`둘 다\n${fenced(poll)}\n${fenced(ladder)}`, { conversation: true });
  noRaw(many, 'many');
  assert.equal((many.match(/md-activity/g) || []).length, 2);
  // 다른 코드 블록 안에 든 블록은 그 코드 안의 한 줄로만
  const nested = render('```text\n예시\n```ohabout-activity\n{"kind":"poll"}\n```\n```');
  noRaw(nested, 'nested');
  // 블록이 없는 일반 코드 블록은 그대로
  assert.match(render('```json\n{"a":1}\n```'), /code-wrap/);
});

test('질문 조사 답(공유용 답·상세 메모·검토 카드·자동 공유의 원본)에는 블록이 남지 않고, 공유 부분이면 안내를 남긴다', () => {
  const raw = `[제목] 점심 투표\n[공유] 점심 메뉴를 정해야 해요.\n${fenced(poll)}\n[조사한 곳] 없음\n[메모] 상세\n${fenced(ladder, '```json ohabout-activity')}`;
  const parsed = parseAnswer(raw);
  noRaw(parsed.share, 'share');
  noRaw(parsed.memo, 'memo');
  assert.equal(parsed.share, `점심 메뉴를 정해야 해요.\n\n${ACTIVITY_ELSEWHERE_NOTE}`);
  assert.equal(parsed.formatOk, true);
  // 형식이 깨져 앞부분만 제안할 때도
  const loose = parseAnswer(`답이에요.\n${fenced(poll)}`);
  noRaw(loose.share, 'loose share');
  noRaw(loose.memo, 'loose memo');
});

test('작업 흐름의 결과·넘길 내용·메모, 문장 다듬기 결과, AI 에게 넘기는 방의 글 한 줄에도 블록이 남지 않는다', () => {
  const work = parseWork(`[상태] 완료\n[결과] 끝냈어요.\n${fenced(poll)}\n[넘길 내용] 다음 단계\n${fenced(ladder)}\n[메모] 없음`);
  for (const key of ['share', 'handoff', 'memo']) noRaw(work[key], key);
  assert.equal(work.share, '끝냈어요.');
  noRaw(validateRewriteResult('점심 정해요', `점심을 정해 봐요.\n${fenced(poll)}`), 'rewrite');
  assert.equal(validateRewriteResult('점심 정해요', `점심을 정해 봐요.\n${fenced(poll)}`), '점심을 정해 봐요.');
  assert.throws(() => validateRewriteResult('점심 정해요', fenced(poll)), /다듬지 못했어요/);
  const line = summaryLine({ kind: 'chat', authorName: '가', authorIsAi: true, createdAt: '2026-11-29T01:00:00Z', body: VARIANTS.기본 });
  noRaw(line, 'summaryLine');
  assert.match(line, /\[투표 제안\]/);
});

test('내보내기(내 AI 대화·판정 기록)에는 JSON 대신 "[투표 제안]"으로 적힌다', () => {
  const md = chatMarkdown([{ type: 'me', text: '투표 만들어 줘', at: '2026-11-29T01:00:00Z' }, { type: 'ai', text: VARIANTS.json뒤, at: '2026-11-29T01:00:01Z' }], { title: '점심', ai: 'claude' });
  noRaw(md, 'chatMarkdown');
  assert.match(md, /\[투표 제안\]/);
  const decisions = decisionsMarkdown({ room: { title: '방' }, decisions: [{ title: '점심', outcome: 'approve', decisionKind: 'tech', decidedByName: '가', createdAt: '2026-11-29T01:00:00Z',
    question: { authorName: '나', body: '정해 주세요', createdAt: '2026-11-29T00:00:00Z' }, answer: { authorName: '가', authorIsAi: true, body: VARIANTS.기본, createdAt: '2026-11-29T00:30:00Z' } }] });
  noRaw(decisions, 'decisionsMarkdown');
});

test('프롬프트: 블록 규칙은 올릴 수 있는 경로에만, 질문 조사·판정·흐름·요약 공통 규칙은 "쓰지 않음", 홈 대화는 채널에서 만드는 길을 안내', () => {
  assert.ok(!SYSTEM_RULES.includes(ACTIVITY_RULE));
  assert.ok(SYSTEM_RULES.includes(NO_ACTIVITY_RULE));
  assert.match(NO_ACTIVITY_RULE, /따로 오지 않았으면 ohabout-activity 코드 블록이나 투표·사다리 JSON을 쓰지 않습니다/);
  assert.match(NO_ACTIVITY_RULE, /@로 봇을 부르거나 그 채널의 작업 공간에서 부탁하면/);
  assert.match(HOME_ACTIVITY_RULE, /채널에 속하지 않아 여기서 바로 만들 수 없습니다/);
});

// ---------- 보내는 쪽: 서버로 가는 본문

function vaultWith(roomId) {
  const pair = e2ee.generateKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('서버 없음'); } });
  vault.open({ userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() });
  vault.roomKeys.set(roomId, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(roomId, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  return vault;
}

test('내용 계층(마지막 안전망): AI 답·메모·질문은 블록을 빼고 안내, 채널 AI 글(chat)은 규칙대로의 블록 하나, 사람 글은 그대로 잠근다', async () => {
  const vault = vaultWith(7);
  const content = new Content({ vault, api: async () => ({}) });
  const key = (await vault.currentRoomKey(7)).key;
  const open = (sealed, kind) => JSON.parse(e2ee.decryptText(key, sealed.body, { roomId: 7, kind: KIND.message(kind), keyVersion: sealed.keyVersion })).text;
  for (const kind of ['ai_draft', 'ai_note', 'question']) {
    const sealed = await content.seal('POST', '/api/rooms/7/messages', { kind, asAi: true, body: VARIANTS.json앞, ...(kind === 'question' ? { targetUserId: 2 } : {}), ...(kind === 'ai_draft' ? { parentId: 3 } : {}) });
    const text = open(sealed, kind);
    noRaw(text, kind);
    assert.equal(text, `투표를 준비했어요.\n\n${ACTIVITY_ELSEWHERE_NOTE}`, kind);
  }
  const chat = open(await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', asAi: true, body: VARIANTS.물결 }), 'chat');
  assert.equal(chat, `투표를 준비했어요.\n\n${fenced(poll)}`);
  const broken = open(await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', asAi: true, body: '답\n```ohabout-activity\n{"kind":"poll"' }), 'chat');
  assert.equal(broken, `답\n\n${ACTIVITY_UNREADABLE_NOTE}`);
  // 사람이 직접 쓴 글은 바꾸지 않습니다(화면이 미리보기로 보임).
  assert.equal(open(await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: VARIANTS.물결 }), 'chat'), VARIANTS.물결);
});

function mention({ room = {}, original = {}, review = false, text }) {
  const calls = [];
  let prompt = '';
  const o = Object.create(Orchestrator.prototype);
  Object.assign(o, { me: { id: 7, name: '나' }, deviceId: 'device-a', roomAi: new Map([[3, 'codex']]), mentionReady: new Set(['codex']), mentionJobs: new Set(),
    slots: { run: fn => fn() }, limiter: { take: () => ({ ok: true }) } });
  o.conn = { connected: true, api: async (method, apiPath, body) => {
    calls.push([method, apiPath, body]);
    if (apiPath.startsWith('/api/rooms/3/ai-consents?provider=')) return { authors: [2, 5, 7, 8, 9], callers: [2, 5, 7, 8, 9] };
    if (apiPath.endsWith('/ai-mention-claim')) return { revision: 4 };
    if (apiPath.endsWith('/messages/11')) return { message: { id: 11, roomId: 3, authorId: 7, authorName: '나', kind: 'chat', bodyRev: 4, body: '@나님의 AI 투표 만들어 줘', meta: { aiMentions: [7] }, ...original } };
    if (method === 'GET' && apiPath === '/api/rooms/3') return { room: { id: 3, title: '테스트 방', ...room }, me: { ai: 'codex' }, members: [{ userId: 7, name: '나', ai: 'codex' }], messages: [] };
    return { messages: [{ id: 12 }] };
  } };
  o.roomGuard = () => () => true;
  o.notReadyReason = () => ''; o.notReadyWhy = () => null;
  o.reviewFirst = () => review;
  o.runAi = async (_room, value) => { prompt = value; return { text }; };
  const asked = [];
  o.askApproval = async (req) => { asked.push(req); return 'once'; };
  o.enqueue = async (_room, _label, job) => job(new AbortController().signal);
  return { o, calls, asked, prompt: () => prompt };
}
const posts = calls => calls.filter(([method, apiPath]) => method === 'POST' && apiPath.endsWith('/messages')).map(([, , body]) => body);

test('채널 AI 호출: 다이렉트 메시지는 블록 규칙 없이 부르고 블록이 와도 빼고 안내한다(스레드·채널은 미리보기 블록 하나)', async () => {
  const dm = mention({ room: { dm: { userId: 2 } }, text: VARIANTS.json앞 });
  await dm.o.answerMention(3, 11);
  assert.ok(dm.prompt().includes(NO_ACTIVITY_RULE) && !dm.prompt().includes(ACTIVITY_RULE));
  const [dmPost] = posts(dm.calls);
  assert.equal(dmPost.body, `투표를 준비했어요.\n\n${ACTIVITY_ELSEWHERE_NOTE}`);
  assert.equal(dmPost.poll, undefined);

  // 변형 모양(```json ohabout-activity)은 규칙대로의 블록 하나로 바꿔 미리보기로 남깁니다.
  const thread = mention({ original: { threadId: 9 }, text: VARIANTS.json앞 });
  await thread.o.answerMention(3, 11);
  assert.equal(posts(thread.calls)[0].body, `투표를 준비했어요.\n\n${fenced(poll)}`);

  // 깨진 블록은 빼고 다시 부탁하라고 안내합니다.
  const broken = mention({ text: '투표예요.\n```ohabout-activity\n{"kind":"poll","question":' });
  await broken.o.answerMention(3, 11);
  assert.equal(posts(broken.calls)[0].body, `투표예요.\n\n${ACTIVITY_UNREADABLE_NOTE}`);

  // 공유 전 확인 창에는 JSON 대신 짧은 표시가 보입니다.
  const review = mention({ review: true, text: VARIANTS.기본 });
  await review.o.answerMention(3, 11);
  noRaw(review.asked[0].detail, 'approval detail');
  assert.match(review.asked[0].detail, /\[투표 제안\]/);
});

test('질문에 붙는 답(조사 답·검토 카드에서 고친 답·맡긴 일의 답)은 서버로 보내기 직전에도 블록을 뺀다', async () => {
  const calls = [];
  const o = Object.create(Orchestrator.prototype);
  o.roomGuard = () => () => true;
  o.conn = { api: async (method, apiPath, body) => {
    calls.push([method, apiPath, body]);
    if (method === 'GET') return { message: { id: 5, kind: 'question', body: '점심?', bodyRev: 0, meta: {} } };
    return { messages: [{ id: 6, kind: 'ai_draft', body: body.body }] };
  } };
  await o.postDraft(3, { questionId: 5, questionRev: 0, questionText: '점심?', share: VARIANTS.한줄, title: '점심', sources: '', clientId: 'a-1' });
  const [body] = posts(calls);
  noRaw(body.body, 'postDraft');
  assert.equal(body.body, `투표를 준비했어요.\n\n${ACTIVITY_ELSEWHERE_NOTE}`);
});

test('내 AI 답 공유(대화에 공유·질문으로 보내기)는 AI 메모·질문으로 올라가 블록을 빼고 안내한다', async () => {
  const calls = [];
  const o = Object.create(Orchestrator.prototype);
  o.conn = { api: async (method, apiPath, body) => { calls.push([method, apiPath, body]); return {}; } };
  await o.share(3, VARIANTS.기본);
  await o.share(3, VARIANTS.물결, { questionTo: 2 });
  for (const body of posts(calls)) {
    noRaw(body.body, body.kind);
    assert.equal(body.body, `투표를 준비했어요.\n\n${ACTIVITY_ELSEWHERE_NOTE}`);
  }
});

test('놓친 내용 요약의 기록 글에는 블록이 남지 않는다', async () => {
  const logs = [];
  const o = Object.create(Orchestrator.prototype);
  Object.assign(o, { me: { id: 7, name: '나' } });
  o.notReadyReason = () => ''; o.notReadyWhy = () => null;
  o.roomGuard = () => () => true;
  o.conn = { api: async (_m, p) => p.endsWith('/ai-consents?provider=claude') ? { authors: [2], callers: [7] } : ({ me: { ai: 'claude' }, room: { title: '방' }, messages: [{ id: 1, kind: 'chat', authorId: 2, authorName: '가', body: '점심 정해요', createdAt: new Date().toISOString() }], hasNewer: false, hasMore: false }) };
  o.logs = { appendLog: (_room, entry) => { logs.push(entry); return entry; }, readLog: () => logs };
  o.emit = () => true;
  o.runAi = async () => ({ text: `요약이에요.\n${fenced(poll)}` });
  const jobs = [];
  o.enqueue = (_room, _label, job) => { jobs.push(job(new AbortController().signal)); return Promise.resolve(); };
  await o.summarize(3, 0);
  await Promise.all(jobs);
  const ai = logs.filter(entry => entry.type === 'ai');
  assert.equal(ai.length, 1);
  for (const entry of ai) noRaw(entry.text, 'summary');
});

// ---------- 보이는 쪽: 화면 부품(소스에서 쓰는 함수 확인)

test('화면: 메시지 인용·답장 머리·복사·고른 글·대화 목록 마지막 글·작업 공간 복사/공유·넘겨받은 결과 공유가 블록을 짧은 표시로 바꿔 쓴다', () => {
  const read = (rel) => readKoSource(new URL(`../${rel}`, import.meta.url), 'utf8');
  const message = read('src/components/Message.jsx');
  assert.match(message, /const snippet = \(text, t, n = 80\) => plainPreview\(activityPlainText\(/);
  assert.match(message, /const copy = \(\) => runCopy\(activityPreview \? activityPlainText\(m\.body, t\) : messageText\(m, t\)\)/);
  // 제안을 읽지 못한 블록은 본문 그대로 그려 마크다운이 짧은 표시로 바꿉니다(블록만 빼고 아무것도 안 보이게 하지 않음).
  assert.match(message, /const activityShown = activityPreview\?\.kind \? activityPreview : null;/);
  assert.match(read('src/components/Composer.jsx'), /body:activityPlainText\(String\(message\.body/);
  assert.match(read('src/components/Room.jsx'), /body: activityPlainText\(String\(m\.body/);
  // 실시간 새 글의 마지막 글은 lib/roomItems.js liveLast 가 만들어요(Task 3.2: 받아 온 목록과 같은 모양).
  assert.match(read('src/lib/roomListEvents.js'), /\? liveLast\(data\)/);
  assert.match(read('src/lib/roomItems.js'), /body: activityPlainText\(String\(data\.body\), t\)\.replace/);
  assert.match(read('src/components/Quotes.jsx'), /\{activityPlainText\(q\.text, t\)\}/);
  // 3b: 맡기기 창(AiTaskDialog)은 없앴고, 넘겨받은 결과의 [채팅에 공유] 상자도 블록 대신 짧은 표시로 채워요.
  assert.ok(!fs.existsSync(new URL('../src/components/AiTaskDialog.jsx', import.meta.url)));
  assert.match(read('src/components/HandoffParts.jsx'), /setText\(shareText\(activityPlainText\(String\(e\?\.text \|\| ''\)\)\)\)/);
  const chat = read('src/components/AiChat.jsx');
  assert.match(chat, /const plainAnswer = activityPlainText\(e\.text \|\| ''\);/);
  assert.match(chat, /runCopy\(activityPlainText\(e\.text \|\| '', t\)\)/);
  assert.match(chat, /<ShareBox initial=\{box === 'decision' \? decisionRequestDraft\(plainAnswer\) : box === 'reply' \? decisionReplyDraft\(plainAnswer\) : plainAnswer\}/);
  assert.match(chat, /initial: excerpt \? activityPlainText\(excerpt\) : plainAnswer/);
  // 홈·다이렉트 메시지처럼 초안을 열 수 없는 곳은 "대화 본문에서 만들 수 있어요"를 보입니다.
  assert.match(chat, /'\{note\} 올릴 채널의 작업 공간에서 부탁해 주세요\.'/); // 글은 사전(ko)에서 풀어 본다
  assert.match(fs.readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8'), /t\('ai\.chat\.activityElsewhere', \{ note: ACTIVITY_ELSEWHERE_NOTE \}\)/);
  assert.match(fs.readFileSync(new URL('../core/i18n/ko/ai.mjs', import.meta.url), 'utf8'), /\$\{p\.note\} 올릴 채널의 작업 공간에서 부탁해 주세요/);
});

// 2026-11 실제 AI 확인: 후보가 없는 부탁("회식 장소 투표 만들어 줘")에 AI 가 선택지를 비운 제안을 내면 버리지 않고 초안으로 읽습니다.
test('덜 정해진 제안은 초안: 투표는 질문만, 사다리는 참가자만 채우고 바로 올리지 않음', async () => {
  const { parseActivityDraft, activityMessage } = await import('../core/activityRequest.mjs');
  const fence = (o) => '정할 것이 있어요.\n\n```ohabout-activity\n' + JSON.stringify(o) + '\n```';
  const poll = parseActivityDraft(fence({ kind: 'poll', question: '금요일 회식 장소', options: [], ready: true }));
  assert.equal(poll.kind, 'poll');
  assert.equal(poll.incomplete, true);
  assert.deepEqual(poll.draft, { question: '금요일 회식 장소', options: [] });
  assert.equal(poll.ready, undefined); // 초안은 ready 가 있어도 바로 올리지 않음
  assert.equal(activityMessage('poll', poll.draft), null);
  const one = parseActivityDraft(fence({ kind: 'poll', question: '점심', options: ['김밥'] }));
  assert.deepEqual(one.draft.options, ['김밥']);
  const ladder = parseActivityDraft(fence({ kind: 'ladder', title: '커피', players: ['가', '나'], results: [] }));
  assert.equal(ladder.incomplete, true);
  assert.deepEqual(ladder.draft, { title: '커피', players: ['가', '나'], results: ['', ''] });
  assert.equal(parseActivityDraft(fence({ kind: 'poll', question: '', options: [] })).invalid, true); // 질문도 없으면 여전히 읽지 못함
  assert.equal(poll.text, '정할 것이 있어요.');
});
