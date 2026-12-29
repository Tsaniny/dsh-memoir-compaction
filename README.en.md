<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

<h1 align="center">Give your AI assistant a memoir</h1>

<p align="center">A place to remember the little moments you share.</p>

![At sunset, a purple-haired catgirl giggles as a silver-haired dragon girl writes in the memoir and a blue-haired whale maid launches Blueberry. The first paper plane is still in the teacup.](docs/blueberry.webp)

<p align="center">Setup guides　<a href="docs/DSH.en.md">DSH</a>　·　<a href="codex-memoir/README.en.md">Codex</a>　·　<a href="antigravity-memoir-sync/README.en.md">Antigravity</a></p>

When a long chat gets compacted or you start a new one, try asking your assistant, “Could you look through our memoir? Do you remember Blueberry?”

> **June 12 · Blueberry takes flight**　｜　Sample entry
>
> Today you taught me to fold paper planes. The first one nosedived into your tea. You laughed so hard you nearly crumpled the second one.
>
> The second was blueberry blue. It sailed across the desk and caught the evening breeze out the window. “Quick, write that down,” you said. “Blueberry's first flight was a success!”

The plugin saves short excerpts from your chats in a **local log**. Every so often, it asks the AI to turn the moments worth keeping into **memoir entries**. Both files are Markdown, so you can open them anytime and add your side of the story.

📖 [Appendix · How my three AI assistants got their own memoirs](docs/story.en.md)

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

**Since 1.2.0, three DSH tools are available** for sessions in the plugin's scope (`memoir_status` and `memoir_search` were live-checked on DSH 0.4.0-rc.1 on 2026-12-30; `memoir_organize` is unit-tested only so far): `memoir_status` (read-only page cursor / rounds / memoir status), `memoir_search` (read-only keyword lookup in the page and memoir), and `memoir_organize` (curate unorganized excerpts immediately without waiting for `organizeEvery`; makes one extra model call and writes nothing when there are no new excerpts).

**1.3.0**: `memoir_organize` backs up the previous memoir to `<memoir file>.bak` before appending (latest backup only; set `backupBeforeOrganize: false` to disable); `memoir_search` hits carry one line of `before` / `after` context; `memoir_status` adds `last_organized_at` (the time of the latest auto-curated section).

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
