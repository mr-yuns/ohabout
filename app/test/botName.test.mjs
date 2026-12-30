// 봇 이름과 화면 문구(app/core/botName.mjs).
// 모든 플랫폼(Claude·Codex·ACP 20개)이 같은 이름 규칙을 쓰고, 플랫폼마다 다른 분기가 없음을 함께 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ASK_BOT, SERVICE_BOT, TASK_LABEL, WORKSPACE, BOT_CALL_STATES, aliasProblem, askBotQuote, authorLabelOf, botCallStateText, botFailureText, botMentionNames, botMentionToken, botNameOf, callAgainOver, canCallBotAgain, canStopBotCall,
  defaultBotName, LEGACY_SERVICE_BOT, legacyBotAuthor, legacyMentionName, mentionLabelOf, nameKey, requestByLabel, senderOwner, senderSubject, withJosa,
} from '../core/botName.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { aiMentionCandidates, resolveAiMentions } from '../electron/aiMentionText.mjs';

test('기본 이름은 "○○님의 봇", 별칭이 있으면 별칭(앞뒤 공백 무시)', () => {
  assert.equal(defaultBotName('박밥'), '박밥님의 봇');
  assert.equal(botNameOf({ name: '박밥' }), '박밥님의 봇');
  assert.equal(botNameOf({ name: '박밥', botAlias: '  도우미 ' }), '도우미');
  assert.equal(botNameOf({ name: '박밥', botAlias: '   ' }), '박밥님의 봇');
  assert.equal(authorLabelOf({ authorName: '박밥', authorIsAi: true }, { botAlias: '도우미' }), '도우미');
  assert.equal(authorLabelOf({ authorName: '박밥' }, { botAlias: '도우미' }), '박밥', '사람 글은 사람 이름');
});

test('요청 표시·화면 문구 상수: "○○님의 요청", 봇에게 묻기, 작업 맡기기, 작업 공간, 서비스 봇', () => {
  assert.equal(requestByLabel('최캐롤'), '최캐롤님의 요청');
  assert.equal(requestByLabel(''), '다른 구성원님의 요청');
  assert.equal(ASK_BOT, '봇에게 묻기');
  assert.equal(TASK_LABEL, '작업 맡기기');
  assert.equal(WORKSPACE, '작업 공간');
  assert.equal(SERVICE_BOT, '서비스 봇');
});

test('다시 부르기를 받지 않은 까닭: 이 글로는 같은 것이면 ↻ 를 숨기고, 곧 달라질 수 있는 것이면 남겨요', () => {
  for (const code of ['ai_mention_unavailable', 'dm_unavailable', 'game_thread_closed', 'archived', 'no_message', 'not_found']) assert.equal(callAgainOver(code), true, code); // not_found: 앱을 켜 둔 채 이 길이 없는 서버로 되돌아감
  for (const code of ['ai_mention_not_ready', 'rate_limited', 'offline', undefined]) assert.equal(callAgainOver(code), false, String(code));
});

test('다시 부르기(↻): 내가 부른 글이고 그때만의 까닭으로 실패했을 때만, 옛 서버(기능 표시 없음)에서는 없음', () => {
  const m = (over = {}, meta = {}) => ({ id: 5, authorId: 3, ...over, meta: { aiMentions: [8], aiMentionStates: { 8: 'failed' }, ...meta } });
  const o = { meId: 3, features: { botAgain: true } };
  assert.equal(canCallBotAgain(m(), 8, o), true, '까닭을 모름');
  for (const why of ['owner_busy', 'owner_timeout']) assert.equal(canCallBotAgain(m({}, { aiMentionFailures: { 8: why } }), 8, o), true, why);
  for (const why of ['owner_declined', 'secret_withheld', 'isolation_failed', 'acp_others_off']) assert.equal(canCallBotAgain(m({}, { aiMentionFailures: { 8: why } }), 8, o), false, `${why}: 다시 불러도 같음`);
  assert.equal(canCallBotAgain(m({}, { aiMentions: [3], aiMentionStates: { 3: 'failed' }, aiMentionFailures: { 3: 'isolation_failed' } }), 3, o), true, '내 봇의 안전 실행은 내가 고칠 수 있음');
  assert.equal(canCallBotAgain(m({ authorId: 9 }), 8, o), false, '남이 부른 글');
  assert.equal(canCallBotAgain(m({ authorIsAi: true }), 8, o), false, '봇이 부른 글');
  assert.equal(canCallBotAgain(m({}, { aiMentionStates: { 8: 'declined' } }), 8, o), false);
  assert.equal(canCallBotAgain(m(), 8, { meId: 3, features: {} }), false, '옛 서버');
  assert.equal(canCallBotAgain(m(), 8, { meId: 3 }), false);
});

