// 봇 설정(봇 정보·기록): [저장] 없이 저장하면서 글을 잃지 않기(MA6a-15), 이름 길이(MA6a-06), 못 읽은 것을 0명·"없음"으로 말하지 않기, 기록을 사람 말로(MA6a-30).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bundle, screen } from './botScreen.mjs';
import { getLocale, setLocale, t as tr } from '../core/i18n/index.mjs';

const withLocale = (locale, fn) => { const before = getLocale(); setLocale(locale); try { return fn(); } finally { setLocale(before); } };

const UI = await bundle({ Settings: ['components/ServiceBotSettings.jsx', 'default'], Log: ['components/ServiceBotSettings.jsx', 'ServiceBotLog'], useSaveBotSettings: ['components/ServiceBotChips.jsx', 'useSaveBotSettings'], saveAllLeft: ['lib/leaveSave.js', 'saveAllLeft'] });
const { logLine } = await import('../src/lib/svcLog.js');
const bot = (extra = {}) => ({ id: 3, name: 'CI 지킴이', handle: 'ci-guard', whoCanAsk: 'me', askList: [], ownerId: 1, state: 'on', thisMac: true, rev: 4, photoV: 0, places: [{ roomId: 50 }], settings: { platform: 'claude', permission: 'ask', purpose: 'CI를 봐요' }, ...extra });
const props = (b, over = {}) => ({ bot: b, svc: { triggers: { 3: [] }, reloadBot: async () => {}, loadBot: async () => {}, setBot() {} }, roomTitle: (id) => ({ 50: '배포 준비' }[id] || ''), onToast() {}, ...over });
const NAME = tr('bots.dlg.name');
const later = () => { let done; const p = new Promise((r) => { done = r; }); return [p, done]; };

test('이름은 서버와 같은 30자까지만 적혀요(MA6a-06)', async (t) => {
  const ui = await screen(t);
  await ui.show(UI.Settings, props(bot()));
  assert.equal(ui.props(ui.field(NAME)).maxLength, 30);
});

test('글 칸에 초점이 있는 채 다른 화면으로 가도 저장해요. 이미 떠나며 저장한 것은 두 번 보내지 않아요(MA6a-15)', async (t) => {
  const patches = [], saves = [];
  const ui = await screen(t, { api: async (m, path, body) => { if (m === 'PATCH') patches.push(body); return {}; }, svcBotSaveSettings: async (id, s, rev) => { saves.push([s.purpose, rev]); return {}; } });
  await ui.show(UI.Settings, props(bot()));
  await ui.type(NAME, '배포 지킴이');
  await ui.blur(NAME);
  assert.deepEqual(patches, [{ name: '배포 지킴이' }]);
  await ui.type((n) => n.tagName === 'TEXTAREA', '배포를 봐요');
  await ui.hide();
  await ui.settle();
  assert.deepEqual(saves, [['배포를 봐요', 4]], '떠나지 않은 칸도 저장');
  assert.equal(patches.length, 1, '이름은 한 번만');
});

test('떠난 뒤의 실패: 봇이 없어진 것(404)이면 말하지 않고, 다른 까닭은 알림으로 말해요', async (t) => {
  for (const [status, want] of [[404, []], [403, []], [0, ['저장하지 못한 까닭']]]) await t.test(`${status || '연결 끊김'}`, async (t) => {
    const said = [];
    const ui = await screen(t, { api: async (m) => { if (m === 'PATCH') throw Object.assign(new Error('저장하지 못한 까닭'), { status, code: 'x' }); return {}; } });
    await ui.show(UI.Settings, props(bot(), { onToast: (text) => said.push(text) }));
    await ui.type(NAME, '배포 지킴이');
    await ui.hide();
    await ui.settle();
    assert.deepEqual(said, want);
  });
});

