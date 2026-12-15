// Mac 화면(설정·계정·로그인·첫 설정): 영어로 그리면 영어 글이 나오고 한글이 남지 않으며, 한국어로 그리면 그대로다.
// i18nNavUi.test.mjs 와 같은 방식(esbuild 로 묶어 renderToStaticMarkup). 사용자·봇이 쓴 글(메시지 본문, 이름)은 번역하지 않으므로 견본 자료는 영어로 둔다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-i18n-settings-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { default as Auth, BootScreen, ConnectScreen } from ${JSON.stringify(src('components/Auth.jsx'))};`,
  `export { default as Onboarding, ResumeCard, StartList } from ${JSON.stringify(src('components/Onboarding.jsx'))};`,
  `export { default as WhatsNewDialog } from ${JSON.stringify(src('dialogs/WhatsNewDialog.jsx'))};`,
  `export { default as DeleteAccount } from ${JSON.stringify(src('dialogs/AccountDelete.jsx'))};`,
  `export { default as Settings } from ${JSON.stringify(src('dialogs/Settings.jsx'))};`,
  `export { default as SvcAccounts, ServerConnSection } from ${JSON.stringify(src('components/SvcAccounts.jsx'))};`,
  `export { AiDefaultRows } from ${JSON.stringify(src('dialogs/AiDefaults.jsx'))};`,
  `export { default as ProfileDialog } from ${JSON.stringify(src('dialogs/ProfileDialog.jsx'))};`,
  `export { default as SessionSwitcher } from ${JSON.stringify(src('dialogs/SessionSwitcher.jsx'))};`,
  `export { GuideText } from ${JSON.stringify(src('components/Guide.jsx'))};`,
  `export { THEME_MODE_OPTIONS, ACCENT_OPTIONS } from ${JSON.stringify(src('components/ThemePicker.jsx'))};`,
  `export { FEEDBACK_KINDS, FEEDBACK_STATUSES } from ${JSON.stringify(src('lib/feedback.js'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const HANGUL = /[가-힣]/;
// 모듈 단계의 t(core)도 같은 언어를 따르도록 core 언어를 함께 맞춘다.
const draw = (locale, Comp, props = {}) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props))); } finally { m.setLocale('ko'); }
};
const noHangul = (html, what) => assert.deepEqual(html.match(/.{0,30}[가-힣]+.{0,20}/g), null, what);

test('로그인 화면: 영어로는 영어 글, 한국어로는 그대로', () => {
  const props = { serverUrl: 'https://example.test', lastEmail: '', notice: '', onLoggedIn() {}, onSwitchAccount() {}, onDeletionCheck() {} };
  const en = draw('en', m.Auth, props);
  assert.match(en, /Log in|Sign in/i);
  noHangul(en, 'auth en');
  assert.match(draw('ko', m.Auth, props), /로그인/);
  noHangul(draw('en', m.BootScreen), 'boot en');
  const conn = draw('en', m.ConnectScreen, { serverUrl: 'https://example.test', tries: 4, onRetry() {}, onOtherAccount() {} });
  noHangul(conn, 'connect en');
  assert.match(draw('ko', m.ConnectScreen, { serverUrl: 'https://example.test', tries: 4, onRetry() {}, onOtherAccount() {} }), /[가-힣]/);
});

test('첫 설정: 단계 화면·이어 하기 카드·시작 목록(줄 목록)', () => {
  const user = { id: 1, name: 'Mina', email: 'mina@example.test' };
  const en = draw('en', m.Onboarding, { flow: 'full', step: '', user, prefs: {}, onPrefs() {}, onUser() {}, onProgress() {}, onFinish() {}, onQuit() {}, onToast() {} });
  noHangul(en, 'onboarding en');
  assert.match(draw('ko', m.Onboarding, { flow: 'full', step: '', user, prefs: {}, onPrefs() {}, onUser() {}, onProgress() {}, onFinish() {}, onQuit() {}, onToast() {} }), /[가-힣]/);
  const resume = draw('en', m.ResumeCard, { progress: { total: 5, done: 2, next: 'look' }, onGo() {}, onLater() {}, onClose() {} });
  noHangul(resume, 'resume en');
  const list = draw('en', m.StartList, { done: [0, 2], folded: false, onToggle() {}, onDo() {}, onFold() {}, onClose() {} });
  assert.match(list, /2 left/);
  assert.match(list, /aria-label="Mark &quot;Open your first agent task&quot; as done" aria-pressed="false"/);
  assert.match(list, /aria-label="Mark &quot;Create your first channel&quot; as done" aria-pressed="true"/);
  assert.ok(list.indexOf('Open your first agent task') < list.indexOf('Create your first channel'));
  noHangul(list, 'start list en');
  assert.match(draw('ko', m.StartList, { done: [0], folded: false, onToggle() {}, onDo() {}, onFold() {}, onClose() {} }), /[가-힣]/);
});

test('새 소식 창: 영어로는 한글 없음(릴리스 본문은 자료라 영어 견본)', () => {
  const releases = [
    { id: '1.2.0', date: '2026-12-01', features: [{ name: 'Faster search', body: 'Search is quicker.' }], fixes: ['Fixed a crash'] },
    { id: '1.1.0', date: '2026-11-01', features: [{ name: 'Themes', body: 'New colors.' }], fixes: [] },
  ];
  const en = draw('en', m.WhatsNewDialog, { releases, onClose() {} });
  assert.match(en, /Faster search/);
  noHangul(en, 'whatsnew en');
  assert.match(draw('ko', m.WhatsNewDialog, { releases, onClose() {} }), /[가-힣]/);
});

test('계정 삭제 창·테마 선택지·의견 종류 이름표', () => {
  noHangul(draw('en', m.DeleteAccount), 'delete account en');
  m.setLocale('en');
  try {
    const labels = [...m.THEME_MODE_OPTIONS, ...m.ACCENT_OPTIONS, ...m.FEEDBACK_KINDS, ...m.FEEDBACK_STATUSES].map((o) => o.label).filter((s) => typeof s === 'string');
    assert.ok(labels.length > 6);
    for (const s of labels) assert.doesNotMatch(s, HANGUL, s);
  } finally { m.setLocale('ko'); }
  m.setLocale('ko');
  assert.ok(m.THEME_MODE_OPTIONS.some((o) => HANGUL.test(o.label)));
});

// ── Settings 본 화면(탭별) ──
const sUser = { id: 1, name: 'Mina', email: 'mina@example.test', role: 'member', features: { botPlatform: true }, orgRole: 'member' };
const sProps = (tab) => ({ user: sUser, serverUrl: 'https://example.test', prefs: {}, initialTab: tab, onClose() {}, onToast() {}, onPrefs() {}, onUser() {}, onSwitchAccount() {}, onAddAccount() {}, onLogout() {} });
const strip = (html) => html.replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ');
// 아직 core 도우미가 한국어로 돌려주는 글(core/botName.mjs 등 Phase 4.4 몫): 영어 화면에서도 남을 수 있어 목록으로 따로 둔다.
// '한국어'는 언어 이름(그 언어로 쓴 이름)이라 일부러 한글이고, defaultBotName 은 core/botName.mjs(Phase 4.4)가 한국어로 돌려줍니다.
const KNOWN_CORE_KO = ['한국어', 'Mina님의 봇'];

for (const tab of ['account', 'bot', 'appearance']) {
  test(`설정 ${tab} 탭: 영어로는 한글 없음, 한국어로는 그대로`, () => {
    const en = draw('en', m.Settings, sProps(tab));
    let text = strip(en);
    for (const k of KNOWN_CORE_KO) text = text.split(k).join(' ');
    noHangul(text, `settings ${tab} en`);
    const ko = draw('ko', m.Settings, sProps(tab));
    assert.match(ko, /[가-힣]/);
    if (tab === 'bot') {
      // 기본 플랫폼 줄은 봇 탭에서 빠졌어요(에이전트 연결 탭에서 정해요)
      assert.doesNotMatch(ko, /이 플랫폼으로 답해요/);
      assert.doesNotMatch(en, /your bot replies with this platform/);
      assert.match(en, /Safe run status/);
    }
    if (tab === 'account') assert.match(en, /Sign out|Log out|Account/i);
  });
}

const connData = { admin: true, server: { reachable: true, https: true }, providers: [], connections: [{ id: 'c1', provider: 'github', providerLabel: 'GitHub', label: 'octo', scope: 'user' }], identities: [] };
test('설정 › 서버 탭의 서버 연결·서비스 봇 내 계정 연결(자료 있음): 영어는 한글 없음', () => {
  const props = { conn: { data: connData, error: '', load() {} }, onToast() {} };
  assert.match(draw('ko', m.ServerConnSection, props), /<h3>서버 연결<\/h3>/);
  const en = draw('en', m.ServerConnSection, props);
  assert.match(en, /<h3>Server connections<\/h3>/);
  noHangul(strip(en), 'server connections en');
  assert.match(draw('ko', m.SvcAccounts, props), /내 연결/);
  const acc = draw('en', m.SvcAccounts, props);
  assert.match(acc, /My connections/);
  noHangul(strip(acc), 'account connections en');
});

test('AI 기본값 줄·프로필 창: 자료가 있는 줄이 영어로 그려짐', () => {
  const ai = { chat: 'claude', work: 'codex', rooms: [] };
  const en = draw('en', m.AiDefaultRows, { ai, tick: 0 });
  noHangul(strip(en), 'ai default rows en');
  const person = { id: 2, name: 'Joon', email: 'joon@example.test', role: 'member' };
  const prof = draw('en', m.ProfileDialog, { person, lines: [], presence: 'online', online: true, onClose() {}, onDm() {}, onEdit() {}, onReport() {}, canBlock: true });
  noHangul(strip(prof), 'profile en');
});

test('한국어 글이 옛 글과 같다: 관리자 안내(마침표)·시각(오전/오후)·보낸 시각 줄', () => {
  m.setLocale('ko');
  try {
    const out = renderToStaticMarkup(React.createElement(m.I18nProvider, { locale: 'ko' }, React.createElement(m.ConnectScreen, { serverUrl: 'https://example.test', tries: 4, onRetry() {}, onOtherAccount() {} })));
    assert.match(out, /4번 시도 · 마지막 (오전|오후) \d{1,2}:\d{2}:\d{2}/);
  } finally { m.setLocale('ko'); }
  const en = draw('en', m.ConnectScreen, { serverUrl: 'https://example.test', tries: 4, onRetry() {}, onOtherAccount() {} });
  assert.match(en, /(AM|PM)/);
  noHangul(en, 'connect en');
});

test('세션 전환 창: 영어로는 한글 없음', () => {
  const props = { tabs: [{ id: 't1', title: 'Work' }], active: 't1', anchor: null, lastRefresh: 0, onChoose() {}, onClose() {} };
  const en = draw('en', m.SessionSwitcher, props);
  noHangul(strip(en), 'session switcher en');
  assert.match(draw('ko', m.SessionSwitcher, props), /[가-힣]/);
});

test('서버에 닿지 않을 때: 회사 VPN 없이 인터넷 연결·서버 점검 두 까닭, 그림은 이 Mac — 서버(소유자 결정)', () => {
  for (const locale of ['ko', 'en']) {
    const html = draw(locale, m.ConnectScreen, { serverUrl: 'https://example.test', tries: 4, onRetry() {}, onOtherAccount() {} });
    assert.doesNotMatch(html, /VPN/i, locale);
    assert.equal((html.match(/<li>/g) || []).length, 2, `${locale}: 까닭 둘`);
    assert.equal((html.match(/class="au-nn"/g) || []).length, 2, `${locale}: 그림의 칸 둘(이 Mac · 서버)`);
    assert.doesNotMatch(html, /au-nn mid|class="hl"/);
  }
  assert.match(draw('ko', m.ConnectScreen, { serverUrl: 'https://example.test', tries: 1, onRetry() {}, onOtherAccount() {} }), /네트워크 연결을 확인해 주세요\./);
});

test('사용이 중지된 계정 오류 아래에만 [문의하기 ↗]: 공식 웹 페이지의 /support 를 openExternal 로(Mac·폰)', () => {
  const auth = fs.readFileSync(src('components/Auth.jsx'), 'utf8');
  assert.match(auth, /<Lines text=\{error\.message\} \/>\{error\.code === 'disabled' && <ContactLink \/>\}<\/Err>/);
  assert.match(auth, /function ContactLink\(\) \{[^]*?externalLinkProps\(PUBLIC_SITE_ORIGIN \+ SUPPORT_PATH, \(url\) => window\.room\.openExternal\(url\)\)[^]*?t\('auth\.login\.contact'\)/);
  assert.equal((auth.match(/<ContactLink \/>/g) || []).length, 1, '다른 오류에는 없음');
  const parts = fs.readFileSync(src('components/authParts.jsx'), 'utf8');
  assert.match(parts, /export const SUPPORT_PATH = '\/support';/);
  const site = fs.readFileSync(new URL('../../server/src/ohabout-site/routes.mjs', import.meta.url), 'utf8');
  assert.match(site, /\['support', '\/support'\]/, '공식 사이트의 문의하기 주소와 같음');
  const phone = fs.readFileSync(new URL('../../mobile/src/ui/Auth.jsx', import.meta.url), 'utf8');
  assert.match(phone, /setContactFor\(err\?\.code === 'disabled' \? errorText\(err\) : ''\)/);
  assert.match(phone, /\{contactFor && contactFor === problem \? <button type="button" className="m-link m-contact" onClick=\{\(\) => \{ haptic\('tap'\); window\.room\.openExternal\(PUBLIC_SITE_ORIGIN \+ SUPPORT_PATH\); \}\}>\{t\('auth\.login\.contact'\)\}/);
  m.setLocale('ko');
});

test('설정 › 계정 › 위험 영역: 카드 안 제목 없이 [계정 삭제] 단추가 먼저, 그 아래 작은 설명(폰은 삭제 줄 아래 설명)', () => {
  const ui = fs.readFileSync(src('dialogs/AccountDelete.jsx'), 'utf8');
  const card = ui.slice(ui.indexOf('<div className="set-group set-card account-delete">'), ui.indexOf('{open && <DeleteDialog'));
  assert.doesNotMatch(card, /<b>\{t\('account\.deletion\.card'\)\}<\/b>/, '카드 안 제목 없음');
  assert.ok(card.indexOf("t('account.deletion.card')") < card.indexOf("t('account.deletion.cardDesc1')"), '단추가 설명보다 먼저');
  assert.match(ui, /<h3>\{t\('account\.deletion\.danger'\)\}<\/h3>/, '위험 영역 제목은 그대로');
  const css = fs.readFileSync(src('accountDelete.css'), 'utf8');
  assert.match(css, /\.account-delete-text \.set-row-desc \{ margin: 0; font-size: var\(--fs-meta\); color: var\(--sub\); \}/);
  const me = fs.readFileSync(new URL('../../mobile/src/ui/Me.jsx', import.meta.url), 'utf8');
  assert.match(me, /<Section footer=\{t\('account\.deletion\.cardDesc1'\)\}><NavRow icon="Trash" tone="danger" title=\{t\('account\.deletion\.card'\)\} danger onClick=\{onDelete\} \/><\/Section>/);
});
