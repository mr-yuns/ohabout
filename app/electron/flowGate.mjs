// 남의 글이 섞인 흐름 작업 차례의 확인(docs/flow-design.md). 순수 함수만 둬요.
// - 흐름 작업은 담당자의 작업 공간 세션에서 담당자가 고른 승인 방식으로 돌아요(예전의 "남의 글 다루기" 스위치와 흐름 작업 전용 승인 방식은 없앴어요).
// - 그 방식이 "모든 권한 건너뛰기"(묻지 않고 실행)이고 그 차례에 남의 글(flow_input 펜스)이 들어 있으면 실행 전에 주인 확인 카드를 한 번 띄워요.
// - [묻고 실행]은 그 차례만 플랫폼의 "매번 묻기"에 해당하는 방식으로 돌려요(ASK_MODE). 다음 차례는 원래 방식으로 돌아가요.
//   Codex 는 차례마다 권한 프로필을 바꿀 수 없어(aiSession.mjs 머리 주석) 고른 프리셋을 읽기 전용(고칠 때 물음)으로 바꿔 그 스레드를 다시 이어 가요(threadScopeProblem → 내려놓고 다시 잇기).
//   ACP 는 ohabout 의 승인 방식을 매번 묻기로 두고, 에이전트 설정 가운데 묻지 않게 하는 값(yolo·Autopilot 등)을 그 차례만 끄게 해요(acp.mjs calm).
//   어느 플랫폼이든 그렇게 맞출 수 없으면 조용히 원래 방식으로 돌리지 않고 실행하지 않아요(실행부가 오류로 끝냄).
// 플랫폼 이름을 조건문에 쓰지 않고, 표(WIDE_MODE·ASK_MODE·FOLLOW_WIDE)로만 달라요. 모든 CHAT_PLATFORM_IDS 가 표에 있어요(시험).
import { ACP_PLATFORM_IDS, CHAT_PLATFORM_IDS } from './agentPlatforms.mjs';
import { MODE_KEY, WIDE_MODE, claudeMode } from './aiOptions.mjs';
import { riskyChoice, unclearChoice } from './ai/acpOptions.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

/** 그 플랫폼의 "매번 묻기"(이 차례만 쓰는 승인 방식 값). */
export const ASK_MODE = Object.freeze({ claude: 'default', codex: 'read-only', ...Object.fromEntries(ACP_PLATFORM_IDS.map((id) => [id, ''])) });

/**
 * 승인 방식을 고르지 않아 플랫폼 설정을 따르는 경우('' 값)에 그 설정이 묻지 않는 방식인지. 모르면(읽지 못함) 묻지 않는 것으로 봐요(카드를 띄움).
 * ctx: { userMode: 내 Claude 설정의 권한 모드, own: 내 Codex 설정(ownAccess) 또는 null(읽지 못함) }
 * ACP 의 '' 는 따르기가 아니라 ohabout 의 "매번 묻기"예요.
 */
const FOLLOW_WIDE = Object.freeze({
  claude: (opts, ctx) => claudeMode(opts, ctx?.userMode || '') === 'bypassPermissions',
  codex: (opts, ctx) => !ctx?.own || ctx.own.sandbox === 'danger-full-access' || ctx.own.approvalPolicy === 'never',
  ...Object.fromEntries(ACP_PLATFORM_IDS.map((id) => [id, () => false])),
});

/** ACP 설정 값(모드 등) 하나가 에이전트를 묻지 않고 실행하게 하는지(고를 목록을 모를 때: 설정 id 와 값, 플랫폼 표로만 봄). */
const wideValue = (ai, id, v) => typeof v === 'string' && riskyChoice({ id }, v, ai);
const riskyConfig = (ai, opts) => Object.entries(opts?.config && typeof opts.config === 'object' ? opts.config : {}).some(([id, v]) => wideValue(ai, id, v));

