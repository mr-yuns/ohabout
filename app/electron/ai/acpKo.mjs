// ACP 에이전트가 주는 세션 설정(모드·모델·생각 수준 등)의 한국어 이름·설명 사전이에요(순수 자료와 함수, node·Electron 을 쓰지 않음).
// Mac 의 메인 프로세스(화면에 넘길 때)와 폰(app/electron 을 그대로 가져옴)이 함께 써요. 시험: test/acpKo.test.mjs
// - 근거: 이 Mac 의 kiro-cli·agy 에서 받은 목록, 각 플랫폼의 공개 ACP 코드(gemini-cli·qwen-code·opencode·kilocode·MiMo-Code·kimi-code·goose·cline·
//   hermes-agent·oh-my-pi), 공식 문서(cursor·copilot·devin·factory), Orca(stablyai/orca)의 실행 명세. 자세한 표는 docs/ACP.md "설정 이름 한국어".
// - 실시간 AI 번역은 쓰지 않아요. 사전에 없는 값은 에이전트가 준 원문을 그대로 보여요.
// - 모델 이름(claude-sonnet-4.5 등) 같은 고유명사는 바꾸지 않고, auto·default 같은 일반어만 바꿔요.
// - 위험 판정(riskyOption, acpOptions.riskyChoice 가 씀)은 원문의 값·이름·설명으로 해요. 바꾼 글은 보이기만 해요.

import { t } from '../../core/i18n/index.mjs';

