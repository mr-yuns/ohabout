// ACP 홈 대화 기록(electron/agentChats.mjs): 이 Mac 에 세션마다 파일 하나로 남기고 다시 읽습니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, appendFileSync, utimesSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentChats } from '../electron/agentChats.mjs';

const dir = () => join(mkdtempSync(join(tmpdir(), 'ohabout-chats-')), 'agent-chats');

test('내 말·답을 남기고 같은 모양의 기록 줄로 읽습니다', () => {
  const c = new AgentChats(dir());
  c.append('solo:cursor:1', { type: 'me', text: '고쳐 줘', files: [{ name: 'a.png' }] });
  c.append('solo:cursor:1', { type: 'ai', text: '고쳤어요', parts: [{ id: 'c1', kind: 'tool', status: 'running', output: '', input: '' }, { id: 't1', kind: 'text', text: '고쳤어요' }], usage: { used: 1, window: 10 } });
  const rows = c.read('solo:cursor:1');
  assert.deepEqual(rows.map((r) => r.type), ['me', 'ai']);
  assert.ok(rows.every((r) => r.history && /^h-/.test(r.id)));
  assert.equal(rows[0].files.length, 1);
  assert.equal(rows[1].parts.length, 1, '답 글은 조각에서 빼고 text 로');
  assert.equal(rows[1].parts[0].status, 'stopped', '하는 중이던 도구는 멈춘 것으로');
  assert.equal(c.lastPrompt('solo:cursor:1'), '고쳐 줘');
  assert.deepEqual(c.read('solo:cursor:2'), []);
});

test('파일은 나만 읽을 수 있고, 깨진 줄은 넘기며, 지우고 옮길 수 있습니다', () => {
  const c = new AgentChats(dir());
  c.append('k', { type: 'me', text: '하나' });
  assert.equal(statSync(c.path('k')).mode & 0o777, 0o600);
  appendFileSync(c.path('k'), '{깨짐\n');
  c.append('k', { type: 'error', text: '실패', stopped: true });
  assert.deepEqual(c.read('k').map((r) => r.type), ['me', 'error']);
  c.copy('k', 'k2');
  assert.equal(c.read('k2').length, 2);
  c.remove('k');
  assert.deepEqual(c.read('k'), []);
  c.append('k', { type: 'nope', text: 'x' });
  assert.deepEqual(c.read('k'), []);
});

test('파일 이름은 세션 키를 그대로 쓰지 않습니다(경로 문자 막음)', () => {
  const c = new AgentChats(dir());
  assert.match(c.path('../../etc/passwd'), /[0-9a-f]{32}\.jsonl$/);
});

test('로그인이 풀려 난 실패는 앱을 다시 켜도 어느 플랫폼인지 알고, 그 실패가 어느 요청의 것인지도 알아요', () => {
  const c = new AgentChats(dir());
  c.append('k', { type: 'me', text: '하나' });
  c.append('k', { type: 'error', text: '로그인이 필요해요.', login: 'grok' });
  c.append('k', { type: 'me', text: '둘' });
  c.append('k', { type: 'ai', text: '답' });
  const rows = c.read('k');
  assert.equal(rows[1].login, 'grok');
  assert.equal(rows[1].userEntryId, rows[0].id, '[로그인]·[다시 하기]는 요청에 붙은 실패에만 보여요');
  assert.ok(!('login' in rows[3]) && !('userEntryId' in rows[3]));
});

// 보낸 파일이 있는 폴더(aiFiles.mjs commit 이 만드는 것과 같은 모양)
function sentFiles(names, extra = {}) {
  const from = mkdtempSync(join(tmpdir(), 'ohabout-sent-'));
  const files = names.map((name, i) => ({ name, file: `${i + 1}-${name}`, size: name.length, mime: 'image/png', image: true, ...extra }));
  for (const f of files) writeFileSync(join(from, f.file), f.name, { mode: 0o644 });
  return { files, batch: randomUUID(), dir: from };
}
const copies = (c) => { try { return readdirSync(c.dir).filter((n) => n.endsWith('.files')); } catch { return []; } };

test('붙였던 파일: 보낸 폴더가 비워져도 기록 옆 사본에서 다시 찾고, 나만 읽을 수 있어요', () => {
  const c = new AgentChats(dir());
  const sent = sentFiles(['a.png', 'b.png'], { placeOk: 'f00' });
  c.append('k', { type: 'me', text: '이 그림대로', ...sent });
  c.append('k', { type: 'error', text: '실패' });
  rmSync(sent.dir, { recursive: true });
  const [me] = new AgentChats(c.dir).read('k');
  assert.deepEqual([me.batch, me.files], [sent.batch, sent.files]);
  assert.ok(!('dir' in me), '이 Mac 의 경로는 기록에 남기지 않음');
  const at = c.filePath('k', { batch: me.batch, file: me.files[1].file });
  assert.equal(readFileSync(at, 'utf8'), 'b.png');
  assert.equal(statSync(at).mode & 0o777, 0o600);
  assert.equal(statSync(c.filesDir('k')).mode & 0o777, 0o700);
  for (const ref of [{ batch: '../k', file: 'x' }, { batch: me.batch, file: '../../secret' }, { batch: me.batch, file: '.hidden' }, { batch: me.batch }, undefined]) assert.equal(c.filePath('k', ref), '');
  assert.equal(c.filePath('other', { batch: me.batch, file: me.files[1].file }), '', '다른 대화에서는 못 찾음');
});

