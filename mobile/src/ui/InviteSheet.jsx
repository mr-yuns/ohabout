import React from 'react';
import { Busy, Sheet } from './parts.jsx';

const PROBLEMS = {
  invalid_invite: '이 계정으로는 이 초대를 사용할 수 없어요. 계정을 바꾸거나 새 초대를 받아 주세요.',
  retry: '채널에 참여하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.',
  switch: '계정을 바꾸지 못했어요. 다시 시도해 주세요.',
  logout: '이 폰에 현재 로그인을 저장하지 못했어요. 로그아웃한 뒤 다른 계정으로 로그인할 수 있어요.',
};

export default function InviteSheet({ user, invite, onAccept, onSwitch, onClose }) {
  const { pending, busy, problem } = invite;
  return (
    <Sheet open={pending} title="채널 초대" onClose={() => { if (!busy) onClose(); }}>
      <p className="sheet-note"><strong>{user.email || user.name}</strong> 계정으로 초대받은 채널에 참여할 수 있어요.</p>
      {problem ? <p className="inline-error" role="alert">{PROBLEMS[problem]}</p> : null}
      {problem !== 'invalid_invite' ? (
        <Busy className="sheet-item strong" disabled={busy} onClick={onAccept}>{problem === 'retry' ? '다시 시도' : '채널 참여'}</Busy>
      ) : null}
      {problem === 'logout' ? (
        <Busy className="sheet-item strong" disabled={busy} onClick={() => onSwitch({ logout: true })}>로그아웃하고 다른 계정으로 로그인</Busy>
      ) : (
        <Busy className="sheet-item" disabled={busy} onClick={() => onSwitch()}>다른 계정으로 로그인</Busy>
      )}
    </Sheet>
  );
}
