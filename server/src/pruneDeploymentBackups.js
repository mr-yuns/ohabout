import { pruneDeploymentBackups } from './backupRetention.js';

try {
  const root = process.argv[2];
  if (!root) throw new Error('정리할 배포 사본 폴더를 지정해 주세요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  const keepDays = Number(process.env.ROOM_DEPLOY_BACKUP_KEEP_DAYS || 14);
  const removed = pruneDeploymentBackups(root, { keepDays });
  console.log(`배포 사본 정리: 파일 ${removed}개를 지웠어요.`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
