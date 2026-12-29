import React, { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { diffRows } from '../lib/aiParts.js';
import { FOLD_LINES } from '../lib/approvalView.js';
import { num } from '../lib/format.js';
import { Markdown } from '../lib/markdown.jsx';

// 승인 카드의 내용(Mac 승인 칸·가운데 창, 폰 카드·시트가 함께 씀): 명령, 빨강·초록 비교, 새 파일 글, "이름 · 값" 줄.
// 처음엔 여섯 줄만 보이고 더 있으면 "18줄 모두 보기"로 펼쳐요. 가려진 줄에 위험한 명령이 있으면 그 줄은 접은 채로도 보여요.

/**
 * 내용을 어떻게 보일지. Mac 은 여섯 줄에서 접고 그 자리에서 펼쳐요.
 *  · { openAll, onHide }        Mac: 지금 접혀 가려진 칸이 있으면 onHide(1), openAll 이 바뀌면 모두 펼쳐요(다시 접으면 또 가려진 것)
 *  · { full: true }            시트: 접지 않고 끝까지 보여요(시트가 굴러가요)
 *  · { lines, onMore, onHide } 카드: lines 줄까지만 보이고 "외 2줄 · 모두 보기"가 시트를 열어요. 가려진 것이 있으면 onHide(true)
 */
export const AskView = createContext(null);
/** 에이전트가 적은 짧은 설명(approvalView 의 said): 물음 아래, 앱의 경고와 다른 문단에 이름을 붙여요. 긴 것은 같은 이름의 줄로 내려가요 */
export function AgentSaid({ text, className = 'pm-why' }) {
  const { t } = useT();
  return text ? <p className={`${className} pm-agent`}><b>{t('ai.permit.field.said')}</b>{` ${text}`}</p> : null;
}
function useHides(view, hidden) {
  const report = view?.onHide;
  useLayoutEffect(() => { if (!report || !hidden) return undefined; report(1); return () => report(-1); }, [report, hidden]);
}
/** 그 자리에서 펼치는 칸 */
function useOpened(all) {
  const [open, set] = useState(false);
  useLayoutEffect(() => { if (all) set(true); }, [all]);
  return [open, () => set((x) => !x)];
}
/** 잘린 것이 있는지 재고, 칸 크기가 바뀔 때마다(창 폭·폰 돌리기) 다시 재요 */
function useOver(ref, first, open, content, isOver) {
  const [over, setOver] = useState(first);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return undefined;
    const measure = () => setOver(isOver(el));
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [open, content]); // eslint-disable-line react-hooks/exhaustive-deps
  return over;
}
const clipped = (el) => el.scrollHeight > el.clientHeight + 2;
const anyClipped = (el) => [...el.querySelectorAll('dd')].some(clipped);

/** 넘치는지 재서 [모두 보기]를 두는 접기 상자. lines: 알고 있는 줄 수(없으면 "모두 보기") */
function Folding({ lines = 0, tail = null, tailLines = 0, className = '', children }) {
  const { t } = useT();
  const view = useContext(AskView);
  const brief = view?.lines ? view : null;
  const fold = brief?.lines || FOLD_LINES;
  const ref = useRef(null);
  const [opened, toggle] = useOpened(view?.openAll);
  const open = opened || !!view?.full;
  const over = useOver(ref, !view?.full && lines > fold, open, children, clipped);
  useHides(view, over && !open);
  return (
    <div className={`pm-box ${className}`}>
      <div ref={ref} className={`pm-code selectable${open ? ' open' : ''}`} tabIndex={open ? 0 : undefined}>{children}</div>
      {over && !open ? tail : null}
      {over && brief ? <button type="button" className="pm-fold" onClick={brief.onMore}>{lines > fold ? t('ai.permit.briefMore', { n: lines - fold - tailLines }) : t('ai.permit.showAll')}<Icon.Chevron size={12} /></button>
        : over && !view?.full ? <button type="button" className="pm-fold" aria-expanded={open} onClick={toggle}>{open ? t('ai.permit.less') : lines > FOLD_LINES ? t('ai.permit.showLines', { n: lines }) : t('ai.permit.showAll')}<Icon.Chevron open={open} size={12} /></button> : null}
    </div>
  );
}

/** 다른 사람이 쓴 글 그대로(봇을 부른 사람). 길면 다른 칸처럼 접어요 */
export const SaidText = ({ text }) => <Folding lines={text.split('\n').length} className="note">{text}</Folding>;

