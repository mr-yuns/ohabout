// 왼쪽 목록의 시각과 차례는 마지막 사람 말이나 답의 때예요(S2A-36). 진짜 기록 파일의 모양만 흉내 낸 임시 파일로 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeRow, SessionSource } from '../electron/soloSessions.mjs';
import { lastTurnAt, withLastTurns } from '../electron/claudeLastTurn.mjs';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = (min) => new Date(Date.UTC(2026, 11, 26, 7, min)).toISOString();
const ms = (min) => Date.parse(T(min));
const user = (min, content, more = {}) => ({ type: 'user', timestamp: T(min), message: { role: 'user', content }, ...more });
const answer = (min, more = {}, message = {}) => ({ type: 'assistant', timestamp: T(min), message: { role: 'assistant', model: 'claude', content: [{ type: 'text', text: '네' }], ...message }, ...more });
const TAIL = [{ type: 'api-request-route', timestamp: T(50) }, { type: 'cost-state', timestamp: T(50) }];

function place(t) {
  const configDir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'ohabout-lastturn-')));
  t.after(() => fs.rmSync(configDir, { recursive: true, force: true }));
  const put = (n, lines, { cwd = '/w/app', dir = '-w-app' } = {}) => {
    const d = join(configDir, 'projects', dir);
    fs.mkdirSync(d, { recursive: true });
    const file = join(d, `${id(n)}.jsonl`);
    fs.writeFileSync(file, lines.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n') + '\n');
    return { sessionId: id(n), cwd, file };
  };
  const info = (s) => { const st = fs.statSync(s.file); return { sessionId: s.sessionId, cwd: s.cwd, summary: '작업', lastModified: Math.round(st.mtimeMs), fileSize: st.size }; };
  return { configDir, put, info };
}

test('쉬던 Claude 가 끝나며 파일 끝에 자기 줄을 써도 목록의 시각과 차례는 마지막 말의 때 그대로예요', async (t) => {
  const p = place(t);
  const old = p.put(1, [user(1, '첫 말'), answer(3)]);
  const late = p.put(2, [user(5, '둘째 말'), answer(8)]);
  const cache = new Map();
  const source = new SessionSource({ api: { listClaude: async () => withLastTurns([old, late].map(p.info), { configDir: p.configDir, cache }) } });
  const rows = async () => (await source.refresh({ only: 'claude' })).claude.map((r) => [r.id, r.at]);
  const want = [[id(2), ms(8)], [id(1), ms(3)]];
  assert.deepEqual(await rows(), want);
  fs.appendFileSync(old.file, `${TAIL.map((x) => JSON.stringify(x)).join('\n')}\n`); // 앱을 끄거나 쉬는 프로그램이 끝남
  assert.deepEqual(await rows(), want, '말이 없으면 그대로');
  fs.appendFileSync(old.file, `${JSON.stringify(user(20, '다시'))}\n`);
  assert.deepEqual(await rows(), [[id(1), ms(20)], [id(2), ms(8)]], '말하면 위로');
});

test('사람 말과 답만 세어요: 도구 결과·끼워 넣은 글·보조 에이전트·이어 열며 채운 줄은 빼고, 긴 줄 너머의 말도 찾아요', async (t) => {
  const p = place(t);
  const at = (n, ...lines) => lastTurnAt(p.put(n, [user(1, '말'), answer(2), ...lines]).file);
  assert.equal(await at(1, user(9, [{ type: 'tool_result', tool_use_id: 'a', content: 'x' }])), ms(2));
  assert.equal(await at(2, user(9, '<task-notification>\n끝\n</task-notification>'), user(9, '<system-reminder>\n알림\n</system-reminder>')), ms(2));
  assert.equal(await at(3, user(9, '메타', { isMeta: true }), user(9, '줄임', { isCompactSummary: true }), answer(9, { isSidechain: true }), answer(9, {}, { model: '<synthetic>' })), ms(2));
  assert.equal(await at(4, answer(9, { isApiErrorMessage: true }, { model: '<synthetic>' })), ms(9), '오류로 끝난 답');
  assert.equal(await at(5, user(9, [{ type: 'image', source: {} }])), ms(9), '이미지만 보낸 말');
  assert.equal(await at(6, user(9, '<command-name>/context</command-name>')), ms(9), '명령도 내 말');
  assert.equal(await at(7, user(9, [{ type: 'tool_result', tool_use_id: 'a', content: 'x'.repeat(600 * 1024) }]), ...TAIL), ms(2), '끝의 큰 줄 너머');
  assert.equal(await at(8, '{"type":"assistant", 깨진 줄'), ms(2));
});

