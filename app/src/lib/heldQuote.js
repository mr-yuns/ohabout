// 봇을 부르며 고른 글(답장으로 건 글·[봇에게 묻기]로 고른 글)이 봇에게 보내지지 않는 글인지 보내기 전에 알아봐요(Mac·폰 같이, 시험 test/heldQuote.test.mjs).
// 쓴 사람이 그 플랫폼에 보내기를 허용하지 않은 글은 봇에게 보내지 않아요(app/electron/botContext.mjs sharedWithBot 과 같은 규칙).
import { useEffect, useState } from 'react';
import { asksPosts, readConsents } from './botConsent.js';

const real = (id) => Number.isSafeInteger(id) && id > 0;
/** 이 글을 보내려면 허용이 필요한 사람들: 쓴 사람, 봇 글이면 시킨 사람과 봇끼리 대화에 든 사람들 */
export const sharersOf = (m) => [...new Set([m?.authorId, m?.meta?.botRequestBy, ...(Array.isArray(m?.meta?.botChain?.readers) ? m.meta.botChain.readers : [])].filter(real))];

/**
 * by 가운데 이 플랫폼에 허용하지 않은 사람이 있으면 알릴 글의 사전 열쇠, 없으면 false, 확인하지 못했으면 null.
 * 나만 남았으면 보낼 때 함께 물으므로(botConsent.js requireGrants) 볼 수 없다고 하지 않아요. 내 글을 일부러 껐을 때만(묻지 않음) 그렇게 말해요
 */
export async function quoteHeld(api, roomId, provider, by, meId) {
  const r = await api('GET', `/api/rooms/${roomId}/ai-consents?provider=${encodeURIComponent(provider)}`).catch(() => null);
  if (!Array.isArray(r?.authors)) return null;
  const missing = by.filter((id) => !r.authors.includes(id));
  if (!missing.length) return false;
  if (missing.some((id) => id !== meId)) return 'composer.quoteHeld';
  const saved = await readConsents(api).catch(() => null);
  return saved && (asksPosts(saved, { provider, roomId }) ? false : 'composer.quoteHeldMine');
}

/** 답장으로 건 글을 지금 부르는 봇(ids: 봇 주인들) 가운데 볼 수 없는 봇이 있으면 알릴 글의 사전 열쇠, 없으면 ''. by: 그 글의 sharersOf(답장이 없으면 null) */
export function useQuoteHeld(api, roomId, by, ids, members, meId) {
  const [held, setHeld] = useState({ key: '', note: '' });
  const providers = by?.length ? [...new Set(ids.map((id) => members.find((m) => m.userId === id && !m.disabled)?.ai).filter((ai) => ai && ai !== 'none'))].sort() : [];
  const key = providers.length ? JSON.stringify([roomId, by, providers]) : '';
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    Promise.all(providers.map((p) => quoteHeld(api, roomId, p, by, meId))).then((r) => { if (live) setHeld({ key, note: r.find(Boolean) || '' }); });
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return held.key === key ? held.note : '';
}
