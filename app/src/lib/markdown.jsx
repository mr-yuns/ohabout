import React, { createContext, memo, useContext, useEffect, useMemo, useState } from 'react';
import { highlight, langLabel } from './highlight.js';
import { copyLabel, useCopy } from './copy.js';
import { draftMentionRanges, mentionSource, hasMentionAll } from './mentions.js';
import { shownMentionLabel } from '../../core/botName.mjs';
import { externalLinkProps, splitUrlTail } from './externalLink.js';
import { activityBlocks, activityKindOf, activityLabel, activityProposalOf } from '../../core/activityRequest.mjs';
import { useT } from './i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';

// 답 글 속 이 Mac 파일을 여는 곳. 내 AI 창(에이전트 대화)만 줍니다(AiParts 의 FileOpener 와 같은 것, components/AgentFiles.jsx).
// { folder, open(절대 경로, 줄, 끝 줄), allowed(경로): 폴더 밖이지만 이 작업이 다룬 파일인지, check(경로) → Promise<있는지>(맨 경로 링크용),
//   localImage(경로) → Promise<data URL>(Markdown 그림), image(참조, 이름)(보관한 도구 이미지 크게 보기), dataImage(data URL, 이름) }
// 채널 메시지(Message.jsx)에는 주지 않습니다: 다른 사람의 글에 적힌 경로로 내 파일이 열리지 않게. 없으면 파일 링크는 글자만 보입니다.
export const LocalFiles = createContext(null);
// data URL 그림을 크게 보는 곳(src, 이름). 이 Mac 파일과 상관없어 채널 메시지에서도 써요. 폰 앱이 최상위에서 이미지 보기로 줘요(mobile/src/ui/MobileApp.jsx).
// LocalFiles 의 dataImage 가 있으면 그것을 먼저 써요(Mac 의 에이전트 대화).
export const ImageOpener = createContext(null);

