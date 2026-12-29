// 20MB 넘는 동영상을 줄이는 iPhone 부품(ios/App/App/OhaboutVideoFit.swift)을 Mac 에서 실제 동영상으로 돌려요. 시험에서는 한도를 작게 줘요.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const skip = process.platform !== 'darwin';
const swift = (name) => fileURLToPath(new URL(`../ios/App/App/${name}`, import.meta.url));
let temp = ''; let all = {};
before(() => {
  if (skip) return;
  temp = mkdtempSync(join(tmpdir(), 'ohabout-video-fit-'));
  const main = join(temp, 'main.swift');
  copyFileSync(fileURLToPath(new URL('./native/VideoFitMain.swift', import.meta.url)), main);
  const binary = join(temp, 'fit-test');
  execFileSync('xcrun', ['--sdk', 'macosx', 'swiftc', '-suppress-warnings', '-target', process.arch === 'arm64' ? 'arm64-apple-macos13.0' : 'x86_64-apple-macos13.0',
    '-module-cache-path', join(temp, 'cache'), swift('OhaboutPhotoFile.swift'), swift('OhaboutVideoFit.swift'), main, '-o', binary], { timeout: 180000 });
  all = JSON.parse(execFileSync(binary, [temp], { encoding: 'utf8', timeout: 240000, maxBuffer: 8e6 }));
});
after(() => { if (temp) rmSync(temp, { recursive: true, force: true }); });

test('줄인 동영상: 한도 안에 들고, 길이·방향은 그대로이며, 어디서나 재생되는 H.264 이고, 찍은 자리·기기·때가 남지 않음', { skip }, () => {
  assert.deepEqual([all.wide.marks.length, all.wide.place], [4, true], '견본에 적힌 것이 있어야 뜻이 있음');
  assert.ok(all.wide.size > 6e6, `견본이 한도를 넘어야 뜻이 있음: ${all.wide.size}`);
  for (const [name, limit, seconds, width, height] of [['mov', 6e6, 5, 1920, 1080], ['mp4', 5e6, 5, 1280, 720], ['m4v', 2e6, 2, 540, 960]]) {
    const { ok, after: got, problem } = all[name];
    assert.ok(ok > 0 && ok <= limit, `${name}: ${ok ?? problem}`);
    assert.deepEqual(got, { size: ok, seconds, width, height, playable: true, h264: true, place: false, marks: [] }, name);
  }
});

test('넘으면 한 칸 작은 크기로 다시 하고, 고리는 뒤로 가지 않음', { skip }, () => {
  const { ok, after: got, parts } = all.again;
  assert.ok(ok <= 1.5e6, `${ok}`);
  assert.deepEqual([got.seconds, got.place, got.marks], [5, false, []]);
  assert.ok(got.height < 1080, `${got.height}`);
  assert.deepEqual(parts, [...parts].sort((a, b) => a - b));
  assert.equal(parts.at(-1), 1);
});

test('줄여도 넘치거나, 그만두거나, 열 수 없으면 까닭을 말하고 만들던 파일을 지움. 원본은 그대로', { skip }, () => {
  assert.deepEqual(['never', 'stopped', 'broken'].map((n) => [all[n].problem, all[n].left]), [['too_large', false], ['cancelled', false], ['failed', false]]);
  assert.equal(all.untouched, 4);
  assert.deepEqual([all.full, all.full2, all.behind, all.roomy], ['no_space', 'no_space', 'interrupted', [true, false]]);
  assert.deepEqual(all.poster, [270, 480], '첫 장면은 바로 선 그림');
});

test('iPhone 앱에 들어감: 새 부품이 앱의 소스 목록에 있음', () => {
  const project = readFileSync(new URL('../ios/App/App.xcodeproj/project.pbxproj', import.meta.url), 'utf8');
  const id = /(\w{24}) \/\* OhaboutVideoFit\.swift in Sources \*\/ = \{isa = PBXBuildFile/.exec(project)?.[1];
  assert.ok(id);
  assert.match(project, new RegExp(`isa = PBXSourcesBuildPhase;[^}]*files = \\([^)]*${id} `));
});
