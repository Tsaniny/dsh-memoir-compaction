# Memoir for DeepSeek Harness (DSH)

[Project home](../README.en.md) · [中文指南](DSH.md) · [中文首页](../README.md)

When DSH starts compacting a conversation, this Cordis plugin reads new session events and saves short excerpts from user messages and final answers to a Markdown page for that session. Use the main memoir to catch up and the individual pages to find the conversation behind a decision.

**By default, after 10 compactions with new events in a session, the plugin tries to send eligible pending excerpts and the entire main memoir to the selected model.** This extra request may incur charges. Set `organizeEvery: 0` before enabling the plugin if you only want local extraction. This setting affects the plugin’s own requests.

## Install and verify

Use DSH Desktop. The original development environment was DSH 0.3.0-rc.4 on Windows. Internal interfaces may differ in other versions. The plugin uses ES modules and runs inside DSH without third-party runtime dependencies or a separate background service.

1. Clone or extract this repository to a local folder such as `D:\tools\dsh-memoir-compaction`. Select the **repository root** containing [package.json](../package.json), [index.js](../index.js) and [cordis.patch.yml](../cordis.patch.yml). The Python plugins install independently.
2. In **Plugins → Add plugin**, select that directory. Alternatively, use `install_bundle` in `plugin_manager` with `target` set to the same directory. Restart DSH if prompted.
3. In a normal main session, send “I prefer short examples.” Wait for a reply, then run `/compact`. Check the workspace for `回忆录/续页/<session-id>.md` and `回忆录/memoir-compaction.log`. The first compaction usually only creates the session page. To test curation, use non-sensitive text in a disposable workspace with `organizeEvery: 1`, then restore the desired interval.

### Manual installation and advanced placement

If a registry problem with another dependency prevents bundle installation, back up your profile’s `cordis.patch.yml`. Add this entry using the actual local file URL and restart DSH.

```yaml
- insert:
    - id: memoir-compaction
      name: "file:///D:/tools/dsh-memoir-compaction/index.js"
```

The default root installation listens for `compaction/start` on `session/event`. DSH emits the event before summarization and may proceed while the plugin is syncing. The event handler can use the plugin scope’s `llm` service and the session’s latest request route for curation.

For stricter ordering, install the plugin alongside `compaction-basic` in the `compaction` group of `preset-standard`. Back up the profile and preserve the entire preset configuration for your DSH version. Add the following entry to the existing group. Avoid duplicate installations.

```yaml
- id: memoir-compaction
  name: "file:///D:/tools/dsh-memoir-compaction/index.js"
```

In that scope the plugin wraps `engine.summarize` and waits for synchronization and any due curation before calling the original method. The event listener still handles compactions that bypass this method. Sync failures are logged when possible and allow summarization to proceed.

## Configuration

Override the plugin ID in your profile’s `cordis.patch.yml`. This example restricts capture to one workspace and disables model curation. For manual installation, place `config` alongside `name` inside the inserted entry.

```yaml
- id: memoir-compaction
  config:
    workspace: "D:/my-project"
    organizeEvery: 0
    userLabel: "You"
    assistantLabel: "Assistant"
```

See `DEFAULTS` in [index.js](../index.js). Relative output paths resolve against the session’s working directory. Sharing an absolute output path between workspaces can mix material from different projects.

| Setting | Default | Meaning |
| --- | --- | --- |
| `workspace` | `""` | All working directories. Use an absolute path to restrict capture to a matching directory. |
| `memoirDir` | `""` | Defaults to `<cwd>/回忆录`. |
| `memoirFile` | `""` | Defaults to `<memoirDir>/回忆录.md`, the main memoir. |
| `logFile` | `""` | Defaults to `<memoirDir>/memoir-compaction.log`. |
| `organizeEvery` | `10` | Compactions per session between reviews, 0–100. Zero disables curation. |
| `organizeMaxTokens` | `4000` | Output token limit per curation request, 200–4000. |
| `userLabel` / `assistantLabel` | `你` / `助手` | Display labels, 1–20 characters each. |
| `maxRecent` | `8` | Recent excerpts to keep per batch, 1–20. |
| `maxEarly` | `4` | Additional earlier preferences or agreements, 0–10. |
| `maxMessageChars` | `1800` | Skip longer messages entirely, 200–5000. |
| `minSentenceChars` / `maxSentenceChars` | `4` / `110` | Minimum and maximum candidate lengths. Allowed ranges are 1–20 and 20–300 respectively. |

## Session pages and curation

Each ordinary main session gets one file in `回忆录/续页/`. Subagents and side sessions are excluded. Forked or rewound sessions skip inherited events. A chat that never compacts produces no excerpts.

