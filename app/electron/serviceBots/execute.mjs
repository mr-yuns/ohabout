// 서비스 봇 실행의 플랫폼 층(서비스 봇 설계안 3절 "플랫폼·격리"). 지금의 실행부(오케스트레이터의 runners: ai/claude.mjs·ai/codex.mjs·ai/acp.mjs)를 그대로 써요.
//   안전 모드(남이 부른 멘션·웹훅으로 시작): 묻지 않음(승인 요청은 모두 거절), 사람의 봇(A)의 남이 부른 호출과 같은 안전 실행
//     Claude·Codex  mode 'summary' + 안전 실행(ai/isolation.mjs: 임시 홈·로그인 정보만, 도구 없음). 봇 파일·자료는 프롬프트로 넣어요
//     ACP           일회용 safe 실행 + 격리(once·safe·isolation, 봇 폴더·읽을 폴더는 읽기만)
//   주인 방식(주인이 부름·예약, 또는 안전 모드에서 주인이 PC 작업을 허용함): 봇 폴더(또는 새 worktree)에서 정한 권한 방식(policy.platformAccess)
//     Claude  mode 'chat' 일회용(noRecord) · Codex mode 'chat' 일회용 스레드 · ACP 일회용 실행
// 사용량은 실행부가 주는 만큼(토큰)과 걸린 시간을 서버 ack 모양({ ms, inputTokens, outputTokens, cacheTokens })으로 바꿔요.
// 바깥 쓰기 강제 승인(결정 19, extGuard.mjs): 주인 방식 실행에서 권한 방식과 상관없이 병합·force push 같은 명령이 주인 승인으로 오게 해요.
//   Claude  PreToolUse 훅(forceAsk)이 모든 승인 방식에서 먼저 물어요
//   Codex   "전체 접근"은 "자동"(작업 폴더 쓰기·네트워크 없음 → 밖으로 나가는 명령은 승인 요청)으로 낮추고, 승인은 자동 검토 대신 늘 주인(reviewer 'user').
//           사용자 execpolicy allow 규칙은 승인 방식과 상관없이 명령을 통과시키므로, 실행 폴더에 decision="prompt" 프로젝트 규칙을 둬 이겨요
//           (codexGuard.mjs). 둘 수 없으면(같은 이름의 남의 파일) 실행하지 않고 알려요.
//   ACP     "모든 권한"은 "편집 자동 수락"으로 낮춰 명령 실행이 늘 승인으로 와요(acpOptions.acpAutoAnswer)
// 주인의 개인 지침 빼기: 주인 방식 실행도 봇 폴더·저장소의 프로젝트 지침과 봇의 SOUL.md·MEMORY.md(지침에 넣음)로만 일하고,
//   주인 개인의 전역 지침·훅·플러그인·메모리는 싣지 않아요(봇 답 끝에 주인의 "Wiki 반영 후보" 같은 줄이 붙지 않게).
//   Claude  botRun: 설정 출처를 프로젝트·로컬만, 플러그인·자동 메모리 끔, 로그인·접속 칸만 옮김(ai/claude.mjs claudeOptions)
//   Codex   botRun: 훅·플러그인·앱 연결·메모리 끔 + 봇 전용 CODEX_HOME(botCodexHome.mjs: 로그인 링크·모델/공급자만 든 config.toml·빈 rules,
//           전역 AGENTS.md·내 MCP 서버·notify·내 execpolicy allow 규칙 없음)에서 app-server 를 따로 띄움.
//           내 로그인이 키체인에 있어 봇 홈을 쓸 수 없으면 실행하지 않아요(codex_home). 평소 홈으로 돌면 내 allow 규칙이 샌드박스·승인을 건너뛰어서예요(보안 리뷰 H3).
//   ACP     에이전트마다 지침 파일·위치가 달라(Gemini ~/.gemini/GEMINI.md 등) ACP 로는 끌 수 없어요. 그대로 실려요(stage11 인계에 적음)
//           개인 설정의 자동 허용(Gemini autoAccept·tools.allowed 등)은 권한 요청 없이 셸을 돌려 강제 승인이 끼어들 자리가 없어요(보안 리뷰 M5).
//           그래서 남의 글로 시작한 주인 방식 실행(foreign)은 ACP 로 돌리지 않아요(acp_foreign, 실행기는 안전 모드로 낮춰요).
//           격리 홈(sandbox-exec)은 셸·쓰기를 막아 주인 방식의 코드 일을 할 수 없어 고르지 않았어요.
//   안전 모드는 원래 안전 실행(임시 홈)이라 어느 플랫폼이든 개인 설정이 실리지 않아요.
// ACP 안전 모드의 도구 감시(보안 검토 2): 안전 실행은 443 을 막지 않고, 권한을 묻지 않고 도는 도구(웹 가져오기 등)는 앱이 거절할 기회가 없어요.
//   그래서 AI에게 묻기처럼 안전 실행 확인의 도구 시험을 통과한 에이전트만 쓰고(acpReady, 아니면 acp_unchecked),
//   도는 중에도 묻지 않고 돈 웹·실행 도구를 보면 바로 끊어요(toolGuard). 메일·웹훅처럼 이 서비스 밖 사람이 시작한 실행과 둘러보기·기억 정리처럼 필요한 것이 모두 프롬프트에 든 실행(toolless)은 도구를 하나도 쓰지 않게 해요(noTools).
//   묻지 않고 도구를 쓴 것이 드러나면(autoRan) 그 에이전트를 막아 다음부터 쓰지 않아요(onAcpTools → 안전 실행 상태의 markTools, acp_tools).
// 시험: test/serviceBotPolicy.test.mjs(가짜 실행부)
import { readFile } from 'node:fs/promises';
import { isAcpPlatform } from '../agentPlatforms.mjs';
import { topAiOptions } from '../aiOptions.mjs';
import { platformAccess } from './policy.mjs';
import { forcedApproval } from './extGuard.mjs';
import { ensureCodexGuard, projectCodexFiles } from './codexGuard.mjs';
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

