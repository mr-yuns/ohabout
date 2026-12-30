// 봇 이름과 채널·다이렉트 메시지 화면의 봇 문구. Mac·폰·메인 프로세스·프롬프트가 함께 씁니다.
// 화면 없이 계산만 하는 순수 모듈입니다(파일·네트워크·node 모듈을 쓰지 않음). 시험: test/botName.test.mjs
//
// 두 가지 봇을 나눠 부릅니다.
//   · 사람의 봇: 사람마다 하나, 그 사람이 참여한 대화마다 있어요. 이름은 별칭(botAlias), 없으면 "○○님의 봇".
//     글은 주인 계정이 AI 글(authorIsAi)로 올려요. 코드 이름은 personalBot·botAlias(서버 personal_bots).
//   · 서비스 봇: 사람이 만들어 채널에 두는 봇(서비스 봇 v2, 서버 svc_bots). 글은 주인 계정이 올리고 서버가 확인한 표지(meta.svcBot)로 봇 이름을 보여요.
//     옛 서비스 봇(예전 토큰 봇)은 없앴어요. 그 봇이 쓴 옛 글(서버의 authorBot)만 글쓴이 옆에 "옛 서비스 봇"으로 보여요.
// 대화 화면에서는 "AI" 대신 "봇", 사람마다 방에서 일하는 곳은 "작업 공간"이라고 불러요. 작업 공간에서 일하는 AI는 "내 에이전트"·"○○님의 에이전트"이고,
// "봇"은 채널 쪽 일(@ 호출·멘션 답·요약·다시 쓰기·게임 심판)에만 써요(docs/glossary.md "봇과 작업 공간").
// 방 종류(채널·다이렉트 메시지)로 갈리는 글은 방 또는 room.dm 을 받는 함수(botPlatformHere·botMemoryName·botMemoryRestored, core/roomTerms.mjs)로 정해요.
// 화면에 보이는 글을 만드는 함수는 마지막 자리에 보는 사람의 t 를 받아요(주지 않으면 한국어, messageAlert·senderName 만 지금 언어). 호출 표기(@별칭·@○○님의 봇·옛 @○○님의 AI)는 글에 들어가 다른 앱이 읽으니 늘 한국어예요.
import { roomKind, roomWord, thisRoom } from './roomTerms.mjs';
import { shownName } from './displayNames.mjs';
import { notificationLine } from './notificationPreview.mjs';
import { withJosa } from './i18n/josa.mjs';
import { koT } from './i18n/index.mjs';
// 아래 한글은 모두 한국어 데이터예요(화면 글은 위 t 로 사전에서 가져오고, 여기 상수는 시험이 고정한 ko 값과 보낼 글):
//   · BOT_* / ASK_BOT / ISOLATION_* 상수·BOT_CALL_STATES: 한국어 값(사전 bots.core.* 의 ko 가 같은 글, test/i18nBotName.test.mjs 가 같음을 확인)
//   · legacyMentionName·'님의 AI'·/님의 봇$/·nameKey 목록('전체'·'모두'): 서버와 주고받는 글의 표기(기기를 떠나는 글은 한국어 유지)
//   · askBotInsert 의 인용 머리 '구성원': 프롬프트로 가는 글(한국어 유지)

// hangul-ok-start
export const BOT = '봇';
export const SERVICE_BOT = '서비스 봇';
export const LEGACY_SERVICE_BOT = '옛 서비스 봇'; // 없앤 예전 토큰 봇이 쓴 옛 글의 글쓴이 꼬리표
export const WORKSPACE = '작업 공간';
// hangul-ok-end
export const BOT_ALIAS_MAX = 20; // 별칭 글자 수(서버 server.js BOT_ALIAS_MAX 와 같음)

// ── 화면 문구(같은 말을 Mac·폰이 같이 씀)
// hangul-ok-start
export const ASK_BOT = '봇에게 묻기'; // 메시지 메뉴: 그 메시지를 인용한 @봇 호출을 입력칸에 채움
export const TASK_LABEL = '작업 맡기기'; // 옛 "내 AI에게 요청"(3b단계에 없앰)
export const BOT_USAGE = '사용 기록';
export const BOT_ALIAS = '별칭';
// hangul-ok-end

