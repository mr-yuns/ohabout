// 채널 설정·봇 지침 고치기: 저장된 값이 채워져 열리고(빈 칸으로 열려 지워지지 않음), 쓰던 글은 닫아도 남고, 처음 누를 때 바로 열림
// (QA MA3b-01·MA3b-06·MA4c-01)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { mountMini } from './support/miniDom.mjs';
import { fieldChanged, keptText, openField, syncField } from '../src/lib/lockedField.js';

const src = (p) => fileURLToPath(new URL(`../src/${p}`, import.meta.url));
const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-room-settings-edit-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { default as RoomSettingsPane, GuideEditForm, NamePage } from ${JSON.stringify(src('components/RoomSettingsPane.jsx'))};`,
  `export * from ${JSON.stringify(src('lib/promptDraft.js'))};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const draw = (C, props) => renderToStaticMarkup(React.createElement(m.I18nProvider, { locale: 'ko' }, React.createElement(C, { onDone() {}, onEdited() {}, onLeave() {}, ...props })));
const saveOff = (html) => /<button[^>]*disabled=""[^>]*>저장<\/button>/.test(html);

const GUIDE = '4.0 기준으로 답해 주세요.';
const LINK = 'https://wiki.example.com/release';
const room = { id: 7, kind: 'feature', title: '배포 준비', description: '', link: LINK, aiGuide: GUIDE };
const snap = (over = {}) => ({ canEditGuide: true, me: { userId: 1 }, room: { ...room, ...over } });

test('빈 글은 채울 글이 없다는 뜻: 저장된 값이 칸과 기준이라 고치기 전에는 보내지 않음', () => {
  for (const draft of ['', undefined, null]) {
    const f = openField({ text: GUIDE, draft });
    assert.deepEqual(f, { value: GUIDE, base: GUIDE });
    assert.equal(fieldChanged(f), false);
  }
});

test('[지침 수정]은 지금 지침이 채워져 열리고 [저장]이 꺼져 있음, 아직 못 읽었으면 칸이 막힘', () => {
  for (const draft of ['', undefined]) {
    const html = draw(m.GuideEditForm, { room, draft });
    assert.ok(html.includes(`>${GUIDE}</textarea>`), html);
    assert.ok(saveOff(html), html);
  }
  const waiting = draw(m.GuideEditForm, { room: { ...room, aiGuide: '', aiGuideLocked: 'waiting' }, draft: '' });
  assert.match(waiting, /<textarea[^>]*disabled=""/);
  assert.ok(saveOff(waiting), waiting);
  // 올리지 못한 지침을 다시 올릴 때는 그 글로 열리고 [저장]이 켜짐
  const retry = draw(m.GuideEditForm, { room: { ...room, aiGuide: '' }, draft: '못 올린 지침' });
  assert.ok(retry.includes('>못 올린 지침</textarea>') && !saveOff(retry), retry);
});

test('이름과 설명: 머리줄 ⋯ 로 열어도(linkDraft 없음·빈 글) 링크가 채워지고 [저장]이 꺼져 있음', () => {
  for (const linkDraft of ['', undefined]) {
    const html = draw(m.NamePage, { snap: snap(), linkDraft });
    assert.ok(html.includes('wiki.example.com'), html);
    assert.ok(saveOff(html), html);
  }
});

test('쓰던 글은 칸을 닫았다 열어도 남고, 저장하거나 버리면 지워짐', () => {
  m.keepDraft('room-guide:7', 'text', '쓰다 만 지침');
  m.keepDraft('room-edit:1:7', 'description', '');
  m.keepDraft('room-edit:1:7', 'title', '배포 준비 2');
  assert.ok(draw(m.GuideEditForm, { room }).includes('>쓰다 만 지침</textarea>'));
  assert.match(draw(m.NamePage, { snap: snap({ description: '예전 설명' }) }), /id="rs-title"[^>]*value="배포 준비 2"[\s\S]*id="rs-desc"[^>]*value=""/);
  assert.match(draw(m.NamePage, { snap: { ...snap(), me: { userId: 2 } } }), /id="rs-title"[^>]*value="배포 준비"/, '다른 사람에게는 보이지 않음');
  m.forgetPromptDraft('room-guide:7'); m.forgetPromptDraft('room-edit:1:7');
  assert.ok(draw(m.GuideEditForm, { room }).includes(`>${GUIDE}</textarea>`));
  m.keepDraft('room-guide:7', 'text', 'a'); m.keepDraft('room-guide:7', 'text', undefined);
  assert.equal(m.keptDraft('room-guide:7', 'text'), undefined, '고친 것이 없으면 들고 있지 않음');
});

