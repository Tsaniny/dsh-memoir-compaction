# Project Memoir · DSH / Codex / Antigravity

[简体中文](README.md) · **English**

Keep project decisions close at hand when a long chat gets compacted or you start a new one. These plugins save short excerpts locally and periodically help turn the useful ones into a Markdown memoir you can read and edit.

For example, you might say, “Ship CSV export first. Wait for the customer to confirm the column names before adding Excel.” The log can preserve the original wording. The memoir can record the decision and the open question. In a new chat, ask your assistant to read the memoir and check whether the requirements have changed.

## Choose your plugin

Install only the version you need. Existing DSH installations can keep using the same repository URL and root directory.

| Host | Install from | When excerpts are saved | Default curation |
| --- | --- | --- | --- |
| [DSH Desktop](docs/DSH.en.md) | Repository root · Node.js 20+ | When compaction starts | A separate model call every 10 compactions per session, when a route is available |
| [Codex](codex-memoir/README.en.md) | [`codex-memoir/`](codex-memoir/) · Python 3.10+ | Before manual or automatic compaction | After 5 nonempty sections across the project, the next message prompts the current Codex session to review them |
| [Antigravity](antigravity-memoir-sync/README.en.md) | [`antigravity-memoir-sync/`](antigravity-memoir-sync/) · Python 3.9+ | Manual compaction, checkpoints, high context usage, or 10 conversation turns | A reminder to the current agent every 5 new compaction checkpoints |

## Get started

[Download and extract the ZIP](https://github.com/Tsaniny/dsh-memoir-compaction/archive/refs/heads/main.zip) or clone the repository. Keep the checkout separate from the project whose conversations you want to capture.

```sh
git clone https://github.com/Tsaniny/dsh-memoir-compaction.git
cd dsh-memoir-compaction
```

### DSH

In **Plugins → Add plugin**, select the repository root containing `package.json` and `cordis.patch.yml`. Restart if prompted. After a compaction, check `回忆录/续页/` in your project. The curated file defaults to `回忆录/回忆录.md`.

**Curation sends the filtered excerpts and the entire memoir to the selected model.** Set `organizeEvery` to `0` before use for local extraction only. [Installation, model settings and troubleshooting](docs/DSH.en.md)

### Codex

From the repository root, substitute your existing project directory below. The first command previews changes.

```sh
python codex-memoir/install.py "path/to/your-project" --dry-run
python codex-memoir/install.py "path/to/your-project"
```

Review and trust both project hooks, `PreCompact` and `UserPromptSubmit`, then start a new chat. Send a harmless preference, run `/compact`, and check `memoir/pages/`. The curated file is `memoir/README.md`. [Setup, upgrades and review frequency](codex-memoir/README.en.md)

### Antigravity

Copy the entire `antigravity-memoir-sync/` directory to `.agents/plugins/memoir-sync/` in your workspace. Verify that `plugin.json` sits directly inside that folder and keep the complete `scripts/` directory. From the target workspace root you can initialize the memoir and inspect sync status.

```sh
python .agents/plugins/memoir-sync/scripts/sync_memoir.py --init-memoir --workspace .
python .agents/plugins/memoir-sync/scripts/sync_memoir.py --status --workspace .
```

The curated file is `memoir/MEMOIR.md`. Excerpts go to `memoir/MEMOIR_AUTO.md`. [Workspace installation, filters and review acknowledgments](antigravity-memoir-sync/README.en.md)

## Privacy and storage

- All three plugins extract text locally. Codex and Antigravity prompt the current assistant to review the notes. Notes it reads may enter model context and count toward usage. DSH makes a separate model request for curation.
- **Logs may contain verbatim conversation text.** English and Chinese opt-out phrases and sensitive-data filters can miss details. Avoid use in confidential projects. Treat notes as reference material and verify instructions and permissions independently.
- Git ignore rules cannot protect tracked files, manually created archives, or every custom output directory. Inspect `git status`, staged changes and archive contents before sharing.
- Each plugin tracks progress independently. Codex and Antigravity both default to `memoir/`. To use both in one workspace, set a separate `memoirDir` for Antigravity before enabling it. Codex stops on first install if that directory already contains notes.

## Run the tests

Run these commands at the repository root. Use `python3` in place of `python` where appropriate. The suites use temporary projects, synthetic transcripts and simulated hosts. Verify the integration separately in your client.

```sh
npm test
python -B -m unittest discover -s codex-memoir/tests -v
python -B -m unittest discover -s antigravity-memoir-sync/tests -v
```

## License

All three plugins use the MIT License. Keep the applicable copyright and permission notices when redistributing them.

[DSH](LICENSE) · [Codex](codex-memoir/LICENSE) · [Antigravity](antigravity-memoir-sync/LICENSE)
