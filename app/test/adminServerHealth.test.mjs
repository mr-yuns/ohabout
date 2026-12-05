// 설정 › 사용자 관리의 "서버 상태"(ServerHealth): 앱 관리자에게만 그리고, 설정 검색의 "서버 상태"가 사용자 관리 탭으로 이어짐
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const settings = readFileSync(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');

test('서버 상태는 사용자 관리 탭에서 앱 관리자(user.isAdmin)일 때만 그림', () => {
  assert.match(settings, /\{tab === 'users' && user\.isAdmin && <ServerHealth serverUrl=\{serverUrl\} \/>\}/);
  // 다른 탭이나 관리자가 아닌 곳에서는 그리지 않음(호출은 이 한 곳뿐)
  assert.equal(settings.match(/<ServerHealth\b/g).length, 1);
});

test('설정 검색의 "서버 상태"는 관리자에게만 있는 사용자 관리 항목으로 이어짐', () => {
  const m = settings.match(/user\.isAdmin \? \[\{ id: 'users',[^\]]*?keys: '([^']*)'/);
  assert.ok(m, '사용자 관리 항목은 관리자 목록 안에 있음');
  assert.ok(m[1].includes('서버 상태'));
  assert.doesNotMatch(settings.replace(m[0], ''), /keys: '[^']*서버 상태/);
});

test('서버 상태 읽기는 /api/health 한 곳(server:info)이고, 경고·마지막 백업 칸을 그림', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /handle\('server:info', \(\) => conn\.api\('GET', '\/api\/health'/);
  assert.match(settings, /window\.room\.serverInfo\(\)/);
  assert.match(settings, /info\.lastBackup && <p className="hint">마지막 백업/);
});
