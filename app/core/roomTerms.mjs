// 방 종류(채널·다이렉트 메시지)로 갈리는 화면 글을 한곳에서 정해요(docs/glossary.md "한 곳을 가리키는 글은 그 곳의 종류로").
// Mac 화면(app/src)·메인 프로세스(app/electron)·폰(mobile/src, @core/roomTerms.mjs)이 함께 쓰고, 방 서버는 같은 사본(server/src/roomTerms.mjs)을 써요.
// 서버 사본이 글자 하나까지 같아야 해서 app/test/roomTerms.test.mjs 가 견줘요. 다른 모듈을 가져오지 않아요(i18n 도 가져오지 않아요: 사전 ko 가 이 파일을 가져와요).
// 글을 그리는 함수는 마지막 자리에 보는 사람의 t 를 받아요(주지 않으면 한국어 글을 바로 만들어요). 한국어 글을 만드는 규칙은 koTerms 에 있고, 사전 ko 가 그걸 써요.
//
// 방 종류를 받는 자리(x)에는 아래 어느 것이든 넣을 수 있어요.
// - true / false: 다이렉트 메시지인지 아는 값(Mac·폰의 room.dm 을 !! 로)
// - 방 객체: kind 가 있으면 kind === 'dm'(서버 방 줄·방 목록 응답), 없으면 dm 칸(방 목록 응답은 다이렉트 메시지에만 dm 을 채움)
// - 문자열: 방 kind('dm' 이면 다이렉트 메시지)
// 종류를 알 수 없으면(null·undefined·빈 객체) 채널로 짐작하지 않고 종류 없는 말을 돌려줘요.

// 아래 한글은 모두 한국어를 만드는 데이터·규칙이에요(i18n 을 가져올 수 없어 한국어 판이 여기 있고, ko 사전 room.term 이 이 함수들(koTerms)을 불러 같은 글을 내요):
//   · CHANNEL·DIRECT·BOTH 이름표, 조사 규칙(josa·latinFinal), ko* 함수의 문장 틀: 한국어 말투 계산
//   · serviceBotNote: 서버가 저장하는 안내 글(기기를 떠나는 글, 늘 한국어)
// hangul-ok-start
export const CHANNEL = '채널';
export const DIRECT = '다이렉트 메시지';
/** 두 종류를 함께 가리키는 말: 문장 속 */
export const BOTH = '채널과 다이렉트 메시지';
/** 두 종류를 함께 가리키는 말: 좁은 자리 */
export const BOTH_SHORT = '채널·다이렉트 메시지';
// hangul-ok-end

/** 방 종류: 'dm' | 'channel' | null(알 수 없음) */
export function roomKind(x) {
  if (x === true) return 'dm';
  if (x === false) return 'channel';
  if (typeof x === 'string') return x ? (x === 'dm' ? 'dm' : 'channel') : null;
  if (!x || typeof x !== 'object') return null;
  if (typeof x.kind === 'string' && x.kind) return x.kind === 'dm' ? 'dm' : 'channel';
  if (x.dm) return 'dm';
  return 'dm' in x ? 'channel' : null;
}
/** 다이렉트 메시지인지(모르면 false) */
export const isDirect = (x) => roomKind(x) === 'dm';

/**
 * 한글이 아닌 끝 글자의 받침 짐작(읽는 소리 기준). → 0 받침 없음, 1 받침(ㄹ 아님), 8 ㄹ 받침, -1 판단이 서지 않음
 *   · 숫자: 0·3·6 은 받침, 1·7·8 은 ㄹ 받침(영·일·삼·육·칠·팔), 2·4·5·9 는 없음
 *   · 전부 대문자인 약어는 글자 이름으로: L·R 은 ㄹ, M·N 은 받침, 그 밖은 없음(OMP를, URL을)
 *   · 낱말: ng·m·n 받침, l ㄹ / 모음 뒤 ck·b·c·k·p·t 받침(Slack·Web·Mac·Grok·Copilot), 자음 뒤 b·c·k·p·t 는 없음(Amp·Agent)
 *     자음+e 는 le(ㄹ)·me·ne 만 받침(Google·Chrome·Cline), 그 밖은 없음(Claude·OpenCode·Goose)
 *     모음·y·r·s·x·d·f·v·z·g·h·w 로 끝나면 없음
 */
