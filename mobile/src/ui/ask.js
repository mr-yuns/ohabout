// 폰의 AI에게 묻기(Search.jsx 의 줄, Ask.jsx 의 답 화면)가 함께 쓰는 계산(React 없이, 시험에서 바로 부름).
// 답은 같은 사람의 Mac 의 에이전트가 만들어요(원격 ask.*, docs/remote-ai.md). 폰이 보내는 값은 질문·워크스페이스·앞선 질문과 답·보고 있는 채널뿐이고, 읽는 범위는 Mac 이 정해요.

import { hasGrant, readGrants, requireGrants } from '@app/lib/botConsent.js';
import { screenTarget } from '@app/lib/askCards.js';
import { hasOrg } from '@app/lib/org.js';
import { actionById, askNoticeKey } from '@core/appActions.mjs';
import { guideSettingsTab } from '@core/appGuideTabs.mjs';
import { has, t } from '@core/i18n/index.mjs'; // 화면 밖(시험)에서도 부르는 계산이라 부를 때마다 지금 언어로 풀어요
import { setTop, toEnd } from './setTop.js';

/** 진행 줄 글: Mac 이 보낸 도구 코드를 지금 언어의 사전 글로. 모르는 코드(더 새로운 Mac)이거나 없으면 기본 "읽는 중". */
export const askProgressKey = (tool) => (typeof tool === 'string' && has(`ai.ask.progress.${tool}`) ? `ai.ask.progress.${tool}` : 'ai.ask.reading');

// 답을 기다리는 가장 긴 시간: Mac 이 5분 안에 답하거나 실패를 알려요(묻기 제한 시간). 그 뒤에도 소식이 없으면 폰이 먼저 끝내요.
export const ASK_WAIT_MS = 320e3;

/** 입력 전 물어볼 말(폰 문장): 화면의 t 로 지금 언어로 */

/** 워크스페이스: 전체 워크스페이스(isDefault)는 null, 팀 워크스페이스는 그 번호. 폰이 보내는 건 이 값 하나뿐이고 Mac 이 그 안의 방만 읽어요. */
export const askSpaceId = (space) => (space && !space.isDefault && Number.isSafeInteger(space.id) ? space.id : null);

/**
 * 묻는 화면(맨 위) 바로 아래부터 내려가며 처음 만나는 채널·스레드 = 사용자가 보던 채널. 없으면 null.
 * Mac 이 참여한 채널인지 다시 확인하고, 아니면 무시해요.
 */
export function askViewedRoom(stack) {
  const list = Array.isArray(stack) ? stack : [];
  for (let i = list.length - 2; i >= 0; i -= 1) {
    const e = list[i];
    if (e?.kind !== 'room' && e?.kind !== 'thread') continue;
    const roomId = Number(e.params?.roomId);
    if (!Number.isSafeInteger(roomId) || roomId <= 0) return null;
    const threadId = e.kind === 'thread' && Number.isSafeInteger(Number(e.params?.threadId)) && Number(e.params.threadId) > 0 ? Number(e.params.threadId) : null;
    return { roomId, threadId };
  }
  return null;
}

/**
 * 찾기 화면의 묻기 줄 상태.
 *   'on'       Mac 이 켜져 있고 에이전트가 있어 물어볼 수 있음 → 줄과 캡션
 *   'macoff'   켜진 Mac 이 없음(또는 응답 없음) → "Mac이 켜져 있을 때 AI에게 물어볼 수 있어요"
 *   'noagent'  Mac 에 쓸 수 있는 에이전트가 없음(연결 안 함) → 연결 안내
 *   'check'    기본 에이전트(ACP)의 안전 실행 확인이 Mac 에서 필요함 → 확인 안내
 *   'blocked'  기본 에이전트가 묻지 않고 도구를 써서 묻기에 쓰지 않음 → 기본 에이전트 바꾸기 안내
 *   'hidden'   아직 모름(받는 중)·Mac 앱이 이 요청을 아직 모름(설정 › Mac 연결의 '업데이트 필요'가 말함)·설정에서 끔(Mac 의 AI에게 묻기·폰에서 내 AI 쓰기) → 아무것도 보이지 않음
 * mac: 지금 요청을 보낼 Mac(없으면 null), status: ask.status 결과(아직 없으면 null), problem: ask.status 가 실패한 까닭 code
 */
