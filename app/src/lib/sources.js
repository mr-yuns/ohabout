// AI 답의 참고 자료를 칩으로 보여 줄 항목으로 바꿉니다.
// 입력은 "조사한 곳" 글(쉼표로 나눈 한 줄)이거나, 앱이 모아 둔 목록([{ kind: 'file'|'url'|'search', text }])입니다.
// 돌려주는 항목: { kind: 'url'|'file'|'search'|'note', text(원래 글), label(칩에 보일 글) }

const isUrl = (t) => /^https?:\/\/\S+$/i.test(t);
// 경로나 파일 이름처럼 보이는 글: 공백이 없고, "/" 가 있거나 확장자(.js, .md:21 …)로 끝납니다.
const isFile = (t) => !/\s/.test(t) && (t.includes('/') || /\.[A-Za-z0-9]{1,8}(:\d+(-\d+)?)?$/.test(t));

function urlLabel(url) {
  try {
    const u = new URL(url);
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
    // 호스트는 자르지 않습니다(긴 서브도메인으로 진짜 도메인을 가려 속이지 못하게). 줄이는 것은 경로뿐입니다.
    const room = Math.max(0, 48 - u.host.length);
    return `${u.host}${path.length > room ? `${path.slice(0, Math.max(0, room - 1))}…` : path}`;
  } catch {
    return url;
  }
}

// 앱이 끝에 붙인 "채널의 최근 글 N개·답글 M개 참고"(electron/prompts.mjs contextNote, 옛 글은 '댓글'). 보는 사람의 언어로 다시 써요
const CONTEXT = /^(?:채널의 최근 글 (\d+)개)?·?(?:[답댓]글 (\d+)개)? 참고$/; // hangul-ok: stored note text (Korean data)
export function contextCounts(text) {
  const m = CONTEXT.exec(String(text || ''));
  return m && (m[1] || m[2]) ? { posts: Number(m[1] || 0), replies: Number(m[2] || 0) } : null;
}

export function sourceItems(input) {
  const raw = Array.isArray(input)
    ? input.map((r) => ({ kind: r?.kind, text: String(r?.text || '').trim() }))
    : String(input || '').split(/,\s+|\n/).map((t) => ({ kind: '', text: t.trim().replace(/,$/, '') }));
  const seen = new Set();
  const out = [];
  for (const r of raw) {
    if (!r.text || seen.has(r.text)) continue;
    seen.add(r.text);
    const kind = r.kind === 'search' ? 'search' : isUrl(r.text) ? 'url' : r.kind === 'file' || isFile(r.text) ? 'file' : 'note';
    const context = kind === 'note' ? contextCounts(r.text) : null;
    out.push({ kind, text: r.text, label: kind === 'url' ? urlLabel(r.text) : r.text, ...(context ? { context } : {}) });
  }
  return out;
}
