// 다른 곳(그 CLI 자체·다른 앱)에서 시작한 ACP 대화를 홈으로 가져오는 창.
// 목록은 메인이 그 CLI 를 띄워 묻습니다(window.room.soloImportList: ACP session/list, 최근 것부터 최대 200개, 1~수 초).
// 고르면 soloImport 로 홈 세션을 만들고(지난 대화는 ohabout 기록으로 옮겨짐) 그 대화를 엽니다. 이미 가져온 대화는 바로 엽니다.
import React, { useEffect, useMemo, useState } from 'react';
import { Icon, Modal } from '../ui.jsx';
import AgentIcon from './AgentIcon.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { platformName } from '../../electron/agentPlatforms.mjs';
import { shortWhen } from '../lib/format.js';
import { folderName } from '../lib/soloList.js';
import { importRows } from '../lib/agentImport.js';

const FIND_AT = 7; // 대화가 이보다 많으면 찾기칸을 둡니다

/** ai: ACP 플랫폼 id, home: 홈 폴더(폴더 이름 줄이기), onOpen(key): 가져온(또는 이미 있던) 대화 열기 */
export default function AgentImport({ ai, home = '', onClose, onOpen, onToast }) {
  const name = platformName(ai);
  const [list, setList] = useState(null); // null 읽는 중 · { supported, sessions } · { error }
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(''); // 가져오는 중인 대화 id
  const [tick, setTick] = useState(0); // 다시 읽기
  useEffect(() => {
    let alive = true;
    setList(null);
    window.room.soloImportList(ai)
      .then((r) => alive && setList({ supported: r?.supported !== false, sessions: Array.isArray(r?.sessions) ? r.sessions : [] }))
      .catch((e) => alive && setList({ error: e.message }));
    return () => { alive = false; };
  }, [ai, tick]);
  const rows = useMemo(() => importRows(list?.sessions || [], query), [list, query]);
  async function pick(row) {
    if (busy) return;
    if (row.key) { onOpen(row.key); return; }
    setBusy(row.id);
    try {
      onOpen(await window.room.soloImport(ai, row.id));
    } catch (e) {
      if (e.code !== 'cancelled') onToast?.(e.message, null, 'error');
    } finally {
      setBusy('');
    }
  }
  const total = list?.sessions?.length || 0;
  return (
    <Modal title="이전 작업 가져오기" desc={`이 Mac의 ${name}에 남은 작업을 ohabout에서 이어 가요.`} icon={<AgentIcon icon={agentIconOf(ai)} label={name} tile size={18} />} onClose={onClose} containFocus>
      <div className="agent-import">
        {total > FIND_AT && (
          <label className="solo-search agent-new-find">
            <Icon.Search size={14} />
            <input className="input" value={query} placeholder="작업 찾기" aria-label="작업 찾기" onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape' && query && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) { e.stopPropagation(); setQuery(''); } }} />
          </label>
        )}
        {!list && <div className="solo-skeleton agent-import-skeleton" role="status" aria-label={`${name}의 작업 목록을 읽고 있어요`}>{[0, 1, 2].map((i) => <span key={i} className="solo-skeleton-row" style={{ '--sk-i': i }}><span><b className="sk" /><em className="sk" /></span><s className="sk" /></span>)}</div>}
        {list?.error && (
          <div className="agent-import-note" role="alert">
            <p>{list.error}</p>
            <button type="button" className="btn sm" onClick={() => setTick((n) => n + 1)}>다시 읽기</button>
          </div>
        )}
        {list && !list.error && !list.supported && <p className="hint agent-import-note">{name}는 이전 작업 목록을 알려 주지 않아요.</p>}
        {list && !list.error && list.supported && !total && <p className="hint agent-import-note">가져올 작업이 없어요.</p>}
        {total > 0 && !rows.length && <p className="hint agent-import-note">‘{query.trim()}’에 맞는 작업이 없어요.</p>}
        {rows.length > 0 && (
          <div className="agent-import-list" role="list" aria-label={`${name}의 이전 작업`}>
            {rows.map((row) => {
              const folder = folderName(row.cwd, home);
              return (
                <div key={row.id} role="listitem">
                  <button type="button" className="agent-import-row" disabled={!!busy && busy !== row.id} aria-busy={busy === row.id || undefined} title={folder.path || undefined} onClick={() => pick(row)}>
                    <span className="agent-import-text">
                      <span className="agent-import-name">{row.name}</span>
                      <span className="agent-import-sub">{[folder.name, row.at ? shortWhen(new Date(row.at).toISOString()) : ''].filter(Boolean).join(' · ')}</span>
                    </span>
                    {busy === row.id ? <i className="spin sm" role="img" aria-label="가져오는 중" /> : row.key ? <span className="agent-import-done">가져옴 · 열기</span> : <span className="agent-import-go">가져오기</span>}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
