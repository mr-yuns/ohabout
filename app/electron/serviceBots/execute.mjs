// 서비스 봇 실행의 플랫폼 층(서비스 봇 설계안 3절 "플랫폼·격리"). 지금의 실행부(오케스트레이터의 runners: ai/claude.mjs·ai/codex.mjs·ai/acp.mjs)를 그대로 써요.
//   안전 모드(남이 부른 멘션·웹훅으로 시작): 묻지 않음(승인 요청은 모두 거절), 사람의 봇(A)의 남이 부른 호출과 같은 안전 실행
//     Claude·Codex  mode 'summary' + 안전 실행(ai/isolation.mjs: 임시 홈·로그인 정보만, 도구 없음). 봇 파일·자료는 프롬프트로 넣어요
//     ACP           일회용 safe 실행 + 격리(once·safe·isolation, 봇 폴더·읽을 폴더는 읽기만)
//   주인 방식(주인이 부름·예약, 또는 안전 모드에서 주인이 PC 작업을 허용함): 봇 폴더(또는 새 worktree)에서 정한 권한 방식(policy.platformAccess)
//     Claude  mode 'chat' 일회용(noRecord) · Codex mode 'chat' 일회용 스레드 · ACP 일회용 실행
// 사용량은 실행부가 주는 만큼(토큰)과 걸린 시간을 서버 ack 모양({ ms, inputTokens, outputTokens, cacheTokens })으로 바꿔요.
// 바깥 쓰기 강제 승인(결정 19, extGuard.mjs): 주인 방식 실행에서 권한 방식과 상관없이 병합·force push·메일 보내기 같은 분명한 바깥 쓰기가 주인 승인으로 오게 해요.
//   판정할 수 없는 명령(인터프리터·eval 등, extGuard unsurePrefix)과 보호 파일(.git·.claude·CLAUDE.md 등)은 2026-12-21 소유자 결정으로 승인 방식을 따라요:
//     실제 '나 대신 판단'·'모든 권한'(policy.lenientAccess: Claude auto·bypassPermissions, Codex full-access, ACP bypassPermissions)이면 앱이 따로 묻지 않고,
//     '매번 묻기'·'편집 자동 수락'(과 그 값으로 도는 Codex·ACP '나 대신 판단')은 예전처럼 물어요. 분명한 바깥 쓰기는 어느 방식이든 늘 물어요.
//     남의 글로 시작한 실행은 권한이 편집 자동 수락까지라(capPermission) 늘 예전처럼 물어요. 안전 모드는 원래 묻지 않고 거절해요.
//   Claude  PreToolUse 훅(forceAsk)이 모든 승인 방식에서 먼저 물어요. lenient 면 forceAsk 가 판정 불가를 빼고 보고(unsureToo: false), 보호 목록 훅도 끔(botLenient).
//   Codex   "전체 접근"은 "자동"(작업 폴더 쓰기·네트워크 없음 → 밖으로 나가는 명령은 승인 요청)으로 낮추고, 승인은 자동 검토 대신 늘 주인(reviewer 'user').
//           사용자 execpolicy allow 규칙은 승인 방식과 상관없이 명령을 통과시키므로, 실행 폴더에 decision="prompt" 프로젝트 규칙을 둬 이겨요
//           (codexGuard.mjs). 둘 수 없으면(같은 이름의 남의 파일) 실행하지 않고 알려요.
//           lenient(전체 접근)면 그렇게 올라온 승인 요청 가운데 분명한 바깥 쓰기가 아닌 것(명령·파일·권한·MCP 도구)은 실행부가 바로 허용해요(lenientCodexAsk).
//   ACP     "모든 권한"은 "편집 자동 수락"으로 낮춰 명령 실행이 늘 승인으로 와요(acpOptions.acpAutoAnswer).
//           lenient 면 낮추지 않고, 실행부(acp.mjs)가 승인 요청마다 분명한 바깥 쓰기만 주인에게 묻고 나머지는 보호 파일도 자동 답에 맡겨요(guardFree).
// 주인의 개인 지침 빼기: 주인 방식 실행도 봇 폴더·저장소의 프로젝트 지침과 봇의 SOUL.md·MEMORY.md(지침에 넣음)로만 일하고,
//   주인 개인의 전역 지침·훅·플러그인·메모리는 싣지 않아요(봇 답 끝에 주인의 "Wiki 반영 후보" 같은 줄이 붙지 않게).
//   Claude  botRun: 설정 출처를 프로젝트·로컬만, 플러그인·자동 메모리 끔, 로그인·접속 칸만 옮김(ai/claude.mjs claudeOptions)
//   Codex   botRun: 훅·플러그인·앱 연결·메모리 끔 + 봇 전용 CODEX_HOME(botCodexHome.mjs: 로그인 링크·모델/공급자만 든 config.toml·빈 rules,
//           전역 AGENTS.md·notify·내 execpolicy allow 규칙 없음, mcp_servers 는 비워 둠)에서 app-server 를 따로 띄움.
// 내 MCP 서버(2026-12-21 소유자 결정 '내 MCP 모두 싣기', ownerMcp.mjs): 주인 방식 실행은 내 MCP 서버 정의만 옮겨 실어요(지침·훅·스킬·메모리·허용 규칙은 여전히 뺌).
//   Claude 는 정의를 0600 파일로 넘기고 끝나면 지워요(mcpConfigFile.mjs, 보안 검토 M3). 플러그인·내 설정이 '묻기'로 정한 도구는 승인 방식과 상관없이 물어요(H2).
//   보안 검토 후속(H1·H3·M1·M2·L1): Codex 권한 넓히기·판정 근거 없는 요청·비밀 파일은 전체 접근에서도 묻고, ACP 는 명령·도구 이름을 여러 칸에서 찾아 봐요(extGuard.forcedAcpCall).
//   Claude  ~/.claude.json mcpServers + 켠 플러그인의 MCP 서버 → 실행마다 0600 정의 파일 + --mcp-config <경로>(plugin_<플러그인>_<서버> 이름, 도구 이름이 평소와 같음)
//   Codex   ~/.codex/config.toml [mcp_servers] + 켠 플러그인의 MCP 서버 → 일회용 스레드의 thread/start config(봇 홈 config.toml 에는 쓰지 않음).
//           도구 승인은 기본 '묻기'라 승인 요청으로 오고, 분명한 바깥 쓰기가 아니면 승인 방식대로(lenient 면 실행부가 허용) 처리해요.
//   ACP     에이전트가 자기 설정의 MCP 를 그대로 써요(위 ACP 줄).
//   안전 모드와 남의 글로 시작한 실행(foreign)에는 싣지 않아요: 남의 글이 내 메일·결재·위키 같은 개인 도구를 부르게 할 수 있고, 그 답이 남에게 돌아갈 수 있어서예요.
//   비밀값(env·헤더)은 봇 폴더·저장소·봇 홈에 쓰지 않고 프로세스 인자에도 싣지 않아요(Claude 는 앱 데이터 폴더의 0600 파일, 실행 뒤 지움).
//           내 로그인이 키체인에 있어 봇 홈을 쓸 수 없으면 실행하지 않아요(codex_home). 평소 홈으로 돌면 내 allow 규칙이 샌드박스·승인을 건너뛰어서예요(보안 리뷰 H3).
//   ACP     에이전트마다 지침 파일·위치가 달라(Gemini ~/.gemini/GEMINI.md 등) ACP 로는 끌 수 없어요. 그대로 실려요(stage11 인계에 적음)
//           개인 설정의 자동 허용(Gemini autoAccept·tools.allowed 등)은 권한 요청 없이 셸을 돌려 강제 승인이 끼어들 자리가 없어요(보안 리뷰 M5).
//           그래서 남의 글로 시작한 주인 방식 실행(foreign)은 ACP 로 돌리지 않아요(acp_foreign, 실행기는 안전 모드로 낮춰요).
//           격리 홈(sandbox-exec)은 셸·쓰기를 막아 주인 방식의 코드 일을 할 수 없어 고르지 않았어요.
//   안전 모드는 원래 안전 실행(임시 홈)이라 어느 플랫폼이든 개인 설정이 실리지 않아요.
// ACP 안전 모드의 도구 감시(보안 검토 2): 안전 실행은 443 을 막지 않고, 권한을 묻지 않고 도는 도구(웹 가져오기 등)는 앱이 거절할 기회가 없어요.
//   그래서 AI에게 묻기처럼 안전 실행 확인의 도구 시험을 통과한 에이전트만 쓰고(acpReady, 아니면 acp_unchecked),
//   도는 중에도 묻지 않고 돈 실행 도구를 보면 바로 끊어요(toolGuard). 웹 찾기·읽기는 Claude·Codex 의 안전 모드처럼 열어요(web). 메일·웹훅처럼 이 서비스 밖 사람이 시작한 실행과 둘러보기·기억 정리처럼 필요한 것이 모두 프롬프트에 든 실행(toolless)은 도구를 하나도 쓰지 않게 해요(noTools).
//   묻지 않고 도구를 쓴 것이 드러나면(autoRan) 그 에이전트를 막아 다음부터 쓰지 않아요(onAcpTools → 안전 실행 상태의 markTools, acp_tools).
// 시험: test/serviceBotPolicy.test.mjs(가짜 실행부)
import { readFile } from 'node:fs/promises';
import { isAbsolute, relative } from 'node:path';
import { isAcpPlatform } from '../agentPlatforms.mjs';
import { topAiOptions } from '../aiOptions.mjs';
import { lenientAccess, platformAccess } from './policy.mjs';
import { forcedAcpCall, forcedApproval, forcedRequest, mcpToolName } from './extGuard.mjs';
import { promptToolMatcher } from './ownerMcp.mjs';
import { removeMcpConfig, writeMcpConfig } from './mcpConfigFile.mjs';
import { GUARD_FILE, ensureCodexGuard, projectCodexFiles } from './codexGuard.mjs';
import { isSensitivePath } from '../ai/sensitive.mjs';
import { realParentPath } from '../ai/acpOptions.mjs';
import { prepareBotCodexHome } from './botCodexHome.mjs';
import { maskSecrets } from '../secrets.mjs';
import { t } from '../../core/i18n/index.mjs';

