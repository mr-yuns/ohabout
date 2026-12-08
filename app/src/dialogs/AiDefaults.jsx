import React, { useEffect, useRef, useState } from 'react';
import { BusyButton, Icon, Menu, MenuItem } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { ACP_MODES, CLAUDE_MODES, CODEX_MODES, claudeMode, modeLabel, sortModels } from '../../electron/aiOptions.mjs';
import { followLabel, isAcpPlatform, platformName, shortAiName } from '../../electron/agentPlatforms.mjs';

// 설정 › AI 의 AI 카드마다 두는 "기본 모델"·"기본 승인 방식" 줄.
// 새 홈 대화와 채널의 내 AI(AI 시작 창·입력칸 위 모델 단추 포함)는 그 대화·채널에서 따로 고르지 않으면 이 값을 씁니다.
// - Claude·Codex: 설치된 Claude Code·Codex 가 알려 준 모델 전부(ai:models). 읽어 둔 목록이 있으면 AI 를 띄우지 않고 바로 보입니다.
//   저장은 범위 없는 ai:setOptions(전역값)로 합니다. 보호를 크게 낮추는 승인 방식은 메인 프로세스가 확인 창을 띄웁니다.
// - ACP 에이전트(Kiro·Gemini 등): 그 에이전트에서 마지막에 받은 목록(대화를 한 번 열면 생김, ai/acpCatalog.mjs)으로 기본 모델과
//   에이전트 설정(모드·생각 수준 등, 에이전트가 준 이름 그대로)을 정하고, 승인 방식은 ohabout 정책(ACP_MODES)입니다.

const nameOf = (ai) => shortAiName(ai) || platformName(ai);

function Row({ title, children }) {
  return (
    <div className="set-row ai-default-row">
      <div className="set-title"><b>{title}</b></div>
      {children}
    </div>
  );
}

function Pick({ label, text, danger = false, disabled = false, onOpen }) {
  return (
    <button type="button" className={`picker ai-default-pick${danger ? ' danger' : ''}`} aria-haspopup="menu" aria-label={`${label}: ${text}`} title={text} disabled={disabled} onClick={(e) => onOpen(e.currentTarget)}>
      <span className="picker-text">{text}</span><Icon.Down size={12} />
    </button>
  );
}

/**
 * Claude·Codex 카드의 기본값 줄. tick 이 바뀌면(설정 › AI 의 다시 확인) 모델 목록을 새로 읽습니다.
 */
