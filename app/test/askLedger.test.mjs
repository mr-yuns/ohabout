// 폰에서 받은 지시의 번호 목록(electron/askLedger.mjs): 앱을 다시 켜도 남고, 계정마다 따로이고, 잠근 것만 디스크에 있어요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ASKS_KEEP_MS, ASKS_MAX, AskLedger } from '../electron/askLedger.mjs';

const flip = (bytes) => Buffer.from(bytes).map((b) => b ^ 0x5a);
const ledger = (at, more = {}) => new AskLedger({ dir: () => at.dir, seal: flip, open: flip, ...more });
const temp = () => mkdtempSync(join(tmpdir(), 'asks-'));

test('다시 켜도 남고, 자리마다 따로 보며, 디스크에는 잠근 것만 나만 읽게 둬요', () => {
  const at = { dir: temp() };
  const a = ledger(at);
  a.add('claude:k1', 'ask-0001'); a.add('claude:k1', 'ask-0002'); a.add(7, 'ask-0003'); a.add(7, 'ask-0003');
  const b = ledger(at);
  assert.deepEqual([b.list('claude:k1'), b.list(7), b.has(7, 'ask-0001'), b.has('claude:k1', 'ask-0001')], [['ask-0001', 'ask-0002'], ['ask-0003'], false, true]);
  const file = join(at.dir, 'asks.bin');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!readFileSync(file, 'utf8').includes('claude'));
});

test('계정이 바뀌면 그 계정의 목록만 보고, 폴더가 없으면(잠겨 있음) 디스크에 쓰지 않으며, 지우면 파일도 없어요', () => {
  const [one, two] = [temp(), temp()];
  const at = { dir: one }; const a = ledger(at);
  a.add(1, 'ask-0001');
  at.dir = two; assert.deepEqual(a.list(1), []); a.add(1, 'ask-0002');
  at.dir = ''; assert.deepEqual(a.list(1), []); a.add(1, 'ask-0003'); assert.equal(a.has(1, 'ask-0003'), true, '메모리에는 있음');
  at.dir = one; assert.deepEqual(a.list(1), ['ask-0001']);
  a.clear(); assert.deepEqual([a.list(1), existsSync(join(one, 'asks.bin'))], [[], false]);
  at.dir = two; assert.deepEqual(a.list(1), ['ask-0002']);
});

test('30일이 지난 것과 한도를 넘는 옛것은 빼고, 깨진 파일이면 빈 목록에서 다시 시작해요', () => {
  const at = { dir: temp() }; let now = 1000;
  const a = ledger(at, { now: () => now });
  for (let i = 0; i < ASKS_MAX + 1; i += 1) a.add(1, `ask-${i}`);
  assert.deepEqual([a.list(1).length, a.has(1, 'ask-0'), a.has(1, 'ask-1')], [ASKS_MAX, false, true]);
  now += ASKS_KEEP_MS;
  assert.deepEqual(ledger(at, { now: () => now }).list(1), []);
  writeFileSync(join(at.dir, 'asks.bin'), '깨짐');
  const warned = [];
  const b = ledger(at, { warn: (text) => warned.push(text) });
  assert.deepEqual([b.list(1), warned.length], [[], 1]);
  b.add(1, 'ask-new1'); assert.deepEqual(ledger(at).list(1), ['ask-new1']);
});
