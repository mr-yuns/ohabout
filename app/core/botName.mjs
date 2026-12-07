// 봇 이름과 채널·다이렉트 메시지 화면의 봇 문구. Mac·폰·메인 프로세스·프롬프트가 함께 씁니다.
// 화면 없이 계산만 하는 순수 모듈입니다(파일·네트워크·node 모듈을 쓰지 않음). 시험: test/botName.test.mjs
//
// 두 가지 봇을 나눠 부릅니다.
//   · 사람의 봇: 사람마다 하나, 그 사람이 참여한 대화마다 있어요. 이름은 별칭(botAlias), 없으면 "○○님의 봇".
//     글은 주인 계정이 AI 글(authorIsAi)로 올려요. 코드 이름은 personalBot·botAlias(서버 personal_bots).
//   · 서비스 봇: 사람이 만들어 채널에 두는 봇(서비스 봇 v2, 서버 svc_bots). 글은 주인 계정이 올리고 서버가 확인한 표지(meta.svcBot)로 봇 이름을 보여요.
//     옛 서비스 봇(PR #9 토큰 봇)은 없앴어요. 그 봇이 쓴 옛 글(서버의 authorBot)만 글쓴이 옆에 "옛 서비스 봇"으로 보여요.
// 대화 화면에서는 "AI" 대신 "봇", 사람마다 방에서 일하는 곳은 "작업 공간"이라고 불러요. "에이전트"는 에이전트 화면에서만 써요.
// 방 종류(채널·다이렉트 메시지)로 갈리는 글은 방 또는 room.dm 을 받는 함수(botOthersHere·botPlatformHere·botMemoryName·botMemoryRestored, core/roomTerms.mjs)로 정해요.
import { roomKind, roomWord, thisRoom } from './roomTerms.mjs';
import { notificationLine } from './notificationPreview.mjs';

export const BOT = '봇';
export const SERVICE_BOT = '서비스 봇';
export const LEGACY_SERVICE_BOT = '옛 서비스 봇'; // 없앤 PR #9 토큰 봇이 쓴 옛 글의 글쓴이 꼬리표
export const WORKSPACE = '작업 공간';
export const BOT_ALIAS_MAX = 20; // 별칭 글자 수(서버 server.js BOT_ALIAS_MAX 와 같음)

// ── 화면 문구(같은 말을 Mac·폰이 같이 씀)
export const ASK_BOT = '봇에게 묻기'; // 메시지 메뉴: 그 메시지를 인용한 @봇 호출을 입력칸에 채움
export const TASK_LABEL = '작업 맡기기'; // 옛 "내 AI에게 요청"(3b단계에 없앰)
export const BOT_OTHERS = '다른 사람이 내 봇 부르기';
/** 채널·다이렉트 메시지 정보의 줄 이름: 이 채널에서 … / 이 다이렉트 메시지에서 … */
export const botOthersHere = (room) => `${thisRoom(room, '에서')} 다른 사람이 내 봇 부르기`;
export const BOT_OTHERS_HELP = '켜면 구성원이 @로 내 봇을 불러 내 Mac에서 답해요. 사용량은 내 몫이에요.';
export const BOT_OTHERS_CHOICES = [
  { value: null, label: '기본값 따르기' },
  { value: 'members', label: '켜기' },
  { value: 'off', label: '끄기' },
];
export const BOT_USAGE = '사용 기록';
export const BOT_USAGE_HELP = '지난 30일 동안 다른 사람이 내 봇을 부른 횟수예요. 횟수를 제한하지는 않아요.';
export const BOT_ALIAS = '별칭';
export const BOT_ALIAS_HELP = '다른 사람이 @별칭으로 내 봇을 불러요. 비워 두면 기본 이름을 사용해요.';
/** 옛 게임 심판 허용을 꺼 두어 "다른 사람이 내 봇 부르기"도 꺼진 채로 옮겨 온 사람에게 한 번 알리는 글 */
export const BOT_OTHERS_MOVED = '게임 심판 허용을 꺼 두어 ‘다른 사람이 내 봇 부르기’도 꺼 두었어요. 설정 › 봇에서 바꿀 수 있어요.';

