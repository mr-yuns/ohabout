// 설정 › 에이전트에 보내는 자료 › "다른 사람이 부를 때"(S2B-09, 화면을 실제로 그리고 눌러 봐요): 이 Mac 에 연결한 플랫폼이 아니라 그 채널 구성원의 봇이 쓰는 플랫폼을 켜고 꺼요.
// 폰은 mobile/test/consent-save-fail.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';
import { memberPlatforms } from '../src/lib/roomPlatforms.js';

const UI = await bundle({ Consent: ['components/BotConsentSettings.jsx', 'default'], Rooms: ['components/BotConsent.jsx', 'ConsentRooms'] });
const ROOM = { id: 8, title: '점심방', spaceId: 1, joined: true };
const members = [{ userId: 1, name: '나', ai: 'none' }, { userId: 2, name: '박밥', ai: 'codex' }, { userId: 3, name: '최국', ai: 'claude' }, { userId: 4, name: '나간 사람', ai: 'grok', disabled: true }];

/** 연결한 에이전트가 없는 사람의 설정 화면. net.grants: 서버의 허용, net.members: 그 채널의 구성원(함수면 부른 결과) */
async function open(t, net) {
  net.puts = [];
  const ui = await screen(t, {
    checkAi: async () => ({}),
    api: async (method, path, body) => {
      if (path === `/api/rooms/${ROOM.id}?limit=1&members=lite`) return { members: typeof net.members === 'function' ? net.members() : net.members };
      assert.equal(path, '/api/me/ai-consents');
      if (method === 'PUT') {
        net.puts.push(body);
        for (const { allowed, ...g } of body.changes) net.grants = [...net.grants.filter((x) => x.provider !== g.provider || x.scope !== g.scope), ...(allowed ? [g] : [])];
      }
      return { grants: net.grants, tells: true };
    },
  });
  const View = () => ui.React.createElement(UI.Rooms.Provider, { value: { spaces: [{ id: 1, name: '가나다 팀' }], spaceId: 1 } }, ui.React.createElement(UI.Consent, { rooms: [ROOM], heading: false }));
  await ui.show(View, {});
  return {
    ...ui,
    choose: async () => { await ui.press('채널 또는 다이렉트 메시지'); await ui.press(ui.all((n) => n.attrs.role === 'menuitemcheckbox').find((n) => /점심방/.test(n.textContent))); },
    switches: () => ui.all((n) => n.attrs.role === 'switch').map((n) => [n.attrs['aria-label'], n.attrs['aria-checked'] === 'true']),
    flip: (label) => ui.press(ui.all((n) => n.attrs.role === 'switch').find((n) => n.attrs['aria-label'] === label)),
  };
}

test('에이전트를 연결하지 않은 사람도 그 채널 구성원의 봇이 쓰는 플랫폼을 켜고 꺼요', async (t) => {
  const net = { grants: [], members };
  const ui = await open(t, net);
  assert.deepEqual(ui.switches(), [], '채널을 고르기 전');
  await ui.choose();
  assert.deepEqual(ui.switches(), [['Claude Code · Anthropic', false], ['Codex · OpenAI', false]], '쓰는 사람이 있는 플랫폼만(꺼진 계정의 것은 빼고)');
  await ui.flip('Codex · OpenAI');
  assert.equal(net.puts.length, 0, '켤 때는 먼저 물어요');
  assert.match(ui.text(), /Codex · OpenAI에 내가 쓴 글을 보낼까요\?/);
  assert.match(ui.text(), /보내는 것이 채널에서 내가 쓴 글\(지난 글 포함\)과 내 봇의 답사용하는 곳/, '봇을 부를 때의 창과 같은 항목 모양');
  await ui.press('허용');
  const grant = { provider: 'codex', scope: 'context', roomId: 8, version: 1 };
  assert.deepEqual(net.puts, [{ changes: [{ ...grant, allowed: true }] }]);
  assert.deepEqual(ui.switches(), [['Claude Code · Anthropic', false], ['Codex · OpenAI', true]]);
  await ui.flip('Codex · OpenAI');
  assert.deepEqual(net.puts[1], { changes: [{ ...grant, allowed: false }] });
  assert.deepEqual(ui.switches(), [['Claude Code · Anthropic', false], ['Codex · OpenAI', false]]);
  await ui.hide();
});

test('이미 허용한 플랫폼은 쓰는 사람이 없어져도 끌 수 있고, 끈 줄은 그 자리에 남아요', async (t) => {
  const net = { grants: [{ provider: 'grok', scope: 'context', roomId: 8, version: 1 }], members: [{ userId: 1, ai: 'none' }] };
  const ui = await open(t, net);
  await ui.choose();
  const [[name, on], ...rest] = ui.switches();
  assert.match(name, /^Grok/);
  assert.deepEqual([on, rest], [true, []]);
  await ui.flip(name);
  assert.deepEqual(ui.switches(), [[name, false]]);
  await ui.hide();
});

test('봇을 쓰는 구성원이 없으면 그렇다고 하고, 구성원을 읽지 못하면 없다고 하지 않아요', async (t) => {
  const net = { grants: [], members: [{ userId: 1, ai: 'none' }] };
  let ui = await open(t, net);
  await ui.choose();
  assert.match(ui.text(), /봇을 쓰는 구성원이 없어요\./);
  await ui.hide();
  net.members = () => { throw new Error('fetch failed'); };
  ui = await open(t, net);
  await ui.choose();
  assert.doesNotMatch(ui.text(), /봇을 쓰는 구성원이 없어요/);
  assert.match(ui.text(), /불러오지 못했어요/);
  await ui.hide();
});

test('구성원의 봇이 쓰는 플랫폼: 목록 차례로 한 번씩, 쉬는 봇과 꺼진 계정은 빼요', () => {
  assert.deepEqual(memberPlatforms([...members, { userId: 5, ai: 'codex' }]), ['claude', 'codex']);
  assert.deepEqual(memberPlatforms(undefined), []);
});
