// MCP 서버 목록(#8): 세션 정보 칸의 커넥터 구획과 "/mcp" 칸이 함께 씁니다. 서버마다 상태와 [↻ 다시 연결]·켜기/끄기,
// 로그인이 필요한 서버는 "그 앱이나 터미널에서 로그인해 주세요" 한 줄과 [터미널에서 열기]. ohabout 은 로그인 화면을 따로 띄우지 않습니다.
// 자료와 동작은 메인의 ai:mcp·solo:mcp(Claude: SDK reconnectMcpServer·toggleMcpServer, Codex: config/mcpServer/reload·config/value/write).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BusyButton, FailRow, Icon, IconButton, LoadingText, Menu, MenuItem, Toggle } from '../ui.jsx';
import { aiLabelOf } from '../lib/format.js';
import { connectorsOf, LIST_FIRST } from '../lib/sessionInfo.js';
import { macFail } from '../lib/failure.js';
import { useT } from '../lib/i18n.jsx';

/** 그 범위의 MCP 서버 줄을 읽고 바꿉니다. api.mcp 가 없으면 "/" 목록의 서버(보기만)를 씁니다. */
export function useMcpRows(api, ai, { onToast, onChanged, enabled = true } = {}) {
  const { t } = useT();
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null); // 읽지 못함(빈 목록과 다름)
  const seq = useRef(0);
  const has = useRef(false); // 지금 보이는 목록이 있는지
  has.current = !!rows;
  // 다시 읽는 동안 보이던 것을 비우지 않아요. pull: 당기기·⌘R — 보이던 목록이 있으면 그대로 두고 던져서 짧은 알림으로 알려요.
  const load = useCallback((pull = false) => {
    const mine = ++seq.current;
    const read = api.mcp ? Promise.resolve(api.mcp(ai, 'list')) : Promise.resolve(api.commands?.(ai, false)).then((l) => connectorsOf(l).map((m) => ({ ...m, enabled: true, canToggle: false, login: m.status === 'needs-auth' })));
    return read.then((l) => { if (mine !== seq.current) return; setRows(Array.isArray(l) ? l : []); setError(null); }, (e) => {
      if (mine !== seq.current) return;
      if (pull === true && has.current) throw e;
      setRows(null);
      setError(macFail(e));
    });
  }, [api, ai]);
  useEffect(() => { setRows(null); setError(null); has.current = false; if (enabled) load(); }, [api.key, ai, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  async function act(action, row, enabled) {
    setBusy(row.id || row.name);
    try {
      const next = await api.mcp(ai, action, row.id || row.name, enabled);
      if (Array.isArray(next)) { seq.current += 1; setRows(next); } else void load();
      onChanged?.();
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
  return { rows, error, busy, act, login, retry: () => load(), reload: () => load(true), canAct: !!api.mcp };
}

/** 서버 줄들. more: 처음 몇 개만 보이고 [N개 더 보기](세션 정보 칸) */
export default function McpList({ ai, mcp, more = false, empty }) {
  const { t, locale } = useT();
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState(null); // { row, el } 연결된 것의 [다시 연결]
  const { rows, error, busy, act, login, retry, canAct } = mcp;
  useEffect(() => { setMenu(null); }, [rows]); // 목록을 다시 받으면 열어 둔 메뉴를 닫아요(가리키던 줄이 없어질 수 있음)
  if (error) return <FailRow local error={error} onRetry={retry} />;
  if (rows === null) return <p className="hint"><LoadingText text={t('agent.mcp.checking')} /></p>;
  if (!rows.length) return <p className="hint">{empty ?? t('agent.mcp.none')}</p>;
  const bad = (m) => m.enabled && (m.login || m.bad);
  const sorted = [...rows].sort((a, b) => Number(!!bad(b)) - Number(!!bad(a))); // 문제 있는 것이 맨 위
  const shown = more && !all ? sorted.slice(0, LIST_FIRST) : sorted;
  return (
    <>
      {shown.map((m) => {
        const id = m.id || m.name;
        const working = busy === id;
        const lost = m.enabled && m.bad && !m.login; // 끊긴 줄: 누르는 동안에도 까닭 글은 제자리, 단추만 돎
        return (
          <div key={id} className={`mcp-item${m.enabled ? '' : ' off'}`}>
            <div className="mcp-row">
              <span className="mcp-name" title={m.name}>{m.name}</span>
              {canAct && m.enabled && (m.login || !m.bad) && <IconButton size="sm" className="mcp-more" label={t('agent.mcp.menuOf', { name: m.name })} aria-haspopup="menu" aria-expanded={menu?.row === m} onClick={(e) => setMenu(menu ? null : { row: m, el: e.currentTarget })}><Icon.More size={14} /></IconButton>}
              {canAct && m.canToggle ? <Toggle checked={m.enabled} label={t('agent.mcp.turnOn', { name: m.name })} disabled={!!busy} onChange={(v) => act('toggle', m, v)} /> : !m.enabled && <span className="sinfo-state">{m.desc}</span>}
            </div>
            {(working || bad(m)) && (
              <div className="mcp-state">
                <span role="status">{working && !lost ? <LoadingText text={t('agent.mcp.checkingShort')} /> : t(m.login ? 'agent.mcp.needLogin' : 'agent.mcp.lost')}</span>
                {canAct && m.login && !working && <button type="button" className="link-btn" title={t('agent.mcp.signIn', { name: ai === 'claude' ? 'Claude' : aiLabelOf(ai) })} onClick={() => login(m)}>{t('agent.mcp.loginBtn')}<Icon.Out size={12} /></button>}
                {canAct && lost && <BusyButton className="link-btn" busy={working} busyText={t('agent.mcp.reconnecting')} disabled={!!busy && !working} aria-label={`${m.name} ${t('agent.mcp.reconnectBtn')}`} onClick={() => act('reconnect', m)}>{t('agent.mcp.reconnectBtn')}</BusyButton>}
              </div>
            )}
          </div>
        );
      })}
      {menu && <Menu anchor={menu.el} align="right" width={180} label={t('agent.mcp.menuOf', { name: menu.row.name })} onClose={() => setMenu(null)}><MenuItem disabled={!!busy} onClick={() => { const row = menu.row; setMenu(null); void act('reconnect', row); }}>{t('agent.mcp.reconnectBtn')}</MenuItem></Menu>}
      {more && rows.length > LIST_FIRST && <button type="button" className="sinfo-all" onClick={() => setAll(!all)}>{all ? t('agent.mcp.less') : t('agent.mcp.more', { n: (rows.length - LIST_FIRST).toLocaleString(locale) })}{!all && <Icon.Right size={12} />}</button>}
    </>
  );
}
