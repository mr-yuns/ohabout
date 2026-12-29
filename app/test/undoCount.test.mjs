// [되돌리기] 단추의 수 = 실제로 되돌려지는 파일 수. 임시 폴더에서 진짜 파일을 고치고(Codex 알림·Claude 훅 순서 그대로, AI 없이) 되돌린 뒤 견줘요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { liveFeed } from '../electron/ai/feed.mjs';
import { showCodexEvent } from '../electron/ai/codex.mjs';
import { folderChanges, snapshotFolder, toolFiles } from '../electron/folderChanges.mjs';
import { undoKeeper, undoRestore } from '../electron/undo.mjs';
import { slimEntry } from '../electron/remoteAi.mjs';
import { entryPhonePaths } from '../electron/remotePath.mjs';
import { turnPathsFor } from '../electron/remoteReview.mjs';
import { reviewListIn } from '../electron/gitReview.mjs';
import { fileKey } from '../electron/pathCase.mjs';
import { BUSY_MIN_MS } from '../src/lib/busy.js';
import { changedFiles, undoScope } from '../src/lib/aiParts.js';
import { turnFiles } from '../src/lib/review.js';
import { bundle, screen } from './botScreen.mjs';
import support from './support/codexDiff.cjs';

const { codexDiff } = support;

const UI = await bundle({ ReplyFiles: ['components/AiChat.jsx', 'ReplyFiles'], UndoButton: ['components/AiChat.jsx', 'UndoButton'] });
const read = () => new Promise((r) => setTimeout(r, BUSY_MIN_MS + 30)); // 바뀐 단추 글을 읽는 동안

const tree = (dir, at = '') => readdirSync(join(dir, at), { withFileTypes: true }).filter((d) => d.name !== '.git').flatMap((d) => (d.isDirectory() ? tree(dir, join(at, d.name)) : [[join(at, d.name), readFileSync(join(dir, at, d.name)).toString('base64')]]));

/** 한 차례: files(처음 파일)에서 work(도구·명령)를 하고 기록 줄을 만들어요. codex(changes, 실제로 하는 일) · edit(파일, 글): Claude 의 Edit·Write. git: 처음 모습을 커밋, dirty: 그 뒤 미리 고쳐 둔 것, link: 작업 폴더가 바로 가기 */
async function turn(t, files, work, { git = false, dirty = {}, link = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'undo-count-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const real = join(root, 'work'), dir = link ? join(root, 'link') : real, keep = join(root, 'undo');
  const put = (name, text) => { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); };
  mkdirSync(real);
  if (link) symlinkSync(real, dir);
  for (const [name, text] of Object.entries(files)) put(name, text);
  if (git) for (const a of [['init', '-q'], ['add', '-A'], ['commit', '-qm', 'x']]) execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
  for (const [name, text] of Object.entries(dirty)) put(name, text);
  const first = new Map(tree(dir));
  const before = await snapshotFolder(dir);
  const fileChanges = new Map();
  const feed = liveFeed();
  const keeper = undoKeeper(keep, 'solo');
  let id = 0;
  const codex = (changes, run) => {
    const item = { type: 'fileChange', id: `f${++id}`, changes };
    const o = { cwd: dir, fileChanges, onEdit: (p, x) => keeper.keep(resolve(dir, p), x), onEditDone: (p) => keeper.finished(resolve(dir, p)) };
    showCodexEvent(feed, 'item/started', { item }, o);
    run();
    showCodexEvent(feed, 'item/completed', { item: { ...item, status: 'completed' } }, o);
  };
  const edit = (name, text, base = dir) => {
    const path = join(base, name), key = `e${++id}`;
    keeper.keep(path, { completionExpected: true });
    feed.diff(key, name.split('/').pop(), '@@\n-old\n+new', { path });
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    keeper.finished(path);
    feed.toolDone(key, { status: 'done' });
  };
  await work({ dir, real, put, codex, edit, at: (name) => join(dir, name) });
  const list = keeper.mark(feed.parts());
  const undo = keeper.save('t');
  const changed = await folderChanges(before, toolFiles(list));
  const entry = { id: 'a1', type: 'ai', text: '끝', parts: list, changed, ...(undo ? { undo } : {}) };
  const rows = changedFiles(list, changed).files;
  return { dir, keep, first, entry, rows, undo, scope: undoScope(undo, rows), left: () => { const now = new Map(tree(dir)); return [...new Set([...first.keys(), ...now.keys()])].filter((k) => first.get(k) !== now.get(k)).sort(); } };
}
const keptNames = (x) => x.rows.filter((f) => x.scope.kept.has(f.key)).map((f) => f.file);