The plugin pairs an eligible user message with its final reply. Tool calls in between do not clear the pending reply. A skipped user message also excludes its reply. Each batch deduplicates excerpts by role and text. New events with no eligible excerpts still advance the cursor and round count without adding a blank section. A repeated trigger with no new events adds no snippets.

You can copy the [main memoir template](../templates/回忆录.md) and [page notes](../templates/续页说明.md) into your workspace’s `回忆录/` directory. The templates, default filenames and generated headings are in Chinese. Use your preferred language for the main text. Treat excerpts as incomplete recollections and verify important facts before acting on them.

### When a review is due

1. The plugin sends pending filtered excerpts and the full memoir in one tool-free request. It prefers a configured summary route when the engine is visible. Otherwise it uses the latest request route. The summary wrapper can also fall back to `agent.options`. Long input may exceed the model’s context limit.
2. The prompt asks the model to select meaningful events, agreements and preferences in the memoir’s first-person voice and primary language. It can return `NO_ENTRY` if nothing warrants an entry.
3. The plugin strips surrounding code fences, drops headings and lines matching sensitive patterns, and limits output length. Accepted prose is appended under `## <local time> · 自动整理`. Existing chapters remain in place.
4. Success, an empty queue or no eligible output resets the round count and clears pending fingerprints. A missing route, canceled request, model failure or write error leaves work for a later compaction. Curation jobs run serially within the same process.

### Editing and upgrading pages

Keep both hidden comments together on the final line. A completed batch may look like this.

```markdown
<!-- memoir-queue: --><!-- cursor=1234 pending=0 rounds=0 organized=250 -->
```

Since 1.1.3, `memoir-queue` stores fingerprints of pending excerpts. The cursor tracks the next event, a pending reply, the number of rounds and the previous character offset for compatibility. You can prune older completed sections. Preserve the original headings and text of pending excerpts. Handwritten additions, changed lines and deleted excerpts are normally excluded. Older pages initially depend on their prior character offset and list format. Check them for handwritten notes formatted like generated excerpts before upgrading.

The plugin refuses to overwrite nonempty pages without a cursor. Deleting a page allows the next compaction to reprocess the session, potentially duplicating excerpts.

## Privacy and Git

- Extraction runs locally. It skips tool results, system and approval messages, reasoning-only output, and user messages with images or other non-text blocks.
- Rules skip entire messages containing common credentials, contact details, paths, URLs, code symbols, long numbers or long alphanumeric strings. Recognized opt-outs such as “Do not record this” exclude that message and the corresponding reply. The rules favor short Chinese sentences and can miss private content or skip useful text.
- **Model curation includes all handwritten text in the main memoir.** Keep secrets out of it. Set `organizeEvery: 0` to disable this extra request.
- With the default directory, the plugin adds local Git ignore rules for its default memoir, session pages, logs and temporary files. Check custom paths, previously tracked files and archive contents separately before sharing.

## Troubleshooting

The default log is `<cwd>/回忆录/memoir-compaction.log`. It may first appear when an eligible session compacts. An explicit log path can also show installation diagnostics such as `installed: llm service bound` or `installed: summarize hook attached`.

| Symptom or log entry | What to check |
| --- | --- |
| No log | Confirm the plugin is enabled, the working directory matches `workspace`, the directory is writable and the DSH version is compatible. Restart and try a compaction. |
| `event: compaction/start; syncing`, then `appended` | DSH emitted the event and the plugin added excerpts. |
| `no-new-events` or `cursor-advanced` | There were no new events or no qualifying excerpts. |
| `organize: written`, `organize: no-entry`, `organize: nothing-new` | Curation appended prose, produced no usable text or had no pending excerpts. |
| `organize: skipped no-llm` or `event: organize deps missing` | Check `llm` and `target`. A root installation may report `engine=no`. |
| `error` or `organize error` | Check the output path, cursor, write permissions and model availability. |

## Tests and removal

Run from the repository root with Node.js 20+ and Git.

```bash
node --test test/memoir.test.mjs test/regressions.test.mjs
```

The tests use temporary workspaces and simulated DSH and model services. Verify a real main session after a DSH upgrade.

To uninstall, disable or remove the plugin in DSH, remove any profile entries you added manually and restart DSH. Keep or remove the generated files separately. The plugin leaves the original session logs unchanged.

DSH uses the root bundle, `locale/`, `templates/`, `test/` and [plugin details](DETAIL.md). The [Codex](../codex-memoir/README.en.md) and [Antigravity](../antigravity-memoir-sync/README.en.md) versions install separately.

[MIT license](../LICENSE)
