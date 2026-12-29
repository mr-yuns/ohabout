// 앱이 바빠 Codex 의 알림을 늦게 읽은 때의 [되돌리기]: Codex 는 알린 뒤 앱을 기다리지 않고 파일을 써요.
// 이미 고친 파일을 "고치기 전"으로 보관해 되돌리기가 말없이 빠지지 않고, 확실하지 않으면 바꾸지 않고 못 했다고 해야 해요(electron/undoCodex.mjs). 차례를 섞는 무작위는 undoLateMix.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, realpathSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diffFiles } from '../electron/ai/codexTurnDiff.mjs';
import { readUndoRecord, undoKeeper, undoRestore } from '../electron/undo.mjs';
import { fileKey } from '../electron/pathCase.mjs';
import { copyUndoFiles } from '../electron/undoCopy.mjs';
import { budget, parsePatch, sideOf, follows, unpatches } from '../electron/undoPatch.mjs';
import support from './support/codexDiff.cjs';
import { desk, press, put, swapIn } from './support/codexDesk.mjs';

const { codexDiff } = support;

/** 모두 늦게 읽고 되돌리면 처음 그대로인지. old: 0.124 도 그런지(아니면 바꾸지 않고 못 한다고 함). 차례 diff 가 오지 않으면 늘 못 한다고 함 */
function returns(t, first, work, { old = true } = {}) {
  for (const how of ['new', 'old', 'none']) {
    const x = desk(t, first, { how }), names = [...new Set([...Object.keys(first), 'new.txt', 'b.txt'])];
    work(x);
    const before = names.map(x.text), { saved, undone } = press(x);
    assert.ok(saved, '되돌리기가 빠지지 않음');
    assert.equal(undone, how === 'new' || (how === 'old' && old), how);
    assert.deepEqual(names.map(x.text), undone ? names.map((n) => first[n] ?? null) : before, how);
  }
}

test('허용 알림이나 시작 알림을 쓴 뒤에 읽어도 처음 글로 되돌아가고, 바뀐 파일 줄에서도 빠지지 않음', (t) => {
  for (const [what, work] of [
    ['허용을 늦게', (x) => { const e = x.edit({ 'a.txt': 'AI\n둘\n' }); e.ask(); x.read(); e.ok(); e.write(); x.read(); e.done(); }],
    ['시작부터 늦게', (x) => { const e = x.edit({ 'a.txt': 'AI\n둘\n' }); e.write(); x.read(); e.done(); }],
    ['모두 한꺼번에', (x) => { const e = x.edit({ 'a.txt': 'AI\n둘\n' }); e.ask(); e.ok(); e.write(); e.done(); }],
  ]) {
    const x = desk(t, { 'a.txt': '처음\n둘\n' });
    work(x);
    const { saved, shown } = x.save();
    assert.deepEqual([saved?.files, saved?.unsure, shown], [['a.txt'], undefined, ['a.txt']], what);
    x.back(saved);
    assert.equal(x.text('a.txt'), '처음\n둘\n', what);
  }
});

test('파일의 모양: 새 파일·삭제·이름 바꾸기·CRLF·BOM·끝 줄바꿈 없음·빈 파일·되풀이되는 줄·여러 자리', (t) => {
  returns(t, {}, (x) => x.all({ 'new.txt': 'AI\n' }), { old: false });
  returns(t, { 'a.txt': '\ufeff지울 글' }, (x) => x.all({ 'a.txt': null }), { old: false });
  returns(t, { 'a.txt': '하나\n둘\n셋\n' }, (x) => x.all({ 'a.txt': { to: 'b.txt', text: '하나\nAI\n셋\n' } }), { old: false });
  returns(t, { 'a.txt': '하나\r\n둘\r\n셋' }, (x) => x.all({ 'a.txt': '하나\r\nAI\r\n셋' }));
  returns(t, { 'a.txt': '하나\r\n둘\n셋\r넷' }, (x) => x.all({ 'a.txt': '하나\r\n둘\nAI\n넷\n' }));
  returns(t, { 'a.txt': '\ufeff하나\n둘' }, (x) => x.all({ 'a.txt': '\ufeffAI\n둘\n' }));
  returns(t, { 'a.txt': '' }, (x) => x.all({ 'a.txt': 'AI\n' }));
  returns(t, { 'a.txt': '모두 지움\n' }, (x) => x.all({ 'a.txt': '' }));
  returns(t, { 'a.txt': 'x\nx\nx\ny\nx\nx\nx\n' }, (x) => x.all({ 'a.txt': 'x\nx\nx\ny\nAI\nx\nx\nx\n' }));
  returns(t, { 'a.txt': '1\n2\n3\n4\n5\n6\n7\n8\n', 'c.txt': '그대로 둠' }, (x) => x.all({ 'a.txt': '1\nAI\n3\n4\n5\n6\n8\n', 'new.txt': 'AI' }), { old: false });
});