export function AiDefaultRows({ ai, tick = 0 }) {
  const { t } = useT();
  const acp = isAcpPlatform(ai);
  const [data, setData] = useState(null); // { models, state, options, userMode }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [menu, setMenu] = useState(null); // { kind: 'model' | 'mode', anchor }
  const seq = useRef(0);
  const first = useRef(true);
  const load = (force) => {
    const mine = ++seq.current;
    setLoading(true);
    window.room.aiModels(ai, force)
      .then((r) => { if (mine === seq.current) setData(r); })
      .catch(() => { if (mine === seq.current) setData((cur) => cur || { models: [], state: 'failed', options: null, userMode: '' }); })
      .finally(() => { if (mine === seq.current) setLoading(false); });
  };
  useEffect(() => { load(!first.current); first.current = false; }, [ai, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  // ACP: 연결·앱을 켤 때 메인이 목록을 미리 받습니다(받는 중·받음·못 받음을 알려 줌). 알림이 오면 다시 읽습니다.
  useEffect(() => (acp ? window.room.onAiAcpCatalog?.((m) => { if (m?.ai === ai) load(false); }) : undefined), [ai, acp]); // eslint-disable-line react-hooks/exhaustive-deps
  const [probing, setProbing] = useState(false);
  const probe = async () => {
    setProbing(true);
    setError('');
    try { setData(await window.room.aiAcpProbe(ai)); } catch (e) { setError(e.message || t('settings.aiDefaults.listFailed')); load(false); } finally { setProbing(false); }
  };
  const opts = data?.options || {};
  const all = data?.models || [];
  const models = acp ? all : sortModels(all.filter((m) => m.id !== 'default')); // AI 입력칸 위 모델 단추와 같은 차례(ACP 는 에이전트가 준 차례)
  const extra = acp ? data?.settings || [] : [];
  const current = opts.model ? all.find((m) => m.id === opts.model) : null;
  const receiving = acp && (probing || data?.probe?.state === 'loading') && data?.state !== 'saved';
  const modelText = !data ? t('settings.aiDefaults.checkingModel') : receiving ? t('settings.aiDefaults.receiving') : opts.model ? current?.name || opts.model : followLabel(nameOf(ai));
  const modes = acp ? ACP_MODES : ai === 'claude' ? CLAUDE_MODES : CODEX_MODES.filter((m) => !m.collab); // 계획 모드는 대화마다 고릅니다
  const modeNow = ai === 'claude' ? claudeMode(opts, data?.userMode) : opts.approval || '';
  const wide = (ai === 'claude' && opts.permission === 'bypassPermissions') || (ai === 'codex' && opts.approval === 'full-access') || (acp && opts.approval === 'bypassPermissions');
  const setConfig = (id, value) => {
    const config = { ...(opts.config || {}) };
    if (value) config[id] = value; else delete config[id];
    save({ config });
  };
  const cfgText = (s) => { const v = opts.config?.[s.id]; return v ? s.options.find((o) => o.value === v)?.name || v : followLabel(nameOf(ai)); };
  const save = async (patch) => {
    setMenu(null);
    setError('');
    const next = { ...opts, ...patch };
    setData((cur) => cur && { ...cur, options: next });
    try {
      const saved = await window.room.aiSetOptions(ai, next, null);
      setData((cur) => cur && { ...cur, options: saved });
    } catch (e) {
      if (e.code !== 'cancelled') setError(e.message || t('settings.aiDefaults.saveFailed')); // 확인 창에서 거절했으면 되돌리기만
      load(false);
    }
  };
  const failed = data && !models.length && !loading && !acp;
  // ACP 목록 상태: none 아직 받지 못함(대화를 한 번 열면 생김) · saved 인데 비어 있음(에이전트가 주지 않음)
  // 받는 중이면 그 안내, 못 받았으면 까닭과 [다시 받기], 아직 없으면 [지금 받기](대화 없이 버릴 세션으로 받음).
  const acpNote = acp && data ? (receiving ? t('settings.aiDefaults.acpReceiving', { name: nameOf(ai) })
    : data.state === 'none' ? (data.probe?.state === 'failed' ? t('settings.aiDefaults.acpFailed', { name: nameOf(ai), error: data.probe.error || '' }) : t('settings.aiDefaults.acpNone', { name: nameOf(ai) }))
      : !models.length && !extra.length ? t('settings.aiDefaults.acpEmpty', { name: nameOf(ai) }) : '') : '';
  const canProbe = acp && data && !receiving && data.state === 'none';
  return (
    <div className="set-rows ai-defaults">
      <Row title={t('settings.aiDefaults.model')}>
        <Pick label={t('settings.aiDefaults.model')} text={modelText} disabled={!data || (acp && !models.length)} onOpen={(anchor) => setMenu({ kind: 'model', anchor })} />
      </Row>
      {failed && <p className="hint">{data.state === 'missing' ? t('settings.aiDefaults.missing', { name: nameOf(ai) }) : t('settings.aiDefaults.listLoadFailed')}</p>}
      {acpNote && <div className="ai-acp-note"><p className="hint" role={receiving ? 'status' : undefined}>{acpNote}</p>{canProbe && <BusyButton className="btn sm" busy={probing} busyText={t('settings.aiDefaults.getting')} onClick={probe}>{data.probe?.state === 'failed' ? t('settings.aiDefaults.getAgain') : t('settings.aiDefaults.getNow')}</BusyButton>}</div>}
      <Row title={t('settings.aiDefaults.mode')}>
        <Pick label={t('settings.aiDefaults.mode')} text={data ? modeLabel(ai, { ...opts, collab: '' }, data.userMode) : t('settings.aiDefaults.checkingMode')} danger={wide} disabled={!data} onOpen={(anchor) => setMenu({ kind: 'mode', anchor })} />
      </Row>
      {extra.map((s) => (
        <Row key={s.id} title={t('settings.aiDefaults.setting', { name: s.name })}>
          <Pick label={t('settings.aiDefaults.setting', { name: s.name })} text={cfgText(s)} onOpen={(anchor) => setMenu({ kind: 'config', id: s.id, anchor })} />
        </Row>
      ))}
      {error && <p className="error-text" role="alert">{error}</p>}
      {menu?.kind === 'model' && (
        <Menu anchor={menu.anchor} align="right" onClose={() => setMenu(null)} width={320} label={t('settings.aiDefaults.model')} reflow={`${models.length}|${opts.model}`}>
          <div className="mode-head"><span className="menu-label">{t('settings.aiDefaults.modelCount', { n: models.length })}</span></div>
          {/* 한 줄에 모델 하나: 모델이 많아도(Claude 는 열 개 넘게) 한눈에 보이게. 설명은 말풍선(title)으로 */}
          <div className="menu-scroll ai-default-models">
            <MenuItem checked={!opts.model} onClick={() => save({ model: '' })}>{followLabel(nameOf(ai))}<span className="mi-sub">{t('settings.aiDefaults.model')}</span></MenuItem>
            {models.map((m) => (
              <MenuItem key={m.id} checked={opts.model === m.id} title={m.description ? `${m.description} (${m.id})` : m.id} onClick={() => save({ model: m.id })}>{m.name}</MenuItem>
            ))}
          </div>
        </Menu>
      )}
      {menu?.kind === 'config' && (() => {
        const s = extra.find((x) => x.id === menu.id);
        if (!s) return null;
        return (
          <Menu anchor={menu.anchor} align="right" onClose={() => setMenu(null)} width={300} label={t('settings.aiDefaults.setting', { name: s.name })}>
            <div className="mode-head"><span className="menu-label">{t('settings.aiDefaults.setting', { name: s.name })}</span></div>
            <div className="ai-mode-menu menu-scroll ai-default-models">
              <MenuItem checked={!opts.config?.[s.id]} onClick={() => setConfig(s.id, '')}><span className="mode-name">{followLabel(nameOf(ai))}</span></MenuItem>
              {s.options.map((o) => (
                <MenuItem key={o.value} checked={opts.config?.[s.id] === o.value} danger={o.risky} hint={o.risky ? t('settings.aiDefaults.risky') : undefined} onClick={() => setConfig(s.id, o.value)}>
                  <span className="mode-name">{o.name}</span>{o.description && <span className="mode-desc">{o.description}</span>}
                </MenuItem>
              ))}
            </div>
          </Menu>
        );
      })()}
      {menu?.kind === 'mode' && (
        <Menu anchor={menu.anchor} align="right" onClose={() => setMenu(null)} width={300} label={t('settings.aiDefaults.mode')}>
          <div className="mode-head"><span className="menu-label">{t('settings.aiDefaults.mode')}</span></div>
          <div className="ai-mode-menu">
            {modes.map((m) => (
              <MenuItem key={m.value || 'own'} checked={modeNow === m.value} danger={m.danger}
                hint={m.danger ? t('settings.aiDefaults.risky') : ai === 'claude' && !opts.permission && data?.userMode === m.value ? t('settings.aiDefaults.mine') : undefined}
                onClick={() => save(ai === 'claude' ? { permission: m.value } : { approval: m.value })}>
                <span className="mode-name">{m.label}</span><span className="mode-desc">{m.desc}</span>
              </MenuItem>
            ))}
          </div>
          {acp && <p className="hint ai-acp-note">{t('settings.aiDefaults.acpModeNote', { name: nameOf(ai) })}</p>}
        </Menu>
      )}
    </div>
  );
}