test('부르는 이름 뒤의 조사가 받침에 맞아요', async () => {
  assert.match(tr('bots.st.mentionNote', { name: 'PR 리뷰 봇' }), /@PR 리뷰 봇으로 부를/);
  assert.match(tr('bots.st.mentionNote', { name: '배포 지켜보기' }), /@배포 지켜보기로 부를/);
});

test('이름은 Enter 로도 저장해요. 한글을 조합하는 중의 Enter 는 저장하지 않아요', async (t) => {
  const patches = [];
  const ui = await screen(t, { api: async (m, path, body) => { if (m === 'PATCH') patches.push(body); return {}; } });
  await ui.show(UI.Settings, props(bot()));
  await ui.type(NAME, '배포 지킴이');
  const enter = async (nativeEvent) => { await ui.act(async () => ui.props(ui.field(NAME)).onKeyDown({ key: 'Enter', nativeEvent })); await ui.settle(); };
  await enter({ isComposing: true });
  assert.deepEqual(patches, []);
  await enter({});
  assert.deepEqual(patches, [{ name: '배포 지킴이' }]);
});

test('앞의 저장이 끝나지 않았어도 다음 칸이 사라지지 않고 차례로 저장돼요', async (t) => {
  const order = [];
  const [slow, release] = later();
  const ui = await screen(t, { api: async (m) => { if (m === 'PATCH') { order.push('name'); await slow; order.push('name done'); } return {}; }, svcBotSaveSettings: async () => { order.push('purpose'); return {}; } });
  await ui.show(UI.Settings, props(bot()));
  await ui.type(NAME, '배포 지킴이');
  ui.props(ui.field(NAME)).onBlur({});
  const area = ui.field((n) => n.tagName === 'TEXTAREA');
  await ui.type(area, '배포를 봐요');
  ui.props(area).onBlur({});
  await ui.settle();
  assert.deepEqual(order, ['name']);
  release();
  await ui.settle();
  assert.deepEqual(order, ['name', 'name done', 'purpose']);
});

test('다른 곳에서 다른 칸을 먼저 바꿨으면 새 판 위에 이 칸만 얹고, 같은 칸을 바꿨으면 그 칸에서 말해요', async (t) => {
  const saves = [];
  let fresh = { rev: 9, settings: { platform: 'codex', permission: 'ask', purpose: 'CI를 봐요' } };
  const ui = await screen(t, {
    svcBot: async () => fresh,
    svcBotSaveSettings: async (id, s, rev) => { saves.push([s.platform, s.purpose, rev]); if (rev !== fresh.rev) throw Object.assign(new Error('stale'), { code: 'stale' }); return {}; },
  });
  await ui.show(UI.Settings, props(bot()));
  const area = ui.field((n) => n.tagName === 'TEXTAREA');
  await ui.type(area, '배포를 봐요');
  await ui.blur(area);
  assert.deepEqual(saves, [['claude', '배포를 봐요', 4], ['codex', '배포를 봐요', 9]], '남이 바꾼 플랫폼은 그대로');
  assert.doesNotMatch(ui.text(), /먼저 바꿨어요/);
  saves.length = 0;
  fresh = { rev: 10, settings: { platform: 'codex', permission: 'ask', purpose: '남이 쓴 글' } };
  await ui.type(area, '또 바꾼 글');
  await ui.blur(area);
  assert.equal(saves.length, 1, '남이 쓴 글을 덮지 않음');
  assert.match(ui.text(), /다른 기기에서 먼저 바꿨어요/);
  await ui.show(UI.Settings, props(bot({ rev: 10, settings: fresh.settings })));
  await ui.press('내가 쓴 글로 바꾸기');
  assert.deepEqual(saves.at(-1), ['codex', '또 바꾼 글', 10], '내가 쓴 글은 사라지지 않아요');
});

