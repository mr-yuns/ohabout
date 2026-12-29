// Claude 생각 요약: 내 설정(~/.claude/settings.json)에 showThinkingSummaries 를 정하지 않았을 때만 내 비공개 대화에서 켭니다.
// 켜지 않으면 Claude 가 생각 글 없이 서명만 보내 "생각함" 칸이 비어 있습니다(Orca 처럼 생각을 접어 보이려는 것).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { claudeOptions, claudeSummariesUnset } from '../electron/ai/claude.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ohabout-think-'));
const file = (name, body) => { const f = join(dir, name); writeFileSync(f, body); return f; };

test('설정 파일에 값이 없거나 읽지 못하면 앱이 정해도 됩니다', () => {
  assert.equal(claudeSummariesUnset(join(dir, 'none.json')), true);
  assert.equal(claudeSummariesUnset(file('empty.json', '{}')), true);
  assert.equal(claudeSummariesUnset(file('bad.json', '{')), true);
});

test('설정 파일에 켬·끔을 직접 정했으면 그대로 따릅니다', () => {
  assert.equal(claudeSummariesUnset(file('on.json', '{"showThinkingSummaries":true}')), false);
  assert.equal(claudeSummariesUnset(file('off.json', '{"showThinkingSummaries":false}')), false);
});

test('내 비공개 대화에서만 flag 설정에 생각 요약을 넣고, 빠른 모드와 합칩니다', () => {
  const chat = claudeOptions({ mode: 'chat', cwd: '/tmp', askSummaries: true });
  assert.equal(chat.settings?.showThinkingSummaries, true);
  const fast = claudeOptions({ mode: 'chat', cwd: '/tmp', askSummaries: true, aiOptions: { speed: 'fast' } });
  assert.deepEqual(fast.settings, { fastMode: true, showThinkingSummaries: true, autoContinueAtUsageLimit: false });
  // 한도 뒤 이어 가기는 앱이 하므로(limitWait.mjs) 대화 실행에서는 늘 Claude Code 의 기다림을 끕니다.
  assert.deepEqual(claudeOptions({ mode: 'chat', cwd: '/tmp' }).settings, { autoContinueAtUsageLimit: false }, '내 설정에 정한 값이 있으면 생각 요약은 넣지 않음');
  assert.equal(claudeOptions({ mode: 'question-own', cwd: '/tmp', askSummaries: true }).settings?.showThinkingSummaries, undefined, '질문 조사에는 넣지 않음');
});

test('대화 실행과 이어 쓰는 세션이 내 설정을 확인해 넘깁니다', () => {
  const src = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  assert.match(src, /askSummaries: mode === 'chat' && claudeDeps\.summariesUnset\(\)/);
  assert.match(src, /askSummaries: claudeDeps\.summariesUnset\(\)/);
});
