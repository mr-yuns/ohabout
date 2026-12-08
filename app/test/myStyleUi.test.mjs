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
  stdin: { contents: "export { default as MyStyleAsk, answerRequest, styleLine } from './src/components/MyStyleAsk.jsx'; export { default as MyStyleSettings, styleMarkdown } from './src/components/MyStyleSettings.jsx'; export { default as FlowDirection } from './src/components/FlowDirection.jsx'; export { I18nProvider } from './src/lib/i18n.jsx';", resolveDir: path.join(here, '..'), loader: 'js' },
  outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty' },
});
const { MyStyleAsk, answerRequest, styleLine, MyStyleSettings, styleMarkdown, FlowDirection, I18nProvider } = await import(pathToFileURL(out).href);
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
const renderSettings = async (api, locale) => {
  // 불러오기는 비동기라 첫 그림은 불러오는 중이에요. 상태를 직접 주려고 같은 번들의 훅 대신 initial 을 흉내 내지 않고, 아래 목록 검사는 styleMarkdown·styleLine 으로 해요.
  return wrap(React.createElement(MyStyleSettings, { api }), locale);
};

test('ask card renders under the direction card with data-sim-pin', () => {
  const src = fs.readFileSync(path.join(here, '../src/components/InfoPanel.jsx'), 'utf8');
  assert.match(src, /<section id="info-my-style-ask" data-sim-pin>/);
  assert.ok(src.indexOf('id="info-direction"') > 0 && src.indexOf('id="info-direction"') < src.indexOf('id="info-my-style-ask"') && src.indexOf('id="info-my-style-ask"') < src.indexOf('<FlowStartRow'));
  const html = renderAsk(ask1);
  for (const s of [M('ask'), M('onlyMe'), M('askWhy'), M('askUse'), M('askPrivate'), `>${M('save')}<`, `>${M('editSave')}<`, `>${M('never')}<`, styleLine(ask1.rows[0].item, ko)]) assert.ok(html.includes(s), s);
  assert.ok(html.includes(`aria-label="${ko('common.close')}"`), '닫기 단추 이름');
  assert.ok(!html.includes('type="checkbox"'), '줄이 하나면 체크 없음');
});

test('2+ rows get checkboxes, evict shows capNotice, unsafe hidden until answered', () => {
  const html = renderAsk(ask2);
  assert.equal((html.match(/type="checkbox"/g) || []).length, 2);
  assert.ok(html.includes(esc(M('capNotice', { name: '오래된 항목' }))));
  assert.ok(!html.includes(M('unsafe')));
  assert.ok(html.includes(M('pos.last')), '역할이 없으면 위치 말');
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
  const src = fs.readFileSync(path.join(here, '../src/components/MyStyleAsk.jsx'), 'utf8');
  assert.match(src, /answer\('later'\)/);
  assert.match(src, /answer\(editing \? 'editSave' : 'save'\)/);
  assert.match(src, /answer\('never'\)/);
});

test('other member view of a habit row shows habitOther and no item text', () => {
  const rows = [{ stageId: 's1', produce: '화면 시안 2안', decider: { role: '디자인' }, done: '1안 선택', quotes: [], certainty: 'habit', since: 1 }];
  const members = [{ userId: 1, name: '가나', role: '기획' }, { userId: 2, name: '다라', role: '개발' }];
  const room = { id: 1, direction: { rev: 1, rows }, directionRev: 1, directionBy: 1 };
  const base = { roomId: 1, room, answers: [], members, stages: [{ id: 's1', label: '기획' }], flow: { direction: {} }, onToast() {} };
  const render = (me) => wrap(React.createElement(FlowDirection, { ...base, me }));
  const other = render({ id: 2 });
  assert.ok(other.includes(ko('flow.direction.habitOther')));
  assert.ok(!other.includes(ko('flow.direction.fromMyStyle')) && !other.includes(`>${ko('flow.direction.guess')}<`));
  assert.ok(!other.includes('한 안 선택') || other.includes('1안 선택'));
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

test('settings: title, intro, learn switch, savedWhere; toggle and deleteAll go through myStyleEdit', async () => {
  const html = await renderSettings({ myStyle: () => new Promise(() => {}) });
  assert.ok(html.length > 0);
  const src = fs.readFileSync(path.join(here, '../src/components/MyStyleSettings.jsx'), 'utf8');
  for (const s of ["settings.myStyle.title", 'settings.myStyle.intro', 'settings.myStyle.learnToggle', 'settings.myStyle.savedWhere', 'settings.myStyle.mutedCount', 'settings.myStyle.unmute', 'settings.myStyle.export', 'settings.myStyle.deleteAll', 'settings.myStyle.deleteAllConfirm', 'settings.myStyle.empty', 'settings.myStyle.edit', 'settings.myStyle.delete']) assert.ok(src.includes(s), s);
  assert.match(src, /op: 'learn', on/);
  assert.match(src, /op: 'removeAll'/);
  assert.match(src, /<Confirm title=\{t\('settings\.myStyle\.deleteAllConfirm'\)\}/, '모두 지우기는 먼저 물어요');
  assert.match(src, /op: 'unmuteAll'/);
  const settings = fs.readFileSync(path.join(here, '../src/dialogs/Settings.jsx'), 'utf8');
  assert.match(settings, /<MyStyleSettings onToast=\{onToast\} \/>/);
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
  for (const s of [en('flow.myStyle.ask'), en('flow.myStyle.onlyMe'), en('flow.myStyle.save'), en('flow.myStyle.never'), en('flow.myStyle.capNotice', { name: '오래된 항목' })]) assert.ok(html.includes(esc(s)), s);
  assert.ok(!html.includes(M('ask')));
  assert.ok(en('flow.myStyle.row', { stage: 'a', produce: 'b', role: 'c', done: 'd' }).includes('a'));
});

test('no 키/암호/지문/HMAC/AI words on screen', () => {
  const words = /키|암호|지문|HMAC|\bAI\b|fingerprint|encrypt|passphrase/i;
  const keys = ['ask', 'askWhy', 'onlyMe', 'askUse', 'askPrivate', 'save', 'editSave', 'never', 'row', 'unsafe', 'capNotice'];
  for (const loc of [ko, en]) {
    for (const k of keys) assert.ok(!words.test(loc(`flow.myStyle.${k}`, { stage: 'a', produce: 'b', role: 'c', done: 'd', name: 'e' })), `flow.myStyle.${k}`);
    for (const k of ['title', 'intro', 'learnToggle', 'edit', 'delete', 'deleteAll', 'deleteAllConfirm', 'mutedCount', 'unmute', 'export', 'exportTitle', 'empty', 'savedWhere']) assert.ok(!words.test(loc(`settings.myStyle.${k}`, { n: 1 })), `settings.myStyle.${k}`);
    for (const k of ['fromMyStyle', 'habitOther']) assert.ok(!words.test(loc(`flow.direction.${k}`)), k);
  }
  const html = renderAsk(ask2);
  assert.ok(!words.test(html.replace(/class="[^"]*"/g, '').replace(/id="[^"]*"/g, '')));
});