// 이름 뒤 조사(받침에 맞춰 붙임)는 core/i18n/josa.mjs 에 있어요(사전도 같은 함수를 써요. server/src/i18n 은 같은 사본).
export { withJosa };

/** 사람 이름 뒤에 붙는 기본 봇 이름: "○○님의 봇" */
export const defaultBotName = (name, t = koT) => { const n = String(name || '').trim(); return n ? t('desktop.notify.botOf', { name: n }) : t('desktop.notify.botNameless'); };

/** 사람의 봇 이름(구성원 줄 { name, botAlias }): 별칭이 있으면 별칭, 없으면 "○○님의 봇" */
export const botNameOf = (member, t = koT) => (typeof member?.botAlias === 'string' && member.botAlias.trim() ? member.botAlias.trim() : defaultBotName(member?.name, t));

/**
 * 이 방에서 보이는 내 이름. 같은 사람도 회사 워크스페이스와 그 밖에서 이름이 다를 수 있어, 방에 쓰거나 봇에게 주는 내 이름은 그 방의 구성원 줄에서 가져와요.
 * 줄이 없으면 내 계정의 이름(회사 밖에서 보이는 값)이라, 모르는 자리에서 진짜 이름이 나가지 않아요. me 는 { id 또는 userId, name }.
 */
export function myNameIn(members, me) {
  const id = me?.id ?? me?.userId;
  const row = id && Array.isArray(members) ? members.find((m) => m?.userId === id) : null;
  return String(row?.name || me?.name || '');
}

/** 남이 부른 봇 답의 머리 표시: "○○님의 요청" */
export const requestByLabel = (caller, t = koT) => t('mobile.svc.requestBy', { name: String(caller || '').trim() || t('mobile.svc.otherMember') });

/**
 * 봇이 쓴 글의 글쓴이 이름(대화 줄·대화 목록 미리보기·알림·인용). person 은 그 글쓴이의 구성원 줄(별칭을 보려고. 없으면 기본 이름).
 * 서비스 봇은 자기 이름 그대로예요(글쓴이가 봇 계정).
 */
export const botAuthorName = (authorName, person = null, t = koT) => botNameOf({ name: authorName, botAlias: person?.botAlias }, t);

/** 글쓴이 표시 이름: 사람의 봇 글이면 봇 이름, 아니면 사람 이름 */
// 서비스 봇 글(meta.svcBot, 서버가 확인한 표지)은 봇 이름으로(목록 미리보기·답장 머리·고른 메시지가 "○○님의 봇"으로 보이지 않게, 설계안 2.3 가)
// 구성원 줄(person)이 없으면 서버가 글에 실은 별칭(authorBotAlias)을 써요
export const authorLabelOf = (m, person = null, t = koT) => svcNameOf(m) || (m?.authorIsAi ? botAuthorName(m?.authorName || t('settings.bot.unknown'), person || { botAlias: m.authorBotAlias }, t) : shownName(m?.authorName || t('settings.bot.unknown'), t));
/** 구성원 줄이 있는 화면의 글쓴이 이름(대화 줄과 같음). people: 구성원 줄의 배열, 또는 번호로 찾는 Map */
export const authorLabelIn = (m, people, t = koT) => authorLabelOf(m, personIn(people, m?.authorId), t);
export const personIn = (people, id) => (people instanceof Map ? people.get(id) : people?.find?.((x) => x.userId === id)) || null;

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
/** 줄인 사본에 붙일 봇 칸: 봇 글이면 { authorIsAi, svcName 또는 authorBotAlias }, 사람 글이면 {}. authorLabelOf 가 대화와 같은 이름을 쓰게 해요 */
export const botFields = (m) => (m?.authorIsAi ? { authorIsAi: true, ...svcNameField(m), ...(!svcNameOf(m) && m.authorBotAlias ? { authorBotAlias: String(m.authorBotAlias) } : {}) } : {});

