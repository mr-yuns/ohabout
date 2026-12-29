// Mac 의 에이전트 입력칸 "/" 목록: 글 중간에서 고르기(lib/slashPick.js), 여러 자리의 칩(lib/composerToken.js), 쓴 스킬을 Codex 실행에 붙이기(aiCommands.mjs typedSkills),
// 채널의 작업 공간·홈 작업·일하는 중에 보낸 말이 모두 같은 길을 타는지 봐요. 실제 AI 를 부르지 않아요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { agentSlashAt } from '../src/lib/agentSlash.js';
import { keepSlashOff, pickApp, pickSlash, slashOpens, slashShown } from '../src/lib/slashPick.js';
import { composerTokens } from '../src/lib/composerToken.js';
import { joinSkills, mcpFillText, shownSlashItems, typedSkills } from '../electron/aiCommands.mjs';
import { codexSteerParams } from '../electron/ai/codex.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { i18nFor, setLocale } from '../core/i18n/index.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const home = mkdtempSync(join(tmpdir(), 'ohabout-slash-'));
after(() => rmSync(home, { recursive: true, force: true }));

const REVIEW = { group: 'skill', kind: 'skill', name: 'review', desc: '바뀐 코드를 봐요', path: '/s/review/SKILL.md' };
const DOCS = { group: 'skill', kind: 'skill', name: 'docs:문서', desc: '문서를 정리해요', path: '/s/docs/SKILL.md' };
const FIGMA = { group: 'mcp', kind: 'server', name: 'figma', desc: '연결됨' };
const MODEL = { group: 'command', kind: 'app', name: 'model', act: 'model', desc: '모델 고르기' };
const CLEAR = { group: 'command', kind: 'app', name: 'clear', act: 'new', desc: '새 대화' };
const ITEMS = [CLEAR, MODEL, REVIEW, DOCS, FIGMA];
const names = (list) => list.map((i) => i.name);
/** "|" 자리에 커서를 둔 글 */
const typed = (s) => { const caret = s.indexOf('|'), text = s.replace('|', ''); return { text, at: agentSlashAt(text, caret) }; };

test('글 중간에서 고르면 치던 자리만 "/이름"으로 바뀌고 앞뒤 글과 커서는 그대로', () => {
  const { text, at } = typed('먼저 /re| 하고 알려 줘');
  assert.deepEqual(names(slashShown(ITEMS, at)), ['review']);
  assert.deepEqual(pickSlash(text, at, REVIEW), { text: '먼저 /review 하고 알려 줘', caret: '먼저 /review '.length });
  const lead = typed('/re|');
  assert.equal(pickSlash(lead.text, lead.at, REVIEW).text, '/review ');
  const mcp = typed('시안은 /fig|');
  assert.equal(pickSlash(mcp.text, mcp.at, FIGMA).text, '시안은 /figma 도구를 써서 ');
  // 같은 이름의 명령·스킬이 있는 서버는 "/" 없이: 보낼 때 그 명령이나 스킬로 실행되지 않게
  assert.equal(pickSlash(mcp.text, mcp.at, FIGMA, [FIGMA, { group: 'skill', kind: 'skill', name: 'figma' }]).text, '시안은 figma 도구를 써서 ');
  for (const name of ['memory', 'status', 'review']) assert.equal(mcpFillText(name), `${name} 도구를 써서 `);
});

test('앱 명령: 글 중간에서는 치던 글자만 지우고 바로 하며, 맨 앞이면 값만 가져가고 다른 글은 남김', () => {
  const mid = typed('고치기 전에 /mo| 확인해 줘');
  assert.deepEqual(names(slashShown(ITEMS, mid.at)), ['model']);
  assert.deepEqual(pickApp(mid.text, mid.at, MODEL), { args: '', text: '고치기 전에 확인해 줘', caret: '고치기 전에 '.length });
  const effort = typed('/eff| high');
  assert.deepEqual(pickApp(effort.text, effort.at, { kind: 'app', act: 'effort', name: 'effort' }), { args: 'high', text: '', caret: 0 });
  const keep = typed('/mo| 이 글은 남겨요');
  assert.deepEqual(pickApp(keep.text, keep.at, MODEL), { args: '', text: '이 글은 남겨요', caret: 0 });
});

test('맞는 것이 없으면 닫히고, 목록을 읽는 중에는 맨 앞이거나 막 "/"를 친 때만 열림', () => {
  const at = (s) => typed(s).at;
  assert.equal(slashOpens(at('/zzz|'), slashShown(ITEMS, at('/zzz|')), false), false);
  assert.equal(slashOpens(at('글 /|'), [], true), true);
  assert.equal(slashOpens(at('글 /us|'), [], true), false);
  assert.equal(slashOpens(at('/us|'), [], true), true);
  assert.equal(slashOpens(null, [], true), false);
});