test('붙였던 파일의 사본은 기록과 함께 살아요: 다음 말·지우기에는 없어지고, 이어 쓰는 키로는 옮겨 가요', () => {
  const c = new AgentChats(dir());
  c.append('k', { type: 'me', text: '하나', ...sentFiles(['a.png']) });
  c.append('k', { type: 'ai', text: '답' });
  c.copy('k', 'k2');
  assert.ok(c.read('k2')[0].batch);
  assert.ok(!c.read('k')[0].batch);
  assert.equal(copies(c).length, 1, '주인 없는 사본이 남지 않음');
  c.append('k2', { type: 'me', text: '둘' });
  assert.deepEqual(copies(c), [], '마지막 요청의 것만 둠');
  const [first] = c.read('k2');
  assert.ok(!first.batch);
  assert.deepEqual(first.files.map((f) => [f.name, f.image, f.imported, f.file]), [['a.png', true, true, undefined]], '이름은 그대로 보임');
  c.append('k2', { type: 'me', text: '셋', ...sentFiles(['c.png']) });
  c.remove('k2');
  assert.deepEqual(copies(c), []);
});

test('사본이 하나라도 없거나 남기지 못했으면 이름만 줘요', () => {
  const c = new AgentChats(dir());
  const sent = sentFiles(['a.png', 'b.png']);
  c.append('k', { type: 'me', text: '하나', ...sent });
  rmSync(c.filePath('k', { batch: sent.batch, file: sent.files[0].file }));
  assert.ok(!c.read('k')[0].batch);
  const gone = sentFiles(['a.png', 'b.png']);
  rmSync(join(gone.dir, gone.files[1].file));
  c.append('k', { type: 'me', text: '둘', ...gone });
  assert.ok(!c.read('k')[1].batch);
  assert.deepEqual(copies(c), [], '남기다 만 것도 지움');
  c.append('k', { type: 'me', text: '셋', ...sentFiles(['a.png'], { placeOk: null }) });
  assert.ok(!c.read('k')[2].batch);
  assert.deepEqual(copies(c), [], '찍은 위치를 묻지 못한 사진은 이 Mac 에 따로 남기지 않음');
});

test('사본을 모두 더해 상한을 넘으면 오래된 대화의 것부터 지워요', async () => {
  const c = new AgentChats(dir(), { copiesMax: 12 });
  for (const k of ['k1', 'k2', 'k3']) {
    c.append(k, { type: 'me', text: k, ...sentFiles(['a.png']) }); // 하나에 5바이트
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.deepEqual(['k1', 'k2', 'k3'].map((k) => !!c.read(k)[0].batch), [false, true, true]);
  // 시계가 뒤로 가 옛 사본이 더 새것으로 보여도 방금 만든 사본은 마지막에 봄. 그것 하나로 상한을 넘으면 그것만 두지 않고 다른 대화의 사본은 남김
  const later = Date.now() / 1000 + 86400;
  for (const k of ['k2', 'k3']) utimesSync(c.filesDir(k), later, later);
  c.append('k4', { type: 'me', text: 'k4', ...sentFiles(['a.png']) });
  assert.ok(c.read('k4')[0].batch);
  assert.equal(copies(c).length, 2);
  c.append('big', { type: 'me', text: 'big', ...sentFiles(['long-name.png']) });
  assert.ok(!c.read('big')[0].batch);
  assert.equal(copies(c).length, 2);
  assert.ok(c.read('k4')[0].batch);
});

test('읽을 수 없는 자리가 하나 있어도 다른 대화는 사본을 남겨요', () => {
  const c = new AgentChats(dir(), { copiesMax: 12 });
  c.append('locked', { type: 'me', text: '하나', ...sentFiles(['a.png']) });
  writeFileSync(join(c.dir, 'odd.files'), 'x');
  chmodSync(c.filesDir('locked'), 0o000);
  try {
    for (const k of ['k1', 'k2', 'k3']) { c.append(k, { type: 'me', text: k, ...sentFiles(['a.png']) }); assert.ok(c.read(k)[0].batch, k); }
    assert.equal(copies(c).length, 4, '상한은 읽을 수 있는 것으로 셈');
  } finally { chmodSync(c.filesDir('locked'), 0o700); }
});

test('보낸 파일이 링크로 바뀌었으면 그 너머의 내용을 복사하지 않아요', () => {
  const c = new AgentChats(dir());
  const sent = sentFiles(['a.png', 'b.png']);
  const outside = join(mkdtempSync(join(tmpdir(), 'ohabout-out-')), 'outside');
  writeFileSync(outside, 'outside');
  rmSync(join(sent.dir, sent.files[1].file));
  symlinkSync(outside, join(sent.dir, sent.files[1].file));
  c.append('k', { type: 'me', text: '하나', ...sent });
  assert.ok(!c.read('k')[0].batch);
  assert.deepEqual(copies(c), []);
});