/** 위험한 낱말만 굵게 */
export function Marked({ text, from = 0, ranges }) {
  const out = [];
  let at = 0;
  for (const [a, b] of ranges) {
    const s = Math.max(0, a - from);
    const e = Math.min(text.length, b - from);
    if (e <= 0 || s >= text.length) continue;
    out.push(text.slice(at, s), <b key={s} className="pm-risk">{text.slice(s, e)}</b>);
    at = e;
  }
  out.push(text.slice(at));
  return out;
}
function Command({ text, danger }) {
  const { t } = useT();
  const fold = useContext(AskView)?.lines || FOLD_LINES;
  const lines = text.split('\n');
  let at = 0;
  const hidden = lines.map((l, i) => { const from = at; at += l.length + 1; return { n: i + 1, l, from }; })
    .filter((x) => x.n > fold && danger.some(([a, b]) => a < x.from + x.l.length && b > x.from)).slice(0, 2);
  const tail = hidden.length ? hidden.map((x) => <div key={x.n} className="pm-code pm-hidden"><small>{t('ai.permit.hiddenLine', { n: x.n })}</small><span><Marked text={x.l} from={x.from} ranges={danger} /></span></div>) : null;
  return <Folding lines={lines.length} tail={tail} tailLines={hidden.length} className="cmd"><Marked text={text} ranges={danger} /></Folding>;
}

function DiffFile({ f }) {
  const { rows } = diffRows(f.text);
  const shown = rows[0]?.kind === 'hunk' && !rows[0].text ? rows.slice(1) : rows;
  return (
      <Folding lines={shown.length} className="diff">
        {shown.map((r, i) => (r.kind === 'hunk' ? <div key={i} className="pm-hunk"><span aria-hidden="true">⋯</span>{r.text ? ` ${r.text}` : null}</div>
          : <div key={i} className={`pm-row ${r.kind}`}><span className="pm-mark" aria-hidden="true">{r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ''}</span><span>{r.text || '\u200b'}</span></div>))}
      </Folding>
  );
}
/** 파일 하나: 머리 줄(자리 · 무엇을 하는지 · 바뀐 줄 수) 아래에 바뀌는 줄이나 쓸 글 */
function FileBox({ f, many }) {
  const { t } = useT();
  const tags = [f.change === 'add' || (many && (f.change === 'delete' || f.change === 'move')) ? t(`ai.permit.change.${f.change}`) : '', f.all ? t('ai.permit.change.all') : ''].filter(Boolean);
  return (
    <div className="pm-file">
      {f.path || tags.length ? <div className="pm-file-head"><span>{f.show || f.path}{f.to ? ` → ${f.to}` : ''}</span>{tags.map((x) => <em key={x} className={`pm-tag${f.change === 'delete' ? ' del' : ''}`}>{x}</em>)}{f.diff ? <Count {...f} /> : <Count added={f.lines} />}</div> : null}
      {f.say ? <p className="pm-run pm-say">{t(`ai.permit.say.${f.say}`)}</p> : null}
      {!f.text || f.say === 'spaces' ? null : f.diff ? <DiffFile f={f} /> : <Folding lines={f.lines} className="cmd">{f.text}</Folding>}
    </div>
  );
}
function Count({ added = 0, removed = 0 }) {
  if (!added && !removed) return null;
  return <span className="pm-count">{added > 0 && <b className="add">+{num(added)}</b>}{removed > 0 && <b className="del">−{num(removed)}</b>}</span>;
}

