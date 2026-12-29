// 에이전트 대화 표시를 플랫폼 앱 수준으로: 정확한 diff·결과 이미지·명령 종료 코드·생각 제목·ACP 세부·폴더 밖 파일·링크(순수 함수와 실제 ACP 모양)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, utimesSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';

// 작은 진짜 PNG(그림 판정을 지나게)
function png(w = 4, h = 3) {
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const body = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(body) >>> 0); return Buffer.concat([len, body, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 120);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const store = mkdtempSync(join(tmpdir(), 'ai-store-'));
const { configureAiStore, setAiStoreScope, aiStoreDir, keepImage, keepImageFile, keepText, readImage, readText, pruneAiStore } = await import('../electron/ai/aiStore.mjs');
configureAiStore(store);

test('줄 단위 diff: 바뀐 줄만 +/−, 앞뒤 3줄, 건너뛴 곳은 묶음, 파일 전체면 줄 번호 머리', async () => {
  const { lineDiff, diffBlock, diffStats, patchText, stripAnsi } = await import('../electron/ai/feed.mjs');
  const a = Array.from({ length: 12 }, (_, i) => `l${i + 1}`).join('\n');
  const b = a.replace('l3', 'X').replace('l12', 'Y');
  assert.equal(lineDiff(a, b, { numbers: true }), '@@ -1,6 +1,6 @@\n l1\n l2\n-l3\n+X\n l4\n l5\n l6\n@@ -9,4 +9,4 @@\n l9\n l10\n l11\n-l12\n+Y');
  assert.equal(lineDiff(a, b), ' l1\n l2\n-l3\n+X\n l4\n l5\n l6\n@@\n l9\n l10\n l11\n-l12\n+Y', '조각만 견주면 번호 없이 건너뛴 곳에만 @@');
  assert.equal(lineDiff('', 'x\ny', { numbers: true }), '@@ -0,0 +1,2 @@\n+x\n+y');
  assert.equal(diffBlock('same', 'same'), '');
  assert.equal(lineDiff('a\nb', 'a\nc', { numbers: true, startOld: 40, startNew: 40 }), '@@ -40,2 +40,2 @@\n a\n-b\n+c');
  // 아주 긴 글은 공통 부분열을 구하지 않고 통째로(앞뒤 같은 줄은 그대로 뗌)
  const big = Array.from({ length: 3000 }, (_, i) => `a${i}`).join('\n');
  const big2 = Array.from({ length: 3000 }, (_, i) => `b${i}`).join('\n');
  assert.equal(diffStats(lineDiff(big, big2)).removed, 3000);
  // 묶음 안의 "---" 줄(마크다운 구분선을 지운 줄)은 머리줄이 아님
  assert.deepEqual([diffStats('@@ -1,2 +1,1 @@\n----\n x').removed, diffStats('----\n+x').removed], [1, 1]);
  assert.deepEqual(diffStats('diff --git a/x b/x\nindex 1a2b..3c4d 100644\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-x\n+y'), { added: 1, removed: 1, diff: '@@ -1 +1 @@\n-x\n+y' });
  assert.equal(patchText([{ oldStart: 3, oldLines: 2, newStart: 3, newLines: 2, lines: [' a', '-b', '+c', '\\ No newline at end of file'] }]), '@@ -3,2 +3,2 @@\n a\n-b\n+c');
  assert.equal(patchText([{ lines: ['x'] }]), '');
  assert.equal(stripAnsi('\u001b[31mFAIL\u001b[0m \u001b]8;;http://x\u0007link\u001b]8;;\u0007'), 'FAIL link');
});

test('도구 칸: 다룬 파일·주소, 결과 이미지·종료 코드·시간, 잘린 출력은 전체를 보관', async () => {
  configureAiStore(store);
  const { liveFeed, OUTPUT_HEAD, OUTPUT_TAIL } = await import('../electron/ai/feed.mjs');
  const f = liveFeed(null);
  f.tool('t1', { tool: 'Read', label: '파일 읽기', target: 'a.png', group: 'read', path: '/w/a.png', line: 3 });
  f.tool('t2', { tool: 'WebFetch', group: 'web', url: 'https://example.com/x' });
  f.tool('t3', { tool: 'Bash', group: 'command', path: 'relative/no.txt' });
  const img = keepImage(png());
  const big = `\u001b[32m${'x'.repeat(OUTPUT_HEAD + OUTPUT_TAIL + 10)}\u001b[0m`;
  f.toolDone('t1', { images: [img, img, { ref: '../evil.png' }] });
  f.toolDone('t3', { status: 'error', output: big, exit: 2, ms: 3210 });
  const [a, b, c] = f.parts();
  assert.deepEqual([a.path, a.line, a.images], ['/w/a.png', 3, [img]]);
  assert.equal(b.url, 'https://example.com/x');
  assert.equal(c.path, undefined, '상대 경로는 싣지 않음');
  assert.deepEqual([c.exit, c.ms], [2, 3210]);
  assert.ok(!c.output.includes('\u001b'));
  assert.equal(readText(c.full).length, OUTPUT_HEAD + OUTPUT_TAIL + 10);
});

test('Claude: structuredPatch 로 diff 를 바꾸고, 결과 이미지를 달고, 실패 글의 종료 코드와 실패한 고침의 까닭', async () => {
  configureAiStore(store);
  const { liveFeed } = await import('../electron/ai/feed.mjs');
  const { showTool, finishTool, editDiff } = await import('../electron/ai/claude.mjs');
  const f = liveFeed(null);
  showTool(f, 'e1', 'Edit', { file_path: '/w/a.js', old_string: 'a\nb', new_string: 'a\nc' }, false, []);
  assert.equal(f.parts()[0].diff, ' a\n-b\n+c');
  finishTool(f, { tool_use_id: 'e1', content: 'ok' }, { filePath: '/w/a.js', structuredPatch: [{ oldStart: 10, oldLines: 2, newStart: 10, newLines: 2, lines: [' a', '-b', '+c'] }] }, { status: 'done' });
  assert.equal(f.parts()[0].diff, '@@ -10,2 +10,2 @@\n a\n-b\n+c');
  // 다른 파일의 결과는 쓰지 않음
  showTool(f, 'e2', 'Edit', { file_path: '/w/b.js', old_string: 'x', new_string: 'y' }, false, []);
  finishTool(f, { tool_use_id: 'e2', is_error: true, content: '<tool_use_error>String to replace not found</tool_use_error>' }, { filePath: '/w/other.js', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-q', '+r'] }] }, { status: 'error' });
  assert.deepEqual([f.parts()[1].diff, f.parts()[1].output], ['-x\n+y', 'String to replace not found']);
  showTool(f, 'r1', 'Read', { file_path: '/tmp/shot.png' }, false, []);
  finishTool(f, { tool_use_id: 'r1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png().toString('base64') } }] }, null, { status: 'done' });
  assert.equal(f.parts()[2].images.length, 1);
  assert.equal(f.parts()[2].path, '/tmp/shot.png');
  showTool(f, 'b1', 'Bash', { command: 'npm test' }, false, []);
  finishTool(f, { tool_use_id: 'b1', is_error: true, content: 'Exit code 1\nFAIL' }, { stdout: '', stderr: 'FAIL', interrupted: false }, { status: 'error', ms: 1500 });
  assert.deepEqual([f.parts()[3].exit, f.parts()[3].ms], [1, 1500]);
  showTool(f, 'w1', 'WebFetch', { url: 'https://example.com', prompt: 'x' }, false, []);
  assert.equal(f.parts()[4].url, 'https://example.com');
  // 여러 곳 고치기는 고친 곳마다 묶음
  showTool(f, 'm1', 'MultiEdit', { file_path: '/w/c.js', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd' }] }, false, []);
  assert.equal(f.parts()[5].diff, '-a\n+b\n@@\n-c\n+d');
  // 고치기 전 파일 안의 자리로 줄 번호
  assert.equal(editDiff('two', 'TWO', 'one\ntwo\nthree'), '@@ -2,1 +2,1 @@\n-two\n+TWO');
  assert.equal(editDiff('o', 'O', 'one\ntwo'), '-o\n+O', '여러 곳에 있으면 번호 없이');
  // 지금 차례의 덮어쓰기: 승인 전에는 고치기 전 파일을 읽지 않고 새 내용만, 쓴 뒤 structuredPatch 로 바뀐 줄만
  const dir = mkdtempSync(join(tmpdir(), 'w-'));
  writeFileSync(join(dir, 'x.txt'), 'a\nSECRET-ORIGINAL\nc\n');
  showTool(f, 'wr', 'Write', { file_path: join(dir, 'x.txt'), content: 'a\nB\nc\n' }, false, [], '', { live: true });
  assert.equal(f.parts()[6].diff, '+a\n+B\n+c', '번호 없이 새 내용만(새 파일로 보이지 않게)');
  assert.ok(!f.parts()[6].created);
  finishTool(f, { tool_use_id: 'wr', content: 'ok' }, { type: 'update', filePath: join(dir, 'x.txt'), structuredPatch: [{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, lines: [' a', '-SECRET-ORIGINAL', '+B', ' c'] }] }, { status: 'done' });
  assert.equal(f.parts()[6].diff, '@@ -1,3 +1,3 @@\n a\n-SECRET-ORIGINAL\n+B\n c');
  // 거절한 쓰기·고침: 원래 파일 내용이 진행·기록 어디에도 남지 않음
  const g = liveFeed(null);
  showTool(g, 'wd', 'Write', { file_path: join(dir, 'x.txt'), content: 'new\n' }, false, [], '', { live: true });
  showTool(g, 'ed', 'Edit', { file_path: join(dir, 'x.txt'), old_string: 'a', new_string: 'A' }, false, [], '', { live: true });
  finishTool(g, { tool_use_id: 'wd', is_error: true, content: 'denied' }, null, { status: 'denied' });
  finishTool(g, { tool_use_id: 'ed', is_error: true, content: 'denied' }, null, { status: 'denied' });
  assert.ok(!JSON.stringify(g.parts()).includes('SECRET-ORIGINAL'));
  assert.equal(g.parts()[1].diff, '-a\n+A', '고침도 승인 전에는 파일을 읽지 않음');
  // 새 파일은 처음부터 줄 번호와 함께
  showTool(g, 'nw', 'Write', { file_path: join(dir, 'new.txt'), content: 'x\ny' }, false, [], '', { live: true });
  assert.deepEqual([g.parts()[2].diff, g.parts()[2].created], ['@@ -0,0 +1,2 @@\n+x\n+y', true]);
  const src = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /fileBefore/);
});

test('남의 글이 실리는 실행의 도구 결과(잘린 출력 전체·이미지)는 디스크에 보관하지 않음', async () => {
  const fakeSafe = () => { const mask = (buf) => Buffer.from(buf).map((b, i) => b ^ (0x5a + (i % 7))); return { isEncryptionAvailable: () => true, encryptString: (t) => mask(Buffer.from(t, 'utf8')), decryptString: (b) => mask(b).toString('utf8') }; };
  const root = mkdtempSync(join(tmpdir(), 'ai-store-'));
  configureAiStore(root, { safeStorage: fakeSafe() });
  await setAiStoreScope('http://room.example', 1);
  const dir = aiStoreDir();
  const files = () => readdirSync(dir).filter((n) => n !== 'key.bin').length;
  const { liveFeed, subFeed, OUTPUT_HEAD, OUTPUT_TAIL } = await import('../electron/ai/feed.mjs');
  const { finishTool, showTool } = await import('../electron/ai/claude.mjs');
  const { showCodexEvent } = await import('../electron/ai/codex.mjs');
  const { updateTranslator } = await import('../electron/ai/acp.mjs');
  const long = 'y'.repeat(OUTPUT_HEAD + OUTPUT_TAIL + 50);
  const run = (persist) => {
    const f = liveFeed(null, { persist });
    f.tool('t', { tool: 'Bash', group: 'command' });
    f.toolDone('t', { output: long });
    showTool(f, 'r', 'Read', { file_path: '/tmp/a.png' }, false, []);
    finishTool(f, { tool_use_id: 'r', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png(3, 3).toString('base64') } }] }, null, { status: 'done' });
    showCodexEvent(subFeed(f, 'p'), 'item/started', { item: { type: 'mcpToolCall', id: 'm', server: 's', tool: 't' } }, {});
    showCodexEvent(subFeed(f, 'p'), 'item/completed', { item: { type: 'mcpToolCall', id: 'm', server: 's', tool: 't', status: 'completed', result: { content: [{ type: 'image', data: png(2, 7).toString('base64'), mimeType: 'image/png' }] } } }, {});
    updateTranslator(f, { cwd: '/w' })({ sessionUpdate: 'tool_call', toolCallId: 'k', kind: 'search', title: 'x', status: 'completed', content: [{ type: 'content', content: { type: 'image', data: png(9, 2).toString('base64'), mimeType: 'image/png' } }] });
    return f.parts();
  };
  const parts = run(false);
  assert.equal(files(), 0, '디스크에 아무것도 쓰지 않음');
  assert.equal(readText(parts[0].full).length, long.length, '이번 실행 동안은 메모리에서 읽힘');
  assert.equal(parts.filter((p) => p.images?.length).length, 3);
  run(true);
  assert.equal(files(), 4, '내 대화(기본값)는 잠가서 보관');
  // 실행부가 실행 종류로 정함
  const claude = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  const codex = readFileSync(new URL('../electron/ai/codex.mjs', import.meta.url), 'utf8');
  const acp = readFileSync(new URL('../electron/ai/acp.mjs', import.meta.url), 'utf8');
  assert.match(claude, /claudeTurn\(\{[^\n]*persist: mode === 'chat' && !noRecord && !work \}\)/);
  assert.match(codex, /liveFeed\(\(part\) => ports\.onPart\?\.\(part\), \{ persist: mode === 'chat' && !noRecord && !work \}\)/);
  assert.match(acp, /const o = \{[^\n]*persist: !safe && !once \};/);
  await setAiStoreScope(null, null);
  configureAiStore(store);
});

test('Codex: 명령 풀이(commandActions)·종료 코드·걸린 시간, 새 파일 diff, 이미지 보기·만들기와 MCP 그림', async () => {
  configureAiStore(store);
  const { liveFeed } = await import('../electron/ai/feed.mjs');
  const { showCodexEvent, commandLook, codexChangeDiff } = await import('../electron/ai/codex.mjs');
  assert.deepEqual(commandLook([{ type: 'read', command: 'cat a.js', name: 'a.js', path: 'src/a.js' }], '/w'), { label: '파일 읽기', target: 'a.js', group: 'read', path: '/w/src/a.js' });
  assert.deepEqual(commandLook([{ type: 'search', command: 'rg foo', query: 'foo', path: null }]), { label: '코드 검색', target: 'foo', group: 'search' });
  assert.equal(commandLook([{ type: 'read', command: 'cat a', name: 'a', path: 'a' }, { type: 'unknown', command: 'rm x' }]), null);
  assert.equal(codexChangeDiff({ kind: { type: 'add' }, diff: 'x\ny\n' }), '@@ -0,0 +1,2 @@\n+x\n+y');
  assert.equal(codexChangeDiff({ kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-a\n+b' }), '@@ -1 +1 @@\n-a\n+b');
  // 줄이 모두 -·+·빈칸으로 시작하는 새 파일(YAML·Markdown 목록·들여 쓴 코드)도 내용(넣은 줄)으로(예전에는 지운 줄 2개로 보였음)
  const { diffStats } = await import('../electron/ai/feed.mjs');
  const yaml = codexChangeDiff({ kind: { type: 'add' }, diff: '- a\n- b\n' });
  assert.equal(yaml, '@@ -0,0 +1,2 @@\n+- a\n+- b');
  assert.deepEqual([diffStats(yaml).added, diffStats(yaml).removed], [2, 0]);
  assert.equal(codexChangeDiff({ kind: { type: 'delete' }, diff: '  x\n+ y' }), '@@ -1,2 +0,0 @@\n-  x\n-+ y');
  assert.equal(codexChangeDiff({ kind: { type: 'add' }, diff: '@@ -0,0 +1 @@\n+x' }), '@@ -0,0 +1 @@\n+x', '머리가 있으면 그대로');
  const f = liveFeed(null);
  const ev = (m, item) => showCodexEvent(f, m, { item }, { cwd: '/w' });
  ev('item/started', { type: 'commandExecution', id: 'c1', command: 'rg -n total', commandActions: [{ type: 'search', command: 'rg -n total', query: 'total', path: null }] });
  ev('item/completed', { type: 'commandExecution', id: 'c1', command: 'rg -n total', status: 'completed', exitCode: 1, durationMs: 830, aggregatedOutput: '' });
  const c = f.parts()[0];
  assert.deepEqual([c.label, c.target, c.group, c.exit, c.ms, c.status], ['코드 검색', 'total', 'search', 1, 830, 'error']);
  const dir = mkdtempSync(join(tmpdir(), 'cx-'));
  writeFileSync(join(dir, 'gen.png'), png());
  ev('item/completed', { type: 'imageGeneration', id: 'g1', status: 'completed', revisedPrompt: '고양이', savedPath: join(dir, 'gen.png') });
  const g = f.parts().find((p) => p.id === 'g1');
  assert.deepEqual([g.path, g.images.length], [join(dir, 'gen.png'), 1]);
  ev('item/completed', { type: 'mcpToolCall', id: 'm1', server: 'pw', tool: 'shot', status: 'completed', result: { content: [{ type: 'text', text: 'ok' }, { type: 'image', data: png().toString('base64'), mimeType: 'image/png' }] } });
  ev('item/started', { type: 'mcpToolCall', id: 'm1', server: 'pw', tool: 'shot' });
  assert.equal(f.parts().find((p) => p.id === 'm1')?.images?.length ?? 0, 0, '시작 전에 끝난 알림은 버림(칸이 없음)');
  ev('item/completed', { type: 'mcpToolCall', id: 'm1', server: 'pw', tool: 'shot', status: 'completed', result: { content: [{ type: 'image', data: png().toString('base64'), mimeType: 'image/png' }] } });
  assert.equal(f.parts().find((p) => p.id === 'm1').images.length, 1);
  ev('item/started', { type: 'webSearch', id: 'w1', query: 'ohabout' });
  ev('item/completed', { type: 'webSearch', id: 'w1', query: 'ohabout', action: { type: 'openPage', url: 'https://example.com/p' }, results: [{ title: 'A', url: 'https://a.com' }, { title: 'bad', url: 'javascript:x' }] });
  const w = f.parts().find((p) => p.id === 'w1');
  assert.deepEqual([w.url, w.output], ['https://example.com/p', '- A https://a.com']);
});

test('ACP: 실제 kiro-cli·agy 도구 호출(읽기·고치기·명령)이 경로·diff·출력·종료 코드로 보임', async () => {
  const { liveFeed } = await import('../electron/ai/feed.mjs');
  const { updateTranslator } = await import('../electron/ai/acp.mjs');
  for (const name of ['kiro', 'agy']) {
    const ups = JSON.parse(readFileSync(new URL(`./fixtures/acp-${name}-tools.json`, import.meta.url), 'utf8'));
    const f = liveFeed(null);
    const t = updateTranslator(f, { cwd: '/WORK' });
    for (const u of ups) t(u);
    const parts = f.parts();
    const read = parts.find((p) => p.kind === 'tool' && p.group === 'read');
    assert.equal(read.path, '/WORK/notes.txt', name);
    assert.equal(read.target, 'notes.txt', name);
    const diff = parts.find((p) => p.kind === 'diff');
    assert.deepEqual([diff.path, diff.file, diff.added, diff.removed, diff.status], ['/WORK/notes.txt', 'notes.txt', 1, 1, 'done'], name);
    assert.equal(diff.diff, ' line1\n-line2\n+LINE TWO\n line3', name);
    const cmd = parts.find((p) => p.kind === 'tool' && p.group === 'command');
    assert.match(cmd.output, /notes\.txt/, `${name}: 명령 출력(rawOutput)`);
    assert.equal(cmd.status, 'done');
    if (name === 'kiro') assert.equal(cmd.exit, 0);
  }
});

test('ACP: 생각 도구는 생각 칸, 자리의 줄 번호, 자료 링크는 Markdown 링크, 결과 이미지', async () => {
  configureAiStore(store);
  const { liveFeed } = await import('../electron/ai/feed.mjs');
  const { updateTranslator, resourceLink, rawOutputText, toolLook } = await import('../electron/ai/acp.mjs');
  const f = liveFeed(null);
  const t = updateTranslator(f, { cwd: '/w' });
  t({ sessionUpdate: 'tool_call', toolCallId: 'k', kind: 'think', title: '계획 세우기', status: 'in_progress', content: [{ type: 'content', content: { type: 'text', text: '**계획**\n먼저 읽기' } }] });
  t({ sessionUpdate: 'tool_call_update', toolCallId: 'k', status: 'completed' });
  t({ sessionUpdate: 'tool_call', toolCallId: 's', kind: 'search', title: 'grep', status: 'completed', locations: [{ path: '/w/src/a.js', line: 12 }], content: [{ type: 'content', content: { type: 'image', data: png().toString('base64'), mimeType: 'image/png' } }] });
  t({ sessionUpdate: 'agent_message_chunk', content: { type: 'resource_link', uri: 'https://example.com/doc', name: 'doc' } });
  const [k, s, txt] = f.parts();
  assert.deepEqual([k.kind, k.text], ['thinking', '**계획**\n먼저 읽기']);
  assert.deepEqual([s.target, s.path, s.line, s.images.length], ['src/a.js:12', '/w/src/a.js', 12, 1]);
  assert.equal(txt.text, '[doc](https://example.com/doc)');
  assert.equal(resourceLink({ uri: 'file:///a b/c.md' }), '[c.md](<file:///a b/c.md>)');
  assert.deepEqual(rawOutputText({ stdout: 'hi', stderr: 'warn', exit_code: 3 }), { text: 'hi\nwarn', exit: 3 });
  assert.deepEqual(rawOutputText({}), { text: '' });
  assert.equal(toolLook({ kind: 'fetch', rawInput: { url: 'https://x.dev' } }).url, 'https://x.dev');
});

