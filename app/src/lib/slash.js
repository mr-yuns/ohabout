import { t as tNow } from '../../core/i18n/index.mjs';
// 입력칸 단축어: 맨 앞의 "/명령" 과, @ 목록에서 Shift+Enter 로 질문하기(순수 함수).

// names 의 첫 값이 목록에 보이는 이름입니다. 나머지는 같은 뜻으로 받는 다른 이름입니다.
export const SLASH_COMMANDS = [
  { id: 'ask', names: ['질문', 'q', 'ask'], get desc() { return tNow('misc.slash.ask'); } }, // hangul-ok: phase 3 (typed command name)
  { id: 'decide', names: ['판정', 'decide'], get desc() { return tNow('misc.slash.decide'); } }, // hangul-ok: phase 3 (typed command name)
  // 대화방 게임: 게임 고르기 창을 열어요(채널 본문에서만, 스레드에서는 명령 목록이 뜨지 않음).
  { id: 'game', names: ['게임', 'game'], get desc() { return tNow('misc.slash.game'); } }, // hangul-ok: phase 3 (typed command name)
];
// 채널 입력칸에만 있는 게임 이름 명령(design.md 1.1·2.1·2.2). args: 뒤에 쓴 글을 받으므로 띄어 써도 바로 실행하지 않고 보낼 때(Enter) 실행해요.
//   /돌림판 김밥, 라멘, 샐러드 → 설정 창 없이 바로 돌림판(항목이 2개 미만이면 채운 설정 창) · /돌림판 → 설정 창
//   /주사위 [제목] → 혼자 주사위를 굴려 바로 결과
export const GAME_SLASH_COMMANDS = [
  { id: 'game-wheel', game: 'wheel', args: true, names: ['돌림판', 'wheel'], get desc() { return tNow('misc.slash.wheel'); } }, // hangul-ok: phase 3 (typed command name)
  { id: 'game-dice', game: 'dice', args: true, names: ['주사위', 'dice'], get desc() { return tNow('misc.slash.dice'); } }, // hangul-ok: phase 3 (typed command name)
];
export const CHANNEL_COMMANDS = [...SLASH_COMMANDS, ...GAME_SLASH_COMMANDS];

// 한글은 낱자로 풀어서 견줍니다. "지" 까지만 쳐도 "질문" 의 앞부분으로 봅니다(입력 중인 글자 때문에 목록이 깜빡이지 않게).
const key = (s) => String(s || '').toLowerCase().normalize('NFKD');

/**
 * 입력칸 맨 앞에서 "/명령" 을 치는 중인지 봅니다. 글이 "/" 로 시작하고 커서가 그 첫 낱말 안에 있을 때만입니다.
 * @returns {{ query: string } | null}
 */
export function slashAt(text, caret) {
  const before = String(text || '').slice(0, caret ?? String(text || '').length);
  const m = /^\/([^\s/]*)$/.exec(before);
  return m ? { query: m[1] } : null;
}

// 목록에 보이는 이름: 보는 사람 언어의 이름(사전 misc.slash.name), 나머지 이름은 같은 뜻의 다른 이름으로 옆에 흐리게.
export function slashLabel(c) {
  const id = c.game || c.id;
  const shown = tNow('misc.slash.name.' + id);
  const name = c.names.includes(shown) ? shown : c.names[0];
  // 영어 이름을 보일 때는 한글 다른 이름(/질문)을 옆에 보이지 않아요(쳐도 그대로 받아요).
  const hangul = (n) => /[\u3131-\uD79D]/.test(n);
  return { name, aliases: c.names.filter((n) => n !== name && (hangul(name) || !hangul(n))) };
}

// 친 글자로 시작하는 명령들. 아무것도 안 쳤으면 모두.
export function matchSlash(query, list = SLASH_COMMANDS) {
  const q = key(query);
  return list.filter((c) => c.names.some((n) => key(n).startsWith(q)));
}

// 이름이 정확히 맞는 명령(없으면 null)
export function exactSlash(name, list = SLASH_COMMANDS) {
  const q = key(name);
  return (q && list.find((c) => c.names.some((n) => key(n) === q))) || null;
}

// 글 맨 앞의 "/명령" 낱말과 바로 뒤 공백을 지운 나머지
export function stripSlash(text) {
  return String(text || '').replace(/^\/[^\s/]*[ \t]*/, '');
}

/**
 * "/질문 " 처럼 명령을 다 치고 띄어 쓴 경우를 알아봅니다.
 * @returns {{ command: object, rest: string } | null}
 */
export function leadingSlash(text, list = SLASH_COMMANDS) {
  const m = /^\/([^\s/]+)[ \t]/.exec(String(text || ''));
  const command = m && exactSlash(m[1], list);
  return command ? { command, rest: stripSlash(text) } : null;
}

/** 보낼 글이 게임 이름 명령인지("/돌림판 김밥, 라멘" 처럼 뒤 글까지): { command, rest } | null */
export function gameSlash(text) {
  const m = /^\/([^\s/]+)(?:[ \t]+([\s\S]*))?$/.exec(String(text || '').trim());
  const command = m && exactSlash(m[1], GAME_SLASH_COMMANDS);
  return command ? { command, rest: (m[2] || '').trim() } : null;
}

/**
 * @ 목록에서 "질문하기"로 고른 경우: 치던 "@이름" 글자를 본문에서 뺍니다.
 * @param {string} text 지금 글
 * @param {number} start "@" 자리
 * @param {number} caret 커서 자리("@이름" 의 끝)
 * @returns {{ text: string, caret: number }}
 */
export function removeMention(text, start, caret) {
  const src = String(text || '');
  const head = src.slice(0, Math.max(0, start));
  let tail = src.slice(Math.max(start, caret));
  // "@이름" 을 뺀 자리에 공백이 두 번 겹치지 않게 합니다.
  if (!head || /\s$/.test(head)) tail = tail.replace(/^[ \t]+/, '');
  return { text: head + tail, caret: head.length };
}
