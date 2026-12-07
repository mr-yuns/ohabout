// 일하는 중에 실행부가 알려 주는 상태(재시도·대화 줄이기·한도·경고)를 화면 글로 바꾸는 순수 함수.
// progress: 진행 줄(지금 하는 일 옆)에 잠깐 보일 글 · notice: 대화 안에 남길 한 줄 안내({ text, tone })
// Claude: SDK 메시지 SDKAPIRetryMessage(api_retry) · SDKStatusMessage(status: compacting, compact_result) ·
//   SDKCompactBoundaryMessage(compact_boundary, trigger auto·manual) · SDKRateLimitEvent(rate_limit_info.status allowed_warning·rejected)
// Codex: app-server 알림 warning{message} · configWarning{summary} · model/rerouted{fromModel,toModel} · deprecationNotice{summary} ·
//   error{error.message, willRetry} · thread/compacted
// 글은 지금 앱 언어(notes.local.status.*)로 만들고, 같은 키·params 를 progressKey·progressParams / notice.key·params 로 함께 돌려줘요(받는 쪽이 다른 언어로 다시 그리게).
// 시험: test/statusLine.test.mjs
import { t } from '../../core/i18n/index.mjs';

const one = (s, max = 80) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const codexWarning = (message) => {
  const raw = one(message, 200);
  const match = /^Model metadata for [`']([^`']+)[`'] not found\. Defaulting to fallback metadata(?:; this can degrade performance and cause issues\.)?$/i.exec(raw);
  if (!match) return raw;
  return t('notes.local.status.modelMetadata', { model: match[1] });
};

// 문장을 낱말 중간에서 자르지 않고 줄여 끝에 … 를 붙입니다.
const clip = (s, max) => { const t = one(s, 10000); if (t.length <= max) return t; const cut = t.slice(0, max); const at = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf(' ')); return `${(at > max * 0.5 ? cut.slice(0, at) : cut).replace(/[.,;:]\s*$/, '')}…`; };
const firstCode = (s) => /`([^`]+)`/.exec(String(s || ''))?.[1] || '';
/**
 * Codex 설정 파일(~/.codex/config.toml)에 관한 경고를 한국어 한 줄로(실제 codex-cli 0.172 에서 받은 글, 2026-11-29).
 *   "`[features].multi_agent` is deprecated. …" → 쓰지 않는 항목
 *   "Codex is ignoring 1 unrecognized configuration setting. … `features.child_agents_md` is ignored." → 알 수 없는 항목
 * 알아보지 못한 글은 낱말 중간에서 자르지 않고 줄여 그대로 둡니다.
 */
export function codexConfigNote(text) {
  const raw = String(text || '');
  const ignored = /ignoring (\d+) unrecognized configuration setting/i.exec(raw);
  if (ignored) { const key = [...raw.matchAll(/`([^`]+)` is ignored/g)].map((m) => m[1]).slice(0, 3).join(', '); return t('notes.local.status.configIgnored', { n: Number(ignored[1]), keys: key }); }
  if (/\bis deprecated\b/i.test(raw) && firstCode(raw)) return t('notes.local.status.configDeprecated', { key: firstCode(raw) });
  return '';
}

/** 실행부가 주는 시각(초 또는 ms) → ms. 모르면 0. */
const resetMs = (at) => { const n = Number(at); return Number.isFinite(n) && n > 0 ? (n < 1e12 ? n * 1000 : n) : 0; };
// 진행 줄 글과 대화 안 한 줄: 지금 앱 언어의 글 + 같은 키·params
const progressOf = (key, params = {}) => ({ progress: t(key, params), progressKey: key, progressParams: params });
const noticeOf = (key, params, tone) => ({ text: t(key, params), key, params, tone });

