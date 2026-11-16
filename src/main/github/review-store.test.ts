import { mkdtemp, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createReviewSubmissionStore } from './review-store';

it('durably isolates identities with private hashed files and serialized updates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'plot-review-'));
  const store = createReviewSubmissionStore(root);
  await Promise.all([
    store.update('account/A:pr', (record) => ({ ...record, draft: { body: 'First' } as never })),
    store.update('account/A:pr', (record) => ({
      ...record,
      attempt: { input: { body: 'Attempt' } } as never,
    })),
  ]);
  const restarted = createReviewSubmissionStore(root);
  expect(await restarted.read('account/A:pr')).toMatchObject({
    draft: { body: 'First' },
    attempt: { input: { body: 'Attempt' } },
  });
  expect(await restarted.read('account/B:pr')).toEqual({});
  const files = await readdir(root);
  expect(files).toHaveLength(1);
  expect(files[0]).toMatch(/^[a-f0-9]{64}\.json$/);
  expect((await stat(join(root, files[0] ?? ''))).mode & 0o777).toBe(0o600);
});
