// 방에서 받아 저장한 파일에 macOS 격리 표시(com.apple.quarantine)를 붙입니다.
// 표시가 있으면 실행 파일·설치 파일·스크립트를 처음 열 때 macOS(Gatekeeper)가 한 번 더 확인합니다.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

/** 격리 표시 값: "0083;<받은 시각(16진수 초)>;<받은 앱>;<번호>" — 0083 은 "내려받았고 아직 사용자가 열어도 된다고 하지 않음" */
export function quarantineValue(now = Date.now(), id = randomUUID()) {
  return `0083;${Math.floor(now / 1000).toString(16)};ohabout;${String(id).toUpperCase()}`;
}

/** 파일에 격리 표시를 붙입니다. 붙였으면 true. */
export function markQuarantine(path) {
  try {
    execFileSync('/usr/bin/xattr', ['-w', 'com.apple.quarantine', quarantineValue(), path], { stdio: 'ignore', timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

export function hasQuarantine(path) {
  try {
    return execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim().length > 0;
  } catch {
    return false;
  }
}