export function latinFinal(word) {
  const raw = String(word || '').trim().split(/\s+/).pop() || '';
  const ch = raw.slice(-1);
  if (/[0-9]/.test(ch)) return '178'.includes(ch) ? 8 : '036'.includes(ch) ? 1 : 0;
  if (/^[A-Z]{2,}$/.test(raw.replace(/[^A-Za-z]/g, '')) && /[A-Z]$/.test(raw)) return 'LR'.includes(ch) ? 8 : 'MN'.includes(ch) ? 1 : 0;
  const w = raw.toLowerCase();
  if (!/[a-z]$/.test(w)) return -1;
  if (/ng$/.test(w) || /[mn]$/.test(w)) return 1;
  if (/l$/.test(w)) return 8;
  if (/hub$/.test(w)) return 0; // GitHub(깃허브)·Hub(허브): 받침 없음
  if (/[aeiou]ck$/.test(w) || /[aeiou][bcpkt]$/.test(w)) return 1;
  if (/[^aeiouy][bcpkt]$/.test(w)) return 0;
  if (/[^aeiou]e$/.test(w)) return /le$/.test(w) ? 8 : /[mn]e$/.test(w) ? 1 : 0;
  if (/[aeiouyrsxdfvzghw]$/.test(w)) return 0;
  return -1;
}

/**
 * 받침에 맞춘 조사. pair 는 '받침 있을 때/없을 때'('이/가'·'을/를'·'은/는'·'과/와'·'으로/로'·'이나/나'·'이면/면'·'이라/라'·'이에요/예요'·'이어도/여도').
 * '으로/로' 는 ㄹ 받침에도 '로'. 받침과 상관없는 조사('의'·'에'·'에서'·'도'·'만')는 한 낱말로 주면 그대로 돌려줘요.
 * 끝 글자가 영문·숫자면 읽는 소리로(latinFinal), 그래도 판단이 서지 않으면 둘을 함께 적어요('을(를)', '(으)로').
 * Mac 화면의 josa(word, 받침 있을 때, 없을 때)(app/src/lib/format.js)도 이 함수를 써요.
 */
export function josa(word, pair) {
  const p = String(pair || '');
  if (!p.includes('/')) return p;
  const [withFinal, without] = p.split('/');
  const code = String(word || '').trim().slice(-1).charCodeAt(0);
  const final = code >= 0xac00 && code <= 0xd7a3 ? (code - 0xac00) % 28 : latinFinal(word);
// hangul-ok-start
  if (final < 0) return withFinal === '으로' ? '(으)로' : `${withFinal}(${without})`;
  if (withFinal === '으로') return final === 0 || final === 8 ? without : withFinal;
// hangul-ok-end
  return final === 0 ? without : withFinal;
}
const withJosa = (word, pair) => (pair ? word + josa(word, pair) : word);

/** 종류 이름: '채널' | '다이렉트 메시지' | (모름) '채널·다이렉트 메시지' */
function koRoomKindName(x) {
  const k = roomKind(x);
  return k === 'dm' ? DIRECT : k === 'channel' ? CHANNEL : BOTH_SHORT;
}

/** 종류 이름 + 조사: koRoomWord(r, '을/를') → '채널을' | '다이렉트 메시지를' | (모름) '채널·다이렉트 메시지를' */
const koRoomWord = (x, pair = '') => withJosa(koRoomKindName(x), pair);