// 저장은 서버처럼 판을 견줘요. 화면의 봇은 setBot·reloadBot 이 넣어 줄 때만 새로 와요
async function live(t, room = () => ({}), reloadBot = async () => {}) {
  const saves = [];
  const server = bot();
  const ui = await screen(t, {
    api: async (m, path, body) => { if (m === 'PATCH') { Object.assign(server, body); return { bot: { id: 3, name: server.name, handle: server.handle } }; } return {}; },
    svcBot: async () => ({ ...server }),
    svcBotSaveSettings: async (id, settings, rev) => {
      saves.push([settings.purpose, rev]);
      if (rev !== server.rev) throw Object.assign(new Error('stale'), { code: 'stale' });
      Object.assign(server, { settings, rev: rev + 1 });
      return { ...server };
    },
    ...room(server, saves),
  });
  const said = [];
  let put;
  const Live = () => {
    const [now, setBot] = ui.React.useState(bot);
    put = setBot;
    return ui.React.createElement(UI.Settings, props(now, { onToast: (text) => said.push(text), svc: { triggers: { 3: [] }, loadBot: async () => {}, reloadBot, setBot } }));
  };
  await ui.show(Live, {});
  const draw = async (next) => { await ui.act(async () => put(next)); await ui.settle(); };
  return { ui, saves, said, server, draw, area: () => ui.field((n) => n.tagName === 'TEXTAREA') };
}

test('저장한 뒤 봇을 아직 다시 읽지 못했어도, 이어서 고친 것을 다른 기기의 것과 겹쳤다고 하지 않아요', async (t) => {
  for (const [name, reload] of [['다시 읽지 못함', async () => {}], ['다시 읽기가 끝나지 않음', () => new Promise(() => {})]]) await t.test(name, async (t) => {
    const w = await live(t, undefined, reload);
    await w.ui.type(w.area(), '첫 글');
    await w.ui.blur(w.area());
    await w.ui.type(w.area(), '둘째 글');
    await w.ui.blur(w.area());
    assert.deepEqual(w.saves, [['첫 글', 4], ['둘째 글', 5]]);
    assert.doesNotMatch(w.ui.text(), /먼저 바꿨어요/);
  });
  await t.test('저장하는 사이 더 고친 채 떠남', async (t) => {
    const [slow, release] = later();
    const w = await live(t, (server, saves) => ({ svcBotSaveSettings: async (id, settings, rev) => { saves.push([settings.purpose, rev]); if (rev === 4) await slow; if (rev !== server.rev) throw Object.assign(new Error('stale'), { code: 'stale' }); Object.assign(server, { settings, rev: rev + 1 }); return { ...server }; } }));
    await w.ui.type(w.area(), '첫 글');
    w.ui.props(w.area()).onBlur({});
    await w.ui.type(w.area(), '둘째 글');
    await w.ui.hide();
    release();
    await w.ui.settle();
    assert.deepEqual([w.saves, w.said, w.server.settings.purpose], [[['첫 글', 4], ['둘째 글', 5]], [], '둘째 글']);
  });
});

test('저장이 끝나거나 다른 칸이 새로 와도, 그사이 더 적은 글을 덮지 않아요', async (t) => {
  await t.test('이름이 저장되는 사이 하는 일을 적음', async (t) => {
    const w = await live(t);
    await w.ui.type(w.area(), '배포를 봐');
    await w.draw({ ...bot(), name: '배포 지킴이' });
    assert.equal(w.ui.props(w.area()).value, '배포를 봐');
  });
  await t.test('Enter 로 저장한 이름에 이어 적음', async (t) => {
    const w = await live(t);
    await w.ui.type(NAME, '배포');
    const [slow, release] = later();
    w.ui.props(w.ui.field(NAME)).onKeyDown({ key: 'Enter', nativeEvent: {} });
    await w.ui.type(NAME, '배포 지킴이');
    release(); await slow;
    await w.draw({ ...bot(), name: '배포' });
    assert.equal(w.ui.props(w.ui.field(NAME)).value, '배포 지킴이');
  });
  await t.test('적지 않은 칸은 새 값을 따라감', async (t) => {
    const w = await live(t);
    await w.draw({ ...bot(), name: '남이 바꾼 이름', settings: { ...bot().settings, purpose: '남이 쓴 글' } });
    assert.deepEqual([w.ui.props(w.ui.field(NAME)).value, w.ui.props(w.area()).value], ['남이 바꾼 이름', '남이 쓴 글']);
  });
});