// 코드 글자(`…`)가 파일 경로로 보이는지: 슬래시가 든 경로이거나, 흔한 문서·코드 확장자로 끝나는 파일 이름(window.room 같은 코드는 빼려고).
const FILE_EXTS = new Set(['md', 'mdx', 'txt', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'csv', 'tsv', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'go', 'java', 'kt', 'rs', 'rb', 'sh', 'html', 'css', 'scss', 'sql', 'xml', 'pdf', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'docx', 'xlsx', 'pptx', 'hwp', 'log', 'ini', 'conf', 'cfg', 'proto', 'gradle', 'swift', 'cpp', 'hpp', 'cs', 'php', 'vue', 'svelte', 'lock', 'tf', 'mk']);
export const looksLikeFile = (t) => {
  const s = String(t || '').trim().replace(/(:\d+){1,2}$/, '').replace(/:\d+-\d+$/, '').replace(/#L\d+.*$/, '');
  if (!s || /[\s`<>|*?"]/.test(s.replace(/ /g, '')) || s.length > 500) return false;
  const ext = (/\.([A-Za-z0-9]{1,8})$/.exec(s) || [])[1]?.toLowerCase();
  if (!ext) return false;
  return s.includes('/') || FILE_EXTS.has(ext);
};

/** 경로 끝의 줄 번호를 뗍니다: "a.js:12"·"a.js:12:5"(줄:칸)·"a.js:12-20"·"a.js#L12"·"a.js#L12-L20" → { path, line, end }(없으면 0) */
export function splitLineRef(text) {
  let t = String(text || '');
  let m = /#L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?$/.exec(t);
  if (!m) m = /:(\d+)(?::\d+|-(\d+))?$/.exec(t);
  if (!m) return { path: t, line: 0, end: 0 };
  const line = Number(m[1]);
  return { path: t.slice(0, m.index), line, end: m[2] ? Math.max(line, Number(m[2])) : line };
}

/**
 * 링크 대상·코드 글자 → 이 범위 폴더 안의 파일 { abs, line, end }(아니면 null). file:// 와 %인코딩을 풀고, 줄 번호(:12, :12:5, :12-20, #L12-L20)는 따로 둡니다.
 * 상대 경로는 그 폴더 기준이고, 폴더 밖(../ 로 나가는 것 포함)이나 ~ 로 시작하는 경로는 열지 않습니다.
 * allowed(절대 경로): 폴더 밖이어도 이 작업의 도구가 다룬 파일이면 엽니다(메인이 다시 판정, electron/touchedFiles.mjs).
 */
export function localFileRef(target, folder, allowed = null) {
  const root = String(folder || '').replace(/\/+$/, '');
  let t = String(target || '').trim().replace(/^<|>$/g, '');
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) && !/^file:\/\//i.test(t)) return null;
  t = t.replace(/^file:\/\//i, '');
  try { t = decodeURI(t); } catch {}
  const { path, line, end } = splitLineRef(t);
  if (!path || path.startsWith('~') || (!root && !path.startsWith('/'))) return null;
  const parts = [];
  for (const seg of (path.startsWith('/') ? path : `${root}/${path}`).split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (!parts.length) return null; parts.pop(); } else parts.push(seg);
  }
  const abs = `/${parts.join('/')}`;
  if (root && abs.startsWith(`${root}/`)) return { abs, line, end };
  return path.startsWith('/') && typeof allowed === 'function' && allowed(abs) ? { abs, line, end } : null;
}
/** 같은 판정의 절대 경로만(아니면 '') */
export function localFilePath(target, folder, allowed = null) {
  return localFileRef(target, folder, allowed)?.abs || '';
}

/**
 * 글 속 맨 경로(링크·코드가 아닌 날글)가 파일로 보이는지(순수 함수): 절대 경로는 두 마디 이상, 상대 경로는 슬래시가 있고 흔한 파일 확장자로 끝나야 합니다.
 * 판 번호(1.2.3)·a.b·날짜(2026/12/02)·and/or 같은 것은 빼고, 실제로 있는 파일인지는 메인에 물어 본 뒤에야 링크로 바꿉니다(PathLink).
 */
export function bareFileLike(text) {
  const { path } = splitLineRef(String(text || ''));
  if (!path || path.length > 500 || /\s/.test(path)) return false;
  if (path.startsWith('/')) return path.split('/').filter(Boolean).length >= 2 && !path.endsWith('/');
  const ext = (/\.([A-Za-z0-9]{1,8})$/.exec(path) || [])[1]?.toLowerCase();
  return path.includes('/') && !!ext && FILE_EXTS.has(ext);
}
// 맨 경로: 앞이 글자·경로 기호가 아니고(주소·이메일 안이 아님), 끝은 글자(문장 끝의 마침표는 빼고), 줄 번호가 붙을 수 있음
const PATH_CHAR = String.raw`[\p{L}\p{N}_.@+-]`;
const LINE_TAIL = String.raw`(?::\d+(?::\d+|-\d+)?|#L\d+(?:-L?\d+)?)?`;
const BARE_PATH = String.raw`(?<![\p{L}\p{N}_@.:~/\\\]\)=-])(?:\/(?:${PATH_CHAR}+\/)+${PATH_CHAR}*[\p{L}\p{N}_@+-]|(?:${PATH_CHAR}+\/)+${PATH_CHAR}*\.[A-Za-z0-9]{1,8})${LINE_TAIL}`;

// 작은 마크다운: 굵게, 기울임, 취소선, 코드, 목록(들여쓰기), 코드 블록, 표, 인용문, 링크([글](주소)와 맨 주소), @이름
function withMentions(text, key, ctx) {
  const ranges = draftMentionRanges(text, ctx.mentionSource);
  if (!ranges.length) return text;
  const parts = [];
  let last = 0;
  for (const [start, end] of ranges) {
    if (start > last) parts.push(text.slice(last, start));
    const label = text.slice(start, end);
    const name = label.slice(1);
    const everyone = !ctx.names?.includes(name) && hasMentionAll(label);
    const cls = `mention${name === ctx.me || everyone ? ' me' : ''}`;
    // 옛 앱 호환 호출 표기(주인의 앱이 옛 앱일 때 새 앱이 넣음)는 새 이름으로 보여요(core/botName.mjs shownMentionLabel). 글 자체는 그대로.
    const shown = shownMentionLabel(label);
    parts.push(ctx.onMention && !everyone
      ? <button key={`${key}-${start}`} type="button" className={cls} onClick={() => ctx.onMention(name)}>{shown}</button>
      : <span key={`${key}-${start}`} className={cls}>{shown}</span>);
    last = end;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

// HTML 문자(&nbsp; &amp; &lt; &#39; &#x2014; …)를 글자로 바꿔요. 모르는 이름·범위 밖 번호는 그대로 둬요.
const HTML_ENTITY = { nbsp: '\u00a0', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function htmlText(text) {
  return String(text).replace(/&(nbsp|amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});/g, (m, name) => {
    if (name[0] !== '#') return HTML_ENTITY[name];
    const n = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : m;
  });
}

// 글 속 조각: 백슬래시 탈출(\*) · `코드` · ![그림](주소) · **굵게** · ~~취소~~ · [글](주소) · <주소> · 맨 주소 · www.주소 · *기울임* · _기울임_ · <br> ·
// 짧은 HTML 꾸밈(<kbd>·<sub>·<sup>·<u>·<b>·<strong>·<i>·<em>·<code>·<mark>·<small>, 안쪽에 태그 없는 한 줄만) · HTML 문자(&nbsp; &amp; &#39; 등) · 맨 파일 경로
// HTML 은 요소로 다시 만들 뿐 그대로 넣지 않아요(속성·다른 태그는 글자로 보임).
// 링크 주소 안의 괄호는 짝이 맞으면 주소에 넣습니다([글](https://…/a_(b))).
const LINK_TARGET = String.raw`\((?:<[^>\n]+>|(?:[^\s()]|\([^\s()]*\))+(?:\s+"[^"\n]*")?)\)`;
const INLINE = new RegExp([
  String.raw`\\[\\` + '`' + String.raw`*_{}\[\]()#+\-.!|~<>]`,
  '`[^`]+`',
  String.raw`!\[[^\]\n]*\]` + LINK_TARGET,
  String.raw`\*\*[^*]+\*\*`,
  '~~[^~]+~~',
  String.raw`\[[^\]\n]+\]` + LINK_TARGET,
  String.raw`<https?:\/\/[^\s<>]+>`,
  String.raw`https?:\/\/[^\s]+`,
  String.raw`(?<![\p{L}\p{N}_@./-])www\.[\w-]+(?:\.[\w-]+)+[^\s<]*`,
  String.raw`(?<![\w*])\*[^*\s][^*]*\*(?![\w*])`,
  String.raw`(?<![\p{L}\p{N}_])_[^_\s][^_\n]*_(?![\p{L}\p{N}_])`,
  String.raw`<br\s*\/?>`,
  String.raw`<(kbd|sub|sup|u|b|strong|i|em|code|mark|small)>[^<\n]*<\/\1>`,
  String.raw`&(?:nbsp|amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});`,
  BARE_PATH,
].join('|'), 'gu');

function inline(text, key, ctx) {
  const re = new RegExp(INLINE.source, 'gu');
  const parts = [];
  let last = 0;
  let m;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(withMentions(text.slice(last, m.index), `${key}-before-${i}`, ctx));
    let t = m[0];
    // 맨 주소: 끝의 문장부호·조사는 주소가 아니라 글입니다(괄호가 주소 안에서 짝이 맞으면 유지).
    let tail = '';
    if (/^(https?:\/\/|www\.)/.test(t)) ({ url: t, tail } = splitUrlTail(t));
    const k = `${key}-${i++}`;
    if (t.length === 2 && t[0] === '\\') parts.push(t[1]); // \* → * (마크다운 기호를 글자로)
    else if (t.startsWith('`')) {
      // 파일 경로로 보이는 코드 글자는 이 범위 폴더 안(또는 이 작업이 다룬 파일)이면 눌러서 엽니다(Claude·Codex 앱처럼). 줄 번호가 있으면 그 줄로.
      const code = t.slice(1, -1);
      const ref = ctx.files && looksLikeFile(code) ? localFileRef(code, ctx.files.folder, ctx.files.allowed) : null;
      parts.push(ref ? <button key={k} type="button" className="code-file" title={`${ref.abs}${ref.line ? `:${ref.line}` : ''}\n${tNow('chat.markdown.openHint')}`} onClick={() => ctx.files.open(ref.abs, ref.line, ref.end)}><code>{code}</code></button> : <code key={k}>{code}</code>);
    } else if (t.startsWith('![')) {
      const [, alt, target] = t.match(/^!\[([^\]]*)\]\((.+)\)$/);
      parts.push(<MdImage key={k} alt={alt} target={target} files={ctx.files} openImage={ctx.openImage} />);
    }
    // 강조 안쪽도 다시 해석합니다(**[문서](주소)**, **주소: https://…** 의 링크·멘션).
    else if (t.startsWith('**')) parts.push(<b key={k}>{inline(t.slice(2, -2), k, ctx)}</b>);
    else if (t.startsWith('~~')) parts.push(<s key={k}>{inline(t.slice(2, -2), k, ctx)}</s>);
    else if (t.startsWith('[') && !/^\[[^\]]+\]\(<?https?:\/\//.test(t)) {
      // 로컬 파일 경로 같은 링크: 이 범위 폴더 안의 파일이면 눌러서 열고(미리보기·기본 앱에서 열기), 아니면 글자만 보이고 경로는 툴팁으로.
      const [, label, rawTarget] = t.match(/^\[([^\]]+)\]\((.+)\)$/);
      const target = linkTarget(rawTarget);
      const ref = ctx.files ? localFileRef(target, ctx.files.folder, ctx.files.allowed) : null;
      parts.push(ref ? <button key={k} type="button" className="file-ref open" title={`${ref.abs}${ref.line ? `:${ref.line}` : ''}\n${tNow('chat.markdown.openHint')}`} onClick={() => ctx.files.open(ref.abs, ref.line, ref.end)}>{label}</button>
        : <span key={k} className="file-ref" title={target}>{label}</span>);
    } else if (t.startsWith('[')) {
      const [, label, rawTarget] = t.match(/^\[([^\]]+)\]\((.+)\)$/);
      const url = linkTarget(rawTarget);
      // 글자가 주소처럼 보이는데 실제로 열리는 주소와 다르면, 속지 않게 실제 주소를 보여 줍니다.
      const looksLikeUrl = /^(https?:\/\/|www\.)|^[\w-]+(\.[\w-]+)+(\/|$)/i.test(label.trim());
      parts.push(<a key={k} className="link" title={url} {...externalLinkProps(url, (u) => window.room.openExternal(u))}>{looksLikeUrl && label.trim() !== url ? url : label}</a>);
    } else if (t.startsWith('<http')) {
      const url = t.slice(1, -1);
      parts.push(<a key={k} className="link" {...externalLinkProps(url, (u) => window.room.openExternal(u))}>{url}</a>);
    } else if (/^<br/i.test(t)) parts.push(<br key={k} />);
    else if (/^<[a-z]+>/i.test(t) && !ctx.html) parts.push(withMentions(t, `${k}-t`, ctx));
    else if (/^<[a-z]+>/i.test(t)) {
      const [, tag, body] = t.match(/^<([a-z]+)>([\s\S]*)<\/[a-z]+>$/i);
      const Tag = { strong: 'b', em: 'i' }[tag.toLowerCase()] || tag.toLowerCase();
      parts.push(Tag === 'code' || Tag === 'kbd' ? <Tag key={k}>{htmlText(body)}</Tag> : <Tag key={k}>{inline(body, k, ctx)}</Tag>);
    } else if (t.startsWith('&')) parts.push(htmlText(t));
    else if (t.startsWith('www.')) {
      const url = `https://${t}`;
      parts.push(<a key={k} className="link" title={url} {...externalLinkProps(url, (u) => window.room.openExternal(u))}>{t}</a>);
    } else if (t.startsWith('*') || t.startsWith('_')) parts.push(<i key={k}>{inline(t.slice(1, -1), k, ctx)}</i>);
    else if (/^https?:\/\//.test(t)) parts.push(<a key={k} className="link" {...externalLinkProps(t, (u) => window.room.openExternal(u))}>{t}</a>);
    else {
      // 맨 파일 경로: 폴더 안(또는 이 작업이 다룬 파일)이고 실제로 있는 파일일 때만 링크로(없으면 글자 그대로)
      const ref = ctx.files && bareFileLike(t) ? localFileRef(t, ctx.files.folder, ctx.files.allowed) : null;
      parts.push(ref ? <PathLink key={k} r={ref} text={t} files={ctx.files} /> : withMentions(t, `${k}-p`, ctx));
    }
    last = m.index + t.length + tail.length;
    if (tail) parts.push(tail);
  }
  if (last < text.length) parts.push(withMentions(text.slice(last), `${key}-tail`, ctx));
  return parts;
}

// 링크 대상에서 <…> 와 뒤의 제목("…")을 뗍니다.
const linkTarget = (raw) => String(raw || '').trim().replace(/\s+"[^"]*"$/, '').replace(/^<|>$/g, '');

/** 맨 경로 링크: 메인에 있는 파일인지 물어 본 뒤(한 번에 모아 물음, files.check) 있으면 눌러서 엽니다. 묻는 동안·없으면 글자 그대로. */
export function PathLink({ r, text, files }) {
  const { t } = useT();
  const [ok, setOk] = useState(() => (files.check ? files.known?.(r.abs) : true));
  useEffect(() => {
    if (ok !== undefined || !files.check) return undefined;
    let alive = true;
    files.check(r.abs).then((v) => alive && setOk(!!v), () => alive && setOk(false));
    return () => { alive = false; };
  }, [r.abs, files]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ok) return text;
  return <button type="button" className="file-ref open bare" title={`${r.abs}${r.line ? `:${r.line}` : ''}\n${t('chat.markdown.openHint')}`} onClick={() => files.open(r.abs, r.line, r.end)}>{text}</button>;
}

// 그림 data URL: 흔한 그림 종류의 base64 만(화면의 CSP 도 data: 만 허용). 10MB 를 넘으면 그리지 않습니다.
export const safeDataImage = (src) => typeof src === 'string' && src.length < 14e6 && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(src);

/**
 * Markdown 그림(![글](주소)): data URL 은 그대로(종류 확인), 이 Mac 파일은 메인이 읽어 준 그림으로(내 에이전트 대화에서만, 폴더 안·다룬 파일),
 * 웹 주소는 절대 저절로 받지 않고 "외부 이미지 · 열기" 칩으로만(누르면 브라우저로). 누르면 크게 봅니다.
 */
function MdImage({ alt, target, files, openImage }) {
  const { t } = useT();
  const src = linkTarget(target);
  const name = alt || src.split(/[/?#]/).filter(Boolean).pop() || t('chat.markdown.image');
  if (/^https?:\/\//i.test(src)) {
    let host = '';
    try { host = new URL(src).host; } catch {}
    return <a className="md-image-ext link" title={src} {...externalLinkProps(src, (u) => window.room.openExternal(u))}>{t('chat.markdown.external', { name: alt || host || t('chat.markdown.open') })}</a>;
  }
  if (/^data:/i.test(src)) {
    if (!safeDataImage(src)) return <span className="md-image-alt">{alt || t('chat.markdown.image')}</span>;
    const open = files?.dataImage || openImage;
    return <ShownImage src={src} alt={name} onOpen={open ? () => open(src, name) : null} />;
  }
  const ref = files?.localImage ? localFileRef(src, files.folder, files.allowed) : null;
  if (!ref) return <span className="md-image-alt" title={src}>{alt || src}</span>;
  return <LocalImage r={ref} alt={name} files={files} />;
}
function LocalImage({ r, alt, files }) {
  const { t } = useT();
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    files.localImage(r.abs).then((s) => alive && setSrc(s), () => alive && setFailed(true));
    return () => { alive = false; };
  }, [r.abs, files]);
  if (failed) return <span className="md-image-alt" title={r.abs}>{alt}</span>;
  if (!src) return <span className="md-image md-image-wait" aria-label={t('chat.attachUi.loadingOf', { name: alt })} />;
  return <ShownImage src={src} alt={alt} onOpen={() => files.open(r.abs)} />;
}
function ShownImage({ src, alt, onOpen }) {
  const { t } = useT();
  const img = <img className="md-image" src={src} alt={alt} draggable={false} />;
  return onOpen ? <button type="button" className="md-image-btn" title={`${alt}\n${t('chat.markdown.enlargeHint')}`} onClick={onOpen}>{img}</button> : img;
}

// 코드 블록: 언어를 적었으면(```js) 키워드·문자열·주석·숫자를 색으로 구분하고, 오른쪽 위에 "복사"를 둡니다.
// 긴 블록(CODE_FOLD_LINES 줄 넘게)은 앞부분만 보이고 [전체 보기 · N줄]로 펼칩니다(복사는 늘 전체).
export const CODE_FOLD_LINES = 40;
export const CODE_FOLD_SHOW = 24;
function CodeBlock({ code, lang }) {
  const { t } = useT();
  const [copied, runCopy] = useCopy(1200);
  const [all, setAll] = useState(false);
  const lines = useMemo(() => code.split('\n').length, [code]);
  const long = lines > CODE_FOLD_LINES;
  const shown = long && !all ? code.split('\n').slice(0, CODE_FOLD_SHOW).join('\n') : code;
  const tokens = useMemo(() => highlight(shown, lang), [shown, lang]);
  const copy = () => runCopy(code);
  return (
    <div className={`code-wrap${lang ? ' has-lang' : ''}${long && !all ? ' folded' : ''}`}>
      <div className="code-tools">
        {lang && <span className="code-lang">{langLabel(lang)}</span>}
        <button type="button" className="code-copy" onClick={copy} aria-label={t('chat.markdown.copyCode')}>{copyLabel(copied)}</button>
      </div>
      <pre><code>{tokens ? tokens.map((t, i) => (t.type ? <span key={i} className={`tok-${t.type}`}>{t.text}</span> : t.text)) : shown}</code></pre>
      {long && <button type="button" className="code-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? t('chat.markdown.collapse') : t('chat.markdown.showAll', { n: lines })}</button>}
    </div>
  );
}

const isRow = (line) => /^\s*\|.*\|\s*$/.test(line);
const isDivider = (line) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line) && line.includes('-');
// 표 한 줄을 칸으로 나눕니다. `코드` 안의 | 와 \| 는 칸 구분이 아니고 | 글자로 보입니다.
export function cells(line) {
  const s = line.trim();
  const out = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (ch === '`') {
      let run = 1;
      while (s[i + run] === '`') run++;
      // 닫는 백틱이 있으면 그 구간을 통째로(안의 | 는 글자), 없으면 백틱만 글자로 둡니다.
      const end = s.indexOf('`'.repeat(run), i + run);
      const stop = end === -1 ? i + run : end + run;
      cur += s.slice(i, stop).replace(/\\\|/g, '|');
      i = stop - 1;
      continue;
    }
    if (ch === '|') { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  if (s.startsWith('|')) out.shift();
  if (out.length > 1 && out.at(-1) === '') out.pop(); // 끝의 | 뒤 빈 칸
  return out.map((c) => c.trim());
}
/** 표 구분줄(|:--|:-:|--:|) → 칸마다 맞춤('left'·'center'·'right'·'') */
export function tableAlign(line) {
  return cells(line).map((c) => (/^:-+:$/.test(c) ? 'center' : /^-+:$/.test(c) ? 'right' : /^:-+$/.test(c) ? 'left' : ''));
}
// 칸이 머리줄보다 많으면 넘친 칸을 버리지 않고 마지막 칸에 붙입니다.
const fitCells = (row, n) => (row.length > n && n > 0 ? [...row.slice(0, n - 1), row.slice(n - 1).join(' | ')] : row);

/**
 * 답을 쓰는 중(스트리밍)인 글의 미완성 꼬리: 마지막 줄에서 아직 닫히지 않은 `코드`·**굵게**·~~취소~~·[링크]( 는 닫힐 때까지 그리지 않습니다.
 * 코드 블록(```) 안이면 그대로 둡니다.
 */
export function trimOpenTail(text) {
  const src = String(text || '');
  const fences = (src.match(/^\s*```/gm) || []).length;
  if (fences % 2) return src;
  const cut = src.lastIndexOf('\n') + 1;
  let line = src.slice(cut);
  const odd = (re) => ((line.match(re) || []).length % 2 === 1);
  if (odd(/`/g)) line = line.slice(0, line.lastIndexOf('`'));
  if (odd(/\*\*/g)) line = line.slice(0, line.lastIndexOf('**'));
  if (odd(/~~/g)) line = line.slice(0, line.lastIndexOf('~~'));
  const link = line.match(/\[[^\]\n]*(\]\([^)\s]*)?$/);
  if (link && !/\]\([^)\s]*\)$/.test(link[0])) line = line.slice(0, link.index);
  return src.slice(0, cut) + line;
}

const LIST_ITEM = /^(\s*)(?:([-*•])|(\d+)[.)])\s+(.*)$/;
const indentOf = (line) => line.match(/^\s*/)[0].replace(/\t/g, '  ').length;

// 들여쓰기 깊이와 목록 종류가 같은 항목은 한 목록을 공유합니다. 자식 목록은 본문 순서대로 부모 항목 안에 둡니다.
function appendNestedItem(list, item) {
  const stack = list.stack;
  while (stack.length && stack.at(-1).depth > item.depth) stack.pop();
  let group = stack.at(-1);
  if (!group || group.depth !== item.depth || group.ordered !== item.ordered) {
    if (group?.depth === item.depth) stack.pop();
    const parent = stack.at(-1)?.items.at(-1);
    group = { depth: item.depth, ordered: item.ordered, items: [] };
    (parent ? parent.kids : list.roots).push(group);
    stack.push(group);
  }
  group.items.push(item);
}

// 목록 줄 하나를 항목으로 만듭니다(본문과 인용 안이 같이 씁니다).
// 할 일 목록 항목("- [ ] 할 일", "- [x] 한 일")은 칸 표시와 함께 보입니다(GitHub·Claude 앱처럼, 누를 수는 없음).
const TASK = /^\[([ xX])\]\s+(.*)$/;
// 쓰는 중인 답의 마지막 줄에서 막 드러난 단어들을 나타남 요소(.ai-word-in)로 감싸요(lib/pacedReveal.js). base: 이 글이 줄에서 시작하는 자리.
// 꾸밈(굵게·코드·링크 등)을 가르는 자리에서는 자르지 않아요(그 걸음은 그냥 보임). 걸음마다 key 가 그대로라 이미 나타난 단어는 다시 움직이지 않아요.
function inlineRanges(text) {
  const re = new RegExp(INLINE.source, 'gu');
  const out = [];
  let m;
  while ((m = re.exec(text))) { out.push([m.index, m.index + m[0].length]); if (!m[0].length) re.lastIndex++; }
  return out;
}
function fadedInline(text, base, key, ctx) {
  const ranges = inlineRanges(text);
  const cuts = [];
  for (const c of ctx.fade.cuts) {
    const col = Math.max(0, c.col - base);
    if (col >= text.length || ranges.some(([a, b]) => col > a && col < b)) continue;
    if (cuts.length && cuts[cuts.length - 1].col >= col) continue;
    cuts.push({ col, key: c.key, level: c.level || 1 });
  }
  if (!cuts.length) return inline(text, key, ctx);
  const out = [];
  if (cuts[0].col > 0) out.push(<React.Fragment key="p">{inline(text.slice(0, cuts[0].col), key, ctx)}</React.Fragment>);
  cuts.forEach((c, i) => {
    const end = i + 1 < cuts.length ? cuts[i + 1].col : text.length;
    out.push(<span key={`f${c.key}`} className="ai-word-in" data-l={c.level}>{inline(text.slice(c.col, end), `${key}-f${c.key}`, ctx)}</span>);
  });
  return out;
}
function listItemOf(hit, line, key, ctx) {
  const ordered = !!hit[3];
  const depth = Math.min(3, Math.floor(hit[1].replace(/\t/g, '  ').length / 2));
  const task = TASK.exec(hit[4]);
  const kids = task
    ? [<span key="box" className={`md-task${task[1] === ' ' ? '' : ' done'}`} role="img" aria-label={task[1] === ' ' ? tNow('chat.markdown.todo') : tNow('chat.markdown.done')} />, <React.Fragment key="t">{inline(task[2], key, ctx)}</React.Fragment>]
    : [<React.Fragment key="t">{ctx.fade?.line === key ? fadedInline(hit[4], line.length - hit[4].length, key, ctx) : inline(hit[4], key, ctx)}</React.Fragment>];
  return { key, depth, ordered, indent: indentOf(line), number: ordered ? Number(hit[3]) : 0, task: !!task, kids };
}

// 인용(>) 안: 목록 줄은 목록으로, 들여쓴 줄은 그 항목에, 나머지는 줄마다 문단으로 그립니다.
function quoteBlocks(lines, key, ctx) {
  const parts = [];
  let list = null;
  const close = () => { if (list) parts.push(...list.roots.map(renderNestedList)); list = null; };
  lines.forEach((q, i) => {
    const k = `${key}-${i}`;
    const hit = q.match(LIST_ITEM);
    if (hit) {
      const item = listItemOf(hit, q, k, ctx);
      if (!list || (item.depth === 0 && list.ordered !== item.ordered)) { close(); list = { ordered: item.ordered, roots: [], stack: [] }; }
      appendNestedItem(list, item);
      return;
    }
    if (list && indentOf(q) >= 2) {
      list.stack.at(-1).items.at(-1).kids.push(<br key={`b${i}`} />, <React.Fragment key={`l${i}`}>{inline(q.trim(), k, ctx)}</React.Fragment>);
      return;
    }
    close();
    parts.push(<p key={`p${i}`}>{inline(q, k, ctx)}</p>);
  });
  close();
  return parts;
}

function renderNestedList(group) {
  const Tag = group.ordered ? 'ol' : 'ul';
  const first = group.items[0];
  return <Tag key={`list-${first.key}`} start={group.ordered && first.number !== 1 ? first.number : undefined}>
    {group.items.map(item => <li key={item.key} className={item.task ? 'md-task-item' : undefined}>{item.kids.map(kid => kid.items ? renderNestedList(kid) : kid)}</li>)}
  </Tag>;
}

// 투표·사다리 블록(```ohabout-activity, core/activityRequest.mjs) 자리에 넣는 표지 줄. 본문의 다른 글과 겹치지 않게 NUL 글자로 감쌉니다.
const ACTIVITY_LINE = /^\u0000activity:(\d+)\u0000$/;

/**
 * 블록 자리에 보일 짧은 표시(안전망): 어느 경로로 본문에 블록이 남아도 JSON 코드 블록 그대로 보이지 않게 합니다.
 * 실제 카드 미리보기([올리기]·[수정])는 블록을 읽어 따로 그리는 곳(Message.jsx·AiChat.jsx·AiTaskCard.jsx)이 맡고,
 * 여기서는 "투표 제안 · 질문"처럼 무엇이 제안됐는지만 보입니다(쓰는 중인 블록은 종류만).
 */
export function activityChipText(block) {
  const proposal = activityProposalOf(block);
  const label = activityLabel(proposal?.kind || activityKindOf(block), tNow);
  const title = proposal ? (proposal.kind === 'poll' ? proposal.draft.question : proposal.draft.title) : '';
  return title ? `${label} · ${title}` : label;
}

/** 블록을 표지 줄로 바꾼 글과 블록 목록. 블록이 없으면 글을 그대로 돌려줍니다. */
function markActivities(src) {
  const blocks = activityBlocks(src);
  if (!blocks.length) return { src, blocks };
  let out = '';
  let last = 0;
  blocks.forEach((block, i) => {
    out += `${src.slice(last, block.start)}\u0000activity:${i}\u0000`;
    last = block.end;
  });
  return { src: out + src.slice(last), blocks };
}

/**
 * 글을 따로 그려도 똑같이 그려지는 덩어리로 나눕니다(쓰는 중인 긴 답에서 끝난 덩어리는 다시 해석하지 않게, PERF-w7).
 * 나누는 곳은 빈 줄뿐이고, 그 빈 줄이 전체를 한 번에 그릴 때도 모든 것을 닫는 곳일 때만 나눠요:
 * 코드 블록·접는 칸 안이 아니고, 다음 글 줄이 목록 항목이나 들여쓴 줄(목록이 이어질 수 있음)이 아니며, 다음 글 줄이 끝난 줄(뒤에 줄바꿈)일 때.
 * 돌려주는 것: [{ start(줄 번호, 글이 자라도 그대로), text }]. 붙이면 원래 글과 같아요(나눈 빈 줄만 빠짐).
 */
export function markdownChunks(src) {
  const lines = String(src || '').split('\n');
  const chunks = [];
  let start = 0;
  let code = false;
  let details = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (details > 0) {
      details += (line.match(/<details(\s[^>]*)?>/gi) || []).length - (line.match(/<\/details>/gi) || []).length;
      continue;
    }
    if (line.trim().startsWith('```')) { code = !code; continue; }
    if (code) continue;
    if (/^\s*<details(\s[^>]*)?>/i.test(line)) {
      details = (line.match(/<details(\s[^>]*)?>/gi) || []).length - (line.match(/<\/details>/gi) || []).length;
      continue;
    }
    if (line.trim() !== '' || i === start) continue;
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === '') j++;
    if (j >= lines.length - 1) continue; // 다음 글 줄이 없거나 아직 쓰는 중인 마지막 줄
    if (LIST_ITEM.test(lines[j]) || indentOf(lines[j]) >= 2) continue;
    chunks.push({ start, text: lines.slice(start, i).join('\n') });
    start = i + 1;
  }
  chunks.push({ start, text: lines.slice(start).join('\n') });
  return chunks;
}

