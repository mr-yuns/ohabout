// 입력칸에 쓴 스킬·명령·MCP 를 그림과 이름으로 보이기(2026-12-18·12-28 소유자 요청)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { composerTokens } from '../src/lib/composerToken.js';
import { mcpFillText } from '../electron/aiCommands.mjs';

const items = [
  { group: 'skill', kind: 'skill', name: 'sample-workspace:ALPHA-문서정리-준비' },
  { kind: 'command', name: 'review', aliases: ['rv'] },
  { kind: 'app', name: 'goal' },
  { kind: 'server', name: 'github' },
  { kind: 'ohabout', name: '질문' },
];

const first = (text, list) => composerTokens(text, list)[0] || null;
test('목록에 있는 스킬·명령·앱 명령·MCP 만 맨 앞에서 알아봐요', () => {
  assert.deepEqual(first('/sample-workspace:ALPHA-문서정리-준비', items), { start: 0, end: 31, kind: 'skill' });
  assert.deepEqual(first('/review 이 PR', items), { start: 0, end: 7, kind: 'command' });
  assert.deepEqual(first('/rv', items), { start: 0, end: 3, kind: 'command' });
  assert.deepEqual(first('/goal 끝내기', items), { start: 0, end: 5, kind: 'command' });
  assert.deepEqual(first(mcpFillText('github') + '이슈 찾아 줘', items), { start: 0, end: 7, kind: 'mcp' });
  // 목록에 없거나, 이름 뒤에 글자가 붙거나, ohabout 단축어면 칠하지 않아요
  for (const text of ['/unknown', '/reviewer', '/질문 무엇', '그냥 글', '', 'github 말고']) assert.deepEqual(composerTokens(text, items), [], text);
  assert.deepEqual(composerTokens('/review', null), []);
});

test('내 AI 입력칸: 글은 그대로 두고 뒤 층(ComposerToken)이 칩을 그려요', () => {
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /const composerTok = useMemo\(\(\) => \(shellMode \? \[\] : composerTokens\(text, allItems\)\), \[shellMode, text, allItems\]\);/);
  assert.match(chat, /<div className=\{`token-field\$\{composerTok\.length \? ' has-token' : ''\}`\}>\n\s*<ComposerToken tokens=\{composerTok\} text=\{marks\.value\} input=\{input\} \/>\n\s*<AutoTextarea ref=\{input\}/);
  const css = readFileSync(new URL('../src/components/composerToken.css', import.meta.url), 'utf8');
  assert.match(css, /\.token-field\.has-token > textarea \{ position: relative;[^}]*color: transparent;[^}]*caret-color: var\(--ink\); \}/);
  assert.match(css, /\.composer-token \{ color: var\(--accent-ink\); \}/);
});
