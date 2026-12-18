// 입력칸 맨 앞의 스킬·명령·MCP 를 칩처럼 보이기(2026-12-18 소유자 요청)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { composerToken } from '../src/lib/composerToken.js';
import { mcpFillText } from '../electron/aiCommands.mjs';

const items = [
  { kind: 'skill', name: 'okestro-amaranth:VIOLA-직무발명-준비' },
  { kind: 'command', name: 'review', aliases: ['rv'] },
  { kind: 'app', name: 'goal' },
  { kind: 'server', name: 'github' },
  { kind: 'ohabout', name: '질문' },
];

test('목록에 있는 스킬·명령·앱 명령·MCP 만 맨 앞에서 알아봐요', () => {
  assert.deepEqual(composerToken('/okestro-amaranth:VIOLA-직무발명-준비', items), { end: 31, kind: 'skill' });
  assert.deepEqual(composerToken('/review 이 PR', items), { end: 7, kind: 'command' });
  assert.deepEqual(composerToken('/rv', items), { end: 3, kind: 'command' });
  assert.deepEqual(composerToken('/goal 끝내기', items), { end: 5, kind: 'command' });
  assert.deepEqual(composerToken(mcpFillText('github') + '이슈 찾아 줘', items), { end: 6, kind: 'mcp' });
  // 목록에 없거나, 맨 앞이 아니거나, 이름 뒤에 글자가 붙거나, ohabout 단축어면 칠하지 않아요
  for (const text of ['/unknown', ' /review', '/reviewer', '/질문 무엇', '그냥 글', '', 'github 말고']) assert.equal(composerToken(text, items), null, text);
  assert.equal(composerToken('/review', null), null);
});

test('내 AI 입력칸: 글은 그대로 두고 뒤 층(ComposerToken)이 칩을 그려요', () => {
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /const composerTok = shellMode \? null : composerToken\(text, allItems\);/);
  assert.match(chat, /<div className=\{`composer-field\$\{composerTok \? ' has-token' : ''\}`\}>\n\s*<ComposerToken token=\{composerTok\} text=\{text\} input=\{input\} \/>\n\s*<AutoTextarea ref=\{input\}/);
  const css = readFileSync(new URL('../src/chatFidelity.css', import.meta.url), 'utf8');
  assert.match(css, /\.composer-field\.has-token \.composer-input \{ position: relative; color: transparent; caret-color: var\(--ink\); \}/);
  assert.match(css, /\.composer-token \{[^}]*background: var\(--accent-soft\); color: var\(--accent-ink\);/);
});
