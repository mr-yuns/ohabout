// 가입 정책 화면: 회사 기본 워크스페이스 창(꼭 정하기·바꾸기), 설정 › 회사의 기본 워크스페이스·회사 전용 줄, 회사 전용 계정의 1:1 대화 공간.
// i18nSettingsUi.test.mjs 와 같은 방식(esbuild 로 묶어 renderToStaticMarkup)으로 영어·한국어를 모두 그려 봅니다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { dmSpaceOf, visibleInSpace } from '../src/lib/spaceGroups.js';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-signup-policy-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { default as OrgHomeDialog } from ${JSON.stringify(src('dialogs/OrgHomeDialog.jsx'))};`,
  `export { default as Settings } from ${JSON.stringify(src('dialogs/Settings.jsx'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const draw = (locale, Comp, props = {}) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props))); } finally { m.setLocale('ko'); }
};
const strip = (html) => html.replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ');
const noHangul = (html, what) => assert.deepEqual(strip(html).match(/.{0,30}[가-힣]+.{0,20}/g), null, what);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('회사 기본 워크스페이스 창: 꼭 정할 때는 닫을 수 없고 이름 칸, 고를 곳이 있으면 고르기·새로 만들기', () => {
  const org = { domain: 'acme.example', homeSpace: null, homeChoices: [] };
  const en = draw('en', m.OrgHomeDialog, { org, required: true, onDone() {} });
  noHangul(en, 'required en');
  assert.match(en, /@acme\.example/);
  assert.match(en, /id="org-home-name"/);
  assert.doesNotMatch(en, />Cancel</, '꼭 정할 때는 취소가 없음');
  const ko = draw('ko', m.OrgHomeDialog, { org, required: true, onDone() {} });
  assert.match(ko, /[가-힣]/);
  assert.match(ko, /@acme\.example/);

  const withChoices = { ...org, homeSpace: { id: 3, name: 'Acme' }, homeChoices: [{ id: 7, name: 'Design' }] };
  const pick = draw('en', m.OrgHomeDialog, { org: withChoices, onClose() {}, onDone() {} });
  noHangul(pick, 'change en');
  assert.match(pick, /data-home-choice="7"/);
  assert.match(pick, />Cancel</);
  assert.match(draw('ko', m.OrgHomeDialog, { org: withChoices, onClose() {}, onDone() {} }), /data-home-choice="7"/);
});

test('설정 › 회사: 기본 워크스페이스·회사 전용 줄을 영어·한국어로 그리고, 기본 워크스페이스가 없으면 회사 전용 스위치가 꺼짐', () => {
  const user = { id: 1, name: 'Boss', email: 'boss@acme.example', role: 'member', features: {}, orgRole: 'main' };
  const base = { domain: 'acme.example', isPublic: false, admin: { id: 1, name: 'Boss' }, admins: [{ id: 1, name: 'Boss', email: 'boss@acme.example', role: 'main' }],
    me: { orgAdmin: true, orgRole: 'main', canAppoint: true }, members: [], homeChoices: [] };
  const props = (org) => ({ user, serverUrl: 'https://example.test', prefs: {}, initialTab: 'org', org, onClose() {}, onToast() {}, onPrefs() {}, onUser() {}, onSwitchAccount() {}, onLogout() {} });
  const none = { ...base, homeSpace: null, settings: { autoApprove: false, autoApproveAvailable: true, companyOnly: false, homeSpaceId: null } };
  const en = draw('en', m.Settings, props(none));
  assert.match(en, /data-setting="org-home"/);
  assert.match(en, /data-setting="org-company-only"/);
  const toggle = (html) => html.slice(html.indexOf('data-setting="org-company-only"')).match(/<button[^>]*role="switch"[^>]*>/)?.[0] || '';
  assert.match(toggle(en), /disabled=""/, '기본 워크스페이스가 없으면 켤 수 없음');
  const enText = strip(en);
  assert.match(enText, /Company main workspace|main workspace/i);
  const ko = draw('ko', m.Settings, props(none));
  assert.match(ko, /data-setting="org-home"/);

  const set = { ...base, homeSpace: { id: 3, name: 'Acme HQ' }, settings: { autoApprove: false, autoApproveAvailable: true, companyOnly: true, homeSpaceId: 3 } };
  const en2 = draw('en', m.Settings, props(set));
  assert.match(en2, /Acme HQ/);
  assert.doesNotMatch(toggle(en2), /disabled/);
  assert.match(toggle(en2), /aria-checked="true"/);
  noHangul(en2.slice(en2.indexOf('data-setting="org-home"'), en2.indexOf('data-setting="org-company-only"') + 600).replace(/Acme HQ/g, ''), 'org rows en');

  // 옛 서버(값 없음)에는 두 줄을 그리지 않음
  const old = { ...base, settings: { autoApprove: false, autoApproveAvailable: true } };
  const en3 = draw('en', m.Settings, props(old));
  assert.doesNotMatch(en3, /data-setting="org-home"|data-setting="org-company-only"/);
});

test('회사 전용 계정의 1:1 대화: 전체 공간이 없으면 상대가 있는 공간, 그것도 없으면 대화가 저장된 공간으로 맞춤', () => {
  const all = { id: 1, isDefault: true, memberIds: [1, 2, 3] };
  const home = { id: 3, isDefault: false, memberIds: [1, 2] };
  const team = { id: 5, isDefault: false, memberIds: [1] };
  const dm = { id: 10, dm: { userId: 2 }, spaceId: 3 };
  assert.equal(dmSpaceOf(dm, [all, home, team]).id, 1, '전체 공간이 있으면 늘 전체 공간');
  assert.equal(dmSpaceOf(dm, [team, home]).id, 3, '상대가 구성원인 공간');
  assert.equal(dmSpaceOf({ id: 11, dm: { userId: 9 }, spaceId: 5 }, [home, team]).id, 5, '대화가 저장된 공간');
  assert.equal(dmSpaceOf({ id: 12, dm: { userId: 9 }, spaceId: 99 }, [home]), null);
  assert.equal(visibleInSpace(dm, dmSpaceOf(dm, [team, home])), true);
});

test('앱: 대표 회사 관리자가 기본 워크스페이스를 정하지 않았으면 닫을 수 없는 창을 띄우고, 1:1 대화 공간은 dmSpaceOf 로 맞춤', () => {
  const app = read('src/App.jsx');
  assert.match(app, /org\?\.me\?\.orgRole === 'main' && org\.isPublic !== true && 'homeSpace' in org && !org\.homeSpace/);
  assert.match(app, /<OrgHomeDialog required org=\{org\}/);
  assert.doesNotMatch(app, /dm \? spacesRef\.current\.find\(\(x\) => x\.isDefault\)/);
  assert.equal((app.match(/dmSpaceOf\(/g) || []).length, 2);
  assert.match(app, /roomSpaceToShow\(snap\.room, roomsRef\.current\.find/, '연 방의 공간 맞춤은 roomSpaceToShow(그 안에서 dmSpaceOf)');
  const dlg = read('src/dialogs/SpaceDialogs.jsx');
  assert.match(dlg, /!space\.isDefault && !homeLocked && members\?\.some/);
});
