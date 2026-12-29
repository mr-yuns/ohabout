// 로그인이 만료된 계정(store 'held'). 같은 사람이 다시 로그인하면 쓰던 글과 붙인 파일이 돌아오게, 주인이 누구인지만 적어 둬요(폰 session.js 의 held 와 같은 규칙).
// 토큰과 개인 열쇠는 두지 않아요. 글과 파일은 쓰던 자리에 그대로 있어요(글: 화면의 localStorage, 파일과 줄 선 지시: privateLog.mjs 의 계정 폴더).
//   { id, base, serverUrl, userId, email, name, title, tone, keep, at, end, listed }
//   end 끝난 토큰의 SHA-256(askEnds) · listed 이 Mac 에 여러 계정을 로그인해 두었을 때만: 계정 목록에 '다시 로그인' 줄로 남고, 다른 사람이 로그인해도 지우지 않아요
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isSealed } from './configSecrets.mjs';

const MAX = 10;
export const HELD_MS = 30 * 24 * 3600e3; // 서버가 까닭을 기억하는 기한과 같아요. 지나면 줄과 글을 모두 지워요
// 로그인이 끝난 까닭 가운데 보내지 않은 글과 파일을 남기지 않는 것: 로그아웃, 다른 기기에서 이 Mac 을 로그아웃시킴, 사용 중지, 계정 삭제.
// 그 밖(만료, 비밀번호가 바뀜, 모르는 까닭)은 남겨요: 그 사람에게만 다시 보이지만, 지우면 되돌릴 수 없어요.
export const LEFT_FOR_GOOD = new Set(['logout', 'device_removed', 'disabled', 'account_deleted']);
// 다시 로그인할 수 없는 까닭: 비밀번호를 받지 않고 알리기만 해요(화면은 lib/notices.js cantReturn)
export const NO_RETURN = new Set(['disabled', 'account_deleted']);
// 끝난 뒤에 다시 물었을 때(askEnds) 지우는 까닭. 로그아웃은 뺌: 열쇠가 서버와 다른 로그인은 앱이 스스로 로그아웃시키고 글은 남겨요
const GONE_SINCE = new Set(['device_removed', 'disabled', 'account_deleted']);

/** 서버가 401 에 적어 준 까닭(없으면 undefined) */
export const reasonOf = (e) => (typeof e?.detail?.reason === 'string' && e.detail.reason ? e.detail.reason : undefined);
/** 서버에 까닭을 물을 때 토큰 대신 보내는 값 */
export const endOf = (token) => (token && !isSealed(token) ? createHash('sha256').update(token).digest('hex') : '');
/** 자리의 번호는 같은데 다른 사람인지: 서버를 백업으로 되돌리면 번호가 다른 사람에게 다시 쓰여요. 이메일은 서버에서 바꿀 수 없어요(바꾸는 기능을 만들면 여기와 lib/draftKey.js claimDrafts 도 고쳐요) */
export const otherPerson = (was, user) => !!was?.email && !!user?.email && was.email.toLowerCase() !== user.email.toLowerCase();

export function heldLogins(store, { now = Date.now } = {}) {
  const list = () => (Array.isArray(store.get('held')) ? store.get('held') : []).filter((x) => x && typeof x.id === 'string' && typeof x.base === 'string' && typeof x.serverUrl === 'string' && Number.isInteger(x.userId) && x.at > 0);
  const keep = (want) => { const was = list(), rows = was.filter(want); if (rows.length < was.length) store.set('held', rows); };
  return {
    list,
    find: (id) => list().find((x) => x.id === id),
    /** account: 계정 목록의 항목(토큰은 해시로만 적음) */
    put({ id, base, serverUrl, userId, email = '', name = '', title = '', tone = null, keep: kept, token }, listed) {
      store.set('held', [...list().filter((x) => x.id !== id), { id, base, serverUrl, userId, email, name, title, tone, keep: kept, at: now(), end: endOf(token), listed: !!listed }].slice(-MAX));
    },
    drop: (id) => keep((x) => x.id !== id),
    /** 이 사람이 로그인함: 이 사람의 것은 이제 계정 목록에 있고, 목록에 없던 다른 사람의 것은 더 두지 않아요 */
    signedIn: (me) => keep((x) => x.listed && x.id !== me.id && !(x.serverUrl === me.serverUrl && x.userId === me.userId)),
    stale: () => list().filter((x) => x.at < now() - HELD_MS),
  };
}

/**
 * 끝난 뒤 이 Mac 에 보내지 않은 글과 파일이 없게 된 로그인: 서버에 해시로 알려, 본인의 기기 목록("로그아웃됨" 줄)이 지웠는지를 사실대로 보이게 해요.
 * 파일은 메인이, 쓰던 글은 화면이 지우니 화면이 치웠다고 한 뒤(swept)에만 보내요. 30일 동안 적어 두고 물을 때마다 함께 보내요: 닿지 못했을 때도,
 * 알린 뒤에 본인이 그 줄을 다시 눌렀을 때도 목록이 '남은 것 없음'으로 돌아오게.
 * post(serverUrl, 해시들), unsent(base, userId): 보내지 않은 파일이 아직 있는지
 */
