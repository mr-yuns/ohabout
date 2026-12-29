// 채널 정보의 "파일·링크": 이 Mac 에 받아 둔 메시지에서 첨부와 링크를 모읍니다.
// 방 서버는 첨부 이름과 본문을 읽을 수 없어(종단간 암호화) 목록을 만들어 줄 수 없으므로, 검색과 같은 범위(이 Mac 의 검색 색인에 든 메시지)에서 모읍니다.
// 지운 메시지·풀지 못한 메시지·서버 안내 메시지는 검색 색인에 없으므로 여기에도 나오지 않습니다.
// Electron 을 쓰지 않는 순수 모듈입니다(시험: test/roomShelf.test.mjs).

import { PICTURE_MIME } from '../core/imageBytes.mjs';

const FILE_ID = /^[\w-]{1,80}$/;
const URL_RE = /https?:\/\/[^\s<>"]+/g;
const LINKS_PER_MESSAGE = 20;
// ponytail: 최근 메시지 1,000건(파일·링크가 든 것)까지만 넘깁니다. 더 오래된 것은 검색으로 찾습니다. 넘치는 채널이 생기면 화면에서 더 불러오기를 붙입니다.
export const SHELF_MAX = 1000;

/**
 * @param {Iterable<{id:number, threadId:number, authorName:string, authorIsAi:boolean, createdAt:string}>} entries 그 채널의 검색 색인 항목
 * @param {(id:number) => object|null} contentOf 이 Mac 의 대화 보관소에 든 그 메시지의 내용(text·title·note·files)
 * @returns {{ rows: object[], more: boolean, owners: Map<string, number> }} rows: 새 메시지부터. more: 넘쳐서 밀려난 더 오래된 줄이 있음. owners: 파일 번호 → 그 파일이 처음 나온 메시지 번호
 */
export function shelf(entries, contentOf, max = SHELF_MAX) {
  const rows = [];
  const owners = new Map();
  for (const e of [...entries].sort((a, b) => a.id - b.id)) {
    const c = contentOf(e.id);
    if (!c || typeof c !== 'object') continue;
    // 보관소의 내용에는 글쓴이가 적어 넣은 첨부가 그대로 있습니다. 서버가 그 글에 붙었다고 알려 준 첨부(색인의 files)만 씁니다
    // (남의 파일 번호를 다른 이름으로 적어 넣어 목록에 보이게 하지 못하게). files 가 없는 예전 색인 항목은 그 글을 다시 열 때 채워지고,
    // 그동안은 같은 파일 번호를 뒤의 메시지가 또 적으면 처음 붙은 메시지의 것만 씁니다.
    const attached = Array.isArray(e.files) ? new Set(e.files) : null;
    const files = (Array.isArray(c.files) ? c.files : [])
      .filter((f) => FILE_ID.test(String(f?.id ?? '')) && (!attached || attached.has(String(f.id))) && !owners.has(String(f.id)))
      .map((f) => {
        const mime = String(f.mime || 'application/octet-stream').slice(0, 100);
        return { id: String(f.id), name: String(f.name || '파일').slice(0, 200), mime, size: Number(f.size) || 0, image: PICTURE_MIME.includes(mime) }; // hangul-ok: default file name
      });
    for (const f of files) owners.set(f.id, e.id);
    const text = [c.title, c.text, c.note].filter((t) => typeof t === 'string' && t).join('\n');
    const links = [...new Set(text.match(URL_RE) || [])].slice(0, LINKS_PER_MESSAGE);
    if (!files.length && !links.length) continue;
    rows.push({ id: e.id, threadId: e.threadId || null, ...(e.authorId ? { authorId: e.authorId } : {}), authorName: e.authorName, authorIsAi: !!e.authorIsAi, ...(e.authorIsAi && e.svcName ? { svcName: e.svcName } : {}), createdAt: e.createdAt, files, links });
  }
  return { rows: rows.reverse().slice(0, max), more: rows.length > max, owners };
}