const BRIEF_FILES = 2;
/** 여러 파일: 카드에서는 앞의 둘만 보이고 나머지는 몇 개인지 알려요 */
function Files({ files, children }) {
  const { t } = useT();
  const view = useContext(AskView);
  const rest = view?.lines ? Math.max(0, files.length - BRIEF_FILES) : 0;
  useHides(view, rest > 0);
  return <div className="pm-files">{files.slice(0, rest ? BRIEF_FILES : files.length).map(children)}{rest ? <button type="button" className="pm-fold alone" onClick={view.onMore}>{t('ai.permit.briefFiles', { n: rest })}<Icon.Chevron size={12} /></button> : null}</div>;
}
/** 여러 동작의 첫 동작만(그 아래 들여 쓴 설명까지). 두 줄에서 자르면 다 보이는 설명 끝에 "…"가 붙어요 */
const firstStep = (text) => text.split(/\n(?! )/, 1)[0];
/** 여러 동작을 줄마다: 길어서 넘어간 줄은 들여 써서, 값이나 설명의 글이 다음 동작의 번호 자리에 서지 않아요 */
const Steps = ({ text }) => <span className="pm-lines">{text.split('\n').map((line, i) => <span key={i}>{line}</span>)}</span>;
/** "이름 · 값" 줄: 카드에서는 값마다 두 줄까지, 넷까지. 여러 동작(steps)은 폰 카드에서 첫 동작만, Mac 에서는 카드 높이가 되는 만큼(permit.css) */
const BRIEF_FIELDS = 4;
function Fields({ fields, steps = -1, className = '' }) {
  const { t } = useT();
  const view = useContext(AskView);
  const brief = !!view?.lines;
  const ref = useRef(null);
  const [opened, toggle] = useOpened(view?.openAll);
  const open = opened || !!view?.full;
  const over = useOver(ref, false, open, fields, anyClipped);
  const cut = brief && steps >= 0 && firstStep(fields[steps][1]) !== fields[steps][1];
  const rest = brief ? Math.max(0, fields.length - BRIEF_FIELDS) : 0;
  useHides(view, !open && (over || rest > 0));
  useHides(view, cut); // 첫 동작에서 끊은 뒤쪽
  return (
    <>
      <dl ref={ref} className={`pm-fields${brief ? ' brief' : open ? ' open' : ''}${className}`}>{(rest ? fields.slice(0, BRIEF_FIELDS) : fields).map(([k, x, risk = []], i) => <div key={`${k}:${i}`}><dt>{k}</dt><dd className={`selectable${i === steps ? ' pm-steps' : ''}`}>{i === steps ? <Steps text={cut ? firstStep(x) : x} /> : risk.length ? <Marked text={x} ranges={risk} /> : x}</dd></div>)}</dl>
      {brief && (over || cut || rest) ? <button type="button" className={`pm-fold alone${className}`} onClick={view.onMore}>{rest ? t('ai.permit.briefMore', { n: rest }) : t('ai.permit.showAll')}<Icon.Chevron size={12} /></button>
        : over && !view?.full ? <button type="button" className={`pm-fold alone${className}`} aria-expanded={open} onClick={toggle}>{t(open ? 'ai.permit.less' : 'ai.permit.showAll')}<Icon.Chevron open={open} size={12} /></button> : null}
    </>
  );
}

/** 서비스 봇 확인에서 에이전트가 적은 까닭(text: oneBlock 을 거친 글). 값 줄과 같은 모양이라 여러 줄이어도 이름표에 딸린 한 칸이고, 길면 접혀서 다른 내용처럼 [끝까지 보기]가 먼저예요 */
export function AgentWhy({ text }) {
  const { t } = useT();
  const fields = useMemo(() => [[t('bots.svcChat.agentWrote'), text]], [t, text]);
  return text ? <Fields fields={fields} className=" pm-agent-why" /> : null;
}

const NO_NAMES = [];
/** 내용 칸. v: approvalView() 의 결과. 있는 칸을 모두 그려요: 하나만 골라 그리면 함께 온 다른 것이 말없이 가려져요. */
export default function AskBody({ v }) {
  const { t } = useT();
  const view = useContext(AskView);
  // 보이지 않는 글자가 있으면 한눈에 읽었다고 볼 수 없어, 가려진 것과 같이 세요([끝까지 보기]를 눌러야 승인)
  useHides(view, v.unseen && !view?.openAll);
  return <>
    {v.unseen ? <p className="pm-warn">{t('ai.permit.unseen')}</p> : null}
    {v.note ? <Folding lines={v.note.split('\n').length} className={v.prose ? 'note prose' : 'note'}>{v.prose ? <Markdown exact text={v.note} names={NO_NAMES} /> : v.note}</Folding> : null}
    {v.unsandboxed ? <p className="pm-warn">{t('ai.permit.run.unsandboxed')}</p> : null}
    {v.command ? <Command text={v.command} danger={v.danger} /> : null}
    {v.options.length ? <p className="pm-run">{v.options.join(' · ')}</p> : null}
    {v.files.length ? <Files files={v.files}>{(f, i) => <FileBox key={`${f.path}:${i}`} f={f} many={v.files.length > 1} />}</Files> : null}
    {v.unsure ? <p className="pm-run">{t('ai.permit.say.unsure')}</p> : null}
    {v.fields.length ? <Fields fields={v.fields} steps={v.rows.findIndex((x) => x.tag === 'steps')} /> : null}
  </>;
}