test('고침·새 파일·하위 폴더에서 지움·이름 바꿈·명령으로 바뀜·너무 큰 파일: 되돌린 뒤 남는 것이 "그대로 남음" 줄과 같고, 나머지 줄 수가 단추의 수', async (t) => {
  const x = await turn(t, { 'src/cart.js': 'old', 'src/old/gone.js': 'gone', 'src/name.js': 'name', 'lock.json': '{}', 'big.bin': '' }, ({ at, put, codex, edit }) => {
    truncateSync(at('big.bin'), 3 * 1024 * 1024);
    edit('src/cart.js', 'new');
    edit('src/new.js', 'made');
    codex([{ path: 'src/old/gone.js', kind: { type: 'delete' }, diff: 'gone' }], () => rmSync(at('src/old/gone.js')));
    codex([{ path: at('src/name.js'), kind: { type: 'update', move_path: at('src/renamed.js') }, diff: codexDiff('name', 'name2') }], () => { renameSync(at('src/name.js'), at('src/renamed.js')); put('src/renamed.js', 'name2'); });
    edit('big.bin', 'x'.repeat(3 * 1024 * 1024));
    put('lock.json', '{"a":1}'); // 명령(npm install 등)
  });
  assert.equal(x.rows.length, 6, '지운 파일과 이름 바꾼 파일은 폴더 견주기에서 또 나오지 않고 저마다 한 줄');
  assert.deepEqual(keptNames(x).sort(), ['big.bin', 'lock.json']);
  assert.equal(x.scope.n, 4, '이름 바꾼 파일은 앞뒤 두 자리를 되돌려도 파일 하나');
  undoRestore(x.keep, x.undo.id);
  assert.deepEqual(x.left(), ['big.bin', 'lock.json'], '되돌린 뒤에도 처음과 다른 파일 = 그대로 남는다고 한 파일');
  const phone = slimEntry(entryPhonePaths(x.entry, () => [x.dir]));
  assert.deepEqual([phone.undo.n, phone.undo.kept.map((i) => phone.changedNames[i]).sort()], [4, ['big.bin', 'lock.json']], '폰에 보내는 값도 같음');
  assert.ok(!JSON.stringify(phone).includes(x.dir), '전체 경로는 보내지 않음');
});

test('같은 이름의 다른 폴더 파일: 명령으로 바뀐 쪽만 그대로 남음', async (t) => {
  const x = await turn(t, { 'a/index.js': '1', 'b/index.js': '1' }, ({ put, edit }) => { edit('a/index.js', '2'); put('b/index.js', '2'); });
  assert.equal(x.scope.n, 1);
  assert.deepEqual(keptNames(x), ['b/index.js']);
  const phone = slimEntry(entryPhonePaths(x.entry, () => [x.dir]));
  assert.deepEqual(phone.undo.kept.map((i) => phone.changedAt[i].path), ['b/index.js']);
  undoRestore(x.keep, x.undo.id);
  assert.deepEqual(x.left(), ['b/index.js']);
});

test('도구가 고친 파일을 명령이 또 고침: 지금은 충돌하므로 수를 말하지 않고(unsure), 명령이 처음으로 되돌려 놓은 파일은 세지 않음', async (t) => {
  const x = await turn(t, { 'a.js': '1', 'b.js': '1' }, ({ put, edit }) => { edit('a.js', '2'); put('a.js', '2 '); edit('b.js', '2'); });
  assert.equal(x.undo.unsure, true);
  assert.equal(slimEntry(x.entry).undo.unsure, true);
  assert.throws(() => undoRestore(x.keep, x.undo.id), { code: 'undo_conflict' });
  assert.deepEqual(x.left(), ['a.js', 'b.js'], '충돌하면 아무것도 바꾸지 않음');

  const y = await turn(t, { 'a.js': '1', 'b.js': '1' }, ({ put, edit }) => { edit('a.js', '2'); put('a.js', '1'); edit('b.js', '2'); });
  assert.equal(y.undo.unsure, undefined);
  assert.equal(y.scope.n, 1);
  undoRestore(y.keep, y.undo.id);
  assert.deepEqual(y.left(), []);
});

