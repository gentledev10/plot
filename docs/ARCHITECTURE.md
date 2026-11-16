# Architecture

This document explains how the app is put together and why. Read it before making changes that cross process boundaries or touch security.

## Processes

Plot is an Electron app with three kinds of code. Each one has a single job.

| Process  | Directory      | Job                                                              | Can access                            |
| -------- | -------------- | ---------------------------------------------------------------- | ------------------------------------- |
| Main     | `src/main`     | Talks to GitHub, runs `git` and AI tools, owns tokens and caches | Node.js, the file system, the network |
| Preload  | `src/preload`  | Exposes the IPC contract to the page as `window.plot`            | `contextBridge`, `ipcRenderer`        |
| Renderer | `src/renderer` | Draws the UI                                                     | Only `window.plot`                    |

Code shared by more than one process lives in `src/shared`. It must stay free of Node.js and DOM APIs so every process can import it.

## Trust boundaries

The renderer shows content written by other people: pull request titles, descriptions, and diffs. It also shows text produced by AI tools that read that content. Treat everything on screen as untrusted, and keep the renderer unable to do damage even if a bug lets that content run as script.

- The renderer runs sandboxed, with context isolation and without Node.js integration.
- Pages are served from the custom `app://plot` scheme with a strict Content-Security-Policy (`src/main/app/security.ts`). Only bundled scripts can run, and the page cannot open network connections of its own.
- Untrusted text is rendered as text. Nothing from GitHub or an AI tool is inserted as HTML.
- Navigation away from the app is blocked. Links with `https://` open in the default browser.
- Permission requests (camera, notifications, and so on) are denied.
- Secrets such as the GitHub token stay in the main process. They never cross IPC.
- The main process answers IPC calls only from the app's own frames, and validates every argument before using it.

## IPC contract

`PlotApi` in `src/shared/ipc.ts` is the single list of what the renderer can ask the main process to do. A call travels like this:

```
renderer                   preload                    main
createApi(window.plot)  →  PlotBridge (Result)   →    registerIpcHandlers
  throws PlotError           ipcRenderer.invoke         1. check the sender frame
                                                        2. parse arguments (ipc/arguments.ts)
                                                        3. call the service
                                                        4. return { ok, value } or { ok, error }
```

Failures cross the boundary as `{ code, message }`. `AppError` in the main process carries a code from `src/shared/errors.ts`, and the renderer turns it back into a `PlotError` with the same code, so the UI can react to `gh-not-installed` differently from `network`. Any other error is logged in the main process and reaches the renderer as `unknown`, without details such as file paths.

To add a method, add it to `PlotApi` and `METHODS` in `src/shared/ipc.ts`, then follow the type errors: the argument parser, the service that implements it, and the fake API used in renderer tests all have to name it.

## Main process layout

| Directory           | Contents                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| `src/main/index.ts` | Composition root. Creates the adapters and services, registers IPC handlers, and opens the window |
| `src/main/app`      | Electron glue: window creation, the `app://` protocol, navigation and permission guards           |
| `src/main/ipc`      | The IPC adapter: sender checks, argument parsing, and error mapping                               |
| `src/main/services` | Use cases such as "load the inbox", built from adapters                                           |
| `src/main/accounts` | Connected accounts and their encrypted tokens                                                     |
| `src/main/github`   | GitHub adapter: connections per host, sign-in flows, the REST client, and response mappers        |
| `src/main/git`      | Repository cache: fetches the commits a pull request needs and parses `git diff` output           |
| `src/main/ai`       | AI review: Claude Code and Codex CLI runners, detection, the prompt, schema, and stored reviews   |
| `src/main/fonts`    | Font files people add to Plot, and the font families installed on the Mac                         |
| `src/main/system`   | Running commands, and reading `PATH` from the login shell                                         |

Adapters receive what they depend on as arguments, for example `createGitHubClient({ fetch, tokens })`, so tests can pass fakes instead of mocking modules. Pure logic is kept out of files that import `electron`, so it can be tested in plain Node.js.

Commands run through `runCommand`, which uses `execFile` without a shell. Arguments are passed as a list and are never parsed by a shell.

### Accounts and signing in

