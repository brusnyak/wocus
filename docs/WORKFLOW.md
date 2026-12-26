# Development workflow — how Wocus is built and proven

Written 2026-12-26 after two owner rounds where “tests pass” ≠ “works”.
This is the process every change here must follow. Policy lives in
`~/ai-context/CLAUDE.md` + `~/ai-context/rules/quality.md` (“Working software”);
this file is the repo-local how-to.

## The roast (what was lacking, and why it shipped broken twice)

1. **Fixtures mirrored the implementation, not the owner.** Round 1 tested a
   tidy markdown table with leading pipes and an HTML clipboard — exactly the
   flavors the code handled. The owner pastes big real documents, GFM tables
   without leading pipes, and unicode box-drawing tables from terminals/LLMs.
   All now have E2E cases (they failed first, then passed).
2. **I reinvented what ProseMirror already does.** `prosemirror-view`'s
   `clipboard.ts` parses rich HTML through the schema (tables included).
   My custom HTML-table extraction *discarded* everything around the table
   in mixed documents. Lesson: read the framework's clipboard path before
   intercepting paste; intercept only the bare-table case the schema
   handles worse.
3. **I coded a subset from memory instead of the spec.** GFM tables
   (github.github.com/gfm, “Tables (extension)”): leading/trailing pipes are
   optional, delimiter cells are hyphens with optional colons. My parser
   required a leading pipe — stricter than the format owners actually paste.
4. **“Open” was never defined by the user's intent.** New-tab ≠ view.
   Owner asked for full-screen viewing; Download must be the only
   file-saving action. Semantics get defined before coding, and E2E asserts
   the *distinction* (lightbox present, no popup, download fires separately).
5. **Mock-green twice in a row.** Unit tests re-implementing the DOM passed
   while the app was visibly broken. Green gate ≠ done; only driving the
   real app in a browser counts. Anything not browser-driven must be
   reported as `unverified: not browser-tested`.

## Research (primary sources, checked before the fix)

- ProseMirror `src/clipboard.ts` (`parseFromClipboard`): plain-text mode is
  chosen by `plainText || inCode || !html`; HTML goes through
  `transformPastedHTML` + schema `DOMParser.parseSlice`. → Let PM parse
  mixed HTML; only intercept bare tables and plain-text table flavors.
- GFM Tables extension spec: header row + delimiter row + data rows; cells
  separated by `|`; leading/trailing pipes optional; delimiter = hyphens
  with optional `:`. → Parser accepts optional outer pipes, escaped `\|`,
  and hard-wrapped continuation lines (cell-count mismatch ⇒ continuation).
- No library was adopted for box-drawing tables: detection/parsing lives in
  `src/lib/tableUtils.js` beside the other pure paste converters.

## Reproduce first (always)

1. Add the failing case to `tests/e2e/repro_owner.py` using the owner's real
   input shape (full clipboard payload, screenshot from the bug report).
2. Run it, watch it fail, keep the screenshot. Only then fix.
3. Unit-test pure parsers in `verify-tests2.js`; E2E-test everything the
   owner touches. A helper unit test never substitutes for the browser flow.

## How the app is opened and tested

- Tool: the `webapp-testing` skill (Playwright). **Local app ⇒ Playwright**
  (`scripts/with_server.py --help` first, black-box). `ego-browser` is for
  logged-in sites only — never for localhost/public testing. `orca-cli`
  browser is the fallback local lane.
- Server: `with_server.py --server "npm run dev" --port 5173 -- python3 tests/e2e/repro_owner.py`,
  or the self-contained gate runner `npm run test:e2e` (`tests/e2e/run_e2e.py`
  boots/kills its own Vite). Wait for `networkidle` before inspecting DOM.
- Every flow: screenshot before/after, console-error collection, DOM-state
  assertions (node types/counts), downloads asserted by filename + size,
  reload-and-reassert for anything persisted.
- Clipboard tests dispatch real `ClipboardEvent`s with each flavor the owner
  uses: `text/html` (rich + bare-table), `text/plain` markdown, TSV,
  box-drawing/ASCII, mixed documents, file items. Synthetic `.click()` is
  not a substitute for real mouse/keyboard where the bug is input-path
  specific (slash hover race, cell selection timing).
- Screenshots land in `tests/e2e/shots/` (gitignored). View them yourself —
  never trust a green count alone.

## ProseMirror/Tiptap pitfalls found the hard way (do not rediscover)

- `TextSelection.near(doc, pos)` at doc end **throws** (“reading
  'inlineContent'”) and from a cell-start boundary lands *before* the cell,
  so table commands silently no-op. Position cursors explicitly
  (`TextSelection.create` at computed in-cell/doc positions).
- `insertContent` selects the inserted range by default; the next keystroke
  **replaces** the inserted node. After inserting attachments, collapse the
  cursor after the node (and ensure a trailing paragraph exists).
- NodeSelection on `fileBlock` made all card text invisible in Chrome
  (hideselection/::selection interaction). `fileBlock` is `selectable: false`;
  removal is via the card ✕. Card buttons `preventDefault` on `mousedown`
  so editor focus (and typing) survives card clicks.
- NodeView root DOM must stay stable for PM's lifetime — never swap it via
  `replaceChild`; mutate children in place.
- Slash menu: hover must only toggle classes. Rebuilding menu DOM on
  `mouseenter` destroys the button under the cursor mid-click.
- Slash trigger must not require an *empty* PM selection: after
  select-all+delete PM leaves a non-collapsed selection at doc level.
  Trigger on “nothing before cursor in block” instead.
- `window.open('data:...')` is blocked by Chrome — convert data URLs to
  blob URLs synchronously, or (for images) show the in-app lightbox.
- Event-target cell detection via `event.target.closest('td,th')` is
  unreliable (target is the editor root); derive cells from PM selection
  (`nodeDOM(pos)` at the cell node position; `domAtPos` at boundaries can
  return the row/tbody).

## Gate (definition of done)

```bash
npm test            # node/JSDOM unit tests — pure logic only
npm run test:e2e    # Playwright owner flows in headless Chromium (23 checks)
python3 ~/ai-context/scripts/gate.py wocus   # both, must PASS
```

- A **different agent** re-runs the gate; accept on command + exit + output.
- Branch `agent/*` → fast-forward `main` → push → confirm the live Vercel
  bundle contains the change (asset hash changes; grep a UI string).
- Stop servers/browsers you started. Log the change on the owning ticket
  (`~/.claude/scripts/ticket`) and append lessons to
  `~/memory-vault/pages/lessons-never-repeat.md`.
- Two failed attempts on one flow: stop, write what failed, fresh session.
