// 내 방식 제안 카드(MyStyleAsk), 설정 구역(MyStyleSettings), 방향 카드의 습관 표시. 순수 그리기 검사(esbuild + renderToStaticMarkup).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createI18n } from '../core/i18n/index.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(here, '.tmp-my-style-ui-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

const out = path.join(dir, 'bundle.mjs');
await build({
  stdin: { contents: "export { default as MyStyleAsk, answerRequest, styleLine, sendAnswer } from './src/components/MyStyleAsk.jsx'; export { default as MyStyleSettings, styleMarkdown, applyEdit } from './src/components/MyStyleSettings.jsx'; export { default as FlowDirection } from './src/components/FlowDirection.jsx'; export { I18nProvider } from './src/lib/i18n.jsx';", resolveDir: path.join(here, '..'), loader: 'js' },
  outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty' },
});
const { MyStyleAsk, answerRequest, styleLine, sendAnswer, MyStyleSettings, styleMarkdown, applyEdit, FlowDirection, I18nProvider } = await import(pathToFileURL(out).href);
const ko = createI18n('ko').t;
const en = createI18n('en').t;
const M = (k, p) => ko(`flow.myStyle.${k}`, p);
const esc = (s) => s.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;');
const S = (k, p) => ko(`settings.myStyle.${k}`, p);

const item = (n) => ({ id: `i${n}`, when: { stageRole: n === 2 ? '' : '디자인', position: 'last' }, produceKind: `화면 시안${n === 1 ? '' : ' 둘'}`, deciderRole: '디자인', doneKind: n === 1 ? '한 안 선택' : '' });
const ask1 = { id: 'a1', rows: [{ fp: 'f1', item: item(1) }] };
const ask2 = { id: 'a2', rows: [{ fp: 'f1', item: item(1) }, { fp: 'f2', item: item(2) }], evict: '오래된 항목' };
const wrap = (el, locale) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: locale || 'ko' }, el));
const renderAsk = (ask, locale) => wrap(React.createElement(MyStyleAsk, { roomId: 7, flow: { myStyle: { ask } } }), locale);
test('내 방식은 두 언어 모두 접힌 채 시작하고 요약에 저장한 항목 수를 보여요', () => {
  for (const [locale, t] of [['ko', ko], ['en', en]]) {
    for (const n of [0, 1, 2]) {
      const items = Array.from({ length: n }, (_, i) => item(i + 1));
      const html = wrap(React.createElement(MyStyleSettings, { initial: { state: { items, mutedCount: 0, learn: true } } }), locale);
      const summary = html.match(/^<details class="my-style-settings set-fold"><summary>(.*?)<\/summary>/s)?.[1];
      assert.ok(summary?.includes(t('settings.myStyle.title')));
      if (n) assert.ok(summary.includes(t('settings.myStyle.foldN', { n })));
      else assert.ok(!summary.includes('set-fold-sum'));
      assert.ok(html.includes(t('settings.myStyle.learnToggle')));
    }
  }
});

const renderSettings = async (api, locale) => {
  // 불러오기는 비동기라 첫 그림은 불러오는 중이에요. 상태를 직접 주려고 같은 번들의 훅 대신 initial 을 흉내 내지 않고, 아래 목록 검사는 styleMarkdown·styleLine 으로 해요.
  return wrap(React.createElement(MyStyleSettings, { api }), locale);
};

test('ask card renders under the direction card with data-sim-pin', () => {
  const src = fs.readFileSync(path.join(here, '../src/components/InfoPanel.jsx'), 'utf8');
  assert.match(src, /<section id="info-my-style-ask" data-sim-pin>/);
  assert.ok(src.indexOf('id="info-direction"') > 0 && src.indexOf('id="info-direction"') < src.indexOf('id="info-my-style-ask"') && src.indexOf('id="info-my-style-ask"') < src.indexOf('<FlowChecks'));
  const html = renderAsk(ask1);
  for (const s of [M('ask'), M('onlyMe'), M('askUse'), `>${M('save')}<`, `>${M('never')}<`, '<b>디자인 단계 · 화면 시안</b>', '<span>정할 사람: 디자인 · 끝: 한 안 선택</span>', 'aria-label="디자인 단계 · 화면 시안 수정"']) assert.ok(html.includes(s), s);
  assert.ok(html.includes(`aria-label="${ko('common.close')}"`), '닫기 단추 이름');
  assert.ok(!html.includes('my-style-form'), '고치는 칸은 카드가 아니라 가운데 창에');
  assert.ok(!html.includes('type="checkbox"'), '줄이 하나면 체크 없음');
});