test('되돌릴 수 있는 파일이 없으면(명령으로만 바뀜·보관하지 못함) 기록이 없어 단추도 없음', async (t) => {
  const x = await turn(t, { 'big.bin': '', 'lock.json': '1' }, ({ at, put, edit }) => { truncateSync(at('big.bin'), 3 * 1024 * 1024); edit('big.bin', 'y'); put('lock.json', '2'); });
  assert.equal(x.undo, null);
  assert.equal(slimEntry(x.entry).undo, undefined);
  const ui = await screen(t);
  await ui.show(UI.ReplyFiles, { e: x.entry, parts: x.entry.parts, sid: 's', api: {}, working: false, onToast() {} });
  assert.match(ui.text(), /바뀐 파일 2개/);
  assert.doesNotMatch(ui.text(), /되돌리기|그대로 남음/);
});

test('경로가 없는 예전 기록은 이름으로: 보관하지 못한 파일만 남고 수는 보관한 수 그대로', () => {
  const files = changedFiles([{ id: '1', kind: 'diff', file: 'a.js', path: '/w/a.js', status: 'done' }, { id: '2', kind: 'diff', file: 'big.bin', path: '/w/big.bin', status: 'done' }]).files;
  const { n, kept } = undoScope({ version: 2, id: 'u', files: ['a.js'], skipped: ['big.bin'] }, files);
  assert.deepEqual([n, [...kept]], [1, ['/w/big.bin']]);
  assert.deepEqual([undoScope(null, files).n, undoScope(null, files).kept.size], [0, 0]);
});

const diff = (i, extra = {}) => ({ id: `d${i}`, kind: 'diff', file: `f${i}.js`, path: `/w/f${i}.js`, added: 1, removed: 0, diff: '+q', status: 'done', ...extra });
const card = (undo, parts, changed, api) => ({ e: { id: 'a1', changed, undo }, parts, sid: 's', api, working: false, onToast() {} });

test('Mac 카드: 평소에는 안내가 없고, 한 번 누르면 단추가 수를 말하고 남는 줄이 접혀 있어도 펼쳐 보이며, 화면 읽기로도 알림. 초점이 떠나면 처음으로, 한 번 더 누르면 되돌림', async (t) => {
  const parts = Array.from({ length: 11 }, (_, i) => diff(i));
  const undo = { version: 2, id: 'u', files: parts.map((p) => p.file), paths: parts.map((p) => p.path), skipped: [] };
  const changed = [diff(99, { id: 'scan:lock.json', file: 'lock.json', path: '/w/lock.json' })];
  const ran = [];
  const props = card(undo, parts, changed, { undo: async (id) => { ran.push(id); } });
  const ui = await screen(t);
  await ui.show(UI.ReplyFiles, props);
  const status = () => ui.all((n) => n.attrs.role === 'status').map((n) => n.textContent).join('');
  const lines = () => ui.all((n) => n.attrs.class === 'file-item').length;
  assert.equal(lines(), 8);
  assert.doesNotMatch(ui.text(), /그대로 남음|못해|않아요/);
  assert.equal(status(), '');
  await ui.press('되돌리기');
  assert.equal(lines(), 12, '접힌 줄에 남는 파일이 있으면 펼침');
  assert.ok(ui.button('파일 11개 되돌리기').attrs.class.includes('armed'));
  assert.equal(status(), '파일 11개 되돌리기. 그대로 남음: lock.json');
  assert.equal(ui.all((n) => n.attrs.class === 'file-end' && n.textContent.includes('그대로 남음')).length, 1);
  await ui.blur(ui.button('파일 11개 되돌리기'));
  assert.ok(ui.button('되돌리기'), '초점이 떠나면 처음 이름으로');
  assert.equal(status(), '');
  assert.deepEqual(ran, []);
  await read();
  await ui.press('되돌리기');
  await ui.press('파일 11개 되돌리기');
  assert.deepEqual(ran, [], '글이 바뀌자마자 이어 누른 것은 받지 않음');
  await read();
  await ui.press('파일 11개 되돌리기');
  assert.deepEqual(ran, ['a1']);
  // 되돌린 뒤: 되돌린 수와, 되돌리지 않은 줄의 표시
  await ui.show(UI.ReplyFiles, { ...props, e: { ...props.e, undo: { ...undo, done: true } } });
  assert.match(ui.text(), /고친 파일 11개를 되돌렸어요\./);
  assert.match(ui.text(), /lock\.json그대로 남음/);
  assert.ok(!ui.button('되돌리기'));
});

