// 프로필 창을 어디서든 여는 작은 저장소: 메시지의 이름·아바타, 구성원 목록, 방 정보, 접속 중인 사람 목록이 같은 창을 엽니다.
// 창은 App 에 한 번 둔 ProfileHost(dialogs/ProfileDialog.jsx)가 그립니다.
import { useSyncExternalStore } from 'react';

let current = null; // { userId, roomId?, person? }
const subs = new Set();
const emit = () => subs.forEach((fn) => fn());

/** 프로필 창을 엽니다. roomId: 그 방의 구성원 자료(역할·AI)를 함께 보일 방, person: 방 구성원이 아닐 때 보일 것(가진 필드만). */
export function openProfile(target) {
  const userId = Number(target?.userId);
  if (!userId) return;
  current = { userId, roomId: target.roomId ?? null, person: target.person || null };
  emit();
}

export function closeProfile() {
  if (!current) return;
  current = null;
  emit();
}

export const profileTarget = () => current;

export function useProfileTarget() {
  return useSyncExternalStore((fn) => { subs.add(fn); return () => subs.delete(fn); }, profileTarget);
}
