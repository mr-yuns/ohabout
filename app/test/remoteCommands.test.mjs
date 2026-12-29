// 폰 입력칸의 "/" 목록(원격 요청 ai.commands, electron/remoteAi.mjs): 자리 하나만 받고, 화면이 쓰는 칸만 크기 안에서 돌려줌
import test from 'node:test';
import assert from 'node:assert/strict';
import { REMOTE_BODY_MAX, e2ee, openFromSelf, sealToSelf } from '../core/index.mjs';
import { RemoteAi, slimCommands } from '../electron/remoteAi.mjs';

const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const skill = (i, desc = '설명') => ({ group: 'skill', kind: 'skill', name: `플러그인:스킬-${i}`, desc, hint: '', aliases: [], path: `/Users/me/.codex/skills/${i}/SKILL.md`, status: 'ready' });

function setup(commands) {
  const sent = [], asked = [], prefs = { remoteAi: true, remoteApprovals: true };
  const deps = commands ? { commands: async (place) => { asked.push(place); return commands(place); } } : {};
  const r = new RemoteAi({ requireSigned: false, send: (m) => sent.push(m), me: () => ME, prefs: () => prefs, deps, timers: { set: (fn) => ({ fn }), clear: () => {} }, log: { info() {}, warn() {}, error() {} } });
  const ask = async (args) => {
    const { id, body } = sealToSelf({ op: 'ai.commands', args }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: 'a'.repeat(24), body });
    const back = sent.map((m) => ({ size: m.body.length, value: openFromSelf(m.body, ME, { id: m.id, dir: 'm2p' }).value })).find((m) => m.value.re === id);
    return { ...back.value, size: back.size };
  };
  return { ask, asked, prefs };
}

test('자리는 하나만: 작업·채널·서비스 봇·새 작업(에이전트와 폴더). 틀린 모양은 읽지 않고 거절', async () => {
  const { ask, asked } = setup(() => [skill(1)]);
  for (const args of [{}, { key: 'solo:claude:k1', roomId: 3 }, { key: '../x' }, { roomId: 0 }, { roomId: '3' }, { botId: -1 }, { ai: 'nope', folder: '' }, { ai: 'claude' }, { ai: 'claude', folder: 3 }, { ai: 'claude', folder: 'a\u0000b' }, { ai: 'claude', folder: '', key: 'solo:claude:k1' }]) {
    assert.equal((await ask(args)).error?.code, 'bad_request', JSON.stringify(args));
  }
  assert.deepEqual(asked, []);
  for (const place of [{ key: 'solo:claude:k1' }, { roomId: 3 }, { botId: 7 }, { ai: 'codex', folder: '' }, { ai: 'claude', folder: '/w' }]) assert.equal((await ask(place)).value.items.length, 1);
  assert.deepEqual(asked, [{ key: 'solo:claude:k1' }, { roomId: 3 }, { botId: 7 }, { ai: 'codex', folder: '' }, { ai: 'claude', folder: '/w' }]);
});

test('화면이 쓰는 칸만: 스킬 파일의 경로와 상태는 나가지 않음. 읽지 못했으면 null, 폰 사용을 꺼 두었으면 거절', async () => {
  const review = { group: 'command', kind: 'app', name: 'review', desc: '검토', hint: '[초점]', aliases: ['rv'], op: 'review', menu: 'review' };
  const { ask, prefs } = setup((p) => (p.roomId ? null : [skill(1), review]));
  assert.deepEqual((await ask({ key: 'solo:codex:k1' })).value.items, [
    { group: 'skill', kind: 'skill', name: '플러그인:스킬-1', desc: '설명', hint: '', aliases: [] },
    { group: 'command', kind: 'app', name: 'review', desc: '검토', hint: '[초점]', aliases: ['rv'], op: 'review' },
  ]);
  assert.deepEqual((await ask({ roomId: 3 })).value, { items: null });
  prefs.remoteAi = false;
  assert.equal((await ask({ key: 'solo:codex:k1' })).ok, false);
});

test('목록이 아주 길어도 잠근 답이 서버 한도 안: 설명부터 줄이고 이름은 되도록 모두', async () => {
  const { ask } = setup(() => Array.from({ length: 3000 }, (_, i) => skill(i, '긴 설명 '.repeat(200))));
  const res = await ask({ key: 'solo:claude:k1' });
  assert.ok(res.size < REMOTE_BODY_MAX, `${res.size}`);
  assert.equal(res.value.items.length, 1000);
  const wide = slimCommands(Array.from({ length: 900 }, (_, i) => ({ ...skill(i), name: `${i}-${'가'.repeat(190)}` })));
  assert.ok(wide.length > 100 && Buffer.byteLength(JSON.stringify(wide)) <= 120000);
  assert.equal(slimCommands([skill(1, '가'.repeat(500))])[0].desc.length, 100);
  assert.deepEqual(slimCommands([null, {}, { name: 3 }]), []);
});
