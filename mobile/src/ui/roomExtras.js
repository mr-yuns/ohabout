// 채널을 만들 때 함께 넣은 링크와 봇 지침을 아직 저장하지 못했으면, 사람이 다시 넣지 않아도 앱이 이어서 저장해요(D-24).
// 저장하지 못한 값은 쓰던 글과 같은 곳(room.drafts, bridge/draftStore.js)에 잠가 두어 앱을 껐다 켜도 남고, 저장했거나 로그아웃하면 지워져요.
// 만든 채널에는 다른 구성원이 이미 들어와 있어요. 그래서 비어 있다고 확인한 칸에만 써요.
import { t as tNow } from '@core/i18n/index.mjs';

const PREFIX = 'extras:';
const FIELDS = ['link', 'aiGuide'];
const waiting = new WeakMap(); // 기기 보관 → 채널 번호 → { title, link, aiGuide, busy }
const listOf = (drafts) => waiting.get(drafts) || waiting.set(drafts, new Map()).get(drafts);

// 남은 값을 적어 둬요. 남은 칸이 없으면 지워요. 적어 둔 것과 같으면 다시 쓰지 않아요(시각이 새로워지면 끝내 저장할 수 없는 값이 30일 뒤에도 지워지지 않아요).
function keep(drafts, roomId, left) {
  if (!drafts) return;
  const scope = PREFIX + roomId;
  const has = FIELDS.some((k) => left[k]);
  const before = listOf(drafts).get(roomId);
  if (has) listOf(drafts).set(roomId, left); else listOf(drafts).delete(roomId);
  const stored = drafts.attach(scope, {
    read: () => ({ title: left.title, ...Object.fromEntries(FIELDS.filter((k) => left[k]).map((k) => [k, left[k]])) }),
    clear: () => listOf(drafts).delete(roomId), // 나간 채널
  });
  const was = stored || before;
  if (has && was && ['title', ...FIELDS].every((k) => (was[k] || '') === (left[k] || ''))) return;
  drafts.touch(scope, !has, true);
}

// 다시 보내도 같은 답인 거절(끊김·서버 고장·잠시 막힘·로그인이 끝남·열쇠가 바뀌는 중은 아님)
const refused = (e) => e?.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status) && e.code !== 'key_stale';

/** 방금 만든 채널에 처음 저장해요. 저장하는 사이 앱이 꺼져도 이어 가게 먼저 적어 두고, 실패하면 뒤에서 이어서 해요(saveExtras). 서버의 답(실패하면 null)을 돌려줘요. */
export async function addExtras(c, roomId, extras) {
  const { room } = c;
  const { epoch, drafts } = room;
  keep(drafts, roomId, { ...extras, busy: true });
  try {
    const r = await room.api('PATCH', `/api/rooms/${roomId}`, Object.fromEntries(FIELDS.filter((k) => extras[k]).map((k) => [k, extras[k]])));
    if (room.epoch === epoch) keep(drafts, roomId, {});
    return r;
  } catch (e) {
    if (room.epoch !== epoch) return null; // 적어 둔 값은 이 계정으로 돌아오면 이어서
    keep(drafts, roomId, extras);
    void saveExtras(c, roomId, extras, e);
    return null;
  }
}

/**
 * 링크·봇 지침을 이어서 저장해요. c: { room, toast, openRoom }, extras: { title, link, aiGuide }, first: 방금 저장이 실패한 까닭.
 * waits 만큼 기다렸다 해 보고, 그래도 끊겨 있으면 말없이 남겨 두어 다시 연결되거나 앱을 다시 열 때 이어서 해요(resumeExtras).
 * - 비어 있는 칸: 저장해요. 이미 같은 값이거나 그사이 내가 다시 쓴 칸은 끝난 것이에요.
 * - 이 폰이 아직 열 수 없는 칸(linkLocked·aiGuideLocked): 누가 쓴 값이 있다는 뜻이라 건드리지 않고, 열리면 다시 봐요.
 * - 다른 사람이 먼저 쓴 칸과 서버가 거절한 값: 저장할 수 없으니 어느 채널인지 알려요.
 */
export async function saveExtras(c, roomId, extras, first = null, waits = [1000, 3000, 9000]) {
  const { room } = c;
  const { epoch, drafts } = room;
  if (!drafts || listOf(drafts).get(roomId)?.busy) return;
  let left = { title: extras.title || '', ...Object.fromEntries(FIELDS.map((k) => [k, extras[k] || ''])), busy: true };
  keep(drafts, roomId, left);
  const alive = () => room.epoch === epoch && listOf(drafts).has(roomId); // 로그아웃·계정 바꾸기·나간 채널이면 멈춤
  const finish = (rest, lost) => {
    left = { ...left, ...rest, busy: false };
    keep(drafts, roomId, left);
    if (lost) c.toast(tNow('mobile.people.createPartial', { title: left.title }), 'bad', { ms: 10e3, action: { label: tNow('room.browse.open'), onClick: () => c.openRoom(roomId, { fresh: true }) } });
  };
  const none = { link: '', aiGuide: '' };
  if (refused(first)) { finish(none, true); return; }
  for (const ms of waits) {
    await new Promise((resolve) => setTimeout(resolve, ms));
    if (!alive()) return;
    let now;
    try { now = (await room.api('GET', `/api/rooms/${roomId}`)).room; }
    catch (e) {
      if (!alive()) return;
      if (refused(e)) { finish(none, false); return; } // 이제 볼 수 없는 채널
      continue;
    }
    if (!alive()) return;
    const todo = {};
    const rest = { title: now.title || left.title, ...none };
    let lost = false;
    for (const k of FIELDS.filter((f) => left[f])) {
      if (now[`${k}Locked`]) rest[k] = left[k];
      else if (now[k] === '') todo[k] = left[k];
      else if (now[k] !== left[k] && now[`${k}By`] !== room.user?.id) lost = true;
    }
    if (Object.keys(todo).length) {
      try { await room.api('PATCH', `/api/rooms/${roomId}`, todo); }
      catch (e) {
        if (!alive()) return;
        if (!refused(e)) continue;
        lost = true;
      }
      if (!alive()) return;
    }
    finish(rest, lost);
    return;
  }
  left.busy = false; // 아직 끊겨 있어요. 적어 둔 값은 그대로
}

/** 앱을 다시 열었거나 다시 연결됐을 때: 남겨 둔 링크·봇 지침을 이어서 저장해요. */
export function resumeExtras(c, waits = [0, 3000, 9000]) {
  const { drafts } = c.room;
  if (!drafts) return Promise.resolve();
  const list = new Map(listOf(drafts));
  for (const scope of drafts.kept((s) => s.startsWith(PREFIX))) {
    const roomId = Number(scope.slice(PREFIX.length));
    if (!list.has(roomId)) list.set(roomId, drafts.attach(scope, { read: () => null, clear: () => {} }));
  }
  return Promise.all([...list].map(([roomId, extras]) => saveExtras(c, roomId, extras, null, waits)));
}