/**
 * 이름 뒤에 조사를 받침에 맞춰 붙여요(별칭은 받침이 있을 수도 없을 수도 있어서). pair 는 '이가'·'은는'·'을를'·'과와'·'으로로'.
 * 한글로 끝나지 않는 이름(영문 등)은 받침 없는 쪽을 써요.
 */
export function withJosa(word, pair) {
  const w = String(word || '');
  const code = w.charCodeAt(w.length - 1) - 0xac00;
  const batchim = code >= 0 && code <= 11171 ? code % 28 : 0;
  const [a, b] = pair === '으로로' ? ['으로', '로'] : [pair[0], pair[1]];
  if (pair === '으로로') return w + (batchim && batchim !== 8 ? a : b); // ㄹ 받침은 '로'
  return w + (batchim ? a : b);
}

/** 사람 이름 뒤에 붙는 기본 봇 이름: "○○님의 봇" */
export const defaultBotName = (name) => `${String(name || '').trim() || '알 수 없음'}님의 봇`;

/** 사람의 봇 이름(구성원 줄 { name, botAlias }): 별칭이 있으면 별칭, 없으면 "○○님의 봇" */
export const botNameOf = (member) => (typeof member?.botAlias === 'string' && member.botAlias.trim() ? member.botAlias.trim() : defaultBotName(member?.name));

/** 남이 부른 봇 답의 머리 표시: "○○님의 요청" */
export const requestByLabel = (caller) => `${String(caller || '').trim() || '다른 구성원'}님의 요청`;

/**
 * 봇이 쓴 글의 글쓴이 이름(대화 줄·대화 목록 미리보기·알림·인용). person 은 그 글쓴이의 구성원 줄(별칭을 보려고. 없으면 기본 이름).
 * 서비스 봇은 자기 이름 그대로예요(글쓴이가 봇 계정).
 */
export const botAuthorName = (authorName, person = null) => botNameOf({ name: authorName, botAlias: person?.botAlias });

/** 글쓴이 표시 이름: 사람의 봇 글이면 봇 이름, 아니면 사람 이름 */
// 서비스 봇 글(meta.svcBot, 서버가 확인한 표지)은 봇 이름으로(목록 미리보기·답장 머리·고른 메시지가 "○○님의 봇"으로 보이지 않게, 설계안 2.3 가)
export const authorLabelOf = (m, person = null) => svcNameOf(m) || (m?.authorIsAi ? botAuthorName(m?.authorName || '알 수 없음', person) : (m?.authorName || '알 수 없음'));

export const SVC_NAME_MAX = 40; // 줄인 글 사본에 싣는 서비스 봇 이름 길이(서버 봇 이름 한도보다 넉넉히)
/**
 * 서비스 봇 글의 봇 이름(아니면 ''). 온전한 글은 meta.svcBot.name, 줄인 사본(대화 목록 마지막 글·고정 글·찾기 색인·인용)은 svcName 칸을 봐요.
 * 봇 글(authorIsAi)이 아니면 표지가 있어도 쓰지 않아요(서버는 봇 글에만 붙이지만, 사람 글이 봇 이름으로 보이는 일이 없게).
 */
export function svcNameOf(m) {
  if (!m?.authorIsAi && !m?.ai) return '';
  const raw = typeof m?.meta?.svcBot?.name === 'string' ? m.meta.svcBot.name : typeof m?.svcName === 'string' ? m.svcName : '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, SVC_NAME_MAX);
}
/** 줄인 사본에 붙일 칸: 서비스 봇 글이면 { svcName }, 아니면 {} */
export const svcNameField = (m) => { const n = svcNameOf(m); return n ? { svcName: n } : {}; };

/**
 * 멘션 후보의 이름과 꼬리표. 사람의 봇은 "@별칭 · ○○님의 봇"(별칭이 없으면 "@○○님의 봇")이에요.
 * @returns {{ name: string, tail: string }}
 */
export function mentionLabelOf(member, { bot = false } = {}) {
  if (bot) return { name: botNameOf(member), tail: member?.botAlias ? defaultBotName(member.name) : '' };
  return { name: member?.name || '', tail: '' };
}

// ── 글 속 호출 표기
// 새 앱은 "@별칭"이나 "@○○님의 봇"으로 부르고, 옛 앱은 "@○○님의 AI"로 불러요. 받는 앱은 셋 모두 알아봐요.
// 주인의 앱이 옛 앱이면(서버 구성원 줄의 botMention === false) 부르는 앱이 옛 표기를 넣어 옛 앱도 답하게 해요.

