import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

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

test('목록에서 활성 링크는 회수할 수 있고 현재 창에서 발급한 링크만 복사한다', async () => {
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
    issued: new Map([[1, 'test-fixture-not-a-real-token'], [3, 'accepted-fixture-not-a-real-token']]),
    onCopy() {},
    onRevoke() {},
  }));
  assert.match(html, /<time datetime="2099-12-04T00:00:00.000Z"/i);
  assert.match(html, /참여 완료/);
  assert.match(html, /회수됨/);
  assert.match(html, /만료됨/);
  assert.deepEqual([...html.matchAll(/aria-label="([^"]+ 링크 복사)"/g)].map((match) => match[1]), ['fresh@example.com 링크 복사']);
  assert.deepEqual([...html.matchAll(/aria-label="([^"]+ 링크 회수)"/g)].map((match) => match[1]), ['fresh@example.com 링크 회수', 'existing@example.com 링크 회수']);
  assert.doesNotMatch(html, /not-a-real-token/);
});

test('화면을 연 채 유효 기간이 지나면 이전에 발급한 링크도 복사하거나 회수할 수 없다', async () => {
  const { InviteLinkList } = await loadDialog('InviteLinkForm');
  const expiresAt = '2026-12-04T00:00:00.000Z';
  const html = renderToStaticMarkup(createElement(InviteLinkList, {
    now: Date.parse(expiresAt),
    invites: [{
      id: 7, email: 'pending@example.com', role: '', createdAt: '2026-11-27T00:00:00.000Z',
      expiresAt, revokedAt: null, acceptedAt: null, status: 'active',
    }],
    issued: new Map([[7, 'expired-fixture-not-a-real-token']]),
    onCopy() {},
    onRevoke() {},
  }));
  assert.match(html, /만료됨/);
  assert.doesNotMatch(html, /<button|expired-fixture/);
});

test('r3: 초대할 사람은 줄을 골라요. 역할 칸과 [사람 초대]는 목록 아래 하나씩(줄마다 두지 않음)', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../src/dialogs/RoomDialogs.jsx', import.meta.url), 'utf8');
  const dlg = src.slice(src.indexOf('export function InviteDialog'), src.indexOf('export function ArtifactDialog'));
  assert.match(dlg, /<UserSearch autoFocus spaceId=\{snap\.room\.spaceId\} picked=\{picked\?\.id \?\? null\} onPick=\{pick\} onUsers=\{checkUsers\} canPick=/);
  assert.equal((dlg.match(/<RoleField /g) || []).length, 1);
  assert.equal((dlg.match(/<BusyButton /g) || []).length, 1);
  assert.match(dlg, /\{picked && \(\n\s*<div className="invite-pick-foot">/);
  assert.match(src, /<button type="button" className="user-pick" aria-pressed=\{picked === u\.id\} onClick=\{\(\) => onPick\(u\)\}>/);
});