/**
 * 멘션 후보의 이름과 꼬리표. 사람의 봇은 "@별칭 · ○○님의 봇"(별칭이 없으면 "@○○님의 봇")이에요.
 * @returns {{ name: string, tail: string }}
 */
export function mentionLabelOf(member, { bot = false } = {}, t = koT) {
  if (bot) return { name: botNameOf(member, t), tail: member?.botAlias ? defaultBotName(member.name, t) : '' };
  return { name: member?.name || '', tail: '' };
}

// ── 글 속 호출 표기
// 새 앱은 "@별칭"이나 "@○○님의 봇"으로 부르고, 옛 앱은 "@○○님의 AI"로 불러요. 받는 앱은 셋 모두 알아봐요.
// 주인의 앱이 옛 앱이면(서버 구성원 줄의 botMention === false) 부르는 앱이 옛 표기를 넣어 옛 앱도 답하게 해요.

/** 옛 앱이 알아보는 호출 표기(글에만 들어가고 화면 문구로는 쓰지 않음) */
// hangul-ok-start
export const legacyMentionName = (name) => `${name}님의 AI`;

/** 본문에 보일 호출 표기: 옛 표기("@○○님의 AI")는 새 이름("@○○님의 봇")으로 보여요. 글 자체는 그대로 둬요(옛 앱이 알아보게). */
export const shownMentionLabel = (label) => String(label || '').replace(/님의 AI$/, '님의 봇');
// hangul-ok-end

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
export function aliasProblem(alias, t = koT) {
  const v = cleanAlias(alias);
  if (!v) return '';
  if ([...v].length > BOT_ALIAS_MAX) return t('errors.bad_bot_alias_4', { botAliasMax: BOT_ALIAS_MAX });
  if (v.includes('@') || ['all', 'everyone', '전체', '모두'].includes(nameKey(v))) return t('errors.bad_bot_alias'); // hangul-ok: 전체·모두는 막는 낱말(데이터)
  // 어디에 들어 있어도 거절해요("철수님의 봇 도우미"처럼 남의 봇 호출 표기를 흉내 내지 못하게, 서버도 같음)
// hangul-ok-start
  if (/님의(봇|ai)/.test(nameKey(v))) return t('errors.bad_bot_alias_2');
// hangul-ok-end
  return '';
}

// ── 옛 서비스 봇 글(서비스 봇 v2 설계안 8.1)

/** 옛 서비스 봇(예전 토큰 봇)이 쓴 옛 글인지(서버의 authorBot. 봇은 없앴고 글만 남음) */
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
// hangul-ok-start
  return [`${String(author || '').trim() || '구성원'}:`, ...cut.split('\n')].map((line) => `> ${line}`.trimEnd()).join('\n') + '\n';
// hangul-ok-end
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
// hangul-ok-start
export const senderSubject = (from, bot = /님의 봇$/.test(String(from || '')), svc = false) => { const name = nameLine(from); return svc ? `${SERVICE_BOT} ‘${name}’${withJosa(name, '이가').slice(name.length)}` : bot ? withJosa(name, '이가') : `${name} 님이`; };
/** 알림 글의 "누구의": 봇이면 "도우미의"·"○○님의 봇의", 사람이면 "○○님의"(소유는 붙여 씀, docs/glossary.md) */
export const senderOwner = (from, bot = /님의 봇$/.test(String(from || '')), svc = false) => { const name = nameLine(from); return svc ? `${SERVICE_BOT} ‘${name}’의` : bot ? `${name}의` : `${name}님의`; };
// hangul-ok-end