const THEIRS = tr('bots.st.stale');
test('적는 중에 다른 기기가 같은 칸을 고치면 말없이 덮지 않고, 먼저 바꿨다고 알리고 내 글을 되살릴 수 있어요', async (t) => {
  await t.test('하는 일', async (t) => {
    const w = await live(t);
    await w.ui.type(w.area(), '내 글');
    Object.assign(w.server, { rev: 9, settings: { ...bot().settings, purpose: '남이 쓴 글' } });
    await w.draw({ ...w.server });
    assert.equal(w.ui.props(w.area()).value, '내 글', '적는 동안에는 덮지 않음');
    await w.ui.blur(w.area());
    assert.deepEqual([w.saves, w.ui.props(w.area()).value], [[], '남이 쓴 글']);
    assert.ok(w.ui.text().includes(THEIRS));
    await w.ui.type(NAME, '새 이름');
    await w.ui.blur(NAME); // 다른 칸을 저장해도 되살릴 글은 남아요
    assert.equal(w.server.name, '새 이름');
    await w.ui.press('내가 쓴 글로 바꾸기');
    assert.deepEqual([w.saves, w.ui.props(w.area()).value], [[['내 글', 9]], '내 글']);
    assert.ok(!w.ui.text().includes(THEIRS));
  });
  await t.test('이름', async (t) => {
    const w = await live(t);
    await w.ui.type(NAME, '내 이름');
    w.server.name = '남이 바꾼 이름';
    await w.draw({ ...w.server });
    await w.ui.blur(NAME);
    assert.deepEqual([w.server.name, w.ui.props(w.ui.field(NAME)).value], ['남이 바꾼 이름', '남이 바꾼 이름']);
    await w.ui.press('내가 쓴 글로 바꾸기');
    assert.deepEqual([w.server.name, w.ui.props(w.ui.field(NAME)).value], ['내 이름', '내 이름']);
  });
  await t.test('적던 채로 떠나면 알림으로', async (t) => {
    const w = await live(t);
    await w.ui.type(w.area(), '내 글');
    await w.draw({ ...bot(), rev: 9, settings: { ...bot().settings, purpose: '남이 쓴 글' } });
    await w.ui.hide();
    await w.ui.settle();
    assert.deepEqual([w.saves, w.said], [[], [THEIRS]]);
  });
  await t.test('같은 글이면 겹침이 아님', async (t) => {
    const w = await live(t);
    await w.ui.type(w.area(), '같은 글');
    await w.draw({ ...bot(), rev: 9, settings: { ...bot().settings, purpose: '같은 글' } });
    await w.ui.blur(w.area());
    assert.deepEqual(w.saves, []);
    assert.ok(!w.ui.text().includes(THEIRS));
  });
  await t.test('원래 글로 되돌려 적었으면 적지 않은 것과 같음', async (t) => {
    const w = await live(t);
    await w.ui.type(w.area(), '내 글');
    await w.ui.type(w.area(), bot().settings.purpose);
    await w.draw({ ...bot(), rev: 9, settings: { ...bot().settings, purpose: '남이 쓴 글' } });
    assert.equal(w.ui.props(w.area()).value, '남이 쓴 글');
  });
});

