// 설정 › AI 의 기본 모델·기본 승인 방식과 모델 목록 보관(modelCatalog.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { binStamp, cleanModel, createModelCatalog } from '../electron/ai/modelCatalog.mjs';
import { scopedAiOptions, prefsWithAiOptions } from '../electron/aiOptions.mjs';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const claudeList = [
  { id: 'default', name: 'Default (recommended)', isDefault: true, description: 'Opus 5.5 · Best for everyday, complex tasks', efforts: ['low', 'max'], fast: true },
  { id: 'opus', name: 'Opus 5.5', efforts: ['low'] },
  { id: 'claude-fable-5-2', name: 'Fable 5.2', description: 'Most capable', efforts: ['low', 'max'] },
];

function setup({ fetch, stamp = 'bin:1' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'catalog-'));
  const file = join(dir, 'ai-models.json');
  const calls = { claude: 0, codex: 0 };
  const state = { stamp, fetch };
  const make = () => createModelCatalog({
    file,
    stampOf: async () => state.stamp,
    fetchers: {
      claude: async () => { calls.claude += 1; return state.fetch('claude'); },
      codex: async () => { calls.codex += 1; return state.fetch('codex'); },
    },
  });
  return { dir, file, calls, state, make, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('모델 목록 보관: 처음엔 새로 읽어 기억하고, 같은 실행 파일이면 AI 를 다시 띄우지 않으며 앱을 다시 켜도 파일에서 바로 읽음', async () => {
  const t = setup({ fetch: (ai) => ({ models: ai === 'claude' ? claudeList : [{ id: 'gpt-6-astra', name: 'GPT-6-Astra' }], version: ai === 'claude' ? '2.1.308' : '0.165.0' }) });
  try {
    const cat = t.make();
    const first = await cat.list('claude');
    assert.equal(first.state, 'ready');
    assert.deepEqual(first.models.map((m) => m.id), ['default', 'opus', 'claude-fable-5-2'], 'Claude Code 가 알려 준 모델 전부(Fable 포함)');
    assert.equal(first.version, '2.1.308');
    assert.equal(first.models[2].description, 'Most capable');
    await cat.list('claude');
    assert.deepEqual(await cat.models('claude'), first.models);
    assert.equal(t.calls.claude, 1, '같은 실행 파일이면 다시 읽지 않음');
    assert.deepEqual((await cat.list('codex')).models.map((m) => m.name), ['GPT-6-Astra']);
    // 앱을 다시 켜도(새 보관) 파일에서 바로
    const again = t.make();
    assert.deepEqual((await again.list('claude')).models.map((m) => m.id), ['default', 'opus', 'claude-fable-5-2']);
    assert.equal(t.calls.claude, 1);
    // 다시 확인(force)은 새로 읽음
    await again.list('claude', { force: true });
    assert.equal(t.calls.claude, 2);
  } finally { t.done(); }
});

test('모델 목록 보관: 실행 파일이 바뀌면(업데이트) 새로 읽고, 새로 읽지 못하면 같은 실행 파일의 목록만 씀(앱에 적어 둔 목록 없음)', async () => {
  let ok = true;
  const t = setup({ fetch: () => (ok ? { models: claudeList } : { models: [] }) });
  try {
    const cat = t.make();
    await cat.list('claude');
    ok = false;
    assert.equal((await cat.refresh('claude')).state, 'kept', '못 읽으면 읽어 둔 목록');
    assert.equal((await cat.refresh('claude')).models.length, 3);
    // 실시간 조회(사용 한도와 함께)가 비면 읽어 둔 목록으로 채움
    assert.equal((await cat.take('claude', { models: [], limits: [{ label: '5시간' }] })).models.length, 3);
    t.state.stamp = 'bin:2'; // 업데이트
    const after = await cat.list('claude');
    assert.deepEqual([after.state, after.models.length], ['failed', 0], '다른 실행 파일의 목록은 쓰지 않음');
    t.state.stamp = '';
    assert.equal((await cat.list('claude')).state, 'missing');
    ok = true;
    t.state.stamp = 'bin:2';
    const live = await cat.take('claude', { models: claudeList, version: '2.2.0' });
    assert.equal(live.models.length, 3);
    assert.equal((await cat.list('claude')).version, '2.2.0', '실시간 조회 결과도 기억함');
  } finally { t.done(); }
});

test('모델 목록 보관: 동시에 불러도 한 번만 읽고, 파일의 모양이 맞지 않는 줄은 버림', async () => {
  let release;
  const t = setup({ fetch: () => new Promise((r) => { release = () => r({ models: claudeList }); }) });
  try {
    const cat = t.make();
    const a = cat.list('claude');
    const b = cat.refresh('claude');
    await new Promise((r) => setImmediate(r));
    release();
    await Promise.all([a, b]);
    assert.equal(t.calls.claude, 1);
    writeFileSync(t.file, JSON.stringify({ claude: { stamp: 'bin:1', models: [{ id: 'bad id!' }, { id: 'opus', name: 'Opus', efforts: ['low', 'BAD'] }, null] }, other: { stamp: 'x', models: [{ id: 'a' }] } }));
    const loaded = await t.make().list('claude');
    assert.deepEqual(loaded.models, [{ id: 'opus', name: 'Opus', isDefault: false, efforts: ['low'] }]);
    assert.equal(cleanModel({ id: 'x', name: 1 }).name, 'x');
    assert.equal(binStamp(''), '');
    assert.match(binStamp(process.execPath), /:\d+:\d+$/);
  } finally { t.done(); }
});

test('기본값: 대화·채널에서 고르지 않으면 설정의 기본 모델·승인 방식, 고른 대화는 그 값', () => {
  const prefs = prefsWithAiOptions({}, 'claude', { model: 'claude-fable-5-2', effort: '', speed: '', thinking: '', permission: 'acceptEdits' });
  assert.deepEqual([scopedAiOptions(prefs, 'claude', undefined).model, scopedAiOptions(prefs, 'claude', undefined).permission], ['claude-fable-5-2', 'acceptEdits']);
  const own = { model: 'haiku', effort: '', speed: '', thinking: '', permission: 'plan' };
  assert.deepEqual([scopedAiOptions(prefs, 'claude', own).model, scopedAiOptions(prefs, 'claude', own).permission], ['haiku', 'plan']);
});

test('메인·화면 연결: 모델 목록은 설치된 앱에서 읽어 보관하고, 설정 › AI 카드마다 기본 모델·기본 승인 방식 줄', () => {
  const main = read('electron/main.mjs');
  // API 키로 연결한 모델(llm)을 없애 모델 목록은 Claude·Codex 의 것만 읽습니다.
  assert.match(main, /aiModels: async \(ai\) => \(localAgentAllowed\(ai\) \? await modelCatalog\.models\(ai\) : \[\]\)/, '연결한 계정에만 적용하는 실행 전 모델 목록');
  assert.match(main, /const info = await modelCatalog\.take\(ai, live\);/);
  assert.match(main, /handle\('ai:models', async \(rawAi, force\) => \{/);
  assert.match(main, /modelCatalog\.refresh\(ai\)/, '앱을 연 뒤 뒤에서 새로 읽음');
  assert.match(read('electron/preload.cjs'), /aiModels: \(ai, force\) => call\('ai:models', ai, force\),/);
  // Codex: 나눠 주는 목록을 끝까지, Claude: supportedModels() 전부와 판
  const codex = read('electron/ai/codex.mjs');
  assert.match(codex, /request\('model\/list', cursor \? \{ cursor, limit: 100 \} : \{ limit: 100 \}/);
  assert.match(read('electron/ai/claude.mjs'), /q\.initializationResult\(\)/);
  const settings = read('src/dialogs/Settings.jsx');
  // 2026-11 설정 › 에이전트 연결 개편(docs/design/screens/agents.md): 기본값 · 이 Mac의 에이전트 · 곧 연결할 수 있어요 세 묶음(API로 연결한 에이전트는 없앰).
  // Claude·Codex 는 같은 줄 부품(LocalAgentRow)을 쓰고, 설치·연결된 에이전트의 줄을 펼치면 기본 모델·기본 승인 방식 줄이 보입니다.
  assert.match(settings, /const ready = connected && info\?\.available === true;/);
  // 모든 에이전트 플랫폼을 같은 줄로 보이게 된 뒤로, 펼침(기본 모델·승인 방식)은 Claude·Codex(native)에서만 보입니다.
  assert.match(settings, /const native = agent\.connect === 'native';/);
  // ACP 에이전트도 펼쳐서 기본 모델·승인 방식·에이전트 설정을 정함(연결된 도구 카드는 Claude·Codex 만)
  assert.match(settings, /const expandable = native \|\| agent\.connect === 'acp';/);
  assert.match(settings, /\{expandable && ready && open && \(\n\s*<div className="agent-row-detail">\n\s*<AiDefaultRows ai=\{agent\.id\} tick=\{tick\} \/>\n\s*\{native \? <AiCard /);
  assert.match(settings, /tick=\{modelsTick\}/);
  assert.doesNotMatch(settings, /LlmDefaultRows|API로 연결한 에이전트/);
  const rows = read('src/dialogs/AiDefaults.jsx');
  assert.match(rows, /window\.room\.aiSetOptions\(ai, next, null\)/, '범위 없는 저장 = 전역 기본값(전체 접근 확인 창은 메인이 띄움)');
  assert.match(rows, />\{followLabel\(nameOf\(ai\)\)\}<span className="mi-sub">기본 모델<\/span><\/MenuItem>/);
  assert.doesNotMatch(rows, /claude-|gpt-|'opus'|'sonnet'/, '모델 이름을 화면에 적어 두지 않음');
});
