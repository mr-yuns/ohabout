// AI에게 묻기의 처음 안내를 본 기록과 계정의 보내기 동의 철회를 맞춰요. 기록은 이 Mac 의 계정별 설정(scopedPrefs().askAiNoticed)이에요.
// 묻기는 이 기록만 보고 보내므로, 폰의 설정에서 철회하면(서버 aiConsent.mjs 의 revoked) 이 기록을 지워 다음에 물을 때 같은 첫 안내를 다시 보여요.
// 계정 기록이 없는 것만으로는 철회로 보지 않아요: Mac 에서만 안내를 보고 물은 사람은 계정 기록이 원래 없어요.
// 1.0.97 까지는 기록 하나(prefs.askAiNoticed)를 이 Mac 의 모든 계정이 함께 썼어요. 누가 동의한 것인지 알 수 있을 때만 그 계정으로 옮기고, 모르면 다시 물어요.
// 옛 기록은 그대로 둬요(예전 판으로 되돌려도 다시 묻지 않게). 다만 그 에이전트를 철회하면 함께 지워요.
import { askNoticeKey, askNoticeSeen } from '../core/appActions.mjs';

const SYNC_WAIT_MS = 2500; // 묻기가 이 확인을 기다리는 시간. 넘으면 마지막으로 안 상태를 따라요(늦게 온 답은 그때 반영)
const of = (key, id) => String(key || '').startsWith(`${id}@`);

/** 지금 로그인을 가리키는 값. 계정이 바뀌거나, 로그아웃한 뒤 같은 계정으로 다시 로그인해도 달라져요. */
export const accountMark = (orchestrator) => `${orchestrator.epoch}:${orchestrator.me?.id ?? ''}`;

/**
 * @param {object} o
 * @param {{ get:(k:string)=>any, set:(k:string,v:any)=>void, scopedPrefs:()=>object, setScopedPrefs:(p:object)=>any, onlyAccount:()=>boolean }} o.store
 * @param {() => Promise<{ grants?: Array<{ provider:string, scope:string }>, revoked?: Array<{ provider:string, scope:string, at:string }> }>} o.consents 내 계정의 보내기 동의(옛 서버는 revoked 를 주지 않아요)
 * @param {() => any} o.who 지금 로그인(accountMark, 기다리는 사이 바뀌면 반영하지 않음)
 * @param {() => void} [o.changed] 기록이 바뀜(화면에 알림)
 */
export function createAskNotice({ store, consents, who, changed = () => {}, waitMs = SYNC_WAIT_MS }) {
  const mine = () => store.scopedPrefs().askAiNoticed;
  const saved = () => mine() || '';
  const save = (key) => { store.setScopedPrefs({ askAiNoticed: key }); changed(); };
  const old = () => (store.get('prefs') || {}).askAiNoticed || '';
  const pending = () => mine() === undefined && !!old(); // 옛 기록이 이 계정의 것인지 아직 정하지 못함

  async function read() {
    const user = who();
    let before = saved();
    const { grants, revoked } = (await consents()) || {};
    if (who() !== user) return;
    if (pending() && Array.isArray(grants)) save(before = grants.some((g) => g?.scope === 'ask' && of(old(), g.provider)) ? old() : '');
    if (!Array.isArray(revoked)) return;
    const known = store.scopedPrefs().askRevoked || {}; // 이미 반영한 철회: { 에이전트 id: 철회한 때 }
    const now = Object.fromEntries(revoked.filter((r) => r?.scope === 'ask' && typeof r.provider === 'string' && typeof r.at === 'string').map((r) => [r.provider, r.at]));
    const fresh = Object.keys(now).filter((id) => now[id] !== known[id]);
    if (!fresh.length) return;
    store.setScopedPrefs({ askRevoked: now });
    if (fresh.some((id) => of(old(), id))) store.set('prefs', { ...store.get('prefs'), askAiNoticed: '' });
    // 묻는 사이 새로 동의했으면(before 와 다름) 그 철회보다 뒤의 동의라 지우지 않아요.
    if (saved() === before && fresh.some((id) => of(before, id))) save('');
  }

  return {
    /** 로그인한 바로 뒤(이 계정의 칸에 아무것도 쓰기 전): 이 Mac 을 이 계정만 써 왔으면 옛 기록도 이 계정의 것이에요. */
    adopt() { if (pending() && store.onlyAccount()) save(old()); },
    /** 옛 기록이 이 계정의 것인지 서버에 확인해야 하는지 */
    pending,
    /** 이 에이전트로 지금 보내는 것까지 알린 안내를 봤는지 */
    seen: (agentId, assist) => askNoticeSeen(saved(), agentId, assist),
    /** 폰에서 읽은 안내의 값(key)이 지금 안내와 같을 때만 봤다고 적어요. */
    accept(key, agentId, assist) {
      if (key !== askNoticeKey(agentId, assist)) return false;
      save(key);
      return true;
    },
    /** 철회를 확인해 반영해요. 확인하지 못하면(끊김·늦음) 던지지 않고 마지막으로 안 상태를 둬요. */
    async sync() {
      let timer;
      await Promise.race([read().catch(() => {}), new Promise((r) => { timer = setTimeout(r, waitMs); })]);
      clearTimeout(timer);
    },
  };
}
