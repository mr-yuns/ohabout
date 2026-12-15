// 봇 이름과 화면 문구(app/core/botName.mjs).
// 모든 플랫폼(Claude·Codex·ACP 20개)이 같은 이름 규칙을 쓰고, 플랫폼마다 다른 분기가 없음을 함께 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ASK_BOT, BOT_OTHERS, SERVICE_BOT, TASK_LABEL, WORKSPACE, aliasProblem, askBotQuote, authorLabelOf, botMentionNames, botMentionToken, botNameOf,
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
  assert.equal(BOT_OTHERS, '다른 사람이 내 봇 부르기');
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
  // 옛 서비스 봇(PR #9 토큰 봇)은 없앴고, 그 봇이 쓴 옛 글(서버의 authorBot)만 "옛 서비스 봇"으로 보여요
  assert.equal(LEGACY_SERVICE_BOT, '옛 서비스 봇');
  assert.equal(legacyBotAuthor({ authorBot: true }), true);
  assert.equal(legacyBotAuthor({ authorName: '박밥', authorIsAi: true }), false);
  assert.equal(legacyBotAuthor(null), false);
});

test('별칭 검사: 글자 수·@·전체 멘션·"님의 봇" 꼬리는 받지 않고, 겹침 비교는 정규화(NFKC·공백·대소문자)', () => {
  assert.equal(aliasProblem(''), '');
  assert.equal(aliasProblem('도우미'), '');
  assert.match(aliasProblem('가'.repeat(21)), /20자까지/);
  assert.match(aliasProblem('@도우미'), /정할 수 없어요/);
  assert.match(aliasProblem('전체'), /정할 수 없어요/);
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
    const r = resolveAiMentions('@도우미 요약해 줘', members, [], { meId: 1 });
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
  // 다른 사람이 내 봇 부르기는 내 구성원 줄(botOthers)로 정해요: 머리글 내 봇 창이 내 구성원 줄을 찾아 넘겨요(채널 정보에서 옮김, 2026-12-13)
  assert.match(readFileSync(new URL('../src/components/AiSetup.jsx', import.meta.url), 'utf8'), /mine=\{\(snap\.members \|\| \[\]\)\.find\(\(m\) => m\.userId === me\.userId\)\}/);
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
  assert.equal(senderOwner(evil, false), `${clean} 님의`);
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
  assert.deepEqual(resolveAiMentions(ins.text, members, ins.picks, { meId: 1 }).ids.sort(), [1, 2]);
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
  assert.match(settings, /const defaultName = defaultBotName\(user\?\.name, t\)/);
  assert.match(settings, /bot\?\.alias \|\| defaultName/);
  assert.doesNotMatch(settings, /(?:bot\?\.|r\.bot\.)defaultName/);
});
