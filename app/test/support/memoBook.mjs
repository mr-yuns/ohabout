// 달력과 메모장(src/components/DayBook.jsx)을 Mac 홈(homeBook.test.mjs)과 폰의 달력·메모(mobile/test/memo-book.test.mjs)에서 같은 장면으로 써 보는 시험.
import assert from 'node:assert/strict';
import { heldTimers, later } from './heldTimers.mjs';
import { SAVE_MS } from '../../src/lib/memoSaver.js';
import { addDays, dayKey, dayTitle } from '../../src/lib/memoDays.js';

export const err = (code, message = code) => Object.assign(new Error(message), { code });
export const row = (id, text, over = {}) => ({ id, text, locked: false, pinned: false, rev: 1, createdAt: '2026-12-01T01:00:00.000Z', updatedAt: '2026-12-01T01:00:00.000Z', ...over });

/** 서버에 있는 메모와 기기의 통로(Mac 은 window.room, 폰은 room). fail[이름] 이 있으면 그 요청은 실패해요 */
export function memoServer(rows = []) {
  const kept = new Map(rows.map((m) => [m.id, m]));
  const heard = new Set();
  const s = {
    kept, calls: [], fail: {}, wait: null,
    texts: () => [...kept.values()].map((m) => m.text),
    say: () => { for (const f of [...heard]) f({ type: 'memo.changed' }); },
    /** 다른 기기에서 고침(글이 null 이면 지움) */
    other(id, text) { if (text === null) kept.delete(id); else kept.set(id, { ...kept.get(id), text, rev: kept.get(id).rev + 1 }); s.say(); },
  };
  const step = async (name, args, work) => {
    if (name !== 'list') s.calls.push([name, ...args]);
    if (s.wait && name !== 'list') await s.wait;
    if (name === 'list' && s.slow) await s.slow;
    if (name === 'edit' && s.refuse === args[0]) throw err('offline');
    if (s.fail[name]) throw s.fail[name];
    return work();
  };
  const edit = (id, rev, text) => step('edit', [id, rev, text], () => {
    const now = kept.get(id);
    if (!now) throw err('no_memo');
    if (now.rev !== rev) throw err('stale');
    kept.set(id, { ...now, text, rev: rev + 1 });
    return { ...kept.get(id) };
  });
  let made = 0;
  const memoAdd = (text, pinned, day, id = `again-${made += 1}`) => step('add', [text, day || '', id], () => {
    if (kept.has(id)) throw err('memo_exists');
    kept.set(id, row(id, text, { pinned, createdAt: new Date().toISOString(), ...(day ? { day } : {}) }));
    return { ...kept.get(id) };
  });
  const shared = {
    memoList: () => step('list', [], () => [...kept.values()].map((m) => ({ ...m }))), memoAdd,
    memoPin: (id, pinned) => step('pin', [id, pinned], () => { kept.set(id, { ...kept.get(id), pinned }); return { ...kept.get(id) }; }),
    memoRemove: (id) => step('remove', [id], () => { if (!kept.delete(id)) throw err('no_memo'); }),
  };
  s.mac = { ...shared, memoEdit: edit, onEvent: (f) => { heard.add(f); return () => heard.delete(f); }, openExternal() {} };
  s.phone = { ...shared, memoEdit: (m, text) => edit(m.id, m.rev, text), on: (name, f) => { if (name === 'event') heard.add(f); }, off: (_name, f) => heard.delete(f) };
  return s;
}

/**
 * open(t, server) → { screen, show(), leave(), restart(), told: 알림들 }
 * show: 화면을 (다시) 열어요 · leave: 다른 화면으로 · restart: 앱을 껐다 켬(남긴 글만 이어져요) · small: 크게 보기에서 작게(Esc·뒤로)
 * fresh: 목록의 [+] · see: 달력과 메모 목록이 다른 화면인 곳(폰)에서 그 화면으로 옮겨요. 한 화면인 Mac 은 주지 않아요
 */
