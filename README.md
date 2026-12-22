# Smrt

A PDF library and reader with per-page notes and a markdown editor, built with Electron, React,
TypeScript, pdf.js and Tiptap. Releases are built for Apple Silicon Macs; on Intel Macs, Windows and
Linux, run it from source (see [Run](#run)).

PDFs, markdown files and flashcard decks live in folders inside the `Library` folder in Smrt's app data directory:

| System  | Library folder                                 |
| ------- | ---------------------------------------------- |
| macOS   | `~/Library/Application Support/Smrt/Library/`  |
| Windows | `%APPDATA%\Smrt\Library\`                     |
| Linux   | `~/.config/Smrt/Library/`                      |

Each PDF can have sidecar files next to it: `<name>.notes.json` for page notes,
`<name>.annotations.json` for highlights and text boxes, and `<name>.position.json`
for the last page and zoom.

Right-click a page to insert a blank page after it, duplicate, rotate or delete it.
These edits rewrite the PDF itself; the previous version goes to the Trash each time.
Undo covers page edits, highlights, notes and text boxes until you open another PDF or quit.
While you edit a text box, the bar above the PDF toolbar makes its text bold, italic or underlined
changes its size and colour.

Right-click a folder and choose **New Markdown File…** to write notes of your own. They are
plain `.md` files, saved as you type; images are embedded in them as data URLs. Type `/` to
add headings, lists, checklists, quotes, code, dividers or images, and select text to format it.

Choose **New Flashcard Deck…** on a folder to make a `.cards` file. A deck opens ready to study:
press Space to flip a card and ← → to move between cards. Right-click a deck and choose
**Edit Cards** to add or change cards; both sides are written in markdown.

`.quiz` files placed in a folder open as quizzes, one question at a time: multiple choice, true or
false, and fill in the blank.

`.html` files placed in a folder open as interactive pages. Their scripts run in a sandbox
without access to the library, relative links to files beside them work, and links that open
a new window go to your browser. Pages take on Smrt's fonts and colours, in light and dark mode,
unless they style themselves; [docs/html-pages.md](docs/html-pages.md) explains how to write pages,
for people and AI agents alike.

On first launch, an existing library from the old macpdf app is copied over; the
original folder is left as it was.

## Agents (MCP)

Smrt includes an [MCP](https://modelcontextprotocol.io) server, so agents such as Claude can read your
library and add to it: summarise PDFs into markdown, explain them, and make flashcard decks, quizzes
and HTML pages. Smrt doesn't need to be running. Add it to your MCP client's configuration:

```json
{
  "mcpServers": {
    "smrt": {
      "command": "/Applications/Smrt.app/Contents/MacOS/Smrt",
      "args": ["/Applications/Smrt.app/Contents/Resources/app.asar/build/mcp.cjs"],
      "env": { "ELECTRON_RUN_AS_NODE": "1" }
    }
  }
}
```

From a checkout, run `npm run build` and use `"command": "node", "args": ["<checkout>/build/mcp.cjs"]`
instead. Set `SMRT_USER_DATA` in `env` to point it at another data folder, such as `<checkout>/.dev-data`.

Agents can read everything, including your notes and the text you highlighted. They can write
markdown files, decks, quizzes and HTML pages, add notes and highlights to PDFs, create folders, and
rename, move or delete files. They never change a PDF's contents and can't delete PDFs.

Every change an agent makes is a commit in a git repository at `History.git` in Smrt's app data
folder, with the library as its work tree, so the library itself has no `.git` folder. Your own edits
are committed first, as "Edits in Smrt". Text files are tracked in full; PDFs are tracked by path and a
hash of their contents in `.manifest` at the library's root. Ask the agent to show its history or revert
a change (the `history_log`, `history_show` and `history_revert` tools), or use git yourself:

```sh
git --git-dir ~/Library/Application\ Support/Smrt/History.git log --stat
```

A revert stops without changing anything if a file has been edited since. Open files and the sidebar
update as an agent changes them.

## In the browser

Smrt also runs as a web app, on a server of your own, such as a home server, which keeps a copy of the
library; agents can work there too. On computers and tablets it does what the desktop app does. On phones
you can browse the library, read PDFs, markdown files and HTML pages, study decks and take quizzes.

Browsers keep some shortcuts for themselves, so a few have another one there: ⌃⌘M makes a markdown file, ⌃⌘W closes
a tab and ⇧⌃⌘T reopens it, ⌃⌘[ and ⌃⌘] switch tabs, and ⇧⌃⌘N shows the notes. The ⌘ button above the sidebar lists
every command. The web app follows the device's light or dark mode, and each browser keeps its own settings.

1. Install it on a Linux server with Node 24 or later, over SSH:

   ```sh
   npm run deploy -- <ssh host>
   ```

   This puts the web app and the MCP server in `~/.local/share/smrt` and runs the web app as the systemd
   user service `smrt-web`, on `127.0.0.1:4310`. Its library is in `~/.config/Smrt/Library`, where the
   MCP server looks too, so for agents on the server use `"command": "node", "args":
   ["/home/<you>/.local/share/smrt/build/mcp.cjs"]`. Run the same command again to update it.

2. Reach it from your other devices over a private network. There is no login: anyone who can reach the web app can
   read, change and delete everything in your library, so don't expose it to the internet. With
   [Tailscale](https://tailscale.com):

   ```sh
   sudo tailscale serve --bg --https=8444 http://127.0.0.1:4310
   ```

   Open `https://<server>.<tailnet>.ts.net:8444` in a browser. Add it to the Home Screen on a phone, or install it
   as an app on a computer.

   To keep other websites out, the server only answers to `localhost`, IP addresses and Tailscale's names.
   To reach it by another name, run `systemctl --user edit smrt-web` on the server and add
   `Environment=SMRT_HOST=<name>` under `[Service]`.

3. Keep the library the same on your computer and the server with [Syncthing](https://syncthing.net):
   share the `Library` folder only, never `History.git`, and ignore `/.manifest` and `*.tmp`. Each
   computer keeps its own history. If you study a deck on your phone while you edit it on your computer,
   Syncthing keeps both versions and marks one as a conflict.

4. Back it up. `scripts/backup.sh` backs up the library, the history and the trash every night with
   [restic](https://restic.net), encrypted, to any storage restic supports, such as Cloudflare R2. On the server, put
   it in `~/.local/share/smrt-backup` with the `restic` program beside it, then run it there:

   ```sh
   ./backup.sh setup s3:https://<account>.r2.cloudflarestorage.com/<bucket>
   ```

   It asks for the storage's keys, makes the first backup, checks that it restores, and turns on the nightly timer. Keep
   the password it points you to somewhere else too: without it the backups can't be read. `./backup.sh test` restores
   the latest backup to a temporary folder and compares it with the library. The web app says so when two nights have
   gone by without a backup.

   Backups are never pruned, so the storage can refuse to delete them, which protects them if the server is broken into.
   On R2, add bucket lock rules without an end for the prefixes `data/`, `index/`, `snapshots/`, `keys/` and `config`,
   but not `locks/`, which restic has to clear.

Files deleted through the web app move to `~/.config/Smrt/Trash` on the server, in a folder named after when they
were deleted (in UTC), and are removed for good after 30 days. To put one back, move it to the same place in
`Library`. Undo for page edits reaches back 7 days at most.

To work on the web app, run `npm run dev:web`. It serves the sample library at
http://localhost:5174/web.html, and on your network for a phone.

## Install

On an Apple Silicon Mac, download `Smrt-<version>-arm64.dmg` from the
[latest release](https://github.com/adotew/smrt/releases/latest), open it and drag Smrt into
Applications.

Smrt checks for a newer release on launch, downloads it in the background and offers to restart into
it; **Smrt → Check for Updates…** checks by hand.

## Run

Requires Node 24 or later, which runs the TypeScript build scripts and tests directly.

```sh
npm install
npm start
```

For development with hot-reloading:

```sh
npm run dev
```

This serves the renderer from Vite at http://localhost:5173 and opens Electron
against it, so React/CSS edits update the window instantly. Changes under
`electron/` still need a restart.

Dev runs use their own data in `.dev-data/` instead of your real library. It is filled
with sample PDFs, notes, highlights, markdown files and decks on first run; `npm run seed`
resets it.

`npm start` bundles the main and preload processes from `electron/` into `build/`,
builds the React renderer into `dist/`, and launches Electron.

| Action          | macOS                    | Windows and Linux     |
| --------------- | ------------------------ | --------------------- |
| Command palette | Shift + Command + P      | Ctrl + Shift + P      |
| Go to file      | Command + P              | Ctrl + P              |
| New markdown file | Command + N            | Ctrl + N              |
| New folder      | Option + Command + N     | Ctrl + Alt + N        |
| Import PDF      | Command + O              | Ctrl + O              |
| Close tab       | Command + W              | Ctrl + W              |
| Reopen closed tab | Shift + Command + T    | Ctrl + Shift + T      |
| Next / previous tab | Shift + Command + ] / [ or Control + Tab / Shift + Control + Tab | Ctrl + Shift + ] / [ or Ctrl + Tab / Ctrl + Shift + Tab |
| Reveal in sidebar | Shift + Command + E    | Ctrl + Shift + E      |
| Undo / redo     | Command + Z / Shift + Command + Z | Ctrl + Z / Shift + Ctrl + Z |
| Find in PDF     | Command + F              | Ctrl + F              |
| Find next / previous | Command + G / Shift + Command + G | Ctrl + G / Ctrl + Shift + G |
| Next / previous page | Option + Command + ↓ / ↑ | Ctrl + Alt + ↓ / ↑ |
| Go to page      | Option + Command + G     | Ctrl + Alt + G        |
| Highlight selection | Control + Command + H | Ctrl + Alt + H       |
| Add note to page | Control + Command + T   | Ctrl + Alt + T        |
| Toggle sidebar  | Command + B              | Ctrl + B              |
| Toggle notes    | Command + Shift + N      | Ctrl + Shift + N      |
| Split view      | Command + \              | Ctrl + \              |
| Zoom in / out   | Command + = / −          | Ctrl + = / −          |
| Actual size     | Command + 0              | Ctrl + 0              |
| Zoom to fit     | Command + 9              | Ctrl + 9              |
| Fullscreen      | Control + Command + F    | F11                   |

You can also pinch to zoom on a trackpad. In the find bar, Enter and Shift + Enter step through the
matches and Escape closes it.

The command palette lists every command that applies to the open file, with its shortcut. Go to File
switches to it when you type `>`. In the sidebar, the arrow keys move between items, Enter opens a
file or a folder, F2 renames, and Command + Backspace (Delete elsewhere) moves to the Trash.

Right-click a file and choose **Open in Split View** to show it beside the current one. Drag the
divider to resize the panes, or all the way to an edge to close one; the sidebar and menu commands
act on the pane you last clicked.

## Package

```sh
npm run package
```

This writes an unsigned app for the system you run it on to
`release/Smrt-<platform>-<arch>/`. For example, on an Apple Silicon Mac:

```sh
open release/Smrt-darwin-arm64/Smrt.app
```

If macOS blocks the app, right-click it and choose **Open** the first time.

```sh
npm run dmg
```

This packages and signs the Apple Silicon app, then writes, signs and notarizes
`release/Smrt-<version>-arm64.dmg`. It needs a Developer ID Application certificate in the keychain
and notarization credentials stored once:

```sh
xcrun notarytool store-credentials smrt --apple-id <apple-id> --team-id 4QXWK32FYX
```

## Release

1. Bump `version` in `package.json`, commit and push.
2. Push a tag matching the version:

   ```sh
   git tag v1.0.3 && git push origin v1.0.3
   ```

The `Release` workflow then builds, signs and notarizes the disk image and publishes it as a GitHub
release. It needs these repository secrets: `APPLE_CERTIFICATE_P12` (the Developer ID Application
certificate exported as `.p12`, base64-encoded), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID` and
`APPLE_APP_PASSWORD` (an app-specific password). To release by hand instead, run `npm run dmg` and
`gh release create`.

Installed copies update through [update.electronjs.org](https://github.com/electron/update.electronjs.org),
which serves the release's `Smrt-<version>-darwin-arm64.zip` to Electron's `autoUpdater`.

## Check and test

```sh
npm run check
npm test
```

`check` type-checks the whole app, including the React components. The IPC API in
`window.smrt` is typed from the handlers in `electron/main.ts`.

Tests cover folder and name validation, PDF importing and renaming, markdown files, notes,
reading positions, page edits, and duplicate-file protection in `electron/library.ts`, the agent
tools and their history in `electron/agent.ts` and `electron/history.ts`, and quiz
parsing, card scheduling, toggles and PDF search in `src/lib/`.