test('답을 멈춘 부르기의 글: 사람이 부른 것은 "답변을 멈췄어요.", 허용을 거둬 멈췄으면 까닭은 부른 사람에게만(S2B-06·08)', () => {
  assert.equal(botCallStateText('stopped'), '답변을 멈췄어요.');
  assert.equal(botCallStateText('stopped', { chain: true }), BOT_CALL_STATES.stopped);
  assert.equal(botFailureText('consent_off', { asked: true }), '보내기를 허용하지 않아 멈췄어요.');
  assert.equal(botFailureText('consent_off', { owner: { name: '박밥' } }), '답변을 멈췄어요.');
  const m = { id: 5, authorId: 3, meta: { aiMentions: [8], aiMentionStates: { 8: 'failed' }, aiMentionFailures: { 8: 'consent_off' } } };
  assert.equal(canCallBotAgain(m, 8, { meId: 3, features: { botAgain: true } }), true, '↻ 를 누르면 허용을 다시 물어요');
  const live = (state, over = {}) => ({ id: 5, authorId: 3, ...over, meta: { aiMentions: [8], aiMentionStates: { 8: state } } });
  const o = { meId: 3, features: { botStop: true } };
  assert.deepEqual(['pending', 'working', 'review', 'answered', 'stopped'].map((x) => canStopBotCall(live(x), 8, o)), [true, true, true, false, false]);
  // 공유 전 검토·주인 확인을 기다리는 것: 부른 사람만. 봇 주인(내가 부른 내 봇도)은 그 확인 카드에서 정해요
  for (const x of ['review', 'waiting']) {
    assert.equal(canStopBotCall(live(x), 8, o), true, x);
    assert.equal(canStopBotCall(live(x, { authorId: 9 }), 8, { ...o, meId: 8 }), false, `${x} 봇 주인`);
    assert.equal(canStopBotCall(live(x, { authorId: 8 }), 8, { ...o, meId: 8 }), false, `${x} 내가 부른 내 봇`);
    assert.equal(canStopBotCall(live(x, { authorId: 9 }), 8, o), false, `${x} 다른 구성원`);
    assert.equal(canStopBotCall(live(x), 8, { meId: 3, features: {} }), false, `${x} 옛 서버`);
  }
  assert.equal(canStopBotCall(live('working', { authorId: 9 }), 8, o), false, '남이 부른 남의 봇');
  assert.equal(canStopBotCall(live('working', { authorId: 9 }), 8, { ...o, meId: 8 }), true, '봇 주인');
  assert.equal(canStopBotCall(live('working', { authorIsAi: true }), 8, o), false);
});

test('조사는 받침에 맞춰 붙음(별칭은 받침이 있을 수도 없을 수도 있음)', () => {
  assert.equal(withJosa('도우미', '이가'), '도우미가');
  assert.equal(withJosa('박밥님의 봇', '이가'), '박밥님의 봇이');
  assert.equal(withJosa('작업 공간', '으로로'), '작업 공간으로');
  assert.equal(withJosa('달', '으로로'), '달로', 'ㄹ 받침은 "로"');
  assert.equal(withJosa('Helper', '을를'), 'Helper를');
  assert.equal(senderSubject('박밥님의 봇'), '박밥님의 봇이');
  assert.equal(senderSubject('박밥'), '박밥 님이');
  assert.equal(senderOwner('박밥님의 봇'), '박밥님의 봇의');
});

test('호출 표기: 새 표기(별칭·기본 이름)와 옛 앱 표기를 모두 알아보고, 주인이 옛 앱이면 옛 표기를 넣음', () => {
  assert.deepEqual(botMentionNames({ name: '박밥', botAlias: '도우미' }), ['도우미', '박밥님의 봇', '박밥님의 AI']);
  assert.equal(botMentionToken({ name: '박밥', botAlias: '도우미' }), '도우미');
  assert.equal(botMentionToken({ name: '박밥', botAlias: '도우미', botMention: false }), legacyMentionName('박밥'));
  assert.deepEqual(mentionLabelOf({ name: '박밥', botAlias: '도우미' }, { bot: true }), { name: '도우미', tail: '박밥님의 봇' });
  assert.deepEqual(mentionLabelOf({ name: '박밥' }), { name: '박밥', tail: '' });
  // 옛 서비스 봇(예전 토큰 봇)은 없앴고, 그 봇이 쓴 옛 글(서버의 authorBot)만 "옛 서비스 봇"으로 보여요
  assert.equal(LEGACY_SERVICE_BOT, '옛 서비스 봇');
  assert.equal(legacyBotAuthor({ authorBot: true }), true);
  assert.equal(legacyBotAuthor({ authorName: '박밥', authorIsAi: true }), false);
  assert.equal(legacyBotAuthor(null), false);
});