test('같은 파일을 한 차례에 여러 번 고치고 모두 늦게 읽음: 첫 고침의 앞으로', (t) => {
  returns(t, { 'a.txt': '1\n2\n3\n' }, (x) => { x.all({ 'a.txt': '1\nAI\n3\n' }); x.all({ 'a.txt': '1\nAI 둘\n3\n' }); x.all({ 'a.txt': '머리\n1\nAI 둘\n3\n' }); });
  returns(t, { 'a.txt': '1\n2\n3\n4\n5\n' }, (x) => { x.all({ 'a.txt': 'AI\n2\n3\n4\n5\n' }); x.read(1); x.all({ 'a.txt': 'AI\n2\n3\n4\nAI\n' }); });
  returns(t, {}, (x) => { x.all({ 'new.txt': '1\n' }); x.all({ 'new.txt': '1\n2\n' }); }, { old: false });
  returns(t, { 'a.txt': '1\n2\n' }, (x) => { x.all({ 'a.txt': '1\nAI\n' }); x.all({ 'a.txt': { to: 'b.txt' } }); }, { old: false });
  // 지운 뒤 다시 만듦: 그 사이에 사람이 만든 파일을 덮었는지 Codex 도 알려 주지 않아서, 늦게 읽으면 못 한다고 하고 제때 읽으면 되돌아감
  for (const prompt of [true, false]) {
    const x = desk(t, { 'a.txt': '1\n' });
    for (const s of [null, 'AI\n']) { const e = x.edit({ 'a.txt': s }); if (prompt) x.read(); e.write(); e.done(); if (prompt) x.read(); }
    assert.deepEqual([press(x).undone, x.text('a.txt')], prompt ? [true, '1\n'] : [false, 'AI\n']);
  }
  returns(t, { 'a.txt': '1\n2\n' }, (x) => { x.all({ 'a.txt': '1\nAI\n' }); x.read(); x.all({ 'a.txt': '1\nAI 둘\n' }); x.all({ 'a.txt': '1\nAI 셋\n' }); });
  // 처음 글로 돌아옴·만들었다가 지움: 되돌릴 것이 없음
  const same = desk(t, { 'a.txt': '1\n' }), made = desk(t, {});
  same.all({ 'a.txt': 'AI\n' }); same.all({ 'a.txt': '1\n' }); made.all({ 'a.txt': 'AI\n' }); made.all({ 'a.txt': null });
  assert.deepEqual(same.save(), { saved: null, shown: [] });
  assert.deepEqual(made.save(), { saved: null, shown: [] });
});

test('보관할 수 없는 큰 파일을 덮거나 지워도, 제때 읽었으면 함께 고친 작은 파일은 되돌아가고 큰 파일은 그대로 남는다고 말함', (t) => {
  const big = `${'x'.repeat(999_999)}\n`.repeat(3), names = ['a.txt', 'b.txt', 'c.txt'];
  for (const how of ['new', 'old', 'none']) {
    const go = (what) => { const x = desk(t, { 'a.txt': '1\n', 'b.txt': big }, { how }), e = x.edit(what); x.read(); e.write(); e.done(); const { saved, undone } = press(x); return [undone, saved.files, saved.skipped, names.map(x.text)]; };
    for (const what of [{ 'a.txt': { to: 'b.txt' } }, { 'b.txt': { over: '1\n' }, 'a.txt': '2\n' }]) assert.deepEqual(go(what), [true, ['a.txt'], ['b.txt'], ['1\n', '1\n', null]], how);
    // 지울 때는 Codex 가 지운 글을 알려 줘서, 지문까지 맞으면 큰 파일도 돌아옴
    assert.deepEqual(go({ 'b.txt': null, 'a.txt': '2\n' }), how === 'new' ? [true, ['b.txt', 'a.txt'], [], ['1\n', big, null]] : [true, ['a.txt'], ['b.txt'], ['1\n', null, null]], how);
    assert.deepEqual(go({ 'b.txt': { to: 'c.txt' } }), [false, ['c.txt'], ['b.txt'], ['1\n', null, big]], '큰 파일의 하나뿐인 사본을 지우지 않음');
  }
});

