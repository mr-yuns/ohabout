import { pruneDeploymentBackups } from './backupRetention.js';

try {
  const root = process.argv[2];
  if (!root) throw new Error('정리할 배포 사본 폴더를 지정해 주세요.');
  const keepDays = Number(process.env.ROOM_DEPLOY_BACKUP_KEEP_DAYS || 14);
  const removed = pruneDeploymentBackups(root, { keepDays });
  console.log(`배포 사본 정리: 파일 ${removed}개를 지웠어요.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
