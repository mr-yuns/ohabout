// 내 AI 답의 활동 접기(Orca 처럼): 글 사이에 이어진 일을 한 줄로 접는 runParts, 그 줄의 요약 runSummary, 답 끝 "파일 N개 바뀜" 카드의 changedFiles
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs';
import { changedFiles, groupParts, runParts, runSummary } from '../src/lib/aiParts.js';

const tool = (id, group, status = 'done', extra = {}) => ({ id, kind: 'tool', group, status, label: 'x', target: id, ...extra });
const diff = (id, file, extra = {}) => ({ id, kind: 'diff', file, added: 1, removed: 0, diff: `+${id}`, status: 'done', ...extra });
const text = (id) => ({ id, kind: 'text', text: '글' });
const shape = (list) => list.map((p) => (p.kind === 'run' ? `R(${shape(p.items).join(',')})` : p.kind === 'group' ? `G${p.items.map((x) => x.id).join('')}` : p.id));

test('글·할 일·승인·알림·생각 사이에 이어진 일(2개부터)만 한 줄로 접고, 하나뿐이면 그대로', () => {
  const parts = [
    tool('a', 'read'), tool('b', 'read'), tool('c', 'command'), diff('d', 'x.js'), text('t'),
    tool('e', 'web'), { id: 'n', kind: 'notice', text: '알림' }, tool('f', 'read'), tool('g', 'read'),
    { id: 'th', kind: 'thinking', text: '' }, tool('h', 'mcp'), diff('i', 'y.js'), { id: 'td', kind: 'todo', items: [] }, { id: 'ap', kind: 'approval' },
  ];
  const out = runParts(groupParts(parts));
  // 같은 종류 묶음(Gab)은 접은 줄 안에 그대로, 묶음 하나뿐(Gfg)이면 접지 않음
  assert.deepEqual(shape(out), ['R(Gab,c,d)', 't', 'e', 'n', 'Gfg', 'th', 'R(h,i)', 'td', 'ap']);
  // 펼침 상태가 이어지게 접은 줄의 번호는 첫 일의 번호로(묶음이면 묶음의 첫 도구)
  assert.equal(out[0].id, 'run:a');
  assert.equal(out[6].id, 'run:h');
  assert.deepEqual(runParts([]), []);
  assert.deepEqual(shape(runParts([tool('a', 'read')])), ['a']);
});

test('접은 줄 요약: 처음 나온 순서대로 종류별 수, 고친 파일은 파일마다 한 번, 이름 없는 도구는 "도구 N번 씀"', () => {
  const run = runParts(groupParts([
    tool('c1', 'command'), tool('c2', 'command'), tool('r1', 'read'), tool('r2', 'read'), tool('r3', 'read'),
    diff('d1', 'a.js'), diff('d2', 'b.js'), diff('d3', 'a.js'), tool('c3', 'command'), tool('c4', 'command'), tool('m1', 'mcp'), tool('o1', 'other'),
  ]))[0];
  const s = runSummary(run.items);
  assert.equal(s.label, '명령 4개 실행함 · 파일 3개 읽음 · 파일 2개 고침 · 도구 2번 씀');
  assert.equal(s.status, 'done');
  assert.equal(s.target, '');
  assert.deepEqual(s.tail, []);
  assert.equal(s.count, 12);
});

test('접은 줄 요약: 실패·거절·멈춤은 뒤에 따로 세고, 머리 표시는 묶음과 같은 차례(멈춤 > 실패 > 거절)', () => {
  const s = runSummary([tool('a', 'command', 'error'), tool('b', 'read', 'denied'), diff('d', 'x.js'), tool('c', 'command', 'error')]);
  // 거절한 읽기는 하지 않은 일이라 머리 글에서 빼고 꼬리("1개 거절함")에만 셈(최종 디자인 검토 G3: 거절한 쓰기를 "파일 1개 고침"으로 셌음)
  assert.equal(s.label, '명령 2개 실행함 · 파일 1개 고침');
  assert.deepEqual(s.tail, [{ status: 'error', text: '2개 실패' }, { status: 'denied', text: '1개 거절함' }]);
  assert.equal(s.status, 'error');
  assert.equal(s.text, '명령 2개 실행함 · 파일 1개 고침 · 2개 실패 · 1개 거절함');
  assert.equal(runSummary([tool('a', 'command', 'error'), tool('b', 'read', 'stopped')]).status, 'stopped');
});

