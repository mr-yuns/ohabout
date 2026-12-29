// 서비스 봇의 자동 실행(예약·웹훅·연결 규칙·둘러보기·기억 정리)이 보내기 허용(설정 › 에이전트에 보내는 자료)을 따르게 해요(D-52, 정함 132).
//   · 허용한 적이 없는 채 켜져 있으면(이 기능 전에 켠 것·플랫폼이나 채널을 바꾼 것·다른 기기에서 켠 것) 봇에게 직접 시킬 때와 같은 창으로 물어요(asks → 화면).
//     그동안 온 실행은 실행기가 들고 기다려요(runner.mjs #allowed).
//   · 예전에 봇에게 직접 시키며 허용한 것(auto 표지 없음)도 자동 실행은 한 번 물어요: 그때의 창은 개인 요청만 말했어요(정함 149). 표지를 모르는 옛 서버면 허용한 것으로 봐요.
//   · 거절하거나 허용을 거두면 자동 실행을 정말 꺼요(서버 paused, 까닭 'consent'). 그래서 폰·다른 Mac·옛 앱에서도 꺼짐으로 보이고 줄이 쌓이지 않아요.
//   · 다시 허용하거나 받은 그대로 올리기로 바꿔 허용이 필요 없어지면 그렇게 꺼진 것만 다시 켜요. 사람이 끈 것은 건드리지 않아요.
// 허용은 계정의 것이라 이 봇을 돌리는 Mac 이 아니어도 맞춰요(여러 Mac 이 함께 해도 서버가 한 번만 바꿔요).
// Electron 을 쓰지 않아요(시험: test/autoConsent.test.mjs).
import { exactGrant, hasGrant, plainGrant } from '../../core/aiGrant.mjs';
import { autoGrant } from '../../core/serviceBotAuto.mjs';

const WAIT_MS = 300; // 잇달아 온 알림(봇마다 하나씩)을 한 번으로
const SETTLE_MS = 1500; // 실행기가 바뀐 설정을 다시 읽을 때까지(그사이의 옛 허용을 묻지 않게)
const RETRY_MS = 5000; // 읽지 못했을 때 다시 하기까지(1분까지 늘려요)

const needOf = ({ provider, roomId }) => ({ provider, scope: 'service', roomId, version: 1, auto: true });

/** 'yes' 허용함 · 'off' 거둠 · 'ask' 정한 적 없음. auto: 자동 실행까지 물은 허용을 가려 적는 서버의 답 */
export function grantState({ grants, revoked, auto } = {}, grant) {
  if (hasGrant(grants, auto === true ? grant : plainGrant(grant))) return 'yes';
  return hasGrant(revoked, plainGrant(grant)) ? 'off' : 'ask';
}

/**
 * @param {object} o
 * @param {() => Promise<object[]>} o.bots 내 봇(설정을 푼 것, ipc.mjs list)
 * @param {(botId: number) => Promise<object[]>} o.triggers
 * @param {(method: string, path: string, body?: any) => Promise<any>} o.api
 * @param {() => Promise<{ grants: object[], revoked?: object[] }>} o.consents 내 계정의 보내기 허용
 * @param {() => any} o.who 지금 로그인(없으면 falsy). 읽는 사이 바뀌면 그만둬요
 * @param {() => boolean} [o.online] 서버와 이어져 있는지. 끊긴 동안에는 묻던 것을 그대로 둬요
 * @param {{ get: () => object[], set: (rows: object[]) => void }} o.said 자동 실행 없이 온 부르기(연결의 직접 부르기)에 보내지 않기로 한 것
 * @param {() => { grant: object, botId: number, triggerId: number | null }[]} [o.held] 허용을 기다리는 실행(runner.mjs held)
 * @param {(asks: object[]) => void} [o.changed] 맞춘 뒤마다. asks: 물어야 하는 것 [{ provider, scope, roomId, version, auto, again?(직접 시키는 일은 허용함), botIds }]
 */