/** 강제 승인을 지킬 수 있게 낮춘 권한 값(위 머리 설명). forced 가 아니면 platformAccess 그대로 */
export function forcedAccess(platform, permission, forced = true) {
  const base = platformAccess(platform, permission);
  if (!forced) return base;
  if (platform === 'codex') return { approval: base.approval === 'full-access' ? 'auto' : base.approval, reviewer: 'user' };
  if (isAcpPlatform(platform)) return { approval: base.approval === 'bypassPermissions' ? 'acceptEdits' : base.approval };
  return base;
}

// 저장소 Codex 설정 파일에서 승인·샌드박스를 건너뛰게 할 수 있는 핵심 줄만 짧게 뽑아 확인 창에 보여요(최대 8줄, 줄당 120자). 읽지 못하면 빈 목록.
const KEY_LINE = /^\s*(sandbox_mode|approval_policy|sandbox_workspace_write|\[mcp_servers[^\]]*\]|command\s*=|.*decision\s*=\s*["']allow["'])/;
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
 *   askApproval:Function, onProgress?:Function, signal?:AbortSignal }) => Promise<{ text:string, usage:object }>}
 * @param {string} [o.codexHomeDir] 봇 전용 CODEX_HOME 을 둘 곳(앱 폴더 안). 없으면 평소 홈
 * @param {(dir:string) => string|null} [o.codexHome] 봇 홈 준비(시험에서 바꿈)
 * @param {(text:string) => void} [o.warn]
 * @param {(platform:string) => Promise<Array>} [o.models] Claude·Codex 모델 목록(고르지 않은 모델·추론 강도를 화면처럼 맨 위 모델·그 모델의 기본 단계로 채움)
 */
