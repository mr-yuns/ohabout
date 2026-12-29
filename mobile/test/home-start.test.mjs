// 폰 켜기·처음 설정·홈·메모·찾기·알림의 전체 QA 고침(2026-12-22 QA, PA1·PA2·DP 번호).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createI18n } from '../../app/core/i18n/index.mjs';
import { holdLeave, leaveAsks, leaveSaved, leaveThen } from '../src/ui/leaveThen.js';
import { roomSwipe, taskSwipe } from '../src/ui/rowActions.js';
import { escGoesBack } from '../src/ui/backTargets.js';
import { load, memoryPrefs, phone, quietRoom } from './support/screen.mjs';
import { askNoticeFacts, askNoticeSum } from '../../app/src/lib/askNotice.js';

const { default: ListRoot } = await load('ui/ListRoot.jsx');
const { keepTasks } = await load('ui/HomeAi.jsx');
const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const ko = createI18n('ko').t; const en = createI18n('en').t;

test('PA2-14: 저장하지 않은 화면을 떠날 때 한 번 묻고, 가려진 화면·저장한 뒤에는 묻지 않아요', () => {
  const went = [];
  leaveThen(() => went.push('바로'));
  let top = true; let asked = null;
  const off = holdLeave({ on: () => top, ask: (go) => { asked = go; } });
  leaveThen(() => went.push('물음 뒤'));
  assert.deepEqual(went, ['바로'], '물어보는 동안은 떠나지 않음');
  asked();
  assert.deepEqual(went, ['바로', '물음 뒤']);
  top = false;
  assert.equal(leaveAsks(), false, '위에 다른 화면이 쌓였으면 그 화면의 뒤로는 막지 않음');
  top = true; leaveSaved();
  assert.equal(leaveAsks(), false);
  off();
  const me = src('ui/Me.jsx');
  assert.match(me, /<Page title=\{t\('settings\.nav\.account'\)\} onBack=\{onBack\} dirty=\{dirty\}/);
  assert.match(me, /<Page title=\{t\('settings\.bot\.cAlias'\)\} onBack=\{onBack\} dirty=\{!same\}/);
  assert.match(me, /leaveSaved\(\);\n\s+onBack\(\);/, '이름을 저장하고 돌아갈 때는 묻지 않음');
  assert.match(src('ui/MobileApp.jsx'), /const back = useCallback\(\(\) => leaveThen\(/);
  assert.match(src('ui/MobileApp.jsx'), /const showTab = useCallback\(\(tab\) => leaveThen\(/);
  assert.match(src('ui/Nav.jsx'), /const go = goes && !asks;\n\s+if \(asks\) onBack\(\);/, '왼쪽 가장자리 끌기도 제자리로 돌아온 뒤 물어요');
});

test('PA2-03: 밀기 칸의 글은 74px 칸에 들어가는 짧은 말(영어 12자, 한국어 6자 안)', () => {
  const me = { id: 1, isAdmin: true };
  const room = { id: 9, joined: true, unread: 3, canArchive: true };
  const tiles = [...roomSwipe(room, me).lead, ...roomSwipe(room, me).trail, ...roomSwipe({ ...room, muted: true }, me).trail, ...roomSwipe({ ...room, archived: true }, me).trail,
    ...taskSwipe({ key: 'a', ai: 'claude', name: 'x', unread: true }).lead, ...taskSwipe({ key: 'a', ai: 'claude', name: 'x' }).trail];
  assert.ok(tiles.length >= 6);
  for (const a of tiles) { assert.ok(en(a.label).length <= 12, en(a.label)); assert.ok(ko(a.label).length <= 6, ko(a.label)); }
});

test('시작 목록의 [동료 초대]는 다시 누르게 하지 않고 채널의 초대 시트를 바로 띄워요', () => {
  assert.match(src('ui/Home.jsx'), /c\.openRoom\(firstChannel\.id, \{ invite: true \}\)/);
  assert.match(src('ui/MobileApp.jsx'), /invite \? \{ invite: true \} : \{\}/);
  assert.match(src('ui/routes.jsx'), /openInvite=\{!!p\.invite\}/);
  assert.match(src('ui/RoomScreen.jsx'), /if \(openInvite && lead && !inviteAsked\.current\) \{ inviteAsked\.current = true; if \(joined && !archived\) \{ setInviteFirst\(true\); setDetailsOpen\(true\); \} \}/);
});

test('PA2-15: 채널이 없을 때 시작 목록에서 새 채널 화면으로 가면 까닭을 함께 알려요', () => {
  const home = src('ui/Home.jsx');
  assert.match(home, /const needChannel = \(\) => \{ c\.go\('groupPick'\); c\.toast\(t\('nav\.app\.channelFirst'\), 'info'\); \};/);
  assert.equal((home.match(/: needChannel\(\)\)?\]/g) || []).length, 2, '동료 초대·@로 봇 불러 보기');
});

test('PA2-16: 새 워크스페이스의 사람 찾기는 찾는 중·실패(다시 하기)·없음을 갈라 보여요', () => {
  const ws = src('ui/Workspace.jsx');
  assert.match(ws, /setFindFailed\(errorText\(e, t\('nav\.people\.loadFailed'\)\)\)/);
  assert.match(ws, /findFailed \? <ErrorLine text=\{findFailed\} onRetry=/);
  assert.match(ws, /t\('nav\.people\.noMatch', \{ q: memberQuery\.trim\(\) \}\) : t\('nav\.people\.none'\)/);
});

test('DP-23: 메모 줄은 누르면 바로 고치고, 링크 자리는 링크를 열고, 길게 누르면 시트', () => {
  const memo = src('ui/HomeMemo.jsx');
  assert.match(memo, /useLongPress\(\(\) => onMenu\(m\), \{ onTap: \(e\) => \{/);
  assert.match(memo, /if \(href\) window\.room\.openExternal\?\.\(href\);\n\s+else if \(m\.locked\) onMenu\(m\);\n\s+else onEdit\(m\);/);
  assert.match(memo, /<MemoRow key=\{m\.id\} m=\{m\} onEdit=\{startEdit\} onMenu=\{setSheet\} \/>/);
});

test('PA2-08·13: 다른 기기에서 지운 메모 안내는 글 한 줄, 그 아래 단추(글 끝에 단추가 끼지 않아요)', () => {
  const conflict = readFileSync(new URL('../../app/src/components/MemoConflict.jsx', import.meta.url), 'utf8');
  const gone = conflict.slice(conflict.indexOf('export function DeletedMemoDraft'));
  assert.match(gone, /className="memo-conflict" role="status">\n\s+<p>\{t\('chat\.memo\.deleted'\)\}<\/p>\n\s+<div className="memo-conflict-acts">/);
});

test('PA2-05: 찾기 거르기의 보낸 사람 칸도 누름 자리가 44(보이는 알약은 32 그대로)', () => {
  const css = src('ui/search.css');
  const line = css.split('\n').find((l) => l.startsWith('.room-find-filters > select {'));
  assert.match(line, /height: calc\(var\(--h-chip\) \+ 12px\)/);
  assert.match(line, /background-clip: padding-box/);
});

test('PA2-07: 붙인 키보드의 Esc 는 쌓인 화면을 하나 뒤로, 시트·찾기 덮개·글 칸이 있으면 그쪽이 먼저', () => {
  const key = (over = {}) => ({ key: 'Escape', defaultPrevented: false, isComposing: false, target: { tagName: 'BODY' }, ...over });
  const root = (modals = [], cancels = []) => ({ querySelectorAll: (q) => (q.includes('ms-cancel') ? cancels : modals) });
  const open = { closest: () => null };
  assert.equal(escGoesBack(key(), 2, root()), true);
  assert.equal(escGoesBack(key(), 1, root()), false, '탭 첫 화면에서는 아무 일 없음');
  assert.equal(escGoesBack(key({ defaultPrevented: true }), 2, root()), false);
  assert.equal(escGoesBack(key({ target: { tagName: 'TEXTAREA' } }), 2, root()), false);
  assert.equal(escGoesBack(key({ isComposing: true }), 2, root()), false);
  assert.equal(escGoesBack(key(), 2, root([open])), false);
  assert.equal(escGoesBack(key(), 2, root([{ closest: () => ({}) }])), true, '닫히는 중(inert)인 시트는 세지 않음');
  assert.equal(escGoesBack(key(), 2, root([], [open])), false);
  assert.match(src('ui/MobileApp.jsx'), /if \(escGoesBack\(e, stackRef\.current\.length, document\)\) \{ e\.preventDefault\(\); back\(\); \}/);
});

test('PA1-06: 실패 줄 앞의 ⓘ 는 글이 길어도 글과 같은 줄에서 시작해요', () => {
  assert.match(src('mobile.css'), /\.inline-error:has\(> svg:first-child\) \{ flex-wrap: nowrap; align-items: flex-start; \}/);
});

test('DP-22: 계정 삭제의 넘길 권한은 이 화면으로 돌아오거나 앱이 앞에 오면 저절로 다시 읽고, [다시 확인]이 보여요', () => {
  const me = src('ui/Me.jsx');
  const page = me.slice(me.indexOf('export function AccountDeletionPage'), me.indexOf('export function PasswordPage'));
  assert.match(page, /if \(wentAway\.current\) \{ wentAway\.current = false; again\.current\(\); \}/);
  assert.match(page, /room\.on\?\.\('foreground', front\);/);
  assert.match(page, /onClick=\{recheck\}[\s\S]{0,120}>\{t\('mobile\.me\.delCheckAgain'\)\}<\/Busy>/);
  assert.match(src('ui/routes.jsx'), /<AccountDeletionPage active=\{p\.active\}/);
  assert.doesNotMatch(ko('mobile.me.delHint') + en('mobile.me.delHint'), /당겨|pull/i);
});

test('DP-28·113: 최근 이모지는 왼쪽부터, 다이렉트 메시지 알림은 보낸 사람 이름을 한 번만', () => {
  assert.match(src('mobile.css'), /\n\.emoji-grid \{ display: grid; grid-template-columns: repeat\(auto-fill, minmax\(44px, 1fr\)\);/);
  const swift = readFileSync(new URL('../ios/App/NotificationService/NotificationService.swift', import.meta.url), 'utf8');
  assert.match(swift, /content\.subtitle = preview\.sender == content\.title \? "" : preview\.sender/);
});

test('PA2-04·DP-115: 큰 글자에서도 탭 막대·거르기 칩·배지가 잘리지 않아요(탭은 그림만, 칩은 높이 대신 최소 높이, 배지는 그림 기준)', () => {
  const css = src('mobile.css');
  assert.match(css, /\.tabbar \{ -webkit-text-size-adjust: 100%; \}/);
  const chip = /\n\.chat-chip \{([^}]*)\}/.exec(css)[1];
  assert.match(chip, /min-height: var\(--h-chip\);/);
  assert.doesNotMatch(chip, /[^-]height: var\(--h-chip\)/);
  assert.match(/\n\.icon-badge \{([^}]*)\}/.exec(css)[1], /top: calc\(50% - 21px\); right: calc\(50% - 23px\);/);
});

test('DP-21: 처음 설정의 [다음]·[시작하기]는 모든 단계에서 화면 아래에 붙어 있어요', () => {
  assert.match(src('ui/Setup.jsx'), /<div className="grow" \/>\n\s+<div className="m-foot">\n\s+<button type="button" className=\{`btn primary lg wide/);
  assert.match(src('ui/setupm.css'), /\.m-auth\.m-setup > \.m-foot \{ position: sticky; bottom: 0;/);
  assert.match(src('ui/setupm.css'), /html\.kb \.m-auth\.m-setup > \.m-foot \{ position: relative; \}/, '키보드가 올라오면 입력칸을 가리지 않음');
});

test('처음 설정: 설명 줄이 없는 단계도 제목 아래가 다른 단계만큼 떨어져 있어요', () => {
  const css = src('ui/setupm.css');
  assert.match(css, /\.m-setup h1:has\(\+ :not\(p\)\) \{ margin-bottom: 16px; \}/);
  assert.match(css, /\.m-setup h1 \+ \.m-grph \{ padding-top: 0; \}/, '첫 칸이 묶음 이름이면 제 위 여백을 더하지 않아요');
  assert.match(css, /\.m-avpick \{[^}]*margin: 0 0 24px;/);
});

test('DP-41·35: 알림 거르기는 칩 둘로 한 번에, 채널 목록 뼈대는 채널 줄처럼 둥근 네모', () => {
  const a = src('ui/Activity.jsx');
  assert.match(a, /aria-pressed=\{unreadOnly === only\} onClick=\{\(\) => \{ haptic\('select'\); setUnreadOnly\(only\); \}\}/);
  assert.doesNotMatch(a, /<Sheet/, '고를 것이 둘뿐이라 시트를 열지 않음');
  assert.match(src('ui/Chats.jsx'), /<Skeleton rows=\{8\} kind=\{kind === 'channel' \? 'channels' : 'rooms'\} \/>/);
  assert.match(src('mobile.css'), /\.skeleton\.channels \.sk-avatar \{ border-radius: var\(--r-xs\); \}/);
});

test('PA2-17: 서버가 옛 앱을 받지 않으면 연결이 끊긴 것처럼 말하지 않고 어디서 업데이트하는지 보여 줘요', () => {
  const s = src('bridge/session.js');
  assert.match(s, /if \(e\?\.code === 'update_required'\) return \{ status: 'offline', reason: 'update_required' \};/);
  assert.match(s, /if \(seen\.status === 'offline'\) \{ this\.conn\.configure\(\{ token: '' \}\); return seen; \}/);
  const m = src('ui/MobileApp.jsx');
  assert.match(m, /if \(outdated && \(phase === 'offline' [^\n]*\n\s+return <><UpdateNeed room=\{room\} onRecheck=\{phase === 'offline' \? boot : /);
  assert.match(m, /update_required: 'mobile\.app\.updateWhere'/);
});

const KIRO = { name: 'Kiro', maker: '', via: 'acp' };
test('폰의 묻기 화면은 손에 든 기기가 아닌 Mac 을 "이 Mac"이라고 부르지 않아요', () => {
  for (const [l, bad] of [['ko', /이 Mac/], ['en', /this Mac/]]) {
    const { t } = createI18n(l);
    const said = [t('ai.ask.cap'), askNoticeSum(t, KIRO), ...askNoticeFacts(t, { agent: KIRO, spaceId: null, phone: true, both: true }).flat(2)];
    for (const line of said) assert.doesNotMatch(line, bad, line);
  }
});

test('시작 목록: 이미 한 일은 "해 보기" 대신 체크로 보이고, 넷을 다 하면 사라져요(S2A-86)', async (t) => {
  for (const [locale, tryIt, doneWord] of [['ko', '해 보기', '끝냄'], ['en', 'Try it', 'Done']]) await t.test(locale, async (t2) => {
    const p = await phone(t2, locale);
    const mac = { sid: 'm1', device: 'MacBook', online: true };
    const room = quietRoom({ epoch: `start-${locale}`, user: { id: 7 }, prefs: memoryPrefs(), remote: { mac, macs: [mac], macGen: 1, picked: null, on() {}, off() {} } });
    keepTasks(room, 'm1', []);
    const went = [];
    const c = { room, user: { id: 7 }, me: { id: 7 }, spaces: [], space: null, org: null, conn: null, counts: {}, shared: { chatGroups: [] }, groupSel: {}, setGroupSel() {}, turn: { status: 'ready', list: {} }, listState: { loading: false }, go: (...x) => went.push(x), toast() {}, openRoom: (...x) => went.push(['room', ...x]), pullAll: async () => {} };
    const show = (rooms, alertTasks = []) => p.open(ListRoot, { c: { ...c, rooms, alertTasks } });
    const rows = () => p.all('.home-start-row').map((x) => (x.textContent.includes(tryIt) ? 0 : x.querySelector('.home-start-ok')?.getAttribute('aria-label') === doneWord ? 1 : '?'));
    const old = '2020-01-01T00:00:00.000Z';
    await show([]);
    assert.deepEqual(rows(), [0, 0, 0, 0], '아직 아무것도 안 함');
    const channel = { id: 9, title: '메모 앱', kind: 'feature', joined: true, memberCount: 1, last: { authorIsAi: true, at: old }, unread: 0 };
    await show([channel], [{ key: 'claude:a', ai: 'claude', name: 'README 요약', at: 1 }]);
    assert.deepEqual(rows(), [1, 1, 0, 1], '맡기기·채널·봇은 끝, 초대만 남음');
    await show([{ ...channel, last: { at: old } }], []);
    assert.deepEqual(rows(), [1, 1, 0, 1], '한 일은 봇 답이 마지막 글이 아니게 되어도 그대로');
    await show([{ ...channel, memberCount: 2 }], []);
    assert.deepEqual([rows(), p.all('.home-start').length], [[], 0]);
  });
});