export function createAutoConsent({ bots, triggers, api, consents, who, online = () => true, said, held = () => [], changed = () => {}, log = { warn() {} }, waitMs = WAIT_MS, settleMs = SETTLE_MS, retryMs = RETRY_MS }) {
  let asks = [];
  let owner = null; // asks 를 만든 로그인
  let timer = null;
  let running = null;
  let again = false;
  let odd = new Map(); // 지금 설정으로는 필요 없는데 실행기가 기다리는 허용 → 처음 본 때

  const turn = (botId, id, state) => api('PATCH', `/api/svc-bots/${botId}/triggers/${id}`, { state, pausedBy: 'consent' })
    .catch((e) => log.warn('svc', `자동 실행을 허용에 맞추지 못했어요 (${id})`, e)); // hangul-ok: 이 Mac 의 기록(log)
  /** 자동 실행 모두 [{ bot, trg, grant: AI 로 보내지 않으면 null }] */
  async function rows(mine) {
    const out = [];
    for (const bot of mine) for (const trg of await triggers(bot.id)) out.push({ bot, trg, grant: autoGrant(bot, trg) });
    return out;
  }

  async function sync() {
    const me = who();
    if (!me) { asks = []; changed(asks); return; }
    if (!online()) return;
    const mine = await bots();
    const list = await rows(mine); // 허용보다 먼저: 허용하고 바로 켠 것을 옛 허용으로 보고 끄지 않게
    const saved = await consents();
    if (who() !== me || !Array.isArray(saved?.grants)) return;
    const need = new Map();
    const add = (grant, botId) => {
      const key = `${grant.provider}/${grant.roomId}`;
      const at = need.get(key) || need.set(key, { ...grant, ...(hasGrant(saved.grants, plainGrant(grant)) ? { again: true } : {}), botIds: [] }).get(key);
      if (!at.botIds.includes(botId)) at.botIds.push(botId);
    };
    for (const { bot, trg, grant } of list) {
      const state = grant ? grantState(saved, grant) : trg.action === 'raw' ? 'yes' : '';
      if (state === 'yes' && trg.state !== 'on' && trg.pausedBy === 'consent') await turn(bot.id, trg.id, 'on');
      else if (state === 'off' && trg.state === 'on') await turn(bot.id, trg.id, 'paused');
      else if (state === 'ask' && trg.state === 'on' && bot.state === 'on' && bot.hostDevice) add(grant, bot.id);
      if (who() !== me) return;
    }
    // 자동 실행이 있는 것은 위에서 지금 설정으로 봤어요. 실행기가 정말 기다리는 것 가운데 빠진 것을 더해요: 자동 실행 없이 온 부르기, 그리고 지금 설정과 달라도 계속 기다리는 것(하다가 끊겨 앞 채널에서 끝낼 일 등).
    // 막 바꾼 것은 실행기가 곧 다시 보니 그때까지는 묻지 않아요. 쉬게 한 봇과 끈 자동 실행의 것은 실행기가 스스로 끝내요
    const seen = new Map();
    let later = 0;
    for (const { grant, botId, triggerId = null } of held()) {
      const key = `${grant.provider}/${grant.roomId}`;
      if (mine.find((b) => b.id === botId)?.state !== 'on' || need.get(key)?.botIds.includes(botId) || grantState(saved, grant) !== 'ask') continue;
      if (triggerId !== null && list.find((x) => x.trg.id === triggerId)?.trg.state !== 'on') continue;
      if (triggerId === null && mine.find((b) => b.id === botId).settings?.platform === grant.provider) { add(grant, botId); continue; }
      const at = odd.get(`${botId}/${key}`) ?? Date.now();
      seen.set(`${botId}/${key}`, at);
      if (Date.now() - at >= settleMs) add(grant, botId);
      else later = settleMs * 2;
    }
    odd = seen;
    const no = said.get();
    const waits = (g) => grantState(saved, g) !== 'yes';
    if (!no.every(waits)) said.set(no.filter(waits));
    asks = [...need.values()];
    owner = me;
    changed(asks);
    return later;
  }
  function run(wait) {
    timer = null;
    if (running) { again = true; return; }
    running = sync().then((later) => later || 0, (e) => { log.warn('svc', '자동 실행의 보내기 허용을 확인하지 못했어요', e); return who() && online() ? Math.min(wait * 2, 60e3) : 0; }) // hangul-ok: 이 Mac 의 기록(log)
      .then((later) => { running = null; if (again) { again = false; poke(); } else if (later && !timer) { timer = setTimeout(run, later / 2, later); timer.unref?.(); } });
  }
  /** 봇·자동 실행·허용이 바뀜: 조금 모아 한 번 맞춰요 */
  function poke() {
    clearTimeout(timer);
    timer = setTimeout(run, waitMs, retryMs);
    timer.unref?.();
  }

  return {
    poke,
    asks: () => (who() === owner ? asks : []),
    /** 기다리는 실행을 어떻게 할지: 'yes' 돌림 · 'off' 거둠 · 'no' 보내지 않기로 함 · 'gone' 사람이 그 자동 실행을 끄거나 지움 · 'ask' 더 기다림 */
    async decide({ provider, roomId = null }, { botId, triggerId = null }) {
      const grant = needOf({ provider, roomId });
      const state = grantState(await consents(), grant);
      if (state !== 'ask') return state;
      if (triggerId !== null) {
        const trg = (await triggers(botId)).find((x) => x.id === triggerId);
        if (trg?.state !== 'on') return trg?.pausedBy === 'consent' ? 'no' : 'gone';
        if (!hasGrant(said.get(), grant)) return 'ask';
        const bot = (await bots()).find((b) => b.id === botId);
        const own = bot && autoGrant(bot, trg); // 지금 설정이 쓰는 허용이 아니면 자동 실행은 켜 둔 채 이 일만 하지 않아요
        return own && exactGrant([own], grant) ? 'ask' : 'no';
      }
      return hasGrant(said.get(), grant) ? 'no' : 'ask';
    },
    /** 자동 실행이 보내도록 지금 허용돼 있는지 */
    allowed: async ({ provider, roomId = null }) => grantState(await consents(), needOf({ provider, roomId })) === 'yes',
    /** 보내지 않기로 함: 그 허용이 필요한 자동 실행을 모두 꺼요 */
    async decline({ provider, roomId = null }) {
      const grant = needOf({ provider, roomId });
      const no = said.get();
      if (!exactGrant(no, grant)) said.set([...no, grant].slice(-200));
      asks = asks.filter((g) => !exactGrant([g], grant));
      try {
        for (const { bot, trg, grant: g } of await rows(await bots())) if (g && trg.state === 'on' && exactGrant([grant], g)) await turn(bot.id, trg.id, 'paused');
      } finally { poke(); }
    },
  };
}
