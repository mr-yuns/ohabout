// 내 AI 가 도는 '범위'의 이름(순수 함수). 범위는 채널(방 번호, 양의 정수)이거나 홈의 세션입니다.
// 홈의 세션은 `solo:<AI>:<세션 번호>` 로 적습니다. 세션 번호는 Claude·Codex 가 준 번호이거나, 아직 한 번도 보내지 않은 새 세션의 임시 번호(new-<uuid>)입니다.
// 조정부(orchestrator.mjs)는 방 번호와 이 이름을 같은 자리(줄·진행·승인)에 쓰고, 방 서버로 나가는 길과 방별 저장소는 홈의 세션에서 타지 않습니다.
// 화면에서 온 값은 soloNo() 로만 받습니다(방 번호 검사 roomNo 는 그대로 숫자만 받습니다).
import { CHAT_PLATFORM_IDS } from './agentPlatforms.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

// 홈 세션으로 쓰는 AI: Claude·Codex 와 ACP 로 붙는 플랫폼(electron/agentPlatforms.mjs). 터미널로만 여는 플랫폼은 세션 키가 없습니다.
const AIS = new Set(CHAT_PLATFORM_IDS);
// Claude·Codex 의 세션 번호(UUID 모양). 옵션처럼 보이게 "-" 로 시작할 수 없고, 경로 조각(/, .)이 들어갈 수 없습니다.
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const NEW_ID = /^new-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isSolo = (key) => typeof key === 'string' && key.startsWith('solo:');

// 터미널([터미널로 보기])이 세션을 쥘 때 쓰는 범위 이름(main.mjs 의 `terminal:<탭 번호>`).
export const isTerminalScope = (scope) => typeof scope === 'string' && scope.startsWith('terminal:');
// 글자가 필요한 곳(new Error(…)·템플릿)에서 지금 언어로 바뀌어요(모듈을 불러올 때 t 를 부르지 않음).
export const TERMINAL_BUSY = { toString: () => t('main.soloScope.terminalBusy') };

/**
 * 세션 번호를 견줄 수 있게 한 모양으로: UUID 모양(Claude 세션·Codex 스레드 번호)이면 소문자로 바꿉니다.
 * 대소문자만 다른 번호로 "채널이 쓰는 세션" 막기나 같은 세션의 두 줄 막기를 비켜 가지 못하게, 모든 비교는 이 값으로 합니다.
 */
export const normSessionId = (id) => (typeof id === 'string' && UUID.test(id) ? id.toLowerCase() : id);

/** 홈 세션의 범위 이름을 만듭니다. 모양이 맞지 않으면 '' 입니다. */
export function soloKey(ai, id) {
  return AIS.has(ai) && typeof id === 'string' && SESSION_ID.test(id) ? `solo:${ai}:${normSessionId(id)}` : '';
}

// 세션 번호로 지은 이름을 다른 세션이 이미 쓰고 있을 때의 이름: own-<세션 번호>, 그것도 쓰이면 own2-…
const OWN_ID = /^(own\d*)-(.+)$/;

/**
 * 플랫폼 목록에만 있는 세션(ohabout 정보가 없음)의 범위 이름. 되감거나 처음부터 다시 하면 이름은 그대로이고 세션이 바뀌어, 옛 세션 번호로 지은 이름이 새 세션을 가리켜요.
 * 그 이름을 옛 세션의 줄에 또 주면 옛 줄을 지울 때 지금 대화가 지워지므로, 비어 있는 이름을 찾아 줘요. 늘 같은 이름이 나와 목록을 다시 읽어도 바뀌지 않아요.
 * sessionAt(이름): 그 이름의 정보가 가리키는 세션 번호(아직 없으면 ''), 정보가 없으면 undefined
 */
export function rowKey(ai, id, sessionAt) {
  const sid = normSessionId(id);
  for (let n = 0; ; n += 1) {
    const key = soloKey(ai, n ? `own${n > 1 ? n : ''}-${sid}` : sid);
    const at = key && sessionAt(key);
    if (!key || at === undefined || at === sid) return key;
  }
}