// 덩어리 하나: 글·표시 방식이 같으면 다시 해석하지 않아요(memo). 언어가 바뀌면 다시 그려요(useT).
const MarkdownChunk = memo(function MarkdownChunk({ text, streaming, fade = null, names, me, onMention, source, conversation, includeAll, html }) {
  useT();
  const files = useContext(LocalFiles);
  const openImage = useContext(ImageOpener);
  const ctx = { names, me, onMention, mentionSource: source, files: files?.folder && files.open ? files : null, openImage, html };
  const lines = String(streaming ? trimOpenTail(text) : text).replace(/\r/g, '').split('\n');
  if (fade?.length) ctx.fade = { line: lines.length - 1, cuts: fade };
  return markdownBlocks(lines, { blocks: [] }, ctx, { names, me, onMention, conversation, includeAll, html });
});

// html: 짧은 꾸밈 태그(<kbd>·<sub> 등)를 요소로 그릴지. 내 에이전트의 답(AiParts 의 MemoMarkdown)에서만 켜요. 받은 채널 글의 태그는 글자 그대로.
// chunked: 글을 빈 줄 덩어리(markdownChunks)로 나눠 덩어리마다 따로 기억해 그려요. 결과 HTML 은 나누지 않을 때와 같아요(내 에이전트의 답에서만 켬).
// fade: 마지막 줄의 막 드러난 단어 자리([{ col, key }], lib/pacedReveal.js). 덩어리로 그릴 때 마지막 덩어리에만 넘겨요.
function MarkdownBody({ text, names, me, className = 'msg-body', streaming = false, onMention, conversation = false, includeAll = true, html = false, chunked = false, fade = null }) {
  useT(); // 언어가 바뀌면 다시 그려요(안쪽 함수는 core 의 t 를 써요)
  const files = useContext(LocalFiles);
  const openImage = useContext(ImageOpener);
  const source = useMemo(() => mentionSource(names, includeAll), [names, includeAll]);
  const ctx = { names, me, onMention, mentionSource:source, files: files?.folder && files.open ? files : null, openImage, html };
  const marked = markActivities(String(text || ''));
  if (chunked && !marked.blocks.length) {
    const chunks = markdownChunks(marked.src);
    return <div className={`${className} selectable`}>{chunks.map((c, i) => (
      <MarkdownChunk key={c.start} text={c.text} streaming={streaming && i === chunks.length - 1} fade={i === chunks.length - 1 ? fade : null} names={names} me={me} onMention={onMention} source={source} conversation={conversation} includeAll={includeAll} html={html} />
    ))}</div>;
  }
  const lines = String(streaming ? trimOpenTail(marked.src) : marked.src).replace(/\r/g, '').split('\n');
  return <div className={`${className} selectable`}>{markdownBlocks(lines, marked, ctx, { names, me, onMention, conversation, includeAll, html })}</div>;
}

