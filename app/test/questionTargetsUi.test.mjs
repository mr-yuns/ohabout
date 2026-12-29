// 질문을 받은 사람이 탈퇴하면 서버가 받는 사람 이름을 지운 계정의 저장 이름(한국어)으로 바꿔요. 화면은 그 이름을 보는 사람의 언어로 그려요(저장된 값은 그대로).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-qtargets-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => JSON.stringify(new URL(`../${p}`, import.meta.url).pathname);
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${src('src/lib/i18n.jsx')};`,
  `export { default as Message } from ${src('src/components/Message.jsx')};`,
  `export { ConsultAnswer } from ${src('src/components/ConsultCard.jsx')};`,
  `export { setLocale } from ${src('core/i18n/index.mjs')};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const draw = (locale, what, props) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(what, props))); } finally { m.setLocale('ko'); }
};

const DELETED = '삭제된 계정';
const targets = [{ userId: 9, name: DELETED, role: '', ai: 'none' }, { userId: 3, name: 'Kim', role: '', ai: 'none' }];
const question = { id: 5, roomId: 7, kind: 'question', authorId: 2, authorName: 'Dana', body: 'Ship it?', targetUserId: null, targetName: null, meta: { targets }, createdAt: new Date().toISOString() };
const members = [{ userId: 1, name: 'Mina' }, { userId: 2, name: 'Dana' }, { userId: 3, name: 'Kim' }];
const ctx = { user: { id: 1, name: 'Mina' }, members, names: ['Mina', 'Dana', 'Kim'], room: { id: 7, title: 'general', dm: false }, onToast() {} };

test('질문 말풍선의 받는 사람과 그 아래 상태 줄', () => {
  const props = { m: question, ctx, qstate: [{ userId: 9, name: DELETED, state: 'answered' }] };
  const en = draw('en', m.Message, props);
  assert.match(en, /Deleted account, Kim/);
  assert.equal(en.split('Deleted account').length - 1, 2, '받는 사람과 상태 줄');
  assert.doesNotMatch(en, /삭제된/);
  const ko = draw('ko', m.Message, props);
  assert.match(ko, /삭제된 계정, Kim/);
  assert.equal(question.meta.targets[0].name, DELETED, '저장된 값은 그대로');
});

test('협의 요청 카드의 받는 사람', () => {
  const consult = { title: 'T', why: '', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }], evidence: [] };
  const props = { roomId: 7, m: { ...question, meta: { needsDecision: true, consult, targets: targets.slice(0, 1) } }, user: { id: 2 }, members };
  const en = draw('en', m.ConsultAnswer, props);
  assert.match(en, /Deleted account/);
  assert.doesNotMatch(en, /삭제된/);
  assert.match(draw('ko', m.ConsultAnswer, props), /삭제된 계정/);
});

test('흐름 패널의 기다리는 질문과 공유 상자의 받은 결과도 같은 도우미로 읽어요(소스 확인)', () => {
  const at = (p, re) => assert.match(fs.readFileSync(new URL(p, import.meta.url), 'utf8'), re, p);
  at('../src/components/FlowPanel.jsx', /const targets = shownTargets\(m, t\);/);
  at('../src/components/ShareBox.jsx', /shownTargets\(receipt, t\)\.map/);
});
