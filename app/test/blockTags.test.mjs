// AI 답의 <ohabout-…> 표지 훑기(app/core/blockTags.mjs): 정규식 한 줄과 같은 뜻이고, 남의 파일·글이 어떤 모양이어도 걸리는 시간이 길이만큼만 늘어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutTags, dropTags, firstBlock, hasTag, innerText, replaceBlocks, replaceSpans, trimLineEnds } from '../core/blockTags.mjs';

// 뜻을 적은 식(긴 글에 쓰면 느려서 앱에는 쓰지 않아요)
const REMEMBER = /[ \t]*<\s*ohabout-remember\b([^>]*)>([\s\S]*?)<\s*\/\s*ohabout-remember\s*>/gi;
const HANDOFF = /[ \t]*<\s*ohabout-handoff\b([^>]*?)(?:\/\s*>|>([\s\S]*?)<\s*\/\s*ohabout-handoff\s*>)/gi;
const TAG = /[ \t]*<\s*ohabout-([a-z-]+)\b([^>]*?)\/?\s*>/gi;
const spelled = (text, each) => text.replace(TAG, (tag, n) => { each(tag, n.toLowerCase()); return ''; })
  .replace(/[ \t]*<\s*\/\s*ohabout-[a-z-]+\s*>/gi, '').replace(/[ \t]*<\s*ohabout-[a-z-]+\b[^>]*$/gi, '');
const PARTS = [' ', '  ', '\t', '\n', '<', '>', '/', '/>', 'ohabout-', 'remember', 'handoff', 'more', '-', 'a', '"', 'title="x"', '<ohabout-remember', '<ohabout-remember>', '</ohabout-remember>',
  '< / OHABOUT-remember >', '<ohabout-handoff', '<ohabout-handoff title="가">', '</ohabout-handoff>', ' <ohabout-handoff />', '<ohabout-more/>', '<ohab', 'out-more', '가나'];

test('아무렇게나 섞은 글 2만 개에서 블록·표지·줄 끝 공백이 뜻을 적은 식과 같아요', () => {
  let seed = 11, blocks = 0;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 9973 % n;
  for (let i = 0; i < 20000; i++) {
    const text = Array.from({ length: 1 + rnd(14) }, () => PARTS[rnd(PARTS.length)]).join('');
    for (const [name, re, bare] of [['remember', REMEMBER, false], ['handoff', HANDOFF, true]]) {
      const want = [], got = [];
      const a = text.replace(re, (_, attrs, body) => { want.push([attrs, body]); return '#'; });
      const b = replaceBlocks(text, name, (attrs, body) => { got.push([attrs, body]); return '#'; }, { bare });
      assert.deepEqual([b, got], [a, want], JSON.stringify(text));
      blocks += got.length;
    }
    const want = [], got = [];
    const a = spelled(text, (...x) => want.push(x)), b = cutTags(text, (...x) => got.push(x));
    assert.deepEqual([b, got], [a, want], JSON.stringify(text));
    assert.equal(trimLineEnds(text), text.replace(/[ \t]+\n/g, '\n'), JSON.stringify(text));
  }
  assert.ok(blocks > 3000, `블록 ${blocks}`);
});