test('사람이 고친 글: 쓰기 전에 고친 것은 되돌려도 남고, 쓴 뒤에 고친 것은 되돌리기가 지우지 않음', (t) => {
  const first = { 'a.txt': '1\n2\n3\n4\n5\n' };
  for (const early of [true, false]) {
    const x = desk(t, first), e = x.edit({ 'a.txt': '1\n2\n3\nAI\n5\n' });
    if (early) x.read();
    writeFileSync(x.at('a.txt'), '사람\n1\n2\n3\n4\n5\n');
    e.ok(); e.write({ 'a.txt': '사람\n1\n2\n3\nAI\n5\n' }); e.done();
    const { saved } = x.save();
    assert.equal(saved.unsure, undefined);
    x.back(saved);
    assert.equal(x.text('a.txt'), '사람\n1\n2\n3\n4\n5\n');
  }
  // 쓴 뒤, 끝났다는 알림을 읽기 전에 사람이 고침(알림을 제때 읽었어도)
  for (const early of [0, 1, 9]) for (const [write, mine] of [['1\nAI\n3\n4\n5\n', '1\nAI\n3\n4\n사람\n'], ['1\nAI\n3\n4\n5\n', '1\n사람\n3\n4\n5\n'], [null, '사람\n']]) {
    const x = desk(t, first), e = x.edit({ 'a.txt': write });
    x.read(early && 1); e.ok(); e.write(); if (early === 9) x.read(); writeFileSync(x.at('a.txt'), mine); e.done();
    const { saved } = x.save();
    let threw = false;
    try { if (saved) x.back(saved); } catch (err) { threw = err.code === 'undo_conflict'; }
    assert.match(x.text('a.txt'), /사람/);
    assert.ok(threw || !x.text('a.txt').includes('AI'), '말없이 빠지지 않음');
  }
});

test('가려낼 수 없으면 말없이 빠지지 않음: 앞서 본 원본이 있으면 그것을, 없으면 이름을 남기고 되돌리지 않음', (t) => {
  // 허용을 늦게 읽었는데 사람이 같은 줄까지 고침: 앞의 원본을 따로 저장할 수 있음
  const a = desk(t, { 'a.txt': '1\n2\n' }), e = a.edit({ 'a.txt': '1\nAI\n' });
  a.read(); e.ok(); e.write(); writeFileSync(a.at('a.txt'), '1\nAI 와 사람\n'); e.done();
  const one = a.save().saved;
  assert.deepEqual([one.files, one.unsure], [['a.txt'], true]);
  assert.throws(() => a.back(one), { code: 'undo_conflict' });
  assert.equal(Buffer.from(readUndoRecord(a.keep, one.id)[0].content, 'base64').toString(), '1\n2\n');
  // 시작부터 늦음: 원본을 본 적이 없음
  const lose = (x) => { const f = x.edit({ 'a.txt': '1\nAI\n' }); f.write(); writeFileSync(x.at('a.txt'), '1\nAI 와 사람\n'); f.done(); };
  const b = desk(t, { 'a.txt': '1\n2\n' });
  lose(b);
  const two = b.save();
  assert.deepEqual([two.saved.files, two.saved.paths, two.saved.skipped, two.saved.unsure, two.shown], [['a.txt'], [fileKey(b.at('a.txt'))], [], true, ['a.txt']]);
  assert.throws(() => b.back(two.saved), { code: 'undo_conflict' });
  assert.deepEqual(copyUndoFiles(b.root, readUndoRecord(b.keep, two.saved.id)), { folder: null, files: [] });
  assert.equal(b.text('a.txt'), '1\nAI 와 사람\n');
  // 다른 파일은 되돌리고, 이 파일은 "그대로 남음"
  const c = desk(t, { 'a.txt': '1\n2\n', 'c.txt': '처음' });
  c.all({ 'c.txt': 'AI' }); lose(c);
  const three = c.save().saved;
  assert.deepEqual([three.files, three.skipped, three.skippedPaths, three.unsure], [['c.txt'], ['a.txt'], [fileKey(c.at('a.txt'))], undefined]);
  c.back(three);
  assert.deepEqual([c.text('a.txt'), c.text('c.txt')], ['1\nAI 와 사람\n', '처음']);
  // 있던 파일을 새 파일로 덮음(Codex 의 Add 는 덮어써요): 되돌리며 지우지 않음
  const d = desk(t, { 'a.txt': '덮인 글' }, { times: true });
  const until = Date.now() + 40; while (Date.now() < until);
  const add = d.edit({ 'x.txt': 'AI' }); add.changes[0].path = d.at('a.txt'); writeFileSync(d.at('a.txt'), 'AI'); add.done();
  const four = d.save().saved;
  assert.deepEqual([four.files, four.unsure], [['a.txt'], true]);
  assert.throws(() => d.back(four), { code: 'undo_conflict' });
  assert.equal(d.text('a.txt'), 'AI');
});

