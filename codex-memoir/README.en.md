# Codex Memoir

[简体中文](README.md) · **English** · [Compare the three plugins](../README.en.md)

Keep a short, editable project history across Codex chats. One local hook extracts a few lines before a conversation is compacted. A second hook asks the current Codex session to review them once a batch is ready. You can edit the memoir yourself at any time.

Requires **Python 3.10+** and a local Codex client with [hook support](https://learn.chatgpt.com/docs/hooks). The scripts use the Python standard library and require no API key, database or additional model service.

## Install in one project

1. Download or clone the [repository](https://github.com/Tsaniny/dsh-memoir-compaction). In your terminal, enter its `codex-memoir/` subdirectory. All commands below run from there.
2. Choose an existing project, ideally a scratch project for your first run. Keep your project separate from the plugin checkout. Replace the example path below. The installer records the current interpreter's absolute path, so use a Python installation that will stay available.

**Windows**

```powershell
python install.py "D:\Projects\my-project" --dry-run
python install.py "D:\Projects\my-project"
```

**macOS or Linux**

```sh
python3 install.py "$HOME/Projects/my-project" --dry-run
python3 install.py "$HOME/Projects/my-project"
```

3. Open the target project root in Codex. Review the project and its hooks with `/hooks` or the client's hook settings. Verify the Python executable and each script path before trusting them. The installer does not approve hooks.
4. Reopen the project and start a new chat. Send a harmless preference such as “I prefer a short answer first, followed by the evidence.” Wait for the reply and run `/compact`. Open the newest file in `memoir/pages/` to see what the hook captured. A new conversation can now refer to the notes.

## What changes

| File in the target project | Purpose |
| --- | --- |
| `memoir/README.md` | Editable memoir created from the [blank template](templates/memoir.md). Record confirmed preferences, decisions, milestones and next steps here. |
| `memoir/pages/<session-id>.md` | One excerpt log per conversation. A trailing comment stores the transcript position. |
| `AGENTS.md` | A [marked block](templates/agents.md) asks Codex to read the memoir first and consult recent excerpts as needed. |
| `.codex/hooks.json` | Registers both hooks and preserves other entries. Merging may reformat the JSON. |
| `.codex/memoir.py` | Runs on `PreCompact` to append excerpts. It does not edit the curated memoir. |
| `.codex/memoir_review.py` | Runs on `UserPromptSubmit` to check for a pending review. |
| `.gitignore` | Adds rules for local notes, scripts and hook configuration. |

### Capture and review

Both manual and automatic compaction count. Only sections with new excerpts qualify. Each capture keeps at most eight recent sentences and four earlier preference candidates, each 4–110 characters long. The first capture may pick up messages from before installation. Later runs resume from the stored position.

The hook looks for user text and corresponding final answers in the current main session. It skips tool output, interim updates, attachments, long messages and some sensitive content. Recognized requests such as “Do not record this” exclude the message and its reply. An ordinary chat that never reaches compaction creates no automatic excerpts.

After **five nonempty sections across this project**, the next eligible message prompts the current assistant to review one batch. To use ten, create `memoir/review-every.txt` containing just `10` in UTF-8. Write `5` or remove the file to restore the default. To keep extraction only, disable the project's `UserPromptSubmit` hook.

The review prompt provides relative paths, line numbers and progress markers. Codex decides what merits a place in the memoir, subject to your request and write permissions. It may record only progress if nothing new deserves an entry. Scripts do not start a separate model request. Reading and editing notes uses the current session's context and model allowance.

A local `memoir/.review-lease` records the reviewing session, expiry and batch positions without storing chat text. If a review stalls, the original session can retry. Another session may take over ten minutes after the last claim. Avoid editing the same memoir from two windows during a handoff.

### Editing and privacy

- All Markdown is UTF-8. English, accented text and emoji work. The default template, some instructions and generated headings are in Chinese. You can translate the curated text and project instructions. Keep the generated page headings intact so the reader can identify sections.
- Preserve `memoir-reviewed` comments in the memoir, `memoir-entry` markers on the pages and the final cursor. You can archive fully reviewed sections with their markers. Older unmarked sections rely on their original order. Finish reviewing those before pruning.
- **Excerpts can include verbatim conversation text.** Filtering is best effort. Avoid confidential projects. The scripts do not send notes over the network, but notes Codex reads may enter model context.
- Before sharing your project, inspect tracked files, staged changes and any archives. Ignore rules cannot hide files Git already tracks. In particular, `.codex/hooks.json` contains local paths. Check shared changes to `AGENTS.md` and `.gitignore` as well.

## Maintenance

**Missing pages.** Confirm both the original and current working directory are the target project root. Check trust and whether a compaction actually occurred. The transcript must be in `$CODEX_HOME/sessions` or the default `~/.codex/sessions`. Unsupported transcript formats can be skipped. Deleting a page can cause the session to be read from the beginning again.

**Windows paths.** When PowerShell runs hooks and the Python path is quoted, add the call operator `& ` before the quoted executable in both command strings. Review the modified hooks again. The installer preserves this prefix on subsequent runs.

**Upgrade.** Rerun the preview and install commands with the original interpreter. The installer recognizes the previous public scripts and preserves your notes. It stops for unknown scripts with the same names, invalid configuration or a nonempty `memoir/` on first installation. If you use Antigravity too, configure a separate directory for it before setup. Files are written individually. Check for partial changes after a disk or permission error. If you move the project or Python, check both absolute paths in each hook and review trust again.

**Remove.** Disable both project hooks. Remove only the matching hook groups, the two installed scripts and the `codex-memoir:begin` through `codex-memoir:end` block from `AGENTS.md`. Move private notes outside the repository before removing the corresponding ignore block. Leave unrelated settings intact.

## Tests and license

Run `python -B -m unittest discover -s tests -v` from this directory. Tests use temporary projects and synthetic transcripts. Git and PowerShell checks require the respective tools.

[MIT License](LICENSE)