test('말의 때를 모르면 파일 시각을 써요(말이 없는 파일·없는 파일·바로 가기). 폴더 이름이 다른 자리의 파일도 찾아요', async (t) => {
  const p = place(t);
  const empty = p.put(1, TAIL);
  const moved = p.put(2, [answer(4)], { cwd: '/w/other', dir: '-w-worktree' });
  const link = p.put(3, [answer(4)]);
  fs.renameSync(link.file, `${link.file}.real`);
  fs.symlinkSync(`${link.file}.real`, link.file);
  const gone = { sessionId: id(4), cwd: '/w/app', summary: '작업', lastModified: 77 };
  const rows = (await withLastTurns([p.info(empty), p.info(moved), p.info(link), gone], { configDir: p.configDir, cache: new Map() })).map((s) => claudeRow(s).at);
  assert.deepEqual(rows, [p.info(empty).lastModified, ms(4), p.info(link).lastModified, 77]);
});

test('바뀌지 않은 파일은 다시 읽지 않아요(작업이 많아도 목록이 느려지지 않게)', async (t) => {
  const p = place(t);
  const all = Array.from({ length: 40 }, (_, i) => p.put(i + 1, [answer(i % 50)]));
  const cache = new Map();
  let n = 0;
  const read = (file) => { n += 1; return lastTurnAt(file); };
  const list = () => withLastTurns(all.map(p.info), { configDir: p.configDir, cache, read });
  assert.deepEqual((await list()).map((s) => s.turnAt), all.map((_, i) => ms(i % 50)));
  assert.equal(n, 40);
  await list();
  assert.equal(n, 40);
  fs.appendFileSync(all[7].file, `${JSON.stringify(answer(55))}\n`);
  assert.equal((await list())[7].turnAt, ms(55));
  assert.equal(n, 41);
});

test('이번에만 읽지 못한 기록은 모른다고 기억하지 않아, 파일이 그대로여도 다음 목록에서 제 시각이 보여요', async (t) => {
  const p = place(t); const cache = new Map();
  const [here, moved, never] = [p.put(1, [user(1, '말'), answer(3)]), p.put(2, [answer(4)], { dir: '-w-other' }), p.put(3, TAIL)];
  const list = async () => (await withLastTurns([here, moved, never].map(p.info), { configDir: p.configDir, cache })).map((s) => s.turnAt);
  const other = join(p.configDir, 'projects', '-w-other');
  const infos = [here, moved, never].map(p.info);
  fs.chmodSync(here.file, 0o000); fs.chmodSync(other, 0o000); // 파일과, 다른 자리의 폴더
  assert.deepEqual((await withLastTurns(infos, { configDir: p.configDir, cache })).map((s) => s.turnAt), [undefined, undefined, undefined]);
  assert.deepEqual([...cache.keys()], [never.sessionId], '다 읽었는데 말이 없는 것만 기억함');
  fs.chmodSync(here.file, 0o600); fs.chmodSync(other, 0o700);
  assert.deepEqual(await list(), [ms(3), ms(4), undefined]);
  // 읽다가 끊긴 것(열리기는 함)도 같음
  const once = new Map(); let broken = true;
  const read = async (file) => (broken ? undefined : lastTurnAt(file));
  await withLastTurns([p.info(here)], { configDir: p.configDir, cache: once, read }); broken = false;
  assert.equal((await withLastTurns([p.info(here)], { configDir: p.configDir, cache: once, read }))[0].turnAt, ms(3));
});
