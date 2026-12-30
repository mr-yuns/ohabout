// 이 Mac 에서 로그인한 계정 목록(store 'accounts'). 고쳐 쓸 때는 잠긴 토큰까지 그대로 읽어요(store.raw).
// 키체인을 잠깐 거절한 동안 다른 계정을 넣거나 빼도, 풀지 못한 계정의 토큰이 빈 글자로 저장되지 않게 해요(말없이 로그아웃되지 않게).
import { isSealed } from './configSecrets.mjs';

const MAX = 10;
const clean = (list) => (Array.isArray(list) ? list : []).filter((a) => a && typeof a.id === 'string' && Number.isInteger(a.userId));

/** left(account): 다시 로그인해 덮여 사라질 옛 로그인(서버에서도 끝내게 적어 둘 곳, leftLogins.mjs). 풀지 못한 것은 풀린 다음에 끝내요 */
export function savedAccounts(store, { left = () => {} } = {}) {
  const kept = () => clean(store.raw('accounts'));
  return {
    /** 밖에 줄 목록: 풀지 못한 토큰은 빈 글자 */
    list: () => clean(store.get('accounts')),
    /** 잠긴 토큰까지 그대로(서버의 로그인을 끝내거나 이 Mac 에서 지울 때) */
    kept,
    /** 아직 토큰을 풀지 못한 계정인지 */
    sealed: (id) => isSealed(kept().find((a) => a.id === id)?.token),
    /** 로그인의 기록이라 못 적으면 던져요(로그인하지 않음). now: 이미 적혀 있던 로그인을 이어 가는 것이면 false(디스크가 가득 차도 앱을 쓰게) */
    put: (a, now = true) => {
      const was = kept().find((x) => x.id === a.id);
      if (was?.token && was.token !== a.token) left(was);
      store[now ? 'setNow' : 'set']('accounts', [...kept().filter((x) => x.id !== a.id), a].slice(-MAX));
    },
    drop: (id) => store.set('accounts', kept().filter((a) => a.id !== id)),
  };
}

/** 지금 열쇠 파일(session-key.bin)에 적힌 사람(owner)이 이 계정인지 */
const isOwner = (account, owner) => !!owner && account.base === owner.serverUrl && account.userId === owner.userId;

/**
 * 지금 열쇠 파일을 그 계정의 파일에도 둬요. 로그인 화면에서 다른 계정이 그 자리를 덮어도, 목록에서 골라 이을 수 있게.
 * except: 지금 로그인하는 계정(곧 새 열쇠를 적으니 옛것을 두지 않음). 돌려주는 값: 옮겨 적었는지
 */
export async function keepKeys({ token, accounts, keyStore, accountKeys, except = '' }) {
  const owner = await keyStore.owner();
  const mine = owner && accounts.find((a) => a.id !== except && a.userId === owner.userId && (a.base === owner.serverUrl || a.token === token));
  const keys = mine && await keyStore.load({ serverUrl: owner.serverUrl }).catch(() => null); // 읽지 못하면 파일은 그대로 있어요
  if (!keys) return false;
  const saved = await accountKeys(mine.id).save({ ...keys, serverUrl: mine.base });
  keys.privateKey.fill(0);
  keys.signKey.fill(0);
  return !!saved;
}

/** 켤 때 지금 로그인의 토큰을 풀지 못했는지(키체인을 거절함). 로그인이 끝난 것이 아니라서 열쇠 파일을 지우지 않아요. */
export async function keepShut({ token, ...rest }) {
  if (!isSealed(token)) return false;
  await keepKeys({ token, ...rest });
  return true;
}

/**
 * 이 계정의 로그인을 이을 열쇠 파일. 지금 열쇠 파일이 이 계정의 것이면 그것이에요(계정마다 둔 파일은 세워 둘 때만 생김).
 * 아니면 그 계정의 파일이에요.
 */
export async function keysOf(account, { keyStore, accountKeys }) {
  return isOwner(account, await keyStore.owner()) ? keyStore : accountKeys(account.id);
}

