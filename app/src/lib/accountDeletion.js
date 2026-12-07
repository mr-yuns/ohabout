// 계정 삭제 전에 먼저 넘겨야 하는 관리자 권한을 화면 글로(서버가 kind 별로 알려 줌).
import { t } from '../../core/i18n/index.mjs';

export function handoffText(item) {
  if (item.kind === 'server') return t('account.deletion.handoffServer');
  if (item.kind === 'organization') return t('account.deletion.handoffOrg', { domain: item.domain });
  if (item.kind === 'workspace') return t('account.deletion.handoffSpace', { name: item.name });
  return t('account.deletion.handoffAdmin');
}
