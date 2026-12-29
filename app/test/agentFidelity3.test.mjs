import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { readKoSource } from './koSource.mjs';
const read = (p) => (p.endsWith('.jsx') ? readKoSource(new URL(p, import.meta.url), 'utf8') : readFileSync(new URL(p, import.meta.url), 'utf8'));

test('자리가 없어 저절로 접힌 목록: 에이전트 목록도 채널 목록과 같은 판단(App sideTight·floating)으로 접고 겹쳐 열어요', () => {
  const app = read('../src/App.jsx');
  assert.match(app, /const agentNarrow = !config\.windowRoomId && list === 'agent' && \(sideTight \|\| floating\);/);
  assert.match(app, /slotNarrow=\{agentNarrow\} listFloat=\{floating\} onListFloat=\{setListFloat\}/);
  const home = read('../src/components/Home.jsx');
  assert.match(home, /const narrow = inSlot \? !!slotNarrow : narrowSelf;\n\s+const listOpen = inSlot && narrow \? listFloat : ownOpen;/);
  assert.match(home, /else if \(!wasNarrow\.current && narrow\) setListOpenState\(false\)/);
});

test('서비스 봇 Codex 저장소 설정 확인: 전용 창, 늘 묻고 기억하지 않음(체크·계속 승인 없음, 답은 once/deny)', () => {
  const dlg = read('../src/dialogs/ApprovalDialog.jsx');
  const body = dlg.slice(dlg.indexOf('function SvcCodexConfigApproval'), dlg.indexOf('export default function ApprovalDialog'));
  assert.match(dlg, /req\.kind === 'svcCodexConfig'\) return <SvcCodexConfigApproval/);
  assert.match(body, /onAnswer\('once'\)/);
  assert.match(body, /onAnswer\('deny'\)/);
  assert.doesNotMatch(body, /RememberChoice|rule:|'room'/);
  assert.match(body, /항상 물어요/);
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
  const app = read('../src/App.jsx');
  assert.match(app, /useEscape\(\(\) => setListFloat\(false\), floating\);/);
  assert.match(home, /useEscape\(\(\) => setListOpen\(false\), !inSlot && narrow && listOpen\)/); // 별도 창
  // 목록 위 찾기 칸이 없어(찾기는 ⌘K, 2026-12-21) 열면 고른 줄, 없으면 첫 줄로 포커스
  assert.match(home, /if \(floating && !floatWas\.current\) focusList\(\)/);
  assert.match(home, /\(list\?\.querySelector\('\.solo-row\[aria-current="true"\]'\) \|\| list\?\.querySelector\('\[data-nav="row"\]'\)\)\?\.focus\(\);/);
  assert.match(app, /const at = floating \? '\.app > \.sidebar\[data-float\]' : '\.app > \.list-toggle button';/);
  assert.match(app, /querySelector\('\.room-row\.active, \.solo-row\[aria-current="true"\], \.svc-row\[aria-current="true"\]'\) \|\| el\?\.querySelector\('\.room-row, \[data-nav="row"\], \.svc-row'\);\n\s*const first = row\(\) \|\| el\?\.querySelector\('button'\);\n\s*first\?\.focus/);
  assert.match(app, /className="home-workarea" hidden=\{!\(agentShown \?\? homeShown\)\} inert=\{floating \|\| undefined\}/);
  assert.match(app, /<ChatDesk behind=\{floating\}/);
  const css = read('../src/workspace-layout.css');
  assert.match(css, /\.app > \.sidebar\[data-float\] ~ \.list-toggle \{ z-index: 33; \}/);
  assert.match(css, /\.app > \.sidebar\[data-float\] \{[^}]*z-index: 32;/);
  // 뒤를 어둡게 하지 않고 그림자만으로 뜸. 바탕은 불투명한 흰색(카드 색)
  assert.match(css, /\.app > \.sidebar\[data-float\] \{[^}]*background: var\(--surface\);[^}]*box-shadow: var\(--shadow-pop\);/);
  assert.match(css, /\.app > \.list-scrim \{ position: absolute; z-index: 31; inset: [^;}]*; \}/);
  assert.match(read('../src/home.css'), /\.solo-body\.narrow \.solo-list \{[^}]*background: var\(--surface\);/);
  assert.doesNotMatch(read('../src/home.css').match(/\.solo-scrim \{[^}]*\}/)[0], /background/);
});
