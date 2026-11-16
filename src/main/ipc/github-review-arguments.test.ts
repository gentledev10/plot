import { describe, expect, it } from 'vitest';
import { argumentParsers } from './arguments';

const ref = { host: 'github.com', owner: 'octocat', repo: 'hello-world', number: 42 };
const input = { ref, commitId: 'b'.repeat(40), event: 'COMMENT', body: 'Reviewed.' };
const parse = (value: unknown) => argumentParsers.submitPullRequestReview([value]);

describe('GitHub review arguments', () => {
  it('accepts distinct inclusive ranges without a summary and preserves inline text', () => {
    const comments = [
      { path: 'src/new.ts', side: 'RIGHT', startLine: 2, endLine: 4, body: ' First range. ' },
      { path: 'src/new.ts', side: 'LEFT', startLine: 9, endLine: 9, body: 'Other range.' },
    ];
    expect(parse({ ...input, body: undefined, comments })[0]).toEqual({
      ...input,
      body: '',
      comments,
    });
  });
  it.each(
    [
      null,
      {},
      'comments',
      Array(51).fill({}),
      [{ path: '../x', side: 'RIGHT', startLine: 1, endLine: 1, body: 'Text' }],
      ...['/x', 'C:/x', 'a\\b', 'a/./b', 'a//b', 'a\nb', 'a/../b', 'a\u007fb'].map((path) => [
        { path, side: 'RIGHT', startLine: 1, endLine: 1, body: 'Text' },
      ]),
      ...[
        { side: 'original' },
        { startLine: 0 },
        { endLine: 0 },
        { startLine: 1.5 },
        { endLine: Number.MAX_SAFE_INTEGER + 1 },
        { body: '' },
        { body: ' \n' },
        { body: 'x'.repeat(65537) },
        { body: 'x\0y' },
      ].map((change) => [
        { path: 'a.ts', side: 'RIGHT', startLine: 1, endLine: 1, body: 'Text', ...change },
      ]),
    ].map((comments) => ({ comments })),
  )('rejects unsafe inline comments %#', ({ comments }) => {
    expect(() => parse({ ...input, comments })).toThrow(
      expect.objectContaining({ code: 'invalid-argument' }),
    );
  });
  it('accepts fifty bounded comments and strips untrusted fields without remapping', () => {
    const comment = {
      path: 'src/new.ts',
      side: 'LEFT',
      startLine: 1,
      endLine: 2,
      body: 'x'.repeat(65536),
    };
    expect(
      parse({ ...input, comments: Array(50).fill({ ...comment, position: 999 }) })[0].comments,
    ).toEqual(Array(50).fill(comment));
  });
  it('allows optional approval text but requires a change-request summary', () => {
    expect(parse({ ...input, event: 'APPROVE', body: undefined })[0].body).toBe('');
    expect(() =>
      parse({
        ...input,
        event: 'REQUEST_CHANGES',
        body: '',
        comments: [{ path: 'a.ts', side: 'RIGHT', startLine: 1, endLine: 1, body: 'Fix this.' }],
      }),
    ).toThrow(expect.objectContaining({ code: 'invalid-argument' }));
  });
  it.each(['COMMENT', 'APPROVE', 'REQUEST_CHANGES'])(
    'accepts an explicit %s and strips extra fields',
    (event) => {
      expect(
        parse({
          ...input,
          event,
          body: ' Reviewed. ',
          extra: 'ignored',
          ref: { ...ref, extra: 'ignored' },
        }),
      ).toEqual([{ ...input, event }]);
    },
  );
  it.each([
    null,
    undefined,
    {},
    { ...input, commitId: undefined },
    { ...input, commitId: '' },
    { ...input, commitId: 'HEAD' },
    { ...input, commitId: 'b'.repeat(100000) },
    { ...input, event: undefined },
    { ...input, event: 'PENDING' },
    { ...input, event: 'comment' },
    { ...input, body: undefined },
    { ...input, body: ' \n\t ' },
    { ...input, event: 'REQUEST_CHANGES', body: '' },
    { ...input, body: 'x'.repeat(65537) },
    { ...input, body: 'x\0y' },
    { ...input, ref: { ...ref, owner: '../escape' } },
    { ...input, ref: { ...ref, host: 'http://evil.example' } },
    { ...input, ref: { ...ref, number: 0 } },
  ])('rejects malformed or unsafe review arguments %#', (value) => {
    expect(() => parse(value)).toThrow(expect.objectContaining({ code: 'invalid-argument' }));
  });
  it('accepts an empty approval and the exact body size boundary', () => {
    expect(parse({ ...input, event: 'APPROVE', body: '  ' })[0].body).toBe('');
    expect(parse({ ...input, body: 'x'.repeat(65536) })[0].body).toHaveLength(65536);
  });
});

it('parses durable drafts without requiring complete text and bounds opaque snapshots', () => {
  const draft = {
    commitId: input.commitId,
    event: 'REQUEST_CHANGES',
    body: '  ',
    comments: [{ path: 'a.ts', side: 'RIGHT', startLine: 1, endLine: 1, body: '' }],
    snapshot: '<script>opaque</script>',
    stale: false,
    uncertain: true,
  };
  expect(argumentParsers.savePullRequestReviewDraft([ref, draft])).toEqual([ref, draft]);
  expect(argumentParsers.savePullRequestReviewDraft([ref, null])).toEqual([ref, null]);
  expect(() =>
    argumentParsers.savePullRequestReviewDraft([
      ref,
      { ...draft, snapshot: 'x'.repeat(2 * 1024 * 1024 + 1) },
    ]),
  ).toThrow();
  expect(() =>
    argumentParsers.validatePullRequestReviewComments([
      { ref, commitId: input.commitId, comments: Array(51).fill(draft.comments[0]) },
    ]),
  ).toThrow();
  expect(
    argumentParsers.validatePullRequestReviewComments([
      { ref, commitId: input.commitId, comments: draft.comments },
    ])[0].comments,
  ).toEqual(draft.comments);
});