// ── 2단계(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): 방 기억·봇 플랫폼·봇끼리 부르기 문구(Mac·폰이 같이 씀)
// 방 기억은 채널과 다이렉트 메시지 모두에 있어요. 방 하나를 보는 자리는 "채널 기억"/"다이렉트 메시지 기억", 여러 방을 모아 보는 자리(설정 목록)는 "봇 기억".
// hangul-ok-start
export const BOT_MEMORY_ALL = '봇 기억';
/** 방 하나의 기억 이름: 채널 기억 | 다이렉트 메시지 기억 | (모름) 봇 기억 */
export const botMemoryName = (room, t = koT) => t('bots.core.memoryName', { kind: roomKind(room) });
export const BOT_REMEMBERED = '기억했어요';
export const BOT_PLATFORM = '기본 플랫폼';
// 기본 플랫폼의 '봇 쉬기'(none) 선택지 이름: 설정 › 봇(Mac·폰)에서 한눈에 알아보게 짧게(2026-12 사용자 요청)
export const BOT_PLATFORM_NONE = '사용 안 함';
/** 채널·다이렉트 메시지 정보의 줄 이름: 이 채널의 봇 플랫폼 / 이 다이렉트 메시지의 봇 플랫폼 */
export const botPlatformHere = (room, t = koT) => t('bots.core.platformHere', { where: thisRoom(room, '의', t) });
export const FOLLOW_DEFAULT = '기본 따르기';
export const BOT_CHAIN_LIVE = '봇끼리 대화 중';
export const BOT_CHAIN_STOP = '멈추기';
export const BOT_HELD = '봇끼리 이어 부르기가 3번을 넘었어요. 이어서 진행할까요?';
// 한 줄기(사람 글에서 시작한 봇끼리 대화)에서 봇이 봇을 부른 횟수가 상한(서버 BOT_CHAIN_CALLS_MAX)을 넘어 걸어 둔 호출(meta.botHeldWhy 'budget')
export const BOT_HELD_BUDGET = '이 봇끼리 대화에서 봇을 8번 넘게 불렀어요. 이어서 진행할까요?';
// hangul-ok-end
export const botHeldText = (meta, t = koT) => t(meta?.botHeldWhy === 'budget' ? 'bots.core.heldBudget' : 'bots.core.held');
// 봇 글이 부른 봇 가운데 서버가 뺀 것과 그 까닭(meta.botCallsSkipped). 사람이 부를 때의 "남이 부르기 한도 없음"과 달리, 봇 글 하나는 봇 둘까지 불러요.
export const BOT_SKIPPED = {
// hangul-ok-start
  chain_off: '이 채널은 봇끼리 부르기가 꺼져 있어요.', // 봇끼리 부르기는 채널에만 있어요
  others_off: '봇 주인만 부를 수 있는 봇이에요.',
  offline: '봇이 꺼져 있어요.',
  old_app: '지금 부를 수 없는 봇이에요.', // 봇 주인의 앱이 봇끼리 부르기를 모르는 판이에요(부른 사람이 할 일은 없어요)
  fanout: '한 번에 봇을 2개까지 부를 수 있어요.',
// hangul-ok-end
};
/** 방 하나의 기억을 기기 사본으로 다시 맞추다 사라진 줄이 있을 때의 알림(없으면 조용히 맞춰요). 방을 모르면 "봇 기억" */
export const botMemoryRestored = (room, t = koT) => t('bots.core.memoryRestored', { name: botMemoryName(room, t) });
// hangul-ok-start
export const BOT_CONTINUE = '이어 하기';
export const BOT_CHAIN_USAGE = '봇끼리 대화로 불린 횟수';
/** 봇 호출 상태 글(호출 글 아래 줄). failed 는 까닭이 있으면 botFailureText 를 써요. */
export const BOT_CALL_STATES = {
  working: '답변 준비 중', review: '공유 전 검토 중', waiting: '주인의 확인을 기다려요',
  declined: '답변을 공유하지 않았어요.', failed: '답변을 받지 못했어요.',
  held: '이어 하기를 기다려요', stopped: '봇끼리 대화를 멈췄어요', halted: '답변을 멈췄어요.',
// hangul-ok-end
};
/**
 * 봇 호출 상태 글(주인 이름이 들어가는 것은 이름을 넣어요: waiting 은 "○○님의 확인을 기다려요", 보는 사람이 주인이면 "내 확인을 기다려요").
 * web: 답을 준비하며 웹을 찾는 중인지(app/src/lib/botDoing.js). 준비 중일 때만 봐요.
 * chain: 봇 글이 부른 호출(봇끼리 대화)인지. 멈춤(stopped)은 사람이 부른 것이면 "답변을 멈췄어요."예요
 */