const int = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);

/** 실행부가 준 사용량 → 서버 ack 모양 */
export function usageOf(u, ms) {
  const out = { ms: int(ms) };
  if (u && typeof u === 'object') {
    if (u.input) out.inputTokens = int(u.input);
    if (u.output) out.outputTokens = int(u.output);
    const cache = int(u.cacheRead) + int(u.cacheWrite);
    if (cache) out.cacheTokens = cache;
  }
  return out;
}
/** 여러 차례의 사용량 더하기 */
export function addUsage(a = {}, b = {}) {
  const out = { ...a };
  for (const k of ['ms', 'inputTokens', 'outputTokens', 'cacheTokens']) if (b[k]) out[k] = (out[k] || 0) + b[k];
  return out;
}

/** 강제 승인을 지킬 수 있게 낮춘 권한 값(위 머리 설명). forced 가 아니면 platformAccess 그대로.
 * ACP '모든 권한'은 낮추지 않아요(lenient): 실행부가 저절로 답하기 전에 분명한 바깥 쓰기만 주인에게 물어요(acp.mjs forceAsk). */
export function forcedAccess(platform, permission, forced = true, lenient = false) {
  const base = platformAccess(platform, permission);
  if (!forced) return base;
  if (platform === 'codex') return { approval: base.approval === 'full-access' ? 'auto' : base.approval, reviewer: 'user' };
  if (isAcpPlatform(platform)) return { approval: base.approval === 'bypassPermissions' && !lenient ? 'acceptEdits' : base.approval };
  return base;
}