const MORE = tr('bots.autos.more'), ENG = tr('bots.dlg.engName'), MINE = tr('bots.st.useMine');
const closing = async (ui) => { let left; await ui.act(async () => { left = await UI.saveAllLeft(); }); await ui.settle(); return left; };
const reasons = (ui) => ui.all((n) => n.attrs.class === 'svc-new-err').map((n) => n.textContent);
test('창을 닫다 접어 둔 영어 이름을 저장하지 못하면 그 칸을 펴서 까닭을 보이고 그 칸으로 가요', async (t) => {
  for (const [name, text, room] of [['쓸 수 없는 이름', '한글'], ['저장 실패', 'new-name', () => ({ api: async (m) => { if (m === 'PATCH') throw Object.assign(new Error('서버 오류'), { status: 500 }); return {}; } })]]) await t.test(name, async (t) => {
    const w = await live(t, room);
    await w.ui.press(MORE);
    await w.ui.type(ENG, text);
    await w.ui.press(MORE);
    assert.equal(w.ui.field(ENG), null);
    assert.equal(await closing(w.ui), 1);
    assert.equal(w.ui.props(w.ui.field(ENG)).value, text);
    assert.equal(reasons(w.ui).length, 1);
    assert.equal(w.ui.doc.activeElement, w.ui.field(ENG));
  });
});

test('다른 칸을 저장하지 못하거나 폴더를 골라도, 겹친 "하는 일"의 [내가 쓴 글로 바꾸기]는 남아요', async (t) => {
  const clash = async (w) => {
    await w.ui.type(w.area(), '내 글');
    Object.assign(w.server, { rev: 9, settings: { ...bot().settings, purpose: '남이 쓴 글' } });
    await w.draw({ ...w.server });
  };
  const back = async (w) => {
    await w.ui.press(MINE);
    assert.deepEqual([w.server.settings.purpose, w.ui.props(w.area()).value], ['내 글', '내 글']);
    assert.ok(!w.ui.text().includes(THEIRS));
  };
  await t.test('접어 둔 틀린 영어 이름과 함께 창을 닫음', async (t) => {
    const w = await live(t);
    await w.ui.press(MORE);
    await w.ui.type(ENG, '한글');
    await w.ui.press(MORE);
    await clash(w);
    w.area().focus();
    assert.equal(await closing(w.ui), 1);
    assert.equal(w.ui.props(w.area()).value, '남이 쓴 글');
    assert.equal(reasons(w.ui).length, 2, '두 칸 모두 까닭이 보여요');
    assert.equal(w.ui.doc.activeElement, w.area(), '되살릴 글이 있는 칸에 그대로');
    await back(w);
    assert.equal(reasons(w.ui).length, 1, '영어 이름의 까닭은 고칠 때까지 남아요');
  });
  await t.test('이름 저장 실패', async (t) => {
    const w = await live(t, () => ({ api: async (m) => { if (m === 'PATCH') throw Object.assign(new Error('서버 오류'), { status: 500 }); return {}; } }));
    await clash(w);
    await w.ui.blur(w.area());
    await w.ui.type(NAME, '새 이름');
    await w.ui.blur(NAME);
    assert.equal(reasons(w.ui).length, 2);
    await back(w);
  });
  await t.test('폴더를 골라 저장함', async (t) => {
    const w = await live(t, () => ({ pickFolder: async () => '/tmp/work' }));
    await clash(w);
    await w.ui.blur(w.area());
    await w.ui.press(tr('bots.dlg.pickBtn'));
    assert.equal(w.server.settings.folder, '/tmp/work');
    await back(w);
  });
});

test('저장하지 못한 글은 다른 기기의 값이 와도 칸에 남고, 저장하는 사이 원래 글로 되돌린 것도 저장해요', async (t) => {
  await t.test('저장 실패', async (t) => {
    const w = await live(t, () => ({ svcBotSaveSettings: async () => { throw Object.assign(new Error('서버 오류'), { status: 500 }); } }));
    await w.ui.type(w.area(), '내 글');
    await w.ui.blur(w.area());
    await w.draw({ ...bot(), rev: 9, settings: { ...bot().settings, purpose: '남이 쓴 글' } });
    assert.equal(w.ui.props(w.area()).value, '내 글');
  });
  await t.test('되돌림', async (t) => {
    const [slow, release] = later();
    const w = await live(t, (server, saves) => ({ svcBotSaveSettings: async (id, settings, rev) => { saves.push([settings.purpose, rev]); if (rev === 4) await slow; Object.assign(server, { settings, rev: rev + 1 }); return { ...server }; } }));
    const first = bot().settings.purpose;
    await w.ui.type(w.area(), '첫 글');
    w.ui.props(w.area()).onBlur({});
    await w.ui.type(w.area(), first);
    release(); await w.ui.settle();
    assert.equal(w.ui.props(w.area()).value, first);
    await w.ui.blur(w.area());
    assert.deepEqual([w.saves, w.server.settings.purpose], [[['첫 글', 4], [first, 5]], first]);
  });
});