test('표지 빼기·있는지·처음 블록·짝 있는 구간도 뜻을 적은 식과 같아요', () => {
  let seed = 29, hits = 0;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 9973 % n;
  const more = [...PARTS, '<b>', '</b>', '<B>', '{', '}', '{}', '[', ']', '\n'];
  for (let i = 0; i < 20000; i++) {
    const text = Array.from({ length: 1 + rnd(14) }, () => more[rnd(more.length)]).join('');
    const at = JSON.stringify(text);
    assert.equal(dropTags(text), text.replace(/[ \t]*<\s*\/?\s*ohabout-[a-z-][^>]*>/gi, ''), at);
    assert.equal(dropTags(text, { lead: false }), text.replace(/<\s*\/?\s*ohabout-[a-z-][^>]*>/gi, ''), at);
    assert.equal(hasTag(text, 'remember'), /<\s*ohabout-remember\b[^>]*>/i.test(text), at);
    assert.equal(firstBlock(text, 'remember'), /<\s*ohabout-remember\s*>([\s\S]*?)<\s*\/\s*ohabout-remember\s*>/i.exec(text)?.[1] ?? null, at);
    assert.equal(innerText(text, 'b'), /<b>([\s\S]*?)<\/b>/i.exec(text)?.[1].trim() ?? null, at);
    for (const [open, close, one] of [[/<b>/gi, /<\/b>/gi, /<b>([\s\S]*?)<\/b>/gi], [/[{[]\n?/g, /[}\]]/g, /[{[]\n?([\s\S]*?)[}\]]/g]]) {
      const want = [], got = [];
      const a = text.replace(one, (whole, body) => { want.push([body, whole]); return '#'; });
      const b = replaceSpans(text, open, close, (...x) => { got.push(x); return '#'; });
      assert.deepEqual([b, got], [a, want], at);
      hits += got.length;
    }
    for (const o of [{ lead: false }, { line: true }, { once: true }]) {
      const re = new RegExp(`${o.lead === false ? '' : '[ \\t]*'}<\\s*ohabout-remember\\b([^>]*)>([\\s\\S]*?)<\\s*\\/\\s*ohabout-remember\\s*>${o.line ? '[ \\t]*\\n?' : ''}`, o.once ? 'i' : 'gi');
      assert.equal(replaceBlocks(text, 'remember', (attrs, body) => `#${attrs}#${body}#`, o), text.replace(re, '#$1#$2#'), `${JSON.stringify(o)} ${at}`);
    }
  }
  assert.ok(hits > 3000, `구간 ${hits}`);
});

test('긴 공백·표·닫지 않은 표지가 가득한 1MB 도 오래 걸리지 않아요', () => {
  const MB = 1 << 20;
  const fill = (s) => s.repeat(Math.ceil(MB / s.length)).slice(0, MB);
  const texts = {
    '공백': fill(' '), '탭 표': fill(`이름${'\t'.repeat(16383)}\n`), '고정 너비 표': fill(`가나다${' '.repeat(400)}1\n`),
    '닫지 않은 표지': fill('<ohabout-remember>'), '닫지 않은 넘기기 표지': fill('<ohabout-handoff>'), '끝에 하나뿐인 >': `${fill('<ohabout-handoff ')}>`,
    '> 없는 표지': fill('<ohabout-remember '), '표지 안의 공백': `<ohabout-handoff${fill(' ')}`, '표지 안의 빗금': `<ohabout-handoff${fill(' /')}`,
    '긴 이름': `<ohabout-${fill('a-')}`, '닫는 표지만': fill('</ohabout-remember>'), '이어 붙는 표지': `${fill('<oha<ohabout-more>bout-x ')}>`, '표지 하나와 공백': `<ohabout-remember src=1>${fill(' ')}`,
  };
  for (const [name, text] of Object.entries(texts)) {
    const at = process.cpuUsage(); // 다른 일이 많은 Mac 에서도 흔들리지 않게 이 프로세스가 쓴 시간으로 재요
    replaceBlocks(text, 'remember', () => '');
    replaceBlocks(text, 'handoff', () => '', { bare: true });
    cutTags(text);
    trimLineEnds(text);
    dropTags(text);
    hasTag(text, 'remember');
    firstBlock(text, 'remember');
    innerText(text, 'ohabout-remember');
    replaceSpans(text, /<ohabout-\w+/g, /<\/ohabout-\w+>/g);
    const { user, system } = process.cpuUsage(at);
    assert.ok(user + system < 400e3, `${name}: ${Math.round((user + system) / 1000)}ms`);
  }
});
