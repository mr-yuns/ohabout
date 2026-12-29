import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from './PullRefresh.jsx';
import LoadingText from './LoadingText.jsx';
import { Avatar, FailRow, LoadFail } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { failWhy, failure } from '../lib/failure.js';
import './reports.css';

function useUserBlocks(api) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const seq = useRef(0); // 늦게 온 응답이 새 응답을 덮지 않게
  // 당겨서 새로 고침용: 실패하면 거부해 PullRefresh 가 알리게 하고, 보이던 목록은 그대로 둡니다.
  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    const out = await api('GET', '/api/me/blocks');
    if (mine !== seq.current) return;
    setError('');
    setItems(out.items);
  }, [api]);
  // 처음 읽기와 실패 줄의 ↻: 실패하면 그 자리에 알려요. 다시 읽는 동안 실패 줄은 그대로 두고, 읽고 나면 바꿔요.
  const reload = useCallback(async () => {
    const read = refresh();
    const mine = seq.current;
    try { await read; } catch (e) { if (mine === seq.current) setError(failure(e, 'misc.block.listFail')); }
  }, [refresh]);
  useEffect(() => { void reload(); return () => { seq.current += 1; }; }, [reload]);
  return { items, setItems, error, reload, refresh };
}

// Ask: 묻는 자리를 화면이 정할 때(폰 프로필의 아래 시트). 없으면 단추 자리에서 펼쳐 물어요.
function BlockButton({ person, blocked, api, onChanged, Ask = null }) {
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
  const close = () => { setConfirm(false); setError(''); };
  const text = blocked ? t('misc.block.askUnblock', { name: person.name }) : t('misc.block.askBlock', { name: person.name });
  const open = <button type="button" className={blocked ? 'btn' : 'btn text danger-text'} onClick={() => setConfirm(true)}>{action}</button>;
  if (Ask) return <>{open}<Ask open={confirm} text={text} error={error} action={action} danger={!blocked} onConfirm={apply} onClose={close} /></>;
  if (!confirm) return open;
  return (
    <div className="block-confirm" aria-busy={busy}>
      <p>{text}</p>
      {error && <p className="report-error" role="alert">{error}</p>}
      <button type="button" className="btn" disabled={busy} onClick={close}>{t('common.cancel')}</button>
      <button type="button" className={blocked ? 'btn primary' : 'btn danger'} disabled={busy} onClick={apply}>{action}</button>
    </div>
  );
}

// Retry: 실패 한 줄 부품(기본 Mac FailRow). 폰 프로필은 폰의 FailRow 를 넘겨요(같은 모양, 폰 크기).
export function ProfileBlockAction({ person, api, Retry = FailRow, Ask = null }) {
  const { t } = useT();
  const { items, setItems, error, reload } = useUserBlocks(api);
  // 차단 상태를 못 읽음: 앱이 먼저 조용히 다시 읽어 보고, 그래도 안 되면 한 줄(줄 전체가 다시 확인). 이름은 Mac 프로필 메뉴의 [차단 상태 다시 확인]과 같아요.
  if (error) return <Retry later text={t('misc.block.checkFail')} label={t('misc.block.recheck')} onRetry={reload} />;
  if (!items) return null;
  const blocked = items.some((item) => item.userId === person.userId);
  return <BlockButton person={person} blocked={blocked} api={api} Ask={Ask}
    onChanged={(saved) => setItems((prior) => saved ? [...prior, saved] : prior.filter((item) => item.userId !== person.userId))} />;
}

/**
 * 다이렉트 메시지를 주고받을 수 없을 때 입력칸 자리의 글(Mac·폰). 내가 차단한 사람이면 그렇게 말하고 여기서 바로 풀 수 있어요.
 * 상대가 나를 차단했거나 확인하지 못했으면 까닭을 가리지 않는 지금 글(fallback) 그대로예요. initial: 아는 값(시험에서 그릴 때)
 */
export function DmBlocked({ dm, title = '', api, fallback, className = 'hint', initial = false }) {
  const { t } = useT();
  const [mine, setMine] = useState(initial);
  const id = dm?.userId;
  useEffect(() => {
    let alive = true;
    if (id) api('GET', '/api/me/blocks').then((out) => { if (alive) setMine(!!out.items?.some((x) => x.userId === id)); }, () => {});
    return () => { alive = false; };
  }, [api, id]);
  if (!mine || !id) return <p className={className} role="status">{fallback}</p>;
  return (
    <div className={`${className} dm-blocked`} role="status">
      <p>{t('misc.block.dmByMe')}</p>
      <BlockButton person={{ userId: id, name: dm.name || title }} blocked api={api} onChanged={(saved) => { if (!saved) setMine(false); }} />
    </div>
  );
}

export function BlockedUsers({ api }) {
  return <BlockedList api={api} {...useUserBlocks(api)} />;
}

// 자료를 받아 그리는 부분(시험에서 자료를 채워 그릴 수 있게 따로 둠)
export function BlockedList({ api, items, setItems, error, reload, refresh }) {
  const { t } = useT();
  // 목록 새로 고침은 위로 당겨서. 읽지 못했을 때 보일 목록이 없으면 가운데 한 번(폰 차단한 사용자와 같음), 있으면 그 아래에 한 줄.
  const pull = usePullRefresh(refresh);
  return (
    <section className="reports-wrap" aria-label={t('misc.block.aria')}>
      <PullRefresh pull={pull} />
      <div className="reports-list">
        {!items && !error ? <p role="status"><LoadingText /></p> : null}
        {items && !items.length && !error ? <p className="list-empty">{t('misc.block.empty')}</p> : null}
        {items?.map((person) => (
          <article className="report-card block-card" key={person.userId}>
            <div className="rep-head"><Avatar id={person.userId} name={person.name} /><div className="rep-lt"><strong>{person.name}</strong></div></div>
            <BlockButton person={person} blocked api={api} onChanged={() => setItems((prior) => prior.filter((item) => item.userId !== person.userId))} />
          </article>
        ))}
        {!error ? null : items?.length ? <FailRow later onRetry={reload} /> : <LoadFail error={error} why={failWhy(t, error)} onRetry={reload} />}
      </div>
    </section>
  );
}
