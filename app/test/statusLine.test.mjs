// 상태 줄(#6): 실행부 메시지(재시도·대화 줄이기·한도·경고)를 진행 줄 글·대화 안 한 줄로 바꾸는 규칙
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeStatus, codexStatus, resetText } from '../electron/ai/statusLine.mjs';

test('Claude api_retry: 진행 줄에 몇 번째 재시도인지', () => {
  assert.deepEqual(claudeStatus({ type: 'system', subtype: 'api_retry', attempt: 2, max_retries: 10, retry_delay_ms: 500, error_status: 529 }), { progress: '다시 시도하고 있어요 · 2번째', progressKey: 'notes.local.status.retryingN', progressParams: { n: 2 } });
  assert.equal(claudeStatus({ type: 'system', subtype: 'api_retry' }).progress, '다시 시도하고 있어요');
});

test('Claude 대화 줄이기: compacting 은 진행 줄, 끝나면 지우고, 경계는 대화 안 한 줄(자동·직접 구분)', () => {
  assert.equal(claudeStatus({ type: 'system', subtype: 'status', status: 'compacting' }).progress, '기록을 줄이고 있어요');
  assert.deepEqual(claudeStatus({ type: 'system', subtype: 'status', status: null }), { progress: '' });
  assert.equal(claudeStatus({ type: 'system', subtype: 'status', status: 'requesting' }), null);
  assert.equal(claudeStatus({ type: 'system', subtype: 'status', status: null, compact_result: 'failed' }).notice.tone, 'error');
  assert.equal(claudeStatus({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 1 } }).notice.text, '기록이 길어 앞부분을 요약해 줄였어요.');
  assert.equal(claudeStatus({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 1 } }).notice.text, '기록을 요약해 줄였어요.');
});

test('Claude 한도: 막힘·경고는 언제 풀리는지와 함께 한 번만, 허용은 알리지 않음', () => {
  const seen = new Set();
  const at = Date.UTC(2026, 10, 17, 6, 0) / 1000;
  const hit = claudeStatus({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: at } }, seen);
  assert.equal(hit.notice.tone, 'error');
  assert.match(hit.notice.text, /^5시간 사용 한도에 닿았어요\. .+에 풀려요\.$/);
  assert.equal(claudeStatus({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: at } }, seen), null);
  const warn = claudeStatus({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.83, resetsAt: at } }, seen);
  assert.match(warn.notice.text, /^주간 한도의 83%를 썼어요\./);
  assert.equal(claudeStatus({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } }, seen), null);
  assert.equal(claudeStatus({ type: 'assistant', message: {} }), null);
});

test('한도 시각: 초·밀리초 모두, 모르면 빈 글', () => {
  const s = Date.UTC(2026, 10, 17, 6, 0) / 1000;
  assert.equal(resetText(s), resetText(s * 1000));
  assert.match(resetText(s), /11월 17일/);
  assert.equal(resetText(0), '');
  assert.equal(resetText('x'), '');
});

test('Codex 알림: 경고·설정 경고·모델 바뀜·더 쓰지 않는 기능은 한 줄, 다시 시도할 오류는 진행 줄', () => {
  assert.deepEqual(codexStatus('warning', { message: 'Running low on context' }), { notice: { text: 'Running low on context', tone: 'info' } });
  const metadata = codexStatus('warning', { message: 'Model metadata for `gpt-6.2-astra` not found. Defaulting to fallback metadata; this can degrade performance and cause issues.' });
  assert.deepEqual(metadata, { notice: { text: '모델 gpt-6.2-astra 정보를 찾지 못해 기본 정보로 계속해요. 일부 기능이 예상과 다르게 동작할 수 있어요.', tone: 'info' } }); // 날것 경고를 고친 글: 키 없이 text 만
  // 설정 파일 경고는 한 번만 보이도록 config 표시를 붙임(실제 Codex 경고가 대화마다 쌓였음)
  assert.deepEqual(codexStatus('configWarning', { summary: 'unknown key foo' }).notice, { text: 'Codex 설정 경고: unknown key foo', tone: 'info', config: true });
  assert.equal(codexStatus('model/rerouted', { fromModel: 'gpt-5.5', toModel: 'gpt-5.4', reason: 'highRiskCyberActivity', threadId: 't', turnId: 'u' }).notice.text, 'gpt-5.5 대신 gpt-5.4로 답해요.');
  assert.equal(codexStatus('deprecationNotice', { summary: 'detached review is deprecated' }).notice.text, 'detached review is deprecated');
  assert.deepEqual(codexStatus('error', { error: { message: 'x' }, willRetry: true, threadId: 't', turnId: 'u' }), { progress: '다시 시도하고 있어요', progressKey: 'notes.local.status.retrying', progressParams: {} });
  assert.equal(codexStatus('error', { error: { message: 'x' }, willRetry: false }), null);
  assert.equal(codexStatus('thread/compacted', { threadId: 't' }).notice.text, '기록이 길어 앞부분을 요약해 줄였어요.');
  assert.equal(codexStatus('item/started', {}), null);
  assert.equal(codexStatus('warning', {}), null);
});

test('상태 글은 문구 길이 기준(알림 50자·두 문장)을 넘지 않음', () => {
  const at = Date.UTC(2026, 10, 17, 6, 0) / 1000;
  const texts = [
    claudeStatus({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day_sonnet', resetsAt: at } }).notice.text,
    claudeStatus({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', rateLimitType: 'seven_day_opus', utilization: 91, resetsAt: at } }).notice.text,
    claudeStatus({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto' } }).notice.text,
  ];
  for (const t of texts) {
    assert.ok([...t].length <= 50, t);
    assert.ok((t.match(/[.?!](?=\s|$)/g) || []).length <= 2, t);
  }
});

// 실제 codex-cli 0.172 가 보낸 글(2026-11-29): 영어 원문이 낱말 중간("multi_a")에서 잘려 대화마다 두 줄씩 보였음.
test('Codex 설정 파일 경고는 한국어 한 줄로, 모르는 글은 낱말 중간에서 자르지 않음', () => {
  const dep = '`[features].multi_agent` is deprecated. It still controls the V1 fallback. `[agents].enabled = false` disables subagent tools even when the model selects a subagent version, unless `[features].multi_agent_v2` is set.';
  assert.deepEqual(codexStatus('deprecationNotice', { summary: dep }).notice, { text: 'Codex 설정의 [features].multi_agent 항목은 더 이상 사용되지 않아요.', tone: 'info', config: true });
  const ign = 'Codex is ignoring 1 unrecognized configuration setting. Check for typos or deprecated settings. user (/Users/me/.codex/config.toml): `features.child_agents_md` is ignored.';
  assert.deepEqual(codexStatus('warning', { message: ign }).notice, { text: 'Codex 설정의 알 수 없는 항목 1개(features.child_agents_md)는 무시돼요.', tone: 'info', config: true });
  const long = codexStatus('deprecationNotice', { summary: 'word '.repeat(60) }).notice.text;
  assert.match(long, /word…$/);
  assert.ok(long.length <= 201);
});
