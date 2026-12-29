// 설정 › 서버(ServerPage): 서버 상태와 감사 기록을 앱 관리자에게만 그리고, 설정 검색의 "서버 상태"가 서버 탭으로 이어짐
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';

const settings = readKoSource(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');

test('서버 상태와 감사 기록은 서버 탭에서 앱 관리자(user.isAdmin)일 때만 그림', () => {
  assert.match(settings, /\{tab === 'server' && user\.isAdmin && <ServerPage serverUrl=\{serverUrl\} conn=\{connOn \? conn : null\} onToast=\{onToast\} \/>\}/);
  assert.equal(settings.match(/<ServerPage\b/g).length, 1);
  const page = settings.match(/function ServerPage[\s\S]*?\n\}\n/)[0];
  assert.match(page, /APP_AUDIT/);
  // 사용자 관리에는 앱 전체 기록이 없어요(회사 관리자에게 자기 회사의 기록만)
  const users = settings.match(/function Users\([\s\S]*?\n\}\n/)[0];
  assert.doesNotMatch(users, /APP_AUDIT|\/api\/admin\/audit/);
  assert.match(users, /ORG_AUDIT/);
});

test('설정 검색의 "서버 상태"는 관리자에게만 있는 서버 탭으로 이어짐', () => {
  const m = settings.match(/user\.isAdmin \? \[\{ id: 'server', group: 'admin',[^\]]*?keys: '([^']*)'/);
  assert.ok(m, '서버 항목은 관리자 목록 안에 있음');
  assert.ok(m[1].includes('서버 상태'));
  assert.doesNotMatch(settings.replace(m[0], ''), /keys: '[^']*서버 상태/);
});

test('서버 상태 읽기는 관리자 전용 /api/admin/health(server:adminHealth)이고, 경고·마지막 백업 칸을 그림', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  assert.match(main, /handle\('server:adminHealth', async \(\) => \{\s*try \{\s*return await conn\.api\('GET', '\/api\/admin\/health'/);
  assert.match(preload, /serverAdminHealth: \(\) => call\('server:adminHealth'\)/);
  assert.match(settings, /window\.room\.serverAdminHealth\(\)/);
  assert.doesNotMatch(settings.match(/function ServerPage[\s\S]*?\n\}\n/)[0], /serverInfo/);
  assert.match(settings, /info\.lastBackup && <div className="set-rows"><div className="set-row"><SetTitle title=\{?"?마지막 백업/);
});

test('server:adminHealth: 관리자가 아니면(403) 칸을 숨기고, API 가 없는 옛 서버(404)는 공개 /api/health 로 대신 읽음', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const body = main.match(/handle\('server:adminHealth'[\s\S]*?\n\}\);/)[0];
  assert.match(body, /e\?\.status === 403\) return \{ unavailable: 'not_admin' \}/);
  assert.match(body, /e\?\.status === 404\) return conn\.api\('GET', '\/api\/health'/);
  assert.match(settings, /\{info && !info\.unavailable && \(/);
});
