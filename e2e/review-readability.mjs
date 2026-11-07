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
const output = join(root, 'dist', 'reading-scope-v4');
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
  const panel = page.getByRole('complementary', { name: 'AI overview' });
  const scope = panel.getByRole('navigation', { name: 'Reading scope', exact: true });
  const viewAll = scope.getByRole('button', { name: 'View all', exact: true });
  const retryScope = scope.getByRole('button', {
    name: '1. Retry temporary failures',
    exact: true,
  });
  await scope.waitFor();
  assert.equal(await viewAll.getAttribute('aria-pressed'), 'true');
  const selectedBackground = await viewAll.evaluate((row) => getComputedStyle(row).backgroundColor);
  await viewAll.hover();
  assert.equal(
    await viewAll.evaluate((row) => getComputedStyle(row).backgroundColor),
    selectedBackground,
    'Hover must retain the selected scope background',
  );
  await page.mouse.move(500, 40);
  assert.equal(await page.getByRole('combobox', { name: /^(Scope|Read by change)$/ }).count(), 0);
  assert.equal(await scope.getByRole('button').count(), 14);
  await viewAll.focus();
  await page.keyboard.press('Tab');
  assert.equal(await retryScope.evaluate((row) => document.activeElement === row), true);
  assert.equal(await retryScope.evaluate((row) => getComputedStyle(row).outlineStyle), 'solid');
  await page.keyboard.press('Enter');
  assert.equal(await retryScope.getAttribute('aria-pressed'), 'true');
  await viewAll.click();
  const listLayout = await scope.evaluate((element) => ({
    width: element.clientWidth,
    height: element.clientHeight,
    scrollHeight: element.scrollHeight,
    panelWidth: element.closest('aside').clientWidth,
    rowHeights: [...element.querySelectorAll('button')].map(
      (row) => row.getBoundingClientRect().height,
    ),
    hasHorizontalOverflow: element.scrollWidth > element.clientWidth,
  }));
  assert.ok(listLayout.height <= 302 && listLayout.scrollHeight > listLayout.height);
  assert.ok(listLayout.panelWidth <= 440 && listLayout.panelWidth >= 400);
  assert.ok(listLayout.rowHeights.every((height) => height >= 58));
  assert.equal(listLayout.hasHorizontalOverflow, false);
  writeFileSync(join(output, 'list-layout.json'), JSON.stringify(listLayout, null, 2));
  await panel.getByRole('heading', { name: 'At a glance', exact: true }).waitFor();
  assert.equal(await viewAll.getAttribute('aria-pressed'), 'true');
  await panel.locator('[data-step-id="summary"] ul li').first().waitFor();
  await page.waitForFunction(() =>
    document.querySelector('.editor.modified .view-lines')?.textContent?.includes('idempotencyKey'),
  );
  await page.screenshot({ path: join(output, 'overview.png'), scale: 'css' });
  await retryScope.click();
  await panel.getByRole('heading', { name: 'Retry temporary failures', exact: true }).waitFor();
  assert.equal(await retryScope.getAttribute('aria-pressed'), 'true');
  // Native copy reads the real Monaco selection, not a fixture renderer or a DOM attribute.
  async function expectSelected(text, side) {
    await page.locator(`.editor.${side} .monaco-editor.focused`).waitFor();
    await page.keyboard.press('Meta+c');
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
    assert.equal(copied.replaceAll('\r\n', '\n'), text);
  }
  const slice = (text, start, end) =>
    text
      .split('\n')
      .slice(start - 1, end)
      .join('\n');
  await page.getByRole('button', { name: 'Next related range', exact: true }).click();
  await expectSelected(slice(after['src/notifications/deliver.ts'], 17, 19), 'modified');
  await page.keyboard.press('Shift+F7');
  await page.keyboard.press('Meta+c');
  assert.notEqual(
    await app.evaluate(({ clipboard }) => clipboard.readText()),
    slice(after['src/notifications/deliver.ts'], 17, 19),
    'F7 navigation must not be pulled back to the selected related range',
  );
  await page.getByRole('button', { name: 'Next related range', exact: true }).click();
  await expectSelected(slice(after['src/notifications/retry.ts'], 4, 8), 'modified');
  await page.getByRole('button', { name: 'Next related range', exact: true }).click();
  await expectSelected(slice(before['src/notifications/obsolete.ts'], 1, 2), 'original');
  await page.getByRole('button', { name: 'Previous related range', exact: true }).click();
  await expectSelected(slice(after['src/notifications/retry.ts'], 4, 8), 'modified');
  await panel
    .getByRole('button', { name: 'src/notifications/deliver.ts:10–15', exact: true })
    .click();
  await expectSelected(slice(after['src/notifications/deliver.ts'], 10, 15), 'modified');
  await page.getByRole('button', { name: 'Switch to unified view', exact: true }).click();
  await panel
    .getByRole('button', { name: 'src/notifications/deliver.ts:9–13', exact: true })
    .click();
  await expectSelected(slice(before['src/notifications/deliver.ts'], 9, 13), 'original');
  await page.getByRole('button', { name: 'Switch to unified view', exact: true }).waitFor();
  await panel
    .getByRole('button', { name: 'src/notifications/new-name.ts:1–2', exact: true })
    .first()
    .click();
  await expectSelected(slice(before['src/notifications/old-name.ts'], 1, 2), 'original');
  await panel
    .getByText('src/notifications/new-name.ts:999–1000', { exact: false })
    .first()
    .waitFor();
  assert.equal(
    await panel
      .getByRole('button', { name: 'src/notifications/new-name.ts:999–1000', exact: true })
      .count(),
    0,
  );
  // Clearing a scope preserves the actual source file and native inclusive selection.
  await viewAll.click();
  await page.locator('.editor.original .native-edit-context').focus();
  await expectSelected(slice(before['src/notifications/old-name.ts'], 1, 2), 'original');
  await page.screenshot({
    path: join(output, 'scope-cleared-preserves-position.png'),
    scale: 'css',
  });
  const remainingScope = scope.getByRole('button', { name: /^Other changed files \(/ });
  await remainingScope.click();
  assert.equal(await remainingScope.getAttribute('aria-pressed'), 'true');
  assert.equal(await scope.getByRole('button', { pressed: true }).count(), 1);
  const remainingContent = panel.getByRole('region', { name: /^Other changed files \(/ });
  assert.deepEqual(await remainingContent.locator('li button').allTextContents(), [navigationPath]);
  assert.equal(await panel.getByRole('textbox', { name: 'Your question', exact: true }).count(), 0);
  assert.equal(
    await page.getByRole('button', { name: 'Ask about selected code', exact: true }).count(),
    0,
  );
  await page.waitForFunction(() =>
    document.querySelector('.editor.modified .view-lines')?.textContent?.includes('inserted'),
  );
  await page.screenshot({ path: join(output, 'remaining.png'), scale: 'css' });
  await page.keyboard.press('Meta+2');
  await page.getByRole('button', { name: 'View all changed files', exact: true }).click();
  assert.equal(
    await page.getByRole('button', { name: 'View all changed files', exact: true }).count(),
    0,
  );
  await page.keyboard.press('Meta+2');
  assert.equal(await viewAll.getAttribute('aria-pressed'), 'true');
  await panel.getByRole('button', { name: /^Maximize/ }).click();
  await retryScope.click();
  assert.equal(await retryScope.getAttribute('aria-pressed'), 'true');
  await viewAll.click();
  await page.screenshot({ path: join(output, 'maximized.png'), scale: 'css' });
  await panel.getByRole('button', { name: /^Restore/ }).click();
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1150, height: 900 }),
  );
  await retryScope.click();
  const narrow = await scope.evaluate((element) => ({
    width: element.clientWidth,
    scrollWidth: element.scrollWidth,
    height: element.clientHeight,
  }));
  assert.equal(narrow.scrollWidth, narrow.width);
  assert.ok(narrow.height <= 302);
  await page.screenshot({ path: join(output, 'narrow.png'), scale: 'css' });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1600, height: 1120 }),
  );
  // This file deliberately has no related ranges: F7 must use the full diff.
  await viewAll.click();
  await panel.getByRole('button', { name: `${navigationPath}:80–81`, exact: true }).click();
  await expectSelected(slice(before[navigationPath], 80, 81), 'original');
  const originalNavigation = [];
  for (const [start, end, shortcut, expectedLine] of [
    [80, 81, 'F7', '// baseline 99'],
    [80, 81, 'Shift+F7', '// changed 80'],
    [50, 51, 'F7', '// changed 80'],
    [50, 51, 'Shift+F7', '// inserted 1'],
  ]) {
    // Reset the real modified caret so neither direction can use a stale destination.
    await page.locator('.editor.modified .native-edit-context').focus();
    await page.keyboard.press('Meta+ArrowUp');
    await expectSelected('// baseline 1\n', 'modified');
    await panel
      .getByRole('button', { name: `${navigationPath}:${start}–${end}`, exact: true })
      .click();
    await expectSelected(slice(before[navigationPath], start, end), 'original');
    await page.keyboard.press(shortcut);
    await expectSelected(`${expectedLine}\n`, 'modified');
    originalNavigation.push({
      originalRange: [start, end],
      staleModifiedLine: 1,
      shortcut,
      destinationFocus: 'modified',
      copiedDestinationLine: await app.evaluate(({ clipboard }) => clipboard.readText()),
    });
    await page.screenshot({
      path: join(output, `original-${start}-${shortcut.replace('+', '-')}.png`),
      scale: 'css',
    });
  }
  writeFileSync(
    join(output, 'original-navigation-evidence.json'),
    JSON.stringify(originalNavigation, null, 2),
  );
  await retryScope.click();
  const question = panel.getByRole('textbox', { name: 'Your question', exact: true });
  assert.equal(await question.evaluate((field) => field.closest('details') === null), true);
  await question.fill('What happens if the provider keeps returning 503?');
  await question.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(output, 'question.png'), scale: 'css' });
  const visual = panel.locator('[data-step-id="architecture"]');
  await viewAll.click();
  await visual.getByRole('button', { name: 'Enlarge diagrams', exact: true }).click();
  await page.getByRole('button', { name: 'Side by side', exact: true }).click();
  const map = page.getByRole('img', {
    name: 'A retry boundary around delivery · After',
    exact: true,
  });
  await map.getByRole('button').filter({ hasText: 'Retry policy' }).waitFor();
  assert.equal(await map.locator('rect[width="3"]').count(), 0);
  await page.screenshot({ path: join(output, 'map.png'), scale: 'css' });
  await visual.locator('h3 button').click();
  await panel.locator('[data-step-id="readingOrder"] h3 button').click();
  await scope.evaluate((field) => field.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: join(output, 'reading.png'), scale: 'css' });
  await retryScope.click();
  const diffResponse = await page.evaluate(async () =>
    window.plot.getPullRequestDiff({
      host: 'github.com',
      owner: 'plot-demo',
      repo: 'notification-service',
      number: 42,
    }),
  );
  assert.equal(diffResponse.ok, true);
  await app.evaluate(({ ipcMain }, diff) => {
    ipcMain.removeHandler('plot:getPullRequestDiff');
    ipcMain.handle('plot:getPullRequestDiff', async () => ({
      ok: true,
      value: { ...diff, head: 'f'.repeat(40) },
    }));
  }, diffResponse.value);
  await page.keyboard.press('Meta+r');
  await panel
    .getByText(
      'This overview belongs to a different revision. Generate again to review the current changes.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    await page.getByRole('button', { name: 'Next related range', exact: true }).count(),
    0,
  );
  assert.equal(await panel.getByRole('textbox', { name: 'Your question', exact: true }).count(), 0);
  assert.equal(
    await panel.getByRole('button', { name: /src\/notifications\/deliver.ts:/ }).count(),
    0,
  );
  await panel.getByRole('button', { name: 'View all', exact: true }).click();
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify(
      {
        passed: true,
        checks: [
          'native Monaco before/after inclusive range selections',
          'F7 navigation stays independent of related range selection',
          'F7 and Shift+F7 use focused original coordinates with offset hunks and transfer destination focus',
          'original evidence between hunks navigates the full diff, including insertion and deletion anchors',
          'model-claimed invalid citations remain non-navigable',
          'related ranges across files and deletion-only baseline',
          'renamed baseline path resolution',
          'baseline link restores side-by-side view',
          'stale revision hides evidence and actions with persistent scope exit',
          'structured summary',
          'initial whole view and one visible reading-scope list without duplicate dropdowns',
          'bounded twelve-unit list at 440px panel width with full-size rows and no horizontal clipping',
          'selected background survives hover',
          'clearing scope retains native source selection in the actually viewed renamed file',
          'remaining files have their own selected scope, truthful actual file list and no unsupported activities',
          'hidden-panel escape and maximized-panel all/unit controls',
          'narrow-window list remains readable',
          'always-visible question composer',
          'map without decorative stripes',
          'no renderer errors',
        ],
        screenshots: [
          'overview.png',
          'remaining.png',
          'scope-cleared-preserves-position.png',
          'maximized.png',
          'narrow.png',
          'question.png',
          'map.png',
        ].map((name) => join(output, name)),
      },
      null,
      2,
    ),
  );
} catch (error) {
  await page?.screenshot({ path: join(output, 'failure.png'), scale: 'css' });
  console.error(
    await page?.evaluate(() => ({
      active: document.activeElement?.outerHTML,
      editors: [...document.querySelectorAll('.editor.original [tabindex]')].map((element) => ({
        tag: element.tagName,
        className: element.className,
        role: element.getAttribute('role'),
        visible: element.getBoundingClientRect().height,
      })),
    })),
  );
  throw error;
} finally {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
}