/**
 * Codex '모든 권한'(전체 접근)을 '자동'으로 낮춰 돌 때, 낮춘 탓에 온 승인 요청(명령·파일 수정·MCP 도구)은
 * 분명한 바깥 쓰기가 아니면 묻지 않고 허용해요(전체 접근이면 묻지 않고 했을 일). 아래는 주인에게 물어요(2026-12-21 보안 검토 H1·M1·M2).
 *   - 분명한 바깥 쓰기(extGuard.forcedRequest)
 *   - 권한 넓히기(request 'permissions', 명령·파일 요청에 더 넓은 권한이 딸린 'widen', 막힌 주소에 접속하는 'network'): 허용하면 낮춘 샌드박스(네트워크 없음)가 풀려 다음 명령이 승인 없이 밖으로 나가요. 늘 묻고 기억하지 않아요
 *   - 켜진 터미널에 글자 넣기(request 'stdin'): 거기서 도는 프로그램을 알아야 뜻을 알 수 있어 판정하지 않아요
 *   - 판정할 근거가 없는 요청: 명령 글이 빈 명령, 도구 이름을 알 수 없는 MCP 도구, 고칠 파일을 알 수 없는 파일 요청
 *   - 비밀 파일(sensitive.mjs)이나 앱이 두는 강제 승인 규칙 파일(codexGuard GUARD_FILE)을 고치는 파일 요청(ACP 의 acpAutoAnswer 와 같은 기준)
 *   - 계획·MCP 서버의 확인 폼 같은 그 밖의 요청
 */
