# Otter Desktop

A GitHub Desktop-inspired Git GUI built with Electron + Node.js.

## Features

| Feature                                | Status |
| -------------------------------------- | ------ |
| Clone repository (URL → local folder)  | ✅     |
| Open local repository                  | ✅     |
| Recent repositories list               | ✅     |
| View changed files (staged / unstaged) | ✅     |
| Syntax-highlighted diff view           | ✅     |
| Stage / unstage individual files       | ✅     |
| Stage all / unstage all                | ✅     |
| Discard changes                        | ✅     |
| Commit with summary + description      | ✅     |
| Push to remote                         | ✅     |
| Pull from remote                       | ✅     |
| Fetch (with prune)                     | ✅     |
| Branch switching                       | ✅     |
| Create new branch                      | ✅     |
| Merge branch                           | ✅     |
| Conflict detection                     | ✅     |
| Resolve conflicts (ours/theirs/editor) | ✅     |
| Stash save / pop / drop                | ✅     |
| Commit history log                     | ✅     |
| Commit diff detail                     | ✅     |
| Amend commit                           | ✅     |
| Revert commit                          | ✅     |
| Create tags                            | ✅     |
| Open in VS Code / Explorer             | ✅     |

## Requirements

- **Node.js** 18+ → https://nodejs.org
- **Git** → https://git-scm.com
- **Windows** 10/11 (for `.exe` build)

## Quick Start — Run in Dev Mode

```batch
run-dev.bat
```

This opens the app directly without building an installer.

## Build the .exe Installer

```batch
build.bat
```

This runs `npm install` then `electron-builder` to produce:

```
dist/
  Otter Desktop Setup 1.0.0.exe   ← installer
  win-unpacked/                  ← portable folder
```

Double-click the `.exe` to install and launch.

## Manual Build Steps

```bash
npm install
npm run build      # → dist/Otter Desktop Setup 1.0.0.exe
# OR
npm start          # → open directly in dev mode
```

## Project Structure

```
otterdesktop/
├── src/
│   ├── main/
│   │   ├── main.js        ← Electron main process + all Git IPC handlers
│   │   └── preload.js     ← Secure IPC bridge
│   └── renderer/
│       ├── index.html     ← UI shell
│       ├── app.js         ← UI logic (vanilla JS)
│       └── styles/
│           └── main.css   ← GitHub Desktop dark theme
├── assets/                ← App icons
├── package.json
├── build.bat              ← Windows build script
└── run-dev.bat            ← Dev mode launcher
```

## Architecture Notes

- **Main process** (`main.js`): All Git operations via `simple-git`. Exposes IPC handlers for every Git command.
- **Preload** (`preload.js`): Safe bridge between renderer and main using `contextBridge`.
- **Renderer** (`app.js`): Pure vanilla JS UI — no framework needed. Calls `window.git.*` APIs.
- **No internet needed at runtime** — everything runs locally via your system's Git.

## Tech Stack

| Library          | Purpose                          |
| ---------------- | -------------------------------- |
| Electron         | App shell, native OS integration |
| simple-git       | Node.js Git wrapper              |
| electron-builder | Packaging → .exe                 |

## Extending

To add more Git features, add an `ipcMain.handle('feature-name', ...)` in `main.js`,
expose it in `preload.js`, and call `window.git.featureName()` from `app.js`.
