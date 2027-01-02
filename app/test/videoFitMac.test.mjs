// 20MB 넘는 동영상을 줄이는 Mac 부품(electron/videoFit.mjs)을 실제 동영상으로 돌려요. 시험에서는 한도를 작게 줘요. 같은 규칙의 iPhone 시험: mobile/test/videoFitNative.test.mjs
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleaned, placeLeft } from '../core/placeless.mjs';
import { movieSeconds } from '../core/videoFit.mjs';
import { VideoFits } from '../electron/videoFit.mjs';
import { movie } from './support/movie.mjs';

const skip = process.platform !== 'darwin';
let temp = ''; let root = ''; let big = null;
before(() => { if (skip) return; temp = mkdtempSync(join(tmpdir(), 'ohabout-fit-mac-')); root = join(temp, 'preview-tmp'); big = movie(temp); });
after(() => { if (temp) rmSync(temp, { recursive: true, force: true }); });

const left = () => (existsSync(root) ? readdirSync(root) : []);
const seconds = (b) => movieSeconds(b.length, async (from, count) => new Uint8Array(b.subarray(from, from + count)));
// 시험 폴더의 이 이름 아래에서 줄이고 있는 프로세스 번호
const running = (name) => execFileSync('/bin/ps', ['-Ao', 'pid=,command='], { encoding: 'utf8', maxBuffer: 3e7 }).split('\n').map((l) => l.trim()).filter((l) => l.includes(temp) && l.includes(name) && /^\d+ \S*osascript /.test(l)).map((l) => Number.parseInt(l, 10));
async function give(fits, id, name, bytes, max) {
  await fits.open(id, { name, size: bytes.length, max });
  for (let i = 0; i < bytes.length; i += 4e6) await fits.write(id, bytes.subarray(i, i + 4e6));
}

test('줄인 동영상: 한도 안에 들고 길이는 그대로이며, 찍은 자리·기기·때가 남지 않고, 쓴 폴더도 남지 않음', { skip }, async () => {
  assert.ok(big.length > 8e6, `견본이 한도를 넘어야 뜻이 있음: ${big.length}`);
  assert.ok(placeLeft(new Uint8Array(big)), '견본에 자리가 있어야 뜻이 있음');
  assert.ok(big.includes('iPhone 15 Pro') && big.includes('2026-12-01T09'), '견본에 기기와 때가 있어야 뜻이 있음');
  const fits = new VideoFits({ root });
  for (const [name, max, side] of [['a.mov', 5e6, 720], ['b.MP4', 3e6, 540], ['c.m4v', 3e6, 540]]) {
    const parts = [];
    await give(fits, name[0], name, big, max);
    const out = await fits.fit(name[0], side, (p) => parts.push(p));
    assert.ok(out.length > 1e5 && out.length <= max, `${name}: ${out.length}`);
    assert.ok(Math.abs(await seconds(out) - 4) < 0.2, `${name}: ${await seconds(out)}`);
    assert.equal(placeLeft(new Uint8Array(out)), false, name);
    assert.deepEqual([cleaned(new Uint8Array(out)).left, ['+37.5665', 'iPhone', 'Apple', '2026-12-01'].filter((x) => out.includes(x))], [false, []], name);
    assert.ok(out.includes('avc1'), `${name}: 어디서나 재생되는 H.264`);
    assert.equal(out.subarray(4, 12).toString('latin1').startsWith(name.endsWith('.mov') ? 'ftypqt' : 'ftyp'), true);
    assert.deepEqual(parts, [...parts].sort((a, b) => a - b), '고리는 뒤로 가지 않음');
    assert.equal(parts.at(-1), 1);
    assert.deepEqual([left(), fits.count], [[], 0]);
  }
});

