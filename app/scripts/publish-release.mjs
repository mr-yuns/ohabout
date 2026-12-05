// ZIP과 서명은 manifest보다 먼저 교체합니다. prepare 단계에서 만든 파일과 출력은 같은 볼륨입니다.
import { existsSync, linkSync, mkdtempSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function publishRelease(out, stage, file) {
  const lock = join(out, '.ohabout-release.lock');
  const ownerFile = join(lock, `pid-${process.pid}`);
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(`다른 릴리스를 게시 중이에요. ${lock} 안의 pid 파일로 게시 프로세스를 확인하세요. 강제 종료됐다면 게시 프로세스가 없는지 확인한 뒤 잠금 폴더를 정리하세요.`);
  }
  let marked = false;
  try {
    writeFileSync(ownerFile, String(process.pid), { flag: 'wx', mode: 0o600 });
    marked = true;
    publishFiles(out, stage, file);
  } finally {
    // 잠금이 외부에서 교체됐어도 다른 게시자의 파일은 지우지 않습니다.
    try {
      if (marked) unlinkSync(ownerFile);
      rmdirSync(lock);
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') throw error;
    }
  }
}

function publishFiles(out, stage, file) {
  const backup = mkdtempSync(join(out, '.ohabout-release-backup-'));
  const replaced = [];
  const outputs = [file, 'version.json.sig', 'version.json'];
  let retainBackup = false;
  try {
    for (const name of outputs) {
      const path = join(out, name);
      if (existsSync(path)) linkSync(path, join(backup, name));
      renameSync(join(stage, name), path);
      replaced.push(name);
    }
  } catch (cause) {
    const errors = [cause];
    for (const name of replaced.reverse()) {
      try {
        const old = join(backup, name);
        if (existsSync(old)) renameSync(old, join(out, name));
        else rmSync(join(out, name));
      } catch (error) { errors.push(error); }
    }
    if (errors.length > 1) {
      retainBackup = true;
      throw new AggregateError(errors, `릴리스 복구에 필요한 백업을 보존했어요: ${backup}`);
    }
    throw cause;
  } finally {
    if (!retainBackup) rmSync(backup, { recursive: true, force: true });
  }

  // 새 릴리스가 모두 게시된 뒤 이전 버전의 ZIP을 정리합니다.
  for (const entry of readdirSync(out, { withFileTypes: true })) {
    if (entry.isFile() && entry.name !== file && /^ohabout-.*\.zip$/.test(entry.name)) rmSync(join(out, entry.name));
  }
}
