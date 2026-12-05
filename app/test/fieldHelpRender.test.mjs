// 제목 옆 도움말을 실제로 그려 봄(ui.jsx 를 묶어 서버 쪽 렌더): label 과 입력칸의 연결(htmlFor)이 그대로이고,
// 도움말 단추는 label 밖에 있어(label 을 누르면 입력칸으로 가고, ? 를 눌러도 입력칸이 잡히지 않음) 같은 설명 글을 가리킴.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { linkFieldShown, mineKey } from '../src/lib/presets.js';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-ui-')); // react 를 앱의 node_modules 에서 찾게 앱 폴더 안에 둡니다.
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const out = path.join(dir, 'ui.mjs');
await build({ entryPoints: [new URL('../src/ui.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const { Field } = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const h = React.createElement;

test('help 가 있는 Field: label 은 입력칸을 가리키고, ? 단추는 label 밖에서 숨은 설명 글을 aria-describedby 로 가리킴', () => {
  const html = renderToStaticMarkup(h(Field, { label: '링크', htmlFor: 'room-link', optional: true, help: '이 방의 일에 참고할 주소예요.' }, h('input', { id: 'room-link' })));
  assert.match(html, /<div class="field-head"><span class="field-title"><label for="room-link">링크<span class="optional">\(선택\)<\/span><\/label><span class="tip-wrap help-tip">/);
  const label = /<label[^>]*>.*?<\/label>/.exec(html)[0];
  assert.doesNotMatch(label, /help-icon|<button/); // 단추가 label 안에 있지 않음
  const desc = /<button type="button" class="help-icon" aria-label="링크 도움말" aria-describedby="([^"]+)">/.exec(html);
  assert.ok(desc, html);
  assert.match(html, new RegExp(`<span id="${desc[1]}" hidden="">이 방의 일에 참고할 주소예요\\.</span>`));
  assert.match(html, /<input id="room-link"\/>/);
  assert.doesNotMatch(html, /class="hint"/); // 늘 같은 설명은 칸 아래에 없음
});

test('help 와 hint 를 같이 주면: 설명은 말풍선, 바뀌는 상태 글만 칸 아래', () => {
  const html = renderToStaticMarkup(h(Field, { label: '이 방의 AI 지침', htmlFor: 'g', help: '기획을 적어요.', hint: '내용을 채우지 않은 제목은 빼고 올려요.' }, h('textarea', { id: 'g' })));
  assert.match(html, /<span class="hint">내용을 채우지 않은 제목은 빼고 올려요\.<\/span>/);
  assert.match(html, /<span id="[^"]+" hidden="">기획을 적어요\.<\/span>/);
});

test('help 가 없는 Field 는 예전 모양 그대로(제목 줄을 감싸지 않음)', () => {
  const html = renderToStaticMarkup(h(Field, { label: '방 이름', htmlFor: 't', hint: '방 이름을 입력해 주세요.' }, h('input', { id: 't' })));
  assert.match(html, /^<div class="field"><label for="t">방 이름<\/label><input id="t"\/><span class="hint">방 이름을 입력해 주세요\.<\/span><\/div>$/);
});

test('새 방 창의 링크 칸: 자유 논의만 빼고 모든 진행 방식에서 보임', () => {
  assert.equal(linkFieldShown('feature'), true);
  assert.equal(linkFieldShown('issue'), true);
  assert.equal(linkFieldShown(mineKey(3)), true);
  assert.equal(linkFieldShown(''), true); // 고른 내 방식을 지워 고른 것이 없을 때(기능 개발 방으로 만들어짐)
  assert.equal(linkFieldShown('discussion'), false);
});