/**
 * 켤 때 지금 로그인(token)을 이을 열쇠 파일. 계정을 바꾸는 틈에 꺼지면 토큰만 새 계정 것이고 열쇠 파일은 앞 계정 것이거나 없어요.
 * 그때는 그 계정의 파일로 이어요(없으면 지금 열쇠 파일 그대로). base: 지금 서버의 기준. 다른 서버의 계정으로는 잇지 않아요.
 */
export async function keysAtStart({ token, base, accounts, keyStore, accountKeys }) {
  const mine = accounts.find((a) => a.token === token && a.base === base);
  const file = mine ? await keysOf(mine, { keyStore, accountKeys }) : keyStore;
  return await file.owner() ? file : keyStore;
}

/**
 * 로그인한 사람이 없을 때 이 계정이 아직 쥐고 있는 지난 로그인(token 없으면 빈 글자)과, 지금 열쇠 파일도 이 계정의 것인지(keys).
 * 함께 지우지 않으면 다음에 켤 때 비밀번호 없이 되살아나요. 토큰이 잠겨 값으로 견줄 수 없으면 열쇠 파일에 적힌 사람으로 봐요.
 * 그 토큰이 목록의 다른 계정 것이면 열쇠 파일이 이 계정 것이어도 주인이 아니에요.
 */
export async function loginOf(account, { token, accounts, keyStore }) {
  const owner = await keyStore.owner();
  const keys = !owner || isOwner(account, owner);
  if (!token) return { token: '', keys };
  if (account.token === token) return { token, keys };
  const others = accounts.some((a) => a.id !== account.id && a.token === token);
  return { token: !others && isOwner(account, owner) ? token : '', keys };
}

/**
 * 이 Mac 에 열쇠가 없는 계정을 고름(r: noKeys). 어차피 비밀번호를 받아야 하지만, 로그인이 이미 끝났는지는 서버에 물어요.
 * 끝났다고 답하면 목록에서 빼고(expired), 살아 있거나 닿지 못하면 그대로 둬요.
 */
export async function keylessLogin(r, api) {
  try { await api('GET', '/api/me'); } catch (e) { if (e?.status === 401) return { status: 'expired', ...(typeof e.detail?.reason === 'string' ? { reason: e.detail.reason } : {}) }; }
  return r;
}

/** 답을 ms 까지만 기다려요. 늦으면 false 를 돌려주고, 나중에 끝나면 late() 를 불러요. */
export async function waitAtMost(work, ms, late = () => {}) {
  let timer;
  let gone = false;
  const done = work.then(() => { if (gone) late(); return true; });
  try {
    return await Promise.race([done, new Promise((ok) => { timer = setTimeout(() => { gone = true; ok(false); }, ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 로그인 화면에 있는 사이 지난 로그인이 늦게 풀리면(키체인을 나중에 허용함) 그 로그인으로 이어 가게 해요.
 * 로그인하거나 계정을 바꾸는 중이면 끼어들지 않고, 끝난 뒤에도 로그인한 사람이 없을 때만 이어요.
 */
export function lateLogin({ waiting, resume }) {
  let running = 0;
  let opened = false;
  let idlers = [];
  const look = () => {
    if (!opened || running) return;
    opened = false;
    if (waiting()) resume();
  };
  return {
    opened: () => { if (!opened) setTimeout(look, 0); opened = true; }, // 여러 번 고른 뒤 한꺼번에 풀려도 한 번만
    async during(fn) {
      running += 1;
      try {
        const r = await fn();
        if (r?.resume) opened = false; // 이 답을 받은 화면이 이어 가요
        return r;
      } finally {
        running -= 1;
        if (!running) { for (const done of idlers) done(); idlers = []; }
        look();
      }
    },
    /** 도는 로그인 요청이 모두 끝날 때까지. 그 사이에는 토큰과 열쇠 파일의 주인이 서로 다를 수 있어 계정을 빼지 않아요. */
    idle: () => (running ? new Promise((done) => { idlers.push(done); }) : Promise.resolve()),
  };
}