test('줄이는 중에 그만두면 바로 멈추고 프로세스와 파일이 남지 않으며, 다음 것은 그대로 됨. 두 번째는 첫 번째가 끝나기를 기다림', { skip }, async () => {
  // 짧은 견본은 빠른 Mac 에서 1초 안에 다 줄여져, 진행 알림을 늦게 받으면(전체 시험처럼 바쁠 때) 그사이 끝나 버려요.
  // 그래서 첫 번째 줄이기의 프로세스를 띄우자마자 얼려 스스로 끝날 수 없게 하고, 그만두기가 그것을 끝내는지를 봐요(30초 동안 나아가지 않아 끝나는 것보다 먼저)
  const real = new VideoFits({ root }).run;
  let frozen; const spawned = new Promise((ok) => { frozen = ok; });
  const fits = new VideoFits({ root, run: (job, onPart, hold) => real(job, onPart, (child) => {
    hold(child);
    if (job.dir.endsWith('fit-a')) { process.kill(child.pid, 'SIGSTOP'); frozen(child.pid); }
  }) });
  await give(fits, 'a', 'a.mov', big, 5e6);
  await give(fits, 'b', 'b.mov', big, 5e6);
  const a = fits.fit('a', 1080);
  const b = fits.fit('b', 540);
  const pid = await spawned;
  assert.deepEqual(left().sort(), ['fit-a', 'fit-b']);
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  assert.equal(alive(), true);
  let timer; const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('그만두기가 프로세스를 끝내지 않음')), 20000); });
  fits.stop('a');
  await assert.rejects(Promise.race([a, late]), { code: 'cancelled' });
  clearTimeout(timer);
  for (let i = 0; i < 50 && alive(); i += 1) await new Promise((ok) => setTimeout(ok, 100)); // 끝낸 프로세스를 거둘 때까지(좀비도 살아 있다고 나와요)
  assert.equal(alive(), false);
  assert.deepEqual(running('fit-a'), []);
  assert.ok((await b).length <= 5e6);
  assert.deepEqual(left(), []);
  // 로그인이 끝남: 받는 중이던 것도 모두 치움
  await fits.open('c', { name: 'c.mov', size: big.length, max: 5e6 });
  await fits.write('c', big.subarray(0, 100));
  fits.stopAll();
  await assert.rejects(fits.write('c', big.subarray(100, 200)), { code: 'cancelled' });
  await assert.rejects(fits.fit('c', 720), { code: 'cancelled' });
  assert.deepEqual([left(), fits.count], [[], 0]);
});

test('앱이 갑자기 꺼지면 줄이던 프로세스도 스스로 끝남', { skip }, async () => {
  const file = join(temp, 'kill.mov'); writeFileSync(file, big);
  const code = `import { readFileSync } from 'node:fs'; import { VideoFits } from ${JSON.stringify(new URL('../electron/videoFit.mjs', import.meta.url).href)};
    const b = readFileSync(${JSON.stringify(file)}); const f = new VideoFits({ root: ${JSON.stringify(join(temp, 'killed'))} });
    await f.open('k', { name: 'k.mov', size: b.length, max: 5e6 }); await f.write('k', b); f.fit('k', 1080, () => process.kill(process.pid, 'SIGKILL')).catch(() => {});`;
  assert.throws(() => execFileSync(process.execPath, ['--input-type=module', '-e', code], { stdio: 'ignore', timeout: 30000 }), { signal: 'SIGKILL' });
  const mine = () => running('killed').length;
  for (let i = 0; i < 50 && mine(); i += 1) await new Promise((ok) => setTimeout(ok, 100));
  assert.equal(mine(), 0);
});

test('줄여도 넘치거나, 자리가 없거나, 열 수 없거나, 잘렸으면 까닭을 말하고 남기지 않음', { skip }, async () => {
  const fits = new VideoFits({ root });
  // 네 번까지 한 칸씩 작게, 한도도 낮춰 가며
  const tried = [];
  const never = new VideoFits({ root, run: async ({ output, side, target }, onPart) => { tried.push([side, target]); onPart(1); writeFileSync(output, big); } });
  await give(never, 'n', 'n.mov', big, 5e6);
  await assert.rejects(never.fit('n', 1080), { code: 'too_large' });
  assert.deepEqual(tried.map(([s]) => s), [0, 1, 2, 2]);
  assert.ok(tried.every(([, t], i) => !i || t < tried[i - 1][1]));
  await assert.rejects(new VideoFits({ root, free: async () => 1e6 }).open('s', { name: 's.mov', size: 9e6, max: 5e6 }), { code: 'no_space' });
  let room = 1e12;
  const filling = new VideoFits({ root, free: async () => room });
  await give(filling, 'f', 'f.mov', big, 5e6);
  room = 1e6;
  await assert.rejects(filling.fit('f', 720), { code: 'no_space' });
  await give(fits, 'x', 'x.mov', Buffer.alloc(6e6, 7), 5e6);
  await assert.rejects(fits.fit('x', 720), { code: 'failed' });
  const cut = movie(temp, { width: 320, height: 240, seconds: 1, fps: 5, pictures: 1 });
  const short = new VideoFits({ root, run: async ({ output }) => writeFileSync(output, cut) });
  await give(short, 'c', 'c.mov', big, 5e6);
  await assert.rejects(short.fit('c', 720), { code: 'failed' });
  // 조각이 오다 말면(창이 닫힘) 스스로 치움
  const idle = new VideoFits({ root, idleMs: 60 });
  await idle.open('i', { name: 'i.mov', size: 9e6, max: 5e6 });
  await new Promise((ok) => setTimeout(ok, 150));
  // 동영상이 아니거나 줄일 것이 없으면 받지 않음
  for (const o of [{ name: 'a.zip', size: 9e6, max: 5e6 }, { name: 'a.mov', size: 5e6, max: 5e6 }]) await assert.rejects(fits.open('z', o), { code: 'failed' });
  assert.deepEqual([left(), fits.count + never.count + idle.count + filling.count], [[], 0]);
});