test('Mac 카드: 지금은 충돌하는 기록이면 첫 누름에 바로 까닭과 원본 저장. 되돌리지 않고, 또 누르면 그때 해 봄', async (t) => {
  const ran = [];
  const ui = await screen(t);
  await ui.show(UI.ReplyFiles, card({ version: 2, id: 'u', files: ['f1.js'], paths: ['/w/f1.js'], skipped: [], unsure: true }, [diff(1)], [], { undo: async (id) => { ran.push(id); throw Object.assign(new Error('f1.js 가 그 뒤에 바뀌었어요'), { code: 'undo_conflict' }); } }));
  await ui.press('되돌리기');
  assert.match(ui.text(), /그 뒤에 다른 수정이 있어 파일을 되돌리지 않았어요\./);
  assert.ok(ui.button('이전 파일 따로 저장'));
  assert.ok(!ui.button('되돌리기').attrs.class.includes('armed'), '색만 바뀌지 않음');
  assert.deepEqual(ran, []);
  await read();
  await ui.press('되돌리기');
  assert.deepEqual(ran, ['a1']);
  assert.match(ui.text(), /f1\.js 가 그 뒤에 바뀌었어요/);
});

test('Mac 카드: 고치기 전 내용을 확인하지 못한 기록이면 첫 누름부터 그 까닭. 다른 수정이 있었다고 하지 않음', async (t) => {
  const ui = await screen(t);
  await ui.show(UI.ReplyFiles, card({ version: 2, id: 'u', files: ['f1.js'], paths: ['/w/f1.js'], skipped: [], unsure: true, unknown: 'f1.js' }, [diff(1)]));
  await ui.press('되돌리기');
  assert.match(ui.text(), /‘f1\.js’ 파일에서 에이전트가 편집한 부분만 가려낼 수 없어 되돌리지 않았어요\./);
  assert.ok(!ui.text().includes('다른 수정이 있어'));
});