test('채널 정보: 첫 화면으로 돌리는 일이 옮겨 온 자리(채널 설정·지침 고치기)를 여는 일보다 먼저', () => {
  const panel = fs.readFileSync(src('components/InfoPanel.jsx'), 'utf8');
  const reset = panel.indexOf("useLayoutEffect(() => { setView({ name: 'info' }); setGuideEdit(null); }, [room.id]);");
  const open = panel.indexOf("if (focus.section === 'settings') { setView({ name: 'settings'");
  assert.ok(reset > 0 && open > reset, '같은 종류의 효과로, 앞자리에');
  assert.doesNotMatch(panel, /useEffect\(\(\) => \{ setView\(\{ name: 'info' \}\)/);
});

test('채널 열쇠를 기다리는 동안 열었다 닫아도 남겨 둔 지침·링크 초안을 지우지 않음', () => {
  const waiting = { text: '', locked: 'waiting' };
  const f = openField({ ...waiting, draft: '쓰다 만 지침' });
  assert.equal(fieldChanged(f), false, '아직 고쳤는지 모름');
  assert.equal(keptText(f, fieldChanged(f)), '쓰다 만 지침');
  assert.equal(keptText(openField(waiting), false), undefined, '남겨 둔 글이 없으면 들고 있지 않음');
  const opened = syncField(f, { text: GUIDE });
  assert.equal(keptText(opened, fieldChanged(opened)), '쓰다 만 지침', '열쇠가 오면 이어서 고침');
  const same = syncField(f, { text: '쓰다 만 지침' });
  assert.equal(keptText(same, fieldChanged(same)), undefined);
  // 닫기: 기다리는 동안에는 버리지 않음. 이름과 설명 화면도 고친 것이 있을 때만 버림(고친 것이 없으면 칸이 스스로 비움)
  const pane = fs.readFileSync(src('components/RoomSettingsPane.jsx'), 'utf8');
  const guide = pane.slice(pane.indexOf('export function GuideEditForm'));
  assert.match(guide, /keepDraft\(keep, 'text', keptText\(field, changed\)\);/);
  assert.match(guide, /const close = \(\) => \{ if \(field\.base !== null\) forgetPromptDraft\(keep\); onDone\(\); \};/);
  assert.match(pane, /keepDraft\(keep, 'link', keptText\(linkField, linkChanged\)\);/);
  assert.match(pane, /const drop = \(\) => \{ if \(edited\) forgetPromptDraft\(page === 'bot' \? roomBotKeep\(room\.id\) : editId\(snap\)\); setEdited\(false\); \};/);
});

test('안쪽 화면을 보다가 ⋯ 에서 [채널 설정]을 다시 누르면 첫 화면으로 돌아가요', async (t) => {
  const dom = await mountMini(t, act);
  dom.doc.documentElement.setAttribute('data-reduced-motion', '');
  window.room = { api: async () => ({ bot: { on: false } }), onEvent: () => () => {} };
  const show = (asked) => dom.render(React.createElement(m.I18nProvider, { locale: 'ko' }, React.createElement(m.RoomSettingsPane, { snap: snap({ visibility: 'private' }), asked, onBack() {} })));
  const title = () => dom.container.querySelector('.pane-sub-title').textContent;
  await show(1);
  const row = dom.container.querySelectorAll('button.rs-row').find((b) => b.textContent.startsWith('공개 범위'));
  await act(async () => row[Object.keys(row).find((k) => k.startsWith('__reactProps$'))].onClick());
  await show(1);
  assert.equal(title(), '공개 범위', '다시 그려도 보던 화면 그대로');
  await show(2);
  assert.equal(title(), '채널 설정');
});