Plot talks to GitHub only after someone chooses how to sign in. Each connected account is kept in `userData/accounts.json` by `accounts/account-store.ts`: its host, login, and sign-in method. Tokens from browser sign-in and personal access tokens are encrypted with Electron's `safeStorage`, whose key lives in the macOS keychain, and are decrypted only in the main process. Accounts that use the GitHub CLI keep no token: Plot runs `gh auth token --hostname <host> --user <login>` when it needs one, so signing out of `gh` signs Plot out too.

Browser sign-in uses GitHub's web flow (`github/web-flow.ts`) when the build has the OAuth app's client secret. Plot listens on a random port of `127.0.0.1` and opens GitHub's authorize page with a fresh `state` and a PKCE challenge. After the person approves Plot, GitHub sends the browser back to that address with a code, which Plot trades for tokens. A request without the right `state` is ignored, and the listener closes after the first answer, a cancel, or ten minutes. GitHub requires the client secret for that trade even with PKCE. A secret inside a desktop app can be read by anyone, so Plot treats it as public: it stays out of the repository and reaches release builds through `MAIN_VITE_GITHUB_CLIENT_SECRET`. Builds without it use the device flow (`github/device-flow.ts`): Plot copies a one-time code, opens github.com/login/device for the person to paste it, and polls until GitHub hands over a token.

Both flows use the client ID of Plot's GitHub OAuth app (`github/oauth-app.ts`), which a build can replace with `MAIN_VITE_GITHUB_CLIENT_ID`; builds without one hide the option. The app is registered on github.com, which company servers do not know about, so the option appears only for GitHub.com. GitHub has no read-only scope for private repositories, so the app asks for `repo`. Plot reads repository data and writes human reviews, optionally including queued inline comments, only when explicitly submitted through the PR header; AI analysis never posts a GitHub review. Fine-grained tokens need Pull requests write permission for this action. Merging remains on GitHub.

GitHub can issue browser sign-in tokens that expire after eight hours, with a refresh token that lasts six months. Plot seals the refresh token like the access token. `storedTokens` in `github/token.ts` trades it for a new pair shortly before the access token expires, or when GitHub rejects the token, and saves the pair without switching the current account. GitHub retires a refresh token once it is used, so requests that fail at the same time share one refresh.

Requests go through `GitHubConnections` (`github/connections.ts`). The inbox uses the current account. A pull request uses an account on its own host: the current account if it is there, otherwise the first one connected for that host. Pull request references carry their host, and so does everything cached for them, such as `userData/repositories/<host>/<owner>/<repo>.git`, so a token is only ever sent to the server it came from. REST calls go to `api.github.com` for github.com, `api.<host>` for GitHub Enterprise Cloud with data residency (`*.ghe.com`), and `https://<host>/api/v3` for GitHub Enterprise Server.

The repositories a person adds to the Pull requests window are a preference (`pullRequests.repositories`), so they belong to the person rather than to an account, and each repository is read with the account for its host. Adding one asks GitHub for the repository first (`findRepository`) and keeps the name GitHub returns, because search does not follow renamed or moved repositories while other requests do. The open pull request count comes from the pulls list with one item per page: GitHub has no count endpoint, and the page number in the `last` link of the `Link` header is the count. This uses the core rate limit instead of search's 30 requests a minute. Browsing a repository runs a search built from its filters (`repositorySearch`): `is:open`, `is:merged`, or `is:closed is:unmerged` for the state, `review-requested:@me`, `author:@me`, or `assignee:@me` for whose pull requests they are, and the search box text as typed, so GitHub qualifiers such as `label:bug` work. It loads 30 results at a time, up to the 1,000 results search returns, and runs the search box only when Enter is pressed, because search allows 30 requests a minute.

Apps opened from Finder get a minimal `PATH` that does not include Homebrew. The packaged app reads `PATH` from the user's login shell at startup so it can find `gh` and `git`.

### Human GitHub reviews