export function lenientCodexAsk(askApproval, { cwd = '', mark = (x) => x } = {}) {
  const realCwd = cwd ? realParentPath(cwd) : '';
  const touchyAt = (s, base) => {
    const rel = base && isAbsolute(s) ? relative(base, s) : s;
    const inside = rel && !rel.startsWith('..') && !isAbsolute(rel);
    const norm = (inside ? rel : s).replace(/\\/g, '/');
    return isSensitivePath(norm) || isSensitivePath(norm.replace(/^[~/]+/, '')) || norm === GUARD_FILE.split('\\').join('/') || norm.endsWith(`/${GUARD_FILE.split('\\').join('/')}`);
  };
  // 적힌 경로와 링크를 따라간 실제 경로를 둘 다 봐요(재검토 N5: 작업 폴더 안 링크 폴더로 비밀 파일을 고치는 요청)
  const touchy = (p) => {
    const s = String(p || '');
    const real = realParentPath(s, cwd);
    return touchyAt(s, cwd) || (!!real && real !== s && (touchyAt(real, realCwd) || touchyAt(real, cwd)));
  };
  return async (req) => {
    const r = req && typeof req === 'object' ? req : {};
    // 켜진 터미널에 넣는 글자는 거기서 도는 프로그램에 따라 뜻이 달라져(비밀번호 물음·원격 셸·확인 물음) 명령처럼 판정할 수 없어요. 늘 주인에게 물어요
    const always = ['permissions', 'widen', 'network'].includes(r.request) ? t('main.extGuard.widenReason') : r.request === 'stdin' ? t('main.extGuard.stdinReason') : '';
    if (always) return askApproval({ ...r, forced: true, noRemember: true, why: always, agentReason: r.reason || '', reason: [always, r.reason].filter(Boolean).join('\n') });
    // 플러그인·내 설정이 '묻기'로 정한 MCP 도구(소유자 결정 H2)는 실행부가 표시해 둬요(mark)
    const marked = mark(r);
    if (marked?.forced) return askApproval(marked);
    if (forcedRequest(r, { unsureToo: false })) return askApproval(req);
    if (r.kind === 'command') {
      const argv = Array.isArray(r.argv) ? r.argv.join(' ') : String(r.argv ?? '');
      return argv.trim() || String(r.detail ?? '').trim() ? 'once' : askApproval(req);
    }
    if (r.request === 'mcpTool') return typeof r.server === 'string' && r.server && String(r.tool || '').startsWith(`${r.server} · `) && String(r.tool).length > r.server.length + 3 ? 'once' : askApproval(req);
    if (r.kind === 'file') {
      const paths = Array.isArray(r.paths) ? r.paths.filter((p) => typeof p === 'string' && p) : [];
      return paths.length && !paths.some(touchy) ? 'once' : askApproval(req);
    }
    return askApproval(req);
  };
}

