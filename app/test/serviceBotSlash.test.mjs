// 서비스 봇 대화의 "/" 목록(electron/serviceBots/slashItems.mjs): 주인이 시킨 실행이 실제로 싣는 것만 보여요. 실제 AI 를 부르지 않아요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { botSlashItems } from '../electron/serviceBots/slashItems.mjs';

const home = mkdtempSync(join(tmpdir(), 'ohabout-bot-slash-'));
after(() => rmSync(home, { recursive: true, force: true }));
const SKILL = { group: 'skill', kind: 'command', name: 'deploy', desc: '배포해요' };

function setup() {
  let read = 0;
  return { reads: () => read, d: { home, ownerMcp: (ai) => (ai === 'claude' ? { figma: {}, wiki: {} } : { figma: {} }), skills: async () => { read += 1; return [SKILL, { group: 'command', kind: 'command', name: 'compact' }]; } } };
}
const bot = (settings, over = {}) => ({ thisMac: true, memoryReview: false, settings, ...over });
const names = async (b, d) => (await botSlashItems(b, d)).map((i) => i.name);

test('Claude 봇: 봇 폴더에 스킬이 있을 때만 그 스킬과 내 MCP 서버. 명령은 보이지 않음', async () => {
  const { d, reads } = setup();
  assert.deepEqual(await names(bot({ platform: 'claude' }), d), ['figma', 'wiki']);
  assert.equal(reads(), 0, '스킬 폴더가 없으면 묻지 않음');
  mkdirSync(join(home, '.claude', 'skills'), { recursive: true });
  assert.deepEqual(await names(bot({ platform: 'claude' }), d), ['deploy', 'figma', 'wiki']);
  const seen = reads();
  assert.deepEqual(await names(bot({ platform: 'claude' }), { ...d, held: () => true }), ['figma', 'wiki'], '실행이 도는 동안에는 폴더의 설정으로 Claude Code 를 띄우지 않음');
  assert.equal(reads(), seen);
  assert.deepEqual(await names(bot({ platform: 'claude', repo: '/w/shop' }), d), ['figma', 'wiki'], '저장소가 있으면 실행마다 새 폴더라 스킬을 알 수 없음');
});

test('Codex 봇은 MCP 만, 기억 확인이 남은 봇은 MCP 없이, ACP 봇과 다른 Mac 의 봇은 목록이 없음', async () => {
  const { d } = setup();
  assert.deepEqual(await names(bot({ platform: 'codex' }), d), ['figma']);
  assert.deepEqual(await names(bot({ platform: 'codex' }, { memoryReview: true }), d), []);
  assert.deepEqual(await names(bot({ platform: 'gemini' }), d), []);
  assert.deepEqual(await names(bot({ platform: 'claude' }, { thisMac: false }), d), []);
  assert.deepEqual(await botSlashItems(null, d), []);
});

test('스킬이나 MCP 를 읽지 못하면 나머지만 보임', async () => {
  const { d } = setup();
  mkdirSync(join(home, '.claude', 'skills'), { recursive: true });
  assert.deepEqual(await names(bot({ platform: 'claude' }), { ...d, skills: async () => { throw new Error('끊김'); } }), ['figma', 'wiki']);
  assert.deepEqual(await names(bot({ platform: 'claude' }), { ...d, ownerMcp: () => { throw new Error('끊김'); } }), ['deploy']);
});
