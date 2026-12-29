// 시험 도우미: 옛 앱(3b 전)이 "작업 맡기기"에 만들던 작업용 폴더를 흉내 내요. 앱에서는 5단계에서 만들기(TaskWorktrees.ensure)를 지웠고,
// 업데이트 전에 남은 폴더를 지우는 길(remove·sweep)만 남아 그 길을 시험할 때 써요. 모양은 옛 앱과 같아요: 앱 폴더 아래 r<방>-<항목>,
// 원래 저장소 HEAD 의 분리된 worktree, 폴더 옆의 기록 파일(<폴더>.ohabout-task.json: 원래 저장소·방·항목·만든 때·쓴 때).
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { worktreeName } from '../../electron/taskWorktree.mjs';

export function oldTaskWorktree(root, roomId, entryId, folder, { at = Date.now() } = {}) {
  const top = realpathSync(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: folder, encoding: 'utf8' }).trim());
  const sub = relative(top, realpathSync(folder));
  const dir = join(root, worktreeName(roomId, entryId));
  mkdirSync(root, { recursive: true, mode: 0o700 });
  execFileSync('git', ['worktree', 'add', '--detach', dir, 'HEAD'], { cwd: top, stdio: 'ignore' });
  touchOldTaskWorktree(dir, { top, roomId, entryId, made: at, used: at });
  return { dir, top, cwd: sub && !sub.startsWith('..') && !sub.startsWith(sep) ? join(dir, sub) : dir };
}

/** 옛 앱이 그 폴더를 다시 쓴 때처럼 기록 파일의 "쓴 때"를 적어요. */
export function touchOldTaskWorktree(dir, mark) {
  writeFileSync(`${dir}.ohabout-task.json`, JSON.stringify(mark), { mode: 0o600 });
}
