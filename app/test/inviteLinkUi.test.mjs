import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createI18n } from '../core/i18n/index.mjs';

const testDir = fileURLToPath(new URL('.', import.meta.url));
const workDir = mkdtempSync(join(testDir, '.tmp-invite-ui-'));
after(() => rmSync(workDir, { recursive: true, force: true }));

async function loadDialog(name) {
  const outfile = join(workDir, `${name}.mjs`);
  await build({
    entryPoints: [fileURLToPath(new URL(`../src/dialogs/${name}.jsx`, import.meta.url))],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    external: ['react', 'react-dom'],
    logLevel: 'silent',
    loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl' },
  });
  return import(pathToFileURL(outfile).href);
}

test('초대 화면에 기존 사람 검색과 이메일 지정 링크를 모두 여는 선택지가 있다', async () => {
  const { InviteDialog } = await loadDialog('RoomDialogs');
  const snap = { room: { id: 5, spaceId: 1, kind: 'discussion', historyVisible: true }, members: [] };
  const html = renderToStaticMarkup(createElement(InviteDialog, { snap, onClose() {} }));
  assert.match(html, /aria-label="사람 검색"/);
  assert.match(html, /aria-label="초대 방식"/);
  assert.match(html, /role="radio"[^>]*aria-checked="false"[^>]*>[^]*?초대 링크/);
});

