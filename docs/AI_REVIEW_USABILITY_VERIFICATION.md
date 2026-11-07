# Focused AI review usability verification

## Implemented

- Added nullable key-change `beforeLocation` / `afterLocation` inclusive range citations. Main assigns diff sides and verifies exact Git blobs; local overviews use their exact captured before/after snapshots. Existing Before/Now explanations carry these links, without another set of cards.
- Revalidate cached PR citations and reading-order paths. Keep explicit unverified state during parsing, ignore model verification claims, and disable invalid or unchecked text/diagram links. New PR overviews retain merge-base identity as well as head identity. Legacy overviews remain readable without upgrading unknown baseline evidence.
- Resolve renamed/deleted baseline references safely. Checked `sourcePath` provenance survives parsing so chained renames cannot reinterpret a normalized cached citation as another file.
- Hide stale overview evidence, units and associated question/execution actions when head or a known baseline differs. Keep an exit to Whole PR after a selected unit becomes stale.
- Add compact previous/next related-range navigation only for selected valid purpose units. Reuse existing ranges across files and sides; retain all hunks, the file tree and independent F7/whole-file navigation. Scope changes within a shared file invalidate previous citation jumps.
- Preserve source isolation: source verification reads Git blobs rather than following model-supplied filesystem paths. Before diagrams still do not gain baseline links. Cancellation during the new verification awaits cannot save an unwanted result.

No new AI request, left guide, sticky composer, question-semantic redesign, dependency/version change, commit, merge or push was introduced. The existing `design/` artifacts were preserved; the parent corrected prototype button types, callback returns and CSS lint issues without changing the proposed interaction.

## Tests exercised

Observed RED failures before implementing their behavior included:

- Cache round trip returned `undefined` instead of `verified: false` (`review-store.test.ts`).
- Invalid reading paths survived validation and unchecked citations remained buttons (`review-locations.test.ts`, `ReviewPanel.test.tsx`).
- Before/after citations lost side/range information before reaching the editor (`App.test.tsx`).
- Related-range controls were absent; selecting a second purpose retained an old citation (`DiffWorkspace.test.tsx`, `related-ranges.test.tsx`).
- Real Monaco selection was restored to the related range after Shift+F7 (`e2e/review-readability.mjs`). Memoized reveal requests fixed the regression.
- Cached normalized references followed the wrong file in a chain of renames (`review-locations.test.ts`).
- Cancelling during exact source verification still wrote the review (`review-service.test.ts`).

Final execution in this worktree:

| Gate                                               | Result                                                                           |
| -------------------------------------------------- | -------------------------------------------------------------------------------- |
| `npm ci`                                           | Passed; dependencies installed in this worktree                                  |
| `npm run typecheck`                                | Passed                                                                           |
| `npm test`                                         | 993 tests passed in 123 files                                                    |
| `npm run test:e2e`                                 | Passed: build, smoke, local history and review readability                       |
| `npm run check:language` / `npm run test:language` | Passed; 12 language regression tests                                             |
| Biome on all changed source/test/config files      | Passed with `--error-on-warnings`                                                |
| `git diff --check`                                 | Passed                                                                           |
| `npm run lint`                                     | Passed on the final parent-verified candidate, including the preserved prototype |

Parent verification repeated full lint, typecheck, all 993 tests and the complete Electron E2E command after restoring related-file navigation as distinct from verified evidence citations. The regression first failed because the related file button was absent, then passed. The prototype no longer blocks lint; no checker configuration was weakened.

E2E tests launch only isolated Electron fixture profiles, not a separate Chrome profile, live GitHub account or paid AI request. They check the actual Monaco original/modified selections through native copy and Electron clipboard reads, including PR and selected local snapshots, baseline-only deletions, renamed paths, cross-file previous/next navigation, F7 independence, invalid citations and stale-revision safeguards. The existing overview/composer appearance checks remain unchanged in intent.

## Evidence

Generated logs are copied under `dist/ai-review-usability/`:

- `tests.log`
- `e2e.log`
- `lint.log`

Native fixture captures are under `dist/review-readability/`; local fixture captures and its report are under `dist/local-history-*.png` and `dist/local-history-report.json`. These are illustrative fixture runs, not live-provider output. The parent independently reran the complete application gates and inspected the screenshots before handoff. `before-evidence.png` and `related-navigation.png` were captured by a task-owned copy of the E2E script that adds screenshots at the already asserted native selection checkpoints; this capture run also passed. Parent execution logs use the `parent-` prefix. Independent review is recorded separately in `dist/ai-review-usability/independent-review.json`.
