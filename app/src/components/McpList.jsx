// MCP 서버 목록(#8): 세션 정보 칸의 커넥터 구획과 "/mcp" 칸이 함께 씁니다. 서버마다 상태와 [↻ 다시 연결]·켜기/끄기,
// 로그인이 필요한 서버는 "그 앱이나 터미널에서 로그인해 주세요" 한 줄과 [터미널에서 열기]. ohabout 은 로그인 화면을 따로 띄우지 않습니다.
// 자료와 동작은 메인의 ai:mcp·solo:mcp(Claude: SDK reconnectMcpServer·toggleMcpServer, Codex: config/mcpServer/reload·config/value/write).
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Icon, LoadingText, RetryButton, Toggle } from '../ui.jsx';
import { aiLabelOf } from '../lib/format.js';
import { connectorsOf, LIST_FIRST } from '../lib/sessionInfo.js';
import { useT } from '../lib/i18n.jsx';

/** 그 범위의 MCP 서버 줄을 읽고 바꿉니다. api.mcp 가 없으면 "/" 목록의 서버(보기만)를 씁니다. */
export function useMcpRows(api, ai, { onToast, onChanged, enabled = true } = {}) {
  const { t } = useT();
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState('');
  const seq = useRef(0);
  const load = useCallback(() => {
    const mine = ++seq.current;
    setRows(null);
    const read = api.mcp ? Promise.resolve(api.mcp(ai, 'list')) : Promise.resolve(api.commands?.(ai, false)).then((l) => connectorsOf(l).map((m) => ({ ...m, enabled: true, canToggle: false, login: m.status === 'needs-auth' })));
    return read.then((l) => mine === seq.current && setRows(Array.isArray(l) ? l : [])).catch(() => mine === seq.current && setRows([]));
  }, [api, ai]);
  useEffect(() => { if (enabled) load(); }, [api.key, ai, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  async function act(action, row, enabled) {
    setBusy(row.id || row.name);
    try {
      const next = await api.mcp(ai, action, row.id || row.name, enabled);
      if (Array.isArray(next)) setRows(next);
      onChanged?.();
      onToast?.(t(action === 'reconnect' ? 'agent.mcp.reconnected' : enabled ? 'agent.mcp.turnedOn' : 'agent.mcp.turnedOff', { name: row.name }));
    } catch (e) {
      onToast?.(e.message, null, 'error');
    } finally {
      setBusy('');
    }
  }
  async function login(row) {
    try {
      await api.mcpLogin(ai, row.name);
    } catch (e) {
      onToast?.(e.message, null, 'error');
    }
  }
  return { rows, busy, act, login, reload: load, canAct: !!api.mcp };
}

/** 서버 줄들. more: 처음 몇 개만 보이고 [N개 더 보기](세션 정보 칸) */
export default function McpList({ ai, mcp, more = false, empty }) {
  const { t, locale } = useT();
  const [all, setAll] = useState(false);
  const nameId = useId(); // 줄마다 '↻ 다시 연결' 단추가 어느 서버인지(aria-describedby)
  const { rows, busy, act, login, canAct } = mcp;
  if (rows === null) return <p className="hint"><LoadingText text={t('agent.mcp.checking')} /></p>;
  if (!rows.length) return <p className="hint">{empty ?? t('agent.mcp.none')}</p>;
  const shown = more && !all ? rows.slice(0, LIST_FIRST) : rows;
  return (
    <>
      {shown.map((m, i) => (
        <div key={m.id || m.name} className="mcp-item">
          <div className={`sinfo-row mcp-row${m.enabled ? '' : ' off'}`}>
            <Icon.Layers size={14} />
            <span className="sinfo-name sinfo-grow" id={`${nameId}-${i}`}>{m.name}</span>
            <span className={`sinfo-state${m.bad || m.login ? ' warn' : ''}`}>{busy === (m.id || m.name) ? t('agent.mcp.checkingShort') : m.desc}</span>
            {canAct && m.enabled && <RetryButton describedBy={`${nameId}-${i}`} busy={busy === (m.id || m.name)} busyText={t('agent.mcp.reconnecting')} disabled={!!busy && busy !== (m.id || m.name)} onClick={() => act('reconnect', m)}>{t('agent.mcp.reconnectBtn')}</RetryButton>}
            {canAct && m.canToggle && <Toggle checked={m.enabled} label={t('agent.mcp.turnOn', { name: m.name })} disabled={!!busy} onChange={(v) => act('toggle', m, v)} />}
          </div>
          {m.login && (
            <div className="mcp-login">
              <span>{t('agent.mcp.signIn', { name: ai === 'claude' ? 'Claude' : aiLabelOf(ai) })}</span>
              {canAct && <button type="button" className="link-btn" onClick={() => login(m)}><Icon.Out size={13} />{t('agent.mcp.openTerminal')}</button>}
            </div>
          )}
        </div>
      ))}
      {more && rows.length > LIST_FIRST && <button type="button" className="link-btn sinfo-more" onClick={() => setAll(!all)}>{all ? t('agent.mcp.less') : t('agent.mcp.more', { n: (rows.length - LIST_FIRST).toLocaleString(locale) })}</button>}
    </>
  );
}