test('쓸 수 있는 링크는 어디서 만들었든 복사하고 사용 중지한다(만든 창을 닫았거나 다른 기기에서 만든 것도)', async () => {
  const { InviteLinkList } = await loadDialog('InviteLinkForm');
  const expiresAt = '2099-12-04T00:00:00.000Z';
  const createdAt = '2099-11-27T00:00:00.000Z';
  const link = { role: 'QA', createdAt, expiresAt, revokedAt: null, acceptedAt: null, status: 'active' };
  const html = renderToStaticMarkup(createElement(InviteLinkList, {
    invites: [
      { ...link, id: 1, email: 'fresh@example.com' },
      { ...link, id: 2, email: 'existing@example.com' },
      { ...link, id: 3, email: 'accepted@example.com', acceptedAt: createdAt, status: 'accepted' },
      { ...link, id: 4, email: 'revoked@example.com', revokedAt: createdAt, status: 'revoked' },
      { ...link, id: 5, email: 'expired@example.com', status: 'expired' },
    ],
    onCopy() {},
    onRevoke() {},
  }));
  assert.match(html, /<time datetime="2099-12-04T00:00:00.000Z"/i);
  assert.match(html, /참여 완료/);
  assert.match(html, /사용 중지됨/);
  assert.doesNotMatch(html, /회수/); // 초대 링크는 화면·화면 읽기 이름 모두 '사용 중지'
  assert.match(html, /만료됨/);
  assert.deepEqual([...html.matchAll(/aria-label="([^"]+ 링크 복사)"/g)].map((match) => match[1]), ['fresh@example.com 링크 복사', 'existing@example.com 링크 복사']);
  assert.deepEqual([...html.matchAll(/aria-label="([^"]+ 링크 메뉴)"/g)].map((match) => match[1]), ['fresh@example.com 링크 메뉴', 'existing@example.com 링크 메뉴']); // 사용 중지는 ⋯ 안에(DM-134)
  assert.match(html, /QA · <time[^>]*title="2099년 12월 4일[^"]*"[^>]*>2099년 12월 4일까지<\/time>/);
});

test('참여하면서 함께 끝난 같은 사람의 링크는 따로 보이지 않고, 사람이 사용 중지한 것은 보인다', async () => {
  const { inviteRows } = await import('../src/lib/inviteLinks.js');
  const at = '2026-12-01T00:00:00.000Z';
  const link = (id, email, extra) => ({ id, email, role: '', createdAt: at, expiresAt: '2099-12-08T00:00:00.000Z', revokedAt: null, acceptedAt: null, status: 'active', ...extra });
  const rows = inviteRows([
    link(5, 'guest@example.com', { revokedAt: '2026-12-03T00:00:00.000Z', status: 'revoked' }), // 내보내면서 끝난 것
    link(4, 'other@example.com', { revokedAt: '2026-12-02T00:00:00.000Z', status: 'revoked' }), // 같은 때에 끝났지만 다른 사람
    link(3, 'guest@example.com', { acceptedAt: '2026-12-02T00:00:00.000Z', status: 'accepted' }),
    link(2, 'guest@example.com', { revokedAt: '2026-12-02T00:00:00.000Z', status: 'revoked' }),
  ]);
  assert.deepEqual(rows.map((r) => [r.id, r.status]), [[5, 'revoked'], [4, 'revoked'], [3, 'accepted']]);
  // 관리자가 아닌 사람: 다른 사람의 링크로 참여하면 내가 만든 것이 모두 참여 완료로 와요 → 한 줄
  const mine = (id, at2) => link(id, 'guest@example.com', { acceptedAt: at2, status: 'accepted' });
  assert.deepEqual(inviteRows([mine(9, '2026-12-05T00:00:00.000Z'), mine(8, '2026-12-02T00:00:00.000Z'), mine(7, '2026-12-02T00:00:00.000Z')]).map((r) => r.id), [9, 8]);
});

test('화면을 연 채 유효 기간이 지나면 그 링크는 복사하거나 사용 중지할 수 없다', async () => {
  const { InviteLinkList } = await loadDialog('InviteLinkForm');
  const expiresAt = '2026-12-04T00:00:00.000Z';
  const html = renderToStaticMarkup(createElement(InviteLinkList, {
    now: Date.parse(expiresAt),
    invites: [{
      id: 7, email: 'pending@example.com', role: '', createdAt: '2026-11-27T00:00:00.000Z',
      expiresAt, revokedAt: null, acceptedAt: null, status: 'active',
    }],
    onCopy() {},
    onRevoke() {},
  }));
  assert.match(html, /만료됨/);
  assert.doesNotMatch(html, /<button/);
});

test('초대할 사람은 새 채널 창과 같은 고르기 칸에서 여러 명을 골라요. 역할 칸은 고른 사람 줄에, [N명 초대]는 창 아래에 하나', () => {
  const src = readFileSync(new URL('../src/dialogs/RoomDialogs.jsx', import.meta.url), 'utf8');
  const dlg = src.slice(src.indexOf('export function InviteDialog'), src.indexOf('export function ArtifactDialog'));
  assert.match(dlg, /<PeoplePicker autoFocus mode="multi" /);
  assert.match(dlg, /<ul className="room-invitees"/);
  assert.equal((dlg.match(/<RoleField /g) || []).length, 1);
  assert.equal((dlg.match(/<BusyButton /g) || []).length, 1);
  assert.match(dlg, /inside=\{isIn\} checking=\{pending\}/); // 이미 있는 사람은 맨 아래로 접음(DM-110)
});

test('초대 창: 부를 수 있는 사람이 먼저, 이미 있는 사람은 맨 아래로 접고, 모두 있으면 초대 링크로 안내해요(DM-110)', async (t) => {
  const { act } = await import('react');
  const { mountMini } = await import('./support/miniDom.mjs');
  const { InviteDialog } = await loadDialog('RoomDialogs');
  const people = (...names) => names.map((name, i) => ({ id: i + 1, name, email: `${name}@example.com` }));
  for (const [users, check] of [
    [people('가람', '나래', '다온'), (text) => { assert.match(text, /다온/); assert.doesNotMatch(text, /나래@/); assert.match(text, /참여 중 2명/); assert.doesNotMatch(text, /모두 있어요/); }],
    [people('가람', '나래'), (text) => { assert.match(text, /워크스페이스 사람이 모두 있어요/); assert.match(text, /참여 중 2명/); assert.doesNotMatch(text, /가람@/); }],
  ]) {
    await t.test(`${users.length}명`, async (sub) => {
      globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);
      globalThis.cancelAnimationFrame ??= clearTimeout;
      const ui = await mountMini(sub, act);
      ui.view.room = { api: async () => ({ users }) };
      await ui.render(createElement(InviteDialog, { snap: { room: { id: 5, spaceId: 1, kind: 'discussion', historyVisible: true }, members: [{ userId: 1 }, { userId: 2 }] }, onClose() {} }));
      await act(async () => { await new Promise((r) => setTimeout(r, 260)); });
      check(ui.doc.body.textContent);
    });
  }
});

test('초대 링크는 Mac·폰·오류 글 어디서나 "사용 중지"라고 말하고, 공개로 바꾸는 물음은 두 경우의 말이 같다', () => {
  const { t } = createI18n('ko');
  assert.equal(t('chat.invite.status.revoked'), '사용 중지됨');
  assert.equal(t('chat.invite.revokeLink'), '사용 중지');
  assert.equal(t('chat.invite.revokeAsk').split('\n')[0], '이 초대 링크를 사용 중지할까요?');
  assert.equal(t('mobile.invite.revokeAsk'), '이 초대 링크를 사용 중지할까요?');
  const said = [t('chat.invite.revokeAria', { email: 'a@example.com' }), t('chat.invite.tooMany', { n: 50 }), t('chat.invite.revokeFail'), t('mobile.invite.noRevokeRight'), t('errors.too_many_invite_links', { activeInviteLinkLimit: 50 })];
  for (const text of said) { assert.match(text, /사용 중지/); assert.doesNotMatch(text, /회수/); }
  // 폰 목록의 그림 단추도 누구의 링크인지 읽어 줘요(Mac 과 같은 이름)
  const phone = readFileSync(new URL('../../mobile/src/ui/RoomInvite.jsx', import.meta.url), 'utf8');
  for (const label of ["t('chat.invite.revokeAria', { email: inviteTo(t, invite) })", "t(canShare ? 'chat.invite.shareAria' : 'chat.invite.copyAria', { email: inviteTo(t, invite) })"]) assert.ok(phone.includes(`label={${label}}`), label);
  assert.equal(t('room.dlg.visPublicAskBody', { history: true }), '워크스페이스 누구나 참여해 이전 메시지까지 볼 수 있어요.');
  assert.equal(t('room.dlg.visPublicAskBody', { history: false }), '워크스페이스 누구나 참여해 새 메시지를 볼 수 있어요.');
});

test('[링크 복사]를 빠르게 두 번 누르거나 다른 줄을 함께 눌러도 링크는 하나만 만들고, 사용 중지 확인은 위험한 일의 색', async (t) => {
  const { default: InviteLinkForm } = await loadDialog('InviteLinkForm');
  const { default: React, act } = await import('react');
  const { mountMini } = await import('./support/miniDom.mjs');
  const frames = { raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame }; // 움직임은 그리지 않아요
  Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame() {} });
  t.after(() => Object.assign(globalThis, { requestAnimationFrame: frames.raf, cancelAnimationFrame: frames.caf }));
  const { container, render, view } = await mountMini(t, act);
  const link = (id, email) => ({ id, email, role: '', createdAt: '2026-11-27T00:00:00.000Z', expiresAt: '2099-12-04T00:00:00.000Z', revokedAt: null, acceptedAt: null, status: 'active', canReissue: true });
  let made = 0;
  let answer = null;
  Object.assign(view, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), room: { onEvent: () => () => {}, api: async (method, path, body) => {
    if (method === 'GET') return { invites: [link(1, 'a@example.com'), link(2, 'b@example.com')] };
    made += 1;
    await new Promise((r) => { answer = r; });
    return { invite: link(100 + made, body.email), token: 'T'.repeat(43) };
  } } });
  await render(React.createElement(InviteLinkForm, { roomId: 5, active: true, owner: 'A' }));
  const click = (label) => { const b = container.querySelectorAll('button').find((x) => x.getAttribute('aria-label') === label); b[Object.keys(b).find((k) => k.startsWith('__reactProps$'))].onClick({ preventDefault() {} }); };
  await act(async () => { click('a@example.com 링크 복사'); click('a@example.com 링크 복사'); click('b@example.com 링크 복사'); });
  await act(async () => { answer(); await new Promise((r) => setTimeout(r, 20)); });
  assert.equal(made, 1);
  assert.match(readFileSync(new URL('../src/dialogs/InviteLinkForm.jsx', import.meta.url), 'utf8'), /confirmLabel=\{t\('chat\.invite\.revokeLink'\)\} danger /);
  const phone = readFileSync(new URL('../../mobile/src/ui/RoomInvite.jsx', import.meta.url), 'utf8');
  for (const work of ['await once(0, async (api) => {', 'const share = (row) => once(row.id, ', 'const revoke = (row) => once(row.id, ']) assert.ok(phone.includes(work), work);
});

