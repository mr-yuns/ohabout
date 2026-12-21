import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from './PullRefresh.jsx';
import LoadingText from './LoadingText.jsx';
import { Avatar, FailRetry } from '../ui.jsx';
import { useScreenFail } from '../lib/appNotice.js';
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
  // 차단은 빨간 글자 단추(MX-027: 빨간 바탕 전체 폭이라 가장 눈에 띄는 단추였음)
  if (!confirm) return (
    <button type="button" className={blocked ? 'btn' : 'btn text danger-text'} onClick={() => setConfirm(true)}>{action}</button>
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

// Retry: 실패 글 + 바로 오른쪽 ↻ 부품(기본 Mac FailRetry). 폰 프로필은 폰의 FailRetry 를 넘겨요(같은 모양, 폰 크기).
export function ProfileBlockAction({ person, api, Retry = FailRetry }) {
  const { t } = useT();
  const { items, setItems, error, reload } = useUserBlocks(api);
  // 차단 상태를 못 읽음(기준 B): 중립 실패 글 + 바로 오른쪽 ↻. ↻ 이름은 Mac 프로필 메뉴의 [차단 상태 다시 확인]과 같아요.
  if (error) return <p className="hint" role="alert"><Retry text={t('misc.block.checkFail')} label={t('misc.block.recheck')} onClick={reload} /></p>;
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
  // 목록 새로 고침은 위로 당겨서. 처음 읽기에 실패해 보일 목록이 없으면(기준 A, 폰 차단한 사용자와 같음) 까닭과 ↻ 는 앱 맨 위 안내 띠, 목록 자리는 중립 한 줄.
  const pull = usePullRefresh(refresh);
  const screenFail = !!error && !items?.length;
  useScreenFail(screenFail ? failureText(t, error) : '', reload);
  return (
    <section className="reports-wrap" aria-label={t('misc.block.aria')}>
      <PullRefresh pull={pull} />
      <div className="reports-list">
        {screenFail ? <p className="hint">{t('misc.notice.notLoaded')}</p> : error ? <p className="report-error" role="alert">{failureText(t, error)}</p> : null}
        {!items && !error ? <p role="status"><LoadingText /></p> : null}
        {items && !items.length && !error ? <p className="list-empty">{t('misc.block.empty')}<span>{t('misc.block.emptyHint')}</span></p> : null}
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
