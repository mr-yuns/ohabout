// 새로운 기능(릴리스 노트)의 폰 화면(DP-114): 앱 정보에 이름 있는 줄 + 아직 안 봤으면 점, 글은 보는 사람의 언어로.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, memoryPrefs, phone } from './support/screen.mjs';

const { AboutPage } = await load('ui/Me.jsx');
const { WhatsNewPage } = await load('ui/SettingsApp.jsx');
const note = { id: '1.0.1', date: '2027-01-05', fixes: true, features: [
  { name: '예약 전송', text: '정한 시각에 보내요.', words: { en: { name: 'Scheduled send', text: 'Send at a time you pick.' } } },
] };
const noop = () => {};

test('앱 정보: 노트가 있으면 "새로운 기능" 줄이 버전 줄과 따로 있고, 아직 안 봤으면 점이 있다', async (t) => {
  const page = await phone(t);
  let opened = 0;
  const prefs = memoryPrefs({ whatsNew: 'none' });
  const props = { onBack: noop, onWhatsNew: () => { opened += 1; }, prefs, releases: [note] };
  await page.open(AboutPage, props);
  assert.equal(page.all('.nav-new').length, 1);
  assert.equal(page.all('.nav-new')[0].getAttribute('aria-label'), '아직 안 본 새로운 기능');
  await page.press(/^새로운 기능/);
  assert.equal(opened, 1);
  assert.ok(page.all('.nav-row.static').some((row) => row.textContent.startsWith('버전')), '버전 줄은 보기만');
  // 열면 본 것으로 적고 점이 사라져요
  await page.open(WhatsNewPage, { onBack: noop, prefs, releases: [note] });
  assert.equal(prefs.get('whatsNew'), '1.0.1');
  await page.open(AboutPage, props);
  assert.equal(page.all('.nav-new').length, 0);
});

test('앱 정보: 노트가 없으면 줄이 없다', async (t) => {
  const page = await phone(t);
  await page.open(AboutPage, { onBack: noop, onWhatsNew: noop, prefs: memoryPrefs(), releases: [] });
  assert.equal(page.button(/^새로운 기능/), null);
});

test('새로운 기능 화면: 영어로 쓰는 사람에게는 영어 글, 한국어만 있는 옛 글은 그 언어 그대로 둔다', async (t) => {
  const page = await phone(t, 'en');
  await page.open(WhatsNewPage, { onBack: noop, prefs: memoryPrefs(), releases: [note] });
  assert.match(page.text(), /What's new[\s\S]*Scheduled send[\s\S]*Send at a time you pick\./);
  assert.doesNotMatch(page.text(), /[가-힣]/);
  await page.open(WhatsNewPage, { onBack: noop, prefs: memoryPrefs(), releases: [{ ...note, features: [{ name: '빠른 찾기', text: '채널을 찾아요.' }] }] });
  assert.match(page.text(), /빠른 찾기/);
  assert.doesNotMatch(page.text(), /only available in Korean/);
  assert.equal(page.all('li')[0].getAttribute('lang'), 'ko');
});

test('새로운 기능 화면: 요약과 주요 변경·개선·수정을 모두 보여 준다', async (t) => {
  const page = await phone(t);
  await page.open(WhatsNewPage, { onBack: noop, prefs: memoryPrefs(), releases: [{ ...note, intro: { text: '예약을 더했어요.' }, improvements: [{ text: '목록이 빨라졌어요. (#13)' }], fixed: [{ text: '알림을 고쳤어요. (#14)' }] }] });
  assert.match(page.text(), /예약을 더했어요\.[\s\S]*주요 변경[\s\S]*예약 전송[\s\S]*개선[\s\S]*목록이 빨라졌어요\.[\s\S]*수정[\s\S]*알림을 고쳤어요\./);
  assert.doesNotMatch(page.text(), /#1\d/);
});