The PR header exposes a separate native Review dialog for summary comments, approvals and change requests. A single workspace draft owner holds the summary, action and inline comments for the exact host/owner/repository/number and selected host account. The main-process draft API persists it across navigation and restarts; no renderer localStorage is used. Account discovery and asynchronous hydration gate editing, and equivalent refreshed reference objects never trigger rehydration over edits. Each edit is dispatched immediately to the main serialized store, so unmount has no debounce timer or stale cleanup closure to flush. Submission waits for outstanding writes; indexed write acknowledgements cannot hide a newer storage failure. Storage failures remain visible and block submission. The dialog suspends workspace commands and restores focus when dismissed. Explicit submission captures the displayed head SHA; a changed head blocks submission until the user reopens the dialog. A synchronous renderer lock prevents same-render duplicate submissions and disables editing/dismissal while a request is pending.

`submitPullRequestReview` crosses the existing API/IPC boundary to the GitHub service. Main validates arguments, chooses the account for the PR host, checks open state and head identity, and prevents self-approval/change requests before posting. The client verifies the returned posted review. The renderer also requires a positive review ID, matching event state, commit and text, and the exact HTTPS review link before presenting success. The link uses the existing browser-opening navigation boundary. Unverified outcomes retain the draft and restore an uncertain lock from the durable main-process attempt journal. The dialog offers the PR link even without a known review ID. Status checks use GET-only recovery and cannot resend. A null or failed check keeps submission locked; retry acknowledgement is a separate two-step confirmation warning about duplicate reviews. Verified recovery reads the exact remaining draft back from main, clearing only a matching submitted draft and preserving newer text. Late responses from unmounted PR/account owners cannot clear the active draft. The optional inline comment array travels in that same single review submission; no separate comment-posting or merge action is exposed.

The PR workspace owns an exact-identity-keyed inline draft provider. Native Monaco selections report all disjoint ranges independently of the existing single-range AI callback. Trailing column-one endpoints exclude the following line, empty carets do not create drafts, original coordinates map to LEFT, and renamed files retain the current GitHub filename on either side. Each queued range has its own editable body and delete control; the compact comment-first composer and native action selector stay unchanged when no inline drafts exist. Queue entries survive file navigation, cancellation and errors. Each entry captures the displayed diff and head identity; changed heads, blobs or comparison bases permanently invalidate affected drafts, even if the user reopens Review or returns to an older comparison. Invalid ranges must be deleted and current code selected again before submission. Selection preflight and queued validation use the read-only indexed API, with stale responses canceled and all ranges validated before submission. The add action counts existing plus selected ranges and explains the 50-comment limit. Source-link buttons dismiss the composer without discarding its draft and reveal the original or modified inclusive range through the existing navigation request, leaving a reading scope when necessary. The first newly queued blank comment receives focus and scrolls into view; queued dialogs use Continue reviewing instead of Cancel.

### Reading a pull request's changes

Plot computes diffs with git instead of using the diff GitHub returns. That keeps whole files available for context, works for pull requests of any size, and gives later features such as symbol navigation a real repository to read.

Cloning large repositories would make opening a pull request slow, so `getPullRequestDiff` fetches only what the diff needs:

1. Ask GitHub for the merge base of the pull request (`/compare/{base}...{head}`). Diffing against the merge base matches the "Files changed" tab on GitHub.
2. Fetch exactly two commits, the merge base and the head, with `--depth=1 --filter=blob:none` into an app-owned bare repository under `userData/repositories/<owner>/<repo>.git`. No history and no file contents are downloaded at this point.
3. Run `git diff --numstat` and `git diff --raw` between the two commits. Git downloads the contents of the changed files on demand, and nothing else.

`readBlob` reads one file version by its object id when the renderer opens a file. Files larger than 4 MB are reported as too large instead of being sent to the renderer.

The cache runs git in an isolated environment (`isolatedGitEnvironment`): the user's global and system config, hooks, and URL rewrites do not apply. The token reaches git as an `http.extraheader` set through `GIT_CONFIG_*` environment variables, so it never appears in command arguments or in the repository config. Fetches into the same repository run one at a time, because concurrent shallow fetches conflict on git's lock files.

### Local repositories

People can also open a git repository on their Mac, in the Local changes tool window. The folder comes from the native folder picker, and the main process records it in `userData/local-repositories.json` (`local/local-repositories.ts`). The renderer only ever refers to a repository by an opaque id, so it cannot point git at an arbitrary path.

`local/local-git.ts` supports two local scopes: uncommitted working-tree changes and explicitly selected commits. "Uncommitted only" is the default and compares with `HEAD`, including staged, unstaged and untracked files. The branch selector only chooses which commit history to browse; whole-branch comparisons and base/head branch selectors are not exposed by the UI or IPC. References are resolved locally without fetching or checking out another branch.