test('한 번 누른 채 다음 답이 시작되면 풀림: 그 답이 끝난 뒤 한 번에 실행되지 않음. 카드 없는 줄의 단추도 같고, 누르면 붉은 모양', async (t) => {
  const undo = { version: 2, id: 'u', files: ['f1.js'], paths: ['/w/f1.js'], skipped: ['big.bin'] };
  const ran = [];
  const ui = await screen(t);
  const props = { e: { id: 'a1', undo }, api: { undo: async (id) => { ran.push(id); } }, working: false, onToast() {} };
  await ui.show(UI.UndoButton, props);
  await ui.press('되돌리기');
  assert.ok(ui.button('파일 1개 되돌리기').attrs.class.includes('armed'));
  assert.match(ui.text(), /big\.bin 그대로 남음/);
  await read();
  await ui.show(UI.UndoButton, { ...props, working: true });
  await ui.show(UI.UndoButton, props);
  await ui.press('되돌리기');
  assert.deepEqual(ran, []);
  await ui.hide();
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.ai-undo \{ position: relative;/);
  assert.match(css, /\.ai-undo \.ai-undo-btn\.armed \{ color: var\(--danger-ink\)/);
});

// ---------- 같은 파일인데 적힌 글자가 다름, 이름 바꾸기, 없어진 폴더(독립 검토에서 나온 순서)

/** 폰이 그리는 줄 수(조각에서 만든 줄 + 이름만 아는 줄): mobile/src/ui/Review.jsx ChangedCard 와 같은 짝짓기 */
const phoneRows = (x) => slimEntry(entryPhonePaths(x.entry, () => [x.dir]));
const revertsAll = (x, n = x.rows.length) => {
  assert.deepEqual([x.rows.length, x.scope.n, keptNames(x), x.undo.unsure], [n, n, [], undefined]);
  const phone = phoneRows(x);
  assert.deepEqual([phone.changed, phone.undo.n, phone.undo.kept, changedFiles(phone.parts).files.length], [n, n, [], n], '폰도 같은 줄과 수');
  undoRestore(x.keep, x.undo.id);
  assert.deepEqual(x.left(), []);
};
const MAC = process.platform === 'darwin'; // 유니코드 모양·대소문자를 가리지 않는 것은 macOS 디스크
const nfd = '보고서.md'.normalize('NFD'), nfc = '보고서.md'.normalize('NFC');
const twins = [['바로 가기 폴더와 실제 경로', { 'a.js': '1' }, ({ edit, real }) => edit('a.js', '2', real), { link: true }],
  ...(MAC ? [['유니코드 모양(NFD 를 NFC 로)', { [nfd]: '1' }, ({ edit }) => edit(nfc, '2')], ['git 이 준 이름(NFC)과 도구(NFD)', { [nfd]: '1' }, ({ edit }) => edit(nfd, '2'), { git: true }],
    ['대소문자', { 'Src/App.js': '1' }, ({ edit }) => edit('src/app.js', '2')], ['한 파일을 두 가지 대소문자로', { 'App.js': '1' }, ({ edit }) => { edit('App.js', '2'); edit('app.js', '3'); }]] : [])];
for (const [what, files, work, o] of twins) {
  test(`적힌 글자만 다른 같은 파일은 한 줄이고 되돌려짐: ${what}`, async (t) => {
    const x = await turn(t, files, work, o);
    if (o?.git) assert.deepEqual((await reviewListIn([x.dir], { folder: 0, scope: 'turn', paths: turnPathsFor(x.entry) }, {})).files.length, 1, '검토의 이번 차례에도 보임');
    revertsAll(x, 1);
  });
}

test('견줄 값: 실제 폴더로 풀고 파일 자체의 링크는 풀지 않으며, 없어진 폴더도 가장 가까운 폴더로', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'file-key-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'real'));
  symlinkSync(join(root, 'real'), join(root, 'link'));
  writeFileSync(join(root, 'real', 'a.js'), '1');
  symlinkSync(join(root, 'real', 'a.js'), join(root, 'real', 'b.js'));
  assert.equal(fileKey(join(root, 'link', 'a.js')), fileKey(join(root, 'real', 'a.js')));
  assert.notEqual(fileKey(join(root, 'real', 'b.js')), fileKey(join(root, 'real', 'a.js')));
  assert.equal(fileKey(join(root, 'link', 'gone', 'x.js')), fileKey(join(root, 'real', 'gone', 'x.js')));
  if (MAC) assert.equal(fileKey(join(root, 'REAL', '없음.JS'.normalize('NFD'))), fileKey(join(root, 'real', '없음.js')));
});

/** 옮기는 고침. text: 옮기며 고친 글(없으면 이름만). diff 는 실제 Codex 가 보내는 모양 그대로 */
const rename = (at, a, b, text) => { const was = readFileSync(at(a), 'utf8'); return { path: at(a), kind: { type: 'update', move_path: at(b) }, diff: `${codexDiff(was, text ?? was)}\n\nMoved to: ${at(b)}` }; };
const update = (at, name, text) => ({ path: at(name), kind: { type: 'update' }, diff: codexDiff(readFileSync(at(name), 'utf8'), text) });
test('이름을 바꾼 뒤 또 고치거나 두 번 바꿔도 한 줄이고 수도 하나', async (t) => {
  revertsAll(await turn(t, { 'a.js': '1' }, ({ at, codex, put }) => {
    codex([rename(at, 'a.js', 'b.js', '2')], () => { renameSync(at('a.js'), at('b.js')); put('b.js', '2'); });
    codex([update(at, 'b.js', '3')], () => put('b.js', '3'));
  }), 1);
  const x = await turn(t, { 'a.js': '1', 'k.js': '1' }, ({ at, codex, edit }) => {
    codex([rename(at, 'a.js', 'b.js')], () => renameSync(at('a.js'), at('b.js')));
    codex([rename(at, 'b.js', 'c.js')], () => renameSync(at('b.js'), at('c.js')));
    edit('k.js', '2');
  });
  assert.deepEqual(x.rows.map((f) => f.file), ['c.js', 'k.js']);
  revertsAll(x, 2);
});

