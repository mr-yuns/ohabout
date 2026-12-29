// 보낸 말풍선의 스킬·MCP 표시(ComposerToken.jsx SaidText, lib/slashKnown.js): 입력칸과 같은 그림과 색, 복사하면 "/이름"
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { knownSlash, learnSlash, saysSlash, slashWanted, wantSlash } from '../src/lib/slashKnown.js';
import { composerTokens } from '../src/lib/composerToken.js';

const skill = { group: 'skill', kind: 'skill', name: 'review', path: '/secret/SKILL.md' };

test('읽은 이름만 알아보고, 플랫폼마다 따로이며, 같은 목록을 다시 읽어도 새로 그리지 않음', () => {
  const kinds = (ai) => composerTokens('먼저 /review 해 줘', knownSlash(ai)).map((x) => x.kind);
  assert.deepEqual(kinds('claude'), []);
  learnSlash('claude', [skill, { group: 'ohabout', kind: 'ohabout', name: '질문' }]);
  assert.deepEqual([kinds('claude'), kinds('codex')], [['skill'], []]);
  const now = knownSlash('claude');
  learnSlash('claude', [skill]); learnSlash('claude', null); learnSlash('', [skill]);
  assert.equal(knownSlash('claude'), now);
  assert.ok(!JSON.stringify(now).includes('SKILL.md') && !now.some((i) => i.kind === 'ohabout'));
  assert.deepEqual(knownSlash(''), []);
});

test('모르는 이름이 든 말풍선이 보이는 동안에만 목록을 읽게 함', () => {
  const a = wantSlash('codex'), b = wantSlash('codex');
  assert.equal(slashWanted('codex'), true); assert.equal(slashWanted('claude'), false);
  a(); assert.equal(slashWanted('codex'), true);
  b(); assert.equal(slashWanted('codex'), false);
});

test('경로·날짜·주소만 든 글로는 목록을 읽지 않음', () => {
  for (const text of ['/review', '보고 /문서 로', '줄\n/a']) assert.equal(saysSlash(text), true, text);
  for (const text of ['/usr/bin 봐', '12 /3', 'and/or', 'https://a.b/c', '', null]) assert.equal(saysSlash(text), false, String(text));
  const t = performance.now(); saysSlash(`/${'a'.repeat(100000)}/ `.repeat(3)); saysSlash('/a/ '.repeat(30000)); assert.ok(performance.now() - t < 500);
});

test('Mac·폰의 보낸 말풍선이 모두 같은 부품을 씀', () => {
  const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
  assert.equal(read('app/src/components/AiChat.jsx').match(/<SaidText /g).length, 2); // 보낸 말·줄 선 말
  assert.match(read('app/src/components/ServiceBotChat.jsx'), /svc-bub selectable"><SaidText /);
  for (const f of ['AiParts', 'SvcBots']) assert.doesNotMatch(read(`mobile/src/ui/${f}.jsx`), /ai-bubble-text">\{/);
});
