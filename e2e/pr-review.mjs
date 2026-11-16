import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';
import { markdownGate } from './pr-review-markdown-gate.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
assert.ok(process.env.TMPDIR, 'TMPDIR must identify the dedicated scratch directory');
const scratch = realpathSync(mkdtempSync(join(process.env.TMPDIR, 'plot-pr-review-')));
const profile = join(scratch, 'profile');
const repository = join(scratch, 'fixture');
const bin = join(scratch, 'bin');
const reliability = process.env.PLOT_REVIEW_RELIABILITY === '1';
const markdown = process.env.PLOT_REVIEW_MARKDOWN === '1';
const discardStorageControl =
  reliability && process.env.PLOT_REVIEW_NEGATIVE_CONTROL === 'discard-storage';
const output = join(
  root,
  'dist/pr-review',
  discardStorageControl
    ? 'reliability-red-control'
    : markdown
      ? 'markdown'
      : reliability
        ? 'reliability'
        : 'native',
);
for (const path of [profile, repository, bin, output]) mkdirSync(path, { recursive: true });
const git = (...args) =>
  execFileSync('git', ['-C', repository, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  }).trim();
git('init', '-q', '-b', 'main');
git('config', 'user.name', 'Review Fixture');
git('config', 'user.email', 'review-fixture@example.invalid');
const before = {
  'sample.ts':
    Array.from({ length: 12 }, (_, i) => `export const before${i + 1} = ${i + 1};`).join('\n') +
    '\n',
  'deleted.ts':
    Array.from({ length: 8 }, (_, i) => `export const deleted${i + 1} = ${i + 1};`).join('\n') +
    '\n',
  'old-name.ts':
    Array.from({ length: 12 }, (_, i) => `export const renamed${i + 1} = ${i + 1};`).join('\n') +
    '\n',
};
for (const [path, content] of Object.entries(before))
  writeFileSync(join(repository, path), content);