`getLocalHistory` lists local and remote-tracking branches and the newest 100 commits for the selected reference, with an explicit older-history indicator. "Selected commits" replays only the selected commits' patches in topological order onto the first selected commit's first parent. Root commits use an empty tree; merge commits use their first-parent change. Omitted intervening patches are not included. If selected patches require omitted dependencies, the operation fails with a conflict explanation instead of silently broadening the selection. Replay uses an isolated index and app-owned object storage; the user's index, refs and working files stay unchanged. Snapshot blobs remain available to the diff viewer.

The base and snapshot sides are read from Git objects; the legacy live working-tree side is read from disk. Files are only read inside the repository, symbolic links are shown as their target instead of being followed, and parent folders that link outside the repository are refused. All selected references, commit lists and comparison options are validated at the IPC boundary.

The repository belongs to the user, so their git config applies, unlike in the pull request cache. Variables that point git at another repository are dropped, `GIT_OPTIONAL_LOCKS=0` keeps git from taking locks that the user's own tools may need, and `core.fsmonitor` is turned off so no file-system monitor command runs. Git has no change notification, so the open view polls a cheap signature of the working tree (`git status` plus the size and modification time of changed files) every two seconds, and loads the diff again only when it changes. A folder's pull request is found from git config, so nothing is fetched: `findLocalPullRequest` reads the remotes and the branch the current branch tracks, then asks GitHub for an open pull request whose head is that branch. It looks first in the remote named `upstream`, which clones of a fork usually use for the original repository, then in `origin` and the remote the branch is pushed to (`local/local-pull-request.ts`). The Local changes list shows the pull request's number, the files view links to it, and pull request lists mark it Local. The Local changes list also shows each folder's branch and how many files have uncommitted changes (`git diff HEAD --name-only` plus untracked files, without comparing lines), polled every five seconds while the list is showing.

### Local AI overviews

`local-review-service` exposes separate local-only start, status and cancel methods; it does not fabricate GitHub PR references. An explicit request captures the selected diff and before/after text into a private temporary repository using `local-review-context`, with hooks, templates, filters and external diff helpers disabled. The original repository is never an AI working directory. Only selected changed-file snapshots are included; the prompt explicitly states that broader repository context is absent. The same configured read-only AI agents, response schema, review plan and citation verification are reused. The renderer discloses provider data sharing and usage charges before generation. Local overviews do not expose PR-specific question, independent-check or actual-execution actions.

Local context is limited to 300 regular text files, 4 MB per file and 16 MB total across before/after contents. Unsafe paths, symlinks, submodules, binary and oversized inputs fail explicitly. Completed overviews are stored under `userData/local-reviews`, keyed by repository selection, exact snapshot content, response language and review-plan content. Changed files or selections cannot reuse another snapshot's overview; polling and generation do not themselves trigger paid calls. Temporary AI snapshots are removed after success, failure or cancellation.

### AI overviews

`createReviewService` turns a pull request into an overview that helps someone understand the change quickly, rather than judge it. In code it is a `ReviewMap`: a summary, the main changes described as before and now, the runtime flows the change alters with their steps before and after it, the components around the change marked as added, changed, removed, or unchanged, what else it affects, and a reading order. Items point to a file and line. It runs an AI coding tool the user already has, Claude Code or Codex CLI, chosen in Settings > AI overview, so Plot needs no API key of its own and adds no new place that code is sent to. For each tool, the person chooses between the tool's own sign-in and an API key. A key is sealed with `safeStorage` in `userData/ai-api-keys.json` (`ai/api-key-store.ts`), never crosses IPC back to the renderer, and reaches the tool only for one run, as `ANTHROPIC_API_KEY` for Claude Code or `CODEX_API_KEY` for `codex exec`. Both tools put that variable ahead of their saved sign-in. Claude Code still prefers `ANTHROPIC_AUTH_TOKEN` and its cloud provider switches, so those are left out of a run that uses a key.