/**
 * 이 차례가 "모든 권한 건너뛰기"(묻지 않고 실행)로 도는지(순수). 모르는 플랫폼은 묻지 않는 것으로 봐요(카드).
 * ai: 플랫폼 id · opts: 그 방의 승인 방식 묶음(scopedAiOptions) · ctx: { userMode, own }
 */
export function wideTurn(ai, opts = {}, ctx = {}) {
  const [key, value] = WIDE_MODE[ai] || [];
  if (!key || !Object.hasOwn(FOLLOW_WIDE, ai)) return true;
  const chosen = String(opts?.[key] || '');
  if (chosen === value) return true;
  if (ACP_PLATFORM_IDS.includes(ai) && riskyConfig(ai, opts)) return true; // ACP 에이전트 설정(모드 등)이 묻지 않게 하는 값이면
  if (chosen) return false;
  return FOLLOW_WIDE[ai](opts, ctx);
}

/**
 * ACP 세션을 열기 전에 그 차례가 묻지 않는 설정으로 돌지 미리 봐요(순수, 3a-2 후속: 첫 차례가 실행부에서 멈췄다가 카드로 이어지지 않게).
 * src: { settings, live } — 열린 세션의 목록(live: 지금 값 그대로)이거나 마지막에 받은 목록(ohabout 이 차례 전에 쓸 값 config 를 얹어 봄). 모르면 false
 * (그때는 실행부의 guardWide 가 보내지 않고 카드로 이어 가요).
 */
export function acpWidePredict(src, config = {}, ai = '') {
  const list = Array.isArray(src?.settings) ? src.settings : [];
  const chosen = config && typeof config === 'object' ? config : {};
  return list.some((s) => unclearChoice(s, src?.live ? s.current : (typeof chosen[s.id] === 'string' && chosen[s.id]) || s.current, ai));
}

/** [묻고 실행]: 이 차례만 쓰는 승인 방식 묶음(원래 묶음은 바꾸지 않음). calm: ACP 에이전트 설정의 묻지 않는 값을 이 차례만 끔. */
export function askTurnOptions(ai, opts = {}) {
  const key = MODE_KEY[ai];
  if (!key || !Object.hasOwn(ASK_MODE, ai)) throw Object.assign(localError(t('main.flowGate.platformCantRunAsk')), { friendly: true, code: 'ask_unsupported' });
  const out = { ...opts, [key]: ASK_MODE[ai] };
  if (Object.hasOwn(out, 'collab')) out.collab = '';
  if (ai === 'codex') out.reviewer = 'user'; // 내 설정이 자동 검토여도 이 차례는 이름대로 사람에게 물어요
  if (ACP_PLATFORM_IDS.includes(ai)) {
    const config = { ...(opts?.config || {}) };
    for (const [k, v] of Object.entries(config)) if (wideValue(ai, k, v)) delete config[k];
    out.config = config;
  }
  return out;
}

/**
 * 이 프롬프트에 남의 글이 들어 있는지: 흐름 입력 펜스(`<flow_input_<무작위>>`, 글쓴이가 내가 아닌 글)나
 * ohabout 이 링크에서 읽어 붙인 참고 문서 펜스(`<reference_document_<무작위>>`, 바깥 글)가 있으면 그래요(prompts.fence).
 */
export const hasFlowInput = (prompt) => /<(?:flow_input|reference_document)_[0-9a-zA-Z]+>/.test(String(prompt || ''));

/** 시험·문서용: 표가 모든 대화 플랫폼을 덮는지. */
export const GATE_PLATFORMS = CHAT_PLATFORM_IDS;

/**
 * 확인 카드의 답(run·ask·deny)과 그 차례의 승인 방식 바꾸기. → { go: boolean, ask: boolean }
 * 카드가 필요 없으면(answer null) 원래 방식 그대로 돌아요.
 */
export function gateDecision(answer) {
  if (answer === null || answer === undefined) return { go: true, ask: false };
  if (answer === 'run') return { go: true, ask: false };
  if (answer === 'ask') return { go: true, ask: true };
  return { go: false, ask: false };
}