test('적다 떠난 저장이 끝나기 전에 돌아와도 보낸 글이 보이고, 이어서 고친 것이 앞 저장을 이어요', async (t) => {
  const back = async (t, answer) => {
    const [slow, release] = later();
    const said = [], saves = [], typing = new Map();
    const server = bot();
    const ui = await screen(t, {
      svcBot: async () => ({ ...server }),
      svcBotSaveSettings: async (id, settings, rev) => {
        saves.push([settings.purpose, rev]);
        if (saves.length === 1) { await slow; if (answer) throw answer; }
        if (rev !== server.rev) throw Object.assign(new Error('stale'), { code: 'stale' });
        Object.assign(server, { settings, rev: rev + 1 });
        return { ...server };
      },
    });
    let see;
    const Both = () => {
      const [on, setOn] = ui.React.useState(true);
      const [now, setBot] = ui.React.useState(bot);
      see = (v) => ui.act(async () => setOn(v));
      return on ? ui.React.createElement(UI.Settings, props(now, { onToast: (text) => said.push(text), svc: { typing, triggers: { 3: [] }, loadBot: async () => {}, reloadBot: async () => {}, setBot } })) : null;
    };
    await ui.show(Both, {});
    const area = () => ui.field((n) => n.tagName === 'TEXTAREA');
    await ui.type(area(), '첫 글');
    await see(false);
    await see(true);
    return { ui, area, see, said, saves, server, typing, release: async () => { release(); await ui.settle(); } };
  };
  await t.test('이어서 고침', async (t) => {
    const w = await back(t);
    assert.equal(w.ui.props(w.area()).value, '첫 글');
    await w.ui.type(w.area(), '둘째 글');
    w.ui.props(w.area()).onBlur({});
    await w.release();
    assert.deepEqual([w.saves, w.said, w.ui.props(w.area()).value], [[['첫 글', 4], ['둘째 글', 5]], [], '둘째 글']);
    assert.ok(!w.ui.text().includes(THEIRS));
  });
  await t.test('원래 글로 되돌림', async (t) => {
    const w = await back(t);
    await w.ui.type(w.area(), bot().settings.purpose);
    await w.release();
    assert.equal(w.ui.props(w.area()).value, bot().settings.purpose);
    await w.see(false); await w.ui.settle();
    assert.equal(w.server.settings.purpose, bot().settings.purpose);
  });
  await t.test('저장하지 못하면 글이 칸에 남고, 다시 떠날 때 보냄', async (t) => {
    const w = await back(t, Object.assign(new Error('서버 오류'), { status: 500 }));
    await w.release();
    assert.deepEqual([w.said, w.ui.props(w.area()).value], [['서버 오류'], '첫 글']);
    await w.see(false); await w.ui.settle();
    assert.equal(w.server.settings.purpose, '첫 글');
    assert.equal(w.typing.size, 0, '저장이 끝나고 화면도 없으면 남기지 않음');
  });
});

test('채널의 사람을 읽지 못하면 0명이라 하지 않고 다시 읽을 수 있어요', async (t) => {
  let ok = false;
  const ui = await screen(t, { api: async (m, path) => { if (path.startsWith('/api/rooms/') && !ok) throw new Error('x'); return { members: [{ userId: 1, name: '나' }, { userId: 2, name: '서준' }] }; }, svcBotsMaxRuns: async () => 2 });
  await ui.show(UI.Settings, props(bot()));
  assert.doesNotMatch(ui.text(), /0명/);
  assert.match(ui.text(), /부를 수 있게 될 사람을 불러오지 못했어요/);
  ok = true;
  await ui.press(/다시 시도/);
  assert.match(ui.text(), /1명/);
});

