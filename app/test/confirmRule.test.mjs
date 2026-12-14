// 확인 창 규칙 하나(U-007) — Mac: 모든 확인 카드에 ×, [취소] [동작] 확인(Confirm·ConfirmHost 내 동작)에만 ⌘↵,
// 받아들이기 창([거절] [승인])에는 ⌘↵ 없음(승인은 단추를 직접 눌러서만).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-confirm-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function bundle(entry, name) {
  const out = path.join(dir, name);
  await build({ entryPoints: [new URL(entry, import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl' } });
  return import(pathToFileURL(out).href);
}
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const h = React.createElement;
const ui = await bundle('../src/ui.jsx', 'ui.mjs');

test('Confirm: [취소] [동작 이름] + × + ⌘↵ 키캡, 빨강은 지우기만', () => {
  const del = renderToStaticMarkup(h(ui.Confirm, { title: '이 메시지를 삭제할까요? 되돌릴 수 없어요.', onConfirm() {}, onClose() {} }));
  assert.match(del, /class="confirm-card keyed"/);
  assert.match(del, /class="icon-btn modal-x confirm-x"/);
  assert.match(del, />취소<\/button>/);
  assert.match(del, /class="btn danger-solid">삭제<span class="kbds" aria-hidden="true"><kbd class="kbd">⌘<\/kbd><kbd class="kbd">↵<\/kbd>/);
  const leave = renderToStaticMarkup(h(ui.Confirm, { title: '‘주문’에서 나갈까요? 다시 초대받아야 들어올 수 있어요.', onConfirm() {}, onClose() {} }));
  assert.match(leave, /class="btn primary"[\s\S]*나가기/, '나가기는 빨강 아님');
  assert.doesNotMatch(leave, /danger-solid/);
});

test('받아들이기 창([거절] [승인]): × 는 있고 ⌘↵ 는 없음', () => {
  const ask = renderToStaticMarkup(h(ui.ConfirmModal, { title: '이 채널의 메시지를 봇이 읽어도 될까요?', onApprove() {}, onReject() {} }));
  assert.match(ask, /class="confirm-card"/);
  assert.match(ask, /class="icon-btn modal-x confirm-x"/);
  assert.match(ask, /class="btn danger"[^>]*>거절</);
  assert.doesNotMatch(ask, /class="kbds"/);
});

test('ConfirmHost: 내 동작 확인만 ⌘↵(keys), × 는 닫기(onClose)', () => {
  const host = fs.readFileSync(new URL('../src/ConfirmHost.jsx', import.meta.url), 'utf8');
  assert.match(host, /keys=\{!!own\}/);
  assert.match(host, /onClose=\{\(\) => reply\('close'\)\}/);
  const src = fs.readFileSync(new URL('../src/ui.jsx', import.meta.url), 'utf8');
  assert.match(src, /onClick=\{onClose \|\| onReject\}><Icon\.Close size=\{16\} \/><\/button>/);
});