1. Check out the directories the pull request touches at its head commit, as a sparse worktree of the repository cache. Write the diff, the list of every file in the repository (from git trees, without downloading contents), and the description next to it.
2. Run the chosen tool in that worktree: `claude --print` (`ai/claude-code.ts`) or `codex exec` (`ai/codex.ts`). The tool reads the files and returns JSON that must match `REVIEW_SCHEMA`. Its tool calls stream back as progress such as "Reading src/app.ts", which the renderer polls once a second.
3. `parseReviewMap` checks the result, caps its size, and drops anything malformed. `verifyLocations` checks cited lines and inclusive ranges against exact Git blobs, never filesystem paths supplied by the model. Key-change `beforeLocation` and `afterLocation` are additive, nullable schema fields; main assigns their original/modified sides and verifies each against its own snapshot. Baseline paths from renames resolve to the current diff-file identity without changing baseline line numbers. Main retains the original `sourcePath` as checked provenance so a cached normalized path cannot be reinterpreted as another rename. Unavailable, oversized, binary or out-of-bounds source is unverified and not navigable. Model-provided verification is never trusted. Before diagrams still discard code locations.
4. Store the result under `userData/reviews`, keyed by pull request, head commit, and review language, and delete the worktree. A new push gets a new overview; reopening the same commit and language reparses and revalidates the stored one against the exact head/baseline blobs. Completed PR overviews also retain their merge base; a changed baseline invalidates the saved overview even when the head is unchanged. Legacy overviews remain readable, but unknown baseline citations and ranges are not upgraded to verified evidence. Explicitly unverified cache references retain that state during parsing. Reading-order paths are filtered against actual changed paths, including deletions. A renderer revision mismatch hides explanation evidence and paid/execution actions rather than presenting old citations as current. Stored files carry a format number, and files in an older format are ignored, so they are generated again after the shape changes. Legacy reviews without language metadata are retained but are not served for a requested language.

Language settings live in preferences under `languages`. The app supports Korean and English, defaults to the system's preferred language, and lets AI reviews follow it or use an independent language. `LanguageProvider` updates React text and the document language immediately; the main process updates application menus when the preference is saved. The review service snapshots the current language when a job starts and includes it in the prompt and saved result. Switching languages only changes which stored review is requested; it never starts a paid generation. Code, paths, pull request titles, and other repository data are not passed through the UI translator.

Steps before the change keep no code location, because the code they describe may be gone from the pull request's version. `compareFlow` finds the steps that only exist on one side, and the before and after diagrams shade them red and green.

The built-in picture step now returns `visuals`: usually one or two architecture, flowchart, or sequence views chosen to explain the particular PR. Each view has a question-oriented title, a takeaway, scope, and optional before/after graphs. The parser bounds graph size and removes locations from the before side; only PR-head locations are verified and navigable. Existing maps and custom diagrams remain compatible. `VisualWalkthrough` offers Before, After, and Side by side without another analysis. Architecture and process graphs use React SVG (`VectorDiagram`) with ELK layouts; text is rendered as text, and no AI-generated SVG or HTML is executed. ELK was already bundled through Mermaid and is now also a direct dependency at the same version. Compound-edge coordinates are translated from their container to the SVG root. Fit considers both viewport width and height, and Readable size uses a scrollable viewport. Sequence views use `SequenceDiagram` with deterministic participant lanes and ordered, numbered messages, including return directions and self calls. `DiagramCanvas` supplies shared sizing, theme-aware surfaces and vector definitions. Role icons are visual cues inferred from labels; they do not add new claims to the analysis. Subsystem panels, role palettes, curved connections and hover traces separate ownership, components and relationships without making status badges the main explanation.

This separates what the AI explains from how Plot draws it. SVG allows element-level code navigation, theme changes and consistent geometry. A raster image generation service could be added for optional conceptual illustrations, but it is not required by the review path. Native vector rendering does not establish that an AI claim is correct; scope, provenance and code references remain part of the result.

Each tool is a `ReviewAgent` (`ai/agent.ts`). `runAgentProcess` gives every runner the same timeout, cancellation, and "not installed" handling, and `ai/detect.ts` reports in Settings whether each tool is installed and signed in. Settings offers the models each tool knows (`ai/models.ts`): Claude Code's model aliases, which always point at the newest model of each family, and the account-aware catalog that Codex app-server `model/list` returns, with the reasoning efforts each model accepts. `REVIEW_SCHEMA` stays within the strict subset that OpenAI structured outputs accept, with every property required and optional values nullable, so one schema serves both tools. Supporting another tool means writing one runner and adding it to `AI_PROVIDERS` in `src/shared/ai.ts`.

