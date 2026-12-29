// @capacitor/filesystem 흉내(붙인 파일의 보관, bridge/fileKeep.js). full: 다음부터 쓰지 못함(저장 공간이 없음)
import assert from 'node:assert/strict';

export function diskFs() {
  const files = new Map(); const dirs = new Set();
  const fs = {
    files, dirs, times: new Map(), full: false, writes: 0,
    async mkdir({ path, directory }) { assert.equal(directory, 'LIBRARY_NO_CLOUD'); dirs.add(path); },
    async writeFile({ path, data, directory }) {
      assert.equal(directory, 'LIBRARY_NO_CLOUD');
      if (fs.full) throw new Error('OS-PLUG-FILE-0013');
      fs.writes += 1; files.set(path, data); fs.times.set(path, Date.now() + fs.writes); dirs.add(path.slice(0, path.lastIndexOf('/')));
    },
    async readFile({ path }) { if (!files.has(path)) throw new Error('없음'); return { data: files.get(path) }; },
    async deleteFile({ path }) { if (!files.delete(path)) throw new Error('없음'); },
    async readdir({ path }) {
      const at = `${path}/`;
      const names = new Set([...files.keys(), ...dirs].filter((p) => p.startsWith(at)).map((p) => p.slice(at.length).split('/')[0]));
      if (!names.size && !dirs.has(path)) throw new Error('없음');
      return { files: [...names].map((name) => ({ name, size: files.get(at + name)?.length || 0, mtime: fs.times.get(at + name) || 0 })) };
    },
    async rmdir({ path }) { for (const p of [...files.keys(), ...dirs]) if (p === path || p.startsWith(`${path}/`)) { files.delete(p); dirs.delete(p); } },
    /** 온전히 남은 파일의 번호들(계정 폴더와 함께) */
    ids: () => [...files.keys()].filter((p) => p.endsWith('.ok')).map((p) => p.split('/').at(-1).slice(0, -3)).sort(),
  };
  return fs;
}