export function bookCases(test, name, open) {
  const today = () => dayKey();
  const world = async (t, rows, more = {}) => {
    const held = heldTimers(t, SAVE_MS); // 손을 멈추고 기다리는 저장은 시험이 불러요
    const server = Object.assign(memoServer(rows), more);
    const w = Object.assign(await open(t, server), { server, held });
    const { screen } = w;
    w.see ||= async () => {};
    w.fresh ||= () => screen.on(screen.all('.memos-h')[0].querySelector('button'), 'onClick');
    w.saved = async () => { await screen.run(() => { while (held.size) held.fire(); }); await screen.settle(); };
    w.boxes = () => screen.all('textarea');
    w.value = (el) => screen.propsOf(el).value;
    w.pad = () => screen.all('.leaf').map((el) => { const box = el.querySelector('textarea'); return box ? w.value(box) : el.querySelector('.leaf-text')?.textContent.replace(/\n$/, '') ?? el.textContent; });
    w.write = async (text, at = 0) => { const el = w.boxes()[at]; el.focus(); await screen.type(el, text); };
    w.away = async (at = 0) => { const el = w.boxes()[at]; el.blur(); await screen.on(el, 'onBlur'); };
    w.edit = async (at = 0) => { await screen.on(screen.all('.leaf-text')[at], 'onFocus'); return w.boxes()[0]; };
    w.day = (key) => screen.all('.cal-day').find((b) => b.attrs['data-day'] === key);
    w.goDay = async (key) => { await screen.on(w.day(key), 'onClick'); };
    w.rows = () => screen.all('.memos-row').map((b) => b.querySelector('b').textContent);
    w.title = () => screen.all('.pad')[0].attrs['aria-label'];
    await w.show();
    return w;
  };

  test(`${name}: 오늘의 메모장에 적으면 저절로 저장돼 달력과 목록에 나타나고, 쓰던 칸과 포커스는 그대로예요`, async (t) => {
    const w = await world(t);
    assert.equal(w.title(), dayTitle(today()));
    const [box] = w.boxes();
    assert.notEqual(w.doc.activeElement, box, '화면을 열었다고 쓰는 칸으로 들어가지 않아요(폰은 자판이 올라와요)');
    await w.write('장보기\n우유');
    assert.deepEqual(w.server.calls, []);
    await w.saved();
    assert.deepEqual(w.server.calls.map((c) => c.slice(0, 3)), [['add', '장보기\n우유', today()]]);
    assert.equal(w.boxes()[0], box, '저장돼도 같은 칸');
    assert.equal(w.doc.activeElement, box);
    await w.see('memos');
    assert.deepEqual(w.rows(), ['장보기']);
    await w.see('calendar');
    if (w.boxes().length === 0) await w.edit();
    await w.write('장보기\n우유, 빵');
    await w.saved();
    assert.deepEqual(w.server.texts(), ['장보기\n우유, 빵']);
    assert.match(w.day(today()).attrs.class, /\bhas\b/);
    assert.match(w.day(today()).attrs['aria-label'], /메모 1개$/);
  });

  test(`${name}: 쓰다가 날을 옮겨도 앞 날의 메모로 저장되고, 돌아오면 그 글이 있어요`, async (t) => {
    const w = await world(t);
    await w.see('calendar');
    const other = addDays(today(), today().endsWith('-01') ? 1 : -1);
    await w.write('오늘 쓰던 글');
    await w.goDay(other);
    assert.equal(w.title(), dayTitle(other));
    assert.deepEqual(w.server.calls.map((c) => c.slice(0, 3)), [['add', '오늘 쓰던 글', today()]], '기다리지 않고 바로');
    assert.deepEqual(w.pad(), ['']);
    await w.goDay(today());
    assert.deepEqual(w.pad(), ['오늘 쓰던 글']);
  });

  test(`${name}: 끊긴 채 쓰다가 다른 화면에 갔다 와도, 앱을 껐다 켜도 글이 남고 이어지면 저장돼요`, async (t) => {
    const w = await world(t, [row('A', '있던 글', { day: today() })]);
    w.server.fail = { edit: err('offline'), add: err('offline') };
    const box = await w.edit();
    await screenType(w, box, '있던 글에 이어서');
    await w.leave();
    assert.deepEqual(w.server.texts(), ['있던 글']);
    await w.show();
    assert.deepEqual(w.pad(), ['있던 글에 이어서']);
    await w.restart();
    w.server.fail.list = err('offline', '연결할 수 없어요');
    await w.show();
    assert.deepEqual(w.pad(), ['있던 글에 이어서']);
    assert.equal(w.screen.button('닫기'), null, '목록을 받지 못한 동안은 지워진 메모로 보지 않아요');
    w.server.fail = {};
    await w.screen.run(() => w.server.say());
    await until(() => w.server.texts()[0] === '있던 글에 이어서', w.screen);
  });

  test(`${name}: 저장하지 못한 까닭은 그 메모 아래에 보이고 글은 남아요. 너무 긴 글은 줄이면 다시 저장돼요`, async (t) => {
    const w = await world(t);
    w.server.fail = { add: err('too_long', '메모는 10,000자까지 쓸 수 있어요.') };
    await w.write('긴 글');
    await w.saved();
    const why = w.screen.all('.memo-conflict')[0];
    assert.equal(why.attrs.role, 'alert');
    assert.match(why.textContent, /10,000자/);
    assert.equal(why.querySelectorAll('button').length, 0, '그대로 다시 보내도 같은 답이라 단추가 없어요');
    assert.deepEqual(w.pad(), ['긴 글']);
    w.server.fail = {};
    await w.write('줄인 글');
    await w.saved();
    assert.deepEqual(w.server.texts(), ['줄인 글']);
    assert.equal(w.screen.all('.memo-conflict').length, 0);
  });

  test(`${name}: 보고 있는 메모가 다른 기기에서 바뀌면 바뀐 글로, 쓰는 중이면 그대로 두고 고르게 해요`, async (t) => {
    const w = await world(t, [row('A', '처음 글', { day: today() })]);
    await w.screen.run(() => w.server.other('A', '다른 기기 글 1'));
    await until(() => w.pad()[0] === '다른 기기 글 1', w.screen);
    for (const [choice, left, theirs = left] of [['다른 기기의 글 쓰기', '다른 기기 글 2'], ['내 글로 저장', '내 글', '다른 기기 글 3']]) {
      const box = await w.edit();
      await screenType(w, box, '내 글');
      await w.screen.run(() => w.server.other('A', theirs));
      await until(() => w.screen.button(choice), w.screen);
      assert.equal(w.value(w.boxes()[0]), '내 글', '쓰던 글은 건드리지 않아요');
      assert.ok(w.screen.text().includes(theirs));
      assert.equal(w.server.calls.length, 0, '고르기 전에는 덮지 않아요');
      await w.screen.press(choice);
      await w.saved();
      assert.equal(w.server.texts()[0], left);
      assert.equal(w.screen.button(choice), null);
      if (w.boxes()[0]) await w.away();
      assert.deepEqual(w.pad(), [left]);
    }
  });

  test(`${name}: 쓰던 메모가 다른 기기에서 지워지면 글을 두고 알려요. [닫기]를 눌러야 사라져요`, async (t) => {
    const w = await world(t, [row('A', '처음 글', { day: today() })]);
    const box = await w.edit();
    await screenType(w, box, '쓰던 글');
    await w.screen.run(() => w.server.other('A', null));
    await until(() => w.screen.button('닫기'), w.screen);
    assert.deepEqual(w.pad(), ['쓰던 글']);
    await w.screen.press('닫기');
    assert.deepEqual(w.pad(), ['']);
    assert.deepEqual(w.server.calls, []);
  });

  test(`${name}: 다 지우고 칸을 떠나면 메모가 지워지고, [되돌리기]로 같은 날에 되살려요. 떠나기 전에는 지우지 않아요`, async (t) => {
    const w = await world(t, [row('A', '지울 글', { day: today() })]);
    const box = await w.edit();
    await screenType(w, box, '');
    await w.saved();
    assert.deepEqual(w.server.texts(), ['지울 글']);
    await w.away();
    assert.deepEqual(w.server.texts(), []);
    assert.deepEqual(w.pad(), ['']);
    const undo = w.told.at(-1);
    assert.equal(undo.text, '메모를 삭제했어요.');
    assert.equal(undo.label, '되돌리기');
    await w.screen.run(() => undo.run());
    assert.deepEqual([...w.server.kept.values()].map((m) => [m.text, m.day]), [['지울 글', today()]]);
    assert.deepEqual(w.pad(), ['지울 글']);
  });

  test(`${name}: 다 지우고 칸을 떠난 바로 뒤 다른 화면으로 가도 [되돌리기]가 나와요`, async (t) => {
    const w = await world(t, [row('A', '지울 글', { day: today() })]);
    await screenType(w, await w.edit(), '');
    let go;
    w.server.wait = new Promise((r) => { go = r; });
    await w.away();
    await w.leave();
    w.server.wait = null; go();
    await until(() => w.told.at(-1)?.label === '되돌리기', w.screen);
    await w.screen.run(() => w.told.at(-1).run());
    await until(() => w.server.texts()[0] === '지울 글', w.screen);
    await w.show();
    assert.deepEqual(w.pad(), ['지울 글']);
  });

  test(`${name}: 끊긴 채 [되돌리기]를 눌러도 글이 메모장에 있고, 이어지면 저장돼요`, async (t) => {
    const w = await world(t, [row('A', '지울 글', { day: today(), pinned: true })]);
    await screenType(w, await w.edit(), '');
    await w.away();
    await until(() => w.told.at(-1)?.label, w.screen);
    w.server.fail = { add: err('offline') };
    await w.screen.run(() => w.told.at(-1).run());
    assert.deepEqual(w.pad(), ['지울 글']);
    w.server.fail = {};
    await w.screen.run(() => w.server.say());
    await until(() => w.server.kept.size === 1, w.screen);
    assert.deepEqual([...w.server.kept.values()].map((m) => [m.text, m.day, m.pinned]), [['지울 글', today(), true]]);
  });

  test(`${name}: 저장하지 못한 글이 여럿일 때 하나가 목록보다 먼저 저장돼도 나머지를 지워진 메모로 보지 않아요`, async (t) => {
    const w = await world(t, [row('A', '가', { day: today() }), row('B', '나', { day: today() })]);
    w.server.fail = { edit: err('offline') };
    await screenType(w, await w.edit(0), '가 고침');
    await w.away();
    await screenType(w, await w.edit(1), '나 고침');
    await w.away();
    await w.restart();
    let go; // 목록은 늦게, B 의 저장은 실패
    w.server.slow = new Promise((r) => { go = r; });
    w.server.fail = {};
    w.server.refuse = 'B';
    await w.show();
    await w.screen.run(() => new Promise((r) => { setTimeout(r, 20); }));
    w.server.slow = null; go();
    await until(() => w.pad().length === 2, w.screen);
    assert.deepEqual(w.pad(), ['가 고침', '나 고침']);
    assert.equal(w.screen.button('닫기'), null);
    w.server.refuse = '';
    await w.screen.run(() => w.server.say());
    await until(() => w.server.texts().join() === '가 고침,나 고침', w.screen);
  });

  test(`${name}: 보고 있지 않은 메모가 겹치면 어느 메모인지 알려요`, async (t) => {
    const w = await world(t, [row('A', '처음 글', { day: today() })]);
    await w.see('calendar');
    await screenType(w, await w.edit(), '내 글\n둘째 줄');
    w.server.kept.set('A', { ...w.server.kept.get('A'), text: '다른 기기 글', rev: 2 });
    await w.goDay(addDays(today(), today().endsWith('-01') ? 1 : -1));
    await until(() => w.told.length, w.screen);
    assert.match(w.told[0].text, /‘내 글’.*다른 기기에서 먼저 고쳤어요/);
    assert.deepEqual(w.server.texts(), ['다른 기기 글']);
  });

  test(`${name}: 다 지운 채 다른 화면으로 가면 저장된 글을 그대로 둬요`, async (t) => {
    const w = await world(t, [row('A', '남을 글', { day: today() })]);
    await screenType(w, await w.edit(), '');
    await w.leave();
    assert.deepEqual(w.server.texts(), ['남을 글']);
    assert.deepEqual(w.server.calls, []);
  });

  test(`${name}: [휴지통]은 먼저 묻고 지워요`, async (t) => {
    const w = await world(t, [row('A', '지울 글', { day: today() })]);
    await w.screen.press('삭제');
    assert.match(w.screen.text(), /이 메모를 삭제할까요\?/);
    assert.deepEqual(w.server.texts(), ['지울 글']);
    await w.confirm();
    assert.deepEqual(w.server.texts(), []);
    assert.deepEqual(w.pad(), ['']);
  });

  test(`${name}: 목록의 [+]는 날짜 없는 메모예요. 달력에는 보이지 않고 목록에만 있어요`, async (t) => {
    const w = await world(t);
    await w.see('memos');
    await w.fresh();
    assert.equal(w.title(), '메모');
    await w.write('언젠가 할 일');
    await w.saved();
    assert.deepEqual(w.server.calls.map((c) => c.slice(0, 3)), [['add', '언젠가 할 일', '']]);
    assert.deepEqual(w.rows(), ['언젠가 할 일']);
    await w.see('calendar');
    assert.equal(w.screen.all('.cal-day.has').length, 0);
    await w.goDay(today());
    assert.deepEqual(w.pad(), ['']);
    await w.see('memos');
    await w.screen.on(w.screen.all('.memos-row')[0], 'onClick');
    assert.deepEqual([w.title(), w.pad()[0]], ['메모', '언젠가 할 일']);
  });

  test(`${name}: 하루에 여러 메모를 이어 쓰고, 고정은 글을 건드리지 않아요`, async (t) => {
    const w = await world(t, [row('A', '첫째', { day: today() })]);
    await w.screen.on(w.screen.all('.pad-h')[0].querySelector('button'), 'onClick');
    await w.write('둘째');
    await w.saved();
    assert.deepEqual(w.server.texts(), ['첫째', '둘째']);
    assert.deepEqual(w.pad(), ['첫째', '둘째']);
    await w.screen.press('맨 위에 고정');
    assert.deepEqual(w.server.calls.at(-1), ['pin', 'A', true]);
    await w.see('memos');
    assert.deepEqual(w.rows(), ['첫째', '둘째'], '고정한 것 먼저');
  });

  test(`${name}: 크게 보기는 날짜 칸에 메모 제목을 보이고 넘치면 +N, 날짜를 누르면 그 메모장, 메모장 없이 닫아도 고른 날 그대로`, async (t) => {
    const w = await world(t, [1, 2, 3, 4, 5].map((n) => row(`M${n}`, `메모 ${n}\n속`, { day: today(), createdAt: `2026-12-01T0${n}:00:00.000Z` })));
    await w.see('calendar');
    await w.screen.press('크게 보기');
    assert.equal(w.screen.all('.pad').length + w.screen.all('.memos').length, 0);
    await w.fits(3); // 칸 하나에 세 줄
    await w.screen.settle();
    assert.deepEqual(w.screen.all('.cal-memo').map((b) => b.textContent), ['메모 1', '메모 2']);
    assert.equal(w.screen.all('.cal-more')[0].textContent, '+3');
    await w.small();
    assert.equal(w.screen.all('.cal.big').length, 0);
    assert.equal(w.title(), dayTitle(today()));
    await w.screen.press('크게 보기');
    await w.goDay(today());
    assert.equal(w.screen.all('.cal.big').length, 0);
    assert.deepEqual(w.pad().length, 5);
  });

  test(`${name}: 달 이름을 누르면 연도와 월을 골라 바로 가고, 메모장은 보던 날 그대로예요`, async (t) => {
    const w = await world(t, [row('A', '먼 메모', { day: '2031-04-10' })]);
    await w.see('calendar');
    const [year, month] = today().split('-').map(Number);
    const cells = () => w.screen.all('.cal-cell');
    const cell = (label) => cells().find((b) => b.textContent === label);
    const shown = () => w.screen.all('.cal-day').find((b) => !b.className.includes('out')).attrs['data-day'].slice(0, 7);
    const press = async (el) => { await w.screen.on(el, 'onClick'); await w.screen.settle(); };
    const title = () => w.screen.all('.cal-title')[0];
    await press(title());
    assert.equal(w.screen.all('.cal-day').length, 0, '날짜 자리에 보여요');
    assert.equal(cells().length, 12);
    assert.equal(String(cells()[month - 1].attrs['aria-pressed']), 'true', '보던 달이 골라져 있음');
    assert.equal(w.doc.activeElement, cells()[month - 1]);
    await w.screen.press('다음 해');
    assert.match(title().textContent, new RegExp(String(year + 1)));
    await press(title()); // 연도를 누르면 열두 해
    assert.equal(cells().length, 12);
    cells()[4].focus();
    const from = cells()[4].textContent;
    for (const [key, by] of [['PageDown', 12], ['PageUp', 0]]) {
      await w.screen.on(w.screen.all('.cal-pick')[0], 'onKeyDown', { key }); await w.screen.settle();
      assert.equal(cells()[4].textContent, String(Number(from) + by));
      assert.equal(w.doc.activeElement, cells()[4], '글쇠로 열두 해를 넘겨도 초점이 남음');
    }
    while (!cell('2031')) await w.screen.press(2031 > Number(cells()[11].textContent) ? '다음 12년' : '이전 12년');
    assert.match(cell('2031').className, /has/, '메모가 있는 해');
    await press(cell('2031'));
    assert.deepEqual(cells().map((b) => /has/.test(b.className)), Array.from({ length: 12 }, (_, i) => i === 3), '메모가 있는 달');
    await press(cells()[3]);
    assert.equal(shown(), '2031-04');
    assert.equal(cells().length, 0);
    assert.equal(w.doc.activeElement, title());
    await press(title());
    await w.screen.press('오늘');
    assert.equal(shown(), today().slice(0, 7), '[오늘]은 고르기를 닫고 돌아옴');
    assert.equal(cells().length, 0);
    // 크게 보기: 달력은 그대로 두고 위에 띄워요
    await w.screen.press('크게 보기');
    await press(title());
    assert.equal(cells().length, 12);
    assert.ok(w.screen.all('.cal-day').length > 0);
    await w.screen.press('지난해');
    await press(cells()[0]);
    assert.equal(shown(), `${year - 1}-01`);
    assert.equal(cells().length, 0);
    assert.equal(w.screen.all('.cal.big').length, 1, '고른 뒤에도 크게 보기');
  });

  test(`${name}: 달력은 화살표·Home·End·PageUp·PageDown 으로 옮기고, Tab 으로는 고른 날 하나에만 들어와요`, async (t) => {
    const w = await world(t);
    await w.see('calendar');
    const stops = () => w.screen.all('.cal-day').filter((b) => String(b.attrs.tabindex) === '0').map((b) => b.attrs['data-day']);
    assert.deepEqual(stops(), [today()]);
    const press = async (key, from) => { await w.screen.on(w.screen.all('.cal-grid')[0], 'onKeyDown', { key, target: w.day(from) }); await w.screen.settle(); };
    let at = today();
    const { dayByKey } = await import('../../src/lib/memoDays.js');
    for (const key of ['ArrowRight', 'ArrowDown', 'Home', 'End', 'PageDown', 'PageUp', 'ArrowUp', 'ArrowLeft']) {
      const next = dayByKey(key, at);
      await press(key, at);
      assert.deepEqual([key, stops(), w.doc.activeElement?.attrs['data-day']], [key, [next], next]);
      at = next;
    }
    assert.equal(w.title(), dayTitle(at));
  });

  test(`${name}: 열 수 없는 메모는 목록 끝에 한 줄로 모으고, 누르면 펼쳐요. 글 칸은 없고 지울 수만 있어요`, async (t) => {
    const w = await world(t, [row('L1', '', { locked: true }), row('A', '회의 준비'), row('L2', '', { locked: true })]);
    await w.see('memos');
    assert.deepEqual(w.rows(), ['회의 준비', '열 수 없는 메모 2개']);
    await w.screen.on(w.screen.all('.memos-locked')[0], 'onClick');
    assert.equal(w.rows().length, 4);
    await w.screen.on(w.screen.all('.memos-row')[2], 'onClick');
    assert.equal(w.boxes().length + w.screen.all('.leaf-text').length, 0);
    assert.equal(w.screen.all('.leaf.locked').length, 1);
    assert.ok(w.screen.button('삭제'));
    assert.equal(w.screen.button('맨 위에 고정'), null);
  });

  test(`${name}: 목록을 받지 못해도 새 글은 적을 수 있고, 다시 받으면 저장돼요`, async (t) => {
    const w = await world(t, [], { fail: { list: err('offline', '연결할 수 없어요'), add: err('offline') } });
    assert.equal(w.screen.all('.memos').length, 0);
    await w.write('끊긴 채 쓴 글');
    await w.saved();
    w.server.fail = {};
    await w.screen.run(() => w.server.say());
    await until(() => w.server.texts()[0] === '끊긴 채 쓴 글', w.screen);
    await w.see('memos');
    await until(() => w.rows()[0] === '끊긴 채 쓴 글', w.screen);
  });

  test(`${name}: 앱이 뒤로 가거나 창을 닫으면 손을 멈추기를 기다리지 않고 바로 보내요`, async (t) => {
    const w = await world(t);
    await w.write('닫기 직전 글');
    w.doc.hidden = true;
    await w.screen.run(() => w.hear('visibilitychange'));
    assert.deepEqual(w.server.texts(), ['닫기 직전 글']);
  });

  test(`${name}: 자정이 지나면 오늘을 따라가고, 쓰는 중이면 그 메모장은 그대로예요`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 31, 23, 59) });
    const w = await world(t);
    await w.see('calendar');
    const now = () => w.screen.all('.cal-day').find((b) => b.attrs['aria-current'] === 'date')?.attrs['data-day'];
    assert.deepEqual([now(), w.title()], ['2026-12-31', '12월 31일 목요일']);
    t.mock.timers.setTime(new Date(2027, 0, 1, 0, 1).getTime());
    await w.screen.run(() => w.hear('focus'));
    assert.deepEqual([now(), w.title()], ['2027-01-01', '1월 1일 금요일']);
    await w.write('새해 첫 글');
    t.mock.timers.setTime(new Date(2027, 0, 2, 0, 1).getTime());
    await w.screen.run(() => w.hear('focus'));
    assert.deepEqual([now(), w.title()], ['2027-01-02', '1월 1일 금요일']);
    await w.saved();
    assert.deepEqual(w.server.calls.map((c) => c.slice(0, 3)), [['add', '새해 첫 글', '2027-01-01']]);
  });
}
const screenType = async (w, box, text) => { box.focus(); await w.screen.type(box, text); };
/** 목록을 다시 받는 0.15초를 기다려요 */
async function until(ok, screen) {
  for (let i = 0; i < 200; i += 1) {
    if (ok()) return;
    await screen.run(() => new Promise((r) => { setTimeout(r, 10); }));
  }
  assert.fail(`기다리던 모습이 되지 않음: ${ok}`);
}
/** 창·문서에 거는 사건을 시험이 부를 수 있게(작은 문서는 듣지 않아요) */
export function hearing(screen) {
  const on = new Map();
  const { createElement } = screen.doc;
  screen.doc.createElement = (tag) => Object.defineProperty(Object.assign(createElement(tag), tag === 'textarea' ? { value: '' } : {}), 'parentElement', { get() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; } });
  for (const x of [screen.view, screen.doc]) {
    x.addEventListener = (type, f) => { if (!on.has(type)) on.set(type, new Set()); on.get(type).add(f); };
    x.removeEventListener = (type, f) => on.get(type)?.delete(f);
  }
  return (type, e = {}) => { for (const f of [...(on.get(type) || [])]) f({ type, preventDefault() {}, stopPropagation() {}, ...e }); };
}
/** 크게 보기의 칸 크기: 세로로 몇 줄 들어가는지. 재는 도구를 시험이 불러요 */
export function sizing(t, dayH = 36, memoH = 22) { // 값은 DayBook.jsx 가 모양(--day-h·--memo-h)을 읽지 못했을 때 쓰는 것
  const seen = new Set();
  const { ResizeObserver: was } = globalThis;
  globalThis.ResizeObserver = class { constructor(f) { this.f = f; } observe(el) { this.el = el; seen.add(this); } unobserve() {} disconnect() { seen.delete(this); } };
  t.after(() => { globalThis.ResizeObserver = was; });
  return async (screen, lines) => {
    const grid = screen.all('.cal-grid')[0];
    grid.clientHeight = 6 * (dayH + memoH * lines);
    await screen.run(() => { for (const x of [...seen]) if (x.el === grid) x.f([]); });
  };
}
export { later };
