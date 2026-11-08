import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';
import { after, before, overview } from './demo-fixture.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'plot-readability-')));
const profile = join(scratch, 'profile');
const repository = join(scratch, 'notification-service');
const output = join(root, 'dist', 'input-workflow', 'native');
for (const dir of [profile, repository, output]) mkdirSync(dir, { recursive: true });
const git = (...args) =>
  execFileSync('git', ['-C', repository, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  }).trim();
function files(values) {
  for (const [path, text] of Object.entries(values)) {
    mkdirSync(dirname(join(repository, path)), { recursive: true });
    writeFileSync(join(repository, path), text);
  }
}
git('init', '-q', '-b', 'main');
git('config', 'user.name', 'Plot Demo');
git('config', 'user.email', 'demo@example.com');
before['src/notifications/obsolete.ts'] =
  'export const obsolete = true;\nexport const reason = "legacy";\n';
before['src/notifications/old-name.ts'] =
  'export const identity = "stable";\nexport const owner = "service";\n';
after['src/notifications/new-name.ts'] =
  'export const identity = "stable";\nexport const owner = "delivery";\n';
// Offset hunks distinguish original coordinates from a stale modified caret.
const navigationPath = 'src/notifications/navigation.ts';
before[navigationPath] =
  `${Array.from({ length: 120 }, (_, index) => `// baseline ${index + 1}`).join('\n')}\n`;
const navigationLines = before[navigationPath].trimEnd().split('\n');
navigationLines.splice(109, 1, '// changed 110');
navigationLines.splice(99, 2);
navigationLines.splice(79, 1, '// changed 80');
navigationLines.splice(
  9,
  0,
  ...Array.from({ length: 10 }, (_, index) => `// inserted ${index + 1}`),
);
after[navigationPath] = `${navigationLines.join('\n')}\n`;
files(before);
git('add', '.');
git('commit', '-qm', 'Deliver notifications');
const base = git('rev-parse', 'HEAD');
git('switch', '-qc', 'reliable-delivery');
files(after);
rmSync(join(repository, 'src/notifications/obsolete.ts'));
rmSync(join(repository, 'src/notifications/old-name.ts'));
git('add', '.');
git('commit', '-qm', 'Retry notifications with a stable delivery identity');
const head = git('rev-parse', 'HEAD');
const stats = git('diff', '--numstat', base, head)
  .split('\n')
  .map((line) => line.split('\t'));
