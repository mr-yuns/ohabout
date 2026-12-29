import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';

const spaces = [{ id: 42, name: 'Team' }, { id: 57, name: 'Other' }];
const rooms = [
  { id: 3, title: 'Docs', spaceId: 42, joined: true },
  { id: 4, title: 'Design', spaceId: 42, joined: true },
  { id: 5, title: 'Other workspace', spaceId: 57, joined: true },
  { id: 6, title: 'Unjoined', spaceId: 42, joined: false },
  { id: 7, title: 'Direct', spaceId: 42, joined: true, dm: { userId: 9 } },
  { id: 8, title: 'Archive', spaceId: 42, joined: true, archived: true },
];
const grants = ['bot', 'service', 'game', 'workspace'].map(scope => ({
  version: 1, scope, provider: 'codex', spaceId: 42, roomIds: [3, 4],
}));
const NONE = [false, false, true, false]; // 아무것도 정하지 않음: 봇·서비스 봇·게임은 처음에 물으니 꺼짐, [작업 공간]은 묻지 않고 보내니 켜짐(2026-12-27 소유자 결정)
const states = (markup) => [...markup.matchAll(/role="switch"[^>]*aria-checked="(true|false)"/g)].map(m => m[1] === 'true');

test('workspace hierarchy follows saved choices across settings and channel screens', async (t) => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent',
    server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: WorkspaceConsent } = await server.ssrLoadModule('/src/components/WorkspaceConsent.jsx');
  const { workspaceConsentUi: ui } = await server.ssrLoadModule('/src/components/WorkspaceConsentMac.jsx');
  const { I18nProvider } = await server.ssrLoadModule('/src/lib/i18n.jsx');
  const render = (props = {}, locale = 'en') => renderToStaticMarkup(React.createElement(I18nProvider, { locale },
    React.createElement(WorkspaceConsent, { ui, spaces, rooms, grants, onChange: assert.fail, ...props })));

  // 플랫폼 하나를 고르고 용도 네 가지를 켜고 꺼요(2026-12-23 소유자 확정 4번): 네 줄은 워크스페이스 전체 값, 다르게 둔 채널만 따로.
  // 값은 무엇이 나가는지를 말하므로, 켜진 허용이 화면에서 빠지지 않는지를 봐요.
  const tabOn = (markup) => [...markup.matchAll(/class="consent-tab on"[^>]*>[\s\S]*?<span>([^<]*)<\/span><\/button>/g)].map((m) => m[1]);
  const full = render();
  assert.deepEqual(tabOn(full), ['Codex'], '허용을 저장한 플랫폼이 먼저');
  assert.deepEqual(states(full), [true, true, true, true]);
  assert.match(full, /To OpenAI|OpenAI/);
  assert.match(full, /All channels/);
  assert.match(full, /channels you join later/i);
  assert.match(full, /aria-expanded="false"[^>]*>[\s\S]*?2 channels/i, '전체와 같은 채널은 접힌 한 줄');
  assert.deepEqual(states(render({ grants: grants.map((g) => ({ ...g, spaceId: 57 })) })), NONE, '다른 워크스페이스의 허용은 세지 않음');
  assert.doesNotMatch(full, /Other workspace|Unjoined|>Direct<|Archive/);
  // 채널 하나만 허용: 전체는 정한 적 없는 그대로 보이고, 허용한 채널은 "다르게 둔 채널"에 실제 값과 함께 드러남(숨은 허용 없음)
  const retained = grants.map(({ spaceId, roomIds, ...grant }) => ({ ...grant, roomId: 4 }));
  const partial = render({ grants: retained });
  assert.deepEqual(states(partial), NONE);
  const { t: en } = (await import('../core/i18n/index.mjs')).createI18n('en');
  assert.ok(partial.includes(en('composer.permissions.differs', { count: 1 })));
  assert.match(partial, /<b>Design<\/b><span class="val differs">/);
  assert.ok(partial.includes(`>${en('composer.permissions.all')}<`));
  // 전체를 허용한 뒤 채널 하나를 껐을 때(서버가 나머지 채널의 허용으로 나눔): 켠 채널이 더 많으면 켜진 것으로, 앞으로 참여할 채널은 빠진다고 적음
  const three = [...rooms, { id: 9, title: 'Ops', spaceId: 42, joined: true }];
  const most = render({ rooms: three, grants: grants.flatMap(({ spaceId, roomIds, ...g }) => [{ ...g, roomId: 3 }, { ...g, roomId: 9 }]) });
  assert.deepEqual(states(most), [true, true, true, true]);
  assert.ok(most.includes(en('composer.permissions.noFuture')));
  assert.match(most, /<b>Design<\/b><span class="val differs">/);
  assert.deepEqual(states(render({ grants: [grants[0]] })), [true, false, true, false], '용도마다 따로');
  assert.deepEqual(states(render({ roomId: 7 })), [], '다이렉트 메시지는 여기서 정하지 않음');
  assert.deepEqual(states(render({ roomId: 8 })), []);
  assert.deepEqual(states(render({ grants: [], rooms: [] }, 'ko')), NONE);
  assert.deepEqual(states(render({ grants: [], rooms: [], spaces: [] })), []);
  assert.equal((render({ busy: true }).match(/role="switch"[^>]*disabled/g) || []).length, 4);
  assert.equal((render({ grants: null }).match(/role="switch"[^>]*disabled/g) || []).length, 4, '아직 읽지 못했으면 누를 수 없음');
  // 스위치를 누르면 보고 있는 플랫폼의 그 용도만 보냄. "모든 채널과 같게"는 다른 것만 되돌림
  const Capture = (props) => { Capture.props = props; return null; };
  const sent = [];
  const board = (props) => { renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'en' }, React.createElement(WorkspaceConsent, { ui: { ...ui, Board: Capture }, spaces, rooms, grants, onChange: async (c) => { sent.push(c); }, ...props }))); return Capture.props; };
  board().whole[1].change(false);
  assert.deepEqual(sent.pop(), [{ spaceId: 42, scope: 'service', provider: 'codex', version: 1, allowed: false }]);
  const line = board({ grants: grants.slice(0, 2).map(({ spaceId, roomIds, ...g }) => ({ ...g, roomId: 4 })) }).differs[0];
  assert.deepEqual([line.key, line.uses.map((u) => u.checked)], [4, [true, true, true, false]]);
  line.reset();
  assert.deepEqual(sent.pop(), ['bot', 'service'].map((scope) => ({ roomId: 4, scope, provider: 'codex', version: 1, allowed: false })));
  // [작업 공간]은 거둔 것만 꺼짐(sendConsent.mjs 가 막는 것과 같음). 끄면 그 값을 그대로 보냄
  const off = (target) => ({ version: 1, scope: 'workspace', provider: 'codex', at: 1, ...target });
  const ids = ['codex', 'claude'];
  const shown = (props) => { const p = board({ grants: [], ids, ...props }); return [p.whole.map((u) => u.checked), p.differs.map((d) => [d.key, d.uses.map((u) => u.checked)])]; };
  const OFF = [false, false, false, false];
  assert.deepEqual(shown(), [NONE, []], '정한 적이 없으면 켜짐이고, 다르게 둔 채널도 없음');
  board({ grants: [], ids }).whole[2].change(false);
  assert.deepEqual(sent.pop(), [{ spaceId: 42, scope: 'workspace', provider: 'codex', version: 1, allowed: false }]);
  const space = off({ spaceId: 42, roomIds: [3, 4] });
  assert.deepEqual(shown({ revoked: [space] }), [OFF, []], '모든 채널에서 끔');
  assert.deepEqual(shown({ revoked: [{ ...space, provider: 'claude' }, { ...space, spaceId: 57 }] }), [NONE, []], '다른 플랫폼·다른 워크스페이스에서 끈 것');
  assert.deepEqual(shown({ revoked: [off({ roomId: 4 })] }), [NONE, [[4, OFF]]], '채널 하나만 끔');
  assert.deepEqual(shown({ revoked: [space], grants: [{ version: 1, scope: 'workspace', provider: 'codex', roomId: 4 }] }), [OFF, [[4, NONE]]], '모두 끄고 채널 하나만 켬');
  assert.deepEqual(shown({ revoked: ['bot', 'service', 'game'].map((scope) => ({ ...space, scope })) }), [NONE, []], '묻는 용도는 거둔 기록이 있어도 없어도 꺼짐');
  // 다이렉트 메시지도 채널과 같은 줄로(설정 화면만, 재확인 참고 7): 위에 견줄 값이 없어 가장 많은 값을 접은 줄에 함께 적고, 다르게 둔 것만 밖에 보임
  const people = [...rooms, { id: 11, title: 'Hana', spaceId: 42, joined: true, dm: { userId: 2 } }, { id: 12, title: 'Doyun', spaceId: 42, joined: true, dm: { userId: 3 } }, { id: 13, title: 'Other space', spaceId: 57, joined: true, dm: { userId: 4, spaceIds: [57] } }, { id: 14, title: 'Closed', spaceId: 42, joined: true, archived: true, dm: { userId: 5 } }];
  const direct = (props) => { const { dms } = board({ grants: [], ids, rooms: people, dms: true, ...props }); return dms && [dms.differs.map((d) => [d.key, d.uses.map((u) => u.checked)]), dms.others.map((d) => d.key), dms.value]; };
  const workOnly = en('composer.permissions.only', { names: en('composer.permissions.short.workspace') });
  assert.deepEqual(direct(), [[], [7, 11, 12], workOnly], '정한 적이 없으면 [작업 공간]만 켜짐. 다른 워크스페이스와 보관된 것은 빠짐');
  assert.deepEqual([direct({ dms: false }), direct({ roomId: 3 }), direct({ rooms })?.[1]], [null, null, [7]], '처음 설정과 채널 하나의 창에는 두지 않음');
  assert.deepEqual(direct({ revoked: [off({ roomId: 11 })] }), [[[11, OFF]], [7, 12], workOnly], '한 사람과의 대화만 끔');
  assert.deepEqual(direct({ revoked: [space] }), [[], [7, 11, 12], workOnly], '모든 채널에서 꺼도 다이렉트 메시지는 그대로');
  assert.deepEqual(direct({ revoked: [{ ...space, roomIds: [3, 4, 7, 11, 12], dms: true }] }), [[], [7, 11, 12], en('composer.permissions.none')], '모두 철회한 뒤');
  assert.deepEqual(direct({ revoked: [off({ roomId: 7 }), off({ roomId: 11 })], grants: [{ version: 1, scope: 'bot', provider: 'codex', roomId: 12 }] }), [[[12, [true, false, true, false]]], [7, 11], en('composer.permissions.none')], '많은 쪽이 기준');
  assert.equal(direct({ rooms: people.slice(0, 7), revoked: [off({ roomId: 11 })] })[2], workOnly, '같은 수면 정한 적 없는 값이 기준');
  // 서버는 대화를 거의 모두 전체 워크스페이스에 저장함: 상대가 이 워크스페이스에 있으면 대화 목록처럼 여기에도 보이고, 저장된 워크스페이스의 [모두 철회]도 따름
  const saved = { id: 15, title: 'Sora', spaceId: 57, joined: true, dm: { userId: 6, spaceIds: [57, 42] } };
  const away = { version: 1, scope: 'workspace', provider: 'codex', spaceId: 57, at: 1, dms: true, roomIds: [13, 15] };
  assert.deepEqual(direct({ rooms: [...people, saved] }), [[], [7, 11, 12, 15], workOnly]);
  assert.deepEqual(direct({ rooms: [...people, saved], revoked: [away] }), [[[15, OFF]], [7, 11, 12], workOnly]);
  const home = spaces.map((s) => (s.id === 42 ? { ...s, isDefault: true } : s));
  assert.deepEqual(direct({ rooms: [...people, saved], spaces: home, spaceId: 42 })[1], [7, 11, 12, 13, 15], '전체 워크스페이스에서는 모두');
  const one = board({ grants: [], ids, rooms: people, dms: true, revoked: [off({ roomId: 11 })] }).dms.differs[0];
  one.uses[2].change(true);
  assert.deepEqual([sent.pop(), one.reset], [[{ roomId: 11, scope: 'workspace', provider: 'codex', version: 1, allowed: true }], undefined]);
  const listed = render({ grants: [], ids, rooms: people, dms: true, revoked: [off({ roomId: 11 })] });
  assert.match(listed, /1 direct message set differently[\s\S]*?<b>Hana<\/b><span class="val differs">Nothing sent<\/span>[\s\S]*?aria-expanded="false"[^>]*>[\s\S]*?2 other direct messages\u00a0· Work area only/);
  assert.doesNotMatch(listed, /#<\/span><b>Hana|Doyun/, '이름 앞에 # 이 없고, 같은 값인 사람은 접어 둠');
  assert.equal(direct({ rooms: [...rooms, ...Array.from({ length: 200 }, (_, i) => ({ id: 100 + i, title: `P${i}`, spaceId: 42, joined: true, dm: { userId: 100 + i } }))] })[1].length, 201);
  // 연결한 에이전트가 하나도 없으면 스위치 없이 까닭만(예전 시안 코드는 여기서 설정 화면이 통째로 멈췄어요)
  assert.deepEqual(states(render({ ids: [] })), []);
  assert.ok(render({ ids: [], grants: [] }).includes(en('composer.permissions.noAgents')));
  assert.ok(render({ ids: [], emptyNote: 'WHY' }).includes('WHY'));
  // 보던 플랫폼으로 다시 들어옴(2026-12-18 소유자 재지적): 허용을 켜지 않고 고르기만 해도 이 기기에 워크스페이스마다 남겨요.
  const { readPicked, writePicked, PICKED_KEY } = await server.ssrLoadModule('/src/components/WorkspaceConsent.jsx');
  const kept = new Map();
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) };
  const before = globalThis.localStorage;
  globalThis.localStorage = store;
  t.after(() => { globalThis.localStorage = before; });
  assert.equal(readPicked(42), null, '고른 기록이 없으면 허용을 저장한 플랫폼으로');
  board().onPick('grok');
  assert.deepEqual(readPicked(42), ['grok']);
  assert.deepEqual(states(render()), NONE, 'Codex 허용만 있어도 보던 플랫폼 그대로');
  assert.equal(board().picked, 'grok');
  assert.equal(readPicked(57), null, '다른 워크스페이스는 따로');
  assert.equal(board({ spaceId: 57, grants: [] }).picked, CHAT_PLATFORM_IDS[0]);
  writePicked(57, ['codex']);
  assert.equal(board().picked, 'grok', '다른 워크스페이스에 남겨도 이 워크스페이스는 그대로');
  assert.deepEqual(JSON.parse(kept.get(PICKED_KEY)), { 42: ['grok'], 57: ['codex'] });
  // 예전 앱이 남긴 여럿 고른 기록: 목록 차례의 첫 플랫폼, 지금 연결하지 않은 것은 건너뜀
  writePicked(42, [...CHAT_PLATFORM_IDS].reverse());
  assert.deepEqual(readPicked(42), CHAT_PLATFORM_IDS, '목록 차례로');
  assert.equal(board({ ids: ['codex', 'grok'] }).picked, 'codex');
  kept.set(PICKED_KEY, '{broken');
  assert.equal(readPicked(42), null, '깨진 값은 무시');
  // 에이전트 연결 화면 말고는 연결한 플랫폼만(2026-12-18 소유자 결정, 내가 부르는 용도의 스위치): 고른 기록의 끊긴 플랫폼은 빼고 보여요.
  const connected = ['claude', 'codex', 'grok'];
  assert.equal((render({ ids: connected }).match(/class="consent-tab(?: on)?"/g) || []).length, 3);
  // 연결을 알 수 없으면(Mac 꺼짐·확인 실패) 허용이 저장된 플랫폼만 고를 수 있어요(끄기만 할 수 있게, 전체 목록을 보이지 않음)
  const { grantedIds } = await server.ssrLoadModule('/src/components/WorkspaceConsent.jsx');
  assert.deepEqual(grantedIds([{ provider: 'codex', scope: 'bot', allowed: true }, { provider: 'claude', scope: 'workspace' }, { provider: 'grok', scope: 'bot', allowed: false }, { provider: 'gemini', scope: 'context' }]), ['claude', 'codex']);
  assert.deepEqual(grantedIds(null), []);
  for (const f of ['src/components/BotConsentSettings.jsx', '../mobile/src/ui/AiConsentSettings.jsx']) {
    const code = (await import('node:fs')).readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.match(code, /const shownIds = useShownIds\(ids, (grants|rows)\);/, f);
    assert.equal((code.match(/ids=\{shownIds\}/g) || []).length, 1, `${f}: 다른 사람이 부를 때의 플랫폼은 그 채널 구성원의 봇이 쓰는 것(contextConsent.test.mjs)`);
  }
});