/** 새 세션의 임시 번호로 범위 이름을 만듭니다. */
export const newSoloKey = (ai, uuid) => soloKey(ai, `new-${uuid}`);

/** 범위 이름을 풉니다: { ai, id, fresh } (fresh: 아직 Claude·Codex 의 세션 번호가 없는 새 세션). 모양이 맞지 않으면 null. */
export function parseSolo(key) {
  if (typeof key !== 'string' || key.length > 160) return null;
  const m = /^solo:([a-z0-9-]+):([^:]+)$/.exec(key);
  if (!m || !AIS.has(m[1]) || !SESSION_ID.test(m[2])) return null;
  const own = OWN_ID.exec(m[2]);
  const id = own ? `${own[1]}-${normSessionId(own[2])}` : m[2].startsWith('new-') ? `new-${normSessionId(m[2].slice(4))}` : normSessionId(m[2]);
  return { ai: m[1], id, fresh: NEW_ID.test(id) };
}

/** 이름에 적힌 세션 번호(아직 없는 새 세션·모양이 맞지 않으면 ''). ohabout 정보가 있으면 이름이 아니라 그 정보의 번호를 봐야 해요(SoloRunner.sessionOf). */
export function namedSession(key) {
  const p = parseSolo(key);
  return !p || p.fresh ? '' : OWN_ID.exec(p.id)?.[2] || p.id;
}

/** 플랫폼의 이름보다 앞서는 우리 이름: 내가 붙였거나(custom) 아직 플랫폼에 저장하지 못한(pending) 이름. 없으면 '' */
export const ownName = (meta) => ((meta?.custom || meta?.pending) && meta.name) || '';

/** 그 이름이 적은 세션이 이 세션인지. 같은 세션의 줄 이름은 달라질 수 있어(다른 세션이 쓰던 이름이 비는 등, rowKey) 이름끼리 견주지 않아요. */
export const namesSession = (key, ai, sid) => !!sid && parseSolo(key)?.ai === ai && namedSession(key) === normSessionId(sid);

/** 화면에서 온 범위 이름: 모양이 맞는 것만 받고, 세션 번호를 한 모양으로 맞춘 이름을 돌려줍니다(대문자 UUID 는 소문자로). */
export function soloNo(value) {
  const p = parseSolo(value);
  if (!p) {
    const e = localError(t('main.app.taskNumberIsntValid'));
    e.code = 'bad_input';
    throw e;
  }
  return `solo:${p.ai}:${p.id}`;
}

/** 범위가 화면에 보일 때의 이름: 채널이면 채널 이름, 에이전트 대화면 '에이전트 · 대화 이름'(docs/glossary.md 말씨). */
export const soloTitle = (name) => t('main.soloScope.agentTitle', { name: String(name || '').trim() || t('main.soloScope.newTask') });

/**
 * 대화 이름을 max 글자 안으로 줄여요. 넘치면 글자 중간에서 자르지 않고 마지막 띄어쓰기에서 끊고 "…"을 붙여요
 * (띄어쓰기가 앞쪽 절반보다 앞이면 max-1 글자에서 끊어요). 경로가 섞였으면 경로 앞에서 끊어요. 넘치지 않으면 그대로예요.
 */
export function clipName(text, max) {
  const chars = [...String(text ?? '')];
  if (!(max > 1) || chars.length <= max) return chars.join('');
  let cut = chars.slice(0, max - 1).join('');
  const sp = cut.lastIndexOf(' ');
  // 넘치는 부분에 경로가 섞였으면(첫 요청 글로 지은 이름 "… /private/tmp/…") 경로 앞에서 끊어요.
  const path = cut.search(/\s(?:~|\.{1,2})?\/\S/);
  if (path >= 4) cut = cut.slice(0, path);
  else if (sp >= max / 2) cut = cut.slice(0, sp);
  return `${cut.replace(/[\s,.:;·]+$/, '')}…`;
}
