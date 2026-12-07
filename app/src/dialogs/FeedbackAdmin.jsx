import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BusyButton, Confirm, ErrorLine, Icon, LoadingText, Seg } from '../ui.jsx';
import { MessageFiles } from '../components/Attach.jsx';
import { whenText } from '../lib/format.js';
import { FEEDBACK_STATUSES, kindLabel, statusLabel } from '../lib/feedback.js';
import { externalLinkProps } from '../lib/externalLink.js';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from '../components/PullRefresh.jsx';

// 설정 › 개선 요청(서버 관리자만): 팀원이 보낸 개선 요청을 읽고, 상태를 바꾸고, 지웁니다.
// 첨부는 방 서버에서 관리자의 권한으로 받습니다. 이미지는 크게 보기, 동영상은 내려받기로 엽니다.
function filesSource(feedbackId) {
  return {
    key: `feedback-admin:${feedbackId}`,
    thumb: (f) => window.room.feedbackImage(feedbackId, f.id, f.mime),
    full: (f) => window.room.feedbackImage(feedbackId, f.id, f.mime, true),
    preview: async () => ({ kind: 'none', note: '동영상은 다운로드해서 열어 주세요.' }),
    save: (f) => window.room.feedbackSave(feedbackId, f.id, f.name),
  };
}

