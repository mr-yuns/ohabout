// 사람의 봇 별칭을 구성원 줄에서 읽어, 구성원 줄이 없는 목록(찾기 결과·스레드 목록·묻기의 발췌)에서도 대화와 같은 이름을 쓰게 해요.
import { svcNameOf } from './botName.mjs';

export const ALIAS_WAIT_MS = 3000; // 이름 하나 때문에 답과 목록을 오래 기다리지 않아요
export const IDS_MAX = 100; // 서버가 한 번에 받는 사람 수

/** 한 대화의 구성원 줄에서 봇 별칭만 → Map(봇 주인 → 별칭, 없으면 ''). 나간 사람은 빠져요. api(method, path) */
export const readBotAliases = async (api, roomId, owners) => new Map(((await api('GET', `/api/rooms/${roomId}/members?ids=${owners.slice(0, IDS_MAX).join(',')}`))?.members || []).map((m) => [m.userId, String(m.botAlias || '').trim()]));

/** 별칭을 물어볼 글인지: 사람의 봇 글(서비스 봇 글은 자기 이름이 있어요) */
export const isPersonalBot = (x) => !!x?.authorIsAi && !svcNameOf(x) && Number.isSafeInteger(x.authorId) && x.authorId > 0;

/** 사람의 봇 글에 별칭(authorBotAlias)을 붙인 rows. read(방 번호, 주인들) → Map. 방마다 한 번만 묻고, wait 안에 답이 없거나 못 읽은 방의 글은 그대로예요("○○님의 봇") */
export async function withBotAliases(rows, read, wait = ALIAS_WAIT_MS) {
  const owners = new Map(); // 방 번호 → 별칭을 볼 봇 주인들
  for (const x of rows) if (isPersonalBot(x)) owners.set(x.roomId, (owners.get(x.roomId) || new Set()).add(x.authorId));
  if (!owners.size) return rows;
  const found = new Map();
  let timer;
  await Promise.race([
    Promise.all([...owners].map(async ([id, ids]) => { try { found.set(id, await read(id, [...ids])); } catch {} })),
    new Promise((resolve) => { timer = setTimeout(resolve, wait); }),
  ]);
  clearTimeout(timer);
  return rows.map((x) => { const alias = isPersonalBot(x) ? found.get(x.roomId)?.get(x.authorId) : ''; return alias ? { ...x, authorBotAlias: String(alias) } : x; });
}