export function createExecute({ runners, models: modelsOf = async () => [], available = () => true, acpReady = async () => ({ ready: 'check' }), onAcpTools = () => {}, now = Date.now, codexGuard = ensureCodexGuard, codexProject = projectCodexFiles, codexHomeDir = '', codexHome = prepareBotCodexHome, warn = () => {} }) {
  const botCodexHome = () => {
    if (!codexHomeDir) return null; // 홈 자리가 없으면(시험) 실행하지 않음
    try { return codexHome(codexHomeDir) || null; } catch (e) { warn(`봇 전용 Codex 홈을 준비하지 못했어요: ${e?.message || e}`); return null; } // hangul-ok: log
  };
  // readDirs: 쓰기도 되는 더 연 폴더(worktree 실행의 봇 폴더: MEMORY.md), readOnlyDirs: 읽기만 여는 폴더(봇 설정의 "읽을 폴더", 보안 리뷰 H4)
  return async function execute({ verifyConsent, platform, mode, permission, cwd, readDirs = [], readOnlyDirs = [], prompt, system, model = '', effort = '', askApproval, onProgress, signal, forceAsk = forcedApproval, foreign = false, toolless = false }) {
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
    // 고르지 않은 모델·추론 강도('')는 봇 칩이 보여 주는 값(맨 위 모델·그 모델의 기본 단계)으로 실행해요. 목록을 못 읽으면 '' 그대로(2026-12-18).
    if ((platform === 'claude' || platform === 'codex') && (!model || !effort)) {
      const top = topAiOptions(platform, { model, effort }, await Promise.resolve().then(() => modelsOf(platform)).catch(() => []));
      model = top.model || '';
      effort = top.effort || '';
    }
    const tuned = effort ? { effort } : {};
    const dirs = [...new Set([cwd, ...readDirs, ...readOnlyDirs].filter(Boolean))];
    let r;
    if (isAcpPlatform(platform)) {
      if (typeof runners.acp !== 'function') throw friendly(t('main.execute.botsAgentPlatformCant'), 'platform_unavailable');
      if (mode !== 'safe' && foreign) throw friendly(t('main.execute.runsStartedOtherPeoples'), 'acp_foreign');
      if (mode === 'safe') {
        const st = await Promise.resolve().then(() => acpReady(platform)).catch(() => null);
        if (st?.ready !== 'ok') throw friendly(t('bots.fail.acp_unchecked'), 'acp_unchecked');
        if (verifyConsent) await verifyConsent();
      }
      try {
        r = mode === 'safe'
          ? await runners.acp({ agent: platform, cwd, prompt, system, model, once: true, safe: true, isolation: { readDirs: toolless ? [] : dirs }, approval: '', askApproval: deny, ...(toolless ? { noTools: true } : { toolGuard: true }), signal })
          : await runners.acp({ agent: platform, cwd, prompt, system, model, once: true, approval: forcedAccess(platform, permission, !!forceAsk).approval, askApproval, signal });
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
      if (platform === 'codex' && mode !== 'safe' && forceAsk && !(await codexGuard(cwd).catch(() => false))) {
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
      r = mode === 'safe'
        ? await run({ mode: 'summary', cwd, prompt, system, model, aiOptions: { ...tuned }, askApproval: deny, onProgress, signal, noRecord: true, isolation: {} })
        : await run({
          mode: 'chat', cwd, prompt, system, model, aiOptions: { ...tuned, ...forcedAccess(platform, permission, !!forceAsk) }, askApproval, onProgress, signal, noRecord: true, readDirs: readDirs.filter(Boolean), readOnlyDirs: readOnlyDirs.filter(Boolean), botRun: true,
          ...(platform === 'claude' && forceAsk ? { forceAsk } : {}), ...(platform === 'codex' ? codexHomeArg() : {}),
        });
    } else {
      throw friendly(t('main.execute.botCantUsePlatform'), 'platform_unavailable');
    }
    return { text: String(r?.text || '').trim(), usage: usageOf(r?.usage, now() - started) };
  };
}