test('링크·큰 파일·글이 아닌 파일: 늦게 읽어도 원본이라고 잘못 보관하지 않고, 실행 권한은 그대로', (t) => {
  const x = desk(t, { 'real.txt': '1\n', 'c.txt': '처음' });
  symlinkSync(x.at('real.txt'), x.at('a.txt'));
  x.all({ 'a.txt': 'AI\n' }); x.all({ 'c.txt': 'AI' });
  const link = x.save().saved;
  assert.deepEqual([link.files, link.skipped], [['c.txt'], ['a.txt']]);
  const y = desk(t, { 'a.txt': 'x\n'.repeat(1100 * 1024), 'c.txt': '처음' }), big = `${'x\n'.repeat(1100 * 1024)}AI\n`;
  const e = y.edit({ 'new.txt': '' }); e.changes[0].path = y.at('a.txt'); e.changes[0].kind = { type: 'update' }; e.changes[0].diff = '@@ -1126400 +1126400,2 @@\n x\n+AI\n'; writeFileSync(y.at('a.txt'), big); e.done(); y.all({ 'c.txt': 'AI' });
  assert.deepEqual([y.save().saved].map((s) => [s.files, s.skipped]), [[['c.txt'], ['a.txt']]]);
  const z = desk(t, { 'run.sh': '#!/bin/sh\n1\n' });
  chmodSync(z.at('run.sh'), 0o755);
  z.all({ 'run.sh': '#!/bin/sh\nAI\n' });
  z.back(z.save().saved);
  assert.deepEqual([z.text('run.sh'), statSync(z.at('run.sh')).mode & 0o777], ['#!/bin/sh\n1\n', 0o755]);
});

test('두 작업이 같은 파일을 고치고 둘 다 늦게 읽음: 나중 것은 그 고침만 되돌리고, 먼저 것은 뒤섞여 되돌리지 않음', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'undo-late-')));
  const a = desk(t, { 'a.txt': '1\n2\n3\n4\n5\n' }, { root }), b = desk(null, {}, { root });
  a.all({ 'a.txt': 'AI\n2\n3\n4\n5\n' }); b.all({ 'a.txt': 'AI\n2\n3\n4\nAI 둘\n' });
  assert.equal(press(a).undone, false);
  assert.equal(a.text('a.txt'), 'AI\n2\n3\n4\nAI 둘\n');
  assert.equal(press(b).undone, true);
  assert.equal(a.text('a.txt'), 'AI\n2\n3\n4\n5\n');
});

test('이름의 대소문자만 바꾼 고침을 늦게 읽어도 이름이 돌아옴', { skip: process.platform !== 'darwin' && '대소문자를 가리지 않는 디스크에서만' }, (t) => {
  for (const made of ['1\n', 'AI\n']) {
    const x = desk(t, { 'app.txt': '1\n' }), e = x.edit({ 'app.txt': { to: 'App.txt', text: made } });
    e.write({}, () => { renameSync(x.at('app.txt'), x.at('App.txt')); writeFileSync(x.at('App.txt'), made); }); e.done();
    const { saved } = x.save();
    assert.deepEqual([saved.files, saved.unsure], [['app.txt'], undefined]);
    x.back(saved);
    assert.equal(x.text('app.txt'), '1\n');
  }
});