/** 옛 앱이 알아보는 호출 표기(글에만 들어가고 화면 문구로는 쓰지 않음) */
export const legacyMentionName = (name) => `${name}님의 AI`;

/** 본문에 보일 호출 표기: 옛 표기("@○○님의 AI")는 새 이름("@○○님의 봇")으로 보여요. 글 자체는 그대로 둬요(옛 앱이 알아보게). */
export const shownMentionLabel = (label) => String(label || '').replace(/님의 AI$/, '님의 봇');

/** 입력칸에 넣을 이 사람의 봇 호출 표기 */
export const botMentionToken = (member) => (member?.botMention === false ? legacyMentionName(member.name) : botNameOf(member));

/** 이 사람의 봇을 가리키는 글 속 표기 모두(별칭·기본 이름·옛 표기). 입력칸·본문 색칠과 호출 찾기에 씀 */
export function botMentionNames(member) {
  if (!member?.name) return [];
  const alias = typeof member.botAlias === 'string' ? member.botAlias.trim() : '';
  return [...new Set([alias, defaultBotName(member.name), legacyMentionName(member.name)].filter(Boolean))];
}

/** 겹침 확인용 이름 정규화: 유니코드 정규화(NFKC)·공백 없앰·소문자(서버 server.js botNameKey 와 같음) */
export const nameKey = (name) => String(name || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

/** 별칭 입력 정리(서버 cleanName 과 같은 모양): 공백을 하나로 줄이고 앞뒤를 자릅니다. 글자 수는 확인만 하고 자르지 않아요. */
export const cleanAlias = (v) => String(v ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();

/** 별칭이 받아들여지지 않을 까닭(화면이 보내기 전에 보여 줌). 겹침은 서버가 확인해요(409 bot_alias_taken). 문제가 없으면 '' */
export function aliasProblem(alias) {
  const v = cleanAlias(alias);
  if (!v) return '';
  if ([...v].length > BOT_ALIAS_MAX) return `별칭은 ${BOT_ALIAS_MAX}자까지 정할 수 있어요.`;
  if (v.includes('@') || ['all', '전체', '모두'].includes(nameKey(v))) return '이 별칭은 정할 수 없어요. 다른 별칭을 입력해 주세요.';
  // 어디에 들어 있어도 거절해요("철수님의 봇 도우미"처럼 남의 봇 호출 표기를 흉내 내지 못하게, 서버도 같음)
  if (/님의(봇|ai)/.test(nameKey(v))) return '별칭에는 ‘님의 봇’을 넣을 수 없어요. 다른 별칭을 입력해 주세요.';
  return '';
}

// ── 옛 서비스 봇 글(서비스 봇 v2 설계안 8.1)

/** 옛 서비스 봇(PR #9 토큰 봇)이 쓴 옛 글인지(서버의 authorBot. 봇은 없앴고 글만 남음) */
export const legacyBotAuthor = (m) => !!m?.authorBot;

/**
 * 질문 받을 수 있는 사람(질문하기·대화에 공유의 받는 사람·작업 흐름 질문·에이전트 대화 공유가 같이 씀).
 * 사람의 봇은 질문 받는 사람이 아니라 @로 부르는 것이라 여기에 들지 않아요.
 * meId 를 주면 나를 빼고, activeOnly 면 사용 중지된 사람도 빼요.
 */
export const askableMembers = (members, { meId = null, activeOnly = false } = {}) => (members || [])
  .filter((m) => (meId === null || m.userId !== meId) && (!activeOnly || !m.disabled));

/** 프롬프트에서 글쓴이 뒤에 붙이는 표시: 옛 서비스 봇 글은 "(옛 서비스 봇)", 사람의 봇 글은 "(봇)"(0단계 검토 R-2) */
export const promptAuthorTag = ({ legacyBot = false, ai = false, svc = false } = {}) => (legacyBot ? `(${LEGACY_SERVICE_BOT})` : svc ? `(${SERVICE_BOT})` : ai ? `(${BOT})` : '');

/**
 * 스레드 안에서 [봇에게 묻기]: 스레드에는 인용 답장을 달 수 없어, 그 메시지를 인용 블록("> ")으로 입력칸 앞에 넣어요.
 * 봇은 본문을 읽으니 인용한 내용을 함께 봐요. 길면 600자에서 줄여요.
 */
export function askBotQuote(author, body) {
  const text = String(body || '').trim();
  const cut = text.length > 600 ? `${text.slice(0, 600)}…` : text;
  return [`${String(author || '').trim() || '구성원'}:`, ...cut.split('\n')].map((line) => `> ${line}`.trimEnd()).join('\n') + '\n';
}

/**
 * [봇에게 묻기]로 입력칸 앞에 "인용 블록 + @내 봇 "을 넣은 새 글과 고른 봇 자리.
 * cur: 지금 입력칸 글, picks: 지금 글 기준으로 고른 봇 자리({ userId, name, start, end }). 이미 고른 자리는 넣은 길이만큼 뒤로 옮기고, 내 봇 자리를 더해요.
 */
export function askBotInsert(cur, picks, { quote = '', token, userId, name }) {
  const head = `${quote}@${token} `;
  return {
    text: head + String(cur || ''),
    caret: head.length,
    picks: [...(picks || []).map((p) => ({ ...p, start: p.start + head.length, end: p.end + head.length })), { userId, name, start: quote.length, end: quote.length + token.length + 1 }],
  };
}

/**
 * 알림 글의 주어: 봇이 보낸 글이면 봇 이름에 조사("도우미가"·"○○님의 봇이"), 사람이면 "○○ 님이".
 * bot: 봇이 보낸 것인지(서버 알림의 fromBot·글의 authorIsAi). 모르면(옛 서버) "○○님의 봇"으로 끝나는지로 봐요.
 * svc: 서비스 봇 글인지(fromSvc) — "서비스 봇 ‘CI 지킴이’가"(서버 폰 알림 문구와 같은 모양).
 */
export const senderSubject = (from, bot = /님의 봇$/.test(String(from || '')), svc = false) => { const name = nameLine(from); return svc ? `${SERVICE_BOT} ‘${name}’${withJosa(name, '이가').slice(name.length)}` : bot ? withJosa(name, '이가') : `${name} 님이`; };
/** 알림 글의 "누구의": 봇이면 "도우미의"·"○○님의 봇의", 사람이면 "○○ 님의" */
export const senderOwner = (from, bot = /님의 봇$/.test(String(from || '')), svc = false) => { const name = nameLine(from); return svc ? `${SERVICE_BOT} ‘${name}’의` : bot ? `${name}의` : `${name} 님의`; };

// ── 2단계(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): 방 기억·봇 플랫폼·봇끼리 부르기 문구(Mac·폰이 같이 씀)
// 방 기억은 채널과 다이렉트 메시지 모두에 있어요. 방 하나를 보는 자리는 "채널 기억"/"다이렉트 메시지 기억", 여러 방을 모아 보는 자리(설정 목록)는 "봇 기억".
export const BOT_MEMORY_ALL = '봇 기억';
/** 방 하나의 기억 이름: 채널 기억 | 다이렉트 메시지 기억 | (모름) 봇 기억 */
export const botMemoryName = (room) => (roomKind(room) ? `${roomWord(room)} 기억` : BOT_MEMORY_ALL);
export const BOT_MEMORY_HELP = '봇이 채널이나 다이렉트 메시지에서 정한 것·진행 중인 일·밝힌 사실을 적어 둔 것이에요. 내 모든 Mac과 iPhone에서 같고, 서버는 내용을 읽지 못해요. 다른 사람이 부른 봇은 기억에 쓰지 않아요.';
export const BOT_MEMORY_EMPTY = '아직 기억한 것이 없어요. 봇이 메시지에서 정한 것을 기억하거나, 직접 입력할 수 있어요.';
export const BOT_REMEMBERED = '기억했어요';
export const BOT_PLATFORM = '기본 플랫폼';
export const BOT_PLATFORM_HELP = '새 채널·다이렉트 메시지와 플랫폼을 고정하지 않은 곳에서 봇이 이 플랫폼으로 답해요. ‘사용 안 함’이면 그런 곳에서 봇이 쉬어요. 바꿔도 봇은 봇 기억과 최근 메시지로 이어 가요.';
// 기본 플랫폼의 '봇 쉬기'(none) 선택지 이름: 설정 › 봇(Mac·폰)에서 한눈에 알아보게 짧게(2026-12 사용자 요청)
export const BOT_PLATFORM_NONE = '사용 안 함';
/** 채널·다이렉트 메시지 정보의 줄 이름: 이 채널의 봇 플랫폼 / 이 다이렉트 메시지의 봇 플랫폼 */
export const botPlatformHere = (room) => `${thisRoom(room, '의')} 봇 플랫폼`;
export const FOLLOW_DEFAULT = '기본 따르기';
export const BOT_CHAIN = '봇끼리 서로 부르기';
export const BOT_CHAIN_HELP = '켜면 봇이 다른 구성원의 봇을 불러 의견을 주고받을 수 있어요. 이어 부르기는 3번까지 바로 되고, 그 뒤에는 사람이 [이어 하기]를 눌러야 해요.';
export const BOT_CHAIN_LIVE = '봇끼리 대화 중';
export const BOT_CHAIN_STOP = '멈추기';
export const BOT_HELD = '봇끼리 이어 부르기가 3번을 넘었어요. 이어서 진행할까요?';
// 한 줄기(사람 글에서 시작한 봇끼리 대화)에서 봇이 봇을 부른 횟수가 상한(서버 BOT_CHAIN_CALLS_MAX)을 넘어 걸어 둔 호출(meta.botHeldWhy 'budget')
export const BOT_HELD_BUDGET = '이 봇끼리 대화에서 봇 호출이 8번을 넘었어요. 이어서 진행할까요?';
export const botHeldText = (meta) => (meta?.botHeldWhy === 'budget' ? BOT_HELD_BUDGET : BOT_HELD);
// 봇 글이 부른 봇 가운데 서버가 뺀 것과 그 까닭(meta.botCallsSkipped). 사람이 부를 때의 "남이 부르기 한도 없음"과 달리, 봇 글 하나는 봇 둘까지 불러요.
export const BOT_SKIPPED = {
  chain_off: '이 채널은 봇끼리 서로 부르기가 꺼져 있어 부르지 않았어요.', // 봇끼리 부르기는 채널에만 있어요
  others_off: '봇 주인이 다른 사람의 호출을 꺼 두어 부르지 않았어요.',
  offline: '봇이 연결되어 있지 않아 부르지 않았어요.',
  old_app: '봇 주인의 앱이 봇끼리 부르기를 지원하지 않는 버전이라 부르지 않았어요. 앱을 업데이트하면 받을 수 있어요.',
  fanout: '봇 글 하나는 봇을 2개까지 부를 수 있어 부르지 않았어요.',
};
/** 방 하나의 기억을 기기 사본으로 다시 맞춘 알림. 방을 모르면 "봇 기억" */
export const botMemoryRestored = (room) => { const name = botMemoryName(room); return `서버의 ${name}이 예전 상태로 돌아가 있어 이 기기에 있던 기억으로 다시 맞췄어요. ${name}을 확인해 주세요.`; };
export const BOT_CONTINUE = '이어 하기';
export const BOT_CHAIN_USAGE = '봇끼리 대화로 불린 횟수';
/** 봇 호출 상태 글(호출 글 아래 줄). failed 는 까닭이 있으면 botFailureText 를 써요. */
export const BOT_CALL_STATES = {
  working: '답변 준비 중', review: '공유 전 검토 중', waiting: '주인의 확인을 기다려요',
  declined: '답변을 공유하지 않았어요.', failed: '답변을 받지 못했어요. 다시 호출해 주세요.',
  held: '이어 하기를 기다려요', stopped: '봇끼리 대화를 멈췄어요',
};
/** 봇 호출 상태 글(주인 이름이 들어가는 것은 이름을 넣어요: waiting 은 "○○님의 확인을 기다려요", 보는 사람이 주인이면 "내 확인을 기다려요"). */
export function botCallStateText(state, { owner = null, mine = false } = {}) {
  if (state === 'waiting') return mine ? '내 확인을 기다려요' : owner?.name ? `${String(owner.name).trim()}님의 확인을 기다려요` : BOT_CALL_STATES.waiting;
  return BOT_CALL_STATES[state] || '';
}

/**
 * 봇이 답하지 못한 까닭과 해결 방법(서버 meta.aiMentionFailures 의 까닭). 모르는 까닭이면 ''.
 * owner: 봇 주인 구성원 줄({ name, botAlias }), platform: 그 봇의 플랫폼 이름, mine: 보는 사람이 봇 주인인지
 */
export function botFailureText(reason, { owner = null, platform = '', mine = false } = {}) {
  const ownerWho = owner?.name ? `${String(owner.name).trim()}님` : '봇 주인';
  // 남이 부른 호출의 실행 전 승인 카드(격리를 확인하지 않은 플랫폼, 2b)
  if (reason === 'owner_declined') return mine ? '이번 요청은 하지 않기로 했어요.' : `${ownerWho}이 이번 요청은 하지 않기로 했어요.`;
  // owner_timeout: 옛 앱(봇 승인 카드가 30분 뒤 끝나던 판)이 남긴 기록. 지금 카드는 기한이 없어 새로 생기지 않아요.
  if (reason === 'owner_timeout') return mine ? '30분 동안 확인하지 않아 하지 못했어요.' : `${ownerWho}이 확인하지 않아 하지 못했어요.`;
  if (reason === 'owner_busy') return mine ? '확인을 기다리는 요청이 많아 하지 못했어요.' : `${ownerWho}의 확인을 기다리는 요청이 많아요. 앞의 요청이 끝난 뒤 다시 불러 주세요.`;
  // 봇 답에 비밀값처럼 보이는 것이 있어 가리려 했지만 다 가리지 못해 올리지 않음(내보내기 검사, 2b)
  // 화면은 이 글 앞에 "○○님의 봇 · "을 붙여요. 봇 이름을 되풀이하지 않아요(실제 화면 확인에서 찾음).
  if (reason === 'secret_withheld') return mine ? '답에 비밀값처럼 보이는 것을 다 가리지 못해 올리지 않았어요.' : '답에 비밀값처럼 보이는 것이 있어 올리지 않았어요.';
  if (reason === 'isolation_failed') {
    const p = platform || '이 플랫폼';
    return mine ? `내 봇이 ${p}를 안전 실행으로 돌리지 못해 답하지 못했어요. 설정 › 봇 › 안전 실행 상태에서 확인해 주세요.`
      : `${withJosa(botNameOf(owner || {}), '이가')} ${p}를 안전 실행으로 돌리지 못해 답하지 못했어요.`;
  }
  // 예전 판의 주인 Mac 이 남긴 까닭(ACP 가 남의 글을 다루지 않던 때, 3a-2 에서 그 스위치를 없앰): 옛 글에서만 보여요.
  if (reason !== 'acp_others_off') return '';
  const p = platform || '이 플랫폼';
  if (mine) return `예전 판의 내 봇이 쓰던 ${p} 설정 때문에 답하지 못했어요. 앱을 업데이트하면 답할 수 있어요.`;
  const who = owner?.name ? `${String(owner.name).trim()}님` : '봇 주인';
  return `${withJosa(botNameOf(owner || {}), '이가')} 예전 판의 ${p} 설정 때문에 답하지 못했어요. ${who}이 앱을 업데이트하면 답할 수 있어요.`;
}

// ── 안전 실행 상태 표(설정 › 봇 › 안전 실행 상태, Mac·폰 같은 글, docs/ACP.md "안전 실행")
export const ISOLATION_TITLE = '안전 실행 상태';
export const ISOLATION_HELP = '봇은 플랫폼마다 안전 실행(홈·설정·비밀 파일을 읽지 못하고 셸을 실행하지 못함)으로 돌아요. 이 Mac에서 안전 실행을 확인한 플랫폼만 다른 사람의 호출을 바로 처리하고, 확인하지 않은 플랫폼은 실행 전에 내 확인을 받아요.';
export const ISOLATION_LABEL = { ok: '확인함', stale: '다시 확인 필요', failed: '실패', unknown: '확인 전', missing: '확인 전', checking: '확인하는 중' };
export const ISOLATION_MISSING = '이 Mac에 설치되어 있지 않아요. 설치한 뒤 [안전 실행 확인]을 눌러 주세요.';
/** 표 줄 차례: 확인함·다시 확인 필요·실패·확인 전을 먼저, 설치 안 됨은 뒤에(설치된 것이 위로) */
export function isolationRows(rows) {
  const rank = { ok: 0, checking: 1, stale: 1, failed: 2, unknown: 3, missing: 4 };
  return [...(Array.isArray(rows) ? rows : [])].sort((a, b) => (rank[a.state] ?? 5) - (rank[b.state] ?? 5));
}
/** [모두 확인] 대상: 설치된 줄 가운데 지금 확인하고 있지 않은 것, 표 차례대로 */
export const isolationCheckTargets = (rows) => isolationRows(rows).filter((r) => r.state !== 'missing' && r.state !== 'checking').map((r) => ({ id: r.id, name: r.name }));
/** 지금 확인하고 있는 줄이 있는지(줄 단추로 시작했거나, 설정을 닫았다 다시 열었을 때 메인이 아직 확인 중인 것) */
export const isolationBusy = (rows) => (Array.isArray(rows) ? rows : []).some((r) => r.state === 'checking');
/** [모두 확인]이 끝난 뒤 알림. results: [{ name, ok, why? }]. 실패가 있으면 첫 실패의 까닭을 둘째 줄에 붙여요(연결 안 됨처럼 표에 남지 않는 까닭도 알 수 있게). */
export function isolationSummary(results) {
  const list = Array.isArray(results) ? results : [];
  if (!list.length) return '확인할 플랫폼이 없어요.';
  const failed = list.filter((r) => !r.ok);
  if (!failed.length) return `${list.length}개 플랫폼의 안전 실행을 확인했어요.`;
  const why = failed.find((r) => r.why);
  return `${list.length}개 중 ${list.length - failed.length}개를 확인했어요. 실패: ${failed.map((r) => r.name).join(', ')}${why ? `\n${why.name}: ${why.why}` : ''}`;
}

// 메시지 알림(새 메시지·멘션·스레드 답글·답장·질문·답변)은 "○○ 님이 메시지를 보냈어요" 같은 문장 대신 보낸이와 실제 내용을 보여요.
// 이 기기가 그 메시지를 풀었을 때(body 가 있을 때)만이고, 풀지 못하면 예전 문장을 그대로 써요(messageAlert 가 null).
const MESSAGE_TAG = { chat: '', mention: '나를 멘션', thread: '스레드 답글', reply: '내 메시지에 답장', question: '질문', answer: '답변' };

// 보낸이 이름을 한 줄로 다듬어요(제어·방향 바꾸기 글자를 빼고 40자까지, notificationLine). 알림 제목·문장 모두 같게.
const nameLine = (from) => Array.from(notificationLine(from)).slice(0, 40).join('');

/**
 * 알림의 보낸이 이름(조사 없이): 서비스 봇은 "서비스 봇 ‘X’", 봇은 "X · 봇"(이름이 이미 '봇'으로 끝나면 그대로), 사람은 이름.
 * 이름은 한 줄로 다듬어요(제어·방향 바꾸기 글자를 빼고 40자까지, notificationLine): 이름으로 알림 제목을 속이지 못하게.
 */
export function senderName(from, bot = false, svc = false) {
  const name = nameLine(from);
  if (svc) return `${SERVICE_BOT} ‘${name}’`;
  return bot && !/봇$/.test(name) ? `${name} · ${BOT}` : name;
}

/**
 * 내용을 보여 줄 메시지 알림이면 { title: 보낸이(· 종류·키워드), body: 본문 한 줄 }, 아니면 null.
 * m: 알림({ kind, from, fromBot?, fromSvc?, keyword?, body })
 */
export function messageAlert(m) {
  if (!m || !(m.kind in MESSAGE_TAG) || !m.from) return null;
  const body = notificationLine(m.body || '');
  if (!body) return null;
  const tag = m.keyword ? `‘${m.keyword}’ 키워드` : MESSAGE_TAG[m.kind];
  return { title: [senderName(m.from, m.fromBot, m.fromSvc), tag].filter(Boolean).join(' · '), body };
}

/** 알림 줄에 둘째 줄로 붙일 곳(채널 이름): 다이렉트 메시지처럼 곳 이름이 보낸이 이름과 같으면 빼요(“동료 / 동료 / 내용”이 되지 않게). */
export const alertPlace = (m) => (m?.roomTitle && m.roomTitle !== m.from ? m.roomTitle : '');
