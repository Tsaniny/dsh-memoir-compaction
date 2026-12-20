"""Install Codex Memoir in one explicitly selected project."""

import argparse
from hashlib import sha256
import json
import os
import re
import shlex
import sys
import tempfile
from pathlib import Path

SOURCE = Path(__file__).resolve().parent
HEADER = "<!-- codex-memoir:begin -->"
IGNORE = "# codex-memoir:begin"
PREVIOUS = {
    "memoir.py": "b928761e5328b0141107d3ddbf12613e0a7911e4398d1241abe1caf06a11a47f",
    "memoir_review.py": "97bf58e0c170adfad1241de62756e4b69b38bde2bf007319082ae4d71f681f3c",
}


def installation_source(path, old):
    data = (SOURCE / path.name).read_bytes()
    if old is None or old == data:
        return data
    normalized = old.replace(b"\r\n", b"\n")
    if normalized == data.replace(b"\r\n", b"\n"):
        return old
    if sha256(normalized).hexdigest() != PREVIOUS[path.name]:
        raise ValueError(f"Existing .codex/{path.name} differs. No files changed.")
    return data


def quoted(path, *, executable=False):
    text = path.as_posix()
    if "\n" in text or "\r" in text:
        raise ValueError("Unsupported newline in path.")
    if os.name != "nt":
        return shlex.quote(text)
    # Windows commands can pass through shell expansion even inside quotes.
    if any(c in text for c in '"%!$' + chr(96)):
        raise ValueError("Please use a Windows path without shell expansion characters.")
    # PowerShell treats a quoted command name as a string literal.
    if executable and re.fullmatch(r"[\w:/.-]+", text):
        return text
    return f'"{text}"'


def hook_entry(script, event):
    exe = quoted(Path(sys.executable).absolute(), executable=True)
    command = f"{exe} -I -S -B -X utf8 {quoted(script)}"
    compact = event == "PreCompact"
    return {
        **({"matcher": "^(auto|manual)$"} if compact else {}),
        "hooks": [
            {
                "type": "command",
                "command": command,
                "timeout": 8,
                "statusMessage": (
                    "Codex Memoir · 保存压缩前摘记" if compact else "Codex Memoir · 检查整理进度"
                ),
            }
        ],
    }


def merge_hooks(raw, script):
    config = json.loads(raw.decode("utf-8-sig")) if raw is not None else {}
    if not isinstance(config, dict) or not isinstance(config.get("hooks", {}), dict):
        raise ValueError("Expected a hooks object in .codex/hooks.json.")
    hooks = config.get("hooks", {})
    for event, source in (
        ("PreCompact", script),
        ("UserPromptSubmit", script.with_name("memoir_review.py")),
    ):
        groups = hooks.get(event, [])
        if not isinstance(groups, list):
            raise ValueError(f"{event} must be an array.")
        entry = hook_entry(source, event)
        if entry in groups:
            continue
        handler = entry["hooks"][0]
        if os.name == "nt" and handler["command"].startswith('"'):
            powershell = {**handler, "command": "& " + handler["command"]}
            if {**entry, "hooks": [powershell]} in groups:
                continue
        if source.name in json.dumps(groups):
            raise ValueError(f"Please review the existing {source.name} hook before installing.")
        hooks = {**hooks, event: [*groups, entry]}
    if hooks == config.get("hooks"):
        return raw
    merged = {**config, "hooks": hooks}
    return (json.dumps(merged, ensure_ascii=False, indent=2) + "\n").encode()


def append_block(raw, name, marker, block):
    data = raw or b""
    text = data.decode("utf-8-sig")
    if marker in text:
        if marker.replace(":begin", ":end") not in text:
            raise ValueError(f"Incomplete Codex Memoir block in {name}.")
        return data
    newline = "\r\n" if "\r\n" in text else "\n"
    separator = "" if not text else ("\n" if text.endswith("\n") else "\n\n")
    return data + (separator + block.strip() + "\n").replace("\n", newline).encode()


def existing(path):
    if path.resolve() != path or path.is_symlink():
        raise ValueError(f"Refusing redirected path: {path.name}")
    return path.read_bytes() if path.exists() else None


def ignore_rules(raw):
    review_rule = "/.codex/memoir_review.py"
    end = "# codex-memoir:end"
    rules = [IGNORE, "/memoir/", "/.codex/memoir.py", review_rule, "/.codex/hooks.json", end]
    data = append_block(raw, ".gitignore", IGNORE, "\n".join(rules))
    if review_rule.encode() in data.splitlines():
        return data
    newline = b"\r\n" if b"\r\n" in data else b"\n"
    return data.replace(end.encode(), review_rule.encode() + newline + end.encode(), 1)


def plan(root):
    if not root.is_dir() or root == SOURCE or root == root.parent:
        raise ValueError("Choose an existing project directory outside this distribution.")
    script = root / ".codex" / "memoir.py"
    review = script.with_name("memoir_review.py")
    hooks = script.with_name("hooks.json")
    book = root / "memoir" / "README.md"
    agents = root / "AGENTS.md"
    ignore = root / ".gitignore"
    before = {p: existing(p) for p in (script, review, hooks, book, agents, ignore)}
    runtime = installation_source(script, before[script])
    reviewer = installation_source(review, before[review])
    if before[script] is None and book.parent.exists() and any(book.parent.iterdir()):
        raise ValueError("Existing memoir directory is not empty. Please review it first.")
    template = (SOURCE / "templates" / "agents.md").read_text(encoding="utf8")
    after = {
        ignore: ignore_rules(before[ignore]),
        book: (
            before[book]
            if before[book] is not None
            else (SOURCE / "templates" / "memoir.md").read_bytes()
        ),
        script: runtime,
        review: reviewer,
        agents: append_block(before[agents], agents.name, HEADER, template),
        hooks: merge_hooks(before[hooks], script),
    }
    return [(p, before[p], data) for p, data in after.items() if before[p] != data]


def write(path, old, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    if existing(path) != old:
        raise ValueError(f"File changed during installation: {path.name}")
    fd, name = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        if old is not None:
            os.chmod(name, path.stat().st_mode & 0o777)
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path, help="Existing Codex project root")
    parser.add_argument("--dry-run", action="store_true", help="Show planned files only")
    args = parser.parse_args()
    root = args.project.expanduser().resolve()
    try:
        changes = plan(root)
        print("Project:", root)
        for path, old, data in changes:
            print("Create" if old is None else "Update", path.relative_to(root))
            if not args.dry_run:
                write(path, old, data)
        if not changes:
            print("Already installed. No changes.")
        if not args.dry_run:
            print("Review project changes before committing. The hook contains local paths.")
            if os.name == "nt" and quoted(Path(sys.executable), executable=True).startswith('"'):
                print(
                    "If Codex runs hooks in PowerShell, prefix the quoted executable with & in the command."
                )
            print(
                "Review and trust PreCompact and UserPromptSubmit in Codex Settings > Hooks or /hooks."
            )
    except (OSError, ValueError) as exc:
        parser.exit(1, f"Installation stopped: {exc}\n")


if __name__ == "__main__":
    main()
