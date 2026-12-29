// 로그인한 사람이나 에이전트가 쓴 긴 글을 바깥 서비스 모양으로 바꿀 때: 길이에 비례하는 시간만 걸리고, 결과는 예전 식과 한 글자도 다르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slackManifest, toMrkdwn } from '../src/hookPresets/slack.mjs';
import { toAdf, toWiki } from '../src/connectors/jira.js';
import { splitOpenLink } from '../src/connectors/slack.js';
import { legacyIssueOrigin, neutralizeMarkdown } from '../src/gitlab.js';

// ---------- 예전 식(견줄 기준). 짧은 글에서는 느리지 않아요
const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const esc = (s) => str(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const oldMrkdwn = (md) => str(md).replace(/\r\n?/g, '\n').split(/(```[\s\S]*?```)/g).map((p, i) => (i % 2 === 1 ? esc(p) : p.split(/(`[^`\n]+`)/g).map((q, j) => (j % 2 === 1 ? esc(q) : esc(q)
  .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, label, url) => `<${url}|${label.replace(/[|<>]/g, ' ')}>`)
  .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
  .replace(/__([^_\n]+)__/g, '*$1*')
  .replace(/~~([^~\n]+)~~/g, '~$1~')
  .replace(/^#{1,6}[ \t]+(.+)$/gm, '*$1*')
  .replace(/^([ \t]*)[-*+][ \t]+/gm, '$1• '))).join(''))).join('');
const oldOpenLink = (body) => {
  const m = /\n*(?:Oh! About|OhAbout|ohabout)에서 열기: (\S+)\s*$/.exec(body);
  return { link: m && /^https:\/\//.test(m[1]) ? m[1] : '', rest: m ? body.slice(0, m.index) : body };
};
const oldIssueBody = (value) => {
  let body = neutralizeMarkdown(value).replace(/\s+$/, '');
  if ((body.match(/^ {0,3}```/gm) || []).length % 2) body += '\n```';
  return body;
};
function oldInline(text) {
  const out = [];
  const push = (t, marks) => { if (t) out.push({ type: 'text', text: t, ...(marks?.length ? { marks } : {}) }); };
  const re = /(\*\*[^*\n]+\*\*)|(`[^`\n]+`)|(https?:\/\/[^\s<>()\]]+[^\s<>()\].,;:!?'"’”])/g;
  let at = 0;
  let m;
  while ((m = re.exec(text))) {
    push(text.slice(at, m.index));
    if (m[1]) push(m[1].slice(2, -2), [{ type: 'strong' }]);
    else if (m[2]) push(m[2].slice(1, -1), [{ type: 'code' }]);
    else push(m[3], [{ type: 'link', attrs: { href: m[3] } }]);
    at = m.index + m[0].length;
  }
  push(text.slice(at));
  return out;
}
function oldAdf(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const content = [];
  let para = [];
  let list = null;
  const flushPara = () => {
    if (!para.length) return;
    const nodes = [];
    para.forEach((l, i) => { if (i) nodes.push({ type: 'hardBreak' }); nodes.push(...oldInline(l)); });
    content.push({ type: 'paragraph', content: nodes });
    para = [];
  };
  const flushList = () => { if (list) { content.push({ type: list.type, content: list.items }); list = null; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s{0,3}```\s*([\w+-]{0,20})\s*$/.exec(line);
    if (fence) {
      flushPara(); flushList();
      const code = [];
      for (i += 1; i < lines.length && !/^\s{0,3}```\s*$/.test(lines[i]); i++) code.push(lines[i]);
      content.push({ type: 'codeBlock', ...(fence[1] ? { attrs: { language: fence[1] } } : {}), content: code.length ? [{ type: 'text', text: code.join('\n') }] : [] });
      continue;
    }
    if (!line.trim()) { flushPara(); flushList(); continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { flushPara(); flushList(); content.push({ type: 'heading', attrs: { level: Math.min(6, h[1].length + 1) }, content: oldInline(h[2]) }); continue; }
    const q = /^>\s?(.*)$/.exec(line);
    if (q) { flushPara(); flushList(); content.push({ type: 'blockquote', content: [{ type: 'paragraph', content: oldInline(q[1]) }] }); continue; }
    const li = /^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (li) {
      flushPara();
      const type = li[2] ? 'orderedList' : 'bulletList';
      if (!list || list.type !== type) { flushList(); list = { type, items: [] }; }
      list.items.push({ type: 'listItem', content: [{ type: 'paragraph', content: oldInline(li[3]) }] });
      continue;
    }
    flushList();
    para.push(line);
  }
  flushPara(); flushList();
  return { type: 'doc', version: 1, content: content.length ? content : [{ type: 'paragraph', content: [] }] };
}
const oldWikiInline = (line) => line.split(/(`[^`\n]+`)/).map((part) => (/^`[^`\n]+`$/.test(part) ? `{{${part.slice(1, -1).replace(/[{}]/g, '')}}}` : part.replace(/[{}]/g, (c) => `\\${c}`).replace(/\*\*([^*\n]+)\*\*/g, '*$1*'))).join('');
function oldWiki(text) {
  const out = [];
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s{0,3}```/.test(line)) {
      const code = [];
      for (i += 1; i < lines.length && !/^\s{0,3}```\s*$/.test(lines[i]); i++) code.push(lines[i]);
      out.push('{noformat}', ...code, '{noformat}');
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { out.push(`h${Math.min(6, h[1].length + 1)}. ${oldWikiInline(h[2])}`); continue; }
    const li = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (li) { out.push(`${li[1] ? '#' : '*'} ${oldWikiInline(li[2])}`); continue; }
    if (/^>\s?/.test(line)) { out.push(`bq. ${oldWikiInline(line.replace(/^>\s?/, ''))}`); continue; }
    out.push(oldWikiInline(line));
  }
  return out.join('\n');
}

const PAIRS = [
  ['Slack 글', toMrkdwn, oldMrkdwn],
  ['Slack 끝 링크', splitOpenLink, oldOpenLink],
  ['Jira Cloud 글', toAdf, oldAdf],
  ['Jira 위키 글', toWiki, oldWiki],
  ['GitLab 개선 요청 글', (t) => legacyIssueOrigin(t, []), (t) => JSON.stringify([oldIssueBody(t), []])],
  ['공개 주소', (t) => slackManifest({ name: 'a', handle: 'b', base: t, path: '/x' }).oauth_config.redirect_urls[0], (t) => `${t.replace(/\/+$/, '')}/o/slack/callback`],
];
const SAMPLES = [
  '', ' ', '\n', '[]', '[](https://a)', '[a](https://a)', '[a[b](https://a)', '[[a](https://a)]', '[a](https://)', '[a](https://a b)', '[a](https://a[b](https://c)', '[a](https://a\n[b](https://c)', '[a\nb](https://a)', '[a](http://a)[b](https://b)',
  '[a|b<c>](https://a?x=1&y=2)', '[a] (https://a)', '[a](ftp://a)', '[a]([b](https://c))', '[a](https://a', '`[a](https://a)`', '```\n[a](https://a)\n```',
  '```js', '``` js ', '```js x', '   ```', '    ```', '\u3000```\u3000ts\u3000', '```aaaaaaaaaaaaaaaaaaaaa', '``` \nx\n``` ', '# ', '#', '#  a', '# \u2028a', '# a\u2028b', '####### a', '- ', '-', '-  \u2028a', '- a\u2028b', '1)  a', '12.a', ' \t* a',
  'x\n\nOh! About에서 열기: https://a/b\n', 'ohabout에서 열기: https://a', '\n\n\nOhAbout에서 열기: http://a \n ', 'Oh! About에서 열기: a Oh! About에서 열기: https://b', '\n\nOh! About에서 열기: ', 'https://a///', '///', 'a/ /',
];
const TOKENS = ['[', ']', '(', ')', '](', '](https://', 'https://a.b/', 'http://', '[a](https://b)', '*', '**', '__', '~~', '`', '```', '\n', '\n\n', '\r\n', ' ', '   ', '\t', '\u2028', '\u3000', '#', '## ', '- ', '• ', '1. ', '23) ', '> ', '/', '//', 'a', 'js', '가', '.', '!', '|', '<', '>', '&', '{', '}', '@b', 'Oh! About에서 열기: ', 'ohabout에서 열기: https://a'];
// 같은 씨앗이면 같은 글(떨어지면 다시 만들어 볼 수 있게)
function randomTexts(count, seed = 20261226) {
  let s = seed;
  const next = (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
  return Array.from({ length: count }, () => Array.from({ length: 1 + next(14) }, () => TOKENS[next(TOKENS.length)]).join(''));
}

test('긴 글을 빠르게 읽게 바꾼 뒤에도 결과는 예전 식과 같아요', () => {
  const texts = [...SAMPLES, ...SAMPLES.flatMap((a) => SAMPLES.map((b) => a + b)), ...randomTexts(40000)];
  for (const [name, now, before] of PAIRS) for (const t of texts) {
    const [a, b] = [now(t), before(t)];
    if (JSON.stringify(a) !== JSON.stringify(b)) assert.deepEqual(a, b, `${name}: ${JSON.stringify(t)}`);
  }
});

test('6만 자짜리 글에서도 길이의 제곱으로 느려지지 않아요', () => {
  const N = 60000;
  const long = (unit, before = '', after = '') => before + unit.repeat(N / unit.length) + after;
  const slow = { // 예전 식으로는 하나에 150ms ~ 3초
    'Slack 글': [long('['), long('[a'), long('[a](https://', '', ' ')],
    'Slack 끝 링크': [long('\n', '', 'ohabout에서 열기: '), long('\n', 'a', 'Oh! About에서 열기: a b')],
    'Jira Cloud 글': [long(' ', '```', '. .'), long(' ', '# ', 'a\u2028b'), long(' ', '- ', 'a\u2028b')],
    'Jira 위키 글': [long(' ', '# ', 'a\u2028b'), long(' ', '1. ', 'a\u2028b')],
    'GitLab 개선 요청 글': [long(' ', '', 'x'), long('\n', '', 'x')],
    '공개 주소': [long('/', 'https://a', 'x')],
  };
  for (const [name, now] of PAIRS) for (const t of slow[name]) {
    let best = Infinity;
    for (let i = 0; i < 12 && best > 40; i++) { const at = performance.now(); now(t); best = Math.min(best, performance.now() - at); }
    assert.ok(best < 40, `${name} ${JSON.stringify(t.slice(0, 12))}…: ${Math.round(best)}ms`);
  }
});