function Detail({ item, onBack, onChange, onDeleted, onToast }) {
  const [ask, setAsk] = useState(false);
  const source = useMemo(() => filesSource(item.id), [item.id]);
  const files = item.files.map((f) => ({ ...f, image: f.mime.startsWith('image/') }));
  const [retrying, setRetrying] = useState(false);
  // 상세를 열면 제목으로 포커스를 옮깁니다(누른 줄이 사라져 포커스를 잃지 않게, 화면 읽기 프로그램이 제목부터 읽게).
  const titleRef = useRef(null);
  useEffect(() => { titleRef.current?.focus({ preventScroll: true }); }, [item.id]);
  async function retryIssue() {
    setRetrying(true);
    try {
      const r = await window.room.api('POST', `/api/feedback/${item.id}/issue`);
      onChange(r.item);
      if (r.item.issueState === 'failed') onToast('이슈를 올리지 못했어요.', null, 'error');
    } catch (e) {
      onToast(e.message, null, 'error');
    } finally {
      setRetrying(false);
    }
  }
  async function setStatus(status) {
    try {
      const r = await window.room.api('PATCH', `/api/feedback/${item.id}`, { status });
      onChange(r.item);
    } catch (e) {
      onToast(e.message, null, 'error');
    }
  }
  return (
    <>
      <div className="fb-head">
        <button className="btn text sm fb-back" onClick={onBack}><Icon.Right size={14} />목록</button>
        <button className="btn text sm danger-text" onClick={() => setAsk(true)}><Icon.Trash size={14} />삭제</button>
      </div>
      <div className="fb-title-row">
        <span className={`fb-kind ${item.kind}`}>{kindLabel(item.kind)}</span>
        <h2 ref={titleRef} tabIndex={-1}>{item.title}</h2>
      </div>
      <div className="fb-meta">
        <span>{item.user.name} · {item.user.email}</span>
        <span>{whenText(item.createdAt)}</span>
        <span>{item.appVersion ? `앱 ${item.appVersion}` : '앱 버전 정보 없음'}{item.os ? ` · ${item.os}` : ''}</span>
      </div>
      {item.issueUrl && ['created', 'closed'].includes(item.issueState) && (
        <p className="fb-meta"><a className="link" {...externalLinkProps(item.issueUrl, (u) => window.room.openExternal(u))} title={item.issueUrl}>{/github\.com\//.test(item.issueUrl || '') ? 'GitHub' : 'GitLab'} 이슈 #{item.issueIid}<Icon.Out size={12} /></a></p>
      )}
      {item.issueState === 'failed' && (
        <div className="fb-meta">
          <span className="error-text">이슈를 올리지 못했어요.{item.issueError && ` ${item.issueError}`}</span>
          <BusyButton className="btn sm" style={{ alignSelf: 'flex-start' }} busy={retrying} busyText="보내는 중" onClick={retryIssue}>다시 시도</BusyButton>
        </div>
      )}
      <pre className="fb-body selectable">{item.body}</pre>
      {files.length > 0 && <MessageFiles files={files} source={source} onToast={onToast} />}
      <div className="field">
        <label>상태</label>
        <Seg aria-label="상태" value={item.status} onChange={setStatus} options={FEEDBACK_STATUSES} cols={3} />
      </div>
      {ask && (
        <Confirm title={`‘${item.title}’ 요청을 삭제할까요? 첨부 파일도 함께 삭제되고 되돌릴 수 없어요.`} onClose={() => setAsk(false)}
          onConfirm={async () => {
            try {
              await window.room.api('DELETE', `/api/feedback/${item.id}`);
              onToast('개선 요청을 삭제했어요.');
              onDeleted(item.id);
            } catch (e) {
              onToast(e.message, null, 'error');
            } finally {
              setAsk(false);
            }
          }} />
      )}
    </>
  );
}

export default function FeedbackAdmin({ onToast }) {
  const [items, setItems] = useState(null);
  const [next, setNext] = useState(null); // 다음 쪽을 이어 받을 때 쓰는 번호(없으면 끝)
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState(null);
  const [more, setMore] = useState(false);
  const load = (before) => window.room.api('GET', `/api/feedback${before ? `?before=${before}` : ''}`);
  const [attempt, setAttempt] = useState(0); // 올리면 목록을 다시 불러옵니다("다시 시도")
  useEffect(() => {
    let alive = true;
    load().then((r) => { if (alive) { setError(''); setItems(r.items); setNext(r.next); } }).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [attempt]);
  // 목록 새로 고침은 위로 당겨서: 첫 쪽을 새로 받아 바꿉니다(더 보기로 이어 받은 쪽은 다시 접힘). 실패하면 목록 위에 한 줄로 알립니다.
  const pull = usePullRefresh(async () => {
    const r = await load();
    setError('');
    setItems(r.items);
    setNext(r.next);
  }, { failText: '개선 요청 목록을 새로 읽지 못했어요.' });
  async function loadMore() {
    setMore(true);
    try {
      const r = await load(next);
      setItems((cur) => [...cur, ...r.items.filter((x) => !cur.some((y) => y.id === x.id))]);
      setNext(r.next);
    } catch (e) {
      onToast(e.message, null, 'error');
    } finally {
      setMore(false);
    }
  }
  const item = items?.find((x) => x.id === openId);
  // 목록으로 돌아오면 보던 줄로 포커스를 돌려줍니다. 지운 줄이면 같은 자리의 줄(없으면 마지막 줄, 줄이 없으면 제목)로 갑니다.
  const back = useRef(null); // { id, index }
  const listRef = useRef(null);
  const headRef = useRef(null);
  const open = (id) => { back.current = { id, index: items.findIndex((x) => x.id === id) }; setOpenId(id); };
  useEffect(() => {
    if (item || !back.current) return;
    const { id, index } = back.current;
    back.current = null;
    const rows = [...(listRef.current?.querySelectorAll('.fb-row') || [])];
    (rows.find((r) => r.dataset.id === String(id)) || rows[Math.min(index, rows.length - 1)] || headRef.current)?.focus();
  }, [item]);
  if (item) {
    return <Detail item={item} onBack={() => setOpenId(null)} onToast={onToast}
      onChange={(updated) => setItems((cur) => cur.map((x) => (x.id === updated.id ? updated : x)))}
      onDeleted={(id) => { setItems((cur) => cur.filter((x) => x.id !== id)); setOpenId(null); }} />;
  }
  return (
    <>
      <h2 ref={headRef} tabIndex={-1}>개선 요청</h2>
      <PullRefresh pull={pull} />
      {error && <ErrorLine text={error} onRetry={!items ? () => { setError(''); setAttempt((n) => n + 1); } : undefined} />}
      {!items && !error && <p className="hint"><LoadingText /></p>}
      {items?.length === 0 && <p className="hint">아직 받은 개선 요청이 없어요.</p>}
      {items?.length > 0 && (
        <ul className="fb-list" ref={listRef}>
          {items.map((x) => (
            <li key={x.id}>
              <button className="fb-row" data-id={x.id} onClick={() => open(x.id)}>
                <span className={`fb-kind ${x.kind}`}>{kindLabel(x.kind)}</span>
                <span className="fb-row-main">
                  <span className="fb-row-title">{x.title}</span>
                  <span className="fb-row-sub">{x.user.name} · {whenText(x.createdAt)}{x.files.length > 0 && ` · 첨부 ${x.files.length}`}</span>
                </span>
                <span className={`fb-status ${x.status}`}>{statusLabel(x.status)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {next && <div className="set-actions left"><BusyButton className="btn sm" busy={more} busyText="불러오는 중" onClick={loadMore}>더 보기</BusyButton></div>}
    </>
  );
}