// ---------- 재검토에서 나온 재현(되돌렸다고 하면서 사람의 글을 바꾸거나, 말없이 빠지던 것)
const HOWS = ['new', 'old', 'none'];
/** 되돌리지 않았고, 파일이 그대로이며, 단추와 까닭은 남음 */
function keeps(x, names, what) {
  const before = names.map(x.text), { saved, undone } = press(x);
  assert.deepEqual([!!saved, undone, saved?.unsure, typeof saved?.unknown], [true, false, true, 'string'], what);
  assert.deepEqual(names.map(x.text), before, what);
}
const TWIN = 'x\n  image: a\n  on: true\n  size: 1\ny\n  image: a\n  on: false\n  size: 1\n', TWIN_MADE = TWIN.replace('on: false', 'on: true'), TWIN_MINE = TWIN.replace('on: false', 'on: 사람');

test('같은 모양의 묶음이 둘: AI 가 고친 줄을 사람이 또 고쳤으면, 다른 자리의 같은 글을 AI 의 고침으로 보지 않음', (t) => {
  for (const how of HOWS) {
    const late = desk(t, { 'a.yml': TWIN }, { how }), e = late.edit({ 'a.yml': TWIN_MADE });
    e.write(); put(late.at('a.yml'), TWIN_MINE); e.done();
    keeps(late, ['a.yml'], `모두 늦게 ${how}`);
    const ok = desk(t, { 'a.yml': TWIN }, { how }), f = ok.edit({ 'a.yml': TWIN_MADE });
    ok.read(); f.ask(); f.ok(); f.write(); put(ok.at('a.yml'), TWIN_MINE); f.done();
    keeps(ok, ['a.yml'], `허용만 늦게 ${how}`);
    const gone = desk(t, { 'a.js': '}\n\nA\n}\n지울 줄\n\nB\n' }, { how }), g = gone.edit({ 'a.js': '}\n\nA\n}\n\nB\n' });
    g.write(); put(gone.at('a.js'), '}\n\nA\n}\n사람 줄\n\nB\n'); g.done();
    keeps(gone, ['a.js'], `지운 자리에 사람이 넣음 ${how}`);
    // 앞에서 같은 줄 수만큼 넣고 빼서, 줄 번호가 우연히 다른 묶음에 맞음
    const pad = desk(t, { 'a.yml': `1\n2\n3\n4\n${TWIN}` }, { how }), k = pad.edit({ 'a.yml': `1\n2\n3\n4\n${TWIN_MADE}` });
    k.write(); put(pad.at('a.yml'), `1\n2\n3\n4\n가\n나\n다\n라\n${TWIN_MINE}`); k.done();
    keeps(pad, ['a.yml'], `줄 번호가 우연히 맞음 ${how}`);
  }
});

test('끝에 줄바꿈이 없던 파일: AI 가 고친 뒤 사람이나 다른 작업이 맨 아래에 넣은 줄이 앞줄에 붙지 않음', (t) => {
  for (const how of HOWS) for (const mine of ['사람 9\n', '다른 작업\n']) {
    const x = desk(t, { 'a.txt': '하나\n끝' }, { how }), e = x.edit({ 'a.txt': '하나\nAI\n끝\n' });
    e.write(); put(x.at('a.txt'), `하나\nAI\n끝\n${mine}`); e.done();
    keeps(x, ['a.txt'], how);
  }
});

test('파일 시각이 알림보다 이르게 적혀도(시각이 거친 디스크·뒤로 간 시계·늦은 서버) 시각을 믿지 않음', (t) => {
  for (const how of HOWS) for (const ahead of [2000, 3600e3]) {
    const clock = () => Date.now() + ahead, first = '1\n2\n3\n', known = how !== 'none';
    const one = desk(t, { 'a.txt': first }, { how, clock });
    one.all({ 'a.txt': '1\nAI\n3\n' });
    assert.deepEqual([press(one).undone, one.text('a.txt')], [known, known ? first : '1\nAI\n3\n'], '한 번 고침');
    const two = desk(t, { 'a.txt': first }, { how, clock });
    two.all({ 'a.txt': '1\nAI\n3\n' }); two.read();
    const e = two.edit({ 'a.txt': '1\nAI\nAI 둘\n' }); two.read(); e.write(); e.done();
    assert.deepEqual([press(two).undone, two.text('a.txt')], [known, known ? first : '1\nAI\nAI 둘\n'], '첫째만 늦게');
  }
});

