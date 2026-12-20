import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { workspaceToolDiff } from '../src/lib/workspaceToolDiff.js';

const connected = ['claude', 'codex', 'kiro'].map((id) => ({ id, connected: true }));
const api = {
  aiTools: async () => ({
    claude: { plugins: ['Docs', 'Docs'], lastRun: { plugins: ['secret'] }, mcpServers: [{ name: 'configured', url: 'secret' }] },
    codex: { plugins: ['docs'], mcpServers: [{ name: 'live', scope: 'secret' }] },
  }),
  aiCommands: async (_, id) => [
    { group: 'skill', kind: id === 'claude' ? 'command' : 'skill', name: 'review', path: '/secret' },
    { group: 'skill', name: id + '-tool' },
    { group: 'command', kind: 'command', name: 'secret' },
    { group: 'mcp', kind: 'command', name: 'secret' },
    { kind: 'server', name: 'live', status: id === 'codex' ? 'ready' : 'connected' },
    { kind: 'server', name: 'unavailable', status: 'needs-auth' },
  ],
};

test('only names from matching sources are compared, with live MCP separate from configuration', async () => {
  const d = await workspaceToolDiff(api, 1, connected, 'claude', 'codex');
  assert.deepEqual(d.skills, { comparable: true, from: ['claude-tool'], to: ['codex-tool'], shared: ['review'] });
  assert.deepEqual(d.plugins, { comparable: true, from: ['Docs'], to: ['docs'], shared: [] });
  assert.deepEqual(d.mcp.shared, ['live']);
  assert.deepEqual(d.mcp.unverifiedFrom, ['unavailable', 'configured']);
  assert.deepEqual(d.mcp.unverifiedTo, ['unavailable']);
  assert.doesNotMatch(JSON.stringify(d), /secret/);
});

test('unsupported, disconnected, empty, failed and delayed inventories stay unknown', async () => {
  const calls = [];
  const local = {
    aiCommands: (room, id) => { calls.push([room, id]); return api.aiCommands(room, id); },
    aiTools: () => { throw new Error('secret'); },
  };
  const d = await workspaceToolDiff(local, 7, connected, 'claude', 'kiro');
  assert.deepEqual(calls, [[7, 'claude']]);
  assert.equal(d.skills.comparable, false);
  assert.deepEqual(d.skills.to, []);
  assert.equal(d.plugins.comparable, false);
  const empty = await workspaceToolDiff(local, 7, [], 'codex', 'claude');
  assert.deepEqual(calls, [[7, 'claude']]);
  assert.deepEqual(empty.skills.from, []);
  const delayed = await workspaceToolDiff({ ...api, aiCommands: (_, id) => id === 'codex' ? [] : new Promise(() => {}) }, 7, connected, 'claude', 'codex', 5);
  assert.equal(delayed.skills.comparable, false);
  assert.equal(delayed.plugins.comparable, true);
});

test('Mac chooser requests a preview before switching and renders both choices, including when unknown', async () => {
  const dir = mkdtempSync(fileURLToPath(new URL('./.tmp-switch-', import.meta.url)));
  try {
    const outfile = dir + '/preview.mjs';
    await build({ entryPoints: [fileURLToPath(new URL('../src/components/WorkspacePlatform.jsx', import.meta.url))], outfile,
      bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
    const { workspacePlatform, SwitchDialog } = await import(pathToFileURL(outfile).href);
    const requested = [];
    const ws = { has: true, platforms: connected, platform: 'claude' };
    const picker = workspacePlatform({ ws, roomId: 1, preview: { request: (id) => requested.push(id) } });
    assert.equal(picker.onPick('codex'), false);
    assert.deepEqual(requested, ['codex']);
    const render = (diff, blocked = false) => renderToStaticMarkup(React.createElement(SwitchDialog, { from: 'claude', to: 'codex', diff, blocked }));
    const diff = await workspaceToolDiff(api, 1, connected, 'claude', 'codex');
    const html = render(diff);
    assert.match(html, /Claude Code 유지/);
    assert.match(html, /Codex로 전환/);
    assert.match(html, /Claude Code 목록에만 있음/);
    assert.match(html, /codex-tool/);
    assert.doesNotMatch(html, /secret|workspace\.switchTools|main\.aiCommands|disabled=/);
    assert.match(render(null), /disabled=/);
    assert.match(render(diff, true), /disabled=/);
    const unknown = render(await workspaceToolDiff(api, 1, [], 'claude', 'codex'));
    assert.match(unknown, /두 플랫폼 모두 미확인/);
    assert.doesNotMatch(unknown, /목록에만 있음|disabled=/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