test('접은 줄 요약: 하는 중이면 지금 하는 일과 그 대상(마지막으로 시작한 일)', () => {
  const s = runSummary([tool('a', 'read'), tool('b', 'command', 'running', { target: 'npm test' })]);
  assert.deepEqual([s.status, s.label, s.target, s.text], ['running', '명령을 실행하는 중', 'npm test', '명령을 실행하는 중 · npm test']);
  assert.equal(runSummary([tool('a', 'read'), diff('d', 'src/a.js', { status: 'running' })]).text, '파일을 고치는 중 · src/a.js');
  // 이름 없는 도구는 대상 자리에 도구 이름을 둠
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.equal(runSummary([tool('a', 'read'), tool('b', 'other', 'running', { target: '', label: 'Skill' })]).text, '도구를 사용하는 중 · Skill');
  // 실패가 있으면 하는 중에도 뒤에 붙음
  assert.equal(runSummary([tool('a', 'read', 'error'), tool('b', 'web', 'running', { target: 'react' })]).text, '웹을 찾는 중 · react · 1개 실패');
  // 다른 조각은 건너뜀
  assert.equal(runSummary([text('t'), tool('a', 'read')]).label, '파일 1개 읽음');
});

test('바뀐 파일 카드: 끝난 고친 파일 + 폴더 견주기 변경을 경로마다 한 줄로(+/− 더함, 새 파일 표시, 나중 것이 이김)', () => {
  const parts = [
    diff('d1', 'a.js', { path: '/w/a.js', added: 3, removed: 1 }), tool('r', 'read'),
    diff('d2', 'b.js', { path: '/w/b.js', created: true, added: 5 }), diff('d3', 'a.js', { path: '/w/a.js', added: 2, removed: 2 }),
    diff('d4', 'c.js', { path: '/w/c.js', status: 'error' }), diff('d5', 'd.js', { path: '/w/d.js', status: 'denied' }),
  ];
  const c = changedFiles(parts, [diff('scan:e.txt', 'e.txt', { path: '/w/e.txt', added: 0, removed: 4 })]);
  assert.deepEqual(c.files.map((f) => [f.file, f.added, f.removed, f.created]), [['a.js', 5, 3, false], ['b.js', 5, 0, true], ['e.txt', 0, 4, false]]);
  assert.equal(c.files[0].part.id, 'd3');
  assert.equal(c.files[0].diff, '+d1\n+d3');
  assert.deepEqual([c.added, c.removed, c.command], [10, 7, true]);
  // 명령으로 바뀐 파일(폴더 견주기)이 없으면 되돌리기 안내를 붙이지 않음
  assert.equal(changedFiles(parts).command, false);
  // 연결한 모델이 고친 파일(e.changed 지만 scan: 이 아님)은 되돌리기에 잡히므로 안내하지 않음
  assert.equal(changedFiles([], [{ kind: 'diff', file: 'x', path: '/w/x', status: 'done', scanned: true }]).command, false);
  assert.deepEqual(changedFiles([], undefined).files, []);
  assert.deepEqual(changedFiles([tool('a', 'read')]).files, []);
});