export function botCallStateText(state, { owner = null, mine = false, chain = false, web = false } = {}, t = koT) {
  if (state === 'working' && web) return t('bots.core.state.web');
  if (state === 'stopped' && !chain) return t('bots.core.state.halted');
  if (state === 'waiting') return mine ? t('bots.core.state.waitingMine') : owner?.name ? t('bots.core.state.waitingOf', { name: String(owner.name).trim() }) : t('bots.core.state.waiting');
  return Object.hasOwn(BOT_CALL_STATES, state) ? t(`bots.core.state.${state}`) : '';
}

/**
 * 이 부르기를 멈출 수 있는지(상태 줄과 글 아래 줄의 [멈추기], 서버 bot-stop): 내가 부른 봇과 내 봇. 봇 글이 부른 것은 봇끼리 대화라 줄기째 멈춰요(botChain.mjs activeChains).
 * 공유 전 검토·주인 확인을 기다리는 것은 부른 사람만요(봇 주인은 그 확인 카드에서 정해요).
 */
export function canStopBotCall(m, ownerId, { meId, features } = {}) {
  if (features?.botStop !== true || !m || m.authorIsAi) return false;
  const state = m.meta?.aiMentionStates?.[ownerId], asked = m.authorId === meId, mine = ownerId === meId;
  return ['pending', 'working'].includes(state) ? asked || mine : ['review', 'waiting'].includes(state) && asked && !mine;
}

/**
 * 같은 글로 그 봇을 다시 부를 수 있는지(실패 줄 끝의 ↻, 서버 bot-again): 내가 부른 글이고, 까닭을 모르거나 그때만의 일일 때.
 * 주인이 하지 않기로 했거나 비밀값 때문에 올리지 않은 것은 다시 불러도 같아서 두지 않아요. 안전 실행은 고칠 수 있는 주인에게만요.
 */
export function canCallBotAgain(m, ownerId, { meId, features } = {}) {
  if (features?.botAgain !== true || !m || m.authorIsAi || m.authorId !== meId || m.meta?.aiMentionStates?.[ownerId] !== 'failed') return false;
  const reason = m.meta.aiMentionFailures?.[ownerId] || '';
  return ['', 'owner_busy', 'owner_timeout', 'consent_off'].includes(reason) || (reason === 'isolation_failed' && ownerId === meId);
}

// 서버가 다시 부르기를 받지 않은 까닭 가운데, 이 글로는 다시 불러도 같은 것(봇이나 대화가 바뀜).
// not_found: 앱을 켜 둔 채 이 기능이 없는 서버로 되돌아감(features 는 로그인·앱 시작 때만 받아요)
const AGAIN_OVER = ['ai_mention_unavailable', 'ai_unavailable', 'dm_unavailable', 'game_thread_closed', 'archived', 'no_message', 'not_found'];
/** 이 오류를 받으면 ↻ 를 숨길지. 주인의 Mac 이 꺼져 있는 것처럼 곧 달라질 수 있는 일이면 남겨요. */
export const callAgainOver = (code) => AGAIN_OVER.includes(code);

/** 봇 글이 부른 봇 가운데 서버가 뺀 것의 까닭 글(모르는 까닭이면 ''). */
export const botSkippedText = (why, t = koT) => (Object.hasOwn(BOT_SKIPPED, why) ? t(`bots.core.skipped.${why}`) : '');

