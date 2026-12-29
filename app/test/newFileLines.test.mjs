// 새로 만든 파일의 +/−: 만든 뒤 같은 차례에 고친 줄을 "−1"로 세지 않고 끝에 남은 줄 수만 보여요(실제로 16줄 파일이 "+17 −1"로 보였음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedFiles } from '../src/lib/aiParts.js';
import { outputsOf } from '../src/lib/sessionInfo.js';
import { agentFiles } from '../src/lib/agentDetail.js';
import { slimAgentLog } from '../electron/remoteAi.mjs';
import { diffStats, lineDiff } from '../electron/ai/feed.mjs';
import { lineDiff as scanDiff } from '../electron/folderChanges.mjs';
import { codexChangeDiff } from '../electron/ai/codex.mjs';

let n = 0;
const part = (added, removed, extra = {}) => ({ id: `d${++n}`, kind: 'diff', status: 'done', file: 'a.js', path: '/w/a.js', added, removed, ...extra });
const NEW = { created: true };
// [이름, 고침들, 보일 줄: [더함, 지움, 새 파일]]
const TABLE = [
  ['만들기만', [part(16, 0, NEW)], [16, 0, true]],
  ['만든 뒤 한 줄 고침', [part(16, 0, NEW), part(1, 1)], [16, 0, true]],
  ['만든 뒤 줄을 지움', [part(16, 0, NEW), part(0, 6)], [10, 0, true]],
  ['빈 파일을 만듦', [part(0, 0, NEW)], [0, 0, true]],
  ['만들었다가 비움', [part(5, 0, NEW), part(0, 5)], [0, 0, true]],
  ['있던 파일을 고침', [part(3, 1), part(1, 1)], [4, 2, false]],
  ['있던 파일을 지움', [part(0, 7)], [0, 7, false]],
  ['있던 파일을 지웠다가 다시 만듦', [part(0, 7), part(9, 0, NEW)], [9, 7, false]],
];
const look = (f) => [f.added, f.removed, !!f.created];

test('줄 수 표: 답의 바뀐 파일 카드·정보 칸의 결과물·보조 에이전트(Mac·폰)가 같은 값', () => {
  for (const [name, parts, want] of TABLE) {
    const card = changedFiles(parts);
    assert.deepEqual(look(card.files[0]), want, `${name}: 카드`);
    assert.deepEqual([card.added, card.removed], want.slice(0, 2), `${name}: 카드의 합`);
    assert.deepEqual(look(changedFiles(parts.slice(0, -1), parts.slice(-1)).files[0]), want, `${name}: 폴더 견주기로 찾음`);
    assert.deepEqual(look(outputsOf([{ type: 'ai', parts }], null)[0]), want, `${name}: 결과물`);
    assert.deepEqual(look(agentFiles(null, parts)[0]), want, `${name}: 보조 에이전트`);
    assert.deepEqual(look(slimAgentLog({ id: 'a', source: 'claude', items: parts }).files[0]), want, `${name}: 폰의 보조 에이전트`);
  }
});

test('만든 뒤 이름을 바꾸고 고쳐도 새 파일 하나', () => {
  const { files } = changedFiles([part(16, 0, NEW), part(1, 1, { file: 'b.js', path: '/w/b.js', from: '/w/a.js' })]);
  assert.deepEqual(files.map((f) => [f.file, ...look(f)]), [['b.js', 16, 0, true]]);
});

test('파일 전체의 줄 수: 끝 줄바꿈이 있든 없든 같고, 빈 파일은 0, 줄바꿈뿐인 파일은 1(git 과 같음). 지운 파일도', () => {
  for (const [text, lines] of [['a\nb', 2], ['a\nb\n', 2], ['a\r\nb\r\n', 2], ['', 0], ['\n', 1], ['\n\n', 2], ['a\n\n', 2]]) {
    const say = JSON.stringify(text);
    const got = (diff) => { const s = diffStats(diff); return [s.added, s.removed]; };
    assert.deepEqual(got(lineDiff('', text)), [lines, 0], `도구로 만듦 ${say}`);
    assert.deepEqual(got(lineDiff(text, '')), [0, lines], `도구로 지움 ${say}`);
    assert.deepEqual(got(scanDiff(null, text)), [lines, 0], `명령으로 만듦 ${say}`);
    assert.deepEqual(got(scanDiff(text, null)), [0, lines], `명령으로 지움 ${say}`);
    assert.deepEqual(got(codexChangeDiff({ kind: { type: 'add' }, diff: text })), [lines, 0], `Codex 가 만듦 ${say}`);
    assert.deepEqual(got(codexChangeDiff({ kind: { type: 'delete' }, diff: text })), [0, lines], `Codex 가 지움 ${say}`);
  }
});