test('사람이 사이에 넣은 줄을 AI 가 지워 앞 고침의 글로 돌아옴: 사람의 줄이 빠진 채 됐다고 하지 않음', (t) => {
  for (const how of HOWS) {
    const made = '1\nAI\n3\n', x = desk(t, { 'a.txt': '1\n2\n3\n' }, { how });
    x.all({ 'a.txt': made }); put(x.at('a.txt'), `${made}사람\n`); x.all({ 'a.txt': made });
    keeps(x, ['a.txt'], how);
  }
});

test('덮고 지우고 다시 만든 파일, 기다리는 사이 사람이 만든 파일: 새 파일로 보고 지우지 않음', (t) => {
  for (const how of HOWS) {
    const x = desk(t, { 'a.txt': '원래 글\n' }, { how });
    x.all({ 'a.txt': { over: 'AI\n' } }); x.all({ 'a.txt': null }); x.all({ 'a.txt': 'AI 둘\n' });
    const { undone } = press(x);
    assert.equal(undone, false, how);
    assert.equal(x.text('a.txt'), 'AI 둘\n');
    for (const seen of [0, 1]) { // 1: 고침을 알린 것은 제때 읽음
      const y = desk(t, {}, { how }), e = y.edit({ 'n.txt': 'AI\n' });
      if (seen) y.read();
      e.ask(); put(y.at('n.txt'), '사람의 새 글\n'); e.ok(); e.write(); e.done();
      keeps(y, ['n.txt'], `${how} ${seen}`);
    }
    // 허용을 제때 읽어 사람의 글을 봤으면 그 글로
    const z = desk(t, {}, { how }), f = z.edit({ 'n.txt': 'AI\n' });
    z.read(); f.ask(); put(z.at('n.txt'), '사람의 새 글\n'); f.ok(); z.read(); f.write(); f.done();
    assert.deepEqual([press(z).undone, z.text('n.txt')], [true, '사람의 새 글\n']);
  }
});

test('AI 가 넣은 줄 바로 옆을 사람이 고쳐 쓰기 전처럼 보여도 말없이 빠지지 않음', (t) => {
  for (const how of HOWS) for (const over of [false, true]) {
    const x = desk(t, { 'a.txt': 'x\n\ny\n' }, { how }), e = x.edit({ 'a.txt': 'x\nAI\n\ny\n' });
    e.write(); put(x.at('a.txt'), 'x\n\nAI\n\ny\n'); if (!over) e.done();
    keeps(x, ['a.txt'], `${how} ${over ? '끝났다는 소식 없이 멈춤' : ''}`);
  }
});

test('한 고침이 같은 파일을 두 번 고쳤는데 마지막 것만 알린 옛 Codex: 앞의 고침을 남긴 채 됐다고 하지 않음', (t) => {
  const first = '1\n2\n3\n4\n5\n6\n7\n8\n', both = first.replace('2', 'AI 하나').replace('7', 'AI 둘');
  for (const how of HOWS) for (const early of [true, false]) {
    const x = desk(t, { 'a.txt': first }, { how }), e = x.edit({ 'a.txt': first.replace('7', 'AI 둘') });
    if (early) x.read();
    e.write({ 'a.txt': both }); e.done();
    keeps(x, ['a.txt'], `${how} ${early}`);
  }
});

test('제때 읽으면 차례 diff 가 없거나 옛 판이어도 되돌림: 덮은 파일·옮긴 뒤 또 고침·편집기로 다시 저장한 파일', (t) => {
  for (const how of HOWS) for (const [what, first, steps] of [
    ['덮음', { 'a.txt': '원래\n' }, [{ 'a.txt': { over: 'AI\n' } }]],
    ['옮기고 또 고침', { 'a.txt': '1\n2\n' }, [{ 'a.txt': { to: 'b.txt', text: '1\nAI\n' } }, { 'b.txt': '1\nAI\nAI 둘\n' }]],
    ['이름만 바꿈', { 'a.txt': '1\n2\n' }, [{ 'a.txt': { to: 'b.txt' } }]],
    ['지우고 다시 만듦', { 'a.txt': '1\n' }, [{ 'a.txt': null }, { 'a.txt': 'AI\n' }]],
  ]) {
    const x = desk(t, first, { how });
    if (what === '덮음') swapIn(x.at('a.txt'), first['a.txt']);
    for (const step of steps) { const e = x.edit(step); x.read(); e.write(); e.done(); x.read(); }
    assert.equal(press(x).undone, true, `${what} ${how}`);
    assert.deepEqual([x.text('a.txt'), x.text('b.txt')], [first['a.txt'], null], `${what} ${how}`);
  }
});

