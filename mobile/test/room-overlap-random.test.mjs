// 무작위: 요청을 붙들어 둔 채 여는 동안의 새 글·넘기기·새 글·고침·보내기(같은 말도)·다시 이어짐·맨 아래로·원문으로 가기를 섞고, 답은 아무 차례로 보내요
import test from 'node:test';
import assert from 'node:assert/strict';
import { openRoom } from './support/roomWorld.mjs';

const REST = 260; // 넘기기가 멈춘 것으로 보는 시간(200ms)보다 조금 길게

const rng = (s) => () => { s = (s + 0x6d2b79f5) | 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const FROM = Number(process.env.FROM || 1), COUNT = Number(process.env.COUNT || 5), STEPS = Number(process.env.STEPS || 45);
for (let seed = FROM; seed < FROM + COUNT; seed += 1) {
  test(`겹치는 요청 무작위 ${seed}`, async (t) => {
    const r = rng(seed), log = [], thread = seed % 4 === 0 ? 5 : 0;
    const hs = Array.from({ length: 97 }, () => 48 + Math.floor(r() * 260));
    const to = 10 + 3 * (60 + Math.floor(r() * 760)); // 여는 자리
    const way = [{}, { start: to }, { saved: { id: to, offset: -20, top: 0 } }, ...(thread ? [] : [{ unread: to }])][Math.floor(r() * (thread ? 3 : 4))];
    const p = await openRoom(t, { total: 900, base: 10, step: 3, smooth: true, threadId: thread, opening: true, ...way, high: (id) => hs[id % 97], extra: (id) => (id % 5 === 0 && id > 400 && !thread ? { meta: { replyTo: id - 390, replyPreview: { id: id - 390, authorName: '김하나', body: '원문' } } } : null) });
    let next = p.server.list.at(-1).id, linked = true, gap = false, going = false;
    const fail = (what) => assert.fail(`${what} | ${log.slice(-9).join(' · ')}`);
    // 보낸 글: 서버에는 바로 생기고, 알림은 늦게(다음 새 글보다는 먼저) 와요. 화면에 보이는 수는 서버에 있는 수를 넘지 않아요
    const told = [], words = new Map();
    const tell = async () => { for (const m of told.splice(0)) if (linked) await p.event('message.created', { ...m }); else gap = true; await p.rest(); };
    const once = () => { for (const [word, n] of words) if (p.count(word) > n) fail(`두 번 보임: ${word} ${p.count(word)}/${n}`); };
    const seenOnly = () => { const over = p.reads.find((id) => id > p.looked()); if (over) fail(`보지 않은 글을 읽음으로: ${over} > ${p.looked()}`); };
    // 여는 동안: 새 글이 오고, 열쇠가 오거나 끊겼다 이어져도 가려던 자리로 열려요
    for (let k = [0, 1, 2, 45][Math.floor(r() * 4)]; k; k -= 1) { next += 1; await p.come(next); }
    if (r() < 0.2) { log.push('여는 중 실패'); await p.let(0, false); await p.say({ type: 'hello' }); } else if (r() < 0.3) { log.push('여는 중 열쇠'); await p.say({ type: 'keys' }); }
    if (p.n()) fail('여는 답 앞에 그림');
    for (let k = 0; p.held.length && k < 12; k += 1) await p.let(Math.floor(r() * p.held.length));
    const aimed = way.start || way.saved?.id || way.unread;
    if (aimed ? !p.seen().includes(aimed) : p.fromEnd() > 1) fail(`가려던 자리가 아님: ${JSON.stringify(way)} ${p.seen()}`);
    seenOnly();
    /** fn 이 하는 일은 사람이 넘긴 것이 아니므로, 읽던 글이 그 자리에 있어야 해요 */
    const still = async (what, fn) => {
      const free = going || p.fromEnd() < 80, id = p.seen().find((x) => x !== thread), was = p.where(id);
      await fn();
      if (id && !free && !going && Math.abs((p.where(id) ?? 1e6) - was) > 1) fail(`${what}에 튐: ${id} ${was} → ${p.where(id)}`);
    };
    const calmNow = async () => { await still('멈춤', async () => { for (let i = 0; i < 6; i += 1) { while (p.held.length) await p.let(); await p.arrive(); await p.rest(REST); } }); if (linked) gap = false; going = false; };
    for (let i = 0; i < STEPS; i += 1) {
      const x = r();
      if (x < 0.22) { log.push('위로'); for (let k = 1 + Math.floor(r() * 4); k; k -= 1) await p.scroll(r() < 0.6 ? 60 : p.el.scrollTop - r() * 3000); }
      else if (x < 0.42) { log.push('아래로'); for (let k = 1 + Math.floor(r() * 4); k; k -= 1) await p.scroll(r() < 0.5 ? 1e9 : p.el.scrollTop + r() * 3000); }
      else if (x < 0.52) {
        const n = r() < 0.25 ? 55 : 1 + Math.floor(r() * 3);
        await tell();
        log.push(`새 글 ${n}${linked ? '' : '(끊김)'}`);
        await still('새 글', async () => { for (let k = 0; k < n; k += 1) { next += 1 + Math.floor(r() * 3); if (linked) await p.come(next); else { p.server.list.push(p.mine(next)); gap = true; } } });
      } else if (x < 0.60) {
        const ids = p.ids(), near = p.server.list.filter((m) => m.id >= ids.at(-1) - 60 && m.id <= ids.at(-1) + 200), m = near[Math.floor(r() * near.length)];
        if (m) { Object.assign(m, { body: `고침 ${i}.`, bodyRev: m.bodyRev + 1 }); log.push(`고침 ${m.id}`); if (linked) await still('고침', async () => { await p.event('message.updated', { ...m }); await p.rest(); }); else gap = true; }
      } else if (x < 0.80 && p.held.length) { const k = Math.floor(r() * p.held.length), ok = r() > 0.12 || p.held[k].path === 'POST'; log.push(`답 ${p.held[k].path.split('?').at(-1)}${ok ? '' : ' 실패'}`); p.server.fresh = r() < 0.5; await still('답', () => p.let(k, ok)); }
      else if (x < 0.86) { log.push('맨 아래로'); if (p.bottomButton()) { going = true; await p.s.on('.to-bottom', 'onClick'); await p.rest(); for (let k = Math.floor(r() * 26); k && await p.frame(); k -= 1); } } // 굴러가는 도중에 다음 일이 끼어들어요
      else if (x < 0.91) { linked = !linked; log.push(linked ? '이어짐' : '끊김'); if (linked) await still('이어짐', async () => { await p.say({ type: 'hello' }); await p.rest(); }); }
      else if (x < 0.93) {
        if (!linked || !p.s.all('.composer-send')[0]) continue;
        const word = `보낸 말 ${r() < 0.4 ? '늘' : i}.`; // 같은 말을 되풀이해 보내기도 해요
        log.push(`보내기 ${word}`); going = true;
        words.set(word, (words.get(word) || 0) + 1); // 만들어지는 것과 그려지는 것이 함께라 먼저 셈
        told.push(await p.send(word)); next = p.server.list.at(-1).id;
        if (r() < 0.4) await tell();
      } else if (x < 0.95) { log.push('열쇠'); await still('열쇠', async () => { await p.say({ type: 'keys' }); await p.rest(); }); }
      else if (x < 0.97) { const head = p.s.all('.reply-head').find((n) => p.seen().includes(Number(n.closest?.('article')?.id.slice(2)))) || p.s.all('.reply-head')[0]; if (head) { log.push('원문으로'); going = true; await p.s.run(() => p.s.propsOf(head)?.onClick?.({ stopPropagation() {}, preventDefault() {}, currentTarget: head, target: head })); await p.rest(); } }
      else { log.push('멈춤'); await calmNow(); }
      if (linked && !gap) { const w = p.wrong(); if (w) fail(w); }
      once(); seenOnly();
    }
    await tell();
    if (!linked) { linked = true; log.push('이어짐'); await p.say({ type: 'hello' }); await p.rest(); }
    await calmNow();
    log.push('끝까지');
    p.server.hold = false;
    const last = p.server.list.at(-1).id;
    for (let i = 0; i < 90 && !(p.ids().at(-1) === last && p.fromEnd() < 1); i += 1) { await p.scroll(1e9); if (p.n() > 600) await p.rest(REST); const w = p.wrong(); if (w) fail(w); }
    await p.arrive(); await p.rest(REST);
    if (p.ids().at(-1) !== last) fail(`끝에 닿지 못함: ${p.ids().at(-1)} / ${last}`);
    if (p.wrong()) fail(p.wrong());
    if (p.bottomButton()) fail('끝인데 단추가 남음');
    if (p.rows().some((row) => !row.id)) fail('보내는 중 줄이 남음');
    if (p.reads.at(-1) !== last) fail(`끝까지 봤는데 읽음이 아님: ${p.reads.at(-1)} / ${last}`);
    once(); seenOnly();
    const shown = new Map(p.rows().map((row) => [Number(row.id.slice(2)), row.textContent]));
    for (const m of p.server.list) if (shown.has(m.id) && !shown.get(m.id).includes(m.body)) fail(`옛 글이 보임: ${m.id}`);
    assert.equal(p.toasts.filter(([text]) => !/끊겼/.test(text)).length, 0);
  });
}