/** "이 채널" | "이 다이렉트 메시지"(+조사). 모르면 "이곳"(+조사): koThisRoom(r, '의') → '이 채널의' | '이 다이렉트 메시지의' | '이곳의' */
// hangul-ok-start
const koThisRoom = (x, pair = '') => (roomKind(x) ? `이 ${koRoomWord(x, pair)}` : withJosa('이곳', pair));
/** 앞에서 말한 다른 방: "그 채널" | "그 다이렉트 메시지"(+조사). 모르면 "그곳"(+조사): koThatRoom(r, '에서') → '그 채널에서' | '그곳에서' */
const koThatRoom = (x, pair = '') => (roomKind(x) ? `그 ${koRoomWord(x, pair)}` : withJosa('그곳', pair));
// hangul-ok-end

/**
 * 한 방을 이름으로 가리킴(알림·확인 창). title 은 채널 이름, 다이렉트 메시지면 상대 이름(방 목록의 title 이 상대 이름).
 * → '‘배포 준비’ 채널' | '이동료 님과의 다이렉트 메시지' | (모름) '‘배포 준비’'(조사는 이름을 따름). 이름이 없으면 roomWord 와 같아요(모르면 '이곳').
 */
function koRoomPlace(x, title, pair = '') {
  const t = String(title ?? '').trim();
  const k = roomKind(x);
// hangul-ok-start
  if (!t) return k ? koRoomWord(x, pair) : withJosa('이곳', pair);
  if (k === 'dm') return `${t} 님과의 ${withJosa(DIRECT, pair)}`;
// hangul-ok-end
  if (k === 'channel') return `‘${t}’ ${withJosa(CHANNEL, pair)}`;
  return `‘${t}’${pair ? josa(t, pair) : ''}`; // 조사는 이름의 끝 글자를 따라요
}

// 자주 쓰는 고정 꼴(단추·칩·제목). 모르면 종류 없는 짧은 말.
/** 공유 단추: [채널에 공유] | [다이렉트 메시지에 공유] | (모름) [공유] */
// hangul-ok-start
const koShareLabel = (x) => (roomKind(x) ? `${koRoomKindName(x)}에 공유` : '공유');
/** 공유한 뒤의 칩: 채널에 공유함 | 다이렉트 메시지에 공유함 | (모름) 공유함 */
const koSharedChip = (x) => (roomKind(x) ? `${koRoomKindName(x)}에 공유함` : '공유함');
/** 정보 칸 탭·방 메뉴: 채널 정보 | 다이렉트 메시지 정보 | (모름) 정보 */
const koInfoTitle = (x) => (roomKind(x) ? `${koRoomKindName(x)} 정보` : '정보');
/** 떼어 낸 창: 채널로 돌아가기 | 다이렉트 메시지로 돌아가기 | (모름) 돌아가기 */
const koBackTo = (x) => (roomKind(x) ? `${koRoomWord(x, '으로/로')} 돌아가기` : '돌아가기');
/** 끌어 놓을 가운데 자리: 이 채널로 바꿔 보기 | 이 다이렉트 메시지로 바꿔 보기 | (모름) 이쪽으로 바꿔 보기 */
const koSwitchTo = (x) => (roomKind(x) ? `${koThisRoom(x, '으로/로')} 바꿔 보기` : '이쪽으로 바꿔 보기');
/** ⌘K 동작: 채널 열기 | 다이렉트 메시지 열기 | (모름) 열기 */
const koOpenLabel = (x) => (roomKind(x) ? `${koRoomKindName(x)} 열기` : '열기');
/** 목록 줄의 이름(더는 열 수 없는 방): 접근할 수 없는 채널 | 접근할 수 없는 다이렉트 메시지 | (모름) 접근할 수 없는 곳 */
const koGoneRoom = (x) => `접근할 수 없는 ${roomKind(x) ? koRoomKindName(x) : '곳'}`;
/** 목록의 대체 제목(이름이 없을 때): 이름 없는 채널 | 다이렉트 메시지 | (모름) 이름 없음 */
const koUnnamed = (x) => { const k = roomKind(x); return k === 'dm' ? DIRECT : k === 'channel' ? '이름 없는 채널' : '이름 없음'; };
// hangul-ok-end

