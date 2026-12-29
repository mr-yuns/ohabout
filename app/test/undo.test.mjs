import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkUndoSequence, undoKeeper, undoRestore } from '../electron/undo.mjs';
import { fileKey } from '../electron/pathCase.mjs';

test('다른 세션의 나중 편집이 있으면 그 파일과 같은 작업의 나머지 파일, 되돌릴 기록을 모두 유지한다', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'undo-collaboration-'));
  const dir = join(tmp, 'undo'), first = join(tmp, '일정.txt'), second = join(tmp, '동료 메모.txt');
  try {
    writeFileSync(first, '원래 일정');
    const k = undoKeeper(dir);
    k.keep(first);
    k.keep(second);
    writeFileSync(first, 'AI 일정');
    writeFileSync(second, 'AI 메모');
    const record = k.save();
    writeFileSync(second, '동료가 고친 메모');
    assert.throws(() => undoRestore(dir, record.id), /동료 메모\.txt/);
    assert.equal(readFileSync(first, 'utf8'), 'AI 일정');
    assert.equal(readFileSync(second, 'utf8'), '동료가 고친 메모');
    assert.ok(existsSync(join(dir, record.id + '.json')));
    writeFileSync(second, 'AI 메모');
    assert.equal(undoRestore(dir, record.id), 2);
    assert.equal(readFileSync(first, 'utf8'), '원래 일정');
    assert.ok(!existsSync(second));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('도구가 끝나고 답이 완성되기 전의 편집을 AI가 만든 결과로 기록하지 않는다', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'undo-turn-'));
  const dir = join(tmp, 'undo'), path = join(tmp, '자료.txt');
  try {
    writeFileSync(path, '처음');
    const keeper = undoKeeper(dir);
    keeper.keep(path, { completionExpected: true });
    writeFileSync(path, 'AI 편집');
    keeper.finished(path);
    writeFileSync(path, '다른 세션에서 수정');
    const saved = keeper.save();
    assert.throws(() => undoRestore(dir, saved.id), { code: 'undo_conflict' });
    assert.equal(readFileSync(path, 'utf8'), '다른 세션에서 수정');
    writeFileSync(path, 'AI 편집');
    assert.equal(undoRestore(dir, saved.id), 1);
    assert.equal(readFileSync(path, 'utf8'), '처음');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('같은 차례의 두 편집 사이에 동료가 쓴 내용이 있거나 완료 이벤트를 못 받은 경우에도 원본만 따로 복구할 수 있다', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'undo-mixed-'));
  const dir = join(tmp, 'undo'), path = join(tmp, '자료.txt');
  try {
    for (const interrupted of [true, false]) {
      writeFileSync(path, '처음');
      const keeper = undoKeeper(dir);
      keeper.keep(path, { completionExpected: true });
      writeFileSync(path, 'AI 편집');
      if (!interrupted) {
        keeper.finished(path);
        writeFileSync(path, '동료의 중간 수정');
        keeper.keep(path, { completionExpected: true });
        writeFileSync(path, '동료의 중간 수정과 AI 추가');
        keeper.finished(path);
      }
      const current = readFileSync(path, 'utf8');
      const saved = keeper.save();
      assert.throws(() => undoRestore(dir, saved.id), { code: 'undo_conflict' });
      assert.equal(readFileSync(path, 'utf8'), current);
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('되돌리기: 고치기 전 내용으로 돌리고, 새로 만든 파일은 지우며, 같은 파일은 처음 내용만 보관', () => {
  const work = mkdtempSync(join(tmpdir(), 'undo-work-'));
  const dir = join(mkdtempSync(join(tmpdir(), 'undo-keep-')), 'undo');
  try {
    const a = join(work, 'a.txt');
    const b = join(work, 'new.txt');
    writeFileSync(a, '처음');
    const keeper = undoKeeper(dir);
    keeper.keep(a);
    writeFileSync(a, '한 번 고침');
    keeper.keep(a); // 두 번째는 무시
    keeper.keep(b); // 아직 없는 파일
    const same = join(work, 'same.txt');
    writeFileSync(same, '그대로');
    keeper.keep(same); // 고치려다 거절되어 그대로인 파일: 되돌리기 대상에 넣지 않습니다.
    keeper.keep(join(work, 'never.txt')); // 만들려다 거절되어 끝내 생기지 않은 파일: 넣지 않습니다(나중에 생긴 같은 이름의 파일을 지우지 않게).
    keeper.keep(undefined); // 경로가 아닌 값은 무시합니다.
    writeFileSync(a, '두 번 고침');
    writeFileSync(b, '새 파일');
    const saved = keeper.save('c1700000000000');
    // 보관 이름은 범위(tag)와 UUID: 채널과 홈이 같은 때에 저장해도 겹치지 않음
    assert.match(saved.id, /^ai-[0-9a-f-]{36}$/);
    assert.deepEqual({ ...saved, id: 'x' }, { version: 2, id: 'x', files: ['a.txt', 'new.txt'], paths: [fileKey(a), fileKey(b)], skipped: [] });
    assert.equal(undoRestore(dir, saved.id), 2);
    assert.equal(readFileSync(a, 'utf8'), '처음');
    assert.equal(existsSync(b), false);
    assert.deepEqual(readdirSync(dir), []); // 한 번 쓰면 보관분을 지웁니다.
    assert.throws(() => undoRestore(dir, saved.id), /남아 있지 않아요/);
    assert.throws(() => undoRestore(dir, '../x'), /찾지 못했어요/);
    assert.equal(undoKeeper(dir).save('c1'), null); // 고친 파일이 없으면 남기지 않습니다.
  } finally {
    rmSync(work, { recursive: true, force: true });
    rmSync(join(dir, '..'), { recursive: true, force: true });
  }
});

test('보관 이름: 채널(room<번호>)과 홈(solo)이 같은 때에 저장해도 겹치지 않고, 옛 이름(c<시각>)도 그대로 되돌림', () => {
  const dir = mkdtempSync(join(tmpdir(), 'undo-tag-'));
  const work = mkdtempSync(join(tmpdir(), 'undo-work-'));
  try {
    const f = join(work, 'a.txt');
    writeFileSync(f, '처음');
    const k1 = undoKeeper(dir, 'room7');
    const k2 = undoKeeper(dir, 'solo');
    k1.keep(f);
    k2.keep(f);
    writeFileSync(f, '고침');
    const s1 = k1.save('c1');
    const s2 = k2.save('c1');
    assert.match(s1.id, /^room7-/);
    assert.match(s2.id, /^solo-/);
    assert.notEqual(s1.id, s2.id);
    writeFileSync(join(dir, 'c1700000000000.json'), JSON.stringify([{ path: f, existed: true, content: Buffer.from('옛 보관').toString('base64') }]));
    assert.equal(undoRestore(dir, 'c1700000000000'), 1);
    assert.equal(readFileSync(f, 'utf8'), '옛 보관');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
});

test('연속된 작업은 같은 파일의 중간 상태까지 검산한 후 최신 작업부터 되돌린다', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'undo-sequence-'));
  const dir = join(tmp, 'undo'), path = join(tmp, '기획.md');
  try {
    writeFileSync(path, '첫 상태');
    const edit = text => {
      const k = undoKeeper(dir);
      k.keep(path);
      writeFileSync(path, text);
      return k.save().id;
    };
    const first = edit('중간 상태');
    const second = edit('최종 상태');
    checkUndoSequence(dir, [second, first]);
    assert.equal(readFileSync(path, 'utf8'), '최종 상태');
    assert.throws(() => checkUndoSequence(dir, [second,'missing']), /남아 있지/);
    // 두 작업 사이에 다른 세션이 고친 중간 상태는 세 번째 기록의 원본으로 보존됩니다.
    writeFileSync(path, '별도 편집');
    const third = edit('최종 상태 2');
    assert.throws(() => checkUndoSequence(dir, [third, second]), { code: 'undo_conflict' });
    assert.equal(readFileSync(path, 'utf8'), '최종 상태 2');
    undoRestore(dir, third);
    assert.equal(readFileSync(path, 'utf8'), '별도 편집');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('작업 폴더가 다른 위치로 연결되면 내용이 같아도 연결된 파일을 변경하지 않는다', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'undo-folders-'));
  try {
    const project = join(tmp, '프로젝트'), other = join(tmp, '다른 폴더');
    const target = join(project, '자료.txt'), dir = join(tmp, 'undo');
    mkdirSync(project);
    mkdirSync(other);
    writeFileSync(target, '원본');
    const k = undoKeeper(dir);
    k.keep(target);
    writeFileSync(target, '완료');
    const snap = k.save();
    renameSync(project, join(tmp, '이전 프로젝트'));
    symlinkSync(other, project);
    writeFileSync(join(other, '자료.txt'), '완료');
    assert.throws(() => undoRestore(dir, snap.id), {code:'undo_conflict'});
    assert.equal(readFileSync(join(other, '자료.txt'), 'utf8'), '완료');
  } finally { rmSync(tmp, { recursive:true, force:true }); }
});

