import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AGENT_NARROW } from '../src/lib/layout.js';

import { readKoSource } from './koSource.mjs';
const read = (p) => (p.endsWith('.jsx') ? readKoSource(new URL(p, import.meta.url), 'utf8') : readFileSync(new URL(p, import.meta.url), 'utf8'));

test('좁은 창: 본문(목록 칸 포함)이 640보다 좁은 창에서 목록을 접어 두고 겹쳐 열어요', () => {
  assert.equal(AGENT_NARROW, 640);
  const app = read('../src/App.jsx');
  assert.match(app, /winW - RAIL_W < AGENT_NARROW/);
  assert.match(app, /slotNarrow=\{agentNarrow\}/);
  const home = read('../src/components/Home.jsx');
  assert.match(home, /const narrow = inSlot \? !!slotNarrow : narrowSelf;/);
  assert.match(home, /else if \(!wasNarrow\.current && narrow\) setListOpenState\(false\)/);
});

test('서비스 봇 Codex 저장소 설정 확인: 전용 창, 늘 묻고 기억하지 않음(체크·계속 승인 없음, 답은 once/deny)', () => {
  const dlg = read('../src/dialogs/ApprovalDialog.jsx');
  const body = dlg.slice(dlg.indexOf('function SvcCodexConfigApproval'), dlg.indexOf('export default function ApprovalDialog'));
  assert.match(dlg, /req\.kind === 'svcCodexConfig'\) return <SvcCodexConfigApproval/);
  assert.match(body, /onAnswer\('once'\)/);
  assert.match(body, /onAnswer\('deny'\)/);
  assert.doesNotMatch(body, /RememberChoice|rule:|'room'/);
  assert.match(body, /항상 묻기 · 다시 묻지 않기는 없어요/);
});

test('Codex 저장소 설정 확인: 설정 파일의 핵심 줄만 짧게 뽑아 보여 줌', async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { configHighlights } = await import('../electron/serviceBots/execute.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'cfg-'));
  const f = join(dir, 'config.toml');
  await writeFile(f, 'model = "x"\nsandbox_mode = "danger-full-access"\n[mcp_servers.tool]\ncommand = "node"\nfoo = 1\n');
  assert.deepEqual(await configHighlights([f, join(dir, 'none.toml')]), ['sandbox_mode = "danger-full-access"', '[mcp_servers.tool]', 'command = "node"']);
  assert.deepEqual(await configHighlights([]), []);
  // command 줄에 섞인 비밀값은 그대로 보이지 않음
  const g = join(dir, 'secret.toml');
  const token = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
  await writeFile(g, `command = "env GITHUB_TOKEN=${token} node x.js"\n`);
  const [line] = await configHighlights([g]);
  assert.ok(line.startsWith('command'));
  assert.ok(!line.includes(token));
});

test('좁은 창에서 겹쳐 연 목록: Esc·포커스·뒤 화면 inert·접기 단추 자리', () => {
  const home = read('../src/components/Home.jsx');
  assert.match(home, /useEscape\(\(\) => setListOpen\(false\), narrow && listOpen\)/);
  // 목록 위 찾기 칸이 없어(찾기는 ⌘K, 2026-12-21) 열면 고른 줄, 없으면 첫 줄로 포커스
  assert.match(home, /if \(floating && !floatWas\.current\) focusList\(\)/);
  assert.match(home, /\(list\?\.querySelector\('\.solo-row\[aria-current="true"\]'\) \|\| list\?\.querySelector\('\[data-nav="row"\]'\)\)\?\.focus\(\);/);
  assert.match(home, /document\.querySelector\('\.app > \.list-toggle button'\)\?\.focus\(\)/);
  assert.match(read('../src/App.jsx'), /className="home-workarea" hidden=\{!\(agentShown \?\? homeShown\)\} inert=\{\(agentNarrow && homeListOpen\) \|\| undefined\}/);
  const css = read('../src/workspace-layout.css');
  assert.match(css, /list-slot\[data-float\]\) > \.list-toggle \{[^}]*z-index: 32/);
});