The pull request is written by someone else, so the agent is treated as if its input may try to take it over:

- Claude Code 2.1.248 or later is checked before overview preparation and runs with `--restricted` and only the `Read`, `Grep`, and `Glob` tools. It cannot run commands, edit files, or fetch URLs, and file access is confined to the worktree and the context directory. `--strict-mcp-config` keeps the user's MCP servers, such as mail or chat integrations, out of reach, and `--no-session-persistence` keeps the run out of the user's history.
- Codex CLI runs with `--sandbox read-only`: the commands it runs can read files but cannot write them or open network connections. `--ignore-user-config` and `--ignore-rules` leave out the user's configuration, including MCP servers, web search is turned off, and `--ephemeral` keeps the run out of the user's history. `shell_environment_policy.inherit="core"` gives the commands only basic variables such as `PATH` and `HOME`, so `CODEX_API_KEY` and other secrets in the environment never reach them. Unlike Claude Code's restricted mode, the sandbox does not limit reading to the worktree, so Claude Code is the stricter choice for sensitive machines.
- Model names and reasoning efforts from settings are checked against plain patterns and passed as `--model=<name>`, and as `--effort=<level>` to Claude Code or `--config model_reasoning_effort="<level>"` to Codex, so a setting cannot smuggle in another flag.
- Legacy and custom Mermaid diagrams are built from the structured result by `mermaid-source.ts`, not from Mermaid text the model writes. Labels are reduced to characters that cannot start a new Mermaid statement, and Mermaid runs with `securityLevel: 'strict'`.

## Reading units, questions and execution

`ArchitectureNode.flowRole` stores flowchart meaning independently of component identity and current path visibility. AI-generated flowcharts provide an explicit start/end/process/decision/input/output role; legacy graphs use conservative branching evidence and otherwise remain processes. Simulation node types supply their roles directly and include a scoped model start. SVG and Mermaid use the same meanings. Diamond labels reserve an inscribed central text rectangle, and SVG edge endpoints intersect the actual diamond/parallelogram outline while retaining orthogonal routing.

`ReviewMap.units` associates changed paths and inspected before/head ranges with a behavioral purpose. Associations are validated against the diff and existing review items. The renderer keeps scope in `ReviewReadingProvider`; it filters navigation and review content together, with explicit access to unassigned files and the complete configurable review. A selected, revision-matched unit exposes separate previous/next related-range controls using existing `ranges` and `beforeRanges`; no extra AI request or hunk filtering is involved. Navigation retains the original side and inclusive selection, crosses files, and resets when switching purpose within a shared file. Ordinary F7 and whole-file jumps remain separate. The AI panel owns the single visible reading-scope list, initially View all, with a bounded scroll area and accessible pressed state. The diff has only unit context and related-range controls; a compact View all changed files escape appears only when the AI panel is hidden. Clearing a scope preserves the actual selected file and native source position; fallback file selection is reconciled with the shared tree state. A whole-view escape remains available if the revision or unit data becomes stale. Remaining files are a genuine selected file scope with a truthful path list. The existing activity and execution APIs accept only all/unit contexts, so remaining-scope activity controls are withheld rather than silently broadening a request. Code selection crosses IPC only as a revision/path/side/range; main reads the real Git blob rather than accepting renderer-provided source text.

`review-activity-service` prepares bounded revision-specific context and runs read-only question or independent check jobs. Context metadata lists explicit snapshots, omissions and diff clipping. The independent finder and candidate verifier use separate agent invocations. Both outputs are treated as untrusted, locations are checked against supplied current source, missing evidence remains uncertain, and malformed reports fail rather than become a clean review. Results are stored by revision and response language; cancellation discards incomplete answers.

`review-execution-service` resolves scalar function bindings from the stored review, never from a renderer script. It creates merge-base/head checkouts and calls exports using a native, fixed harness. Changed Node test files from head are copied into baseline so both run the same assertions. Paths, scope, revision, file type and symlink boundaries are checked; there is no shell command or dependency installation API. Execution reports are memory-only, revision-bound, limited to 20 per PR revision, and include exact input values, bindings, commands, runtime, exit status and complete bounded JSON outcomes. AI predictions and execution reports are independent evidence.