const swap = ({ at, codex, put }, a, b) => codex([rename(at, 'a.js', 'b.js'), rename(at, 'b.js', 'a.js')], () => { put('a.js', b); put('b.js', a); });
test('두 파일의 이름을 한 번에 맞바꾸면 두 줄이고 수도 둘. 그 앞에 고친 것은 옮겨 간 줄에', async (t) => {
  const x = await turn(t, { 'a.js': '1', 'b.js': '2' }, (o) => swap(o, '1', '2'));
  assert.deepEqual(x.rows.map((f) => [f.file, f.from.split('/').pop()]), [['b.js', 'a.js'], ['a.js', 'b.js']]);
  revertsAll(x, 2);
  const y = await turn(t, { 'a.js': '1', 'b.js': '2' }, (o) => { o.codex([update(o.at, 'a.js', '3')], () => o.put('a.js', '3')); swap(o, '3', '2'); });
  assert.deepEqual(y.rows.map((f) => [f.file, f.added]), [['b.js', 1], ['a.js', 0]]);
  revertsAll(y, 2);
});

if (MAC) {
  for (const [what, a, b] of [['대소문자', 'app.js', 'App.js'], ['유니코드 모양(NFD 를 NFC 로)', nfd, nfc]]) {
    test(`이름의 ${what}만 바꾼 파일: 내용이 그대로여도 한 줄로 보이고, 되돌리면 이름도 돌아옴`, async (t) => {
      for (const text of ['2', '1']) { // 내용도 고침, 이름만 바꿈
        const x = await turn(t, { [a]: '1', 'k.js': '1' }, ({ at, codex, put, edit }) => {
          codex([rename(at, a, b, text)], () => { renameSync(at(a), at(b)); put(b, text); });
          edit('k.js', '2');
        });
        assert.deepEqual(x.left(), [a, b, 'k.js'].sort(), '이름이 정말 바뀜');
        assert.deepEqual([x.rows.map((f) => f.file), x.undo.unsure], [[b, 'k.js'], undefined]);
        revertsAll(x, 2);
      }
    });
  }
  test('이름의 대소문자를 바꿨다가 도로 바꾸면 줄이 없음. 디스크와 다른 글자로 적어 고친 뒤에 바꿔도 디스크의 처음 이름으로 돌아옴', async (t) => {
    const mv = ({ at, codex }, a, b) => codex([rename(at, a, b)], () => renameSync(at(a), at(b)));
    const x = await turn(t, { 'app.js': '1', 'k.js': '1' }, (o) => { mv(o, 'app.js', 'App.js'); mv(o, 'App.js', 'app.js'); o.edit('k.js', '2'); });
    assert.deepEqual(x.rows.map((f) => f.file), ['k.js']);
    revertsAll(x, 1);
    revertsAll(await turn(t, { 'app.js': '1' }, (o) => { o.codex([update(o.at, 'APP.js', '2')], () => o.put('APP.js', '2')); mv(o, 'app.js', 'App.js'); }), 1);
  });
}

test('명령이 바꾼 파일을 도구가 고쳤다가 되돌려 놓으면 그대로 남는 줄로 보이고, 줄 수는 명령이 바꾼 것만', async (t) => {
  const x = await turn(t, { 'lock.json': '1', 'k.js': '1' }, ({ put, edit }) => { put('lock.json', '명령'); edit('lock.json', '도구'); edit('lock.json', '명령'); edit('k.js', '2'); });
  assert.deepEqual(x.rows.map((f) => [f.file, f.added, f.removed, f.diff.includes('+new')]), [['lock.json', 1, 1, false], ['k.js', 1, 1, true]]);
  assert.deepEqual([x.scope.n, keptNames(x)], [1, ['lock.json']]);
  const phone = phoneRows(x);
  assert.deepEqual([phone.changed, phone.undo], [2, { ...phone.undo, n: 1, kept: [0] }]);
  undoRestore(x.keep, x.undo.id);
  assert.deepEqual(x.left(), ['lock.json']);
});

