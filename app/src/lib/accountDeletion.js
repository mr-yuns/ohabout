// 계정 삭제 전에 먼저 넘겨야 하는 관리자 권한을 화면 글로(서버가 kind 별로 알려 줌).
export function handoffText(item) {
  if (item.kind === 'server') return '서버 관리자';
  if (item.kind === 'organization') return `${item.domain} 회사 대표 관리자`;
  if (item.kind === 'workspace') return `${item.name} 워크스페이스 관리자`;
  return '관리자 권한';
}