/** 한국어 글(사전 ko 의 room.term 이 이 함수들을 써요). 화면과 알림은 아래 래퍼에 보는 사람의 t 를 넘겨 그 언어로 그려요. */
export const koTerms = { roomKindName: koRoomKindName, kindLabel: koRoomKindName, roomWord: koRoomWord, thisRoom: koThisRoom, thatRoom: koThatRoom, roomPlace: koRoomPlace, shareLabel: koShareLabel, sharedChip: koSharedChip, infoTitle: koInfoTitle, backTo: koBackTo, switchTo: koSwitchTo, openLabel: koOpenLabel, goneRoom: koGoneRoom, unnamed: koUnnamed };

// 보는 사람의 언어로: 마지막 자리 t 를 주면 사전(room.term)에서, 주지 않으면 한국어 글을 바로 만들어요. x 는 방 종류를 받는 자리, pair 는 한국어 조사(다른 언어는 따르지 않아요).
const term = (name) => (x, pair = '', t) => (t ? t(`room.term.${name}`, { kind: roomKind(x), pair }) : koTerms[name](x, pair));
export const roomKindName = (x, t) => term('roomKindName')(x, '', t);
export const roomKindLabel = (x, t) => term('kindLabel')(x, '', t);
export const roomWord = term('roomWord');
export const thisRoom = term('thisRoom');
export const thatRoom = term('thatRoom');
export const roomPlace = (x, title, pair = '', t) => (t ? t('room.term.roomPlace', { kind: roomKind(x), title, pair }) : koRoomPlace(x, title, pair));
export const shareLabel = (x, t) => term('shareLabel')(x, '', t);
export const sharedChip = (x, t) => term('sharedChip')(x, '', t);
export const infoTitle = (x, t) => term('infoTitle')(x, '', t);
export const backTo = (x, t) => term('backTo')(x, '', t);
export const switchTo = (x, t) => term('switchTo')(x, '', t);
export const openLabel = (x, t) => term('openLabel')(x, '', t);
export const goneRoom = (x, t) => term('goneRoom')(x, '', t);
export const unnamed = (x, t) => term('unnamed')(x, '', t);

// ---------- 서비스 봇(서비스 봇 설계안 7.5절)
/**
 * 서비스 봇을 두기·바꾸기·빼기 한 안내 줄(kind 'system', meta.event 'service_bot')의 글. 방 서버가 저장하는 본문과 Mac·폰 화면이 같은 함수를 써요.
 * meta: { action: 'place'|'replace'|'remove'|'left', bot: { id, name }, prev?: { id, name }, owner: { id, name }, byOwner?: bool }
 * who: true 면 화면이 앞에 "○○ 님이 "(한 사람)를 붙여요. left 는 주인이 나가거나 계정을 지워 빠진 것이라 붙이지 않아요.
 */
export function serviceBotNote(meta) {
  const m = meta && typeof meta === 'object' ? meta : {};
// hangul-ok-start
  const name = String(m.bot?.name || '').trim() || '서비스 봇';
// hangul-ok-end
  const quoted = `‘${name}’`;
  const owner = String(m.owner?.name || '').trim();
  switch (m.action) {
// hangul-ok-start
    case 'place': return { text: `서비스 봇 ${quoted}${josa(name, '을/를')} 두었어요`, who: true };
    case 'replace': {
      const prev = String(m.prev?.name || '').trim() || '서비스 봇';
      return { text: `서비스 봇을 ‘${prev}’에서 ${quoted}${josa(name, '으로/로')} 바꿨어요`, who: true };
    }
    case 'left': return { text: `${owner ? `${owner} 님이 나가서 ` : ''}서비스 봇 ${quoted}도 빠졌어요`, who: false };
    case 'remove':
    default:
      return { text: `${m.byOwner || !owner ? '' : `${owner}님의 `}서비스 봇 ${quoted}${josa(name, '을/를')} 뺐어요`, who: true };
// hangul-ok-end
  }
}
