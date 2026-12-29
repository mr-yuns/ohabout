// 채널 정보의 파일·링크 목록(시험: test/roomShelf.test.mjs). 메인 프로세스(electron/roomShelf.mjs)가 이 Mac 에 받아 둔 메시지에서 모은 줄을
// 화면에 그릴 파일 목록과 링크 목록으로 나누고, 검색어로 거릅니다. 링크는 메시지 본문과 같은 규칙으로 문장부호·조사를 떼고, 같은 주소는 가장 최근 것 하나만 둡니다.
import { splitUrlTail } from './externalLink.js';
import { linkKind } from './linkKind.js';
import { authorLabelIn } from '../../core/botName.mjs';
import { t } from '../../core/i18n/index.mjs';

/** 링크 한 줄에 보일 이름: Jira·Confluence·GitLab 주소면 그 종류와 값, 아니면 호스트와 경로. */
export function linkLabel(url) {
  const kind = linkKind(url);
  if (kind) return `${kind.label} ${kind.title}`;
  try {
    const u = new URL(url);
    const path = decodeURI(u.pathname).replace(/(?<!\/)\/+$/, '');
    return `${u.host}${path}`;
  } catch {
    return url;
  }
}

/**
 * @param {Array<{id, threadId, authorName, createdAt, files, links}>} rows 새 메시지부터
 * @param {string} query 이름·주소·보낸 사람으로 거르는 말(대소문자 구분 없음)
 * @param {Array|Map|null} people 그 방의 구성원 줄(봇 글의 이름을 대화와 같게)
 * @returns {{ files: object[], links: object[] }} 둘 다 새 것부터. 각 항목의 msg 는 그 메시지 { id, threadId, authorId, authorName, createdAt }
 */
export function shelfLists(rows, query = '', people = null) {
  const q = String(query || '').normalize('NFC').trim().toLowerCase();
  // Mac 에서 올린 파일 이름은 자모가 풀린(NFD) 채로 올 수 있어, 비교할 쪽도 NFC 로 맞춥니다.
  const hit = (...parts) => !q || parts.some((p) => String(p || '').normalize('NFC').toLowerCase().includes(q));
  const files = [];
  const links = [];
  const seen = new Set();
  for (const r of rows || []) {
    // 보낸 사람: 봇이 공유한 메시지는 대화 줄처럼 별칭이나 "○○님의 봇"으로 보이고, 그 사람 이름으로도 찾아요.
    // 서비스 봇 글은 봇 이름(색인의 svcName)으로 보여요.
    const msg = { id: r.id, threadId: r.threadId || null, ...(r.authorId ? { authorId: r.authorId } : {}), authorName: authorLabelIn(r, people, t), createdAt: r.createdAt };
    for (const f of r.files || []) if (hit(f.name, msg.authorName, r.authorName)) files.push({ ...f, msg });
    for (const raw of r.links || []) {
      // 본문의 `코드`·**굵게** 안에 쓴 주소는 끝에 표시 글자가 붙어 옵니다. 떼고 나서 문장부호·조사를 뗍니다.
      const { url } = splitUrlTail(raw.replace(/(?<![`*~])[`*~]+[.,;:!?'"]*$/, ''));
      if (!/^https?:\/\/[^/]/i.test(url) || seen.has(url)) continue;
      seen.add(url);
      const label = linkLabel(url);
      if (hit(url, label, msg.authorName, r.authorName)) links.push({ url, label, msg });
    }
  }
  return { files, links };
}

/**
 * 크게 보던 것(줄 { m, f })이 모은 목록(data: { rows, more })에 없을 때, 지워졌거나 볼 수 없게 됐는지.
 * 넘쳐서 밀려난 자리(가장 오래된 줄보다 앞)의 것은 지워진 것이 아니에요. 그런 글은 들은 소식(gone, lib/shotPages.js hearGone)으로만 가려요.
 */
export function shelfLost({ m, f }, data, gone) {
  if (!data || data.rows.some((r) => r.id === m.id && r.files.some((x) => x.id === f.id))) return false;
  return !(data.more && m.id < data.rows.at(-1)?.id) || gone.ids.has(m.id) || !!gone.blocked?.has(m.authorId) || gone.authors.has(m.authorId);
}
