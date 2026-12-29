// 길이와 곡선은 한곳에서(2026-12-22 QA MO-22), Mac 쪽. 폰은 mobile/test/leave.test.mjs 의 같은 이름 시험.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const src = new URL('../src/', import.meta.url);
const read = (p) => readFileSync(new URL(p, src), 'utf8');

test('길이와 곡선은 한곳에서: 되풀이·소개 화면의 차례 말고는 초와 곡선을 직접 적지 않음', () => {
  // 소개 화면(로그인 왼쪽 그림·처음 안내)의 차례로 나오는 장면, 되풀이, 강조가 옅어지는 시간, 남은 시간 막대, 목록 여닫기(--list-dur 에 맞춘 값), 글라스 시안의 값
  const allowed = /infinite|linear|forwards|found|ai-flash|ladder-trace|1ms !important|i-fly|g-|gap var\(--dur-merge\)|row-in|ob-|rise \.5s|width \.5s|board-in/;
  const bad = [];
  const files = [...readdirSync(src).filter((f) => f.endsWith('.css')), ...['components', 'ui', 'theme'].flatMap((d) => readdirSync(new URL(`${d}/`, src)).filter((f) => f.endsWith('.css')).map((f) => `${d}/${f}`))].filter((f) => f !== 'auth.css');
  for (const f of files) {
    read(f).split('\n').forEach((line, i) => {
      for (const [decl] of line.replace(/\/\*.*?\*\//g, '').matchAll(/(?:animation|transition): [^;}]*/g)) {
        if (allowed.test(decl)) continue;
        const parts = decl.replace(/var\((--[\w-]+), [^()]*(?:\([^()]*\))?\)/g, 'var($1)').split(/,(?![^(]*\))/);
        // 첫 시간이 길이예요. 토큰 뒤에 적은 것은 기다림이라 봐줘요.
        if (parts.some((p) => !/var\(--(?:dur|list-dur)[\w-]*\)/.test(p) && /(?<![\w.-])[\d.]*[1-9]\d*(?:ms|s)\b/.test(p)) || /cubic-bezier|(?<![\w-])ease(?:-in|-out|-in-out)?(?![\w-])/.test(parts.join(','))) bad.push(`${f}:${i + 1} ${decl}`);
      }
    });
  }
  assert.deepEqual(bad, []);
});