test('Claude 의 뒤섞인 파일이 지금 처음 글과 같으면, 함께 고친 다른 파일은 전처럼 되돌림', (t) => {
  const x = desk(t, { 'a.txt': '처음 a', 'b.txt': '처음 b' }), k = undoKeeper(x.keep, 's');
  const edit = (n, id, s) => { k.keep(x.at(n), { completionExpected: true, edit: id }); put(x.at(n), s); k.finished(x.at(n), id); };
  edit('b.txt', '1', 'AI b'); edit('a.txt', '2', 'AI a'); put(x.at('a.txt'), '사람 a'); edit('a.txt', '3', 'AI a2');
  k.keep(x.at('a.txt'), { completionExpected: true, edit: '4' }); put(x.at('a.txt'), '처음 a'); // 넷째 고침은 끝나기 전에 멈춤
  undoRestore(x.keep, k.save('x').id);
  assert.deepEqual([x.text('a.txt'), x.text('b.txt')], ['처음 a', '처음 b']);
});

test('되풀이되는 줄이 아주 많은 파일도 셈을 멈추고 모름으로: 앱이 멈추지 않음', () => {
  // 시간 대신 셈의 양으로 봐요(시험을 돌리는 Mac 의 바쁨에 흔들리지 않게). 한 번 확인의 양은 undoCodex.mjs WORK_MAX
  const file = '0\n'.repeat(900_000);
  for (const n of [1000, 100_000]) {
    const hunks = parsePatch(`@@ -10,2 +10,${n + 2} @@\n 0\n${'+0\n'.repeat(n)} 1\n`);
    for (const work of [(b) => sideOf(file, hunks, b), (b) => follows(file, file, hunks, b), (b) => [...unpatches(file, hunks, b, 12)].length]) { const b = budget(6_000_000), r = b.within(() => work(b)); assert.ok(r === null || r === false || r === 'neither' || r === 0, String(r)); }
  }
  const small = budget(1000);
  assert.equal(small.within(() => sideOf(file, parsePatch('@@ -1 +1 @@\n-0\n+1\n'), small)), null);
});

test('차례 diff 에서 파일마다의 지문을 읽음: 이름의 빈칸·한글, 새 파일·지운 파일·빈 파일·옮긴 파일, 머리글처럼 생긴 글', () => {
  const A = 'a'.repeat(40), B = 'b'.repeat(40), Z = '0'.repeat(40);
  const text = `diff --git a/가 b/나.txt b/가 b/나.txt\nindex ${A}..${B}\n--- a/가 b/나.txt\n+++ b/가 b/나.txt\n@@ -1 +1 @@\n-diff --git a/x b/x\n+index ${A}..${B}\n`
    + `diff --git a/new b/new\nnew file mode 100644\nindex ${Z}..${B}\n--- /dev/null\n+++ b/new\n@@ -0,0 +1 @@\n+1\ndiff --git a/empty b/empty\nnew file mode 100644\nindex ${Z}..${A}\n`
    + `diff --git a/old b/moved\nindex ${A}..${B}\n--- a/old\n+++ b/moved\n@@ -1 +1 @@\n-1\n+2\ndiff --git a/gone b/gone\ndeleted file mode 100644\nindex ${A}..${Z}\n--- a/gone\n+++ /dev/null\n@@ -1 +0,0 @@\n-1\n`;
  assert.deepEqual(diffFiles(text), [
    { from: '가 b/나.txt', to: '가 b/나.txt', left: A, right: B }, { from: 'new', to: 'new', left: Z, right: B }, { from: 'empty', to: 'empty', left: Z, right: A },
    { from: 'old', to: 'moved', left: A, right: B }, { from: 'gone', to: 'gone', left: A, right: Z },
  ]);
  assert.deepEqual(diffFiles(''), []);
});
