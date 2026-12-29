import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { agentHistoryItems, historyAgent } from '../src/lib/soloList.js';
import { cleanScope, scopeRows } from '../electron/soloRange.mjs';
import { readKoSource } from './koSource.mjs';

// API 키로 연결한 모델(ai 'llm')은 없앴습니다. 에이전트는 Claude·Codex 만 남아 그 둘로 시험합니다.
const rows = [
  { key: 'claude-one', ai: 'claude', name: '첫 대화', at: 3 },
  { key: 'codex-one', ai: 'codex', model: 'gpt-5', name: '둘째 대화', at: 4 },
  { key: 'claude-two', ai: 'claude', name: '셋째 대화', at: 2 },
  { key: 'legacy', ai: 'codex', name: '예전 대화', at: 1, archived: true },
];

test('기본 기록은 전체 최근순이며 보관된 대화는 별도로 접어 둔다', () => {
  const items = agentHistoryItems(rows);
  assert.deepEqual(items.filter(row => row.type === 'row').map(row => row.id), ['codex-one', 'claude-one', 'claude-two']);
  assert.equal(items.find(row => row.type === 'arch').count, 1);
});

test('에이전트별로 묶고, 접은 묶음의 대화는 목록에서 뺀다', () => {
  assert.equal(historyAgent(rows[1]), 'codex');
  const items = agentHistoryItems(rows, { group: 'agent', closed: new Set(['agent:codex']) });
  assert.deepEqual(items.filter(row => row.type === 'ai').map(row => row.agent), ['codex', 'claude']);
  assert.ok(!items.some(row => row.id === 'codex-one'));
});

test('에이전트별 일괄 선택의 범위를 메인 프로세스에서도 보존한다', () => {
  const scope = cleanScope({ tab: '', agent: 'codex', query: '둘째' });
  assert.deepEqual(scopeRows(rows, scope).map(row => row.key), ['codex-one']);
  // 없앤 에이전트 이름(예전 판의 llm:<공급자>)은 범위로 받지 않습니다.
  assert.equal(cleanScope({ tab: '', agent: 'llm:gemini' }), null);
});

test('에이전트 대화 화면의 연결 입구는 설정으로 연결된다', () => {
  const home = readKoSource(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  // 이미 연결한 에이전트의 로그인만 풀렸을 때는 작업 화면에서 바로 로그인하고(MA5a-24), 연결하지 않은 것은 설정으로 가요
  assert.equal(home.match(/<AiLoginButton /g).length, 1);
  assert.match(home, /: usable\.login \? <AiLoginButton [^\n]*\n\s*: check\?\.\[ai\]\?\.connected === false && [^\n]*onSettings\?\.\(\)/);
  assert.doesNotMatch(home, /openTerminal\(/);
  assert.match(home, /onClick=\{onSettings\}[^>]*>.*에이전트 연결/);
});