test('봇을 채널에 넣은 바로 뒤에도 부를 수 있는 사람 수가 맞고, 넓히는 확인은 지금 구성원을 다 읽은 뒤에 물어요(S2B-24)', async (t) => {
  const people = [{ userId: 1, name: '나' }, { userId: 2, name: '이도윤' }];
  let hold = null;
  const patches = [];
  const ui = await screen(t, { api: async (m, path, body) => { if (m === 'PATCH') { patches.push(body); return {}; } if (path.startsWith('/api/rooms/')) { await hold; return { members: people }; } return {}; } });
  await ui.show(UI.Settings, props(bot({ places: [] })));
  await ui.show(UI.Settings, props(bot())); // 채널에 넣어도 봇의 updatedAt 은 그대로예요
  const row = () => ui.button(/^봇이 있는 채널의 사람들/);
  assert.match(row().textContent, /1명$/);
  const [slow, release] = later();
  hold = slow;
  people.push({ userId: 5, name: '박서연' });
  await ui.press(row());
  assert.doesNotMatch(ui.text(), /부르게 할까요/, '읽는 중에는 묻지 않아요');
  release();
  await ui.settle();
  assert.match(ui.text(), /이 봇이 있는 채널의 2명이 봇을 부르게 할까요/);
  await ui.press(/^바꾸기/);
  assert.deepEqual(patches, [{ whoCanAsk: 'room' }]);
});

test('봇이 있는 채널이 없으면 "0명이 부르게"라고 묻지 않아요(S2B-24)', async (t) => {
  const ui = await screen(t, { api: async () => ({}) });
  await ui.show(UI.Settings, props(bot({ places: [] })));
  await ui.press(/^봇이 있는 채널의 사람들/);
  assert.match(ui.text(), /채널의 사람들이 봇을 부르게 할까요/);
});

test('기록: 못 읽었으면 없다고 하지 않고, 줄은 사람 말로 보여요', async (t) => {
  let ok = false;
  const at = '2026-12-23T00:00:00Z';
  const entries = [
    { id: 9, at, action: 'edit', detail: 'sealed,host_device', source: '' }, { id: 8, at, action: 'ext_ignore', source: 'github', detail: 'quiet' }, { id: 7, at, action: 'run_end', detail: 'failed:lease', source: 'ohabout' },
    { id: 6, at, action: 'token_refresh', source: 'gitlab', detail: 'ok' }, { id: 5, at, action: 'skip', source: 'upkeep', detail: 'paused' }, { id: 4, at, action: 'unplace', roomId: 50, detail: 'left' },
  ];
  const ui = await screen(t, { api: async () => { if (!ok) throw new Error('x'); return { entries }; } });
  await ui.show(UI.Log, props(bot()));
  assert.match(ui.text(), /불러오지 못했어요/);
  assert.doesNotMatch(ui.text(), /아직 기록이 없어요/);
  ok = true;
  await ui.press(/다시 시도/);
  const text = ui.text();
  assert.match(text, /설정을 바꿨어요하는 일, 일하는 Mac/);
  assert.match(text, /Mac이 응답하지 않아 멈췄어요/);
  assert.doesNotMatch(text, /끝내지 못했어요/, '까닭이 있으면 까닭만');
  assert.match(text, /기억 정리: 건너뛰었어요멈춰 있었어요/);
  assert.match(text, /채널에서 뺐어요배포 준비 · 내가 나간 채널이에요/);
  assert.doesNotMatch(text, /_|sealed|quiet|lease|gitlab|upkeep/, '날것의 이름이 없음');
});

