// 확인 창 규칙 하나(U-007) — 폰 ConfirmSheet: [취소] [동작 이름], 이름·빨강은 질문의 동사(Mac confirmAction 과 같음),
// 다른 시트 위에서 열리면 아래 시트를 숨김(replaceSheet).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const h = React.createElement;

async function withParts(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    return await fn(await server.ssrLoadModule('/src/ui/parts.jsx'));
  } finally {
    await server.close();
  }
}
const actions = (html) => html.slice(html.indexOf('<div class="sheet-actions">'));

test('단추 이름·빨강을 주지 않으면 질문의 동사로: 지우기는 빨강, 나가기·로그아웃은 강조색', async () => {
  await withParts(async ({ ConfirmSheet }) => {
    const draw = (props) => actions(renderToStaticMarkup(h(ConfirmSheet, { open: true, onClose() {}, onConfirm() {}, ...props })));
    assert.match(draw({ title: '이 메모를 지울까요?' }), /<button type="button" class="btn text lg">취소<\/button><button type="button" class="btn lg danger-solid"[^>]*>지우기<\/button>/);
    assert.match(draw({ title: '로그아웃할까요?' }), /class="btn lg primary"[^>]*>로그아웃<\/button>/);
    assert.match(draw({ title: '‘주문’에서 나갈까요? 다시 초대받아야 들어올 수 있어요.' }), /class="btn lg primary"[^>]*>나가기<\/button>/);
    // 준 값이 먼저(회사 전용 가입 전환처럼 정한 색은 그대로)
    assert.match(draw({ title: '이 메모를 지울까요?', confirm: '메모 지우기', danger: false }), /class="btn lg primary"[^>]*>메모 지우기<\/button>/);
    assert.match(draw({ title: '바꿀까요?', confirm: '바꾸기', danger: true }), /danger-solid/);
    // 이름만 주면 빨강은 질문으로
    assert.match(draw({ title: '이 메시지를 삭제할까요?', confirm: '삭제' }), /danger-solid[^>]*>삭제</);
    assert.match(draw({ title: '로그아웃할까요?', confirm: '로그아웃' }), /primary[^>]*>로그아웃</);
    // 바쁨 표시는 누른 뒤에만
    assert.match(draw({ title: '이 메모를 지울까요?' }), /aria-busy="false"/);
  });
});

test('시트 층: 확인 시트(replace)가 위에 열리면 아래 시트만 숨김', async () => {
  await withParts(async ({ sheetCovered }) => {
    const layers = [{ id: 1, replace: false }, { id: 2, replace: false }, { id: 3, replace: true }];
    assert.equal(sheetCovered(layers, 1), true);
    assert.equal(sheetCovered(layers, 2), true);
    assert.equal(sheetCovered(layers, 3), false, '확인 시트 자신은 보임');
    assert.equal(sheetCovered([{ id: 1 }, { id: 2 }], 1), false, '보통 시트가 위에 열려도 숨기지 않음');
    assert.equal(sheetCovered(layers, 9), false);
  });
});

test('연결: ConfirmSheet 는 replaceSheet 기본 켬, 숨은 시트는 inert·보이지 않음', () => {
  const src = readFileSync(new URL('../src/ui/parts.jsx', import.meta.url), 'utf8');
  assert.match(src, /export function ConfirmSheet\(\{[^}]*replaceSheet = true \}\)/);
  assert.match(src, /<Sheet open=\{open\} onClose=\{onClose\} title=\{title\} replace=\{replaceSheet\}>/);
  assert.match(src, /inert=\{covered \|\| undefined\} aria-hidden=\{covered \|\| undefined\}/);
  const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /\.sheet-back\.covered \{ visibility: hidden;/);
});