`system/review-runtime` probes the installed Node runtime inside the same macOS sandbox profile used for execution, with a minimal environment and no inherited AI/Git/SSH credentials or Node options. The deny-default profile permits source/harness/runtime reads and temporary scratch writes; network and process fork have no allowance. Output is capped, and timeout/cancellation terminate the process group. There is no unsandboxed fallback. This first runtime uses macOS `sandbox-exec`, a deprecated platform tool: unavailable profiles/runtimes fail closed; a future runtime must preserve these boundaries rather than silently fall back. OS sandbox tests on macOS verify denied private reads/writes, direct loopback connections, child process creation, timeout and cancellation. Linux CI skips those platform integration tests, while schema/IPC/UI tests still run.

## Renderer layout

| Directory                     | Contents                                                          |
| ----------------------------- | ----------------------------------------------------------------- |
| `src/renderer/src/app`        | The layout and the providers for the API and React Query          |
| `src/renderer/src/features`   | One folder per feature, with its components and React Query hooks |
| `src/renderer/src/components` | Small UI pieces shared by features                                |
| `src/renderer/src/lib`        | Framework-free helpers, such as the API client and formatting     |
| `src/renderer/src/styles`     | Design tokens and base styles. Components use CSS Modules         |

The shell in `app/App.tsx` lays out a tool window bar on each edge, the sidebar, the workspace, and the AI review panel in one CSS grid. The sidebar shows one tool window at a time, Pull requests (GitHub) or Local changes (folders on this Mac), and each of them switches to the changed files of what it opened. Like IntelliJ's tool windows, the side panels can be hidden from the bars or the keyboard, and resized by dragging their inner edge (`ResizeHandle`, which also works with the arrow keys). Hidden panels and the tool window in the background stay mounted, so they keep their state. The AI panel can also be maximized over the sidebar and the diff, like IntelliJ's Maximize Tool Window, so diagrams get the whole window; opening a code location from it restores the layout. While a panel edge is dragged, the width is written straight to a CSS variable, and it is saved with the other preferences when the drag ends, so a drag does not re-render the app on every pointer move. On macOS the window controls cover the top-left corner, so the shell sets `--titlebar-inset` on whichever area sits there, and headers add it to their left padding.

### Location history and input workflows

`App` owns bounded, session-only location stacks, independent of browser history.
Before a meaningful jump, `DiffWorkspace` captures the current comparison and
Monaco view state through a narrow renderer-only location bridge. Locations bind
the full PR/local target, exact commit selection, file and reading scope to that
source state. Back/Forward restore it without generating AI work. A changed
comparison, missing file or working-tree signature cannot silently become another
revision. Local history refresh never prunes selected commits implicitly.

The command palette reads live registry eligibility and customized bindings;
changed-file quick open uses only existing changed-file queries and remounts for
a different target. Both use a native modal dialog and retain cancellation focus.
F6 cycles visible regions independently of panel visibility toggles. No new main
process capability or privileged input API is needed. See
[the input verification contract](INPUT_WORKFLOW_VERIFICATION.md) for isolated
native acceptance and the remaining physical-mouse boundary.

### Preferences and appearance

Renderer preferences, such as the panel layout and widths, the keymap, diff options, and appearance, live in `userData/preferences.json`, which the main process owns (`preferences/preferences-store.ts`). The renderer loads them once before the first render with `initializePreferences` and sends each change back with `setPreference`. Nothing is kept in `localStorage`, because Chromium does not keep it for the app's own `app://` page across restarts.

Themes are defined in `features/appearance/themes.ts`: the UI colors, which become CSS variables on the root element, and Monaco's syntax and editor colors. People can override a few colors per theme, such as the diff colors and the accent, and `editorTheme` builds a Monaco theme from the same colors, so the editor and the rest of the app always match. The saved appearance is applied before React renders, so the window does not flash the default colors. The main process sets `nativeTheme.themeSource` to light, dark, or system to match the theme, so scrollbars, form controls, and `prefers-color-scheme` follow it, and it remembers that choice to open the window in the right colors.

