# Smrt

A PDF library and reader with per-page notes and a markdown editor, built with React, TypeScript, pdf.js
and Tiptap. It is a web app that runs on a server of your own, such as a home server (see [Install](#install)), or on
your computer (see [Run](#run)). On computers and tablets it does everything below. On phones you can browse the
library, read PDFs, markdown files and HTML pages, study decks and take quizzes.

PDFs, markdown files and flashcard decks live in folders inside the `Library` folder in Smrt's data directory, on the
computer that runs it:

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
Undo covers page edits, highlights, notes and text boxes until you open another PDF or close Smrt.
While you edit a text box, the bar above the PDF toolbar makes its text bold, italic or underlined,
and changes its size and colour.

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

## Agents

The `smrt` command lets agents with a shell, such as Claude Code, read your library and add to it: summarise PDFs into
markdown, explain them, and make flashcard decks, quizzes and HTML pages. The web app doesn't need to be running.

[Installing](#install) Smrt on a server puts `smrt` in `~/.local/bin` there. To use it from a checkout, run
`npm run build`, then `ln -s "$PWD/build/cli.cjs" ~/.local/bin/smrt`. Then add this to your agents' instructions, such as
`CLAUDE.md` or `AGENTS.md`:

```
My study library is in Smrt. Read and change it with the `smrt` command (start with `smrt help`), and never change the library's files directly.
```

`smrt help` lists the commands, and `smrt help <command>` explains one. For example:

```sh
smrt read "Biology/Cells.pdf" --pages 3-10
smrt write "Biology/Summary.md" -m "Summarise cells" < summary.md
```

Changes are recorded under the name in `--author` or `SMRT_AUTHOR`. Set `SMRT_USER_DATA` to use another data folder, such
as `<checkout>/.dev-data`. Over SSH, `~/.local/bin` may not be in the PATH; use `ssh <host> '~/.local/bin/smrt list'`.

Agents can read everything, including your notes and the text you highlighted. They can write
markdown files, decks, quizzes and HTML pages, add notes and highlights to PDFs, create folders, and
rename, move or delete files. They never change a PDF's contents and can't delete PDFs.

Every change an agent makes is a commit in a git repository at `History.git` in Smrt's data
folder, with the library as its work tree, so the library itself has no `.git` folder. Your own edits
are committed first, as "Edits in Smrt". Text files are tracked in full; PDFs are tracked by path and a
hash of their contents in `.manifest` at the library's root. Use `smrt log`,
`smrt show <id>` and `smrt revert <id>` to look through the history and undo a change, or git itself:

```sh
git --git-dir ~/.config/Smrt/History.git log --stat
```

That is the path on Linux; on macOS it is `~/Library/Application\ Support/Smrt/History.git`.

A revert stops without changing anything if a file has been edited since. Open files and the sidebar
update as an agent changes them.

## Install

1. Install it on a Linux server with Node 24 or later, from a checkout on that server:

   ```sh
   npm install
   npm run deploy
   ```

   This puts the web app and the `smrt` command in `~/.local/share/smrt` and runs the web app as the systemd
   user service `smrt-web`, on `127.0.0.1:4310`. Its library is in `~/.config/Smrt/Library`, where
   `smrt` looks too. Run the same commands again after `git pull` to update it.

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

3. If you also want the library on your computer, such as for agents there, keep the two the same with
   [Syncthing](https://syncthing.net): share the `Library` folder only, never `History.git`, and ignore `/.manifest` and `*.tmp`. Each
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

Files deleted in Smrt move to the `Trash` folder beside `Library`, such as `~/.config/Smrt/Trash` on a Linux server, in
a folder named after when they were deleted (in UTC), and are removed for good after 30 days. To put one back, move it to the same place in
`Library`. Undo for page edits reaches back 7 days at most.

The web app follows the device's light or dark mode, and each browser keeps its own settings.

## Run

Requires Node 24 or later, which runs the TypeScript build scripts and tests directly.

```sh
npm install
npm start
```

This bundles the servers from `server/` into `build/`, builds the React app into `dist/`, and serves it at
http://127.0.0.1:4310. Set `PORT` to use another port.

For development with hot-reloading:

```sh
npm run dev
```

This serves the app from Vite at http://localhost:5174, and on your network for a phone, so React/CSS edits show
instantly. Changes under `server/` still need a restart.

Dev runs use their own data in `.dev-data/` instead of your real library. It is filled
with sample PDFs, notes, highlights, markdown files and decks on first run; `npm run seed`
resets it.

## Shortcuts

| Action          | macOS                    | Windows and Linux     |
| --------------- | ------------------------ | --------------------- |
| Command palette | Shift + Command + P      | Ctrl + Shift + P      |
| Go to file      | Command + P              | Ctrl + P              |
| New markdown file | Control + Command + M  | Ctrl + Alt + M        |
| New folder      | Option + Command + N     | Ctrl + Alt + N        |
| Import PDF      | Command + O              | Ctrl + O              |
| Close tab       | Control + Command + W    | Ctrl + Alt + W        |
| Reopen closed tab | Shift + Control + Command + T | Ctrl + Alt + Shift + T |
| Next / previous tab | Control + Command + ] / [ | Ctrl + Alt + ] / [ |
| Reveal in sidebar | Shift + Command + E    | Ctrl + Shift + E      |
| Undo / redo     | Command + Z / Shift + Command + Z | Ctrl + Z / Shift + Ctrl + Z |
| Find in PDF     | Command + F              | Ctrl + F              |
| Find next / previous | Command + G / Shift + Command + G | Ctrl + G / Ctrl + Shift + G |
| Next / previous page | Option + Command + ↓ / ↑ | Ctrl + Alt + ↓ / ↑ |
| Go to page      | Option + Command + G     | Ctrl + Alt + G        |
| Highlight selection | Control + Command + H | Ctrl + Alt + H       |
| Add note to page | Control + Command + T   | Ctrl + Alt + T        |
| Toggle sidebar  | Command + B              | Ctrl + B              |
| Toggle notes    | Shift + Control + Command + N | Ctrl + Alt + Shift + N |
| Split view      | Command + \              | Ctrl + \              |
| Zoom in / out   | Command + = / −          | Ctrl + = / −          |
| Actual size     | Command + 0              | Ctrl + 0              |
| Zoom to fit     | Command + 9              | Ctrl + 9              |

Browsers keep some of the usual shortcuts for themselves, such as Command + W. Where they pass them on, as they may once
Smrt is installed as an app, those work too.

You can also pinch to zoom on a trackpad. In the find bar, Enter and Shift + Enter step through the
matches and Escape closes it.

The command palette, also behind the ⌘ button above the sidebar, lists every command that applies to the open file, with
its shortcut. Go to File switches to it when you type `>`. In the sidebar, the arrow keys move between items, Enter opens a
file or a folder, F2 renames, and Command + Backspace (Delete elsewhere) moves to the Trash.

Right-click a file and choose **Open in Split View** to show it beside the current one. Drag the
divider to resize the panes, or all the way to an edge to close one; the sidebar and commands
act on the pane you last clicked.

## Check and test

```sh
npm run check
npm test
```

`check` type-checks the whole app, including the React components. The API in
`window.smrt` is typed from the handlers in `server/web/webServer.ts`.

Tests cover folder and name validation, PDF importing and renaming, markdown files, notes,
reading positions, page edits, and duplicate-file protection in `server/library/library.ts`, the `smrt`
command, its history and its lock in `server/cli/`, and quiz
parsing, card scheduling, toggles and PDF search in `src/lib/`.