test('기록: 서버가 남기는 모든 일이 두 언어에서 빈 글·날것 없이 읽혀요', () => {
  const src = ['svcBots', 'svcTriggers', 'svcConnect', 'connectors/github', 'connectors/gitlab', 'connectors/jira', 'connectors/slack', 'connectors/google'].map((f) => readFileSync(new URL(`../../server/src/${f}.js`, import.meta.url), 'utf8')).join('\n');
  const rows = [...src.matchAll(/audit(?:Throttled)?\((?:[^,()]|\([^()]*\))+, '([a-z_]+)'(?:, \{([^\n]*?)\})?/g)].map(([, action, rest = '']) => ({ action, detail: /detail: [`']([a-z_:0-9]*)/.exec(rest)?.[1] || '', source: /source: '([a-z]+)'/.exec(rest)?.[1] || 'github' }));
  assert.ok(rows.length > 50, `찾은 줄 ${rows.length}`);
  assert.deepEqual(['ko', 'en'].map((lang) => withLocale(lang, () => logLine({ action: 'ext_event', source: 'gitlab', detail: 'ignored:hidden' }).note)), ['부른 줄을 읽지 못했어요', 'The line that calls the bot can’t be read']);
  const quiet = new Set(['token_refresh']);
  for (const r of rows) for (const lang of ['ko', 'en']) {
    const line = withLocale(lang, () => logLine(r));
    if (!line) { assert.ok(quiet.has(r.action) || ['manifest_renamed', 'pinned'].includes(r.detail), `${r.action}:${r.detail} 를 말하지 않아요`); continue; }
    assert.ok(line.text && !/bots\.|undefined|_/.test(`${line.text} ${line.note}`), `${lang} ${r.action}:${r.detail} → ${JSON.stringify(line)}`);
  }
});

test('봇 대화의 칩: 다시 읽기가 늦거나 끝나지 않아도, 이어서 고른 것을 기다리게 하거나 앞선 내 저장과 겹쳤다고 하지 않아요', async (t) => {
  const server = bot(), saves = [], said = [];
  const ui = await screen(t, {
    svcBot: async () => ({ ...server }),
    svcBotSaveSettings: async (id, settings, rev) => {
      saves.push([settings.model, settings.permission, rev]);
      if (rev !== server.rev) throw Object.assign(new Error('stale'), { code: 'stale' });
      Object.assign(server, { settings, rev: rev + 1 });
      return { ...server };
    },
  });
  let save, shown;
  const Live = () => {
    const [now, setBot] = ui.React.useState(bot);
    shown = now;
    save = UI.useSaveBotSettings(now, { reloadBot: () => new Promise(() => {}), setBot }, (text) => said.push(text));
    return null;
  };
  await ui.show(Live, {});
  const done = [];
  await ui.act(async () => { void save({ model: 'm2' }).then((ok) => done.push(ok)); void save({ permission: 'acceptEdits' }).then((ok) => done.push(ok)); void save({ model: 'm3' }).then((ok) => done.push(ok)); });
  await ui.settle();
  assert.deepEqual([done, said], [[true, true, true], []]);
  assert.deepEqual(saves.map((x) => x[2]), [4, 5, 6]);
  assert.deepEqual([shown.settings.model, shown.settings.permission, shown.rev, shown.name], ['m3', 'acceptEdits', 7, 'CI 지킴이'], '고른 값이 바로 화면에 들어와요');
});

test('봇 대화의 칩: 누른 지 오래돼 받지 않은 저장은 저장하지 못했다고만 말해요', async (t) => {
  const said = [];
  const ui = await screen(t, { svcBotSaveSettings: async () => { throw Object.assign(new Error('주 창에서 버튼을 직접 눌러 주세요.'), { code: 'need_press' }); } });
  let save;
  const Live = () => { save = UI.useSaveBotSettings(bot(), { reloadBot: async () => {}, setBot() {} }, (text) => said.push(text)); return null; };
  await ui.show(Live, {});
  await ui.act(async () => { assert.equal(await save({ model: 'm2' }), false); });
  assert.deepEqual(said, [tr('presets.card.saveFailed')]);
});