Code fonts come from three places. Six fonts under the SIL Open Font License are bundled into the renderer (`features/appearance/bundled-fonts.ts`). `fonts/installed-fonts.ts` asks macOS for its font families through `osascript` and marks the monospaced ones. Font files someone adds are copied to `userData/fonts` (`fonts/font-library.ts`), after `fonts/font-file.ts` reads the family, weight, and style from the font's own tables. The renderer reads those files over IPC and registers them with the `FontFace` API, so they work without being installed on the Mac.

Components get the API from `useApi()` instead of reading `window.plot`, and fetch data through React Query hooks. Tests render components with a fake API through `renderWithApi` in `src/renderer/test/render.tsx`.

### The diff view

The diff is drawn by Monaco's diff editor. `features/diff/monaco.ts` loads only the editor features a read-only review needs (find, copy, word highlighting, expanding the selection, and highlighting invisible Unicode characters) and the syntax definitions, without language services or their workers.

IntelliJ colors a block by what happened to it: blue for edited lines, green for inserted lines, and gray for deleted lines. Monaco only knows which side a line is on, so in the side-by-side view its own diff colors are turned off (`themes.ts`), and `changeDecorations` in `changes.ts` classifies each block and paints it. The unified view keeps Monaco's colors, because deleted lines there are not real editor lines that could be decorated.

Navigation follows IntelliJ's keymap. F7 and Shift+F7 move between differences; at the last difference of a file, a second press opens the next file (`decideNavigation` in `features/pull-request/navigation.ts`). Ctrl+Shift+Right and Ctrl+Shift+Left switch files directly.

### Keyboard shortcuts

Every shortcut is a command in `features/keymap/commands.ts`, with an id, a title, and default keys. Components say what a command does with `useCommand(id, handler)`. `KeymapProvider` dispatches normalized inputs through one command dispatcher. Eligible handlers register inside visibility-aware command scopes and unregister during layout cleanup, so a hidden workspace cannot win by mounting last. Safe view/search commands have an explicit typing policy; editing and composition retain ownership. Escape is resolved after widget/modal ownership, not as a global panel toggle. Mouse-down Back/Forward and supported browser-navigation keys share the navigation commands; mouse-up and auxiliary-click are consumed without a second dispatch. Ordinary keys with no handler, such as F7 without an open comparison, reach the page as usual.

Shortcuts are stored as strings such as `Ctrl+Shift+ArrowRight`. Letters, digits, and punctuation are read from the physical key (`KeyboardEvent.code`), so shortcuts keep working while an input method such as Korean is active. Only the commands someone changed are saved, so later changes to the defaults still reach everyone else. `strokeProblem` rejects shortcuts that macOS, the app menu, or the editor's find already use, and keys without ⌘, ⌃, or ⌥ that would get in the way of typing.

The application menu (`src/main/app/menu.ts`) owns the standard macOS shortcuts. Items that need the page, such as Settings, are sent to the renderer as menu commands over `MENU_COMMAND_CHANNEL`, a one-way channel separate from `PlotApi`.

Monaco needs a real browser, so component tests replace `DiffViewer` with `src/renderer/test/fake-diff-viewer.tsx`, which honors the same contract: `goToChange`, `onChangesComputed`, and `onReveal`. Everything that decides what to show lives outside `DiffViewer` and is tested directly.

## Testing

| Layer                 | Tool                                  | Location                                           |
| --------------------- | ------------------------------------- | -------------------------------------------------- |
| Main and shared logic | Vitest in Node.js                     | `src/main/**/*.test.ts`, `src/shared/**/*.test.ts` |
| React components      | Vitest with jsdom and Testing Library | `src/renderer/**/*.test.tsx`                       |

Tests sit next to the code they cover. Tests use made-up data, such as `octocat/hello-world`, never real repositories.

The repository cache is tested against real git. `createFixtureRepository` builds a throwaway repository with a base branch and a pull request branch, and the tests fetch from it over `file://` exactly as the app fetches from GitHub.

## Dependencies

All npm packages are `devDependencies`. electron-vite bundles the main, preload, and renderer code, and the packaged app only contains the build output in `out/`. Add a runtime `dependency` only for a package that cannot be bundled, such as a native module.
