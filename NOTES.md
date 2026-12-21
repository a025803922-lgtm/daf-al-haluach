# Experimental workspace

- This folder is a git **worktree** on branch `experimental`. The stable project lives in
  `C:\Users\בנימין פולק\.gemini\antigravity\scratch\classroom-projector` (branch `main`).
- Both share one git history and one GitHub repo (`a025803922-lgtm/daf-al-haluach`).
- Work ONLY in this folder for experiments. Never push to `main` from here:
  the classroom PC auto-updates from `main`.
- `Publish Update to GitHub.bat` here pushes to `experimental`.
- To adopt changes: from the main folder run `git merge experimental` after testing.
- To discard: `git worktree remove C:\Projects\classroom-projector-experimental` then `git branch -D experimental`.

## Planned experiments
- Split `main.js` into modules (config, windows, tray, airmouse, ipc).
- Split `whiteboard.js` (explorer / viewer / annotations) using ES modules.
- Table-driven preload/IPC; `app.setLoginItemSettings` for autostart.
- Package with electron-builder; consider electron-updater.