const additions = stats.reduce((sum, row) => sum + Number(row[0]), 0);
const deletions = stats.reduce((sum, row) => sum + Number(row[1]), 0);
writeFileSync(
  join(profile, 'preferences.json'),
  JSON.stringify({
    languages: { app: 'en', review: 'en' },
    appearance: { theme: 'dark', codeFont: { family: 'JetBrains Mono', size: 12 }, colors: {} },
    'layout.sizes': { sidebar: 220, review: 440 },
  }),
);
const review = {
  ...overview,
  summary: `${overview.summary}\n\n- **Bounded retries** keep temporary failures recoverable.\n- A stable event ID protects delivery identity.`,
  changes: [
    {
      title: 'Navigate offset differences',
      before: 'Baseline evidence is separate from ordinary difference navigation.',
      after: '',
      beforeLocation: { path: navigationPath, line: 80, endLine: 81 },
    },
    {
      title: 'Navigate from unchanged baseline evidence',
      before: 'Evidence can sit between differences.',
      after: '',
      beforeLocation: { path: navigationPath, line: 50, endLine: 51 },
    },
    {
      ...overview.changes[0],
      beforeLocation: { path: 'src/notifications/deliver.ts', line: 9, endLine: 13 },
      afterLocation: { path: 'src/notifications/deliver.ts', line: 10, endLine: 15 },
    },
    {
      title: 'Remove the obsolete entry',
      before: 'The legacy entry existed.',
      after: '',
      beforeLocation: { path: 'src/notifications/obsolete.ts', line: 1, endLine: 2 },
    },
    {
      title: 'Rename the owner module',
      before: 'The owner lived under the old name.',
      after: 'Delivery owns the module.',
      beforeLocation: { path: 'src/notifications/old-name.ts', line: 1, endLine: 2 },
      afterLocation: {
        path: 'src/notifications/new-name.ts',
        line: 999,
        endLine: 1000,
        verified: true,
      },
    },
  ],
  units: [
    {
      id: 'retry',
      title: 'Retry temporary failures',
      summary: overview.summary,
      rationale: 'Recover temporary provider failures without changing delivery identity.',
      rationaleEvidence: 'description',
      files: ['deliver.ts', 'retry.ts', 'retry.test.ts', 'obsolete.ts', 'new-name.ts'].map(
        (file) => ({
          path: `src/notifications/${file}`,
          role: file.includes('.test.') ? 'test' : 'implementation',
          reason: 'Implements or checks retry behavior.',
          ranges:
            file === 'deliver.ts'
              ? [
                  { startLine: 10, endLine: 15 },
                  { startLine: 17, endLine: 19 },
                ]
              : file === 'retry.ts'
                ? [{ startLine: 4, endLine: 8 }]
                : file === 'new-name.ts'
                  ? [{ startLine: 1, endLine: 2 }]
                  : [],
          beforeRanges: file === 'obsolete.ts' ? [{ startLine: 1, endLine: 2 }] : [],
        }),
      ),
      changeTitles: [
        overview.changes[0].title,
        'Remove the obsolete entry',
        'Rename the owner module',
      ],
      visualTitles: overview.visuals.map((visual) => visual.title),
      simulationIds: [],
      reviewPointTitles: overview.reviewPoints.map((point) => point.title),
    },
  ],
};
// A bounded long-list fixture: saved, source-validated units, never a live AI request.
for (let index = 2; index <= 12; index++) {
  review.units.push({
    ...review.units[0],
    id: `retry-${index}`,
    title: `Retry reading purpose ${index}`,
    summary: 'Read the implementation and its boundary tests together.',
  });
}
const reviewPath = join(
  profile,
  `reviews/github.com/plot-demo/notification-service/42-${head}-en.json`,
);
mkdirSync(dirname(reviewPath), { recursive: true });
writeFileSync(
  reviewPath,
  JSON.stringify({
    format: 2,
    language: 'en',
    mergeBase: base,
    head,
    createdAt: new Date().toISOString(),
    review,
  }),
);
const cache = join(profile, 'repositories/github.com/plot-demo/notification-service.git');
mkdirSync(dirname(cache), { recursive: true });
execFileSync('git', ['clone', '--bare', '-q', repository, cache]);
// Leave an uncommitted change for the separate local-work capture.
writeFileSync(
  join(repository, 'src/notifications/retry.ts'),
  after['src/notifications/retry.ts']
    .replace('MAX_ATTEMPTS = 3', 'MAX_ATTEMPTS = 4')
    .replace('BASE_DELAY_MS = 500', 'BASE_DELAY_MS = 250'),
);
let app;
let page;
const errors = [];
try {
  app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [`--user-data-dir=${profile}`, root],
  });
  await app.firstWindow();
  await app.evaluate(
    ({ BrowserWindow, dialog, net, shell }, data) => {
      BrowserWindow.getAllWindows()[0].setBounds({ width: 1600, height: 1120 });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [data.repository] });
      shell.openExternal = async () => {};
      const originalFetch = net.fetch.bind(net);
      net.fetch = async (url) => {
        const address = new URL(url);
        if (address.protocol === 'file:') return originalFetch(url);
        if (address.hostname !== 'api.github.com') return new Response('', { status: 404 });
        const user = { login: 'plot-demo', avatar_url: '' };
        const pull = {
          number: 42,
          title: 'Retry notifications without duplicate deliveries',
          body: 'Retry temporary HTTP failures with backoff and a stable event identity.',
          html_url: 'https://github.com/plot-demo/notification-service/pull/42',
          updated_at: new Date().toISOString(),
          node_id: 'PR_demo42',
          state: 'open',
          draft: false,
          merged: false,
          merged_at: null,
          user,
          base: {
            ref: 'main',
            sha: data.base,
            repo: { name: 'notification-service', owner: { login: 'plot-demo' } },
          },
          head: { ref: 'reliable-delivery', sha: data.head },
          additions: data.additions,
          deletions: data.deletions,
          changed_files: 3,
        };
        let value;
        if (address.pathname === '/user') value = user;
        else if (address.pathname === '/search/issues')
          value = {
            total_count: 1,
            items: [
              {
                ...pull,
                repository_url: 'https://api.github.com/repos/plot-demo/notification-service',
                pull_request: {
                  url: 'https://api.github.com/repos/plot-demo/notification-service/pulls/42',
                  merged_at: null,
                },
              },
            ],
          };
        else if (address.pathname.endsWith('/pulls/42')) value = pull;
        else if (address.pathname.includes('/compare/'))
          value = { merge_base_commit: { sha: data.base } };
        else if (address.pathname === '/user/repos') value = [];
        else return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(value), {
          headers: { 'Content-Type': 'application/json' },
        });
      };
    },
    { repository, base, head, additions, deletions },
  );
  await app.evaluate(({ ipcMain }) => {
    globalThis.__inputRequests = [];
    for (const method of [
      'startReview',
      'cancelReview',
      'askReview',
      'verifyReview',
      'cancelReviewActivity',
      'runReviewExecution',
      'cancelReviewExecution',
      'startLocalReview',
      'cancelLocalReview',
    ]) {
      ipcMain.removeHandler(`plot:${method}`);
      ipcMain.handle(`plot:${method}`, () => {
        globalThis.__inputRequests.push(method);
        throw new Error('Navigation must not invoke AI or execution');
      });
    }
    for (const method of ['detectAiProviders', 'listAiModels']) {
      ipcMain.removeHandler(`plot:${method}`);
      ipcMain.handle(`plot:${method}`, () => ({ ok: true, value: [] }));
    }
  });
  page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.getByRole('heading', { name: 'Open changes', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Settings', exact: false }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Accounts', exact: true }).click();
  await settings.getByRole('button', { name: 'Use a personal access token', exact: false }).click();
  await settings
    .getByLabel('Personal access token', { exact: true })
    .fill('illustrative-demo-token-not-a-credential');
  await settings.getByRole('button', { name: 'Connect', exact: true }).click();
  await settings.getByText('plot-demo', { exact: true }).first().waitFor();
  await settings.getByRole('button', { name: 'Close settings' }).click();
  await settings.waitFor({ state: 'hidden' });
  await page;
  await page
    .getByRole('button', { name: /Retry notifications without/ })
    .first()
    .click();
  await page.locator('.editor.modified .view-lines').waitFor();
  const tree = page.getByRole('tree');
  await tree.getByRole('treeitem').filter({ hasText: 'deliver.ts' }).focus();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(700);
  assert.equal(
    await page.evaluate(() => !!document.activeElement?.closest('[role="tree"]')),
    true,
    'Async diff preview must retain tree focus',
  );
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(700);
  assert.equal(
    await page.evaluate(() => !!document.activeElement?.closest('[role="tree"]')),
    true,
    'Repeated arrows must stay in the tree',
  );
  await page.keyboard.press('F6');
  assert.equal(
    await page.evaluate(() => !!document.activeElement?.closest('.monaco-editor')),
    true,
    'First focus-cycle entry targets the editor, not its toolbar',
  );
  const panel = page.getByRole('complementary', { name: 'AI overview' });
  const cite = (start, end) =>
    panel.getByRole('button', { name: `${navigationPath}:${start}–${end}`, exact: true });
  async function copied() {
    await page.keyboard.press('Meta+c');
    return (await app.evaluate(({ clipboard }) => clipboard.readText())).replaceAll('\r\n', '\n');
  }
  const slice = (text, start, end) =>
    text
      .split('\n')
      .slice(start - 1, end)
      .join('\n');
  await cite(80, 81).click();
  assert.equal(await copied(), slice(before[navigationPath], 80, 81));
  const originalViewport = await page
    .locator('.editor.original .scrollbar.vertical .slider')
    .evaluate((element) => element.style.top);
  await cite(50, 51).click();
  assert.equal(await copied(), slice(before[navigationPath], 50, 51));
  await page.keyboard.press('Meta+[');
  await page.waitForTimeout(400);
  assert.equal(
    await copied(),
    slice(before[navigationPath], 80, 81),
    'Back restores the actual original-side selection, not only the file',
  );
  assert.equal(
    await page
      .locator('.editor.original .scrollbar.vertical .slider')
      .evaluate((element) => element.style.top),
    originalViewport,
    'Back restores the original editor viewport',
  );
  await page.keyboard.press('Meta+]');
  await page.waitForTimeout(400);
  assert.equal(await copied(), slice(before[navigationPath], 50, 51));
  const question = panel.getByRole('textbox', { name: 'Your question', exact: true });
  await question.fill('Keep this draft');
  await panel.getByRole('button', { name: /^Maximize/ }).click();
  const selectedBefore = await page
    .locator('[role="treeitem"][aria-selected="true"]')
    .textContent();
  await page.keyboard.press('Control+Shift+ArrowRight');
  assert.equal(
    await page.locator('[role="treeitem"][aria-selected="true"]').textContent(),
    selectedBefore,
    'Hidden workspace commands must be inert',
  );
  await question.focus();
  await question.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  assert.equal(await page.locator('[data-maximized="review"]').count(), 1);
  await page.keyboard.press('Escape');
  assert.equal(
    await page.locator('[data-maximized="review"]').count(),
    0,
    'Escape restores instead of toggling',
  );
  assert.equal(await question.inputValue(), 'Keep this draft');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-maximized="review"]').count(), 0);
  await cite(80, 81).click();
  await page.keyboard.press('F6');
  assert.equal(
    await page.evaluate(() => !!document.activeElement?.closest('[data-input-region="ai"]')),
    true,
    'F6 enters the next visible region',
  );
  await page.keyboard.press('F6');
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest('[role="tree"]')), true);
  await page.keyboard.press('F6');
  assert.equal(
    await copied(),
    slice(before[navigationPath], 80, 81),
    'Region cycling retains original-side selection',
  );
  await page.keyboard.press('Shift+F6');
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest('[role="tree"]')), true);
  await question.focus();
  await page.keyboard.press('Meta+Shift+p');
  const palette = page.getByRole('dialog', { name: 'Commands', exact: true });
  await palette.waitFor();
  assert.equal(
    await palette
      .getByRole('option')
      .first()
      .evaluate(
        (option) =>
          Math.abs(option.getBoundingClientRect().width - option.parentElement.clientWidth) <= 1,
      ),
    true,
    'Command rows span the available result width',
  );
  await page.screenshot({ path: join(output, 'command-search.png'), scale: 'css' });
  const commandQuery = palette.getByRole('combobox');
  const steps = Math.min(15, (await palette.getByRole('option').count()) - 1);
  for (let i = 0; i < steps; i++) await page.keyboard.press('ArrowDown');
  assert.equal(
    await palette.getByRole('option', { selected: true }).evaluate((option) => {
      const list = option.parentElement.getBoundingClientRect();
      const row = option.getBoundingClientRect();
      return row.top >= list.top && row.bottom <= list.bottom;
    }),
    true,
    'Keyboard-highlighted commands remain visible in the result list',
  );
  await commandQuery.fill('Next difference');
  assert.equal(await palette.getByRole('option').count(), 1);
  await page.keyboard.press('Escape');
  assert.equal(await question.evaluate((element) => document.activeElement === element), true);
  await page.keyboard.press('Meta+p');
  const quick = page.getByRole('dialog', { name: 'Changed files', exact: true });
  await quick.getByRole('combobox').fill('retry.test');
  assert.equal(await quick.getByRole('option').count(), 1);
  await page.keyboard.press('Escape');
  assert.equal(await question.evaluate((element) => document.activeElement === element), true);
  await cite(80, 81).click();
  const session = await page.context().newCDPSession(page);
  await cite(50, 51).click();
  for (const [button, expected] of [
    ['back', 80],
    ['forward', 50],
    ['back', 80],
    ['forward', 50],
  ]) {
    await session.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: 600,
      y: 250,
      button,
      buttons: button === 'back' ? 8 : 16,
      clickCount: 1,
    });
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: 600,
      y: 250,
      button,
      buttons: 0,
      clickCount: 1,
    });
    await page.waitForTimeout(150);
    assert.equal(
      await copied(),
      slice(before[navigationPath], expected, expected + 1),
      'One side-button press traverses exactly one location',
    );
  }
  await page.keyboard.press('Meta+[');
  assert.equal(await copied(), slice(before[navigationPath], 80, 81));
  await page.keyboard.press('Meta+]');
  assert.equal(await copied(), slice(before[navigationPath], 50, 51));
  await page.keyboard.press('Meta+[');
  await panel
    .getByRole('button', { name: 'src/notifications/deliver.ts:9–13', exact: true })
    .click();
  await page.keyboard.press('Meta+]');
  assert.equal(
    await copied(),
    slice(before['src/notifications/deliver.ts'], 9, 13),
    'A new citation truncates forward history',
  );
  await cite(80, 81).click();
  await page.keyboard.press('Meta+Shift+p');
  await palette.getByRole('combobox').fill('Next difference');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  assert.equal(
    await copied(),
    '// baseline 99\n',
    'A same-file palette action must retain its modified-side destination focus',
  );
  await page.getByRole('button', { name: 'Ignore whitespace', exact: true }).click();
  await page.waitForTimeout(250);
  await page.locator('.editor.modified .native-edit-context').focus();
  assert.equal(
    await copied(),
    '// baseline 99\n',
    'A completed history restore must not replay on later diff recomputation',
  );
  const scope = panel.getByRole('navigation', { name: 'Reading scope', exact: true });
  await cite(80, 81).click();
  const quickOpenEvidence = [];
  const scopeBeforeCancel = await scope.textContent();
  const sourceBeforeCancel = await copied();
  await panel.getByRole('button', { name: /^Maximize/ }).click();
  await question.focus();
  await page.keyboard.press('Meta+p');
  await quick.getByRole('combobox').fill('retry.ts');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-maximized="review"]').count(), 1);
  assert.equal(await scope.textContent(), scopeBeforeCancel);
  assert.equal(await question.evaluate((element) => document.activeElement === element), true);
  await page.keyboard.press('Escape');
  await page.locator('.editor.original .native-edit-context').focus();
  assert.equal(await copied(), sourceBeforeCancel, 'Quick-open cancellation preserves source');
  quickOpenEvidence.push({
    action: 'cancel',
    maximizedPreserved: true,
    scopePreserved: true,
    sourcePreserved: true,
    focusPreserved: true,
  });
  for (const path of [navigationPath, 'src/notifications/retry.ts']) {
    await panel.getByRole('button', { name: /^Maximize/ }).click();
    await question.focus();
    await page.keyboard.press('Meta+p');
    await quick.getByRole('combobox').fill(path);
    await page.keyboard.press('Enter');
    await quick.waitFor({ state: 'hidden' });
    assert.equal(
      await page.locator('[data-maximized="review"]').count(),
      0,
      `Quick-open must reveal ${path}`,
    );
    await page.locator('.editor.modified .view-lines').waitFor({ state: 'visible' });
    await page.waitForFunction(
      () =>
        !!document.activeElement?.closest('.monaco-editor:not([hidden])') &&
        !document.activeElement?.closest('[hidden]'),
    );
    assert.match(
      await page.locator('[role="treeitem"][aria-selected="true"]').textContent(),
      new RegExp(path.split('/').at(-1).replaceAll('.', '\\.')),
    );
    const action = path === navigationPath ? 'same-file' : 'different-file';
    await page.screenshot({ path: join(output, `quick-open-${action}.png`), scale: 'css' });
    quickOpenEvidence.push({
      action,
      path,
      editorVisible: true,
      editorFocused: true,
    });
  }
  writeFileSync(
    join(output, 'quick-open-review-fix.json'),
    JSON.stringify({ passed: true, evidence: quickOpenEvidence }, null, 2),
  );
  await cite(80, 81).click();
  await scope.getByRole('button', { name: '1. Retry temporary failures', exact: true }).click();
  const relatedHistoryEvidence = [];
  const relatedNavigation = page.getByRole('navigation', { name: 'Related ranges' });
  const nextRelated = page.getByRole('button', { name: 'Next related range', exact: true });
  const previousRelated = page.getByRole('button', { name: 'Previous related range', exact: true });
  async function relatedVisit(action, ordinal, file, start, end) {
    await page.waitForTimeout(350);
    const selected = await copied();
    assert.equal(
      selected,
      slice(after[`src/notifications/${file}`], start, end),
      `${action} restores source`,
    );
    assert.match(
      await relatedNavigation.textContent(),
      new RegExp(`${ordinal} / 5`),
      `${action} restores related ordinal`,
    );
    assert.equal(await previousRelated.isEnabled(), ordinal > 1);
    assert.equal(await nextRelated.isEnabled(), ordinal < 5);
    relatedHistoryEvidence.push({
      action,
      ordinal,
      file,
      start,
      end,
      selected,
      previousEnabled: ordinal > 1,
      nextEnabled: ordinal < 5,
    });
  }
  await relatedVisit('initial', 1, 'deliver.ts', 10, 15);
  await panel.getByRole('button', { name: /^Maximize/ }).click();
  await question.focus();
  await page.keyboard.press('Meta+p');
  await quick.getByRole('combobox').fill(navigationPath);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-maximized="review"]').count(), 1);
  assert.equal(await question.evaluate((element) => document.activeElement === element), true);
  assert.equal(
    await scope
      .getByRole('button', { name: '1. Retry temporary failures', exact: true })
      .getAttribute('aria-pressed'),
    'true',
  );
  await page.keyboard.press('Escape');
  await page.locator('.editor.modified .native-edit-context').focus();
  await relatedVisit('selected-scope-quick-open-cancel', 1, 'deliver.ts', 10, 15);
  await nextRelated.click();
  await relatedVisit('next-same-file', 2, 'deliver.ts', 17, 19);
  await page.keyboard.press('Meta+[');
  await relatedVisit('back-same-file', 1, 'deliver.ts', 10, 15);
  await page.keyboard.press('Meta+]');
  await relatedVisit('forward-same-file', 2, 'deliver.ts', 17, 19);
  await nextRelated.click();
  await relatedVisit('next-across-files', 3, 'retry.ts', 4, 8);
  await page.keyboard.press('Meta+[');
  await relatedVisit('back-across-files', 2, 'deliver.ts', 17, 19);
  await page.keyboard.press('Meta+]');
  await relatedVisit('forward-across-files', 3, 'retry.ts', 4, 8);
  await previousRelated.click();
  await relatedVisit('previous-after-forward', 2, 'deliver.ts', 17, 19);
  await page.keyboard.press('Meta+[');
  await relatedVisit('back-to-later-range', 3, 'retry.ts', 4, 8);
  await page.keyboard.press('Meta+[');
  await page.keyboard.press('Meta+[');
  await relatedVisit('back-to-first', 1, 'deliver.ts', 10, 15);
  await nextRelated.click();
  await relatedVisit('continue-after-back', 2, 'deliver.ts', 17, 19);
  await page.keyboard.press('Meta+[');
  await relatedVisit('reset-to-first', 1, 'deliver.ts', 10, 15);
  writeFileSync(
    join(output, 'related-history-review-fix.json'),
    JSON.stringify({ passed: true, evidence: relatedHistoryEvidence }, null, 2),
  );
  await page.getByRole('button', { name: 'Next related range', exact: true }).click();
  assert.equal(await copied(), slice(after['src/notifications/deliver.ts'], 17, 19));
  await page.keyboard.press('Meta+Shift+p');
  await palette.getByRole('combobox').fill('Next related range');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(350);
  assert.equal(
    await copied(),
    slice(after['src/notifications/retry.ts'], 4, 8),
    'Palette execution keeps editor destination focus',
  );
  await scope.getByRole('button', { name: 'View all', exact: true }).click();
  await page.keyboard.press('Meta+[');
  assert.equal(
    await scope
      .getByRole('button', { name: '1. Retry temporary failures', exact: true })
      .getAttribute('aria-pressed'),
    'true',
  );
  assert.equal(
    await copied(),
    slice(after['src/notifications/retry.ts'], 4, 8),
    'Scope Back restores the actual source selection',
  );
  await page.keyboard.press('Meta+]');
  assert.equal(
    await scope.getByRole('button', { name: 'View all', exact: true }).getAttribute('aria-pressed'),
    'true',
  );
  await page.evaluate(() => {
    const file = [...document.querySelectorAll('[role="treeitem"]')].find((element) =>
      element.textContent?.includes('new-name.ts'),
    );
    file?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const maximize = [...document.querySelectorAll('aside[aria-label="AI overview"] button')].find(
      (element) => element.textContent?.includes('Maximize'),
    );
    maximize?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await page.waitForTimeout(600);
  assert.equal(
    await page.evaluate(() => !!document.activeElement?.closest('[hidden]')),
    false,
    'Asynchronous diff work cannot focus a hidden workspace',
  );
  await page.keyboard.press('Escape');
  await cite(80, 81).click();
  await page.keyboard.press('Meta+f');
  await page.locator('.find-widget.visible').waitFor();
  await page.keyboard.press('Meta+Shift+Quote');
  assert.equal(await page.locator('[data-maximized="review"]').count(), 1);
  await page.keyboard.press('Escape');
  assert.equal(
    await page.locator('[data-maximized="review"]').count(),
    0,
    'Hidden Monaco widgets cannot retain Escape ownership',
  );
  await page.locator('.editor.original .native-edit-context').focus();
  await page.keyboard.press('Escape');
  await scope.getByRole('button', { name: '1. Retry temporary failures', exact: true }).click();
  await page.getByRole('button', { name: 'Next related range', exact: true }).click();
  await page.getByRole('button', { name: 'Next related range', exact: true }).click();
  await page.keyboard.press('Meta+Shift+p');
  await palette.getByRole('combobox').fill('Open a local repository');
  await page.keyboard.press('Enter');
  await page.getByRole('radio', { name: 'Uncommitted only' }).waitFor();
  await page.locator('.editor.modified .view-lines').waitFor();
  await page.getByRole('radio', { name: 'Selected commits', exact: true }).check();
  const chosenCommit = page.getByRole('checkbox', {
    name: /Retry notifications with a stable delivery identity/,
  });
  await chosenCommit.check();
  await page.locator('.editor.modified .view-lines').waitFor();
  await page.keyboard.press('Meta+p');
  await quick.getByRole('combobox').fill('navigation.ts');
  await page.keyboard.press('Enter');
  await page
    .getByRole('button', { name: 'Collapse unchanged fragments', pressed: true, exact: true })
    .click();
  await page.waitForTimeout(300);
  await page.locator('.editor.original .native-edit-context').focus();
  await page.keyboard.press('Meta+ArrowUp');
  for (let i = 1; i < 50; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  const localSelection = await copied();
  assert.equal(localSelection, '// baseline 50\n');
  await page.keyboard.press('Meta+p');
  await quick.getByRole('combobox').fill('deliver.ts');
  await page.keyboard.press('Enter');
  await page.locator('.editor.modified .view-lines').waitFor();
  await page.keyboard.press('Meta+[');
  await page.waitForTimeout(400);
  assert.equal(await copied(), localSelection, 'Local history restores original source selection');
  assert.equal(await chosenCommit.isChecked(), true);
  assert.equal(
    await page.getByRole('checkbox', { checked: true }).count(),
    1,
    'Local history does not widen selected commits',
  );
  await page.getByRole('radio', { name: 'Uncommitted only' }).check();
  await page.locator('.editor.modified .view-lines').waitFor();
  await page.keyboard.press('Meta+[');
  await chosenCommit.waitFor();
  assert.equal(await chosenCommit.isChecked(), true);
  await page.waitForTimeout(400);
  assert.equal(
    await copied(),
    localSelection,
    'Comparison transition Back restores exact selected commits and code',
  );
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Meta+[');
    await page.waitForTimeout(300);
  }
  await page
    .getByRole('heading', { name: 'Retry notifications without duplicate deliveries', exact: true })
    .waitFor();
  assert.equal(
    await copied(),
    slice(after['src/notifications/retry.ts'], 4, 8),
    'Cross-target history returns to PR source',
  );
  await panel.getByRole('button', { name: /^Maximize/ }).click();
  await page.keyboard.press('Meta+Shift+p');
  await palette.getByRole('combobox').fill('Next difference');
  assert.equal(
    await palette.getByRole('option').count(),
    0,
    'Palette excludes hidden workspace actions',
  );
  await palette
    .getByRole('combobox')
    .dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  assert.equal(await palette.isVisible(), true);
  await page.keyboard.press('Escape');
  assert.equal(
    await page.locator('[data-maximized="review"]').count(),
    1,
    'Palette Escape has only one owner',
  );
  await page.keyboard.press('Meta+Shift+p');
  await palette.getByRole('combobox').fill('View all changed files');
  assert.equal(
    await palette.getByRole('option').count(),
    1,
    'View all remains available in maximized reading',
  );
  await page.keyboard.press('Enter');
  assert.equal(
    await scope.getByRole('button', { name: 'View all', exact: true }).getAttribute('aria-pressed'),
    'true',
  );
  assert.equal(await page.locator('[data-maximized="review"]').count(), 1);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settingsAgain = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settingsAgain.getByRole('button', { name: 'Keymap', exact: true }).click();
  await settingsAgain
    .getByRole('button', { name: 'Add a shortcut for Next difference', exact: true })
    .click();
  const recorder = settingsAgain.getByRole('button', {
    name: 'Press the new shortcut for Next difference',
    exact: true,
  });
  await recorder.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  assert.equal(await recorder.isVisible(), true);
  await page.keyboard.press('Escape');
  assert.equal(
    await settingsAgain.isVisible(),
    true,
    'Recorder Escape cancels recording, not Settings',
  );
  await page.keyboard.press('Escape');
  // Native close hides the role before React unmounts and releases shortcut ownership.
  await page.locator('dialog[aria-labelledby="settings-title"]').waitFor({ state: 'detached' });
  assert.equal(
    await page.locator('[data-maximized="review"]').count(),
    1,
    'Settings dismissal cannot also restore AI',
  );
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-maximized="review"]').count(), 0);
  await page
    .getByRole('complementary', { name: 'Changed files', exact: true })
    .getByRole('button', { name: 'Pull requests', exact: true })
    .click();
  const addRepository = page.getByRole('button', { name: 'Add a repository', exact: true });
  await addRepository.click();
  const repositoryInput = page.getByRole('textbox', { name: 'Repository to add', exact: true });
  await repositoryInput.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  assert.equal(await repositoryInput.isVisible(), true);
  await page.keyboard.press('Escape');
  await repositoryInput.waitFor({ state: 'hidden' });
  assert.equal(
    await addRepository.evaluate((element) => document.activeElement === element),
    true,
    'Popover cancellation returns focus to its anchor',
  );
  await page.keyboard.press('Meta+[');
  await panel.waitFor();
  const forbiddenRequests = await app.evaluate(() => globalThis.__inputRequests);
  assert.deepEqual(forbiddenRequests, []);
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(output, 'input-workflow.png'), scale: 'css' });
  const checks = [
    'tree preview retains focus after repeated arrows and asynchronous diff loading',
    'first focus-cycle entry targets the real editor',
    'native original-side inclusive selection and viewport history',
    'same-file different citations and fresh-jump forward invalidation',
    'trusted Chromium CDP Back/Forward and mapped Command brackets each traverse once',
    'Escape restores only maximized AI and preserves question drafts',
    'hidden workspace commands and hidden Monaco widgets cannot own input',
    'visible-region cycles retain original-side selection',
    'command and changed-file search cancel with focus restoration',
    'maximized quick-open reveals and focuses different-file and same-file selections',
    'maximized quick-open cancellation preserves source, reading scope and AI focus',
    'related-range Back/Forward restores ordinal, availability and navigation continuation',
    'command search scrolls the active keyboard result into view',
    'same-file palette F7 retains its modified-side destination focus',
    'completed history restores do not replay after diff option changes',
    'related-range palette commands preserve ordinary F7 behavior',
    'reading-scope history restores the source without a new AI request',
    'local histories restore exact original source and checked commits',
    'local comparison mode changes and PR/local target round trips',
    'maximized palette availability and View all',
    'palette, shortcut recorder, Settings and repository-popover Escape ownership',
    'zero AI start/cancel or execution requests and no renderer errors',
  ];
  const result = {
    passed: true,
    checks,
    checkCount: checks.length,
    pageErrors: errors,
    forbiddenRequests,
    physicalHardware: 'Not tested: Chromium injection is not physical MX input',
    screenshots: ['input-workflow.png', 'command-search.png'].map((name) => join(output, name)),
  };
  writeFileSync(join(output, 'results.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(
    await page?.evaluate(() => ({
      active: document.activeElement?.outerHTML,
      widgets: [
        ...document.querySelectorAll(
          'dialog[open], [popover]:popover-open, .find-widget.visible, .quick-input-widget, .monaco-editor .context-view:not(:empty)',
        ),
      ].map((element) => ({
        html: element.outerHTML.slice(0, 350),
        hidden: !!element.closest('[hidden]'),
        rects: element.getClientRects().length,
      })),
    })),
  );
  await page?.screenshot({ path: join(output, 'failure.png'), scale: 'css' });
  throw error;
} finally {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
}