test('별칭 검사: 글자 수·@·전체 멘션·"님의 봇" 꼬리는 받지 않고, 겹침 비교는 정규화(NFKC·공백·대소문자)', () => {
  assert.equal(aliasProblem(''), '');
  assert.equal(aliasProblem('도우미'), '');
  assert.match(aliasProblem('가'.repeat(21)), /20자까지/);
  assert.match(aliasProblem('@도우미'), /사용할 수 없는 별칭/);
  assert.match(aliasProblem('전체'), /사용할 수 없는 별칭/);
  assert.match(aliasProblem('Everyone'), /사용할 수 없는 별칭/); // 모두를 부르는 말(lib/mentions.js)
  assert.match(aliasProblem('박밥님의 봇'), /님의 봇/);
  assert.equal(nameKey(' Do Umi '), nameKey('doumi'));
});

test('[봇에게 묻기] 스레드 인용 블록: 글쓴이와 본문을 "> " 줄로, 길면 600자에서 줄임', () => {
  assert.equal(askBotQuote('박밥', '첫 줄\n둘째 줄'), '> 박밥:\n> 첫 줄\n> 둘째 줄\n');
  assert.ok(askBotQuote('박밥', '가'.repeat(700)).includes('…'));
});

test('모든 대화 플랫폼(Claude·Codex·ACP)이 같은 이름·같은 호출 규칙(플랫폼 전용 분기 없음)', () => {
  assert.ok(CHAT_PLATFORM_IDS.length >= 22);
  for (const ai of CHAT_PLATFORM_IDS) {
    const members = [{ userId: 1, name: '나', ai: 'claude', aiMentionStatus: 'online' }, { userId: 2, name: '박밥', ai, aiMentionStatus: 'online', botAlias: '도우미' }];
    const [cand] = aiMentionCandidates(members, '도우', 1);
    assert.equal(cand?.userId, 2, ai);
    assert.equal(cand.mentionName, '도우미', ai);
    const r = resolveAiMentions('@도우미 요약해 줘', members, []);
    assert.deepEqual(r, { ids: [2], question: '요약해 줘', error: '' }, ai);
    assert.equal(botNameOf(members[1]), '도우미', ai);
  }
  const src = readFileSync(new URL('../core/botName.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /claude|codex|kiro|gemini/i, '이름 규칙에 플랫폼 이름이 없음');
});

test('대화 목록 미리보기·답장 머리: 봇 글은 서버가 실은 별칭(authorBotAlias)이나 구성원 줄의 별칭으로', async () => {
  const { lastPreview } = await import('../src/lib/roomItems.js');
  assert.equal(lastPreview({ authorName: '박밥', authorIsAi: true, authorBotAlias: '도우미', body: '정리했어요' }), '도우미: 정리했어요');
  assert.equal(lastPreview({ authorName: '박밥', authorIsAi: true, body: '정리했어요' }), '박밥님의 봇: 정리했어요');
  assert.equal(lastPreview({ authorName: '박밥', authorBotAlias: '도우미', body: '사람 글' }), '박밥: 사람 글');
  const room = readFileSync(new URL('../src/components/Room.jsx', import.meta.url), 'utf8');
  // 답장·[봇에게 묻기]의 "○○에게 답장"도 봇 글이면 봇 이름(실제 확인에서 "김나래에게 답장"으로 보였음)
  assert.equal((room.match(/authorName: authorLabelOf\(m, members\.find\(\(x\) => x\.userId === m\.authorId\), tNow\)/g) || []).length, 2);
  // 대화 정보의 대화별 설정은 내 구성원 줄의 botOthers 를 봐요(대화 응답의 me 만 보면 바꾼 뒤 바로 보이지 않았음)
  // 다른 사람이 내 봇 부르기는 늘 켜져 있어 고르는 곳이 없어요(2026-12-15): 입력칸 내 봇 칩은 그 값을 넘기지 않아요
  assert.doesNotMatch(readFileSync(new URL('../src/components/BotChip.jsx', import.meta.url), 'utf8'), /botOthers|mine=\{/);
});

test('알림 주어: 봇이면 봇 이름(별칭)에 조사, 사람이면 "○○ 님이"(fromBot 이 없는 옛 서버는 "님의 봇"으로 끝나는지로)', async () => {
  assert.equal(senderSubject('도우미', true), '도우미가');
  assert.equal(senderSubject('도우미'), '도우미 님이', '옛 서버(fromBot 없음)의 사람 이름');
  assert.equal(senderOwner('도우미', true), '도우미의');
  // 이름의 제어·방향 바꾸기 글자는 빼고 40자까지만(알림 문장·알림 줄·폰 알림이 messageAlert 와 같게)
  const evil = `박\u202e밥\n\u0007${'가'.repeat(60)}`;
  const clean = `박 밥 ${'가'.repeat(36)}`;
  assert.equal(Array.from(clean).length, 40);
  assert.equal(senderSubject(evil, false), `${clean} 님이`);
  assert.equal(senderOwner(evil, false), `${clean}님의`);
  assert.equal(senderSubject(evil, true), `${clean}가`);
  assert.equal(senderSubject(evil, false, true), `서비스 봇 ‘${clean}’가`);
  const { shouldTellMain } = await import('../electron/notifyRules.mjs');
  const tell = shouldTellMain({ roomId: 1, authorId: 2, authorName: '박밥', authorIsAi: true, authorBotAlias: '도우미', kind: 'chat', body: '답' }, { id: 1, joined: true, title: '방' }, { id: 1 });
  assert.equal(tell.from, '도우미');
  assert.equal(tell.fromBot, true);
  const { newMessageToast } = await import('../src/lib/newMessage.js');
  assert.equal(newMessageToast(tell), '도우미 · 봇\n방\n답', '내용을 풀었으면 봇 이름(봇 표시)과 내용');
  assert.match(JSON.stringify(newMessageToast({ ...tell, body: '' })), /도우미가 새 메시지를 보냈어요/, '풀지 못하면 예전 문장');
});

test('[봇에게 묻기] 넣기: 이미 고른 봇 자리는 넣은 길이만큼 옮겨져 그 표기를 그대로 가리키고, 내 봇 자리가 더해져요(검토: 자리가 어긋나던 것)', async () => {
  const { askBotInsert } = await import('../core/botName.mjs');
  const { resolveAiMentions } = await import('../electron/aiMentionText.mjs');
  const members = [{ userId: 1, name: '나', ai: 'claude', aiMentionStatus: 'online', botAlias: '도우미' }, { userId: 2, name: '박밥', ai: 'codex', aiMentionStatus: 'online', botAlias: '비서' }];
  const cur = '@비서 그리고 정리';
  const ins = askBotInsert(cur, [{ userId: 2, name: '비서', start: 0, end: 3 }], { quote: '> 박밥:\n> 원문\n', token: '도우미', userId: 1, name: '나' });
  assert.deepEqual(ins.picks.map((p) => ins.text.slice(p.start, p.end)), ['@비서', '@도우미'], '고른 자리가 그 표기를 그대로 가리킴');
  assert.equal(ins.caret, ins.text.indexOf('@비서'));
  assert.deepEqual(resolveAiMentions(ins.text, members, ins.picks).ids.sort(), [1, 2]);
});

import { readFileSync as readSrc } from 'node:fs';
test('Mac 설정 › 봇: 안전 실행 상태 줄 앞에 플랫폼 아이콘, 플랫폼 고르기는 공용 규칙', () => {
  const src = readSrc(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');
  assert.match(src, /isolation-icon[^\n]*<AgentIcon icon=\{agentIconOf\(r\.id\)\}/);
  // 기본 플랫폼은 에이전트 연결 › 기본값 한 곳에서 보고 바꿔요(봇 탭에는 줄이 없음, 점검 Mac 설정 009·013)
  const bot = src.slice(src.indexOf('function BotSettings('), src.indexOf('function IsolationTable('));
  assert.doesNotMatch(bot, /settings\.bot\.cPlatform|onOpenTab\('ai'\)/);
  assert.match(src, /<SetTitle title=\{t\('settings\.agents\.platform'\)\}/);
});

test('설정의 기본 봇 이름만 화면 언어를 따르고 별칭과 저장한 호출 이름은 보존해요', async () => {
  const { createI18n } = await import('../core/i18n/index.mjs');
  const { readFileSync } = await import('node:fs');
  const en = createI18n('en').t;
  assert.equal(defaultBotName('Riley', en), "Riley's bot");
  assert.equal(botNameOf({ name: 'Riley', botAlias: '도우미' }, en), '도우미');
  assert.equal(defaultBotName('Riley'), 'Riley님의 봇');
  const settings = readFileSync(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');
  assert.match(settings, /const defaultName = defaultBotName\(botOwnerName\(user\), t\)/);
  assert.match(settings, /bot\?\.alias \|\| defaultName/);
  assert.doesNotMatch(settings, /(?:bot\?\.|r\.bot\.)defaultName/);
});