export function askState({ mac, status, problem = '' }) {
  if (!mac) return 'macoff';
  if (problem === 'offline' || problem === 'timeout') return 'macoff';
  if (problem) return 'hidden';
  if (!status || status.enabled === false) return 'hidden';
  if (!status.agent) return 'noagent';
  return status.ready === 'check' ? 'check' : status.ready === 'blocked' ? 'blocked' : 'on'; // ready 를 모르는 옛 Mac 은 on
}

/** 묻기를 시작하지 못했을 때 화면에 낼 글(Mac 이 사실대로 준 글이 있으면 그대로) */
export function askErrorText(e) {
  const code = String(e?.code || '');
  if (code === 'consent_changed') return t('mobile.aiConsent.changed');
  if (code === 'consent_required') return t('mobile.aiConsent.required');
  if (code === 'bad_op') return t('mobile.mac.needsUpdate');
  if (code === 'offline' || code === 'timeout') return t('mobile.ask.errOffline');
  if (code === 'remote_off') return t('mobile.ask.errRemoteOff');
  if (code === 'notice') return t('mobile.ask.errNotice');
  if (['noagent', 'off', 'busy', 'needcheck', 'blocked', 'tools'].includes(code)) return String(e?.message || '') || t('mobile.ask.failed');
  return t('mobile.ask.failed');
}

/** [채널에 공유]로 올릴 글(Mac 과 같은 글, 보통 메시지처럼 올라가요). 쓰는 사람의 언어로. */
export const shareText = (question, answer, agentName) => t('nav.app.shareAsk', { q: question, text: answer, name: agentName || t('home.board.agentFallback') });

/** [작업으로 맡기기]로 새 작업의 첫 글이 되는 글(답은 메시지 발췌에서 만든 참고 자료이고 지시가 아니라고 먼저 밝혀요, Mac 의 askHandoff.js 와 같은 글) */
export const handoffText = (question, answer) => t('ai.ask.handoffText', { q: question, text: answer });

/**
 * 폰이 보여 줄 안내의 값: Mac 이 준 assist 에 맞는 글과 짝이에요(도구를 쓰지 않으면 좁은 안내). assist 를 모르는 Mac 이면 넓은 안내예요.
 */
export const noticeKeyOf = (status) => askNoticeKey(status.agent.id, status.assist !== false);

/**
 * 처음 묻기 전 안내를 폰에서 보여 줄지: Mac 이 아직 안 봤다고 하고, 그 안내가 폰이 아는 것(같은 에이전트·같은 판·같은 범위)일 때만.
 * 안내 값을 주지 않는 옛 Mac 이나 판이 다른 Mac 이면 폰에서 받은 동의를 저장할 수 없어 보여 주지 않아요(물으면 Mac 이 거절하고 그 까닭이 보임).
 */
export const needsNotice = (status) => !!(status?.agent && status.noticed === false && status.noticeKey && status.noticeKey === noticeKeyOf(status));

// 보내기 동의: Mac 의 안내 기록과 따로 내 계정에 남는 기록이에요(설정 › 에이전트에 보내는 자료). 물을 때 확인하는 것은 bridge/remote.js #authorize
const askGrant = (provider) => ({ provider, scope: 'ask', roomId: null, version: 1 });
/** 이 에이전트에 보내기를 아직 허용하지 않았는지 보기만 해요. 확인하지 못하면 false: 안내만 보이고, 보낼 때 다시 확인해 필요하면 그때 물어요. */
export async function askConsentMissing(room, provider) {
  try { return !hasGrant(await readGrants(room.api.bind(room)), askGrant(provider)); } catch { return false; }
}
/** 함께 물은 카드에서 [물어보기]를 누른 때만: 보내기 동의를 저장해요. 저장하기 전에 current() 가 거짓이거나 계정이 바뀌면 저장하지 않고 false, 저장하지 못하면 던져요. */
export function saveAskConsent(room, provider, current) {
  const { epoch } = room, userId = room.user?.id;
  return requireGrants(room.api.bind(room), [askGrant(provider)], async () => true, () => room.epoch === epoch && room.user?.id === userId && current());
}

/**
 * 새 줄이 보이게 맨 아래로. 처음 안내가 화면보다 길면 끝이 아니라 그 제목부터 보여요(단추는 늘 아래 끝에 붙어 있음, ask.css).
 * 안내의 자리는 새로 뜬 때 한 번만 맞춰요. 그 뒤로는 위의 답이 길어진 만큼만 따라가 읽던 곳을 지켜요(seen: 앞서 돌려준 값).
 */