git('add', '.');
git('commit', '-qm', 'Create review fixture baseline');
const base = git('rev-parse', 'HEAD');
git('switch', '-qc', 'feature');
const after = {
  'sample.ts': before['sample.ts'].replaceAll('before', 'after'),
  'renamed.ts': before['old-name.ts']
    .replace('renamed2 = 2', 'renamed2 = 200')
    .replace('renamed3 = 3', 'renamed3 = 300'),
};
rmSync(join(repository, 'deleted.ts'));
rmSync(join(repository, 'old-name.ts'));
for (const [path, content] of Object.entries(after)) writeFileSync(join(repository, path), content);
git('add', '-A');
git('commit', '-qm', 'Update review fixture result');
const head = git('rev-parse', 'HEAD');
const files = [
  { filename: 'sample.ts', status: 'modified' },
  { filename: 'deleted.ts', status: 'removed' },
  { filename: 'renamed.ts', previous_filename: 'old-name.ts', status: 'renamed' },
].map((file) => ({
  ...file,
  patch: git(
    'diff',
    '--no-ext-diff',
    '--unified=3',
    base,
    head,
    '--',
    ...(file.previous_filename ? [file.previous_filename] : []),
    file.filename,
  )
    .split('\n')
    .filter(
      (line) =>
        !/^(diff --git|index |--- |\+\+\+ |similarity index|rename from|rename to|deleted file mode)/.test(
          line,
        ),
    )
    .join('\n'),
}));
const cache = join(profile, 'repositories/github.com/plot-fixture/review-fixture.git');
mkdirSync(dirname(cache), { recursive: true });
execFileSync('git', ['clone', '--bare', '-q', repository, cache]);
writeFileSync(
  join(profile, 'preferences.json'),
  JSON.stringify({ languages: { app: 'en', review: 'en' } }),
);
writeFileSync(
  join(bin, 'login-shell'),
  `#!${process.execPath}\nconsole.log('__PLOT_PATH__'+process.env.PATH+'__PLOT_PATH__');\n`,
  { mode: 0o700 },
);
const ref = { host: 'github.com', owner: 'plot-fixture', repo: 'review-fixture', number: 42 };
const checks = [];
const screenshots = [];
const pageErrors = [];
const report = {
  passed: false,
  fixture: {
    repository: 'plot-fixture/review-fixture#42',
    base,
    head,
    nativeElectron: true,
    isolatedProfile: true,
    keychain: 'Mock safeStorage; no real credentials',
    network: 'All GitHub HTTP requests intercepted in Electron net.fetch; no live writes',
    source:
      'Two local git commits and a local bare repository cache; real Monaco input; no AI overview fixture',
    before,
    after,
    files,
    sourceFilesSha256: Object.fromEntries(
      [
        'e2e/pr-review.mjs',
        'e2e/pr-review-reliability.mjs',
        ...(markdown
          ? [
              'e2e/pr-review-markdown.mjs',
              'e2e/pr-review-markdown-gate.mjs',
              'src/renderer/src/features/pull-request/ReviewMarkdownEditor.tsx',
              'src/renderer/src/features/pull-request/ReviewMarkdownEditor.module.css',
            ]
          : []),
        'src/main/github/client.ts',
        'src/main/services/github-service.ts',
        'src/shared/github.ts',
        'src/shared/ipc.ts',
        'src/renderer/src/features/pull-request/HumanReview.tsx',
        'src/renderer/src/features/pull-request/InlineReviewProvider.tsx',
        'src/renderer/src/features/diff/DiffWorkspace.tsx',
        'src/renderer/src/features/diff/DiffViewer.tsx',
      ].map((path) => [
        path,
        createHash('sha256')
          .update(readFileSync(join(root, path)))
          .digest('hex'),
      ]),
    ),
    sourceSha256: createHash('sha256')
      .update(readFileSync(fileURLToPath(import.meta.url)))
      .digest('hex'),
    buildSha256: Object.fromEntries(
      ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html'].map((path) => [
        path,
        createHash('sha256')
          .update(readFileSync(join(root, path)))
          .digest('hex'),
      ]),
    ),
    selectionInput:
      'Native EditContext keyboard plus Alt-drag for disjoint selections; exact source confirmed with Electron clipboard',
  },
  checks,
  screenshots,
  pageErrors,
};
let app;
let page;
const pass = (name) => {
  checks.push(name);
  console.log(`PASS ${name}`);
};
async function state(values) {
  await app.evaluate((_, values) => Object.assign(globalThis.__prReviewFixture, values), values);
}
async function requests() {
  return app.evaluate(() => globalThis.__prReviewFixture.requests);
}
async function posts() {
  return (await requests()).filter((request) => request.method === 'POST');
}
async function openReview() {
  await page.getByRole('button', { name: /^Review(?: \(\d+\))?$/, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Review pull request', exact: true });
  await dialog.waitFor();
  return dialog;
}
async function cancel(dialog) {
  const hasInline = await dialog.getByRole('textbox', { name: /Inline comment/ }).count();
  await dialog
    .getByRole('button', { name: hasInline ? 'Continue reviewing' : 'Cancel', exact: true })
    .click();
  await page.locator('dialog[aria-label="Review pull request"]').waitFor({ state: 'detached' });
}
async function capture(name) {
  await page.screenshot({ path: join(output, name), scale: 'css' });
  screenshots.push(name);
  report.screenshotSha256 ??= {};
  report.screenshotSha256[name] = createHash('sha256')
    .update(readFileSync(join(output, name)))
    .digest('hex');
}
async function nativeRanges(path, side, ranges, source) {
  await page.getByRole('treeitem').filter({ hasText: path }).click();
  const lines = source.trimEnd().split('\n');
  await page.waitForFunction(
    ({ side, first }) =>
      [...document.querySelectorAll(`.editor.${side} .view-line`)].some(
        (line) => line.textContent.replaceAll('\u00a0', ' ') === first,
      ),
    { side, first: lines[0] },
  );
  await page.locator(`.editor.${side} .native-edit-context`).focus();
  await page.keyboard.press('Escape');
  const firstPoint = await page.evaluate(
    ({ side, text }) => {
      const element = [...document.querySelectorAll(`.editor.${side} .view-line`)].find(
        (line) => line.textContent.replaceAll('\u00a0', ' ') === text,
      );
      if (!element) throw new Error(`Native selection start is not visible: ${text}`);
      const range = document.createRange();
      range.selectNodeContents(element);
      const box = range.getBoundingClientRect();
      return { x: box.left + 1, y: box.top + box.height / 2 };
    },
    { side, text: lines[ranges[0][0] - 1] },
  );
  await page.mouse.click(firstPoint.x, firstPoint.y);
  await page.keyboard.press('Home');
  for (let line = ranges[0][0]; line < ranges[0][1]; line++)
    await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+End');
  for (const [start, end] of ranges.slice(1)) {
    // Alt-drag adds a real disjoint Monaco selection without calling editor APIs.
    const points = await page.evaluate(
      ({ side, startText, endText }) => {
        const rendered = [...document.querySelectorAll(`.editor.${side} .view-line`)];
        const bounds = (text) => {
          const element = rendered.find(
            (line) => line.textContent.replaceAll('\u00a0', ' ') === text,
          );
          if (!element) throw new Error(`Native selection line is not visible: ${text}`);
          const range = document.createRange();
          range.selectNodeContents(element);
          const box = range.getBoundingClientRect();
          return { left: box.left, right: box.right, y: box.top + box.height / 2 };
        };
        return { start: bounds(startText), end: bounds(endText) };
      },
      { side, startText: lines[start - 1], endText: lines[end - 1] },
    );
    await page.keyboard.down('Alt');
    try {
      await page.mouse.move(points.start.left + 1, points.start.y);
      await page.mouse.down();
      await page.mouse.move(points.end.right + 1, points.end.y, { steps: 12 });
      await page.mouse.up();
    } finally {
      await page.keyboard.up('Alt');
    }
  }
  await page.keyboard.press('Meta+c');
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  const expected = ranges.map(([start, end]) => lines.slice(start - 1, end).join('\n')).join('\n');
  assert.equal(copied, expected, `${path} ${side} native selection must copy every exact range`);
  report.nativeSelections ??= [];
  report.nativeSelections.push({ path, side, ranges, copied });
}

let savedFixture;
let restartCount = 0;
async function launch() {
  const bootstrap = join(scratch, 'bootstrap.cjs');
  const data = { base, head, files, saved: savedFixture };
  writeFileSync(
    bootstrap,
    `(${installFixture.toString()})(require('electron'), ${JSON.stringify(data)});\nrequire(${JSON.stringify(join(root, 'out/main/index.js'))});\n`,
  );
  app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [`--user-data-dir=${profile}`, bootstrap],
    env: {
      ...process.env,
      SHELL: join(bin, 'login-shell'),
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
  });
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
  page = await app.firstWindow();
  await app.evaluate(({ ipcMain }) => {
    const fixture = globalThis.__prReviewFixture;
    for (const method of [
      'startReview',
      'askReview',
      'verifyReview',
      'runReviewExecution',
      'startLocalReview',
    ]) {
      ipcMain.removeHandler(`plot:${method}`);
      ipcMain.handle(`plot:${method}`, () => {
        fixture.forbidden.push(method);
        return {
          ok: false,
          error: { code: 'unknown', message: 'AI is forbidden in this fixture' },
        };
      });
    }
    for (const method of ['detectAiProviders', 'listAiModels']) {
      ipcMain.removeHandler(`plot:${method}`);
      ipcMain.handle(`plot:${method}`, () => ({ ok: true, value: [] }));
    }
  });
  if (markdown) {
    await app.evaluate(({ ipcMain }) => {
      const fixture = globalThis.__prReviewFixture;
      fixture.ipcCalls = [];
      for (const [channel, handler] of ipcMain._invokeHandlers) {
        if (!channel.startsWith('plot:')) continue;
        ipcMain._invokeHandlers.set(channel, (event, ...args) => {
          fixture.ipcCalls.push(channel);
          return handler(event, ...args);
        });
      }
    });
  }
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1440, height: 1000 }),
  );
  page.setDefaultTimeout(12_000);
  page.on('pageerror', (error) => pageErrors.push(error.message));
}
async function restart() {
  savedFixture = await app.evaluate(() => {
    const { releasePosts, ...persisted } = globalThis.__prReviewFixture;
    return persisted;
  });
  // The local fake server survives independently of the application profile.
  const serverPath = join(scratch, 'fake-server.json');
  writeFileSync(serverPath, JSON.stringify(savedFixture));
  await app.close();
  restartCount += 1;
  if (discardStorageControl && restartCount === 1) {
    // Negative control: simulate loss of only this fixture's durable review store.
    rmSync(join(profile, 'human-review-drafts'), { recursive: true, force: true });
    report.negativeControl = 'Deleted isolated durable review storage before process restart';
  }
  savedFixture = JSON.parse(readFileSync(serverPath, 'utf8'));
  await launch();
  await page.getByRole('heading', { name: 'Open changes', exact: true }).waitFor();
  await selectPull(42);
}
async function selectPull(number) {
  const back = page
    .getByRole('button', { name: 'Pull requests', exact: true })
    .filter({ hasText: 'Pull requests' });
  if (await back.count()) await back.click();
  await page
    .getByRole('button', {
      name: number === 42 ? /Human review fixture pull request/ : /Other isolated pull request/,
    })
    .first()
    .click();
  await page.locator('.editor.modified .view-lines').waitFor();
}
const installFixture = ({ net, safeStorage, shell }, data) => {
  // Installed before application import, including persisted-account startup.
  safeStorage.isEncryptionAvailable = () => true;
  safeStorage.encryptString = (text) => Buffer.from(text);
  safeStorage.decryptString = (bytes) => bytes.toString();
  shell.openExternal = async () => {};
  const fixture = {
    requests: [],
    reviews: {},
    reviewComments: {},
    failPost: false,
    holdPost: false,
    releasePosts: [],
    closed: false,
    stale: false,
    self: false,
    forbidden: [],
  };
  Object.assign(fixture, data.saved ?? {});
  globalThis.__prReviewFixture = fixture;
  const original = net.fetch.bind(net);
  net.fetch = async (input, init = {}) => {
    const address = new URL(typeof input === 'string' ? input : input.url);
    if (['file:', 'app:'].includes(address.protocol)) return original(input, init);
    const method = (init.method ?? 'GET').toUpperCase();
    if (address.hostname !== 'api.github.com') {
      fixture.forbidden.push(`${method} ${address.origin}${address.pathname}`);
      return new Response('{}', { status: 403 });
    }
    const request = {
      method,
      path: address.pathname,
      body: init.body ? JSON.parse(init.body) : null,
    };
    fixture.requests.push(request);
    const json = (value, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    const reviewer = { login: 'fixture-reviewer', avatar_url: '' };
    const pull = {
      number: 42,
      title: 'Human review fixture pull request',
      body: 'Change the result from one to two.',
      html_url: 'https://github.com/plot-fixture/review-fixture/pull/42',
      updated_at: '2026-11-14T00:00:00Z',
      node_id: 'PR_review_fixture42',
      state: fixture.closed ? 'closed' : 'open',
      draft: false,
      merged: false,
      merged_at: null,
      user: fixture.self ? reviewer : { login: 'fixture-author', avatar_url: '' },
      base: {
        ref: 'main',
        sha: data.base,
        repo: { name: 'review-fixture', owner: { login: 'plot-fixture' } },
      },
      head: { ref: 'feature', sha: fixture.stale ? 'f'.repeat(40) : data.head },
      additions: 1,
      deletions: 1,
      changed_files: 1,
    };
    if (address.pathname === '/user') return json({ ...reviewer, id: 12345 });
    if (address.pathname === '/user/repos') return json([]);
    if (address.pathname === '/search/issues')
      return json({
        total_count: 1,
        items: [42, 43].map((number) => ({
          ...pull,
          number,
          title: number === 42 ? pull.title : 'Other isolated pull request',
          html_url: `https://github.com/plot-fixture/review-fixture/pull/${number}`,
          repository_url: 'https://api.github.com/repos/plot-fixture/review-fixture',
          pull_request: {
            url: `https://api.github.com/repos/plot-fixture/review-fixture/pulls/${number}`,
            merged_at: null,
          },
        })),
      });
    if (/\/pulls\/(42|43)\/files$/.test(address.pathname) && method === 'GET')
      return json(data.files);
    if (/\/pulls\/(42|43)$/.test(address.pathname) && method === 'GET')
      return json({
        ...pull,
        number: Number(address.pathname.split('/').at(-1)),
        title: address.pathname.endsWith('/43') ? 'Other isolated pull request' : pull.title,
      });
    if (address.pathname.includes('/compare/') && method === 'GET')
      return json({ merge_base_commit: { sha: data.base } });
    if (address.pathname.endsWith('/pulls/42/reviews') && method === 'POST') {
      if (fixture.holdPost)
        await new Promise((resolve) => {
          fixture.releasePosts.push(resolve);
        });
      if (fixture.failPost) return json({ message: 'Fixture review permission denied' }, 403);
      const id = 700 + Object.keys(fixture.reviews).length;
      const review = {
        id,
        html_url: `${pull.html_url}#pullrequestreview-${id}`,
        user: reviewer,
        state: {
          COMMENT: 'COMMENTED',
          APPROVE: 'APPROVED',
          REQUEST_CHANGES: 'CHANGES_REQUESTED',
        }[request.body.event],
        body: request.body.body,
        commit_id: request.body.commit_id,
      };
      fixture.reviews[id] = review;
      fixture.reviewComments[id] = (request.body.comments ?? []).map((comment, index) => ({
        ...comment,
        id: id * 100 + index,
        pull_request_review_id: id,
        commit_id: request.body.commit_id,
        user: reviewer,
        html_url: `${pull.html_url}#discussion_r${id * 100 + index}`,
      }));
      if (fixture.losePostResponse) throw new Error('Fixture: server accepted POST; response lost');
      return json(review, 201);
    }
    const commentMatch = address.pathname.match(/\/pulls\/42\/reviews\/(\d+)\/comments$/);
    if (commentMatch && method === 'GET')
      return json(fixture.reviewComments[commentMatch[1]] ?? []);
    const match = address.pathname.match(/\/pulls\/42\/reviews\/(\d+)$/);
    if (match && method === 'GET') {
      if (fixture.failReadback) return json({ message: 'Fixture readback unavailable' }, 503);
      return json(
        fixture.reviews[match[1]] ?? { message: 'Not found' },
        fixture.reviews[match[1]] ? 200 : 404,
      );
    }
    fixture.forbidden.push(`${method} ${address.pathname}`);
    return json({ message: 'Unknown fixture endpoint' }, 404);
  };
};

async function waitDraft(predicate, message) {
  const deadline = Date.now() + 6000;
  let draft;
  do {
    const result = await page.evaluate((ref) => window.plot.getPullRequestReviewDraft(ref), ref);
    assert.equal(result.ok, true, 'Privileged draft read succeeds');
    draft = result.value;
    if (predicate(draft)) return draft;
    await page.waitForTimeout(40);
  } while (Date.now() < deadline);
  assert.fail(`${message}: ${JSON.stringify(draft)}`);
}
async function assertDraft(dialog, expected) {
  assert.equal(
    await dialog.getByRole('textbox', { name: 'Review comment', exact: true }).inputValue(),
    expected.body,
  );
  assert.equal(
    await dialog.getByRole('combobox', { name: 'Review action', exact: true }).inputValue(),
    expected.event,
  );
  const comments = dialog.getByRole('textbox', { name: /Inline comment/ });
  assert.equal(await comments.count(), expected.comments.length);
  for (let i = 0; i < expected.comments.length; i++)
    assert.equal(await comments.nth(i).inputValue(), expected.comments[i].body);
}
async function sourceReturn(dialog, comment, source) {
  const sourceButton = dialog.getByRole('button', {
    name: `Show code ${comment.path}:${comment.startLine}–${comment.endLine} (${comment.side})`,
    exact: true,
  });
  await sourceButton.click();
  await page.locator('dialog[aria-label="Review pull request"]').waitFor({ state: 'detached' });
  const side = comment.side === 'LEFT' ? 'original' : 'modified';
  await page.waitForFunction((side) => document.activeElement?.closest(`.editor.${side}`), side);
  await page.keyboard.press('Meta+c');
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  const expected = source
    .trimEnd()
    .split('\n')
    .slice(comment.startLine - 1, comment.endLine)
    .join('\n');
  assert.equal(
    copied,
    expected,
    'Queued source return must focus and select the exact side and inclusive range in actual Monaco',
  );
  report.sourceReturns ??= [];
  report.sourceReturns.push({ ...comment, copied });
  await capture(`source-return-${comment.path}-${side}.png`);
}
async function reliabilityGate() {
  await nativeRanges(
    'sample.ts',
    'original',
    [
      [2, 3],
      [8, 9],
    ],
    before['sample.ts'],
  );
  await page.getByRole('button', { name: 'Add review comment', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: 'Review pull request', exact: true });
  await dialog.waitFor();
  const first = dialog.getByRole('textbox', { name: /Inline comment/ }).first();
  assert.equal(
    await first.evaluate((element) => element === document.activeElement),
    true,
    'First new inline input receives focus',
  );
  const expected = {
    body: 'Persistent exact summary\nRetain across PR switches and a real process restart.',
    event: 'REQUEST_CHANGES',
    comments: [
      {
        path: 'sample.ts',
        side: 'LEFT',
        startLine: 2,
        endLine: 3,
        body: 'Persistent exact inline body\nThe original source matters.',
      },
      {
        path: 'sample.ts',
        side: 'LEFT',
        startLine: 8,
        endLine: 9,
        body: 'Second persistent independent inline body\nDo not merge the disjoint selections.',
      },
    ],
  };
  for (let index = 0; index < expected.comments.length; index++)
    await dialog
      .getByRole('textbox', { name: /Inline comment/ })
      .nth(index)
      .fill(expected.comments[index].body);
  await dialog.getByRole('textbox', { name: 'Review comment', exact: true }).fill(expected.body);
  await dialog
    .getByRole('combobox', { name: 'Review action', exact: true })
    .selectOption(expected.event);
  await cancel(dialog);
  const original = await waitDraft(
    (draft) =>
      draft?.body === expected.body && draft?.comments[0]?.body === expected.comments[0].body,
    'Full draft must reach durable storage',
  );
  report.persistedDraft = original;
  await selectPull(43);
  dialog = await openReview();
  await assertDraft(dialog, { body: '', event: 'COMMENT', comments: [] });
  await dialog
    .getByRole('textbox', { name: 'Review comment', exact: true })
    .fill('Other PR isolated summary');
  await cancel(dialog);
  await selectPull(42);
  dialog = await openReview();
  await assertDraft(dialog, expected);
  await capture('draft-restored-after-pr-switch.png');
  await cancel(dialog);
  await restart();
  dialog = await openReview();
  await assertDraft(dialog, expected);
  await capture('draft-restored-after-process-restart.png');
  assert.equal((await posts()).length, 0, 'Switches and restart must never submit drafts');
  pass(
    'Summary, action, independent inline bodies and exact snapshot survive PR switches and process restart in the same isolated profile; another PR stays isolated',
  );
  await sourceReturn(dialog, expected.comments[0], before['sample.ts']);
  dialog = await openReview();
  await assertDraft(dialog, expected);
  await cancel(dialog);
  pass(
    'Queued original-side source link restores exact native Monaco selection and focus without losing any draft content',
  );

  // Real unchanged source is visible in Monaco but is not in GitHub's reviewable patch.
  const collapse = page.getByRole('button', { name: 'Collapse unchanged fragments', exact: true });
  if ((await collapse.getAttribute('aria-pressed')) === 'true') await collapse.click();
  const invalidStart = (await requests()).length;
  await nativeRanges('renamed.ts', 'modified', [[8, 9]], after['renamed.ts']);
  const add = page.getByRole('button', { name: 'Add review comment', exact: true });
  const feedback = page.getByRole('status').filter({ hasText: /renamed\.ts.*RIGHT 8-9/ });
  await feedback.waitFor();
  assert.equal(await add.isDisabled(), true, 'An invalid selected hunk is blocked before queueing');
  const validation = await page.evaluate(
    ({ ref, head, comments }) =>
      window.plot.validatePullRequestReviewComments({
        ref,
        commitId: head,
        comments: [
          ...comments,
          { path: 'renamed.ts', side: 'RIGHT', startLine: 8, endLine: 9, body: '' },
        ],
      }),
    { ref, head, comments: expected.comments },
  );
  assert.equal(validation.ok, true);
  assert.ok(
    validation.value.some(
      (issue) => issue.index === expected.comments.length && typeof issue.message === 'string',
    ),
    'Privileged prevalidation returns the zero-based index of the invalid selected range after existing queued comments',
  );
  assert.equal(
    await feedback.textContent(),
    validation.value.find((issue) => issue.index === expected.comments.length).message,
    'Native feedback renders the actual indexed validation issue',
  );
  assert.equal(
    (await posts()).length,
    0,
    'Early invalid-range validation must happen before any POST',
  );
  report.invalidRangeRequests = (await requests()).slice(invalidStart);
  report.invalidRangeFeedback = { issues: validation.value, message: await feedback.textContent() };
  assert.ok(
    report.invalidRangeRequests.some(
      (request) => request.method === 'GET' && request.path.endsWith('/files'),
    ),
  );
  await capture('invalid-range-before-submission.png');
  pass(
    'Selecting a real Monaco range outside the GitHub hunk yields indexed early feedback and no mutation',
  );

  dialog = await openReview();
  await assertDraft(dialog, expected);
  await state({ failReadback: true });
  await dialog.getByRole('button', { name: 'Submit review', exact: true }).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal((await posts()).length, 1, 'Fake server accepted exactly one POST');
  const knownReview = await app.evaluate(() =>
    Object.values(globalThis.__prReviewFixture.reviews).at(-1),
  );
  assert.equal(knownReview.body, expected.body);
  const submit = dialog.getByRole('button', { name: 'Submit review', exact: true });
  if (await submit.count()) {
    await submit.evaluate((button) => {
      button.click();
      button.click();
    });
    assert.equal(await submit.isDisabled(), true, 'Uncertain outcome cannot use ordinary Submit');
  }
  const check = dialog.getByRole('button', { name: /Check.*status|Check GitHub|Recover.*review/i });
  const checkStart = (await requests()).length;
  await check.click();
  await dialog.getByRole('alert').waitFor();
  assert.equal((await posts()).length, 1);
  assert.ok(
    (await requests()).slice(checkStart).every((request) => request.method === 'GET'),
    'Status check is GET-only',
  );
  await capture('uncertain-known-id.png');
  await cancel(dialog);
  await restart();
  dialog = await openReview();
  await assertDraft(dialog, expected);
  assert.equal((await posts()).length, 1, 'Uncertainty journal survives application restart');
  await state({ failReadback: false });
  const recoverStart = (await requests()).length;
  await dialog.getByRole('button', { name: /Check.*status|Check GitHub|Recover.*review/i }).click();
  await page.locator('dialog[aria-label="Review pull request"]').waitFor({ state: 'detached' });
  assert.equal((await posts()).length, 1, 'Known-id recovery never reposts');
  const recovered = (await requests()).slice(recoverStart);
  assert.ok(recovered.length > 0 && recovered.every((request) => request.method === 'GET'));
  assert.ok(
    recovered.some((request) => request.path.endsWith(`/reviews/${knownReview.id}`)),
    'Recovery reads the exact accepted review id',
  );
  assert.equal(
    await page
      .getByRole('link', { name: 'View submitted review on GitHub', exact: true })
      .getAttribute('href'),
    knownReview.html_url,
  );
  report.knownIdRecovery = { accepted: knownReview, requests: recovered };
  await capture('known-id-recovery-verified.png');
  pass(
    'Accepted POST plus failed readback blocks resubmission across restart; GET-only exact-id recovery verifies the real stored fixture review',
  );

  dialog = await openReview();
  await dialog
    .getByRole('textbox', { name: 'Review comment', exact: true })
    .fill('Accepted but response lost: never silently resubmit.');
  await state({ losePostResponse: true });
  await dialog.getByRole('button', { name: 'Submit review', exact: true }).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal((await posts()).length, 2);
  await cancel(dialog);
  await restart();
  dialog = await openReview();
  const unknownStart = (await requests()).length;
  await dialog.getByRole('button', { name: /Check.*status|Check GitHub|Recover.*review/i }).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(
    (await posts()).length,
    2,
    'Unknown-id status check must not create a second accepted review',
  );
  assert.ok((await requests()).slice(unknownStart).every((request) => request.method === 'GET'));
  const ordinary = dialog.getByRole('button', { name: 'Submit review', exact: true });
  assert.ok(
    !(await ordinary.count()) || (await ordinary.isDisabled()),
    'No ordinary retry until informed acknowledgement',
  );
  assert.match(await dialog.textContent(), /GitHub/i);
  const acknowledge = dialog.getByRole('button', {
    name: /checked GitHub|acknowledge|allow.*retry|retry.*anyway|enable.*retry/i,
  });
  await acknowledge.waitFor();
  await capture('unknown-id-explicit-acknowledgement.png');
  await acknowledge.click();
  await dialog.getByText('Retrying can create a duplicate review.', { exact: false }).waitFor();
  await dialog.getByRole('button', { name: 'Confirm allow retry', exact: true }).click();
  assert.equal((await posts()).length, 2, 'Acknowledging risk is not a submission');
  await page.waitForFunction(
    (button) => !button.disabled,
    await dialog.getByRole('button', { name: 'Submit review', exact: true }).elementHandle(),
  );
  assert.equal(
    await dialog.getByRole('button', { name: 'Submit review', exact: true }).isEnabled(),
    true,
  );
  report.unknownIdRecovery = {
    requests: (await requests()).slice(unknownStart),
    acceptedReviewCount: await app.evaluate(
      () => Object.keys(globalThis.__prReviewFixture.reviews).length,
    ),
  };
  await cancel(dialog);
  pass(
    'Unknown-id response loss remains blocked after restart and read-only status checks; only explicit informed acknowledgement unlocks retry, without sending another POST',
  );
}

try {
  await launch();
  await page.getByRole('heading', { name: 'Open changes', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.getByRole('button', { name: 'Accounts', exact: true }).click();
  await settings.getByRole('button', { name: 'Use a personal access token', exact: false }).click();
  await settings
    .getByLabel('Personal access token', { exact: true })
    .fill('fixture-token-never-sent-to-GitHub');
  await settings.getByRole('button', { name: 'Connect', exact: true }).click();
  await settings.getByText('fixture-reviewer', { exact: true }).first().waitFor();
  await settings.getByRole('button', { name: 'Close settings' }).click();
  await settings.waitFor({ state: 'hidden' });
  await page
    .getByRole('button', { name: /Human review fixture pull request/ })
    .first()
    .click();
  await page.locator('.editor.modified .view-lines').waitFor();
  pass('Native Electron uses a dedicated temporary profile, fake account and local git diff');

  if (markdown) {
    await markdownGate({
      app: () => app,
      page: () => page,
      profile,
      pass,
      capture,
      report,
      requests,
      posts,
      nativeRanges,
      after,
      openReview,
      cancel,
      waitDraft,
      restart,
      selectPull,
      head,
    });
  } else if (reliability) {
    await reliabilityGate();
  } else {
    let dialog = await openReview();
    await dialog
      .getByRole('textbox', { name: 'Review comment', exact: true })
      .fill('Cancelled human draft');
    const outcome = dialog.getByRole('combobox', { name: 'Review action', exact: true });
    assert.equal(await outcome.inputValue(), 'COMMENT', 'A new draft defaults to Comment');
    await outcome.focus();
    assert.equal(await outcome.evaluate((element) => element === document.activeElement), true);
    await outcome.selectOption('APPROVE');
    assert.equal(await outcome.inputValue(), 'APPROVE');
    await outcome.selectOption('COMMENT');
    assert.equal(await outcome.inputValue(), 'COMMENT');
    await outcome.selectOption('REQUEST_CHANGES');
    assert.equal(await outcome.inputValue(), 'REQUEST_CHANGES');
    await outcome.selectOption('COMMENT');
    assert.equal((await posts()).length, 0, 'Choice changes never submit a review');
    for (const [width, height, screenshot] of [
      [1440, 1000, 'review-draft.png'],
      [960, 600, 'review-draft-narrow.png'],
    ]) {
      await app.evaluate(
        ({ BrowserWindow }, bounds) => {
          BrowserWindow.getAllWindows()[0].setBounds(bounds);
        },
        { width, height },
      );
      await page.waitForFunction(
        ({ width, height }) => innerWidth === width && innerHeight === height,
        { width, height },
      );
      const layout = await dialog.evaluate((element) => {
        const select = element.querySelector('select').getBoundingClientRect();
        const wrapper = element.querySelector('select').parentElement.getBoundingClientRect();
        const arrow = element
          .querySelector('select')
          .parentElement.querySelector('svg')
          .getBoundingClientRect();
        const input = element.querySelector('textarea').getBoundingClientRect();
        // Toolbar mode buttons are not action-footer controls.
        const buttons = [...element.querySelectorAll('button')]
          .filter((button) => /^(Cancel|Submit review)$/.test(button.textContent.trim()))
          .map((button) => button.getBoundingClientRect());
        const footer = element
          .querySelector('select')
          .closest('div')
          .parentElement.getBoundingClientRect();
        const bounds = element.getBoundingClientRect();
        return {
          aligned:
            buttons.length === 2 &&
            Math.abs(select.left - input.left) <= 1 &&
            Math.abs(buttons.at(-1).right - input.right) <= 1 &&
            Math.abs(wrapper.width - select.width) <= 1 &&
            Math.abs(wrapper.height - select.height) <= 1 &&
            Math.abs(arrow.top + arrow.height / 2 - select.top - select.height / 2) <= 1 &&
            arrow.right < select.right &&
            buttons.every(
              (button) =>
                Math.abs(button.top - select.top) <= 1 &&
                Math.abs(button.height - select.height) <= 1,
            ),
          commentFirst: input.bottom <= footer.top,
          fits:
            bounds.left >= 0 &&
            bounds.top >= 0 &&
            bounds.right <= innerWidth &&
            bounds.bottom <= innerHeight &&
            element.scrollWidth <= element.clientWidth,
        };
      });
      assert.equal(
        layout.aligned,
        true,
        'Footer select, wrapper, arrow and buttons align with each other and textarea edges',
      );
      assert.equal(layout.commentFirst, true, 'Textarea is above the action footer');
      assert.equal(layout.fits, true, 'Review dialog fits without horizontal clipping');
      await capture(screenshot);
    }
    const originalTheme = await page.locator('html').getAttribute('data-theme');
    const originalScheme = await page.evaluate(
      () => getComputedStyle(document.documentElement).colorScheme,
    );
    const alternateScheme = originalScheme === 'dark' ? 'light' : 'dark';
    await page.emulateMedia({ colorScheme: alternateScheme });
    await page.waitForFunction(
      (previous) => document.documentElement.dataset.theme !== previous,
      originalTheme,
    );
    assert.equal(
      await dialog.getByRole('combobox', { name: 'Review action' }).inputValue(),
      'COMMENT',
    );
    await capture(`review-draft-narrow-${alternateScheme}.png`);
    await page.emulateMedia({ colorScheme: originalScheme });
    await page.waitForFunction(
      (theme) => document.documentElement.dataset.theme === theme,
      originalTheme,
    );
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setBounds({ width: 1440, height: 1000 }),
    );
    pass(
      'Compact native selector is focusable and changes all outcomes without submission; the comment-first footer aligns at normal and narrow sizes',
    );
    await cancel(dialog);
    assert.equal((await posts()).length, 0);
    const cancelledDraft = await openReview();
    assert.equal(
      await cancelledDraft
        .getByRole('textbox', { name: 'Review comment', exact: true })
        .inputValue(),
      'Cancelled human draft',
      'Reopening a cancelled review retains the human draft',
    );
    await cancel(cancelledDraft);
    pass('Cancel sends no GitHub review mutation and reopening retains the draft');

    for (const [event, label] of [
      ['COMMENT', 'Comment'],
      ['APPROVE', 'Approve'],
      ['REQUEST_CHANGES', 'Request changes'],
    ]) {
      dialog = await openReview();
      await dialog
        .getByRole('combobox', { name: 'Review action', exact: true })
        .selectOption({ label });
      const body = `Human ${event} review fixture`;
      await dialog.getByRole('textbox', { name: 'Review comment', exact: true }).fill(body);
      if (event === 'APPROVE') await capture('review-approve.png');
      const before = (await posts()).length;
      const requestStart = (await requests()).length;
      await state({ holdPost: true });
      const submit = dialog.getByRole('button', { name: /^(Submit review|Submitting review…)$/ });
      try {
        await submit.click();
        // Inject repeated DOM click attempts while the actual network write is held.
        await submit.evaluate((button) => {
          button.click();
          button.click();
        });
        await app.evaluate(async () => {
          const deadline = Date.now() + 5000;
          while (!globalThis.__prReviewFixture.releasePosts.length) {
            if (Date.now() > deadline) throw new Error('Expected review POST was not dispatched');
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
        });
        assert.equal(
          (await posts()).length,
          before + 1,
          'Pending submit must suppress duplicate POSTs',
        );
        assert.equal(await submit.isDisabled(), true, 'Pending submit must be disabled');
        await capture(`review-${event.toLowerCase()}-pending.png`);
      } finally {
        await app.evaluate(() => {
          const f = globalThis.__prReviewFixture;
          f.holdPost = false;
          for (const release of f.releasePosts.splice(0)) release();
        });
      }
      await page.locator('dialog[aria-label="Review pull request"]').waitFor({ state: 'detached' });
      const post = (await posts()).at(-1);
      assert.deepEqual(post.body, { commit_id: head, event, body });
      const all = await requests();
      const postIndex = all.findLastIndex(
        (request) => request === post || (request.method === 'POST' && request.body?.body === body),
      );
      assert.ok(
        all
          .slice(requestStart, postIndex)
          .some((request) => request.method === 'GET' && request.path.endsWith('/pulls/42')),
        'Submission checks current PR',
      );
      assert.ok(
        all
          .slice(postIndex + 1)
          .some((request) => request.method === 'GET' && /\/reviews\/\d+$/.test(request.path)),
        'Submission reads review back',
      );
      const link = page.getByRole('link', { name: 'View submitted review on GitHub', exact: true });
      assert.match(await link.getAttribute('href'), /#pullrequestreview-\d+$/);
      await capture(`review-${event.toLowerCase()}-success.png`);
      pass(
        `${event} sends the exact human body and displayed commit, verifies readback and blocks duplicates`,
      );
    }

    dialog = await openReview();
    await dialog
      .getByRole('combobox', { name: 'Review action', exact: true })
      .selectOption('COMMENT');
    const draft = 'Retain this exact human draft after a permission error';
    await dialog.getByRole('textbox', { name: 'Review comment', exact: true }).fill(draft);
    await state({ failPost: true });
    await dialog.getByRole('button', { name: 'Submit review', exact: true }).click();
    await dialog.getByRole('alert').waitFor();
    assert.equal(
      await dialog.getByRole('textbox', { name: 'Review comment', exact: true }).inputValue(),
      draft,
    );
    assert.equal(
      await dialog.getByRole('button', { name: 'Submit review', exact: true }).isEnabled(),
      true,
    );
    await capture('review-error-retained-draft.png');
    await state({ failPost: false });
    const retryStart = (await requests()).length;
    const beforeRetry = (await posts()).length;
    await dialog.getByRole('button', { name: 'Submit review', exact: true }).click();
    await page.locator('dialog[aria-label="Review pull request"]').waitFor({ state: 'detached' });
    assert.equal((await posts()).length, beforeRetry + 1);
    assert.deepEqual((await posts()).at(-1).body, {
      commit_id: head,
      event: 'COMMENT',
      body: draft,
    });
    assert.ok(
      (await requests())
        .slice(retryStart)
        .some((request) => request.method === 'GET' && /\/reviews\/\d+$/.test(request.path)),
    );
    pass(
      'Failed GitHub review retains the draft and an explicit retry verifies the unchanged body',
    );

    for (const safeguard of ['closed', 'stale', 'self']) {
      await state({ [safeguard]: true });
      const before = (await posts()).length;
      const result = await page.evaluate(
        async ({ ref, head, safeguard }) =>
          window.plot.submitPullRequestReview({
            ref,
            commitId: head,
            event: safeguard === 'self' ? 'APPROVE' : 'COMMENT',
            body: 'Safeguard must prevent mutation',
          }),
        { ref, head, safeguard },
      );
      assert.equal(result.ok, false, `${safeguard} must be rejected at privileged IPC boundary`);
      assert.equal((await posts()).length, before, `${safeguard} must not POST`);
      await state({ [safeguard]: false });
      pass(`Privileged ${safeguard} safeguard rejects review before mutation`);
    }
    // These inputs drive the real Monaco editor, never a fake editor or React props.
    const inlineStart = (await requests()).length;
    const inlinePostStart = (await posts()).length;
    const expectedComments = [];
    for (const { path, side, ranges, source, bodies } of [
      {
        path: 'sample.ts',
        side: 'modified',
        ranges: [
          [2, 3],
          [8, 9],
        ],
        source: after['sample.ts'],
        bodies: [
          'First changed range\nKeep this body independent.',
          'Disjoint changed range\nDo not merge with the first range.',
        ],
      },
      {
        path: 'sample.ts',
        side: 'original',
        ranges: [[5, 6]],
        source: before['sample.ts'],
        bodies: ['Original sample range\nReview the previous behavior.'],
      },
      {
        path: 'deleted.ts',
        side: 'original',
        ranges: [[2, 3]],
        source: before['deleted.ts'],
        bodies: ['Deleted file range\nRetain the original coordinates.'],
      },
      {
        path: 'renamed.ts',
        side: 'original',
        ranges: [[2, 3]],
        source: before['old-name.ts'],
        bodies: ['Renamed original range\nUse the current API path with LEFT side.'],
      },
      {
        path: 'renamed.ts',
        side: 'modified',
        ranges: [[2, 3]],
        source: after['renamed.ts'],
        bodies: ['Renamed modified range\nKeep the new values separate.'],
      },
    ]) {
      await nativeRanges(path, side, ranges, source);
      await page.getByRole('button', { name: 'Add review comment', exact: true }).click();
      dialog = page.getByRole('dialog', { name: 'Review pull request', exact: true });
      await dialog.waitFor();
      const inputs = dialog.getByRole('textbox', { name: /Inline comment/ });
      await inputs.nth(expectedComments.length).evaluate((element) => {
        if (element !== document.activeElement)
          throw new Error(
            'The first newly queued inline comment must receive focus, not the summary',
          );
      });
      assert.equal(
        await inputs.count(),
        expectedComments.length + ranges.length,
        'Each native range creates its own queued comment',
      );
      assert.equal(
        await dialog.getByRole('button', { name: 'Submit review', exact: true }).isDisabled(),
        true,
        'Each new empty inline body blocks submission',
      );
      assert.equal(await inputs.nth(expectedComments.length).getAttribute('maxLength'), '65536');
      const requiredHint = await inputs
        .nth(expectedComments.length)
        .getAttribute('aria-describedby');
      assert.ok(requiredHint);
      assert.match(
        await dialog.locator(`[id="${requiredHint}"]`).textContent(),
        /Add a comment for this range/,
      );
      for (let index = 0; index < expectedComments.length; index++) {
        assert.equal(
          await inputs.nth(index).inputValue(),
          expectedComments[index].body,
          'Queued bodies survive source-side and file changes',
        );
      }
      for (let index = 0; index < ranges.length; index++) {
        const [startLine, endLine] = ranges[index];
        await inputs.nth(expectedComments.length).fill(bodies[index]);
        expectedComments.push({
          path,
          side: side === 'original' ? 'LEFT' : 'RIGHT',
          startLine,
          endLine,
          body: bodies[index],
        });
      }
      assert.equal(
        (await posts()).length,
        inlinePostStart,
        'Queuing comments never submits a review',
      );
      await sourceReturn(dialog, expectedComments.at(-1), source);
    }
    pass(
      'Real Monaco disjoint multiline selections queue independent bodies across original/modified, deleted and renamed files',
    );
    dialog = await openReview();
    assert.equal(
      await dialog.getByRole('textbox', { name: 'Review comment', exact: true }).inputValue(),
      '',
      'Inline-only reviews do not require a summary',
    );
    assert.equal(
      await dialog.getByRole('combobox', { name: 'Review action', exact: true }).inputValue(),
      'COMMENT',
    );
    assert.equal(
      await dialog.getByRole('textbox', { name: /Inline comment/ }).count(),
      expectedComments.length,
    );
    const inlineAction = dialog.getByRole('combobox', { name: 'Review action', exact: true });
    const summary = dialog.getByRole('textbox', { name: 'Review comment', exact: true });
    const inlineSubmit = dialog.getByRole('button', { name: 'Submit review', exact: true });
    await inlineAction.selectOption('REQUEST_CHANGES');
    assert.equal(
      await inlineSubmit.isDisabled(),
      true,
      'Change requests require a summary even with inline comments',
    );
    await summary.fill('   ');
    assert.equal(
      await inlineSubmit.isDisabled(),
      true,
      'Whitespace does not satisfy a change-request summary',
    );
    await summary.fill('Please address these inline comments.');
    assert.equal(
      await inlineSubmit.isEnabled(),
      true,
      'A summary enables the explicit change request',
    );
    await summary.fill('');
    await inlineAction.selectOption('COMMENT');
    assert.equal(await inlineSubmit.isEnabled(), true, 'Inline-only comments remain submittable');
    assert.equal(
      (await posts()).length,
      inlinePostStart,
      'Changing outcomes or typing a summary never submits',
    );
    pass(
      'Inline-only comments stay enabled while change requests require a nonblank summary before submission',
    );
    await dialog
      .getByRole('textbox', { name: /Inline comment/ })
      .first()
      .scrollIntoViewIfNeeded();
    await capture('review-inline-queued.png');
    await dialog
      .getByRole('button', { name: 'Submit review', exact: true })
      .scrollIntoViewIfNeeded();
    await capture('review-inline-queued-bottom.png');
    await dialog.getByRole('button', { name: 'Submit review', exact: true }).click();
    await page.locator('dialog[aria-label="Review pull request"]').waitFor({ state: 'detached' });
    assert.equal(
      (await posts()).length,
      inlinePostStart + 1,
      'All inline comments submit in exactly one review POST',
    );
    const inlinePost = (await posts()).at(-1);
    const wireComments = expectedComments.map(({ path, side, startLine, endLine, body }) => ({
      path,
      side,
      line: endLine,
      start_line: startLine,
      start_side: side,
      body,
    }));
    assert.deepEqual(inlinePost.body, {
      commit_id: head,
      event: 'COMMENT',
      body: '',
      comments: wireComments,
    });
    const inlineRequests = (await requests()).slice(inlineStart);
    const inlinePostIndex = inlineRequests.findIndex((request) => request.method === 'POST');
    assert.ok(
      inlineRequests
        .slice(0, inlinePostIndex)
        .some((request) => request.method === 'GET' && request.path.endsWith('/pulls/42/files')),
      'Submission validates inline ranges against the PR patch',
    );
    const stored = await app.evaluate(() => ({
      reviews: globalThis.__prReviewFixture.reviews,
      comments: globalThis.__prReviewFixture.reviewComments,
    }));
    const reviewId = Number(Object.keys(stored.reviews).at(-1));
    const reviewPath = `/repos/plot-fixture/review-fixture/pulls/42/reviews/${reviewId}`;
    const reviewGetIndex = inlineRequests.findIndex(
      (request, index) =>
        index > inlinePostIndex && request.method === 'GET' && request.path === reviewPath,
    );
    const commentsGetIndex = inlineRequests.findIndex(
      (request, index) =>
        index > inlinePostIndex &&
        request.method === 'GET' &&
        request.path === `${reviewPath}/comments`,
    );
    assert.ok(reviewGetIndex > inlinePostIndex, 'Submission reads back the exact created review');
    assert.ok(
      commentsGetIndex > inlinePostIndex,
      'Submission reads back the exact created review comments',
    );
    assert.deepEqual(stored.reviews[reviewId], {
      id: reviewId,
      html_url: `https://github.com/plot-fixture/review-fixture/pull/42#pullrequestreview-${reviewId}`,
      user: { login: 'fixture-reviewer', avatar_url: '' },
      state: 'COMMENTED',
      body: '',
      commit_id: head,
    });
    assert.deepEqual(
      stored.comments[reviewId].map(({ path, side, line, start_line, start_side, body }) => ({
        path,
        side,
        line,
        start_line,
        start_side,
        body,
      })),
      wireComments,
    );
    assert.equal(
      await page
        .getByRole('link', { name: 'View submitted review on GitHub', exact: true })
        .getAttribute('href'),
      stored.reviews[reviewId].html_url,
    );
    report.inlineReview = {
      expectedComments,
      wireComments,
      review: stored.reviews[reviewId],
      comments: stored.comments[reviewId],
      requests: inlineRequests,
    };
    await capture('review-inline-success.png');
    dialog = await openReview();
    assert.equal(
      await dialog.getByRole('textbox', { name: /Inline comment/ }).count(),
      0,
      'Verified inline submission clears the queue',
    );
    await cancel(dialog);
    pass(
      'One inline-only POST preserves all exact multiline bodies and coordinates, verifies review/comments GET readback and clears the queue',
    );
  }
  const fixture = await app.evaluate(() => ({
    requests: globalThis.__prReviewFixture.requests,
    forbidden: globalThis.__prReviewFixture.forbidden,
  }));
  assert.deepEqual(fixture.forbidden, []);
  assert.deepEqual(pageErrors, []);
  report.requests = fixture.requests;
  report.passed = true;
  pass('No live network, AI invocation or renderer errors');
} catch (error) {
  report.error = error.stack ?? String(error);
  if (page) {
    await capture('failure.png').catch(() => {});
    report.visibleText = await page
      .locator('body')
      .textContent()
      .catch(() => 'Page unavailable');
  }
  if (app) report.requests = await requests().catch(() => []);
  process.exitCode = 1;
  console.error(report.error);
} finally {
  report.checkCount = checks.length;
  writeFileSync(join(output, 'results.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
}
