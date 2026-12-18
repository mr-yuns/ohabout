// 2026-12-18 소유자 결정: 에이전트 연결 화면 말고는 연결한 플랫폼만 고를 수 있어요(폰).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('채널 내 봇 고르기: Mac 이 꺼져 있으면 전체 플랫폼이 아니라 지금 쓰는 것만', () => {
  const bot = src('ui/BotSetup.jsx');
  assert.match(bot, /const ids = Array\.isArray\(ais\) \? list\.map\(\(a\) => a\.id\) : \[\];/);
  assert.match(bot, /if \(usesAi && !ids\.includes\(ai\)\) ids\.push\(ai\);/);
  assert.doesNotMatch(bot, /CHAT_PLATFORM_IDS/);
});

test('에이전트 탭 거르기: 고른 플랫폼이 끊겼으면 전체로', () => {
  const home = src('ui/HomeAi.jsx');
  assert.match(home, /const platform = platformPicked === 'all' \|\| !info\?\.ais \|\| connectedKinds\.some\(\(k\) => k\.id === platformPicked\) \? platformPicked : 'all';/);
});

// Codex 리뷰(PR #74): 연결한 에이전트가 하나만 남아도 다른 것을 골라 둔 상태면 '전체'로 돌아갈 수 있어야 해요.
test('에이전트 탭 거르기: 연결한 에이전트가 하나여도 고른 것이 있으면 플랫폼 칸(전체 포함)을 보임', () => {
  assert.match(src('ui/HomeAi.jsx'), /\{connectedKinds\.length > 1 \|\| platform !== 'all' \? \(/);
});