test('Mac 초대 창: 채널 이름을 받은 뒤에 띄워 줄이 끼어들지 않고, 이름은 글자로만, 쓸 수 없는 링크면 까닭만', async () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const modal = app.slice(app.indexOf('{invitePending && inviteTitle !== null'), app.indexOf('</Modal>', app.indexOf('{invitePending && inviteTitle !== null')));
  assert.match(modal, /\{inviteTitle && !inviteError\?\.over && !inviteError\?\.account \? <p className="invite-room"># \{inviteTitle\}<\/p> : null\}/);
  assert.ok(modal.includes("desc={inviteError || inviteTitle ? undefined : tNow('nav.app.inviteDesc')}") && modal.indexOf('invite-room') < modal.indexOf('<p className="hint">'), '폰과 같은 차례: 이름 → 안내 한 줄');
  assert.doesNotMatch(app, /dangerouslySetInnerHTML[^\n]*inviteTitle/);
  assert.match(app, /\}, \[config\.windowRoomId, invitePending, inviteNo, userId\]\);/, '새로 받은 링크·바꾼 계정이면 다시 물음');
  const body = app.slice(app.indexOf('    let alive = true;\n    const show = (title)'), app.indexOf('  }, [config.windowRoomId, invitePending, inviteNo, userId]);'));
  const tick = () => new Promise((r) => setImmediate(r));
  const open = () => { // 그 자리의 코드를 그대로 돌려 봐요
    const o = { shown: [] }, answer = new Promise((yes, no) => { o.name = yes; o.fail = no; });
    o.close = new Function('window', 'setInviteTitle', 'setTimeout', 'clearTimeout', body)({ room: { inviteTitle: () => answer } }, (x) => o.shown.push(x), (fn, ms, ...args) => { o.ms = ms; o.late = () => { if (!o.off) fn(...args); }; return 1; }, () => { o.off = true; });
    return o;
  };
  const quick = open(); quick.name('출시 준비'); await tick(); quick.late();
  assert.deepEqual([quick.shown, quick.ms], [['출시 준비'], 800]);
  const slow = open(); slow.late(); slow.name('출시 준비'); await tick();
  assert.deepEqual(slow.shown, [''], '이름 없이 뜬 뒤에는 늦게 온 이름을 넣지 않음(단추가 움직이지 않게)');
  const failed = open(); failed.fail(new Error('끊김')); await tick(); failed.late();
  assert.deepEqual(failed.shown, ['']);
  const closed = open(); closed.close(); closed.name('출시 준비'); await tick(); closed.late();
  assert.deepEqual(closed.shown, []);
});