export function clearedEnds(store, { post, unsent, now = Date.now }) {
  const list = () => (Array.isArray(store.get('clearedEnds')) ? store.get('clearedEnds') : []).filter((x) => x?.end && typeof x.serverUrl === 'string' && x.at > now() - HELD_MS);
  const self = {
    list,
    note({ base, serverUrl, userId, end }) { if (end) store.set('clearedEnds', [...list().filter((x) => x.end !== end), { base, serverUrl, userId, end, at: now() }].slice(-20)); },
    /** 화면이 owners(그때의 주인들) 밖의 쓰던 글을 지웠음 */
    async swept(owners) {
      const has = (x) => owners.some((o) => o?.serverUrl === x.serverUrl && o.userId === x.userId);
      const rows = list();
      if (rows.some((x) => !x.swept && !has(x))) store.set('clearedEnds', rows.map((x) => (has(x) ? x : { ...x, swept: true })));
      await self.send();
    },
    async send() {
      const ready = list().filter((x) => x.swept && !unsent(x.base, x.userId));
      for (const serverUrl of new Set(ready.map((x) => x.serverUrl))) {
        const ends = ready.filter((x) => x.serverUrl === serverUrl).map((x) => x.end);
        try { await post(serverUrl, ends); } catch { /* 다음에 다시 */ }
      }
    },
  };
  return self;
}

/**
 * 끝난 로그인과 세워 둔 로그인(rows: [{ serverUrl, end }])이 그 뒤에 이 Mac 을 내보냈거나, 사용이 중지됐거나, 계정이 지워진 것이 됐는지 물어요. 그런 줄만 돌려줘요.
 * post(serverUrl, 해시들): POST /api/session-ends 의 답. 닿지 못하거나 서버가 모르면 그대로 둬요. → { gone, failed: 닿지 못한 서버가 있는지 }
 */
export async function askEnds(rows, post) {
  const asked = rows.filter((x) => x.end);
  let failed = false;
  const answers = await Promise.all([...new Set(asked.map((x) => x.serverUrl))].map(async (serverUrl) => {
    const mine = asked.filter((x) => x.serverUrl === serverUrl);
    try {
      const { reasons } = await post(serverUrl, mine.map((x) => x.end));
      return mine.filter((x) => GONE_SINCE.has(reasons?.[x.end]));
    } catch { failed = true; return []; }
  }));
  return { gone: answers.flat(), failed };
}

/**
 * 이 앱 데이터 폴더가 방금 앱 안 업데이트를 한 바로 그 폴더인지. 바꿔 넣기 직전에 앱이 표시(update-pending.json, at)를 적고, 새 판이 켜지고 나서 지워요(main.mjs runUpdate·confirmUpdateStarted).
 * 적힌 때(at)와 파일이 이 디스크에 생긴 때(ctime)가 같아야 해요: 옮기거나 백업에서 되살린 사본은 ctime 이 새로 찍히고, 고친 때(mtime)와 달리 되돌려 적을 수 없어요.
 * 지금 시각과는 견주지 않아요: 바꿔 넣은 뒤 스스로 열리지 못해 며칠 뒤에 열어도 같은 Mac 이에요.
 */
const MARK_SLACK_MS = 10e3;
function updatedHere(dir) {
  try {
    const file = join(dir, 'update-pending.json');
    return Math.abs(statSync(file).ctimeMs - Date.parse(JSON.parse(readFileSync(file, 'utf8')).at)) < MARK_SLACK_MS;
  } catch { return false; }
}

/**
 * 이 Mac 이 이 서버에서 끝낸(끝낼) 로그인들의 해시: 로그인할 때 함께 보내, 본인의 기기 목록에서 이 Mac 의 옛 줄만 사라지게 해요. rows(): 토큰(token)이나 해시(end)가 있는 줄들.
 * dir: 앱 데이터 폴더. 백업에서 옮겨 온 새 Mac 은 이 폴더의 번호(inode)가 달라요. 그때 알고 있던 것은 옛 Mac(잃어버렸을 수 있음)의 로그인이라 보내지 않아요.
 * 자리(endsPlace)를 적기 전 판의 설정이면, 앱 안 업데이트로 올라온 것만 이 Mac 의 것으로 봐요(updatedHere, 표시가 지워지기 전인 켤 때). 설치 명령으로 올렸으면 옮겨 온 것인지
 * 알 수 없어 보내지 않아요: 이 Mac 의 옛 줄이 한 번 남는 쪽이, 잃어버린 기기의 줄이 사라지는 것보다 나아요.
 */
export function ownEnds(store, dir, rows) {
  const here = String(statSync(dir).ino);
  if (!store.get('endsPlace') && updatedHere(dir)) { try { store.set('endsPlace', here); } catch { /* 디스크가 가득 차도 앱은 켜져요: 옛 줄이 한 번 남을 뿐이에요 */ } }
  const foreign = () => (Array.isArray(store.get('foreignEnds')) ? store.get('foreignEnds') : []);
  const known = () => [...new Set(rows().map((x) => x?.end || endOf(x?.token)).filter(Boolean))];
  return (serverUrl) => {
    if (store.get('endsPlace') !== here) {
      if (rows().some((x) => isSealed(x?.token))) return []; // 아직 풀지 못한 로그인은 해시를 몰라 가려낼 수 없어요: 모두 보내지 않아요
      store.set('foreignEnds', [...new Set([...foreign(), ...known()])].slice(-100));
      store.set('endsPlace', here);
    }
    const not = new Set(foreign());
    return [...new Set(rows().filter((x) => x?.serverUrl === serverUrl).map((x) => x.end || endOf(x.token)))].filter((x) => x && !not.has(x)).slice(0, 64);
  };
}