test('2+ rows get checkboxes, nothing about a full list or unsafe text until it matters', () => {
  const html = renderAsk(ask2);
  assert.equal((html.match(/type="checkbox"/g) || []).length, 2);
  assert.ok(!html.includes('오래된 항목'), '저장을 누르기 전에는 꽉 찬 이야기를 하지 않음');
  assert.ok(!html.includes(M('unsafe')));
  assert.ok(html.includes(M('pos.last')), '역할이 없으면 위치 말');
});

test('저장 칸이 꽉 찼으면 무엇이 삭제되는지 한 번 묻고, 취소하면 저장도 삭제도 하지 않음', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const m = await mountMini(t, React.act);
  const sent = [];
  const api = { myStyleAnswer: async (...a) => { sent.push(a.map((x) => x?.choice ?? x).find((x) => typeof x === 'string')); return { ok: true }; } };
  const draw = (ask) => m.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(MyStyleAsk, { key: ask.id, roomId: 7, flow: { myStyle: { ask } }, api })));
  const button = (label) => [...m.doc.body.querySelectorAll('button')].filter((b) => b.textContent.startsWith(label)).at(-1); // 확인 창 단추에는 단축키 표시가 붙음
  const click = (b) => React.act(async () => { await b[Object.keys(b).find((k) => k.startsWith('__reactProps'))].onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: b, target: b }); });
  await draw(ask1);
  await click(button(M('save')));
  assert.deepEqual(sent, ['save'], '자리가 있으면 바로 저장');
  await draw(ask2);
  await click(button(M('save')));
  assert.equal(sent.length, 1, '먼저 물음');
  assert.ok(m.doc.body.textContent.includes('‘오래된 항목’을 삭제하고 저장할까요?'));
  await click(button(ko('common.cancel')));
  assert.equal(sent.length, 1);
  await click(button(M('save')));
  await click(button(M('evictGo')));
  assert.deepEqual(sent, ['save', 'save']);
});

test('no ask → nothing rendered', () => {
  assert.equal(renderAsk(null), '');
  assert.equal(wrap(React.createElement(MyStyleAsk, { roomId: 7, flow: {} })), '');
});

test('close sends later; save sends checked fps only', async () => {
  const later = answerRequest(7, ask2, 'later', {}, {});
  assert.deepEqual(later, { roomId: 7, askId: 'a2', choice: 'later', rows: [] });
  const save = answerRequest(7, ask2, 'save', { f2: false }, {});
  assert.deepEqual(save.rows, [{ fp: 'f1' }]);
  assert.equal(save.choice, 'save');
  const fields = { when: { stageRole: '디자인', position: 'last' }, produceKind: '시안', deciderRole: '디자인', doneKind: '' };
  assert.deepEqual(answerRequest(7, ask2, 'editSave', {}, { f1: fields, f2: fields }).rows, [{ fp: 'f1', fields }, { fp: 'f2', fields }]);
  const sent = [];
  const send = async (req) => { sent.push(req); return { ok: true }; };
  for (const choice of ['later', 'never', 'save']) assert.equal((await sendAnswer(send, answerRequest(7, ask2, choice, { f2: false }, {}))).ok, true);
  assert.deepEqual(sent.map((x) => [x.choice, x.rows.length]), [['later', 0], ['never', 1], ['save', 1]]);
  assert.deepEqual(sent[2].rows, [{ fp: 'f1' }]);
});

