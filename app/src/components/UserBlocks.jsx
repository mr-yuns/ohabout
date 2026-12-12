import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from './PullRefresh.jsx';
import LoadingText from './LoadingText.jsx';
import { Avatar } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { failure, failureText } from '../lib/failure.js';
import './reports.css';

function useUserBlocks(api) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [load, setLoad] = useState(0);
  const seq = useRef(0); // 늦게 온 응답이 새 응답을 덮지 않게
  useEffect(() => {
    const mine = ++seq.current;
    setError('');
    api('GET', '/api/me/blocks').then((out) => { if (mine === seq.current) setItems(out.items); })
      .catch((e) => { if (mine === seq.current) setError(failure(e, 'misc.block.listFail')); });
    return () => { seq.current += 1; };
  }, [api, load]);
  // 당겨서 새로 고침용: 실패하면 거부해 PullRefresh 가 알리게 하고, 보이던 목록은 그대로 둡니다.
  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    const out = await api('GET', '/api/me/blocks');
    if (mine !== seq.current) return;
    setError('');
    setItems(out.items);
  }, [api]);
  return { items, setItems, error, reload: () => setLoad((previous) => previous + 1), refresh };
}

function BlockButton({ person, blocked, api, onChanged }) {
  const { t } = useT();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const action = blocked ? t('misc.block.unblock') : t('misc.block.block');
  const apply = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api(blocked ? 'DELETE' : 'PUT', `/api/me/blocks/${person.userId}`);
      onChanged(result.blocked ? { ...person, createdAt: result.createdAt } : null);
      setConfirm(false);
    } catch (e) {
      setError(e.message || t('misc.block.changeFail'));
    } finally {
      setBusy(false);
    }
  };
  if (!confirm) return (
    <button type="button" className={blocked ? 'btn' : 'btn text danger-text'} onClick={() => setConfirm(true)}>{action}</button>{/* 차단은 빨간 글자 단추(MX-027: 빨간 바탕 전체 폭이라 가장 눈에 띄는 단추였음) */}
  );
  return (
    <div className="block-confirm" aria-busy={busy}>
      <p>{blocked ? t('misc.block.askUnblock', { name: person.name }) : t('misc.block.askBlock', { name: person.name })}</p>
      {error && <p className="report-error" role="alert">{error}</p>}
      <button type="button" className="btn" disabled={busy} onClick={() => { setConfirm(false); setError(''); }}>{t('common.cancel')}</button>
      <button type="button" className={blocked ? 'btn primary' : 'btn danger'} disabled={busy} onClick={apply}>{action}</button>
    </div>
  );
}

export function ProfileBlockAction({ person, api }) {
  const { t } = useT();
  const { items, setItems, error, reload } = useUserBlocks(api);
  if (error) return <button type="button" className="btn" onClick={reload}>{t('misc.block.recheck')}</button>;
  if (!items) return null;
  const blocked = items.some((item) => item.userId === person.userId);
  return <BlockButton person={person} blocked={blocked} api={api}
    onChanged={(saved) => setItems((prior) => saved ? [...prior, saved] : prior.filter((item) => item.userId !== person.userId))} />;
}

export function BlockedUsers({ api }) {
  return <BlockedList api={api} {...useUserBlocks(api)} />;
}

// 자료를 받아 그리는 부분(시험에서 자료를 채워 그릴 수 있게 따로 둠)
export function BlockedList({ api, items, setItems, error, reload, refresh }) {
  const { t } = useT();
  // 목록 새로 고침은 위로 당겨서. 처음 읽기에 실패했을 때의 [다시 불러오기]는 실패한 것 다시 시도라 그대로 둡니다.
  const pull = usePullRefresh(refresh, { failText: t('misc.block.pullFail') });
  return (
    <section className="reports-wrap" aria-label={t('misc.block.aria')}>
      <PullRefresh pull={pull} />
      <div className="reports-list">
        {error ? <><p className="report-error" role="alert">{failureText(t, error)}</p><button type="button" className="btn" onClick={reload}>{t('misc.block.reload')}</button></> : null}
        {!items && !error ? <p role="status"><LoadingText /></p> : null}
        {items && !items.length ? <p className="list-empty">{t('misc.block.empty')}<span>{t('misc.block.emptyHint')}</span></p> : null}
        {items?.map((person) => (
          <article className="report-card block-card" key={person.userId}>
            <div className="rep-head"><Avatar id={person.userId} name={person.name} /><div className="rep-lt"><strong>{person.name}</strong><small>{t('misc.block.hiding')}</small></div></div>
            <BlockButton person={person} blocked api={api} onChanged={() => setItems((prior) => prior.filter((item) => item.userId !== person.userId))} />
          </article>
        ))}
      </div>
    </section>
  );
}
