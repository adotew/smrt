# Smrt

A web app for PDFs with notes, markdown, flashcards, quizzes and HTML pages, served from the user's own server.
README.md describes its features.

- `server/`: reading and writing the library (`library/`), the web server (`web/`) and the `smrt` command for agents (`cli/`).
- `src/`: the React app. `web/main.tsx` shows `App.tsx` on wide screens and `web/Web.tsx` on phones.
- `docs/html-pages.md`: how to write HTML pages for the library. `smrt guide` prints it for agents.

## Commands

- `npm run dev`: hot reload, with a sample library in `.dev-data/`. Changes under `server/` need a restart.
- `SMRT_USER_DATA=.dev-data node build/cli.cjs`: the `smrt` command on the sample library, after `node scripts/build.ts`.
  Without `SMRT_USER_DATA` it changes the real library.
- `npm run check` and `npm test`: run both before calling something done, and try UI changes in `npm run dev`.

## Rules

- The app reaches files only through `window.smrt`, typed from `createHandlers` in `server/web/webServer.ts`, which includes
  what `createLibrary` returns. Calls named `list…` or `read…` run at once; all others run one at a time.
- Paths from the app are untrusted: resolve them through `library.ts`.
- Commands go in `src/lib/commands.ts`, and in `onCommand` and `applies` in `src/App.tsx`. Give shortcuts that browsers
  keep, such as ⌘W, an `inBrowser` one.
- Editors save through `createSaver` in `src/lib/saver.ts`. Call its `loaded` whenever an editor shows what's on disk,
  or conflicts are missed or made up. Call `flushEditors()` before moving, renaming or trashing a file.
- Agents and other devices change files at any time. Views follow with `useFileChange`, which also reports the app's
  own saves, so compare contents first.
- `Reader.tsx` keeps its state in the mutable `s` and redraws with `update()`. Follow that inside it.

## Style

- Don't write comments. Put reasons in commit messages.
- No formatter: two-space indents, double quotes, semicolons, lines up to about 140 characters.
- Interface text: Title Case in menus and buttons, "…" when more input follows, British spelling.
- Take colours from the variables in `src/styles/app.css`. `--sidebar` must match `--smrt-bg` in `server/web/page.css` and
  `theme-color` in `index.html`.
- Icons are Solar Linear, in `src/components/Icon.tsx`.