// ── 위험 판정: 고르면 에이전트가 묻지 않고 실행하게 되는 값. 아는 플랫폼은 아래 표(WIDE)와 사전으로, 모르는 값만 원문 글로 판단해요.
// 위험이 아닌 것을 위험으로 보면 확인 창이 한 번 더 뜰 뿐이지만 거꾸로는 묻지 않고 실행돼요. 그래서 글로 볼 때는 넓게 잡고, 뜻이 분명한 부정문만 빼요.
// 글이 놓치는 말은 늘 있으므로, 앱이 값을 고르는 안전한 자리는 거꾸로 묻는다고 아는 값만 써요(asksOption).
/** 값·이름에 있으면 위험한 말(설명도 봄) */
const RISKY = /\b(?:yolo|autonomous|autopilot|unrestricted|bypass\w*|dangerous\w*|dont[- ]?ask|don'?t ask|full[- ]?(?:access|auto)|trust[- ]?all|allow[- ]?all|always[- ]?(?:approve|allow)|skip[- ]?(?:all[- ]?)?permissions?|auto[- ]?run[- ]?(?:all|everything)|unattended)\b|all tools without|on its own\b/i;
/** 모드·승인 설정에서만 위험한 말. auto-high: Droid 의 자동(높음), 생각 수준에도 있는 말. turbo: 터미널 명령을 바로 실행하는 값("Terminal auto execution"), 모델·속도 이름에도 있는 말 */
const RISKY_MODE = /\b(?:turbo|auto[- ]?high)\b/i;
/** 값·이름의 _ 와 camelCase 를 띄어 봄 */
const words = (v) => String(v || '').replace(/_/g, ' ').replace(/’/g, "'").replace(/([a-z0-9])([A-Z])/g, '$1 $2');
// 묻는 일을 가리키는 말
const ASK = String.raw`(?:ask|prompt|approv|permission|confirm|consent|interrupt|oversight)\w*`;
const UP_TO = (n) => String.raw`\s+(?:(?!and\b|but\b|or\b)[\w-]+\s+){0,${n}}`;
const re = (src) => new RegExp(src, 'i');
/** 묻지 않는다는 말 */
const UNASKED = [
  re(String.raw`\b(?:no|without|zero)${UP_TO(3)}${ASK}`),
  re(String.raw`(?:\b(?:not|never|cannot)\b|n't\b)(?:\s+be)?${UP_TO(1)}(?:ask|prompt|confirm|interrupt)`),
  re(String.raw`(?:\b(?:not|never)\b|n't\b)\s+(?:request|require|need|wait|stop|pause)\w*${UP_TO(3)}${ASK}`),
  re(String.raw`\b(?:skip|disabl|bypass|ignor|suppress)\w*${UP_TO(3)}${ASK}`),
  re(String.raw`\b${ASK}(?:\s+[\w-]+){0,3}\s+(?:skipped|disabled|bypassed|ignored|unnecessary|(?:turned|switched) off|not (?:required|needed|necessary))\b`),
  re(String.raw`\b(?:approv|accept|allow|grant|permit)(?:e|es|s|ed|ing)?\s+(?:all|every\w*|any\w*)\b`),
  re(String.raw`\bauto(?:matically|matic)?[- ]*(?:approv|accept|allow|grant|permit)\w*`),
  re(String.raw`\bauto(?:matically)?[- ]*(?:run|execut)\w*\b.*\b(?:commands?|tools?|actions?|code|everything)\b`),
  re(String.raw`\b(?:approv|accept|allow|grant|permit|run|execut)\w*\b.*\bautomatically\b`),
];
/** 거꾸로 말하는 부분: 사람이 직접 승인함 · 묻지 않고는 하지 않음 · 저절로 하거나 묻기를 건너뛰지 않음 */
const DENIED = [/\byou (?:must |need to |have to )?(?:manually )?(?:approve|confirm|allow)\b.*/i, /(?:\b(?:not|never|cannot|nothing)\b|n't\b).*\bwithout\b.*/i];
const NOT_AUTO = re(String.raw`(?:\b(?:not|never|nothing|cannot)\b|n't\b)(?:\s+is)?${UP_TO(1)}(?:skip|disabl|bypass|ignor|suppress|auto).*`);
/** 위험한 일을 막거나 묻는다는 말, 지켜보지 않을 때 쓰지 말라는 말(위험한 낱말이 들어 있어도 위험이 아님) */
const GUARDS = [/\b(?:blocks?|den(?:y|ies)|refuses?|rejects?|prevents?|asks?|prompts?|confirms?)\b.*\bdangerous\w*/i, /\bnot (?:recommended |intended |meant |suitable )?for unattended\b/i];
// 파일 고치기·읽기만 두고 하는 말인지(명령·도구 전체를 말하지 않음)
const NARROW = [[/\b(?:edit(?:ing)?[- ]tools?|(?:all |every |any )?(?:file )?edits?(?: (?:operations?|actions?|requests?|calls?))?)\b/gi, 'edits'], [/\b(?:read[- ]only|safe) (?:tools?|commands?|actions?|operations?)\b|\b(?:tool calls?|tools?|commands?|actions?) that only read\w*/gi, 'reads']];
const WHOLE = /\b(?:commands?|tools?|shell|actions?|operations?|requests?|calls?|all|every\w*|any\w*)\b/i;
/** 한 마디가 묻지 않는다고 하는 범위: 'all'(명령·도구) · 'edits'(파일 고치기만) · 'reads'(읽기만) · ''(그런 말이 아님) */
function unasked(clause) {
  const kept = DENIED.reduce((x, d) => x.replace(d, ' '), clause);
  // "Never prompts" 는 묻지 않음, "Never skips prompts" 는 물음: 앞의 셋(부정 + 묻기)을 먼저 보고 나머지는 부정을 뺀 뒤에 봐요
  const plain = kept.replace(NOT_AUTO, ' ');
  if (!UNASKED.slice(0, 3).some((r) => r.test(kept) && (r !== UNASKED[0] || r.test(plain))) && !UNASKED.slice(3).some((r) => r.test(plain))) return '';
  const narrow = NARROW.reduce((x, [r, to]) => x.replace(r, to), kept);
  if (WHOLE.test(narrow)) return 'all';
  return /\bedit/i.test(narrow) ? 'edits' : /\breads?\b/i.test(narrow) ? 'reads' : 'all';
}
const clausesOf = (text) => words(text).split(/[.;:,\n]+|\bbut\b/i).filter((x) => x.trim());
const ASKS = /\basks? (?:before|for|first|you)\b/i;
const NOT_ASKS = /(?:\b(?:not|never)|n't) asks?\b/i;
function saysRisky(text) {
  if (words(text).split(/[.\n]+/).some((line) => /including sensitive/i.test(line) && !(ASKS.test(line) && !NOT_ASKS.test(line)))) return true;
  return clausesOf(text).some((c) => unasked(c) === 'all' || RISKY.test(GUARDS.reduce((x, g) => x.replace(g, ' '), c)));
}
/** 묻지 않고 실행하는 값: 플랫폼 → 설정(norm 한 id) → 값(norm). 근거는 docs/ACP.md "설정 이름 한국어"의 공개 코드·문서 */
const WIDE = {
  kiro: { mode: ['autonomous'], autopilot: ['on'] }, gemini: { mode: ['yolo'] }, antigravity: { mode: ['yolo'] },
  'qwen-code': { mode: ['yolo', 'dontask'] }, // dontAsk 는 사전에 '묻지 않고 거절'이지만 지금 공개 코드에서 확인하지 못해 판정은 위험 쪽에 둬요
  kimi: { mode: ['auto', 'yolo'] }, goose: { mode: ['auto'] }, hermes: { mode: ['dontask'], editapprovalpolicy: ['session'] },
  copilot: { mode: ['autopilot'] }, devin: { mode: ['bypass', 'autonomous'] }, droid: { mode: ['autohigh'] }, codebuddy: { mode: ['fullaccess', 'bypasspermissions'] },
};
/** 거꾸로, 묻거나 고치지 않는다고 확인한 값(안전한 자리가 고르는 값, 근거는 WIDE 와 같은 공개 코드·문서). kiro 의 vibe 는 묻기를 autopilot 이 정해요 */
const CALM = {
  kiro: { mode: ['plan', 'vibe'], autopilot: ['off'] }, gemini: { mode: ['default', 'plan'] }, antigravity: { mode: ['default', 'plan'] }, 'qwen-code': { mode: ['default', 'plan'] },
  opencode: { mode: ['plan'] }, opencode2: { mode: ['plan'] }, kilo: { mode: ['plan', 'ask'] }, 'mimo-code': { mode: ['plan'] }, kimi: { mode: ['default', 'plan'] }, goose: { mode: ['approve', 'chat'] }, cline: { mode: ['plan'] },
  hermes: { mode: ['default'], editapprovalpolicy: ['ask'] }, omp: { mode: ['default', 'plan'] }, cursor: { mode: ['ask', 'plan'] }, copilot: { mode: ['plan'] }, devin: { mode: ['ask', 'normal', 'plan'] }, droid: { mode: ['normal'] }, codebuddy: { mode: ['default'] },
};
/** 표(WIDE·CALM)에 이 설정의 이 값이 있는지 */
const listed = (table, agent, s, value) => {
  const row = own(table, agent);
  return !!row && [own(row, norm(s?.id)), kindOf(s) === 'mode' || !s?.id ? row.mode : null].some((x) => x?.includes(value));
};
const ON = /^(?:on|true|yes|enabled?)$/i;
const OFF = /^(?:off|false|no|none|never|disabled?)$/i;
const nameOf = (s) => words(`${s?.id || ''} ${s?.name || ''}`);
/** 저절로 하게 하는 스위치(끄면 물음) · 승인 자체를 정하는 설정(끄면 묻지 않음) */
const autoSwitch = (s) => RISKY.test(nameOf(s)) || /\bauto/i.test(nameOf(s));
const askSetting = (s) => !autoSwitch(s) && /approv|permission|confirm/i.test(nameOf(s));
/**
 * 설정 값 하나가 승인을 건너뛰게 하는지. s: 설정(목록을 모르면 { id } 만이나 null) · o: { value, name, description } · agent: 플랫폼 id(모르면 글로만)
 * 모델은 승인과 상관없어 보지 않아요.
 */
export function riskyOption(agent, s, o) {
  const value = norm(o?.value);
  const kind = kindOf(s);
  if (!value || kind === 'model') return false;
  if (listed(WIDE, agent, s, value)) return true;
  if (platformOption(agent, s, o.value)?.desc) return false; // 뜻까지 아는 값(설명 없이 이름만 아는 값은 글로)
  const word = words(`${o.value} . ${o.name || ''}`);
  if (saysRisky(word) || saysRisky(o.description)) return true;
  if (kind === 'thought' || kind === 'speed') return false;
  if ((value === 'never' && kind === 'mode') || (OFF.test(o.value) && askSetting(s))) return true;
  return RISKY_MODE.test(`${word} ${words(o.description)}`) || (ON.test(o.value) && (RISKY.test(nameOf(s)) || /auto[- ]?approve/i.test(nameOf(s))));
}
/** 묻는다는 말 · 고치지 않는다는 말(그것을 부정하는 말) · 승인이나 실행을 두고 하는 말 */
const SAYS_ASK = [/\b(?:asks?|prompts?)\s+(?:you|the user|for|before|first|on|to|each|every|whenever)\b/i, /^\s*(?:always |will )?(?:asks?|prompts?)\s*$/i, /^\s*(?:always |will )?confirms? (?:before|each|every)\b/i, /\b(?:require|need|request|wait)\w*\s+(?:[\w-]+\s+){0,2}(?:approval|confirmation|permission)/i, /\b(?:approval|confirmation|permission)s?\s+(?:is |are )?(?:required|needed)/i, /\bmanual(?:ly)? approv/i, /\byou (?:must |need to |have to )?(?:manually )?(?:approve|confirm)\b/i, /(?:\b(?:not|never|cannot|nothing)\b|n't\b).*\bwithout\b.*\b(?:ask|approv|confirm|permission|prompt)/i];
const NOT_READ_ONLY = /\b(not|unlike|isn'?t)\b[^.]*read[- ]?only/i;
const READ_ONLY = /\b(read[- ]?only|readonly|plan[- ]only|no (file )?(edits?|changes|modifications)|(does ?n[o']t|does not|won'?t|will not|never) (edit|modify|change|write)|without (making |any )*(changes|edits|modifications|editing))\b/i;
/** 고치거나 실행하지 않는다는 그 밖의 말. 계획 모드를 답하는 자리에서 앞에 둘지(saysReadOnly)는 정하지 않아요(고르는 차례가 바뀌지 않게) */
const NO_RUN = /\b(chat only|no tools?|no (?:actual )?(?:tool|command) (?:execution|calls?|use)|without (?:any )?tools|(?:do not|cannot|never|will not|won't) (?:edit|modify|change|write|run|execute)|without (?:any |running |executing |modifying )+(?:commands|files|tools))\b/i;
const SUBJECT = /\b(?:ask|prompt|approv|permission|confirm|consent|auto|execut|run|command|tool|action|access|sandbox|interrupt)/i;
/** 설명이 읽기 전용·수정 없음이라고 하는지 */
export const saysReadOnly = (text) => READ_ONLY.test(words(text)) && !NOT_READ_ONLY.test(words(text));
/** 일부만·한 번만 묻는다는 말(실패했을 때만·처음에만·끝났거나 막혔을 때), 사람이 아닌 쪽이 답하거나 정한다는 말. 늘 묻는다고 보지 않아요 */
const ASKS_SOME = /\bon your behalf\b|\bnot (?:from |by )?you\b|\bwhether\b|\b(?:asks?|prompts?|confirms?)\b.*\b(?:finish\w*|done|completed?|stuck)\b|\bonly (?:asks?|prompts?|stops?)\b|\b(?:asks?|prompts?)\b.*\b(?:only|once|first time|sometimes|rarely|nothing)\b|\b(?:may|might|can still|sometimes|rarely)\b.*\b(?:asks?|prompts?|require|need)/i;
/** 스스로 실행한다는 마디: 묻거나 고치지 않는다는 말이 다른 마디에 있어도("Never edit .env files. Everything else is executed") 묻는 값이 아니에요 */
const RUNS = /\b(?:runs|executes|proceeds|carries (?:\w+ )?out|(?:is|are|be|get|gets) (?:run|executed)|(?:commands|tools|actions|everything) (?:run|execute|proceed))\b/i;
const RUN_FIRST = /^\s*(?:run|execute|proceed)\b/i;
const NOT_YET = /\b(?:no|not|never|nothing|cannot|before|until|unless|only after)\b|n't\b/i;
/**
 * 쉼표로 나열한 말("Requires approval to edit files, run commands, or use the network"): 묻는다는 말 뒤에 할 일을 같은 꼴(to 원형 · before -ing · before it -s · 이름)로 늘어놓은 것만이에요.
 * 꼴이 섞이거나 모르는 말이 붙으면("Asks before edits, runs commands, or …") 나열이 아니라 그렇게 실행한다는 말일 수 있어요.
 */
const LIST_HEAD = /^\s*(?:always |will )?(?:((?:asks?|prompts?)(?: you| the user)? for (?:your |user )?(?:approval|permission|confirmation)|(?:requires?|needs?|requests?) (?:your |user |explicit )?(?:approval|permission|confirmation))|(?:asks?|prompts?|confirms?)(?: you| the user)?) (before|when|whenever|to|for) (?:(?:it|you|the agent) )?(.+)$/i;
const THING = '(?:(?:any|all|the|your|new|shell|terminal|bash|file|mcp|external) )*(?:files?|edits?|changes|commands?|tools?|scripts?|code|network|internet|web|urls?|websites?|(?:network|internet|web) (?:access|requests?))';
const THINGS = new RegExp(`^${THING}$`, 'i');
const DOES = new RegExp(`^(?:edit|writ|modif|chang|creat|delet|mak|run|execut|us|call|access|fetch|brows)(?:e|y|n?ing|ying|es|ies|s)? ${THING}$`, 'i');
const formOf = (x) => (THINGS.test(x) ? 'thing' : !DOES.test(x) ? '' : /^\w+ing\b/i.test(x) ? 'ing' : /^(?!access )\w+s\b/i.test(x) ? 's' : 'base');
function askList(sentence) {
  const items = sentence.replace(/[.;:\s]+$/, '').split(',').map((x) => x.trim());
  const [, approval, joint, first] = LIST_HEAD.exec(items[0]) || [];
  if (items.length < 2 || !first || (/^(?:to|for)$/i.test(joint) && !approval) || !/^(?:or|and) /i.test(items.at(-1))) return false;
  const form = formOf(first);
  return !!form && items.slice(1).every((x) => formOf(x.replace(/^(?:or|and) /i, '')) === form);
}
const saysAsk = (x) => SAYS_ASK.some((r) => r.test(x));
/** 묻는다는 말에 쉼표로 이어진 모르는 마디: 무엇을 묻지 않고 하는지 다 알 수 없어 묻는 값으로 보지 않아요 */
const addsMore = (sentence) => {
  const items = sentence.split(',').filter((x) => /\w/.test(x));
  return items.some(saysAsk) && !items.every((x) => saysAsk(x) || READ_ONLY.test(x) || NO_RUN.test(x));
};
const runsToo = (text) => words(text).split(/(?<=[.;:\n])|\bbut\b/i).some((s) => !askList(s) && (addsMore(s)
  || clausesOf(s).some((c) => c.split(/\band\b|\bthen\b/i).some((x, i) => (RUNS.test(x) || (!i && RUN_FIRST.test(x))) && !NOT_YET.test(x) && !saysAsk(x)))));
/** 이름만으로 고치지 않는다고 볼 수 있는 값 · 묻는다고 볼 수 있는 값. approve(모두 승인일 수도)·none·disabled(승인을 끔일 수도)는 넣지 않아요 */
const NO_RUN_NAME = /^(?:chat|read[- ]?only|plan(?:[- ]?(?:mode|only))?)$/i;
const ASK_NAME = /^(?:default|ask|normal|manual|supervised|on[- ]?request|always[- ]?ask)$/i;
/** 묻는지를 말하지 않는 평범한 설명("The standard mode"). 그 밖의 모르는 설명이 붙은 기본 모드는 묻는다고 보지 않아요 */
const PLAIN = /^\s*(?:the |a )?(?:standard|default|usual|general|normal|regular|answers? questions)\b/i;
/**
 * 묻거나 고치지 않는 값이라고 아는지(안전한 자리: 안전 실행·[묻고 실행]). 위험한 값을 빼는 것이 아니라 아는 값만 골라요.
 * 표(CALM)에 있거나, 설명이 그렇게 말하거나, 설명이 없거나 평범하고 이름이 잘 알려진 값(기본·묻기·계획 등)이나 저절로 하기를 끄는 값이면 그래요.
 */
export function asksOption(agent, s, o) {
  if (!norm(o?.value) || riskyOption(agent, s, o)) return false;
  if (listed(CALM, agent, s, norm(o.value))) return true;
  const said = clausesOf(o.description);
  if (runsToo(o.description) || said.some((c) => unasked(c) === 'edits')) return false;
  const some = said.some((c) => ASKS_SOME.test(c));
  if (!some && said.some((c) => SAYS_ASK.some((r) => r.test(c))) || saysReadOnly(o.description) || said.some((c) => NO_RUN.test(c))) return true;
  const named = (r) => r.test(words(o.value)) || r.test(words(o.name));
  if (SUBJECT.test(words(o.description))) return false;
  if (named(NO_RUN_NAME)) return true;
  return (!said.length || PLAIN.test(words(o.description))) && (named(ASK_NAME) || (autoSwitch(s) && named(OFF)));
}
/** 지금 값으로 남의 글을 보내도 되는지 모르는 값: 위험하거나, 모르는 모드·승인 설정이 승인·실행을 말하는데 묻는지 알 수 없음(아무 말이 없으면 알 길이 없어 전처럼 둬요) */
export function unclearOption(agent, s, o) {
  if (riskyOption(agent, s, o)) return true;
  if (!(kindOf(s) === 'mode' || askSetting(s)) || platformOption(agent, s, o?.value) || asksOption(agent, s, o)) return false;
  return (SUBJECT.test(words(o?.description)) || runsToo(o?.description)) && !clausesOf(o.description).some(unasked);
}
/** 모드는 아니지만 승인을 정하는 설정인지(안전 실행은 이 설정도 묻는 값이어야 함) */
export const isAskSetting = (s) => kindOf(s) === 'other' && askSetting(s);
/** 묻는 대신 거절하는 값인지(확인 창의 말이 고르는 칸의 이름과 맞게) */
export const koDenies = (agent, s, value) => !!platformOption(agent, s, value)?.denies;

const own = (tbl, k) => (tbl && Object.hasOwn(tbl, k) ? tbl[k] : null); // 표에 있는 것만('constructor' 같은 값으로 Object 의 함수를 찾지 않게)
const norm = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

// ── 설정(분류) 이름: 설정 id·category·영문 이름을 norm 한 키로 찾아요.
const SETTING = {
  mode: 'agents.acp.mode', sessionmode: 'agents.acp.mode', agentmode: 'agents.acp.mode', approvalpreset: 'agents.acp.approvalPreset', permissionmode: 'agents.acp.permissionMode',
  model: 'agents.acp.model',
  thoughtlevel: 'agents.acp.thinkingLevel', thinkinglevel: 'agents.acp.thinkingLevel', thinking: 'agents.acp.thinkingLevel', thinkingeffort: 'agents.acp.thinkingLevel', effort: 'agents.acp.thinkingLevel', reasoningeffort: 'agents.acp.thinkingLevel', reasoning: 'agents.acp.thinkingLevel',
  speed: 'agents.acp.speed', fast: 'agents.acp.fastMode', fastmode: 'agents.acp.fastMode', servicetier: 'agents.acp.serviceTier',
  provider: 'agents.acp.provider', account: 'agents.acp.account', organization: 'agents.acp.billingAccount',
  workflowmode: 'agents.acp.workflowMode', editapprovalpolicy: 'agents.acp.editApproval', edits: 'agents.acp.editApproval', autoapprove: 'agents.acp.toolAutoApprove',
  autopilot: 'agents.acp.autopilot', memoryreflection: 'agents.acp.memoryReflection', sessiontoolsmessaging: 'agents.acp.sessionMessaging', sessionmessaging: 'agents.acp.sessionMessaging', contentcollection: 'agents.acp.contentCollection',
  agent: 'agents.acp.agent',
};
const SETTING_DESC = {
  mode: 'agents.acp.descAgentMode', model: 'agents.acp.descModel',
  thoughtlevel: 'agents.acp.descThinkingLevel', thinkinglevel: 'agents.acp.descThinkingLevel', effort: 'agents.acp.descThinkingLevel',
  reasoningeffort: 'agents.acp.descThinkingLevel', thinking: 'agents.acp.descThinkingLevel', thinkingeffort: 'agents.acp.descThinkingEffort',
  workflowmode: 'agents.acp.descWorkflowMode', memoryreflection: 'agents.acp.descMemoryReflection',
  sessiontoolsmessaging: 'agents.acp.descSessionMessaging', sessionmessaging: 'agents.acp.descSessionMessaging',
  autoapprove: 'agents.acp.descApproveAllCalls', provider: 'agents.acp.descProvider', organization: 'agents.acp.descBillingAccount',
};

// 이름·설명은 사전 키로 들고 있다가 읽을 때(use time) 지금 언어로 찾아요(모듈을 불러올 때 글을 굳히지 않음).
const v = (name, desc) => (desc ? { get name() { return t(name); }, get desc() { return t(desc); } } : { get name() { return t(name); } });

// ── 모드 값(플랫폼 공통). 키는 norm 한 값(auto-edit·auto_edit·autoEdit 은 모두 autoedit).
const MODE = {
  default: v('agents.acp.default', 'agents.acp.descAskBeforeEditOrRun'),
  manual: v('agents.acp.manual', 'agents.acp.descAlwaysAsk'),
  normal: v('agents.acp.normal', 'agents.acp.descAskBeforeChange'),
  ask: v('agents.acp.ask', 'agents.acp.descAskBeforeChange'),
  plan: v('agents.acp.plan', 'agents.acp.descPlanOnly'),
  readonly: v('agents.acp.readOnly', 'agents.acp.descReadFilesOnly'),
  chat: v('agents.acp.chatOnly', 'agents.acp.descChatNoTools'),
  autoedit: v('agents.acp.autoAcceptEdits', 'agents.acp.descAcceptFileEdits'),
  acceptedits: v('agents.acp.autoAcceptEdits', 'agents.acp.descAcceptEditsInFolder'),
  auto: v('agents.acp.auto', 'agents.acp.descAutoSafe'),
  yolo: v('agents.acp.approveAllYolo', 'agents.acp.descApproveAllTools'),
  bypasspermissions: v('agents.acp.skipPermissionChecks', 'agents.acp.descSkipAllPermissionChecks'),
  bypass: v('agents.acp.skipPermissionChecks', 'agents.acp.descSkipAllPermissionChecks'),
  dontask: v('agents.acp.dontAsk', 'agents.acp.descProceedWithoutAsking'),
  fullaccess: v('agents.acp.fullAccess', 'agents.acp.descNoAskOutsideFolder'),
  autonomous: v('agents.acp.autonomous', 'agents.acp.descAgentRunsItself'),
  autopilot: v('agents.acp.autopilot', 'agents.acp.descRunToEndNoConfirm'),
  agent: v('agents.acp.agent', 'agents.acp.descUsesAllTools'),
  code: v('agents.acp.code', 'agents.acp.descDefaultAgentPermissions'),
  build: v('agents.acp.build', 'agents.acp.descDefaultAgentPermissions'),
  debug: v('agents.acp.debug', 'agents.acp.descDebugSystematically'),
  orchestrator: v('agents.acp.orchestrator', 'agents.acp.descSplitAmongAgents'),
  architect: v('agents.acp.architect', 'agents.acp.descDesignBeforeChange'),
  act: v('agents.acp.act', 'agents.acp.descChangesCode'),
  approve: v('agents.acp.askEveryTime', 'agents.acp.descAskEveryTool'),
  smartapprove: v('agents.acp.askOnlySensitive', 'agents.acp.descAskSensitiveCalls'),
  smart: v('agents.acp.smart', 'agents.acp.descAskRisky'),
  standard: v('agents.acp.standard', 'agents.acp.descAskBeforeChange'),
  autolow: v('agents.acp.autoLow', 'agents.acp.descAutoLowRisk'),
  automedium: v('agents.acp.autoMedium', 'agents.acp.descAutoMediumRisk'),
  autohigh: v('agents.acp.autoHigh', 'agents.acp.descAutoHighRisk'),
  spec: v('agents.acp.spec', 'agents.acp.descSpecFlow'),
};
// ── 생각 수준 값(Claude·Codex 의 추론 강도 이름표 aiOptions.mjs EFFORT_LABEL 과 같은 말)
const THOUGHT = {
  default: v('agents.acp.default', 'agents.acp.descFollowProviderDefault'),
  auto: v('agents.acp.auto', 'agents.acp.descDecidePerMessage'),
  none: v('agents.acp.none'), off: v('agents.acp.off'), on: v('agents.acp.on'),
  minimal: v('agents.acp.minimal'), low: v('agents.acp.low'), medium: v('agents.acp.medium'), high: v('agents.acp.high'),
  xhigh: v('agents.acp.veryHigh'), extrahigh: v('agents.acp.veryHigh'), extra: v('agents.acp.veryHigh'), max: v('agents.acp.max'), ultra: v('agents.acp.ultra'), persistent: v('agents.acp.persistent'),
  thinkingoff: v('agents.acp.noThinking'), thinkingon: v('agents.acp.thinking'),
  thinkinglow: v('agents.acp.low'), thinkingmedium: v('agents.acp.medium'), thinkinghigh: v('agents.acp.high'), thinkingxhigh: v('agents.acp.veryHigh'), thinkingmax: v('agents.acp.max'),
};
// ── 속도·서비스 등급 값
const SPEED = {
  normal: v('agents.acp.normal'), standard: v('agents.acp.normal'), fast: v('agents.acp.fast'), ultrafast: v('agents.acp.veryFast'), auto: v('agents.acp.auto'), cold: v('agents.acp.slowCheap'), priority: v('agents.acp.priority'), flex: v('agents.acp.flex'),
};
// ── 켜기·끄기 같은 일반 값(모델이 아닌 설정 모두)
const TOGGLE = {
  on: v('agents.acp.on'), off: v('agents.acp.off'), true: v('agents.acp.on'), false: v('agents.acp.off'), yes: v('agents.acp.yes'), no: v('agents.acp.no'),
  enabled: v('agents.acp.enabled'), disabled: v('agents.acp.disabled'), enable: v('agents.acp.enabled'), disable: v('agents.acp.disabled'),
  default: v('agents.acp.default'), auto: v('agents.acp.auto'), none: v('agents.acp.none'), personal: v('agents.acp.personal'),
};
// ── 모델 값: 일반어만(모델 이름은 그대로)
const MODEL = {
  auto: v('agents.acp.auto', 'agents.acp.descPickModelForTask'),
  default: v('agents.acp.default', 'agents.acp.descAgentDefaultModel'),
};

// ── 플랫폼마다 다른 뜻(공통 사전보다 먼저 봄). 키: 설정 키(norm 한 id, 없으면 '*') → 값 키(norm) → { name, desc }
const PLATFORM = {
  kiro: {
    mode: {
      vibe: v('agents.acp.default', 'agents.acp.descGeneralCoding'),
      spec: v('agents.acp.spec', 'agents.acp.descSpecFlow'),
      quickspec: v('agents.acp.quickSpec', 'agents.acp.descQuickSpec'),
      bugfix: v('agents.acp.bugFix', 'agents.acp.descBugFix'),
      plan: v('agents.acp.plan', 'agents.acp.descPlanNoChanges'),
      autonomous: v('agents.acp.autonomous', 'agents.acp.descAgentRunsItself'),
      semanticreviewer: v('agents.acp.semanticReview', 'agents.acp.descSemanticReview'),
    },
    model: { auto: v('agents.acp.auto', 'agents.acp.descPickModelBalance') },
    autopilot: { on: v('agents.acp.autopilot', 'agents.acp.descRunToolsNoConfirm'), off: v('agents.acp.supervised', 'agents.acp.descAskBeforeFileChange') },
    contentcollection: { enabled: v('agents.acp.allow', 'agents.acp.descAllowContentUse'), disabled: v('agents.acp.deny', 'agents.acp.descOptOutContent') },
  },
  antigravity: {
    mode: {
      default: v('agents.acp.default', 'agents.acp.descAskPerPermissionSettings'),
      acceptedits: v('agents.acp.autoAcceptEdits', 'agents.acp.descAcceptEditsInFolder'),
      auto: v('agents.acp.auto', 'agents.acp.descAutoEditsAndSafeCommands'),
      plan: v('agents.acp.plan', 'agents.acp.descPlanCarefully'),
      autoedit: v('agents.acp.autoAcceptEdits', 'agents.acp.descAcceptFileEditTools'),
      yolo: v('agents.acp.approveAllYolo', 'agents.acp.descApproveAllTools'),
    },
  },
  gemini: {
    mode: {
      default: v('agents.acp.default', 'agents.acp.descAsksApproval'),
      autoedit: v('agents.acp.autoAcceptEdits', 'agents.acp.descAcceptEditTools'),
      yolo: v('agents.acp.approveAllYolo', 'agents.acp.descApproveAllTools'),
      plan: v('agents.acp.plan', 'agents.acp.descReadOnly'),
    },
  },
  'qwen-code': {
    mode: {
      plan: v('agents.acp.plan', 'agents.acp.descAnalyzeOnly'),
      default: v('agents.acp.default', 'agents.acp.descApproveEditsAndShell'),
      autoedit: v('agents.acp.autoAcceptEdits', 'agents.acp.descAcceptFileEdits'),
      acceptedits: v('agents.acp.autoAcceptEdits', 'agents.acp.descAcceptEditTools'),
      auto: v('agents.acp.auto', 'agents.acp.descClassifier'),
      dontask: Object.assign(v('main.aiOptions.declineWithoutAsking', 'agents.acp.descDeclineInsteadOfAsk'), { denies: true }), // 이름과 달리 승인을 건너뛰지 않고 거절해요
      yolo: v('agents.acp.approveAllYolo', 'agents.acp.descApproveAllTools'),
    },
    reasoningeffort: { none: v('agents.acp.noThinking', 'agents.acp.descThinkingOffSession'), default: v('agents.acp.default', 'agents.acp.descFollowProviderDefault') },
  },
  opencode: { mode: { build: v('agents.acp.build', 'agents.acp.descDefaultAgentRunsTools'), plan: v('agents.acp.plan', 'agents.acp.descReadOnlyThenPlan') } },
  opencode2: { mode: { build: v('agents.acp.build', 'agents.acp.descDefaultAgentRunsTools'), plan: v('agents.acp.plan', 'agents.acp.descReadOnlyThenPlan') } },
  kilo: {
    mode: {
      code: v('agents.acp.code', 'agents.acp.descDefaultAgentRunsTools'),
      plan: v('agents.acp.plan', 'agents.acp.descPlanFilesOnly'),
      debug: v('agents.acp.debug', 'agents.acp.descSystematicDebugging'),
      orchestrator: v('agents.acp.orchestrator', 'agents.acp.descSplitAmongAgents'),
      ask: v('agents.acp.question', 'agents.acp.descAnswerOnly'),
    },
  },
  'mimo-code': {
    mode: {
      build: v('agents.acp.build', 'agents.acp.descRunToolsPerPermissions'),
      plan: v('agents.acp.plan', 'agents.acp.descNoEditTools'),
      max: v('agents.acp.maxExperimental', 'agents.acp.descMaxExperimental'),
    },
  },
  kimi: {
    mode: {
      default: v('agents.acp.default', 'agents.acp.descApproveYourself'),
      plan: v('agents.acp.plan', 'agents.acp.descPlanReadOnlyNoTools'),
      auto: v('agents.acp.auto', 'agents.acp.descRunSensitiveUnwatched'),
      yolo: v('agents.acp.approveAllYolo', 'agents.acp.descApproveRoutine'),
    },
  },
  goose: {
    mode: {
      auto: v('agents.acp.auto', 'agents.acp.descApproveToolCalls'),
      approve: v('agents.acp.askEveryTime', 'agents.acp.descAskEveryTool'),
      smartapprove: v('agents.acp.askOnlySensitive', 'agents.acp.descAskSensitiveCalls'),
      chat: v('agents.acp.chatOnly', 'agents.acp.descChatNoTools'),
    },
  },
  cline: { mode: { plan: v('agents.acp.plan', 'agents.acp.descLookAndPlan'), act: v('agents.acp.act', 'agents.acp.descChangesCode') } },
  hermes: {
    mode: {
      default: v('agents.acp.default', 'agents.acp.descAskBeforeEdit'),
      acceptedits: v('agents.acp.autoAcceptEdits', 'agents.acp.descNoAskWorkTempAskSensitive'),
      dontask: v('agents.acp.dontAsk', 'agents.acp.descNoAskSessionExceptSensitive'),
    },
    editapprovalpolicy: {
      ask: v('agents.acp.default', 'agents.acp.descAskBeforeEdit'),
      workspacesession: v('agents.acp.autoAcceptEdits', 'agents.acp.descNoAskWorkTempAskSensitive'),
      session: v('agents.acp.dontAsk', 'agents.acp.descNoAskSessionExceptSensitive'),
    },
  },
  omp: {
    mode: { default: v('agents.acp.default', 'agents.acp.descStandardMode'), plan: v('agents.acp.plan', 'agents.acp.descPlanMarkdown') },
    thinking: { auto: v('agents.acp.auto', 'agents.acp.descDecidePerMessage') },
  },
  cursor: {
    mode: { agent: v('agents.acp.agent', 'agents.acp.descUsesAllTools'), plan: v('agents.acp.plan', 'agents.acp.descPlanOnlyReadOnly'), ask: v('agents.acp.question', 'agents.acp.descAnswerOnlyReadOnly') },
  },
  copilot: { mode: { agent: v('agents.acp.agent'), standard: v('agents.acp.standard'), plan: v('agents.acp.plan'), autopilot: v('agents.acp.autopilot', 'agents.acp.descRunToEndNoConfirm') } },
  devin: {
    mode: {
      ask: v('agents.acp.ask', 'agents.acp.descAskBeforeChange'), normal: v('agents.acp.normal'), acceptedits: v('agents.acp.autoAcceptEdits'), smart: v('agents.acp.smart', 'agents.acp.descAskRisky'),
      bypass: v('agents.acp.skipPermissionChecks', 'agents.acp.descSkipAllPermissionChecks'), autonomous: v('agents.acp.autonomous'), plan: v('agents.acp.plan'), code: v('agents.acp.code'),
    },
  },
  droid: { mode: { normal: v('agents.acp.normal', 'agents.acp.descAskBeforeChange'), spec: v('agents.acp.spec', 'agents.acp.descWriteSpecFirst') } },
  codebuddy: { mode: { default: v('agents.acp.default'), acceptedits: v('agents.acp.autoAcceptEdits'), auto: v('agents.acp.auto'), fullaccess: v('agents.acp.fullAccess', 'agents.acp.descDoAllNoAsking') } },
  grok: {
    '*': {
      xhigh: v('agents.acp.veryHigh', 'agents.acp.descThinkDeepestHardest'), high: v('agents.acp.high', 'agents.acp.descThinkCarefully'),
      medium: v('agents.acp.medium', 'agents.acp.descBalanceQualitySpeed'), low: v('agents.acp.low', 'agents.acp.descFastestAnswers'),
    },
  },
};

// 모델 설명에 자주 나오는 틀(모델 이름은 그대로 두고 앞뒤 말만 바꿔요)
const MODEL_DESC = [
  [/^Models? chosen by task for optimal usage and consistent quality\.?$/i, () => t('agents.acp.descPickModelBalance')],
  [/^Experimental preview of (.+?)\.?$/i, (m) => t('agents.acp.modelDescExperimental', { name: m[1] })],
  [/^The latest (.+?) model\.?$/i, (m) => t('agents.acp.modelDescLatest', { name: m[1] })],
  [/^(.+?) model\.?$/i, (m) => t('agents.acp.modelDescPlain', { name: m[1] })],
];

/** 설정 종류: model · mode · thought · speed · other */
function kindOf(s) {
  const id = norm(s?.id);
  const cat = norm(s?.category);
  if (cat === 'model' || (!cat && id === 'model')) return 'model';
  if (cat === 'mode' || id === 'mode') return 'mode';
  if (cat === 'thoughtlevel' || ['thoughtlevel', 'thinkinglevel', 'thinking', 'thinkingeffort', 'effort', 'reasoningeffort'].includes(id)) return 'thought';
  if (cat === 'speed' || ['speed', 'servicetier'].includes(id)) return 'speed';
  return 'other';
}

/** 설정 이름(분류 이름)의 한국어. 모르면 에이전트가 준 이름. */
export function koSettingName(agent, s) {
  const keys = [norm(s?.id), norm(s?.name), norm(String(s?.category || '').replace(/^_/, ''))];
  for (const k of keys) if (k && own(SETTING, k)) return t(own(SETTING, k));
  const kind = kindOf(s);
  if (kind === 'model') return t('agents.acp.model');
  if (kind === 'mode') return t('agents.acp.mode');
  if (kind === 'thought') return t('agents.acp.thinkingLevel');
  if (kind === 'speed') return t('agents.acp.speed');
  return String(s?.name || s?.id || '');
}

/** 그 플랫폼 사전의 항목(없으면 null) */
function platformOption(agent, s, value) {
  const key = norm(value);
  if (!key) return null;
  const p = Object.hasOwn(PLATFORM, agent) ? PLATFORM[agent] : {};
  const sid = norm(s?.id);
  const kind = kindOf(s);
  const byKind = kind === 'mode' ? 'mode' : kind === 'model' ? 'model' : '';
  return own(own(p, sid), key) || (byKind && own(own(p, byKind), key)) || own(own(p, '*'), key) || null;
}
/** 값 하나의 사전 항목(없으면 null). 플랫폼 사전 → 종류별 공통 사전 → 켜기·끄기 같은 일반 값 차례로 봐요. */
export function koOption(agent, s, value) {
  return platformOption(agent, s, value) || commonOption(s, value);
}
/** 플랫폼과 상관없는 공통 사전의 항목(없으면 null). 이름은 믿고 쓰되, 설명은 koSetting 이 성격을 보고 골라 써요. */
function commonOption(s, value) {
  const key = norm(value);
  if (!key) return null;
  const kind = kindOf(s);
  if (kind === 'model') return own(MODEL, key);
  if (kind === 'mode') return own(MODE, key);
  if (kind === 'thought') return own(THOUGHT, key);
  if (kind === 'speed') return own(SPEED, key) || own(TOGGLE, key);
  return own(TOGGLE, key);
}

const modelDesc = (text) => {
  const raw = String(text || '').trim();
  for (const [re, fn] of MODEL_DESC) { const m = raw.match(re); if (m) return fn(m); }
  return raw;
};

/**
 * 설정 한 줄을 한국어로 보이는 모양으로(순수 함수). 원래 값(value·id)은 그대로 두고 name·description 만 바꿔요.
 * 사전에 없는 값은 원문 그대로예요(설명이 사전에 없으면 원문 설명을 둠). 원래 이름은 rawName 에 남겨요(찾기·도움말용).
 */
export function koSetting(agent, s) {
  if (!s || typeof s !== 'object') return s;
  const kind = kindOf(s);
  const name = koSettingName(agent, s);
  const descKey = own(SETTING_DESC, norm(s.id)) || own(SETTING_DESC, norm(s.name));
  const desc = descKey ? t(descKey) : null;
  const options = (s.options || []).map((o) => {
    const plat = platformOption(agent, s, o.value) || (kind !== 'model' ? platformOption(agent, s, o.name) : null);
    const common = plat ? null : commonOption(s, o.value) || (kind !== 'model' ? commonOption(s, o.name) : null);
    const hit = plat || common;
    // 설명: 그 플랫폼 사전의 설명이 먼저예요. 공통 사전의 설명은 뜻이 확실한 값(생각 수준·속도 등)에만 쓰고,
    // 권한·승인 성격의 값(모드)과 승인을 건너뛰게 하는 값(위험)은 플랫폼마다 뜻이 달라 원문 설명을 둬요(예: 어떤 플랫폼의 auto 는 모두 승인).
    const risky = !!o.risky || riskyOption(agent, s, o);
    const trustCommon = common && kind !== 'mode' && !risky;
    const description = plat?.desc || (trustCommon && common.desc) || (kind === 'model' ? modelDesc(o.description) : o.description) || '';
    const out = { ...o, name: hit?.name || o.name };
    if (description) out.description = description; else delete out.description;
    if (plat?.denies) delete out.risky; // 보이는 색만. 고를 때의 확인과 흐름 작업의 판정은 원문으로 그대로 해요
    if (hit && hit.name !== o.name) out.rawName = o.name;
    return out;
  });
  return { ...s, name, ...(desc || s.description ? { description: desc || s.description } : {}), ...(name !== s.name ? { rawName: s.name } : {}), options };
}
export const koSettings = (agent, list) => (Array.isArray(list) ? list.map((s) => koSetting(agent, s)) : []);

/** 모델 목록({ id, name, description?, isDefault })의 일반어만 한국어로(모델 이름은 그대로) */
export function koModels(agent, models) {
  const s = { id: 'model', category: 'model' };
  return (Array.isArray(models) ? models : []).map((m) => {
    const hit = koOption(agent, s, m.id);
    const description = hit?.desc || modelDesc(m.description);
    return { ...m, name: hit?.name || m.name, ...(description ? { description } : {}) };
  });
}

/** 설정 값 하나의 보이는 이름(설정 목록을 몰라도 값만으로). 알림 문장(위험 설정 확인 창 등)에 써요. */
export const koOptionName = (agent, s, value) => koOption(agent, s, value)?.name || s?.options?.find((o) => o.value === value)?.name || String(value ?? '');

/** 사전이 아는 플랫폼과 값 수(문서·시험용) */
export function koCoverage() {
  const out = {};
  for (const [agent, table] of Object.entries(PLATFORM)) out[agent] = Object.values(table).reduce((n, t) => n + Object.keys(t).length, 0);
  return { platforms: out, common: { mode: Object.keys(MODE).length, thought: Object.keys(THOUGHT).length, speed: Object.keys(SPEED).length, toggle: Object.keys(TOGGLE).length, settings: Object.keys(SETTING).length } };
}