// 저장소 Codex 설정 파일에서 승인·샌드박스를 건너뛰게 할 수 있는 핵심 줄만 짧게 뽑아 확인 창에 보여요(최대 8줄, 줄당 120자). 읽지 못하면 빈 목록.
const KEY_LINE = /^\s*(?!\s)(sandbox_mode|approval_policy|sandbox_workspace_write|\[mcp_servers[^\]]*\]|command\s*=|.*decision\s*=\s*["']allow["'])/;
export async function configHighlights(files) {
  const out = [];
  for (const f of (files || []).slice(0, 6)) {
    let text = '';
    try { text = (await readFile(f, 'utf8')).slice(0, 20000); } catch { continue; }
    for (const line of text.split('\n')) if (KEY_LINE.test(line) && out.length < 8) out.push(maskSecrets(line.trim()).slice(0, 120)); // command 줄 등에 섞인 토큰·비밀값은 가려서 보여 줌
  }
  return out;
}

const friendly = (message, code) => Object.assign(new Error(message), { friendly: true, code });

/**
 * @param {object} o
 * @param {Record<string, Function>} o.runners 실행부(claude·codex·acp)
 * @param {(platform:string) => boolean} [o.available] 이 Mac 에서 그 플랫폼을 쓸 수 있는지(연결한 에이전트)
 * @param {(platform:string) => Promise<{ ready:string }>} [o.acpReady] ACP 안전 모드에 쓸 수 있는지(orchestrator.askReady, 'ok' 만 실행)
 * @param {(platform:string) => void} [o.onAcpTools] 묻지 않고 도구를 쓴 ACP 에이전트를 막아요(안전 실행 상태 markTools)
 * @returns {(a: { platform:string, mode:'owner'|'safe', permission:string, cwd:string, readDirs?:string[], prompt:string, system:string, model?:string, effort?:string,
 *   askApproval:Function, onProgress?:Function, signal?:AbortSignal }) => Promise<{ text:string, usage:object, parts:object[], answer:string }>}
 * @param {string} [o.codexHomeDir] 봇 전용 CODEX_HOME 을 둘 곳(앱 폴더 안). 없으면 평소 홈
 * @param {(dir:string) => string|null} [o.codexHome] 봇 홈 준비(시험에서 바꿈)
 * @param {(text:string) => void} [o.warn]
 * @param {(platform:string) => Promise<Array>} [o.models] Claude·Codex 모델 목록(고르지 않은 모델을 화면처럼 맨 위 모델로 채움)
 * @param {(platform:'claude'|'codex') => object|null|Promise<object|null>} [o.ownerMcp] 주인 방식 실행에 실을 내 MCP 서버 정의(ownerMcp.mjs). 안전 모드·foreign 에는 부르지 않아요
 */
export function createExecute({ runners, models: modelsOf = async () => [], ownerMcp = () => null, ownerPromptTools = () => [], available = () => true, acpReady = async () => ({ ready: 'check' }), onAcpTools = () => {}, now = Date.now, codexGuard = ensureCodexGuard, codexProject = projectCodexFiles, codexHomeDir = '', codexHome = prepareBotCodexHome, mcpConfigDir = '', mcpConfigReady = null, warn = () => {} }) {
  const botCodexHome = () => {
    if (!codexHomeDir) return null; // 홈 자리가 없으면(시험) 실행하지 않음
    try { return codexHome(codexHomeDir) || null; } catch (e) { warn(`봇 전용 Codex 홈을 준비하지 못했어요: ${e?.message || e}`); return null; } // hangul-ok: log
  };
  // procs: 이 실행이 띄운 프로세스를 끝날 때 끝내게 실행부가 적는 곳(runProcs.mjs, 저장소에서 일하는 실행만)
  // memoryFile: 봇이 적는 자기 기억(봇 폴더의 MEMORY.md). 이 파일 하나에 쓰는 것은 어느 승인 방식에서도 묻지 않아요(ai/memoryFile.mjs)
  // readDirs: 쓰기도 되는 더 연 폴더(worktree 실행의 봇 폴더: MEMORY.md), readOnlyDirs: 읽기만 여는 폴더(봇 설정의 "읽을 폴더", 보안 리뷰 H4)
  return async function execute({ verifyConsent, platform, mode, permission, cwd, readDirs = [], readOnlyDirs = [], prompt, system, model = '', effort = '', askApproval, onProgress, signal, forceAsk = forcedApproval, foreign = false, toolless = false, procs = null, memoryFile = '' }) {
    if (!platform || !available(platform)) throw friendly(t('main.execute.botsAgentPlatformCant'), 'platform_unavailable');
    const codexHomeArg = () => {
      const home = botCodexHome();
      if (!home) {
        warn('봇 전용 Codex 홈을 쓸 수 없어(로그인 파일 없음) Codex 서비스 봇 실행을 하지 않았어요.'); // hangul-ok: log
        throw friendly(t('main.execute.botsCodexHomeCouldnt'), 'codex_home');
      }
      return { codexHome: home };
    };
    const started = now();
    const deny = async () => 'deny';
    // 추론 강도: Claude·Codex 만(ACP 는 모델 칸으로만 고름). 값은 claudeRunOptions·codexRunOptions 가 그 플랫폼의 단계인지 다시 봐요.
    // 고르지 않은 모델('')은 봇 칩이 보여 주는 맨 위 모델로 실행해요. 목록을 못 읽으면 '' 그대로(2026-12-18).
    // 고르지 않은 추론 강도도 봇 칩이 보여 주는 단계(보통, aiOptions.mjs usualEffort)로 실행해요(2026-12-31).
    // 고른 강도가 그 모델에 없는 단계여도 같아요(봇 설정은 마지막에 고른 값을 남겨 둠).
    if (platform === 'claude' || platform === 'codex') {
      ({ model = '', effort = '' } = topAiOptions(platform, { model, effort }, await Promise.resolve().then(() => modelsOf(platform)).catch(() => [])));
    }
    const tuned = effort ? { effort } : {};
    const dirs = [...new Set([cwd, ...readDirs, ...readOnlyDirs].filter(Boolean))];
    // '나 대신 판단'·'모든 권한'(그 플랫폼에서 실제로 그렇게 도는 것, policy.lenientAccess): 판정할 수 없는 명령·보호 파일은 앱이 강제로 묻지 않고 그 방식이 정해요.
    // 분명한 바깥 쓰기(병합·force push·메일 보내기 등)는 어느 방식이든 늘 물어요. 남이 시작한 실행(foreign)은 권한이 편집 자동 수락까지라 해당하지 않아요(capPermission).
    // 남의 글로 시작한 실행(foreign)은 실행기가 권한을 편집 자동 수락까지로 낮추지만(capPermission), 실행부에서도 한 번 더 막아요(보안 검토 L1).
    const lenient = mode !== 'safe' && !foreign && lenientAccess(platform, permission);
    // 플러그인·내 설정이 '묻기'(approval_mode = "prompt")로 정한 MCP 도구(2026-12-21 소유자 결정 H2 '플러그인 설정은 존중', ownerMcp.ownerPromptTools):
    // 승인 방식과 상관없이 주인에게 묻고 기억하지 않아요. Claude 는 훅 판정(force), Codex 는 승인 요청(mark), ACP 는 둘 다로 봐요.
    const promptHit = mode === 'safe' ? () => null : promptToolMatcher(await Promise.resolve().then(() => ownerPromptTools()).catch((e) => { warn(`'묻기'로 정한 내 MCP 도구를 읽지 못했어요: ${e?.message || e}`); return []; })); // hangul-ok: log
    // tool '*'·prefix: 묻기 근거(플러그인 설정 파일)를 읽지 못해 그 서버의 도구를 모두 묻는 것(재검토 N3)
    const promptWhy = (hit, name) => {
      const unread = hit.tool === '*' || !!hit.prefix;
      const tool = unread ? String(/^mcp__.+?__(.+)$/.exec(String(name || ''))?.[1] || name || '') : hit.tool;
      return { what: t('main.extGuard.promptTool', { tool }), reason: t(unread ? 'main.extGuard.promptUnreadReason' : 'main.extGuard.promptToolReason') };
    };
    const judge = forceAsk ? (name, input, opts) => { const hit = promptHit(name); return hit ? promptWhy(hit, name) : forceAsk(name, input, opts); } : forceAsk;
    const force = judge && lenient ? (name, input) => judge(name, input, { unsureToo: false }) : judge;
    const mark = (req) => {
      if (!req || typeof req !== 'object' || req.forced) return req;
      const tool = mcpToolName(req);
      const hit = promptHit(tool);
      if (!hit) return req;
      const w = promptWhy(hit, tool);
      return { ...req, forced: true, noRemember: true, rememberLabel: undefined, rememberTip: undefined, rule: undefined, why: `${w.what} · ${w.reason}`, agentReason: req.reason || '', reason: [`${w.what} · ${w.reason}`, req.reason].filter(Boolean).join('\n') };
    };
    const markedAsk = (req) => askApproval(mark(req));
    // 내 MCP 서버(D, 2026-12-21): 주인이 시작한 주인 방식 실행에만 실어요. 안전 모드·남의 글로 시작한 실행(foreign)에는 싣지 않아요.
    const loadMcp = async (p) => (mode !== 'safe' && !foreign ? await Promise.resolve().then(() => ownerMcp(p, { cwd, signal })).catch((e) => { warn(`내 MCP 서버를 읽지 못했어요: ${e?.message || e}`); return null; }) : null); // hangul-ok: log
    let r;
    if (isAcpPlatform(platform)) {
      if (typeof runners.acp !== 'function') throw friendly(t('main.execute.botsAgentPlatformCant'), 'platform_unavailable');
      if (mode !== 'safe' && foreign) throw friendly(t('main.execute.runsStartedOtherPeoples'), 'acp_foreign');
      if (mode === 'safe') {
        const st = await Promise.resolve().then(() => acpReady(platform, { web: !toolless })).catch(() => null);
        if (st?.ready !== 'ok') throw friendly(t('bots.fail.acp_unchecked'), 'acp_unchecked');
        if (verifyConsent) await verifyConsent();
      }
      try {
        r = mode === 'safe'
          ? await runners.acp({ agent: platform, cwd, prompt, system, model, once: true, safe: true, isolation: { readDirs: toolless ? [] : dirs }, approval: '', askApproval: deny, ...(toolless ? { noTools: true } : { toolGuard: true, web: foreign ? 'public' : true, onProgress }), signal })
          : await runners.acp({ agent: platform, cwd, prompt, system, model, once: true, tools: 'mcp', approval: forcedAccess(platform, permission, !!forceAsk, lenient).approval, askApproval: markedAsk, memoryFile, signal, ...(procs ? { procs } : {}), ...(lenient && force ? { forceAsk: (title, call) => forcedAcpCall(title, call, { judge: force }), guardFree: true } : {}) });
      } catch (e) {
        if (mode === 'safe' && e?.code === 'tools') {
          if (e.autoRan === true) { try { onAcpTools(platform); } catch (err) { warn(`묻지 않고 도구를 쓴 에이전트를 막아 두지 못했어요: ${err?.message || err}`); } } // hangul-ok: log
          throw friendly(t('bots.fail.acp_tools'), 'acp_tools');
        }
        throw e;
      }
    } else if (platform === 'claude' || platform === 'codex') {
      const run = runners[platform];
      if (typeof run !== 'function') throw friendly(t('main.execute.botsAgentPlatformCant'), 'platform_unavailable');
      if (platform === 'codex' && mode !== 'safe' && forceAsk && !(await codexGuard(cwd, { wide: lenient }).catch(() => false))) { // 넓힌 꼴은 lenient 실행에만(재검토 N1, codexGuard.mjs)
        throw friendly(t('main.execute.codexForcedApprovalRules'), 'codex_guard');
      }
      // 저장소가 스스로 둔 Codex 설정(.codex/rules 의 allow·.codex/config.toml)은 샌드박스·승인을 건너뛸 수 있어 실행 전에 주인에게 물어요(보안 리뷰 H3 남은 것)
      if (platform === 'codex' && mode !== 'safe') {
        const found = await codexProject(cwd).catch(() => []);
        if (found.length) {
          const keys = await configHighlights(found).catch(() => []);
          const ok = await askApproval({
            kind: 'svcCodexConfig', tool: t('main.execute.runRepositorysCodexSettings'), forced: true, noRemember: true,
            reason: t('main.execute.repositoryRunFolderHas'),
            detail: [found.join('\n'), ...(keys.length ? ['', ...keys] : [])].join('\n'),
          }).catch(() => 'deny');
          if (ok !== 'once') throw friendly(t('main.execute.repositoryHasCodexSettings'), 'codex_project');
        }
        if (verifyConsent) await verifyConsent();
      }
      const mcp = mode === 'safe' ? null : await loadMcp(platform);
      // Claude 의 내 MCP 정의는 실행마다 0600 파일로 넘기고 끝나면 지워요(비밀값이 프로세스 인자에 남지 않게, 보안 검토 M3). 쓸 곳이 없으면 싣지 않아요.
      let mcpFile = '';
      if (platform === 'claude' && mcp && Object.keys(mcp).length) {
        if (!mcpConfigDir) warn('내 MCP 정의를 둘 폴더가 없어 이번 실행에는 내 MCP 서버를 싣지 않았어요.'); // hangul-ok: log
        // 켤 때 남은 파일 지우기가 끝난 뒤에 써요(재검토 N4). 쓰지 못하면(링크 폴더 등) 경고만 남기고 내 MCP 없이 실행해요.
        else mcpFile = await Promise.resolve(mcpConfigReady).catch(() => {}).then(() => writeMcpConfig(mcpConfigDir, mcp)).catch((e) => { warn(`내 MCP 정의 파일을 쓰지 못해 이번 실행에는 싣지 않았어요: ${e?.message || e}`); return ''; }); // hangul-ok: log
      }
      const ask = platform === 'codex' && lenient && forceAsk ? lenientCodexAsk(markedAsk, { cwd, mark }) : markedAsk;
      try {
        r = mode === 'safe'
          ? await run({ mode: 'summary', cwd, prompt, system, model, aiOptions: { ...tuned }, askApproval: deny, onProgress, signal, noRecord: true, isolation: {}, ...(toolless ? {} : { web: foreign ? 'public' : true }) })
          : await run({
            mode: 'chat', cwd, prompt, system, model, aiOptions: { ...tuned, ...forcedAccess(platform, permission, !!forceAsk) }, askApproval: ask, memoryFile, onProgress, signal, noRecord: true, readDirs: readDirs.filter(Boolean), readOnlyDirs: readOnlyDirs.filter(Boolean), botRun: true, ...(procs ? { procs } : {}), ...(platform === 'codex' && forceAsk ? { botForced: true } : {}),
            ...(platform === 'claude' && force ? { forceAsk: force } : {}), ...(platform === 'claude' && lenient ? { botLenient: true } : {}),
            ...(platform === 'codex' ? codexHomeArg() : {}), ...(platform === 'codex' && mcp && Object.keys(mcp).length ? { ownerMcp: mcp } : {}), ...(mcpFile ? { ownerMcpFile: mcpFile } : {}),
          });
      } finally {
        if (mcpFile) await removeMcpConfig(mcpFile).catch((e) => warn(`내 MCP 정의 파일을 지우지 못했어요(다음에 앱을 켤 때 지워요): ${e?.message || e}`)); // hangul-ok: log
      }
    } else {
      throw friendly(t('main.execute.botCantUsePlatform'), 'platform_unavailable');
    }
    // parts·answer: 실행부가 모은 한 일(조각)과 그 차례의 날것 답 글. 실행기가 실행 기록에 남겨요(runParts.mjs, WP4b)
    return { text: String(r?.text || '').trim(), usage: usageOf(r?.usage, now() - started), parts: Array.isArray(r?.parts) ? r.parts : [], answer: String(r?.text || '') };
  };
}