test('같은 파일을 두 고침이 겹쳐 쓰면 섞인 것으로 보고, 한 고침이 같은 파일을 두 이름으로 알리면 섞이지 않음', { skip: process.platform !== 'darwin' && '대소문자를 가리지 않는 디스크에서만' }, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ohabout-undo-edit-'));
  try {
    const at = (n) => join(tmp, n);
    const run = (first, second) => {
      writeFileSync(at('App.js'), '1');
      const k = undoKeeper(join(tmp, 'undo'));
      k.keep(at('App.js'), { completionExpected: true, ...first });
      k.keep(at('app.js'), { completionExpected: true, ...second });
      writeFileSync(at('App.js'), '2');
      k.finished(at('App.js')); k.finished(at('app.js'));
      return !!k.save().unsure;
    };
    assert.equal(run({ edit: 'f1' }, { edit: 'f1' }), false);
    assert.equal(run({ edit: 'f1' }, { edit: 'f2' }), true, '다른 고침');
    assert.equal(run({}, {}), true, '번호를 모르는 고침');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('두 차례가 같은 파일을 다른 대소문자로 적었어도 이어서 되감고, 사이에 다른 편집이 있으면 거절', { skip: process.platform !== 'darwin' && '대소문자를 가리지 않는 디스크에서만' }, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ohabout-undo-case-')), dir = join(tmp, 'undo');
  try {
    const edit = (n, text) => { const k = undoKeeper(dir), p = join(tmp, n); k.keep(p, { completionExpected: true }); writeFileSync(p, text); k.finished(p); return k.save().id; };
    writeFileSync(join(tmp, 'App.js'), 'A');
    const first = edit('App.js', 'B'), second = edit('app.js', 'C');
    checkUndoSequence(dir, [second, first]);
    writeFileSync(join(tmp, 'App.js'), '다른 편집');
    assert.throws(() => checkUndoSequence(dir, [second, first]), { code: 'undo_conflict' });
    const third = edit('App.js', 'D');
    assert.throws(() => checkUndoSequence(dir, [third, second]), { code: 'undo_conflict' }, '둘 사이의 다른 편집');
    undoRestore(dir, third);
    assert.equal(readFileSync(join(tmp, 'App.js'), 'utf8'), '다른 편집');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
