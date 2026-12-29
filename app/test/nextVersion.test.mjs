// 배포할 앱 버전 정하기(scripts/next-version.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { nextVersion, NO_APP } from '../scripts/next-version.mjs';

test('끝자리는 서버 버전 + 1(번호가 건너뛰지 않음), 주·부 번호를 올리면 .0 부터, 0.5 판에서 1.0.0 으로', () => {
  assert.equal(nextVersion('1.0.0', '0.5.73'), '1.0.0');
  assert.equal(nextVersion('1.0.0', '1.0.0'), '1.0.1');
  assert.equal(nextVersion('1.0.0', '1.0.9'), '1.0.10');
  assert.equal(nextVersion('1.1.0', '1.0.12'), '1.1.0');
  assert.equal(nextVersion('2.0.0', '1.9.3'), '2.0.0');
  assert.equal(nextVersion('1.0.7', '1.0.2'), '1.0.3', 'package.json 의 끝자리는 쓰지 않음(저장소에 되적지 않음)');
});

test('서버에 아직 앱이 없으면(none) package.json 의 주·부 번호로 x.y.0, 읽지 못한 것(빈 글자)과는 구분함', () => {
  assert.equal(NO_APP, 'none');
  assert.equal(nextVersion('1.0.0', 'none'), '1.0.0');
  assert.equal(nextVersion('1.0.7', 'none'), '1.0.0', '끝자리는 쓰지 않음');
  assert.equal(nextVersion('2.3.0', 'none'), '2.3.0');
  assert.throws(() => nextVersion('1.0.0', ''), /읽지 못해/);
  assert.throws(() => nextVersion('1.0', 'none'), /버전이 맞지 않아요/);
});

// 1.0.0 부터 새로 시작할 때: 번호를 정하는 것은 서버가 알리는 버전이라, 서버의 옛 버전 정보(내려받기 폴더의 version.json)를 먼저 비워야 해요.
test('1.0.0 으로 새로 시작: 서버에 옛 버전 정보가 없으면 1.0.0, 옛 1.0.97 이 남아 있으면 1.0.98 이 됨', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(nextVersion(version, NO_APP), '1.0.0');
  assert.equal(nextVersion(version, '1.0.97'), '1.0.98');
  assert.equal(nextVersion(version, '1.0.0'), '1.0.1', '그다음 배포');
});

test('서버 버전을 모르거나 package.json 이 서버보다 낮으면 짐작하지 않고 멈춤', () => {
  assert.throws(() => nextVersion('1.0.0', ''), /읽지 못해/);
  assert.throws(() => nextVersion('1.0.0', 'abc'), /읽지 못해/);
  assert.throws(() => nextVersion('0.5.0', '1.0.3'), /서버의 버전\(1\.0\.3\)보다 낮아요/);
  assert.throws(() => nextVersion('1.0', '1.0.3'), /버전이 맞지 않아요/);
});

test('명령으로 부르면 버전만 출력하고, 멈출 때는 0 이 아닌 값으로 끝남', () => {
  const run = (...a) => execFileSync(process.execPath, [new URL('../scripts/next-version.mjs', import.meta.url).pathname, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(run('1.0.0', '1.0.4'), '1.0.5');
  assert.equal(run('1.0.0', 'none'), '1.0.0');
  assert.throws(() => run('1.0.0', ''));
  assert.match(readFileSync(new URL('../package.json', import.meta.url), 'utf8'), /"version": "1\.0\.0"/);
});
