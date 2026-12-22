# Smrt

An Electron app for reading PDFs with notes and highlights, writing markdown, studying flashcards
and quizzes, and opening HTML pages. See README.md for what it does from the user's side.

## Layout

- `electron/` is the main process.
  - `main.ts`: windows, menus and the IPC handlers.
  - `library.ts`: every read and write in the library, including the sidecar files.
  - `preload.ts`: exposes the handlers as `window.smrt`.
  - `mcp.ts`: the MCP server agents use, run without the app; its tools are in `agent.ts`, which records every
    change in the git history in `history.ts`. `pdfText.ts` reads PDFs' text for it.
  - `webServer.ts`: the web app's server, also run without the app, by `server.ts`. It offers the library's
    handlers over HTTP and reports library changes as server-sent events. PDFs' bytes go around the JSON calls:
    they are read from `/files/` and uploaded to `/api/importPDF`.
  - `trash.ts`: the web server's trash, as servers have none, and the clearing of old undo versions.
- `src/` is the React renderer.
  - `App.tsx`: the dockview layout, sidebars, dialogs and menu commands.
  - `views/`: one view per file type.
  - `web/`: the web app (`web.html`). `main.tsx` shows `App.tsx` on wide screens and `Web.tsx`, for reading and
    studying, on phones. `bridge.ts` makes `window.smrt` call `electron/webServer.ts`, so the views work unchanged;
    `window.smrt.desktop` tells the two apart where they have to differ.
  - `components/`: shared UI; `components/ui/` holds shadcn components.
  - `lib/`: logic without UI, tested beside it.
  - `styles/`: `app.css` for the app, `tailwind.css` for Tailwind and shadcn.
- `docs/html-pages.md` explains how to write HTML pages that look native in the app.
- `scripts/` holds the dev, seed, build and DMG scripts, and `backup.sh`, which runs on the web app's server. `scripts/fixtures/` holds the sample library.

## Commands

Node 24 runs the TypeScript scripts and tests directly.

- `npm run dev`: Vite with hot reload and Electron, against a sample library in `.dev-data/`.
  Changes under `electron/` need a restart. `npm run seed` resets the sample library.
- `npm run check`: type-checks everything.
- `npm test`: runs the `*.test.ts` files with `node:test`.
- `npm run build`: bundles `electron/` into `build/` and the renderer into `dist/`.
- `npm run dev:web`: the web app with hot reload, against the sample library. `npm run build:web` builds it
  into `dist-web/`, and `npm run deploy -- <ssh host>` installs it on a server (see README.md).

Run `npm run check` and `npm test` before you call something done. For UI changes, also try them in
`npm run dev`.

## How things fit together

- The renderer touches files only through `window.smrt`. To add a call:
  1. Add the function to `createHandlers` in `electron/main.ts`.
  2. List it in `channels` in `electron/preload.ts`. A missing entry is a type error.
- Paths from the renderer are untrusted. Resolve them through `library.ts`, which
  keeps them inside the library.
- To add a command:
  1. Add its label and shortcut to `commandList` in `electron/commands.ts`. The command palette lists it
     from there, and a test fails if its shortcut is already taken. The web app has no menu bar and finds shortcuts
     with `commandFor`; browsers keep some, such as ⌘W and ⌘N, so give those an `inBrowser` one too.
  2. Put `item("yourCommand")` in a menu in `buildMenu` in `electron/main.ts`.
  3. Handle it in `onCommand` in `src/App.tsx`, and say when it applies in `applies`. Commands for the
     open file go through `PaneHandle` in `src/components/Pane.tsx`.
- Edits are saved as they happen; there is no Save command.
  - Before a file is renamed, moved or trashed, `flushEditors()` lets its pending saves land first.
  - Editors save through `createSaver` in `src/lib/saver.ts`. It runs saves in order, retries ones that can't reach the
    web server, and sends each with the revision (`electron/revision.ts`) the edit started from. The library answers
    "conflict" when the file has changed since, and `components/Saving.tsx` asks which version to keep.
  - Tell the saver what's on disk with `loaded` whenever an editor starts showing it; otherwise the next save looks like
    a conflict, or hides one. Agents save without a revision, which overwrites.
- `Reader.tsx` keeps its state in the mutable `s` object and redraws with `update()`, because drags
  and typing change it many times a second. Follow that pattern inside it.
- Undo history for page edits lasts one session; earlier PDF versions are moved to the Trash.
- Agents change files from another process, so `main.ts` watches the library and the renderer reloads what changed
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

## Releases

Bump `version` in `package.json`, then push a `v<version>` tag, and CI builds and publishes the
signed DMG. Only tag a release when asked.
