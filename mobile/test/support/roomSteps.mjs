// 채널·스레드 화면 시험들이 함께 쓰는 걸음(room-open·room-send·room-send-late)
import assert from 'node:assert/strict';
import { openRoom } from './roomWorld.mjs';

export const REST = 260; // 넘기기가 멈춘 것으로 보는 시간(200ms)보다 조금 길게
export const calm = async (p) => { p.server.hold = false; for (let i = 0; i < 4; i += 1) { await p.letAll(); await p.rest(REST); } };
export const toEnd = async (p) => { const last = p.server.list.at(-1).id; for (let i = 0; i < 60 && p.ids().at(-1) !== last; i += 1) { await p.scroll(1e9); await p.rest(REST); } await p.scroll(1e9); return last; };
export const text = '내가 보낸 글';
export const away = async (t, opts) => { const p = await openRoom(t, { total: 700, ...opts }); for (let i = 0; i < 90 && p.ids().find((id) => id !== opts?.threadId) > 120; i += 1) await p.scroll(40); await p.rest(REST); assert.equal(p.s.all('.history-latest').length, 1, '아래쪽을 덜어 냄'); p.server.hold = true; return p; };
export const heard = (p, m) => p.event('message.created', { ...m });
export const letOne = async (p, kind) => { if (kind === '답') await p.let(p.held.findIndex((x) => x.path === 'POST')); else while (p.held.some((x) => x.path !== 'POST')) await p.let(p.held.findIndex((x) => x.path !== 'POST')); };