test('화면: 답 맨 위만 접고(보조 AI 칸 안은 접지 않음), 접은 줄도 찾는 말이 있으면 펼침, 새 파일은 바뀐 파일 카드에서만', () => {
  const src = readFileSync(new URL('../src/components/AiParts.jsx', import.meta.url), 'utf8');
  // 자세히(보기 방식 verbose)는 묶지도 접지도 않음
  assert.match(src, /const grouped = verbose \? nested\.top : groupParts\(nested\.top\);/);
  assert.match(src, /const items = keepLines\(runs && !verbose \? runParts\(grouped\) : grouped, keep\.current\);/);
  assert.match(src, /<PartList parts=\{kids\} sid=\{`\$\{k\}\/sub`\} runs=\{false\} \/>/);
  assert.match(src, /<Fold k=\{k\} match=\{useFound\(r\)\} className="part-run"/);
  assert.match(src, /파일 \{n\}개 바뀜/);
  assert.ok(!/export function CreatedFiles/.test(src), '새 파일 칩은 바뀐 파일 카드의 "새 파일" 표시와 겹쳐 없앰');
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  // 펼침 표시는 줄 끝이 아니라 글 바로 뒤
  assert.match(css, /\.part-head \{ display: flex; align-items: center; gap: 7px; width: fit-content; max-width: 100%;/);
  assert.match(css, /\.part-caret \{ flex: none; color: var\(--muted\); display: inline-flex; \}/);
});

// Codex 는 명령을 셸 껍데기(`/bin/zsh -lc "…"`)로 감싸 보냅니다. 도구 줄에는 실제 명령만 보입니다(잘려서 닫는 따옴표가 없어도).
test('도구 대상에서 셸 껍데기를 벗깁니다', async () => {
  const { shownTarget } = await import('../src/lib/aiParts.js');
  assert.equal(shownTarget('/bin/zsh -lc "npm test"'), 'npm test');
  assert.equal(shownTarget("bash -c 'ls -la'"), 'ls -la');
  assert.equal(shownTarget('/bin/zsh -lc "find /Users/a/.codex/agents /Users/a/.omx/back'), 'find /Users/a/.codex/agents /Users/a/.omx/back');
  assert.equal(shownTarget('npm run build'), 'npm run build');
  assert.equal(shownTarget('src/app.js'), 'src/app.js');
});

// 이미 답한 승인 줄(승인함·거절함)은 일의 한 부분이라 함께 접고, 기다리는 승인 카드는 접지 않습니다.
test('답한 승인은 활동 묶음에 들어가고 요약에 "승인 N번"·"N개 거절함"으로 셉니다', () => {
  const t = (id, group, extra = {}) => ({ id, kind: 'tool', group, status: 'done', target: id, ...extra });
  const ok = { id: 'a1', kind: 'approval', state: 'once', tool: 'Bash' };
  const no = { id: 'a2', kind: 'approval', state: 'deny', tool: 'Bash' };
  const wait = { id: 'a3', kind: 'approval', state: 'pending', tool: 'Bash' };
  const [run] = runParts(groupParts([t('r1', 'read'), ok, t('c1', 'command'), no]));
  assert.equal(run.kind, 'run');
  assert.equal(run.items.length, 4);
  const s = runSummary(run.items);
  assert.equal(s.label, '파일 1개 읽음 · 승인 1번 · 명령 1개 실행함');
  assert.deepEqual(s.tail.map((x) => x.text), ['1개 거절함']);
  const out = runParts(groupParts([t('r1', 'read'), t('r2', 'command'), wait]));
  assert.equal(out.at(-1), wait, '기다리는 승인 카드는 따로 남음');
});

// 거절한 승인 줄과 그 도구(거절함)는 같은 일이라 한 번만 셉니다(아이폰 Xs 실기기에서 "1개 실패 · 1개 거절함"이 함께 보였음).
test('거절·멈춘 승인과 그 도구는 꼬리에서 한 번만 셉니다', () => {
  const no = { id: 'a1', kind: 'approval', state: 'deny', tool: 'Bash' };
  const s = runSummary([tool('r1', 'read'), tool('c1', 'command', 'denied'), no]);
  // 거절한 명령은 실행하지 않았으므로 "명령 1개 실행함"으로 세지 않음(G3)
  assert.equal(s.text, '파일 1개 읽음 · 1개 거절함');
  assert.equal(s.status, 'denied');
  const two = runSummary([tool('c1', 'command', 'denied'), no, tool('c2', 'command', 'denied'), { ...no, id: 'a2' }]);
  assert.deepEqual(two.tail.map((x) => x.text), ['2개 거절함']);
  const stop = runSummary([tool('c1', 'command', 'stopped'), { id: 'a3', kind: 'approval', state: 'stopped', tool: 'Bash' }]);
  assert.deepEqual(stop.tail.map((x) => x.text), ['1개 멈춤']);
});