test('other member view of a habit row shows habitOther and no item text', () => {
  const rows = [{ stageId: 's1', produce: '화면 시안 2안', decider: { role: '디자인' }, done: '1안 선택', quotes: [], certainty: 'habit', since: 1 }];
  const members = [{ userId: 1, name: '가나', role: '기획' }, { userId: 2, name: '다라', role: '개발' }];
  const room = { id: 1, direction: { rev: 1, rows }, directionRev: 1, directionBy: 1 };
  const base = { roomId: 1, room, answers: [], members, stages: [{ id: 's1', label: '기획' }], flow: { direction: {} }, onToast() {}, initialOpen: true };
  const render = (me) => wrap(React.createElement(FlowDirection, { ...base, me }));
  const other = render({ id: 2 });
  assert.ok(other.includes(ko('flow.direction.habitOther')));
  assert.ok(!other.includes(ko('flow.direction.fromMyStyle')) && !other.includes(`>${ko('flow.direction.guess')}<`));
  assert.ok(other.includes('1안 선택'), '줄의 글은 그대로');
  // 내 줄
  const mine = render({ id: 1 });
  assert.ok(mine.includes(ko('flow.direction.fromMyStyle')), '내 습관 줄');
  assert.ok(!mine.includes(ko('flow.direction.habitOther')) && !mine.includes(`>${ko('flow.direction.guess')}<`));
  // 추측 칩은 guess 에만
  const guess = wrap(React.createElement(FlowDirection, { ...base, me: { id: 2 }, room: { ...room, direction: { rev: 1, rows: [{ ...rows[0], certainty: 'guess' }] } } }));
  assert.ok(guess.includes(`>${ko('flow.direction.guess')}<`));
  const sure = wrap(React.createElement(FlowDirection, { ...base, me: { id: 2 }, room: { ...room, direction: { rev: 1, rows: [{ ...rows[0], certainty: 'sure' }] } } }));
  assert.ok(!sure.includes(`>${ko('flow.direction.guess')}<`) && !sure.includes(ko('flow.direction.habitOther')));
  assert.ok(!fs.readFileSync(path.join(here, '../src/components/FlowDirection.jsx'), 'utf8').includes('fromStyle'));
});

test('answer failures keep the card: ok:false, throw, no send path; unsafe is flagged', async () => {
  const req = answerRequest(7, ask1, 'save', {}, {});
  assert.equal((await sendAnswer(async () => ({ ok: false }), req)).ok, false);
  const thrown = await sendAnswer(async () => { throw new Error('x'); }, req);
  assert.equal(thrown.ok, false);
  assert.equal(thrown.error.message, 'x');
  assert.equal((await sendAnswer(undefined, req)).ok, false);
  const bad = await sendAnswer(async () => ({ ok: true, unsafe: ['f1'] }), req);
  assert.equal(bad.ok, false);
  assert.equal(bad.unsafe, true);
});

test('stage field has its own label and a changed ask id with stale edits does not crash', () => {
  const html = wrap(React.createElement(MyStyleAsk, { roomId: 7, flow: { myStyle: { ask: ask2 } }, initial: { editing: true, edits: { gone: {} } } }));
  assert.ok(html.includes(M('stageField')));
  assert.ok(!html.includes(`>${ko('flow.direction.title')}`), '단계 칸 이름이 "이 채널의 방향"이 아니어요');
  assert.equal((html.match(/<input class="input"/g) || []).length, 8);
  const src = fs.readFileSync(path.join(here, '../src/components/InfoPanel.jsx'), 'utf8');
  assert.match(src, /<MyStyleAsk key=\{flow\.myStyle\.ask\.id\}/);
});

test('settings list renders items with edit/delete, muted count with unmute, empty state', () => {
  const items = [item(1), item(2)];
  const html = wrap(React.createElement(MyStyleSettings, { initial: { state: { items, mutedCount: 2, learn: true } } }));
  for (const x of items) assert.ok(html.includes(esc(styleLine(x, ko))), styleLine(x, ko));
  assert.equal((html.match(new RegExp(`aria-label="${S('edit')}"`, 'g')) || []).length, 2);
  assert.equal((html.match(new RegExp(`aria-label="${S('delete')}"`, 'g')) || []).length, 2);
  for (const s of [S('title'), S('intro'), S('mutedCount', { n: 2 }), `>${S('unmute')}<`, `>${S('export')}<`, `>${S('deleteAll')}<`]) assert.ok(html.includes(s), s);
  assert.match(html, /role="switch"[^>]*aria-checked="true"/);
  const empty = wrap(React.createElement(MyStyleSettings, { initial: { state: { items: [], mutedCount: 0, learn: false } } }));
  assert.ok(empty.includes(S('empty')));
  assert.ok(!empty.includes(S('unmute')) && /aria-checked="false"/.test(empty));
  assert.match(empty, /<button[^>]*disabled[^>]*>[^<]*<\/button>|disabled=""[^>]*>/, '빈 목록의 단추는 꺼져 있어요');
  assert.ok(empty.includes('aria-describedby="my-style-empty"'), '꺼진 파일로 저장 단추는 이유를 가리켜요');
});

