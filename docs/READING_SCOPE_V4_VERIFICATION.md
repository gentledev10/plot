# Reading-scope v4 verification

## Candidate and boundaries

Implemented in `design/ai-review-preview-1568575537369055356`, based on `bc9da0416e7d1c0d9c9077d14052d730a4908415`. No commit, merge or push. The pre-existing untracked `design/` proposal remains untouched. The approved standalone v4 document is a design reference, not application source or analysis data.

The AI panel now owns one visible reading-scope list: View all, saved purpose units, and actual unassigned files when present. Whole view is the initial state. Rows use background and accessible pressed state, not completion marks. The list is bounded and keyboard-operable; the central unit selector, change-switch buttons and redundant related-file strip were removed. Existing file-tree navigation and AI unit file links remain.

The diff retains one unit context strip and its related-range navigation. A compact **View all changed files** escape appears centrally only while the AI panel is hidden. This deliberately trades a small conditional escape for avoiding filtered-file stranding, without adding a second scope menu. Maximized AI views retain the same list and header controls.

The configurable review-plan renderer remains the owner of overview sections, ordering and visibility. The scope list precedes those sections rather than extracting or duplicating the summary into a fixed header: View all therefore preserves summary-card reorder semantics, custom stages, diagrams and simulations. Unit view retains its existing overall-summary introduction when enabled. No prototype question-footer placeholder was added; the real live all/unit composer remains below the content.

Remaining files are a selected scope with a real path list and an explicit inspection disclaimer. The existing main-process activity/execution APIs only represent all/unit scopes. Accordingly questions, independent AI code review, selected-code questions and execution controls are withheld in remaining mode, with an explanation; no arbitrary path-scope API was added and no request is silently broadened to the whole PR. All/unit activity semantics remain available. Scope changes never generate another analysis.

Inline Before/Now source links had no external-window arrow decoration in the actual source, so no global icon stripping was needed. Real external-link icons, direction controls and provenance warnings are unchanged.

## Tests and real execution

Final gates passed:

- `npm run lint` — exit 0, including language checks and 12 language-gate tests. The untouched proposal has its pre-existing informational template-literal suggestion, not a lint failure.
- `npm run typecheck` — exit 0.
- `npm test` — 124 files and 1003 tests passed.
- `npm run test:e2e` — exit 0; builds and runs the smoke, local-history and review-readability suites in isolated Electron profiles with fixture GitHub/AI boundaries.
- `git diff --check` — exit 0.

Logs and captures are in `dist/reading-scope-v4/`. `lint.exit`, `typecheck.exit`, `test.exit` and `e2e.exit` preserve actual command status; the corresponding `.log` files contain full output.

Strict vertical TDD evidence was captured before production changes. Each numbered RED below returned nonzero for the intended missing behavior, not a runner error:

| RED log prefix             | Observed missing behavior                                                | GREEN evidence                      |
| -------------------------- | ------------------------------------------------------------------------ | ----------------------------------- |
| `01-list`                  | No visible View all list; initial automatic unit selection               | `01-list-green.log`                 |
| `02-remaining`             | No real remaining-scope row/content; fallback path must survive clearing | `02-remaining-green.log`            |
| `03-context`               | Missing compact title-only range context and hidden-panel escape         | `03-context-green.log`              |
| `04-stale`                 | Stale head, baseline and unavailable diff need View all escape           | `04-stale-green.log`                |
| `05-unavailable`           | Previously available unit data disappears without a whole-view escape    | `05-unavailable-green.log`          |
| `06-eligibility`           | Unavailable scope still exposes the question composer                    | Final component suite               |
| `07-language`              | New Korean scope labels missing                                          | Final component and language suites |
| `08-empty-ranges`          | Unit without ranges loses its context strip                              | `08-empty-ranges-green.log`         |
| `10-code-question`         | Stale head/baseline still exposes selected-code questions                | `11-plan-question-green.log`        |
| `11-plan-question`         | Hidden changes step leaves selected-code question control eligible       | `11-plan-question-green.log`        |
| `12-selection-hover`       | Real Electron selected background disappears on hover                    | Final Electron suite                |
| `13-citation-invalidation` | A scope round trip revives an old citation reveal                        | Final component suite               |

`09-preserved-workflows.log` additionally verifies existing explicit all/unit question submission, no requests from typing/scope changes, legacy no-unit reviews and plan visibility. `ReviewScope.test.tsx` covers English/Korean rendering, actual saved unit titles, keyboard row selection, one selected state and a long list. New Korean localization values and exact assertions have individually reviewed SHA-256 allowlist entries.

The extended native Electron test uses twelve saved, source-validated illustrative units at the existing 440px panel width; these are test fixtures, not live AI output. It verifies no duplicate scope dropdowns, 60px minimum row targets, a bounded scroll list, keyboard focus outline, selected hover styling, actual remaining paths, hidden/maximized panels and a 1150px window. `list-layout.json` records actual browser measurements. The original F7/Shift+F7 regression is retained, including original-side coordinates between offset hunks, insertion/deletion anchors and destination focus. Monaco selection checks use native EditContext focus, platform copy shortcuts and Electron clipboard reads, not fake DOM wiring. Clearing scope preserves the inclusive original-side selection in the actually viewed renamed file.

Screenshots: `overview.png`, `remaining.png`, `scope-cleared-preserves-position.png`, `maximized.png`, `narrow.png`, `question.png`, `map.png`, plus original-side navigation captures. These are actual Electron application pixels with isolated illustrative repository/review fixtures. No live accounts or paid requests were used.

## Changed areas

- UI/state: `App.tsx`, `PullRequestWorkspace.tsx`, `DiffWorkspace.tsx` and its CSS, `ReviewPanel.tsx`, `ReviewScope.tsx` and its CSS.
- Removed: `ReviewUnitsBar.tsx` and `ReviewUnitsBar.module.css`.
- Tests: `ReadingWorkspace.test.tsx`, new `ReviewScope.test.tsx`, `DiffWorkspace.test.tsx`, `related-ranges.test.tsx`, and `e2e/review-readability.mjs`.
- Localization: `src/shared/translations.ts`, `scripts/check-language-allowlist.json`.
- Documentation: `README.md`, `docs/GUIDE.md`, `docs/ARCHITECTURE.md`, and this record.

Parent review and independent exact-candidate verification remain separate from this implementation handoff. The intentionally unsupported remaining-scope activities are the only functional limitation introduced by the new scope presentation; their backend API has not been expanded.
