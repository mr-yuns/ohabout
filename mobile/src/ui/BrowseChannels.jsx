// 채널 둘러보기(Mac 의 "채널 둘러보기" 창과 같은 요청·같은 말): 고른 워크스페이스의 공개 채널 가운데 아직 참여하지 않은 것을 보여 줘요.
// [참여]를 누르면 바로 구성원이 되고 그 줄이 [열기]로 바뀌어요. 메시지는 구성원이 승인하면 보여요(그 사이 입력칸은 기다리는 중으로 보임).
// 비공개 채널은 서버가 주지 않아요(초대로만 들어옴).
import React, { useCallback, useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Avatar, Busy, Empty, ErrorState, Header, Skeleton, errorText, haptic, usePull } from './parts.jsx';
import { SearchField } from './tabParts.jsx';
import { pickerSpaceId } from './workspace.js';
import './conversations.css';
import './roomDetails.css';

export default function BrowseChannels({ c }) {
  const { t } = useT();
  const { room, spaces = [], toast } = c;
  const [spaceId, setSpaceId] = useState(pickerSpaceId(c.space, spaces));
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [joined, setJoined] = useState([]);
  useEffect(() => {
    if (!spaceId) return undefined;
    let alive = true;
    setResult(null);
    room.api('GET', `/api/spaces/${spaceId}/public-rooms`)
      // 이 경로가 없는 예전 서버(404 not_found)면 "없는 경로예요" 대신 서버가 올라가면 쓸 수 있다고 알려요(다시 시도해도 같아서 단추 없음).
      .then((r) => alive && setResult({ rooms: r.rooms || [] }), (e) => alive && setResult(e?.code === 'not_found' ? { old: true } : { error: errorText(e, t('room.browse.loadFailed')) }));
    return () => { alive = false; };
  }, [room, spaceId, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  // 당겨서 다시 읽기(U-095): 보이던 목록은 그대로 두고, 실패는 당기기 실패 줄로(던져요)
  const pullList = useCallback(async () => {
    if (!spaceId) return;
    const r = await room.api('GET', `/api/spaces/${spaceId}/public-rooms`);
    setResult({ rooms: r.rooms || [] });
  }, [room, spaceId]);
  const pull = usePull(pullList);
  const needle = query.trim().toLowerCase();
  const list = (result?.rooms || []).filter((r) => !needle || `${r.title} ${r.description || ''}`.toLowerCase().includes(needle));
  const join = async (r) => {
    try {
      await room.api('POST', `/api/rooms/${r.id}/join-public`, {});
      haptic('ok');
      setJoined((ids) => [...ids, r.id]);
      void c.refreshAll();
    } catch (e) { toast(errorText(e), 'bad'); }
  };
  return (
    <div className="screen">
      <Header title={t('room.browse.title')} onBack={c.back} />
      <div className="scroll list-scroll browse-channels" {...pull.bind}>
        {pull.indicator}
        <p className="field-hint browse-desc">{t('room.browse.desc')}</p>
        {spaces.length > 1 ? (
          <label className="field browse-space">
            <span className="field-label">{t('room.browse.workspace')}</span>
            <select value={spaceId ?? ''} onChange={(e) => setSpaceId(Number(e.target.value))}>
              {spaces.map((s) => <option key={s.id} value={s.id}>{s.isDefault ? t('nav.allWorkspaces') : s.name}</option>)}
            </select>
          </label>
        ) : null}
        <SearchField value={query} onChange={setQuery} placeholder={t('room.browse.searchPh')} />
        {result?.old ? <Empty icon="Globe" title={t('room.browse.serverOld')} /> : null}
        {result?.error && !pull.error ? <ErrorState text={result.error} onRetry={() => setAttempt((n) => n + 1)} hint={t('mobile.parts.pullHint')} /> : null}
        {!result ? <Skeleton rows={4} /> : null}
        {result?.rooms && !list.length ? (
          needle ? <p className="sec-empty">{t('room.browse.noMatch')}</p> : <Empty icon="Globe" title={t('room.browse.empty')}>{t('room.browse.emptyHint')}</Empty>
        ) : null}
        {list.length ? (
          <ul className="invite-links browse-rows">
            {list.map((r) => (
              <li key={r.id} className="invite-link">
                <Avatar id={r.id} name={r.title} channel size="md" />
                <span className="invite-link-text">
                  <span className="invite-link-mail">{r.title}</span>
                  <small>{[t('room.browse.members', { n: r.memberCount }), r.description].filter(Boolean).join(' · ')}</small>
                </span>
                {joined.includes(r.id)
                  ? <button type="button" className="btn sm" onClick={() => { haptic('tap'); c.openRoom(r.id, { fresh: true }); }}>{t('room.browse.open')}</button>
                  : <Busy className="btn sm primary" aria-label={t('room.browse.joinName', { name: r.title })} onClick={() => join(r)}>{t('room.browse.join')}</Busy>}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
