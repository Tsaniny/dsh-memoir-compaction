"""Exercise the installer and the installed hook with temporary data only."""

import json
import os
from pathlib import Path
import re
import shutil
import shlex
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4


INSTALLER = Path(__file__).resolve().parents[1] / "install.py"


class InstallationTests(unittest.TestCase):
    @unittest.skipUnless(os.name == "nt", "Windows command quoting")
    def test_powershell_operator_survives_repeat_install(self):
        import runpy

        methods = runpy.run_path(str(INSTALLER))
        merge = methods["merge_hooks"]
        script = self.hooks.parent / "memoir.py"
        with patch.object(sys, "executable", str(self.project / "Python Tools" / "python.exe")):
            original = json.loads(merge(None, script))
            for groups in original["hooks"].values():
                hook = groups[0]["hooks"][0]
                hook["command"] = "& " + hook["command"]
            raw = json.dumps(original).encode()
            self.assertEqual(merge(raw, script), raw)
            with self.assertRaises(ValueError):
                merge(raw.replace(b"& ", b"custom "), script)

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base = Path(temp.name).resolve()
        self.project = base / "demo project 示例"
        self.project.mkdir()
        self.home = base / "isolated-home"
        (self.home / "sessions").mkdir(parents=True)
        self.env = dict(os.environ, CODEX_HOME=str(self.home), PYTHONUTF8="1")
        self.hooks = self.project / ".codex" / "hooks.json"

    def install(self, *args, success=True):
        result = subprocess.run(
            [sys.executable, "-B", str(INSTALLER), str(self.project), *args],
            cwd=self.project.parent,
            env=self.env,
            capture_output=True,
            timeout=15,
        )
        self.assertEqual(result.returncode == 0, success, result.stderr)

    def snapshot(self):
        return {
            p.relative_to(self.project): p.read_bytes() if p.is_file() else None
            for p in self.project.rglob("*")
        }

    def run_hook(self, command, event):
        result = subprocess.run(
            f'cmd.exe /D /C "{command}"' if os.name == "nt" else shlex.split(command),
            cwd=self.project,
            env=self.env,
            capture_output=True,
            timeout=15,
            input=json.dumps(event).encode(),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_dry_run_writes_nothing(self):
        self.install("--dry-run")
        self.assertEqual(self.snapshot(), {})

    def test_parallel_hook_processes_agree_on_one_reviewer(self):
        self.install()
        config = json.loads(self.hooks.read_text(encoding="utf8"))
        review = config["hooks"]["UserPromptSubmit"][0]["hooks"][0]["command"]
        pages = self.project / "memoir" / "pages"
        pages.mkdir()
        (pages / f"{uuid4()}.md").write_text(
            "## 2026-01-01 10:00 · 自动压缩前\n\n- **用户**　I like plum tea.\n\n" * 5,
            encoding="utf8",
        )

        def start(_):
            sid = str(uuid4())
            log = self.home / "sessions" / f"rollout-temp-{sid}.jsonl"
            meta = dict(
                type="session_meta", payload=dict(id=sid, cwd=str(self.project), source="cli")
            )
            log.write_text(json.dumps(meta) + "\n", encoding="utf8")
            event = dict(
                hook_event_name="UserPromptSubmit",
                session_id=sid,
                transcript_path=str(log),
                cwd=str(self.project),
            )
            return self.run_hook(review, event)

        with ThreadPoolExecutor(max_workers=4) as pool:
            outputs = list(pool.map(start, range(4)))
        self.assertEqual(sum("hookSpecificOutput" in out for out in outputs), 1)
        self.assertEqual(outputs.count({}), 3)

    def test_merge_and_repeat_install(self):
        self.hooks.parent.mkdir()
        existing = {"hooks": [{"type": "command", "command": "echo existing"}]}
        self.hooks.write_text(json.dumps({"hooks": {"PreCompact": [existing]}}), encoding="utf-8")
        for name in ("AGENTS.md", ".gitignore"):
            (self.project / name).write_text("keep-me", encoding="utf-8")
        self.install()
        entries = json.loads(self.hooks.read_text(encoding="utf-8"))["hooks"]["PreCompact"]
        self.assertIn(existing, entries)
        self.assertEqual(len(entries), 2)
        self.assertIn(
            "/.codex/hooks.json", (self.project / ".gitignore").read_text(encoding="utf8")
        )
        for name in ("AGENTS.md", ".gitignore"):
            text = (self.project / name).read_text(encoding="utf-8")
            self.assertTrue(text.startswith("keep-me\n"))
            self.assertIn("memoir", text.lower())
        book = self.project / "memoir" / "README.md"
        self.assertTrue(book.is_file())
        book.write_text("# Project notes\n\nKeep this decision.\n", encoding="utf-8")
        before = self.snapshot()
        self.install()
        self.assertEqual(self.snapshot(), before)

    def test_conflicts_leave_target_intact(self):
        self.assertTrue(INSTALLER.is_file())
        self.hooks.parent.mkdir()
        for filename in ("hooks.json", "memoir.py", "memoir_review.py"):
            with self.subTest(filename=filename):
                file = self.hooks.parent / filename
                file.write_text("# unrelated file", encoding="utf-8")
                before = self.snapshot()
                self.install(success=False)
                self.assertEqual(self.snapshot(), before)
                file.unlink()

    def test_upgrade_keeps_old_hooks_and_ignore_rules(self):
        self.install()
        script = self.hooks.parent / "memoir.py"
        original = script.read_bytes()
        review = self.hooks.parent / "memoir_review.py"
        review.unlink(missing_ok=True)
        compact = json.loads(self.hooks.read_text(encoding="utf-8"))["hooks"]["PreCompact"]
        existing = {"hooks": [{"type": "command", "command": "echo existing"}]}
        old = {"hooks": {"PreCompact": compact, "UserPromptSubmit": [existing]}}
        self.hooks.write_text(json.dumps(old), encoding="utf-8")
        ignore = self.project / ".gitignore"
        ignore.write_text(
            "keep-me\n# codex-memoir:begin\n/memoir/\n/.codex/memoir.py\n"
            "/.codex/hooks.json\n# codex-memoir:end\nkeep-me-too\n",
            encoding="utf-8",
        )
        before = self.snapshot()
        self.install("--dry-run")
        self.assertEqual(before, self.snapshot())
        self.install()
        self.assertTrue(review.is_file())
        self.assertEqual(script.read_bytes(), original)
        hooks = json.loads(self.hooks.read_text(encoding="utf-8"))["hooks"]
        self.assertEqual(hooks["PreCompact"], compact)
        self.assertIn(existing, hooks["UserPromptSubmit"])
        self.assertEqual(len(hooks["UserPromptSubmit"]), 2)
        rules = ignore.read_text(encoding="utf-8").splitlines()
        for rule in (
            "keep-me",
            "keep-me-too",
            "/memoir/",
            "/.codex/hooks.json",
            "/.codex/memoir.py",
            "/.codex/memoir_review.py",
        ):
            self.assertEqual(rules.count(rule), 1)
        upgraded = self.snapshot()
        self.install()
        self.assertEqual(upgraded, self.snapshot())

    def test_installed_review_after_five_nonempty_compactions(self):
        self.install()
        hooks = json.loads(self.hooks.read_text(encoding="utf-8"))["hooks"]
        (group,) = hooks["UserPromptSubmit"]
        self.assertNotIn("matcher", group)
        (review,) = group["hooks"]
        self.assertEqual(review["type"], "command")
        script = self.hooks.parent / "memoir_review.py"
        self.assertIn(script.as_posix(), review["command"].replace("\\", "/"))
        sid = str(uuid4())
        log = self.home / "sessions" / f"rollout-2025-01-01T00-00-00-{sid}.jsonl"
        meta = dict(type="session_meta", payload=dict(id=sid, cwd=str(self.project), source="cli"))
        log.write_text(json.dumps(meta) + "\n", encoding="utf-8")
        common = dict(session_id=sid, transcript_path=str(log), cwd=str(self.project))
        event = dict(common, hook_event_name="UserPromptSubmit", prompt="Private sample prompt.")
        compact = dict(common, hook_event_name="PreCompact", trigger="auto")
        record = hooks["PreCompact"][0]["hooks"][0]["command"]
        for number in range(5):
            entry = dict(
                type="event_msg",
                payload=dict(type="user_message", message=f"I prefer café number {number} ☕."),
            )
            with log.open("a", encoding="utf-8") as stream:
                stream.write(json.dumps(entry, ensure_ascii=False) + "\n")
            self.assertEqual(self.run_hook(record, compact), {})
            if number == 3:
                self.assertEqual(self.run_hook(record, compact), {})
                self.assertEqual(self.run_hook(review["command"], event), {})
        page = self.project / "memoir" / "pages" / f"{sid}.md"
        saved = page.read_text(encoding="utf-8")
        for number in range(5):
            self.assertEqual(saved.count(f"I prefer café number {number} ☕."), 1)
        before = self.snapshot()
        output = self.run_hook(review["command"], event)["hookSpecificOutput"]
        self.assertEqual(output["hookEventName"], "UserPromptSubmit")
        message = output["additionalContext"]
        self.assertIn(f"memoir/pages/{sid}.md", message)
        self.assertIn("<!--", message)
        self.assertNotIn(str(self.project), message)
        self.assertNotIn(self.project.as_posix(), message)
        self.assertNotIn("café", message)
        self.assertNotIn(event["prompt"], message)
        after = self.snapshot()
        self.assertEqual(
            before, {k: v for k, v in after.items() if k != Path("memoir/.review-lease")}
        )
        self.assertNotIn(b"caf", after[Path("memoir/.review-lease")])

        # Archive the first five sections, leaving just the transcript cursor in the file.
        mark = re.search(r"<!-- memoir-reviewed:[^>]+-->", message)[0]
        book = self.project / "memoir" / "README.md"
        with book.open("a", encoding="utf8") as out:
            out.write("\n" + mark + "\n")
        page.write_text(saved[saved.rindex("<!-- offset=") :], encoding="utf8")
        for number in range(5, 10):
            with log.open("a", encoding="utf8") as out:
                out.write(
                    json.dumps(
                        dict(
                            type="event_msg",
                            payload=dict(type="user_message", message=f"I prefer note {number}."),
                        )
                    )
                    + "\n"
                )
            self.assertEqual(self.run_hook(record, compact), {})
        fresh = self.run_hook(review["command"], event)["hookSpecificOutput"]["additionalContext"]
        self.assertIn(f"memoir-reviewed:{sid}:", fresh)
        self.assertNotIn(mark, fresh)

    @unittest.skipUnless(shutil.which("git"), "requires Git")
    def test_private_files_ignored_by_git(self):
        self.install()

        def git(*args):
            return subprocess.run(["git", *args], cwd=self.project, capture_output=True, check=True)

        git("init", "--quiet")
        for path in [
            "memoir/README.md",
            "memoir/pages/example.md",
            ".codex/hooks.json",
            ".codex/memoir.py",
            ".codex/memoir_review.py",
        ]:
            git("check-ignore", "-q", path)

    @unittest.skipUnless(os.name == "nt" and shutil.which("pwsh"), "requires PowerShell on Windows")
    def test_powershell_with_simple_python_path(self):
        if not re.fullmatch(r"[\w:/.-]+", Path(sys.executable).as_posix()):
            self.skipTest("quoted interpreter requires PowerShell call operator")
        self.install()
        config = json.loads(self.hooks.read_text(encoding="utf-8"))
        command = config["hooks"]["PreCompact"][0]["hooks"][0]["command"]
        result = subprocess.run(
            ["pwsh", "-NoProfile", "-Command", command],
            cwd=self.project,
            input=b"{}",
            capture_output=True,
            timeout=15,
            env=self.env,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), b"{}")

    def test_installed_command_records_both_triggers(self):
        self.install()
        config = json.loads(self.hooks.read_text(encoding="utf-8"))
        (group,) = config["hooks"]["PreCompact"]
        (hook,) = group["hooks"]
        self.assertEqual(hook["type"], "command")
        command = hook["command"]
        self.assertIn("-I -S -B -X utf8", command)
        script = self.hooks.parent / "memoir.py"
        self.assertIn(script.as_posix(), command.replace("\\", "/"))
        sid = str(uuid4())
        log = self.home / "sessions" / f"rollout-2025-01-01T00-00-00-{sid}.jsonl"
        event = dict(
            hook_event_name="PreCompact",
            session_id=sid,
            transcript_path=str(log),
            cwd=str(self.project),
        )
        meta = dict(type="session_meta", payload=dict(id=sid, cwd=str(self.project), source="cli"))
        log.write_text(json.dumps(meta) + "\n", encoding="utf-8")
        for trigger, topic in (("auto", "short reports"), ("manual", "weekly reviews")):
            self.assertRegex(trigger, re.compile(group["matcher"]))
            entry = dict(
                type="event_msg", payload=dict(type="user_message", message=f"I prefer {topic}.")
            )
            with log.open("a", encoding="utf-8") as out:
                out.write(json.dumps(entry) + "\n")
            self.assertEqual(self.run_hook(command, dict(event, trigger=trigger)), {})
            page = self.project / "memoir" / "pages" / f"{sid}.md"
            text = page.read_text(encoding="utf-8")
            self.assertIn(topic, text)
            self.assertEqual(text.count("short reports"), 1)


if __name__ == "__main__":
    unittest.main()
