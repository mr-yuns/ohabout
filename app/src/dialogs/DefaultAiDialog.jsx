import React, { useEffect, useState } from 'react';
import { BusyButton, Dot, Modal, Seg } from '../ui.jsx';
import { aiLabelOf, aiCheckLabel } from '../lib/format.js';
import { CHAT_PLATFORM_IDS } from '../../electron/agentPlatforms.mjs';
import DefaultFolderField from './DefaultFolderField.jsx';
import AiLoginButton from '../components/AiLogin.jsx';

// 기본 AI 고르기: 로그인한 뒤 아직 고르지 않았을 때 한 번 뜹니다. 새 방·초대받은 방은 여기서 고른 AI로 시작하고(방마다 묻지 않음),
// 나중에 설정 › AI에서 바꿉니다. 고르지 않고 닫으면 다음에 로그인할 때 다시 묻습니다.
// 고를 것: 이 Mac 에서 연결한 대화용 에이전트 모두(Claude·Codex·ACP 에이전트, 같은 규칙). 연결한 것이 없으면 설정 › 에이전트 연결로 안내해요.
// onPick(플랫폼 id | 'none', folder) 은 설정을 저장하고, 저장했으면 참을 돌려줍니다.
export default function DefaultAiDialog({ prefs = {}, onPick, onClose }) {
  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [ai, setAi] = useState(prefs.defaultAi || null);
  const [folder, setFolder] = useState(prefs.defaultFolder || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const runCheck = (refresh) => {
    setChecking(true);
    window.room.checkAi(refresh).then(setCheck).catch(() => setCheck({})).finally(() => setChecking(false));
  };
  useEffect(() => { runCheck(false); }, []);
  // 에이전트를 연결하거나 끊으면 다시 읽습니다. 창을 먼저 열고 연결이 나중에 바뀌어도 보이게.
  useEffect(() => window.room.onAiChanged?.(() => runCheck(false)), []);
  // 창은 AI 확인 결과가 온 뒤에 띄웁니다. 먼저 띄우면 결과가 올 때 안내가 늘어 창이 커지고, 누르려던 단추가 아래로 밀립니다.
  // 확인이 오래 걸리면(1.5초) 결과를 기다리지 않고 띄웁니다.
  const [ready, setReady] = useState(false);
  useEffect(() => { const t = setTimeout(() => setReady(true), 1500); return () => clearTimeout(t); }, []);
  useEffect(() => { if (check) setReady(true); }, [check]);
  // 연결한 에이전트(정해 둔 플랫폼 순서). 확인 전에는 빈 목록이에요.
  const ids = CHAT_PLATFORM_IDS.filter((id) => check?.[id]?.connected === true);
  const states = Object.fromEntries(ids.map((id) => [id, aiCheckLabel(check[id], aiLabelOf(id))]));
  // 확인이 끝나면 쓸 수 있는 AI를 미리 골라 둡니다(모두 못 쓰면 고르지 않은 채로 안내를 보임).
  useEffect(() => {
    if (!check || ai !== null) return;
    const first = ids.find((id) => states[id].ok);
    if (first) setAi(first);
  }, [check]); // eslint-disable-line react-hooks/exhaustive-deps
  const picked = states[ai] || null;
  const usable = !!picked && picked.ok && !picked.pending;
  const anyOk = ids.some((id) => states[id].ok);
  const help = ids.map((id) => states[id]).filter((s) => s.help && !s.ok);
  const status = (s) => <span className="seg-status"><Dot tone={s.tone} />{s.text}</span>;
  const save = async (value) => {
    setBusy(true);
    setError('');
    try {
      const result = await onPick(value, folder);
      if (result === false) setError('설정을 저장하지 못했어요. 다시 시도해 주세요.');
    } catch (e) {
      // 메인이 알려 준 이유(폴더를 쓸 수 없음, 계정이 바뀜 등)를 그대로 보입니다.
      setError(e?.message || '설정을 저장하지 못했어요. 다시 시도해 주세요.');
    } finally { setBusy(false); }
  };
  if (!ready) return null;
  return (
    <Modal lockOutside size="sm" title="기본 플랫폼 선택" desc="새 채널과 다이렉트 메시지에서 봇이 사용할 플랫폼을 선택해 주세요. 설정에서 언제든 바꿀 수 있어요." onClose={onClose} foot={(
      <>
        <button className="btn text" disabled={busy} onClick={() => save('none')}>봇 없이 시작</button>
        <BusyButton className="btn primary" busy={busy} busyText="저장하는 중" disabled={!usable} onClick={() => save(ai)}>이 플랫폼으로 시작</BusyButton>
      </>
    )}>
      {ids.length > 0 && <Seg cols={2} aria-label="기본 플랫폼" value={ai} onChange={setAi} options={ids.map((id) => ({ value: id, label: aiLabelOf(id), desc: status(states[id]), disabled: !states[id].ok }))} />}
      <div className="set-group default-folder-group">
        <b>기본 작업 폴더 <span className="hint">(선택 사항)</span></b>
        <DefaultFolderField value={folder} onChange={setFolder} />
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {check && (help.length > 0 || !ids.length) && (
        <div className="callout help">
          {!anyOk && <p><b>지금 사용할 수 있는 플랫폼이 없어요.</b></p>}
          {!ids.length && <p>설정 › 에이전트 연결에서 이 Mac의 에이전트(Claude Code·Codex·Kiro·Gemini CLI 등)를 연결해 주세요.</p>}
          {help.map((s, i) => <p key={i}>{s.help}</p>)}
          <div className="callout-actions">
            {ids.filter((id) => states[id].login).map((k) => <AiLoginButton key={k} ai={k} label={`${aiLabelOf(k)} 로그인`} onChecked={() => runCheck(true)} onError={setError} />)}
            <BusyButton className="btn sm" busy={checking} busyText="확인하는 중" onClick={() => runCheck(true)}>다시 확인</BusyButton>
          </div>
        </div>
      )}
    </Modal>
  );
}