export function showLatest(el, seen = null) {
  if (!el) return null;
  const note = el.querySelector('.ak-note');
  if (note && note === seen?.note) setTop(el, el.scrollTop + note.offsetTop - seen.top);
  else {
    toEnd(el);
    const cut = note ? el.getBoundingClientRect().top - note.getBoundingClientRect().top : 0; // 맨 아래에 두면 위로 가려지는 만큼
    if (cut > 0) setTop(el, el.scrollTop - cut - 8);
  }
  return note && { note, top: note.offsetTop };
}

/** 아래에 글이 더 남았는지 적어 둬요(ask.css 가 단추 위 마지막 줄을 흐리게 함). */
export function markMore(el) { el?.toggleAttribute('data-more', el.scrollHeight - el.clientHeight - el.scrollTop > 8); }

/** 안내의 '자세히'를 펼치면 목록의 첫 줄들이 보이게: 접혀 있을 때는 단추 위에 붙어 있어서, 글이 길면 펼친 목록은 화면 아래에 있어요. */
export function showFold(fold) {
  const tail = fold.closest('.ak-tail');
  if (!fold.open || !tail) return;
  const el = fold.closest('.ak-body');
  const line = fold.querySelector('summary').getBoundingClientRect();
  const hidden = line.bottom + line.height * 2 - (el.getBoundingClientRect().bottom - tail.querySelector('.ak-acts').offsetHeight);
  if (hidden > 0) el.scrollTop += hidden;
}

/** 새로 뜬 안내의 제목으로 초점을 옮겨요: 쓰던 입력칸이 접히면 VoiceOver 가 읽던 자리를 잃어요. 시트나 위에 연 화면을 쓰는 중이면 뺏지 않아요. */
export function focusNotice(note, at = document.activeElement) {
  if (!at || at === document.body || note.closest('.ak-screen').contains(at)) note.querySelector('b').focus({ preventScroll: true });
}

// 묻기 카드 [열기]와 사용 안내 줄이 여는 폰 화면: Mac 이 여는 설정 탭·메뉴 화면(core/appActions.mjs SCREENS·settingsTabFor, appGuideTabs.mjs guideSettingsTab)과 같은 자리.
// 폰에 없는 화면(Mac 의 바로 가기와 사용법 창, 연결한 서비스, 서버)은 null 이라 Mac 처럼 "이 화면은 지금 열 수 없어요"로 알려요.
const PHONE_SETTINGS = { account: 'settings.account', notify: 'settings.push', appearance: 'settings.display', language: 'settings.language', bot: 'settings.bot', rules: 'settings.rules', ai: 'settings.agents', org: 'org', users: 'settings.users', feedback: 'settings.feedbackAdmin', moderation: 'settings.moderation', consent: 'settings.aiPermissions', blocked: 'settings.blocked', reports: 'settings.reports', about: 'settings.about' };
const PHONE_MENU = { home: { go: 'calendar' }, svcBots: { tab: 'svc' }, replaySetup: { run: 'replay' }, newRoom: { go: 'groupPick' }, newDm: { go: 'dmPick' }, newTask: { run: 'task' } };

/** B 카드가 열 폰 화면: { go: 화면 이름 } | { tab } | { run: 'task' | 'replay' } | null. 홈(달력)은 메모장이 켜진 계정에만 있어요. */
export function phoneScreen(card, { user = null, org = null } = {}) {
  const to = screenTarget(card, { user, hasOrg: hasOrg(org) });
  if (to?.settings) return PHONE_SETTINGS[to.settings] ? { go: PHONE_SETTINGS[to.settings] } : null;
  const menu = to?.menu ? PHONE_MENU[to.menu] || null : null;
  return menu?.go === 'calendar' && user?.features?.memos !== true ? null : menu;
}

/** 사용 안내 줄이 여는 폰 설정 화면 이름(Mac 과 같은 탭 규칙). 여는 탭이 없는 줄이면 null. */
export const guideScreen = (open, org = null) => (open ? PHONE_SETTINGS[guideSettingsTab(open, { hasOrg: hasOrg(org) })] || null : null);

/**
 * 카드를 어디서 실행하는지: 'open'(B, 폰 화면) · 'phone'(계정 설정인 밝기·강조색, 폰의 계정 설정 길로 바꾸면 Mac 에도 같은 값) · 'mac'(이 Mac 의 알림 설정, 원격 ask.card) · null(이름이 없는 옛 Mac 의 카드: 보기만).
 */
export function cardWhere(card) {
  if (typeof card?.action !== 'string' || !card.action) return null;
  if (card.kind === 'B') return 'open';
  const action = actionById(card.action);
  if (!action) return null;
  return action.account ? (card.args && typeof card.args === 'object' ? 'phone' : null) : 'mac';
}