// 줄들을 블록 요소 목록으로 그려요(MarkdownBody·MarkdownChunk 가 같이 씀).
function markdownBlocks(lines, marked, ctx, { names, me, onMention, conversation, includeAll, html }) {
  const out = [];
  let list = null; // { ordered, roots: [묶음], stack: [지금 열린 묶음들] } — 묶음은 { depth, ordered, items: [{ key, depth, indent, number, kids }] }
  let code = null;
  let quote = null;
  let para = null; // 이어지는 줄(줄바꿈만 한 글)은 한 문단으로 모읍니다. 빈 줄이 문단을 나눕니다.
  const flushPara = () => {
    if (!para) return;
    out.push(<p key={out.length}>{para.map((n, i) => (i ? <React.Fragment key={i}><br />{n}</React.Fragment> : n))}</p>);
    para = null;
  };
  const flush = () => {
    flushPara();
    // 들여쓴 항목은 부모 항목 안의 실제 하위 목록으로 그립니다(번호가 단계마다 따로 매겨지게).
    if (list) out.push(...list.roots.map(renderNestedList));
    if (quote) out.push(<blockquote key={out.length}>{quoteBlocks(quote, `q${out.length}`, ctx)}</blockquote>);
    list = null;
    quote = null;
  };
  let listGap = false;
  const continuationItem = indent => {
    if (!list || indent < 2) return null;
    while (list.stack.length > 1 && list.stack.at(-1).items.at(-1).indent >= indent) list.stack.pop();
    return list.stack.at(-1)?.items.at(-1);
  };
  const closeCode = () => {
    const block = <CodeBlock key={code.item ? `c${code.item.kids.length}` : out.length} code={code.join('\n')} lang={code.lang} />;
    if (code.item) code.item.kids.push(block);
    else out.push(block);
    code = null;
  };
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const activity = ACTIVITY_LINE.exec(line);
    if (activity) {
      const label = activityChipText(marked.blocks[Number(activity[1])]);
      // 다른 코드 블록 안에 든 블록이면 그 코드 안의 한 줄로만 둡니다.
      if (code) { code.push(`[${label}]`); continue; }
      flush();
      out.push(<div key={out.length} className="md-activity" role="note">{label}</div>);
      continue;
    }
    if (line.trim().startsWith('```')) {
      if (code) {
        closeCode();
      } else {
        // 목록 항목 아래 들여쓴 코드 블록은 그 항목 안에 둡니다.
        const item = continuationItem(indentOf(line));
        if (!item) flush();
        code = [];
        code.item = item;
        code.indent = item ? indentOf(line) : 0;
        code.lang = line.trim().slice(3).trim().split(/\s/)[0].slice(0, 20);
      }
      continue;
    }
    if (code) { code.push(code.indent ? line.replace(new RegExp(`^[ \\t]{0,${code.indent}}`), '') : line); continue; }
    // 접는 칸(<details><summary>제목</summary> … </details>): HTML 로 넣지 않고 같은 모양의 요소로 다시 만듭니다(안쪽은 다시 Markdown).
    if (/^\s*<details(\s[^>]*)?>/i.test(line)) {
      flush();
      const body = [];
      let depth = 0;
      let j = idx;
      for (; j < lines.length; j++) {
        depth += (lines[j].match(/<details(\s[^>]*)?>/gi) || []).length - (lines[j].match(/<\/details>/gi) || []).length;
        body.push(lines[j]);
        if (depth <= 0) break;
      }
      let inner = body.join('\n').replace(/^\s*<details[^>]*>/i, '').replace(/<\/details>\s*$/i, '');
      const sm = /<summary>([\s\S]*?)<\/summary>/i.exec(inner);
      if (sm) inner = inner.replace(sm[0], '');
      out.push(
        <details key={out.length} className="md-details">
          <summary>{inline(sm ? sm[1].replace(/\s+/g, ' ').trim() : tNow('chat.markdown.details'), `sum${idx}`, ctx)}</summary>
          <Markdown text={inner.replace(/^\n+/, '')} names={names} me={me} onMention={onMention} conversation={conversation} includeAll={includeAll} html={html} className="md-details-body" />
        </details>,
      );
      idx = j;
      continue;
    }
    if (/^\s*<br\s*\/?>\s*$/i.test(line)) { flushPara(); continue; }
    // 표: 머리줄 | 구분줄 | 내용줄
    if (isRow(line) && idx + 1 < lines.length && isDivider(lines[idx + 1])) {
      flush();
      const head = cells(line);
      const align = tableAlign(lines[idx + 1]);
      const at = (i) => (align[i] ? { textAlign: align[i] } : undefined);
      const rows = [];
      idx += 2;
      while (idx < lines.length && isRow(lines[idx])) rows.push(fitCells(cells(lines[idx++]), head.length));
      idx -= 1;
      out.push(
        <div className="md-table" key={out.length}>
          <table>
            <thead><tr>{head.map((c, i) => <th key={i} style={at(i)}>{inline(c, `th${idx}-${i}`, ctx)}</th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{head.map((_, ci) => <td key={ci} style={at(ci)}>{inline(r[ci] || '', `td${idx}-${ri}-${ci}`, ctx)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    const bq = line.match(/^\s*>\s?(.*)$/);
    if (bq) {
      if (!quote) { flush(); quote = []; }
      if (bq[1].trim()) quote.push(bq[1]);
      continue;
    }
    const hit = line.match(LIST_ITEM);
    if (hit) {
      const item = listItemOf(hit, line, idx, ctx);
      if (quote) flush();
      // 들여쓴 줄은 바로 위 항목 안의 하위 목록이 됩니다. 빈 줄로 떨어져 있어도 이어지는 항목은 같은 목록입니다.
      if (!list || (item.depth === 0 && list.ordered !== item.ordered)) {
        flush();
        list = { ordered: item.ordered, roots: [], stack: [] };
      }
      appendNestedItem(list, item);
      listGap = false;
      continue;
    }
    if (line.trim() === '') {
      // 목록 안의 빈 줄: 다음 글이 항목이거나 들여쓴 줄(항목에 딸린 글)이면 목록을 닫지 않습니다.
      if (list) {
        const next = lines.slice(idx + 1).find((l) => l.trim() !== '');
        if (next !== undefined && (LIST_ITEM.test(next) || indentOf(next) >= 2)) { listGap = true; continue; }
      }
      flush();
      continue;
    }
    // 항목 아래 들여쓴 줄은 그 항목에 붙입니다(빈 줄 뒤면 새 문단으로).
    if (list && indentOf(line) >= 2) {
      const it = continuationItem(indentOf(line));
      const body = <React.Fragment key={`l${idx}`}>{inline(line.trim(), idx, ctx)}</React.Fragment>;
      if (listGap) it.kids.push(<p key={`p${idx}`} className="li-more">{body}</p>);
      else it.kids.push(<br key={`b${idx}`} />, body);
      listGap = false;
      continue;
    }
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { flush(); out.push(<hr key={out.length} />); continue; }
    const h = line.match(conversation ? /^(#{1,6})\s+(.*)$/ : /^(#{1,4})\s+(.*)$/);
    if (h) {
      flush();
      const level = h[1].length;
      const content = inline(h[2], idx, ctx);
      out.push(conversation
        ? React.createElement(`h${level}`, { key: out.length }, content)
        : <p key={out.length}><b>{content}</b></p>);
      continue;
    }
    // 목록·인용·표가 끝난 뒤의 첫 줄이면 그것들을 먼저 닫고 새 문단을 엽니다.
    if (list || quote) flush();
    (para ||= []).push(<React.Fragment key={idx}>{ctx.fade?.line === idx ? fadedInline(line, 0, idx, ctx) : inline(line, idx, ctx)}</React.Fragment>);
  }
  if (code?.item) closeCode(); // 닫히지 않은 코드 블록(쓰는 중)도 항목 안에
  flush();
  if (code) closeCode();
  return out;
}

// 글·이름표·표시 방식이 같으면 다시 그리지 않아요(memo). 목록의 다른 글이 바뀌거나 입력칸에 글자를 칠 때 글마다 본문 전체를
// 다시 나누던 일을 막아요. 언어(useT)·열 파일·그림 열기(context)가 바뀌면 그대로 다시 그려요.
export const Markdown = memo(MarkdownBody);
