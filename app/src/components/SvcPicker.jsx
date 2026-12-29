import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, LoadFail, LoadingText } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';

// 봇이 볼 저장소·프로젝트 고르기(GitHub·GitLab·Jira 가 같은 부품). 찾기 칸 → 고른 것(알약) → 한 줄에 하나인 목록.
// 고른 것은 찾는 말을 바꿔도 위에 남아 있어요. 목록은 안에서만 굴러가고, 차례는 열 때 고른 것 → 받은 차례(최근에 바뀐 것)로 정해 누르는 동안 줄이 움직이지 않아요.

const PILLS = 3; // 알약으로 보일 수(한 줄에 들어가게). 나머지는 "외 n개"
const TAIL = 14; // 긴 이름에서 늘 보이는 끝 글자 수(앞이 같은 이름끼리 가릴 수 있게)

/** 저장소 이름: 앞의 회사는 회색, 저장소는 진하게. 길면 가운데가 줄어요 */
export function RepoName({ id }) {
  const at = id.lastIndexOf('/');
  const org = at < 0 ? '' : id.slice(0, at + 1);
  const name = at < 0 ? id : id.slice(at + 1);
  const cut = name.length > TAIL + 6 ? name.length - TAIL : name.length;
  return <span className="svc-repo" title={id}><span className="svc-repo-a"><i>{org}</i>{name.slice(0, cut)}</span>{cut < name.length ? <span className="svc-repo-b">{name.slice(cut)}</span> : null}</span>;
}

/** 목록에 보일 줄: 열 때 고른 것이 먼저. 찾는 말이 없을 때는 목록에 없는 고른 것도 보여요(더는 볼 수 없는 저장소도 뺄 수 있게) */
export function pickRows(items, first, { word = '', remote = false, full = false } = {}) {
  const list = (items || []).filter((x) => remote || !word || `${x.name || ''} ${x.id} ${x.key || ''}`.toLowerCase().includes(word));
  const has = new Set((items || []).map((x) => x.id));
  const missing = word ? [] : [...first].filter((id) => !has.has(id)).map((id) => ({ id, ...(full ? { lost: true } : {}) }));
  return [...missing, ...list.filter((x) => first.has(x.id)), ...list.filter((x) => !first.has(x.id))];
}

/**
 * items: null(읽는 중) | [{ id, name?, key?, open? }](id 는 저장하는 값, name 은 보이는 이름) · chosen: id 목록
 * onQuery: 서버에서 찾는 서비스(GitLab·Jira). 없으면 items 가 볼 수 있는 것 전부예요 · more: 다 보여 주지 못해 찾아야 함
 * error·onRetry: 목록을 읽지 못함 · empty: 찾는 것이 없을 때 이어서 할 일
 */
export default function SvcPicker({ items, chosen, onChange, onQuery = null, more = false, error = '', onRetry = null, unit = 'repo', empty = null }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const box = useRef(null);
  const list = useRef(null);
  const [first] = useState(() => new Set(chosen));
  useEffect(() => { box.current?.focus(); }, []);
  const seen = useRef(new Map());
  for (const x of items || []) seen.current.set(x.id, x);
  const word = q.trim().toLowerCase();
  const remote = !!onQuery;
  const shown = useMemo(() => pickRows(items, first, { word, remote, full: !remote }), [items, word, first, remote]);
  const type = (v) => { setQ(v); onQuery?.(v.trim()); };
  const toggle = (id) => onChange(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  const nameOf = (id) => seen.current.get(id)?.name || id.slice(id.lastIndexOf('/') + 1);
  // ↑·↓: 찾기 칸과 줄 사이를 옮겨 다녀요
  const keys = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...(list.current?.querySelectorAll('[role="checkbox"]') || [])];
    const at = rows.indexOf(document.activeElement);
    const to = at < 0 ? (e.key === 'ArrowDown' ? rows[0] : null) : at === 0 && e.key === 'ArrowUp' ? box.current : rows[at + (e.key === 'ArrowDown' ? 1 : -1)];
    if (!to) return;
    e.preventDefault();
    to.focus();
  };
  const none = word ? t(`bots.svcWiz.none.${unit}`, { q: q.trim() }) : t(`bots.svcWiz.zero.${unit}`);
  return (
    <div className="svc-pick" onKeyDown={keys}>
      <div className="svc-pick-q"><Icon.Search size={15} /><input ref={box} className="input" type="search" value={q} data-scratch="" placeholder={t(`bots.svcWiz.find.${unit}`)} aria-label={t(`bots.svcWiz.find.${unit}`)} onChange={(e) => type(e.target.value)} /></div>
      {chosen.length ? (
        <div className="svc-pick-on">
          {chosen.slice(0, PILLS).map((id) => <span key={id} className="svc-pill" title={id}><b>{nameOf(id)}</b><button type="button" aria-label={t('bots.svcWiz.unpick', { name: nameOf(id) })} onClick={() => toggle(id)}><Icon.Close size={11} /></button></span>)}
          {chosen.length > PILLS ? <span className="svc-pill more">{t('bots.svcWiz.more', { n: chosen.length - PILLS })}</span> : null}
        </div>
      ) : null}
      <div ref={list} className="svc-pick-list" role="group" aria-label={t(`bots.svcWiz.find.${unit}`)}>
        {error ? <LoadFail text={error} onRetry={onRetry} />
          : items === null ? <p className="svc-pick-none" role="status"><LoadingText text={t('common.loading')} /></p>
            : !shown.length ? <div className="svc-pick-none"><p>{none}</p>{empty}</div>
              : (
                <>
                  {shown.map((x) => {
                    const on = chosen.includes(x.id);
                    const tail = x.lost ? t('bots.svcWiz.lost') : x.key || (x.open ? t('bots.svcGh.public') : '');
                    return (
                      <button key={x.id} type="button" role="checkbox" aria-checked={on} className={`svc-pick-row${on ? ' on' : ''}`} onClick={() => toggle(x.id)}>
                        <span className="svc-pick-box" aria-hidden="true">{on ? <Icon.Check size={12} /> : null}</span>
                        {x.name ? <span className="svc-repo" title={x.name}><span className="svc-repo-a">{x.name}</span></span> : <RepoName id={x.id} />}
                        {tail ? <small className={x.lost ? 'bad' : undefined}>{tail}</small> : null}
                      </button>
                    );
                  })}
                  {more ? <p className="svc-pick-more">{t('bots.svcWiz.moreHere')}</p> : null}
                </>
              )}
      </div>
    </div>
  );
}
