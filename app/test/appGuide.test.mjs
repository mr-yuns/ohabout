// 앱 안 사용 안내(core/appGuide.mjs): AI에게 묻기가 앱 사용법 질문에 근거로 쓰는 글이에요.
// 항목 이름이 고정되어 있는지(나중에 언어별 그림·영상이 이 이름에 붙어요), 여는 화면이 실제 설정 탭인지, 쉬운 말인지 고정해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_GUIDE, GUIDE_OVERVIEW_ID, GUIDE_TABS, guideById } from '../core/appGuide.mjs';

const src = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
// 사용자 화면에 쓰지 않는 암호 용어(단축키·키보드·키워드는 괜찮아요)
const CRYPTO = /(?<![가-힣])키(?!보드|워드)|열쇠|지문|암호문|서명|내 번호/;

test('항목 이름: 겹치지 않고 소문자·숫자·하이픈', () => {
  const ids = APP_GUIDE.map((g) => g.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-z][a-z0-9-]*$/);
  assert.ok(Object.isFrozen(APP_GUIDE));
});

test('첫 항목은 짧은 앱 개요', () => {
  assert.equal(GUIDE_OVERVIEW_ID, 'overview');
  assert.equal(APP_GUIDE[0].id, 'overview');
  assert.ok(APP_GUIDE[0].body.length <= 400, `${APP_GUIDE[0].body.length}`);
});

test('항목 수와 글 길이', () => {
  assert.ok(APP_GUIDE.length >= 20 && APP_GUIDE.length <= 26, `${APP_GUIDE.length}`);
  for (const g of APP_GUIDE) {
    assert.ok(g.title && g.keys, g.id);
    assert.ok(g.body.length >= 150 && g.body.length <= 700, `${g.id} ${g.body.length}`);
    assert.ok(Array.isArray(g.examples) && g.examples.length >= 1 && g.examples.length <= 3, g.id);
    for (const ex of g.examples) assert.ok(ex.length <= 120, `${g.id} ${ex}`);
  }
});

test('여는 화면은 실제 설정 탭', () => {
  for (const g of APP_GUIDE) if (g.open !== undefined) assert.ok(GUIDE_TABS.includes(g.open), `${g.id} → ${g.open}`);
  const tabs = [...src('src/dialogs/Settings.jsx').matchAll(/\{ id: '([a-z]+)', group:/g)].map((m) => m[1]);
  for (const t of GUIDE_TABS) assert.ok(tabs.includes(t), `설정에 없는 탭 ${t}`);
});

test('암호 용어를 쓰지 않아요', () => {
  for (const g of APP_GUIDE) {
    for (const text of [g.title, g.keys, g.body, ...g.examples]) assert.doesNotMatch(text, CRYPTO, `${g.id}: ${text}`);
  }
});

test('guideById', () => {
  assert.equal(guideById('overview')?.id, 'overview');
  assert.equal(guideById('없는 항목'), undefined);
});

test('언어별 표: 영어 안내도 같은 항목·차례·여는 화면이고 한글이 없어요', async () => {
  const { appGuide } = await import('../core/appGuide.mjs');
  const en = appGuide('en');
  assert.deepEqual(en.map((g) => [g.id, g.open]), APP_GUIDE.map((g) => [g.id, g.open]));
  for (const g of en) {
    for (const text of [g.title, g.keys, g.body, ...g.examples]) assert.doesNotMatch(text, /[가-힣]/, `${g.id}: ${text}`);
    assert.ok(g.examples.length === APP_GUIDE.find((x) => x.id === g.id).examples.length, g.id);
  }
  assert.equal(guideById('dm', 'en').title, 'Direct messages');
  assert.equal(appGuide('xx'), en, '모르는 언어는 영어');
});