test('Esc 로 닫은 자리: 그 낱말을 더 치거나 앞의 글을 고쳐도 다시 뜨지 않고, 지우면 잊음', () => {
  const off = '글 /re'.indexOf('/');
  assert.equal(keepSlashOff(off, '글 /re', '글 /rev'), off);
  assert.equal(keepSlashOff(off, '글 /re', '긴 글 /re'), '긴 글 /re'.indexOf('/'));
  assert.equal(keepSlashOff(off, '글 /re', '글 '), -1);
  assert.equal(keepSlashOff(-1, '글', '글 /'), -1);
});

test('칩: 맨 앞의 것과 글 중간의 스킬·MCP 를 모두 칠하고, 경로와 "$이름"은 칠하지 않음', () => {
  const cut = (text) => composerTokens(text, ITEMS).map((x) => [text.slice(x.start, x.end), x.kind]);
  assert.deepEqual(cut('/review 하고 /docs:문서, 그다음 /figma 도구를 써서 봐 줘'), [['/review', 'skill'], ['/docs:문서', 'skill'], ['/figma', 'mcp']]);
  assert.deepEqual(cut('/figma 도구를 써서 봐 줘'), [['/figma', 'mcp']]);
  for (const text of ['/usr/review 를 봐', '이건 $review 예요', 'and/review', '/clearx']) assert.deepEqual(cut(text), [], text);
});

test('MCP 를 고르면 채우는 글은 보는 사람 언어로, 영어는 글 맨 앞과 중간의 첫 글자가 다름', () => {
  setLocale('en');
  try {
    assert.deepEqual([mcpFillText('figma'), mcpFillText('figma', { lead: false })], ['Using the /figma tools, ', 'using the /figma tools, ']);
    const text = 'Check it using the /figma tools, please';
    assert.deepEqual(composerTokens(text, ITEMS).map((x) => text.slice(x.start, x.end)), ['/figma']);
  } finally { setLocale('ko'); }
});

test('쓴 스킬 찾기: Codex 만, 실제 목록의 경로로. 찾을 것이 없는 글은 목록을 읽지 않고, 읽지 못하거나 늦으면 글만 보냄', async () => {
  let read = 0;
  const list = async () => { read += 1; return ITEMS; };
  assert.deepEqual(await typedSkills('codex', '먼저 /review 하고 /docs:문서.', list), [{ name: 'review', path: REVIEW.path }, { name: 'docs:문서', path: DOCS.path }]);
  assert.equal(read, 1);
  for (const [ai, text] of [['claude', '/review'], ['codex', '보통 글'], ['codex', '값은 $review'], ['codex', 'and/or']]) assert.equal(typedSkills(ai, text, list), null, text);
  assert.equal(read, 1);
  // [작업으로 맡기기]가 넣은 글은 채널 글을 옮긴 참고 자료라, 그 속의 이름은 내가 부른 것이 아님(어느 언어로 쓰였든)
  for (const lang of ['ko', 'en']) {
    const text = i18nFor(lang).t('ai.ask.handoffText', { q: '배포는?', text: '이렇게 해요: /review prod' });
    assert.ok(text.includes('/review prod'));
    assert.equal(typedSkills('codex', text, list), null, lang);
    assert.equal(typedSkills('codex', `아래대로 해 줘\n${text}`, list), null, lang); // 앞에 한 줄을 써도 옮긴 글은 옮긴 글
    assert.deepEqual(await typedSkills('codex', `/docs:문서 로 정리해 줘\n\n${text}`, list), [{ name: 'docs:문서', path: DOCS.path }], lang); // 앞에 내가 부른 것은 그대로
  }
  assert.deepEqual(await typedSkills('codex', '/review', async () => { throw new Error('끊김'); }), []);
  assert.deepEqual(await typedSkills('codex', '/review', () => new Promise(() => {}), { ms: 5 }), []);
  assert.deepEqual(joinSkills([{ name: 'review', path: '/a' }], [{ name: 'review', path: '/b' }, { name: 'docs', path: '/c' }]), [{ name: 'review', path: '/a' }, { name: 'docs', path: '/c' }]);
});

test('스킬 파일의 자리는 화면으로 보내지 않음', () => {
  assert.equal(JSON.stringify(shownSlashItems(ITEMS)).includes('SKILL.md'), false);
  assert.deepEqual(names(shownSlashItems(ITEMS)), names(ITEMS));
  assert.equal(shownSlashItems(null), null);
});

