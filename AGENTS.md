# Smrt

A web app for reading PDFs with notes and highlights, writing markdown, studying flashcards
and quizzes, and opening HTML pages, served from the user's own server. See README.md for what it does from the
user's side.

## Layout

- `server/` runs on Node, without a browser.
  - `library.ts`: every read and write in the library, including the sidecar files.
  - `webServer.ts`: the web app's server, run by `server.ts`. It offers the library's
    handlers over HTTP and reports library changes as server-sent events. PDFs' bytes go around the JSON calls:
    they are read from `/files/` and uploaded to `/api/importPDF`.
  - `trash.ts`: the server's trash, and the clearing of old undo versions.
  - `mcp.ts`: the MCP server agents use, run on its own; its tools are in `agent.ts`, which records every
    change in the git history in `history.ts`. `pdfText.ts` reads PDFs' text for it.
- `src/` is the React app.
  - `web/`: where it starts. `main.tsx` shows `App.tsx` on wide screens and `Web.tsx`, for reading and
    studying, on phones. `bridge.ts` makes `window.smrt`, which calls `server/webServer.ts`.
  - `App.tsx`: the dockview layout, sidebars, dialogs and commands.
  - `views/`: one view per file type.
  - `components/`: shared UI; `components/ui/` holds shadcn components.
  - `lib/`: logic without UI, tested beside it.
  - `styles/`: `app.css` for the app, `tailwind.css` for Tailwind and shadcn.
- `docs/html-pages.md` explains how to write HTML pages that look native in the app.
- `scripts/` holds the dev, seed, build and deploy scripts, and `backup.sh`, which runs on the server. `scripts/fixtures/` holds the sample library.

## Commands

Node 24 runs the TypeScript scripts and tests directly.

- `npm run dev`: the app with hot reload, against a sample library in `.dev-data/`.
  Changes under `server/` need a restart. `npm run seed` resets the sample library.
- `npm run check`: type-checks everything.
- `npm test`: runs the `*.test.ts` files with `node:test`.
- `npm run build`: bundles `server/` into `build/` and the app into `dist/`.
- `npm run deploy -- <ssh host>`: builds the app and installs it on a server (see README.md).

Run `npm run check` and `npm test` before you call something done. For UI changes, also try them in
`npm run dev`.

## How things fit together

- The app touches files only through `window.smrt`. To add a call, return it from `createLibrary` in
  `server/library.ts`, or add it to `createHandlers` in `server/webServer.ts` if it isn't about the library.
  `window.smrt` then has it, typed. Calls whose names start with `list` or `read` run at once; the rest wait their
  turn, so name them accordingly.
- Paths from the app are untrusted. Resolve them through `library.ts`, which
  keeps them inside the library.
- To add a command:
  1. Add its label and shortcut to `commandList` in `src/lib/commands.ts`. The command palette lists it
     from there, `commandFor` finds its shortcut, and a test fails if that is already taken. Browsers keep some
     shortcuts, such as ⌘W and ⌘N, so give those an `inBrowser` one too.
  2. Handle it in `onCommand` in `src/App.tsx`, and say when it applies in `applies`. Commands for the
     open file go through `PaneHandle` in `src/components/Pane.tsx`.
- Edits are saved as they happen; there is no Save command.
  - Before a file is renamed, moved or trashed, `flushEditors()` lets its pending saves land first.
  - Editors save through `createSaver` in `src/lib/saver.ts`. It runs saves in order, retries ones that can't reach the
    server, and sends each with the revision (`server/revision.ts`) the edit started from. The library answers
    "conflict" when the file has changed since, and `components/Saving.tsx` asks which version to keep.
  - Tell the saver what's on disk with `loaded` whenever an editor starts showing it; otherwise the next save looks like
    a conflict, or hides one. Agents save without a revision, which overwrites.
- `Reader.tsx` keeps its state in the mutable `s` object and redraws with `update()`, because drags
  and typing change it many times a second. Follow that pattern inside it.
- Undo history for page edits lasts one session; earlier PDF versions are moved to the Trash.
- Agents change files from another process, so the server watches the library (`watch.ts`) and the app reloads what changed
  (`useFileChange` in `src/lib/library.ts`). Views compare with what they show, because the app's own saves are
  reported too. Agents never change a PDF's contents, but another device can, so the Reader reloads it.

## Style

- No formatter is configured. Match the code around you: two-space indents, double quotes,
  semicolons, lines up to about 140 characters.
- Use comments to explain why, not what, in full sentences. A `shortcut:` comment marks a known,
  deliberate trade-off and says when it would need revisiting.
- Interface text follows macOS conventions: Title Case in menus and buttons, and "…" on items that
  ask for more input. Use British spelling ("colour").
- Styles:
  - Plain CSS lives in `src/styles/app.css`, in the `app` cascade layer. Tailwind utilities are
    mostly used in shadcn components.
  - Take colours from the variables at the top of `app.css`, so light and dark mode both work.
- Icons come from the Solar Linear set. Add new ones to `src/components/Icon.tsx`.
