import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// These are local Plot screenshots, not a GitHub pixel-parity fixture.
const markdownBody = (title) => `# ${title}

**Strong review** and *emphasis*, ~~obsolete~~, and \`inline code\`.
[Safe documentation](https://example.invalid/review)

- First list item
- Second list item

1. Ordered item
2. Another item

> Quoted rationale

\`\`\`ts
const markdown = "raw **not HTML**";
\`\`\`

| Column | Result |
| --- | --- |
| Markdown | Preserved |

- [x] Checked task
- [ ] Open task

Keep  two  spaces and **literal source**.`;

export async function markdownGate(ctx) {
  const {
    app: getApp,
    page: getPage,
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
  } = ctx;
  let app = getApp();
  let page = getPage();
  const expected = {
    body: markdownBody('Summary Markdown fixture'),
    event: 'COMMENT',
    comments: [
      {
        path: 'sample.ts',
        side: 'RIGHT',
        startLine: 2,
        endLine: 3,
        body: markdownBody('First inline Markdown fixture'),
      },
      {
        path: 'sample.ts',
        side: 'RIGHT',
        startLine: 8,
        endLine: 9,
        body: '## Second independent inline\n\n**Separate body**, *separate state*, and `raw` text.',
      },
    ],
  };
  report.markdown = {
    label: 'Rebuilt Plot Electron app; local git and mocked GitHub API; not GitHub pixel-identical',
    expected,
    outerWhitespace:
      'Fixtures have no leading/trailing whitespace; existing submit trimming is unchanged.',
  };
  const rendererRequests = [];
  const watchRenderer = async () => {
    await page.route(/^https?:/, async (route) => {
      rendererRequests.push(route.request().url());
      await route.abort();
    });
    await page.evaluate(() => {
      window.__markdownExecuted = false;
    });
  };
  await watchRenderer();
  const summaryName = 'Review comment';
  const input = (dialog, name) =>
    dialog.locator('textarea').and(dialog.getByLabel(name, { exact: true }));
  const toggle = (dialog, mode, name) =>
    dialog.getByRole('button', { name: `${mode} ${name}`, exact: true });
  const preview = (dialog, name) =>
    dialog.getByRole('region', { name: `Markdown preview ${name}`, exact: true });
  async function saved() {
    return waitDraft(
      (draft) =>
        draft?.body === expected.body &&
        draft?.comments.length === 2 &&
        draft.comments.every((comment, i) => comment.body === expected.comments[i].body),
      'Exact raw Markdown must reach privileged durable draft storage',
    );
  }
  function diskSnapshot() {
    const directory = join(profile, 'human-review-drafts');
    const result = {};
    function walk(path, prefix = '') {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        const name = `${prefix}${entry.name}`;
        if (entry.isDirectory()) walk(join(path, entry.name), `${name}/`);
        else
          result[name] = createHash('sha256')
            .update(readFileSync(join(path, entry.name)))
            .digest('hex');
      }
    }
    walk(directory);
    return result;
  }
  async function sideEffects() {
    return {
      requests: await requests(),
      ipc: await app.evaluate(() => globalThis.__prReviewFixture.ipcCalls),
      renderer: [...rendererRequests],
      disk: diskSnapshot(),
    };
  }
  async function inert(action) {
    const before = await sideEffects();
    await action();
    // Allow layout, React effects and a full event-loop turn to settle.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await page.waitForTimeout(150);
    const after = await sideEffects();
    assert.deepEqual(
      after,
      before,
      'Write/Preview must not invoke privileged API, save drafts, mutate durable bytes, request remote assets or submit',
    );
    report.markdown.noActionSnapshots ??= [];
    report.markdown.noActionSnapshots.push({
      before: {
        network: before.requests.length,
        ipc: before.ipc.length,
        renderer: before.renderer.length,
        disk: before.disk,
      },
      after: {
        network: after.requests.length,
        ipc: after.ipc.length,
        renderer: after.renderer.length,
        disk: after.disk,
      },
    });
  }
  async function rendered(region, title) {
    await region.getByRole('heading', { name: title, exact: true }).waitFor();
    for (const selector of [
      'strong',
      'em',
      'del',
      'a[href="https://example.invalid/review"]',
      'p code',
      'pre code',
      'ul li',
      'ol li',
      'blockquote',
      'table th',
      'table td',
    ]) {
      assert.ok(await region.locator(selector).count(), `${title} renders ${selector}`);
    }
    const boxes = region.getByRole('checkbox');
    assert.equal(await boxes.count(), 2);
    assert.equal(await boxes.first().isChecked(), true);
    assert.equal(await boxes.last().isChecked(), false);
    assert.equal(await boxes.first().isDisabled(), true);
    assert.equal(await boxes.last().isDisabled(), true);
  }
  async function assertRaw(dialog) {
    assert.equal(await input(dialog, summaryName).inputValue(), expected.body);
    const inputs = dialog.locator('textarea[aria-label^="Inline comment"]');
    assert.equal(await inputs.count(), 2);
    for (let i = 0; i < 2; i++)
      assert.equal(await inputs.nth(i).inputValue(), expected.comments[i].body);
  }
  async function size(width, height) {
    await app.evaluate(
      ({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setBounds(bounds),
      { width, height },
    );
    await page.waitForFunction(
      ({ width, height }) => innerWidth === width && innerHeight === height,
      { width, height },
    );
  }
  async function fits(dialog) {
    const result = await dialog.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return (
        bounds.left >= 0 &&
        bounds.top >= 0 &&
        bounds.right <= innerWidth &&
        bounds.bottom <= innerHeight &&
        element.scrollWidth <= element.clientWidth
      );
    });
    assert.equal(result, true, 'Markdown dialog fits the viewport without horizontal overflow');
  }

  await nativeRanges(
    'sample.ts',
    'modified',
    [
      [2, 3],
      [8, 9],
    ],
    after['sample.ts'],
  );
  await page.getByRole('button', { name: 'Add review comment', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: 'Review pull request', exact: true });
  await dialog.waitFor();
  const inputs = dialog.getByRole('textbox', { name: /Inline comment/ });
  assert.equal(await inputs.count(), 2);
  assert.equal(
    await inputs.first().evaluate((element) => document.activeElement === element),
    true,
    'First newly queued inline Write editor receives native focus, not summary',
  );
  const names = await inputs.evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('aria-label')),
  );
  for (const name of [summaryName, ...names]) {
    assert.equal(await toggle(dialog, 'Write', name).getAttribute('aria-pressed'), 'true');
    assert.equal(await toggle(dialog, 'Preview', name).getAttribute('aria-pressed'), 'false');
  }
  for (let i = 0; i < 2; i++) await inputs.nth(i).fill(expected.comments[i].body);
  await dialog.getByRole('textbox', { name: summaryName, exact: true }).fill(expected.body);
  await saved();
  await page.waitForFunction(
    (button) => !button.disabled,
    await dialog.getByRole('button', { name: 'Submit review', exact: true }).elementHandle(),
  );
  pass(
    'Native disjoint ranges create two independent default-Write inline editors with correct initial focus',
  );

  await inert(async () => {
    await toggle(dialog, 'Write', summaryName).focus();
    await page.keyboard.press('Tab');
    assert.equal(
      await toggle(dialog, 'Preview', summaryName).evaluate(
        (element) => document.activeElement === element,
      ),
      true,
    );
    await page.keyboard.press('Enter');
    assert.equal(await toggle(dialog, 'Preview', summaryName).getAttribute('aria-pressed'), 'true');
    assert.equal(await input(dialog, summaryName).isVisible(), false);
    await page.keyboard.press('Tab');
    assert.equal(
      await page.evaluate(() => document.activeElement?.matches('textarea[hidden]')),
      false,
      'Tab cannot focus the hidden summary editor',
    );
    await rendered(preview(dialog, summaryName), 'Summary Markdown fixture');
    await fits(dialog);
    await capture('summary-preview-normal.png');
    await size(960, 600);
    await fits(dialog);
    await capture('summary-preview-narrow.png');
    await toggle(dialog, 'Write', summaryName).click();
    await input(dialog, summaryName).waitFor({ state: 'visible' });
    assert.equal(await input(dialog, summaryName).inputValue(), expected.body);
    await page.waitForFunction(
      (element) => document.activeElement === element,
      await input(dialog, summaryName).elementHandle(),
    );
  });
  pass(
    'Keyboard-accessible summary preview renders GFM, retains raw Markdown and performs no API/network/storage action',
  );

  await inert(async () => {
    await toggle(dialog, 'Preview', names[0]).click();
    await rendered(preview(dialog, names[0]), 'First inline Markdown fixture');
    assert.equal(await input(dialog, names[0]).isVisible(), false);
    assert.equal(await input(dialog, names[1]).isVisible(), true);
    assert.equal(await input(dialog, summaryName).isVisible(), true);
    await toggle(dialog, 'Preview', names[1]).click();
    await preview(dialog, names[1])
      .getByRole('heading', { name: 'Second independent inline' })
      .waitFor();
    assert.equal(await preview(dialog, names[0]).isVisible(), true);
    await preview(dialog, names[0]).scrollIntoViewIfNeeded();
    await fits(dialog);
    await capture('inline-preview-narrow.png');
    await toggle(dialog, 'Preview', names[0]).scrollIntoViewIfNeeded();
    await capture('inline-preview-controls-narrow.png');
    await preview(dialog, names[0]).scrollIntoViewIfNeeded();
    const initial = await page.evaluate(
      () => getComputedStyle(document.documentElement).colorScheme,
    );
    const alternate = initial === 'dark' ? 'light' : 'dark';
    await page.emulateMedia({ colorScheme: alternate });
    await page.waitForFunction(
      (scheme) => getComputedStyle(document.documentElement).colorScheme === scheme,
      alternate,
    );
    await capture(`inline-preview-narrow-${alternate}.png`);
    await page.emulateMedia({ colorScheme: initial });
    await page.waitForFunction(
      (scheme) => getComputedStyle(document.documentElement).colorScheme === scheme,
      initial,
    );
    await size(1440, 1000);
    await preview(dialog, names[0]).scrollIntoViewIfNeeded();
    await fits(dialog);
    await capture('inline-preview-normal.png');
    for (const name of names) {
      await toggle(dialog, 'Write', name).click();
      await page.waitForFunction(
        (element) => document.activeElement === element,
        await input(dialog, name).elementHandle(),
      );
    }
    await assertRaw(dialog);
  });
  pass(
    'Two inline previews are independent; GFM and normal/narrow alternate-theme screenshots retain exact Write values without side effects',
  );

  const malicious =
    '# Security fixture\n\n<script>window.__markdownExecuted=true</script>\n\n<img src="https://markdown-security.invalid/raw.png" onerror="window.__markdownExecuted=true">\n\n[unsafe](javascript:window.__markdownExecuted=true)\n\n![remote tracking image](https://markdown-security.invalid/tracker.png)\n\n[encoded](javascript&#58;alert(1))';
  await input(dialog, summaryName).fill(malicious);
  await waitDraft((draft) => draft?.body === malicious, 'Security raw source persists as text');
  await inert(async () => {
    await toggle(dialog, 'Preview', summaryName).click();
    const region = preview(dialog, summaryName);
    await region.getByRole('heading', { name: 'Security fixture' }).waitFor();
    assert.equal(
      await region.locator('script, iframe, img, object, embed, [onerror], [onclick]').count(),
      0,
    );
    const urls = await region
      .locator('a')
      .evaluateAll((anchors) => anchors.map((anchor) => anchor.getAttribute('href')));
    assert.ok(
      urls.every((url) => !url || !/^(?:javascript|data|vbscript):/i.test(url.trim())),
      'Dangerous URL schemes are not actionable',
    );
    assert.equal(await page.evaluate(() => window.__markdownExecuted), false);
    assert.deepEqual(
      rendererRequests,
      [],
      'Remote Markdown images never dispatch renderer requests',
    );
    await capture('security-preview.png');
    await toggle(dialog, 'Write', summaryName).click();
    assert.equal(await input(dialog, summaryName).inputValue(), malicious);
  });
  await input(dialog, summaryName).fill(expected.body);
  await saved();
  pass(
    'Raw HTML, scripts and JavaScript URLs are inert; remote Markdown images create no img nodes or network requests',
  );

  await cancel(dialog);
  await selectPull(43);
  await selectPull(42);
  dialog = await openReview();
  await assertRaw(dialog);
  await cancel(dialog);
  await restart();
  app = getApp();
  page = getPage();
  await watchRenderer();
  dialog = await openReview();
  await assertRaw(dialog);
  const durable = await saved();
  report.markdown.persistedDraft = durable;
  assert.equal(
    (await posts()).length,
    0,
    'Editing, previewing, navigating and process restart never submit',
  );
  await capture('markdown-restored-after-restart.png');
  pass(
    'Exact raw summary and both inline Markdown bodies survive PR return and an actual Electron process restart',
  );

  const beforeSubmit = (await requests()).length;
  await dialog.getByRole('button', { name: 'Submit review', exact: true }).click();
  await page.locator('dialog[aria-label="Review pull request"]').waitFor({ state: 'detached' });
  const writes = await posts();
  assert.equal(writes.length, 1, 'Only explicit Submit creates one intercepted review POST');
  const wire = {
    commit_id: head,
    event: expected.event,
    body: expected.body,
    comments: expected.comments.map(({ path, side, startLine, endLine, body }) => ({
      path,
      side,
      start_line: startLine,
      start_side: side,
      line: endLine,
      body,
    })),
  };
  assert.deepEqual(writes[0].body, wire, 'Submission sends exact Markdown, not rendered HTML');
  const all = (await requests()).slice(beforeSubmit);
  const postIndex = all.findIndex((request) => request.method === 'POST');
  const reviewPath = '/repos/plot-fixture/review-fixture/pulls/42/reviews/700';
  for (const path of [reviewPath, `${reviewPath}/comments`]) {
    assert.ok(
      all.some(
        (request, index) => index > postIndex && request.method === 'GET' && request.path === path,
      ),
      `Explicit submission verifies exact fake-server GET readback ${path}`,
    );
  }
  const readback = await app.evaluate(() => ({
    review: globalThis.__prReviewFixture.reviews[700],
    comments: globalThis.__prReviewFixture.reviewComments[700],
  }));
  assert.equal(readback.review.body, expected.body);
  assert.deepEqual(
    readback.comments.map((comment) => comment.body),
    expected.comments.map((comment) => comment.body),
  );
  await page.getByRole('link', { name: 'View submitted review on GitHub', exact: true }).waitFor();
  report.markdown.submission = { wire, requests: all, readback };
  report.markdown.rendererRequests = rendererRequests;
  await capture('markdown-submit-success.png');
  pass(
    'One explicit intercepted POST sends exact raw Markdown summary and inline bodies, then verifies review and comment GET readback',
  );
}
