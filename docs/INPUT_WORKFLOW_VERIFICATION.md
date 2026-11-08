# Desktop input workflow verification

## Candidate and scope

- Base: `31e9ca703f6f31ada07ede659bfe132b36e42fe3`.
- Branch: `feat/input-workflow-1568575537369055356`.
- Worktree: `/Users/jaemin/workspace/src/plot-input-workflow-1568575537369055356`.
- No commit, merge, push, live GitHub account, paid AI request, device mapping change, or shared dependency installation is part of this task.

The machine-readable handoff is `dist/input-workflow/implementation-report.json`.
It records final gate exits, test totals, candidate file hashes, native evidence and
RED/GREEN logs. Ignored build and evidence files are not application source.

## Implemented behavior

### Application locations, not browser history

Command+[ / Command+] and DOM Back/Forward buttons traverse the same application
commands. Supported `BrowserBack` / `BrowserForward` key events use these commands
too. The explicit list-exit button and unbound **Back to the list** command remain
separate.

Locations include the PR or exact local target, selected commit IDs and history
branch, current file, reading scope, comparison identity, both Monaco editor view
states and the last editor side. The source position is captured from the actual
editor immediately before a meaningful jump, not reconstructed from the last
citation prop. File, citation, scope, related-range and ordinary difference jumps
participate. Scrolling and caret movement do not create entries; the next jump
captures their latest state. A fresh jump discards the forward branch. History is
session-only and bounded to 100 prior locations.

A changed comparison, snapshot or missing file produces an unavailable message
rather than substituting another revision. Local working-tree signatures protect
legacy live-file reads as well as snapshot blob identities. Unavailable locations
do not execute hidden difference navigation; choosing a changed file explicitly
opens the current comparison. Commits outside the loaded history page remain
selected until explicitly removed. No navigation checks out a branch, modifies
repository files, or generates an overview.

### Input ownership and focus

- The keymap provider dispatches mouse-down once; mouse-up and auxiliary-click
  events are consumed without dispatch. There is no timer-based suppression of
  rapid legitimate presses. Ordinary mouse buttons are unchanged.
- Escape restores a maximized AI panel and never expands a normal panel. IME
  composition, modal dialogs, the shortcut recorder, repository popovers and
  visible Monaco widgets own their input first. Hidden widgets cannot block the
  visible panel. Modal suspension and command eligibility are released during
  layout cleanup, avoiding a stale ownership window after dismissal.
- An explicit per-command typing policy permits safe view, region-focus,
  navigation and search commands in ordinary inputs while preserving editing,
  Enter and composition. Paid-generation commands are not typing-safe globals.
- Repeated file-tree arrows preview files without the asynchronous first-diff
  reveal stealing focus. Explicit difference and citation navigation can enter
  the editor. Hidden workspace/editor handlers are unregistered synchronously.
- F6 / Shift+F6 cycle visible tree, diff and AI regions. Each region remembers its
  last usable focus; diff entry retains the original/modified side and caret.
  Hiding a focused region moves focus to a visible region. Command+1/0/2 retain
  their panel-toggle meanings.

### Discoverability and local parity

- Command+Shift+P opens Plot's command search, not Monaco's action palette. It
  reads the existing registry, current eligibility and customized bindings.
  Search, arrows, Enter, Escape, IME ownership, modal focus and keymap discovery
  are supported. Ineligible commands are not executable. Keyboard-highlighted
  results scroll into view. Executing an editor command does not restore focus
  over its destination afterward.
- Command+P searches full changed paths only, for PR and local targets. Duplicate
  basenames stay distinct. Cancelling retains code, scope and focus; selection
  outside a reading scope uses the existing whole-view transition. A target-keyed
  search cannot apply another target's asynchronous results.
- Previous/next related range and View all reuse existing actions as initially
  unbound registry commands. F7 / Shift+F7 retain ordinary difference navigation.
  View all remains available during maximized AI reading.
- `review.generate` also invokes eligible local analysis explicitly. Empty or
  loading/failed local status, running work and empty plans cannot execute it.
  PR-only questions and execution actions are not exposed locally.
- New authored source and documentation are English. New Korean values and
  localization assertions have exact reviewed line hashes in the language
  allowlist. `node_modules` is ignored as either a directory or the supplied
  installation symlink; dependencies were not reinstalled or modified.

## Reproducible checks

Run from this worktree:

```sh
npm run lint
npm run typecheck
npm test
npm run test:e2e
git diff --check
```

The native workflow is tracked in `e2e/input-workflow.mjs` and included in
`npm run test:e2e`. It can also run with `npm run test:e2e:input-workflow`.
It launches an isolated Electron profile with a disposable Git repository, mocked
GitHub responses and a saved, source-verified overview. AI start/cancel and code
execution IPC handlers fail closed in this fixture and their observed call list
must stay empty. Installed AI discovery is replaced with empty fixture results.

Native assertions use real Monaco and platform copy through Electron's clipboard,
including original-side inclusive selection, a viewport round trip, local exact
commit selection, PR/local target transitions, scope history, forward invalidation,
trusted Chromium-injected side buttons, mapped keyboard navigation, asynchronous
tree focus, visible-region cycles, command search, quick-open cancellation,
Settings/recorder/popover ownership and hidden-workspace eligibility. The original
smoke, local-history and review-readability suites remain separate gates.

Native results and screenshots:

- `dist/input-workflow/native/results.json`
- `dist/input-workflow/native/input-workflow.png`
- `dist/input-workflow/native/command-search.png`

The RED/GREEN logs document vertical behavior slices. Failed fixture attempts
(for example, waiting for a native dialog to detach or using arrows through
collapsed source) are not counted as missing-behavior RED evidence. Each claimed
RED/GREEN pair in the report names its real failure and passing run.

## Remaining acceptance boundary

Chromium CDP events verify trusted DOM button delivery and dispatch, not a
physical Logitech MX device or its macOS mapping software. Physical Back/Forward,
real input-method behavior and the Mac's function-key delivery remain hardware
acceptance work. No global mouse hook, privileged input API or OS setting was
added. Function-key mappings can be changed in Settings > Keymap without changing
the panel-toggle shortcuts.

The parent independently reviews the frozen candidate and reruns native checks.
This document and its implementation report do not claim independent review,
integration, publication or physical-device acceptance.
