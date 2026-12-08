// Fake intranet MCP server (scripts/sim/intranet-mcp.mjs) over stdio, with made-up pages only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const SERVER = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'sim', 'intranet-mcp.mjs');
let dir; let client;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sim-intranet-'));
  mkdirSync(join(dir, 'pages')); mkdirSync(join(dir, 'issues'));
  writeFileSync(join(dir, 'pages', 'onboarding.md'), '# Onboarding guide\nurl: https://wiki.acme.test/onboarding\n\nWelcome to Acme. See [Laptop setup](https://wiki.acme.test/laptop) first.\n');
  writeFileSync(join(dir, 'pages', 'laptop.md'), '# Laptop setup\nurl: https://wiki.acme.test/laptop\n\nInstall the VPN client.\n');
  writeFileSync(join(dir, 'pages', 'salaries.md'), '# Salary bands\nurl: https://wiki.acme.test/salaries\nlocked: true\n\nSecret numbers.\n');
  writeFileSync(join(dir, 'issues', 'ACME-1.md'), '# Fix VPN\n\nSee [guide](https://wiki.acme.test/laptop).\n');
  writeFileSync(join(dir, 'issues', 'ACME-2.md'), '# Locked issue\nlocked: true\n\nHidden issue body.\n');
  writeFileSync(join(dir, 'pages', 'hr.md'), '# HR policy\nurl: https://wiki.acme.test/hr\nlocked: true\n\nContains the word zebra inside.\n');
  writeFileSync(join(dir, 'secret.md'), '# Outside\n\nshould never be read\n');
  symlinkSync(join(dir, 'secret.md'), join(dir, 'pages', 'evil.md'));
  writeFileSync(join(dir, 'secret.md'), '# Outside\n\nshould never be read\n');
  client = new Client({ name: 't', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER, dir] }));
});
after(async () => { await client?.close(); rmSync(dir, { recursive: true, force: true }); });

const call = (name, args) => client.callTool({ name, arguments: args });
const text = (r) => r.content.map((c) => c.text).join('\n');

test('lists the three tools', async () => {
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, ['get_issue', 'get_page', 'search_pages']);
});

test('search_pages matches title/body case-insensitively, includes locked, empty query lists all', async () => {
  const hit = JSON.parse(text(await call('search_pages', { query: 'LAPTOP' })));
  assert.deepEqual(hit.map((p) => p.id).sort(), ['laptop', 'onboarding']);
  assert.deepEqual(hit.find((p) => p.id === 'laptop'), { id: 'laptop', title: 'Laptop setup', url: 'https://wiki.acme.test/laptop' });
  assert.equal(JSON.parse(text(await call('search_pages', { query: '' }))).filter((p) => p.id !== 'evil' && p.id !== 'hr').length, 3);
  assert.ok(JSON.parse(text(await call('search_pages', { query: 'salary' }))).some((p) => p.id === 'salaries'));
});

test('get_page by id and by url returns markdown with links', async () => {
  const a = await call('get_page', { id: 'onboarding' });
  assert.ok(!a.isError);
  assert.match(text(a), /\[Laptop setup\]\(https:\/\/wiki\.acme\.test\/laptop\)/);
  const b = await call('get_page', { url: 'https://wiki.acme.test/laptop' });
  assert.match(text(b), /Install the VPN client/);
});

test('locked page and unknown page are tool errors', async () => {
  const locked = await call('get_page', { id: 'salaries' });
  assert.equal(locked.isError, true);
  assert.equal(text(locked), '이 문서를 볼 권한이 없어요.');
  assert.ok(!text(locked).includes('Secret'));
  const unknown = await call('get_page', { id: 'nope' });
  assert.equal(unknown.isError, true);
  assert.equal(text(unknown), '문서를 찾지 못했어요.');
});

test('get_issue reads issues/<KEY>.md', async () => {
  const r = await call('get_issue', { key: 'ACME-1' });
  assert.match(text(r), /Fix VPN/);
  assert.match(text(r), /wiki\.acme\.test\/laptop/);
  assert.equal((await call('get_issue', { key: 'ACME-9' })).isError, true);
});

test('ids with separators or .. never read outside the folder', async () => {
  for (const id of ['../secret', '..', 'a/b', '/etc/passwd', 'a\\b', '../pages/laptop']) {
    const r = await call('get_page', { id });
    assert.equal(r.isError, true, id);
    assert.ok(!text(r).includes('should never be read'), id);
  }
  const k = await call('get_issue', { key: '../secret' });
  assert.equal(k.isError, true);
  assert.ok(!text(k).includes('should never be read'));
});

test('locked page by url is an error without the body', async () => {
  const r = await call('get_page', { url: 'https://wiki.acme.test/salaries' });
  assert.equal(r.isError, true);
  assert.equal(text(r), '이 문서를 볼 권한이 없어요.');
});

test('get_page with neither id nor url is an error', async () => {
  const r = await call('get_page', {});
  assert.equal(r.isError, true);
  assert.equal(text(r), '문서를 찾지 못했어요.');
});

test('locked issue gives the no-permission error', async () => {
  const r = await call('get_issue', { key: 'ACME-2' });
  assert.equal(r.isError, true);
  assert.equal(text(r), '이 문서를 볼 권한이 없어요.');
});

test('search does not match locked bodies but matches locked titles', async () => {
  assert.ok(!JSON.parse(text(await call('search_pages', { query: 'zebra' }))).some((p) => p.id === 'hr'));
  assert.ok(JSON.parse(text(await call('search_pages', { query: 'HR policy' }))).some((p) => p.id === 'hr'));
});

test('a symlink pointing outside the pages folder is never read', async () => {
  const r = await call('get_page', { id: 'evil' });
  assert.equal(r.isError, true);
  assert.ok(!text(r).includes('should never be read'));
});

test('importing the module does not start a server', async () => {
  const mod = await import('../scripts/sim/intranet-mcp.mjs');
  assert.equal(typeof mod.createServer, 'function');
});
