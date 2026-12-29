// 사전의 한 객체 안에 같은 이름이 두 번 있으면 뒤의 글이 앞의 글을 말없이 덮어써요(엉뚱한 글이 나와도 아무 오류가 없음). 자바스크립트가 알려 주지 않으니 여기서 막아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createI18n } from '../core/i18n/index.mjs';
const { parse } = createRequire(import.meta.url)('@babel/parser');

/** 같은 객체에 두 번 적힌 이름: ['칸.이름 앞줄·뒷줄'] */
function repeated(code) {
  const found = [];
  const walk = (n, at) => {
    if (Array.isArray(n)) { n.forEach((x) => walk(x, at)); return; }
    if (!n || typeof n !== 'object') return;
    if (n.type === 'ObjectExpression') {
      const lines = new Map();
      for (const p of n.properties) {
        if (!p.key || p.computed) continue;
        const name = String(p.key.name ?? p.key.value);
        if (lines.has(name)) found.push(`${[...at, name].join('.')} ${lines.get(name)}·${p.loc.start.line}`);
        lines.set(name, p.loc.start.line);
      }
    }
    const inner = n.type === 'ObjectProperty' && !n.computed ? [...at, String(n.key.name ?? n.key.value)] : at;
    for (const [k, v] of Object.entries(n)) if (k !== 'loc' && k !== 'key') walk(v, inner);
  };
  walk(parse(code, { sourceType: 'module' }).program, []);
  return found;
}

test('찾는 법: 글·함수·묶음이 섞여도, 깊은 곳도 찾고 다른 객체의 같은 이름은 괜찮음', () => {
  assert.deepEqual(repeated("export default { a: { x: 'one', y: { x: 'ok' }, x: (p) => `${p.n}` }, b: { x: 'ok' } };"), ['a.x 1·1']);
  assert.deepEqual(repeated("export default { a: { one: '1' }, 'a': { two: '2' } };"), ['a 1·1']);
  assert.deepEqual(repeated("const W = { x: { q: 1,\n q: 2 } }; export default { x: W.x };"), ['x.q 1·2']);
});

for (const dir of ['../core/i18n/', '../../server/src/i18n/']) test(`사전(${dir.replaceAll('../', '')}): 한 객체에 같은 이름이 두 번 없음`, () => {
  const root = new URL(dir, import.meta.url);
  const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.mjs'));
  for (const loc of ['ko', 'en']) assert.ok(files.some((f) => f === `${loc}/notes.mjs`), `${loc} 사전을 읽음`);
  assert.deepEqual(files.flatMap((f) => repeated(readFileSync(new URL(f, root), 'utf8')).map((x) => `${f} ${x}`)), []);
});

test('덮여 있던 글: 자리마다 제 글이 나옴', () => {
  const ko = createI18n('ko').t, en = createI18n('en').t;
  // 처음 여는 대화의 자리표시(화면 읽기): 다이렉트 메시지를 "채널"이라고 읽던 자리
  assert.equal(ko('chat.room.opening', { place: '‘민수’ 다이렉트 메시지를', title: '민수', kind: 'dm' }), '‘민수’ 다이렉트 메시지를 여는 중');
  assert.equal(en('chat.room.opening', { place: '', title: 'Joon', kind: 'dm' }), 'Opening "Joon"');
  assert.equal(ko('chat.room.openingRoom', { dm: true }), '다이렉트 메시지를 여는 중이에요.');
  // 질문이 삭제됨: 기록에 남는 까닭(검토가 끝남)과 [올리기]를 눌렀을 때의 답(올릴 수 없음)
  assert.equal(ko('notes.local.orch.questionDeleted'), '원 질문이 삭제되어 검토가 끝났어요.');
  assert.equal(ko('notes.local.orch.answerQuestionGone'), '원 질문이 삭제되어 답을 올릴 수 없어요.');
  assert.equal(ko('notes.local.orch.agentUnavailable', { name: 'Codex' }), '이 Mac에서 Codex를 사용할 수 없어요.');
  assert.equal(ko('notes.local.orch.agentUnavailable', { name: 'Copilot' }), '이 Mac에서 Copilot을 사용할 수 없어요.');
  assert.equal(en('notes.local.orch.agentUnavailable', { name: 'Codex' }), "Codex can't be used on this Mac.");
  const orch = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(orch, /orch\.agentUnavailable'\)/, '에이전트 이름을 늘 함께 넘김');
  assert.match(orch, /orch\.answerQuestionGone'\)\), \{code:'question_deleted'\}/);
});