test('delete all asks first, then sends removeAll; a failed answer is reported', async () => {
  const html = wrap(React.createElement(MyStyleSettings, { initial: { state: { items: [item(1)], mutedCount: 0, learn: true }, confirmAll: true } }));
  assert.ok(html.includes(esc(S('deleteAllConfirm'))) || html.includes(S('deleteAllConfirm')), '확인 창');
  const calls = [];
  const ok = await applyEdit({ myStyleEdit: async (r) => { calls.push(r); return { items: [], mutedCount: 0, learn: true }; } }, { op: 'removeAll' });
  assert.deepEqual(calls, [{ op: 'removeAll' }]);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.state.items, []);
  const failed = await applyEdit({ myStyleEdit: async () => ({ ok: false }) }, { op: 'removeAll' });
  assert.equal(failed.ok, false);
  assert.ok(!failed.unsafe, '지우기 실패는 글 검사 실패가 아니라 알림');
  assert.equal((await applyEdit({ myStyleEdit: async () => ({ ok: false }) }, { op: 'edit', id: 'a' })).unsafe, true);
  assert.equal((await applyEdit({ myStyleEdit: async () => { throw new Error('boom'); } }, { op: 'learn', on: false })).error.message, 'boom');
  assert.equal((await applyEdit({}, { op: 'learn', on: false })).ok, false);
  assert.equal(true, /<MyStyleSettings onToast=\{onToast\} onDirty=\{setStyleDirty\} \/>/.test(fs.readFileSync(path.join(here, '../src/dialogs/Settings.jsx'), 'utf8')));
});

test('export markdown has only the visible lines', () => {
  const items = [{ ...item(1), seen: 5, by: 'learned', createdAt: '2026-12-08T00:00:00.000Z' }, item(2)];
  const md = styleMarkdown(items, ko);
  assert.equal(md, `# ${S('exportTitle')}\n\n- ${styleLine(items[0], ko)}\n- ${styleLine(items[1], ko)}\n`);
  assert.ok(!md.includes('i1') && !md.includes('seen') && !md.includes('learned') && !md.includes('2026'));
  assert.equal(styleMarkdown([], ko), `# ${S('exportTitle')}\n\n\n`);
});

test('en locale renders en copy', () => {
  const html = renderAsk(ask2, 'en');
  for (const s of [en('flow.myStyle.ask'), en('flow.myStyle.onlyMe'), en('flow.myStyle.save'), en('flow.myStyle.never')]) assert.ok(html.includes(esc(s)), s);
  assert.ok(!html.includes(M('ask')));
  assert.ok(en('flow.myStyle.row', { stage: 'a', produce: 'b', role: 'c', done: 'd' }).includes('a'));
});

test('no 키/암호/지문/HMAC/AI words on screen', () => {
  const words = /키|암호|지문|HMAC|\bAI\b|fingerprint|encrypt|passphrase/i;
  const keys = ['ask', 'onlyMe', 'askUse', 'save', 'edit', 'editRow', 'editTitle', 'editSave', 'stageOf', 'by', 'until', 'never', 'row', 'unsafe', 'evictAsk', 'evictGo'];
  for (const loc of [ko, en]) {
    for (const k of keys) assert.ok(!words.test(loc(`flow.myStyle.${k}`, { stage: 'a', produce: 'b', role: 'c', done: 'd', name: 'e', eul: '를' })), `flow.myStyle.${k}`);
    for (const k of ['title', 'intro', 'learnToggle', 'edit', 'delete', 'deleteAll', 'deleteAllConfirm', 'mutedCount', 'unmute', 'export', 'exportTitle', 'empty', 'savedWhere']) assert.ok(!words.test(loc(`settings.myStyle.${k}`, { n: 1 })), `settings.myStyle.${k}`);
    for (const k of ['fromMyStyle', 'habitOther']) assert.ok(!words.test(loc(`flow.direction.${k}`)), k);
  }
  const html = renderAsk(ask2);
  assert.ok(!words.test(html.replace(/class="[^"]*"/g, '').replace(/id="[^"]*"/g, '')));
});