test('지운 파일의 폴더가 없어졌으면 수를 말하지 않음(누르면 충돌)', async (t) => {
  const x = await turn(t, { 'old/x.js': '1', 'b.js': '1' }, ({ at, codex, edit }) => {
    codex([{ path: at('old/x.js'), kind: { type: 'delete' }, diff: '1' }], () => rmSync(at('old/x.js')));
    rmSync(at('old'), { recursive: true });
    edit('b.js', '2');
  });
  assert.equal(x.undo.unsure, true);
  assert.throws(() => undoRestore(x.keep, x.undo.id), { code: 'undo_conflict' });
});

test('만들었다가 지웠거나 처음 내용으로 돌아온 파일은 카드에 없고 수에도 없음(Mac·폰)', async (t) => {
  const x = await turn(t, { 'a.js': '1', 'b.js': '1' }, ({ at, codex, put, edit }) => {
    codex([{ path: at('t.js'), kind: { type: 'add' }, diff: '1' }], () => put('t.js', '1'));
    codex([{ path: at('t.js'), kind: { type: 'delete' }, diff: '1' }], () => rmSync(at('t.js')));
    codex([{ path: at('n/u.js'), kind: { type: 'add' }, diff: '1' }], () => put('n/u.js', '1'));
    rmSync(at('n'), { recursive: true });
    edit('a.js', '2'); edit('a.js', '1');
    edit('b.js', '2');
  });
  assert.deepEqual(x.rows.map((f) => f.file), ['b.js']);
  revertsAll(x, 1);
});

test('보관하지 못한 큰 파일을 덮은 이름 바꾸기: 원래 파일은 돌아와 하나로 세고, 덮인 파일은 돌아오지 않아 그 줄에 그대로 남음', async (t) => {
  const x = await turn(t, { 'a.js': '1', 'b.js': '' }, ({ at, codex }) => { truncateSync(at('b.js'), 3 * 1024 * 1024); codex([rename(at, 'a.js', 'b.js')], () => renameSync(at('a.js'), at('b.js'))); });
  assert.deepEqual([x.scope.n, keptNames(x)], [1, ['b.js']]);
  undoRestore(x.keep, x.undo.id);
  assert.deepEqual(x.left(), ['b.js']);
});

test('검토의 "이번 차례": 미리 고쳐 둔 파일을 지우거나 옮겨도 원래 자리가 보임. 명령이 지운 깨끗한 파일도 카드와 검토에 보임', async (t) => {
  const x = await turn(t, { 'gone.js': '1\n', 'name.js': 'n\n', 'clean.js': 'c\n' }, ({ at, codex }) => {
    codex([{ path: at('gone.js'), kind: { type: 'delete' }, diff: '2\n' }], () => rmSync(at('gone.js')));
    codex([rename(at, 'name.js', 'new.js')], () => renameSync(at('name.js'), at('new.js')));
    rmSync(at('clean.js'));
  }, { git: true, dirty: { 'gone.js': '2\n', 'name.js': 'n2\n' } });
  const seen = async (paths) => (await reviewListIn([x.dir], { folder: 0, scope: 'turn', paths }, {})).files.flatMap((f) => [f.old, f.path]).filter(Boolean).sort();
  const all = ['clean.js', 'gone.js', 'name.js', 'new.js'];
  assert.deepEqual(await seen(turnPathsFor(x.entry)), all, '폰');
  assert.deepEqual(await seen(turnFiles([x.entry]).flatMap((f) => [f.path, f.from]).filter(Boolean)), all, 'Mac');
  assert.deepEqual(keptNames(x), ['clean.js']);
});

test('파일이 40개를 넘으면 그대로 남는 파일의 이름부터 폰에 보냄', async (t) => {
  const name = (i) => `f${String(i).padStart(2, '0')}.js`;
  const x = await turn(t, Object.fromEntries(Array.from({ length: 48 }, (_, i) => [name(i), '1'])), ({ put, edit }) => { for (let i = 0; i < 48; i += 1) (i < 45 ? edit : put)(name(i), '2'); });
  const phone = phoneRows(x);
  assert.deepEqual([phone.changed, phone.changedNames.length, phone.undo.n], [48, 40, 45]);
  assert.deepEqual(phone.undo.kept.map((i) => phone.changedAt[i].path), [name(45), name(46), name(47)]);
});
