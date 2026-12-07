import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const archive = 'server-image.tar.gz';
const manifest = 'server-image.json';

async function digest(dir) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(join(dir, archive))) hash.update(chunk);
  return hash.digest('hex');
}

function validate({ image, commit, platform }) {
  if (typeof image !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(image)) throw new Error('이미지 ID가 맞지 않아요.');
  if (typeof commit !== 'string' || !/^[a-f0-9]{40}$/.test(commit)) throw new Error('시험 커밋이 맞지 않아요.');
  if (platform !== 'linux/arm64') throw new Error('운영 서버는 linux/arm64 이미지가 필요해요.');
}

export async function recordCandidate(dir, candidate) {
  validate(candidate);
  await writeFile(join(dir, manifest), JSON.stringify({ ...candidate, sha256: await digest(dir) }) + '\n', { flag: 'wx' });
}

export async function verifyCandidate(dir, commit) {
  const saved = JSON.parse(await readFile(join(dir, manifest), 'utf8'));
  validate(saved);
  if (saved.commit !== commit) throw new Error('이번 실행의 커밋을 시험한 이미지가 아니에요.');
  if ((await digest(dir)) !== saved.sha256) throw new Error('이미지 아카이브의 해시가 시험 기록과 달라요.');
  return saved.image;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, dir, commit, image, platform] = process.argv.slice(2);
  try {
    if (!dir || !commit) throw new Error('후보 폴더와 이번 실행의 커밋이 필요해요.');
    if (mode === 'record') await recordCandidate(dir, { image, commit, platform });
    else if (mode === 'verify') console.log(await verifyCandidate(dir, commit));
    else throw new Error('시험 후보 모드는 record 또는 verify여야 해요.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