/** 다시 채워지는 때(초 또는 ms 의 시각)를 "11월 17일 오후 3:00" 꼴로. 모르면 ''. */
export function resetText(at, { locale = 'ko-KR' } = {}) {
  const n = Number(at);
  if (!Number.isFinite(n) || n <= 0) return '';
  const ms = n < 1e12 ? n * 1000 : n;
  return new Date(ms).toLocaleString(locale, { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

// 한도를 쓴 비율: 0~1 로 오면 %, 그보다 크면 그대로 %
const percent = (u) => {
  const n = Number(u);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n <= 1 ? n * 100 : n);
};

/** 이 Mac 의 시간대(풀리는 시각을 읽는 쪽이 같은 시각으로 풀게 함) */
const zoneOf = () => Intl.DateTimeFormat().resolvedOptions().timeZone || '';

/**
 * Claude SDK 메시지 하나 → { progress?, notice? } (상태 메시지가 아니면 null).
 * seen: 같은 실행에서 한 번만 알릴 것(한도 경고)을 기억하는 Set
 */
export function claudeStatus(msg, seen = new Set()) {
  if (!msg || typeof msg !== 'object') return null;
  if (msg.type === 'system' && msg.subtype === 'api_retry') {
    const n = Number(msg.attempt) || 0;
    return n > 0 ? progressOf('notes.local.status.retryingN', { n }) : progressOf('notes.local.status.retrying');
  }
  if (msg.type === 'system' && msg.subtype === 'status') {
    if (msg.status === 'compacting') return progressOf('notes.local.status.compacting');
    if (msg.compact_result === 'failed') return { progress: '', notice: noticeOf('notes.local.status.compactFailed', {}, 'error') };
    // 줄이기가 끝나면(status 가 비면) 진행 줄의 "줄이는 중"을 지웁니다.
    return msg.status === null || msg.compact_result === 'success' ? { progress: '' } : null;
  }
  if (msg.type === 'system' && msg.subtype === 'compact_boundary') {
    const auto = msg.compact_metadata?.trigger === 'auto';
    return { notice: noticeOf(auto ? 'notes.local.status.compactedAuto' : 'notes.local.status.compacted', {}, 'info') };
  }
  if (msg.type === 'rate_limit_event') {
    const info = msg.rate_limit_info || {};
    const limit = String(info.rateLimitType || '');
    const at = resetMs(info.resetsAt);
    if (info.status === 'rejected') {
      const key = `rejected:${info.rateLimitType || ''}`;
      if (seen.has(key)) return null;
      seen.add(key);
      return { notice: noticeOf('notes.local.status.limitHit', { limit, at, ...(at ? { tz: zoneOf() } : {}) }, 'error') };
    }
    if (info.status === 'allowed_warning') {
      const key = `warn:${info.rateLimitType || ''}`;
      if (seen.has(key)) return null;
      seen.add(key);
      const pct = percent(info.utilization);
      return { notice: noticeOf('notes.local.status.limitWarn', { limit, at, ...(at ? { tz: zoneOf() } : {}), ...(pct !== null ? { pct } : {}) }, 'info') };
    }
    return null;
  }
  return null;
}

/** Codex app-server 알림 하나 → { progress?, notice? } (상태 알림이 아니면 null). */
export function codexStatus(method, params = {}) {
  const p = params && typeof params === 'object' ? params : {};
  // 설정 파일에 관한 경고는 config: true(대화마다 되풀이하지 않게 실행부가 한 번만 보임)
  if (method === 'warning' && p.message) { const c = codexConfigNote(p.message); return { notice: { text: c || clip(codexWarning(p.message), 200), tone: 'info', ...(c ? { config: true } : {}) } }; }
  if (method === 'configWarning' && p.summary) return { notice: { text: codexConfigNote(p.summary) || t('notes.local.status.configWarning', { summary: clip(p.summary, 160) }), tone: 'info', config: true } };
  if (method === 'deprecationNotice' && p.summary) { const c = codexConfigNote(p.summary); return { notice: { text: c || clip(p.summary, 200), tone: 'info', ...(c ? { config: true } : {}) } }; }
  if (method === 'model/rerouted' && p.toModel) return { notice: noticeOf('notes.local.status.rerouted', { from: one(p.fromModel, 40), to: one(p.toModel, 40) }, 'info') };
  // 다시 시도할 오류만 진행 줄로 보입니다. 끝내는 오류는 차례 끝(turn/completed)이 오류 줄로 남깁니다.
  if (method === 'error' && p.willRetry) return progressOf('notes.local.status.retrying');
  if (method === 'thread/compacted') return { notice: noticeOf('notes.local.status.compactedAuto', {}, 'info') };
  return null;
}
