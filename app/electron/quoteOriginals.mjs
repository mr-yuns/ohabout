// 화면과 질문 조사에서 같은 접근 권한으로 원문을 확인합니다. 서버에는 원문 번호만 보냅니다.
import { QUOTE_MAX } from './quotes.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

export async function readQuoteOriginals(request, roomId, ids, signal) {
  const sources = new Map([...new Set(ids.filter(id => Number.isSafeInteger(id) && id > 0))].slice(0, QUOTE_MAX).map(id => [id, null]));
  if (!sources.size) return sources;
  const path = `/api/rooms/${roomId}`;
  const accept = m => { if (m?.roomId === roomId && sources.has(m.id)) sources.set(m.id, m); };
  signal?.throwIfAborted();
  try {
    const page = await request('GET', `${path}/quote-originals?ids=${[...sources.keys()].join(',')}`);
    signal?.throwIfAborted();
    if (!Array.isArray(page?.messages)) throw localError(t('main.quoteOriginals.couldntCheckOriginalMessage'));
    page.messages.forEach(accept);
  } catch (e) {
    if (e.code !== 'not_found') throw e;
    // 묶음 조회가 없는 버전에서는 기존 메시지 조회를 사용합니다.
    const pending = sources.keys();
    let stopped = false;
    const next = async () => {
      for (const id of pending) {
        if (stopped) return;
        signal?.throwIfAborted();
        try {
          const { message } = await request('GET', `${path}/messages/${id}`);
          if (message?.id === id) accept(message);
        } catch (error) {
          if (error.code !== 'no_message') { stopped = true; throw error; }
        }
      }
    };
    await Promise.all(Array.from({length: Math.min(4, sources.size)}, next));
    signal?.throwIfAborted();
  }
  return sources;
}