/**
 * 봇이 답하지 못한 까닭과 해결 방법(서버 meta.aiMentionFailures 의 까닭). 모르는 까닭이면 ''.
 * owner: 봇 주인 구성원 줄({ name, botAlias }), platform: 그 봇의 플랫폼 이름, mine: 보는 사람이 봇 주인인지, asked: 보는 사람이 부른 사람인지
 */
export function botFailureText(reason, { owner = null, platform = '', mine = false, asked = false } = {}, t = koT) {
  const who = owner?.name ? String(owner.name).trim() : '';
  const p = { who, platform, bot: botNameOf(owner || {}, t) };
  // 남이 부른 호출의 실행 전 승인 카드(격리를 확인하지 않은 플랫폼, 2b)
  // owner_timeout: 옛 앱(봇 승인 카드가 30분 뒤 끝나던 판)이 남긴 기록. 지금 카드는 기한이 없어 새로 생기지 않아요.
  // secret_withheld: 봇 답에 비밀값처럼 보이는 것이 있어 가리려 했지만 다 가리지 못해 올리지 않음(내보내기 검사, 2b).
  //   화면은 이 글 앞에 "○○님의 봇 · "을 붙여요. 봇 이름을 되풀이하지 않아요(실제 화면 확인에서 찾음).
  // acp_others_off: 예전 판의 주인 Mac 이 남긴 까닭(3a-2 에서 그 스위치를 없앰): 옛 글에서만 보이고, 지금 할 일이 없어 답하지 못했다고만 해요.
  // consent_off: 부른 사람이 보내기 허용을 거둠(또는 그사이 봇의 플랫폼이 바뀜). 까닭은 부른 사람에게만 보여요(↻ 를 누르면 허용을 다시 물어요)
  if (reason === 'consent_off') return t(`bots.core.fail.consent_off.${asked ? 'asked' : 'other'}`, p);
  if (reason === 'acp_others_off') return t('bots.core.fail.isolation_failed.other', p);
  if (!['owner_declined', 'owner_timeout', 'owner_busy', 'secret_withheld', 'isolation_failed'].includes(reason)) return '';
  return t(`bots.core.fail.${reason}.${mine ? 'mine' : 'other'}`, p);
}

// ── 안전 확인 표(설정 › 봇 › 안전 확인, Mac·폰 같은 글, docs/ACP.md "안전 실행")
// hangul-ok-start
export const ISOLATION_TITLE = '안전 확인';
export const ISOLATION_LABEL = { ok: '확인함', stale: '다시 확인 필요', failed: '실패', unknown: '확인 전', missing: '확인 전', checking: '확인하는 중' };
// hangul-ok-end
/** 표 줄 차례: 확인함·다시 확인 필요·실패·확인 전을 먼저, 설치 안 됨은 뒤에(설치된 것이 위로).
    keep: 처음 보인 줄의 id 차례. 주면 확인하는 동안 상태가 바뀌어도 줄이 오르내리지 않고, 새로 생긴 줄만 뒤에 붙어요. */
export function isolationRows(rows, keep = []) {
  const rank = { ok: 0, checking: 1, stale: 1, failed: 2, unknown: 3, missing: 4 };
  const at = (r) => { const i = keep.indexOf(r.id); return i < 0 ? keep.length + (rank[r.state] ?? 5) : i; };
  return [...(Array.isArray(rows) ? rows : [])].sort((a, b) => at(a) - at(b));
}
/** [모두 확인] 대상: 설치된 줄 가운데 지금 확인하고 있지 않은 것, 표 차례대로 */
export const isolationCheckTargets = (rows, keep) => isolationRows(rows, keep).filter((r) => r.state !== 'missing' && r.state !== 'checking').map((r) => ({ id: r.id, name: r.name }));
/** 지금 확인하고 있는 줄이 있는지(줄 단추로 시작했거나, 설정을 닫았다 다시 열었을 때 메인이 아직 확인 중인 것) */
export const isolationBusy = (rows) => (Array.isArray(rows) ? rows : []).some((r) => r.state === 'checking');
/** [모두 확인]이 끝난 뒤 알림. results: [{ name, ok, why? }]. 실패가 있으면 첫 실패의 까닭을 둘째 줄에 붙여요(연결 안 됨처럼 표에 남지 않는 까닭도 알 수 있게). */
export function isolationSummary(results, t = koT) {
  const list = Array.isArray(results) ? results : [];
  if (!list.length) return t('bots.core.isoAll.none');
  const failed = list.filter((r) => !r.ok);
  if (!failed.length) return t('bots.core.isoAll.allOk', { n: list.length });
  const why = failed.find((r) => r.why);
  return `${t('bots.core.isoAll.some', { n: list.length, ok: list.length - failed.length, names: failed.map((r) => r.name).join(', ') })}${why ? `\n${why.name}: ${why.why}` : ''}`;
}

