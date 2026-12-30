// 고르기 창에서 받은 파일을 두는 iPhone 부품(ios/App/App/OhaboutPickedFile.swift)을 Mac 에서 실제 파일로 돌려요.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const skip = process.platform !== 'darwin';
const swift = (name) => fileURLToPath(new URL(`../ios/App/App/${name}`, import.meta.url));
let temp = ''; let all = {};
before(() => {
  if (skip) return;
  temp = mkdtempSync(join(tmpdir(), 'ohabout-picked-'));
  const main = join(temp, 'main.swift');
  copyFileSync(fileURLToPath(new URL('./native/PickedFileMain.swift', import.meta.url)), main);
  const binary = join(temp, 'picked-test');
  execFileSync('xcrun', ['--sdk', 'macosx', 'swiftc', '-suppress-warnings', '-target', process.arch === 'arm64' ? 'arm64-apple-macos13.0' : 'x86_64-apple-macos13.0',
    '-module-cache-path', join(temp, 'cache'), swift('OhaboutPhotoFile.swift'), swift('OhaboutVideoFit.swift'), swift('OhaboutPickedFile.swift'), main, '-o', binary], { timeout: 180000 });
  const room = join(temp, 'room'); mkdirSync(room);
  all = JSON.parse(execFileSync(binary, [room], { encoding: 'utf8', timeout: 120000, env: { ...process.env, TMPDIR: `${temp}/` } }));
});
after(() => { if (temp) rmSync(temp, { recursive: true, force: true }); });
// 파일 이름은 iPhone 과 같게 풀어 쓴 한글로 와요. 붙이는 일은 웹 화면이 해요(pickFile.js)
const told = ({ id, name, ...rest }) => { assert.match(id, /^[0-9A-F-]{36}$/); return { name: name.normalize('NFC'), ...rest }; };

test('고른 파일: 옮겨 와 내용이 같고, 이름·종류·크기를 알리고, 지우면 사라짐', { skip }, () => {
  const { name, ...rest } = told(all.text);
  assert.deepEqual([name, rest], ['회의록.txt', { mime: 'text/plain', size: 9 }]);
  assert.deepEqual([all.textMoved, all.textGone], [[false, true], true]);
  assert.deepEqual([told(all.odd).mime, told(all.empty).size, all.missing], ['', 0, true]);
});

test('한도를 넘으면: 동영상은 줄일 수 있게 남기고 길이와 첫 장면을, 나머지는 크기만 알리고 지움', { skip }, () => {
  assert.deepEqual([told(all.big), all.bigGone], [{ name: '묶음.zip', mime: 'application/zip', size: 200, big: true }, true]);
  assert.deepEqual([told(all.held), all.heldKept], [{ name: '자료.csv', mime: 'text/csv', size: 200, big: true, held: true }, [true, true]], '웹 화면이 묶어 볼 수 있는 크기까지는 남김');
  const { seconds, size, ...film } = told(all.movie);
  assert.deepEqual([film, all.movieKept], [{ name: 'IMG_1.mov', mime: 'video/quicktime', big: true, poster: true }, true]);
  assert.ok(seconds >= 1.9 && seconds <= 2.1 && size > 100, `${seconds} ${size}`);
});

test('폴더로 된 문서는 zip 하나로, 사진은 어디서나 열리는 형식으로 찍은 자리를 빼고', { skip }, () => {
  assert.deepEqual([told(all.pack).name, told(all.pack).mime, all.packZip], ['메모.rtfd.zip', 'application/zip', [true, false]]);
  assert.deepEqual([told(all.photo).name, told(all.photo).mime, all.photoPlace, all.notPhoto], ['IMG_7.jpeg', 'image/jpeg', [true, false], true]);
});

test('이름의 / 는 폴더가 되지 않고, 번호가 아닌 글로는 다른 자리를 읽거나 지우지 못함', { skip }, () => {
  assert.equal(all.slash, 'a_.._b.txt');
  assert.deepEqual(all.outside, [true, true, true, true]);
});

test('모두 지우기: 번호를 잃은 것까지 폴더째 지우고 다른 자리는 그대로, 그 뒤에 고른 것은 받음', { skip }, () => {
  assert.deepEqual(all.cleared, [true, true, true]);
});

test('가져오는 중에 모두 지우면: 받던 것을 멈추고, 뒤늦게 온 것은 마지막 것을 기다리지 않고 바로 지움', { skip }, () => {
  assert.deepEqual([all.stopped, all.stoppedLeft, all.afterStop], [[true, true, true, true, true, true], true, true]);
});
