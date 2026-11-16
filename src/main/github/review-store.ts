import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { PullRequestReviewDraft, SubmitPullRequestReview } from '@shared/github';

export interface ReviewRecord {
  draft?: PullRequestReviewDraft;
  attempt?: { input: SubmitPullRequestReview; createdId?: number; draft?: PullRequestReviewDraft };
}
export interface ReviewSubmissionStore {
  read(key: string): Promise<ReviewRecord>;
  update(key: string, change: (record: ReviewRecord) => ReviewRecord): Promise<void>;
}

/** One privileged owner serializes complete read-modify-write transactions. */
export function createReviewSubmissionStore(root?: string): ReviewSubmissionStore {
  let tail = Promise.resolve();
  const memory = new Map<string, ReviewRecord>();
  const filename = (key: string) =>
    join(root ?? '', `${createHash('sha256').update(key).digest('hex')}.json`);
  async function load(key: string): Promise<ReviewRecord> {
    if (!root) return structuredClone(memory.get(key) ?? {});
    try {
      return JSON.parse(await readFile(filename(key), 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw error;
    }
  }
  return {
    async read(key) {
      await tail;
      return load(key);
    },
    update(key, change) {
      const operation = tail.then(async () => {
        const record = change(await load(key));
        if (!root) {
          memory.set(key, structuredClone(record));
          return;
        }
        await mkdir(root, { recursive: true, mode: 0o700 });
        const target = filename(key);
        const temporary = `${target}.${randomUUID()}.tmp`;
        try {
          const file = await open(temporary, 'wx', 0o600);
          try {
            await file.writeFile(JSON.stringify(record));
            await file.sync();
          } finally {
            await file.close();
          }
          await rename(temporary, target);
          const directory = await open(root, 'r');
          try {
            await directory.sync();
          } finally {
            await directory.close();
          }
        } finally {
          await rm(temporary, { force: true });
        }
      });
      tail = operation.catch(() => {});
      return operation;
    },
  };
}