test('일하는 중에 보내는 말(turn/steer)에도 스킬 항목이 함께 감', () => {
  const p = codexSteerParams('t', 'u', '/review 도 해 줘', 'n', [{ name: 'review', path: '/s' }]);
  assert.deepEqual(p.input, [{ type: 'text', text: '/review 도 해 줘', text_elements: [] }, { type: 'skill', name: 'review', path: '/s' }]);
  assert.equal(codexSteerParams('t', 'u', '글').input.length, 1);
});

const me = { id: 1, name: '윤시험', email: 'me@test.local' };
function start(runner) {
  const work = join(home, 'shop');
  mkdirSync(work, { recursive: true });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'codex' }], flow: false, title: '주문 취소 개선' });
  const disk = fakeDisk({});
  const store = new SoloStore(join(home, `meta-${Math.random()}`));
  store.setScope('http://test.local', me.id);
  const api = { listClaude: async () => [], claudeInfo: async () => null, claudeMessages: async () => [], listCodex: async () => [], codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }), claudeElsewhere: async () => [] };
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, undoDir: join(home, 'undo'),
    deps: { store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner }, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} }, solo: { store, api, home, confirm: async () => ({ ok: true }), roomTitle: () => '' } } });
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  const asked = [];
  orch.agentItems = async (scope, ai) => { asked.push([scope, ai]); return ITEMS; };
  return { orch, solo: orch.solo, work, asked };
}
const done = (args) => ({ text: '답이에요.', sessionId: 'S', threadId: args.threadId || 'T', newThread: !args.threadId, access: { approval: '', sandbox: '', approvalPolicy: '' }, parts: [], blocked: [] });

test('홈 작업: 글 중간의 "/이름"은 글 그대로 가고 Codex 실행에 스킬이 붙음. 화면 기록도 "/이름", Claude 는 목록을 읽지 않음', async () => {
  const calls = [];
  const t = start(async (args) => { calls.push(args); return done(args); });
  const key = await t.solo.create('codex', t.work);
  await t.solo.chat(await t.solo.prepare(key), '먼저 /review 하고 알려 줘');
  assert.deepEqual([calls[0].prompt, calls[0].skills], ['먼저 /review 하고 알려 줘', [{ name: 'review', path: REVIEW.path }]]);
  assert.equal(t.solo.log(key).find((e) => e.type === 'me').text, '먼저 /review 하고 알려 줘');
  assert.deepEqual(t.asked, [[key, 'codex']]);
  await t.solo.chat(await t.solo.prepare(key), '/review main 하고 /docs:문서', null, { ai: 'codex', item: REVIEW });
  assert.deepEqual([calls[1].prompt, calls[1].skills.map((s) => s.name)], ['/review main 하고 /docs:문서', ['review', 'docs:문서']]);
  const claude = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(claude), '먼저 /review 하고 알려 줘');
  assert.equal(calls[2].prompt, '먼저 /review 하고 알려 줘');
  assert.equal(t.asked.length, 2);
});

test('일하는 중에 보낸 말에도 홈 작업의 스킬이 붙음', async () => {
  const sent = [];
  let end;
  const t = start(async (args) => { args.onSteer?.({ send: async (text, _no, o) => { sent.push([text, o.skills]); return true; } }); await new Promise((r) => { end = r; }); return done(args); });
  const key = await t.solo.create('codex', t.work);
  const turn = t.solo.chat(await t.solo.prepare(key), '시작해 줘');
  await until(() => t.orch.steers.has(key) && !!end);
  assert.equal((await t.solo.steer(key, '이제 /review 도 해 줘')).ok, true);
  end();
  await turn;
  assert.deepEqual(sent, [['이제 /review 도 해 줘', [{ name: 'review', path: REVIEW.path }]]]);
});

test('채널의 작업 공간: 내가 쓴 글의 스킬만 붙고, 고른 글(남의 글)의 "/이름"은 보지 않음', async () => {
  const calls = [];
  const t = start(async (args) => { calls.push(args); return done(args); });
  t.orch.workspaceAi = () => 'codex';
  const quote = [{ id: 5, authorId: 2, author: '가온', text: '/docs:문서 를 써 주세요', kind: 'chat', at: '2026-12-01T01:02:00Z' }];
  await t.orch.chat(1, '이 글을 보고 /review 해 줘', null, null, quote);
  assert.deepEqual(calls.at(-1).skills, [{ name: 'review', path: REVIEW.path }]);
  await t.orch.chat(1, '이 글을 봐 줘', null, null, quote);
  assert.deepEqual(calls.at(-1).skills, []);
  assert.deepEqual(t.asked, [[1, 'codex']]);
});

test('스킬이 아주 많아도 목록에서 끝까지 보임', () => {
  const many = Array.from({ length: 200 }, (_, i) => ({ group: 'skill', kind: 'skill', name: `skill-${i}`, desc: '', aliases: [] }));
  assert.equal(slashShown(many, agentSlashAt('/', 1)).length, 200);
});
