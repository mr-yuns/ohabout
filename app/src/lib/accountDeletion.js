// 계정 삭제 전에 먼저 넘겨야 하는 관리자 권한을 화면 글로(서버가 kind 별로 알려 줌).
import { t } from '../../core/i18n/index.mjs';

// 그 권한을 넘기는 자리(설정 탭 이름). 워크스페이스 관리자는 워크스페이스 메뉴 › 설정에서 바꿔 설정 안에 자리가 없어요.
export function handoffPlace(item) {
  if (item?.kind === 'server') return 'users';
  if (item?.kind === 'organization') return 'org';
  return null;
}

export function handoffText(item) {
  if (item.kind === 'server') return t('account.deletion.handoffServer');
  if (item.kind === 'organization') return t('account.deletion.handoffOrg', { domain: item.domain });
  if (item.kind === 'workspace') return t('account.deletion.handoffSpace', { name: item.name });
  return t('account.deletion.handoffAdmin');
}