// 메시지 알림(새 메시지·멘션·스레드 답글·답장·질문·답변)은 "○○ 님이 메시지를 보냈어요" 같은 문장 대신 보낸이와 실제 내용을 보여요.
// 이 기기가 그 메시지를 풀었을 때(body 가 있을 때)만이고, 풀지 못하면 예전 문장을 그대로 써요(messageAlert 가 null).
// 글은 읽을 때 번역해요(언어가 바뀌어도 따라가게): 마지막 자리 t 를 주지 않으면 지금 언어예요.
const MESSAGE_TAGS = ['chat', 'mention', 'thread', 'reply', 'question', 'answer'];

// 보낸이 이름을 한 줄로 다듬어요(제어·방향 바꾸기 글자를 빼고 40자까지, notificationLine). 알림 제목·문장 모두 같게.
const nameLine = (from) => Array.from(notificationLine(from)).slice(0, 40).join('');

/**
 * 알림의 보낸이 이름(조사 없이): 서비스 봇은 "서비스 봇 ‘X’", 봇은 "X · 봇"(이름이 이미 '봇'으로 끝나면 그대로), 사람은 이름.
 * 이름은 한 줄로 다듬어요(제어·방향 바꾸기 글자를 빼고 40자까지, notificationLine): 이름으로 알림 제목을 속이지 못하게.
 */
export function senderName(from, bot = false, svc = false, t = koT) {
  const name = nameLine(from);
  if (svc) return t('desktop.notify.svcSender', { name });
// hangul-ok-start
  return bot && !/봇$/.test(name) ? t('desktop.notify.botSender', { name }) : name;
// hangul-ok-end
}

/**
 * 서버가 준 보낸이(알림·내 차례)의 이름. 별칭 없는 봇의 from 은 저장하는 한국어 이름("○○님의 봇")이라, 함께 온 주인 이름(botOwner)으로 지금 언어의 이름을 만들어요.
 */
export const senderFrom = (m, t = koT) => (m?.fromBot && !m.fromSvc && typeof m.botOwner === 'string' ? defaultBotName(m.botOwner, t) : m?.from || '');

/**
 * 내용을 보여 줄 메시지 알림이면 { title: 보낸이(· 종류·키워드), body: 본문 한 줄 }, 아니면 null.
 * m: 알림({ kind, from, fromBot?, fromSvc?, keyword?, body })
 */
export function messageAlert(m, t = koT) {
  if (!m || !MESSAGE_TAGS.includes(m.kind) || !m.from) return null;
  const body = notificationLine(m.body || '');
  if (!body) return null;
  const tag = m.keyword ? t('desktop.notify.tagKeyword', { keyword: m.keyword }) : m.kind === 'chat' ? '' : t(`desktop.notify.tag.${m.kind}`);
  return { title: [senderName(senderFrom(m, t), m.fromBot, m.fromSvc, t), tag].filter(Boolean).join(' · '), body };
}

/** 알림 줄에 둘째 줄로 붙일 곳(채널 이름): 다이렉트 메시지처럼 곳 이름이 보낸이 이름과 같으면 빼요(“동료 / 동료 / 내용”이 되지 않게). */
export const alertPlace = (m) => (m?.roomTitle && m.roomTitle !== m.from ? m.roomTitle : '');

