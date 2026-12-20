"""Synthetic transcripts only. No Antigravity installation or API required."""

from contextlib import redirect_stderr, redirect_stdout
from concurrent.futures import ThreadPoolExecutor
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import json
import os
import shutil
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import sync_memoir as sync

sys.path.pop(0)


def turn(text="I prefer café ☕.", reply="Noted. 中文", **kwargs):
    return [
        dict(type="USER_INPUT", content=text, created_at="2026-01-01T01:02:03Z"),
        dict(type="PLANNER_RESPONSE", content=reply, **kwargs),
    ]


CP = dict(type="CHECKPOINT")


class TestSync(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.work = self.base / "项目 work"
        self.work.mkdir()
        self.book = self.work / "memoir"
        self.log = self.book / "MEMOIR_AUTO.md"
        self.state = self.book / ".memoir_sync_state.json"
        self.config = self.base / "config.json"
        self.transcript = self.base / "brain" / "abc" / "transcript.jsonl"
        self.transcript.parent.mkdir(parents=True)
        self.annotations = self.base / "annotations"
        self.annotations.mkdir()
        self.write(*turn(), CP)
        self.set_config()
        self.enter = patch.dict(
            os.environ,
            HOME=str(self.base),
            USERPROFILE=str(self.base),
            MEMOIR_SYNC_CONFIG=str(self.config),
            MEMOIR_DIR="",
        )
        self.enter.start()
        self.addCleanup(self.enter.stop)

    def set_config(self, **config):
        self.config.write_text(json.dumps(config), encoding="utf-8-sig")

    def write(self, *rows):
        data = "".join(json.dumps(x, ensure_ascii=False) + "\n" for x in rows)
        self.transcript.write_text(data, encoding="utf-8")

    def payload(self, **overrides):
        return {
            **dict(
                conversationId="abc",
                transcriptPath=str(self.transcript),
                cwd=str(self.work),
                hookEventName="PreInvocation",
                workspacePaths=[str(self.work)],
            ),
            **overrides,
        }

    def call(self, *args, payload=None, check=True):
        stdin = StringIO(json.dumps(payload or self.payload()))
        output, err = StringIO(), StringIO()
        with (
            patch.object(sys, "argv", ["sync_memoir.py", *args]),
            patch.object(sys, "stdin", stdin),
            redirect_stdout(output),
            redirect_stderr(err),
        ):
            self.assertEqual(sync.main(), 0)
        if check:
            self.assertEqual(err.getvalue(), "")
        return json.loads(output.getvalue())

    def saved(self):
        return json.loads(self.state.read_text(encoding="utf8"))

    def test_root_selection_and_exclusions(self):
        excluded = self.base / "excluded"
        excluded.mkdir()
        roots = [str(excluded), str(self.work)]
        self.set_config(includeWorkspaces=[str(self.work)])
        self.assertEqual(self.call(payload=self.payload(workspacePaths=roots, cwd=str(self.base))), {})
        self.assertFalse((excluded / "memoir").exists())
        self.assertFalse(self.log.exists())
        self.call(payload=self.payload(workspacePaths=roots, cwd=str(excluded)))
        self.assertFalse((excluded / "memoir").exists())
        self.assertFalse(self.log.exists())
        self.call(payload=self.payload(workspacePaths=roots, cwd=str(self.work / "src")))
        self.assertTrue(self.log.is_file())
        self.assertFalse((excluded / "memoir").exists())
        self.set_config(excludePathParts=["private"])
        self.call(payload=self.payload(cwd=str(self.work / "private"), conversationId="b"))
        self.assertNotIn("b", self.saved()["conversations"])

    def test_broken_config_skips_hooks(self):
        for broken in [
            '{"includeWorkspaces": ,}',
            '{"includeWorkspaces": ""}',
            '{"redactSecrets":0}',
            '{"autoFileName":"../out.md"}',
            '{"includeWorkspace":[]}',
        ]:
            self.config.write_text(broken, encoding="utf8")
            self.assertEqual(
                self.call(payload=self.payload(hookEventName="Stop"), check=False), {"decision": "stop"}
            )
            self.assertFalse(self.log.exists())
            self.assertFalse((self.work / "out.md").exists())

    def test_no_private_header_or_title(self):
        secret = "sk-" + "DEMO" * 4
        (self.annotations / "abc.pbtxt").write_text(f'title:"Preferences {secret}"', encoding="utf8")
        self.call()
        auto = self.log.read_text(encoding="utf8")
        self.assertNotIn("file:", auto)
        self.assertIn("[REDACTED]", auto)
        self.assertNotIn(secret, auto + self.state.read_text(encoding="utf8"))
        self.assertIn("café ☕", auto)
        self.assertIn("中文", auto)

    def test_everyday_chinese_keeps_turns_and_review_reminder(self):
        everyday = (
            "我忘记带钥匙了",
            "别忘记吃饭呀",
            "我不记得上次放在哪了",
            "我不记得了",
            "不用急，记得早点睡",
            "别忘记了",
            "别忘了这件事",
            "我忘了带伞",
            "不要忘记保存草稿",
            "我不想忘记这趟旅行",
            "别担心，记录已经恢复了",
            "不用等我。记下今天的好消息吧",
            "我忘了刚才说了什么",
            "别忘记保存文件",
            "请记得早点睡",
            "我忘了这段歌词",
            "不要忘掉这段旅程",
        )
        rows = [row for i, text in enumerate(everyday) for row in turn(text, f"正常回答 {i}。")]
        self.write(*rows, *([CP] * 5))
        self.call(payload=self.payload(hookEventName="Stop"))
        data = self.log.read_text(encoding="utf8") if self.log.exists() else ""
        for i, text in enumerate(everyday):
            with self.subTest(text=text):
                self.assertIn(text, data)
                self.assertIn(f"正常回答 {i}。", data)
                self.assertIn("injectSteps", self.call(payload=self.payload(lastUserInput=text)))

    def test_chinese_opt_out_skips_both_messages_and_review(self):
        private = (
            "别记",
            "别记了",
            "不要记这段",
            "这段不要记住",
            "请勿记录",
            "不要记下",
            "请别记进回忆录",
            "不用记入",
            "不要写进",
            "不许写入",
            "别收录",
            "不想留档",
            "请勿保存",
            "别存这条",
            "这句不记了",
            "这段保密",
            "忘掉这段",
            "忘了刚才那句话",
            "请把刚才那句忘掉",
            "把上面那段忘了",
            "请不要记住这句话",
            "这件事别记哦",
            "请别存到回忆录里",
            "这句不记",
            "请帮我忘掉这段",
            "忘掉刚才的话",
            "请别记我的地址",
        )
        rows = [row for i, text in enumerate(private) for row in turn(text, f"隐私答复 {i}。")]
        self.write(*rows, *turn("正常内容", "正常回复"), *([CP] * 5))
        self.call(payload=self.payload(hookEventName="Stop"))
        log = self.log.read_text(encoding="utf8")
        self.assertIn("正常回复", log)
        for i, text in enumerate(private):
            with self.subTest(text=text):
                self.assertNotIn(text, log)
                self.assertNotIn(f"隐私答复 {i}。", log)
                self.assertEqual(self.call(payload=self.payload(lastUserInput=text)), {})

    def test_opt_out_resets_pair_even_after_pending_user(self):
        rows = turn("Keep this one.", "Original reply.")
        for opt in [
            "Do not record this. I prefer apricots.",
            "Don’t keep this in your notes.",
            "Do not write this down.",
            "Don't write down.",
            "Keep this private.",
            "Don't save this.",
            "Please do not log this.",
            "这段不要记进回忆录。",
            "请别保存这张图。",
        ]:
            rows += turn("<USER_REQUEST>" + opt + " forbidden</USER_REQUEST>", "forbidden reply")
        self.write(*rows, *turn("More notes.", "Another reply."), CP)
        self.call()
        data = self.log.read_text(encoding="utf8")
        self.assertNotIn("forbidden", data)
        self.assertIn("Original reply.", data)
        self.assertIn("Another reply.", data)

    @unittest.skipUnless(shutil.which("git"), "Git not installed")
    def test_git_excludes_notes_not_siblings(self):
        def git(*args):
            result = subprocess.run(
                ["git", *args], cwd=self.work, capture_output=True, env=dict(os.environ)
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            return result.stdout

        git("init", "-q")
        self.book.mkdir()
        rules = self.book / ".gitignore"
        rules.write_text("keep-me", encoding="utf8")
        self.call("--init-memoir", "--workspace", str(self.work))
        self.call()
        (self.book / "other.md").write_text("shared", encoding="utf8")
        names = git("ls-files", "--others", "--exclude-standard").decode()
        self.assertIn("other.md", names)
        self.assertIn("keep-me", rules.read_text(encoding="utf8"))
        for name in ("MEMOIR", "memoir_sync", "lock"):
            self.assertNotIn(name, names)

    def test_checkpoint_count_retry_and_confirmation(self):
        self.write(*turn(), *([CP] * 5))
        prompt = self.call()
        self.assertIn("injectSteps", prompt)
        self.assertEqual(self.saved()["curation"]["compactions_since_curate"], 5)
        self.assertNotIn("last_prompted_count", self.saved()["curation"])
        self.assertIn("injectSteps", self.call())
        self.assertEqual(self.log.read_text(encoding="utf8").count("café"), 1)
        self.call("--mark-curated", "--workspace", str(self.work))
        self.assertEqual(self.call(), {})
        self.assertEqual(self.saved()["curation"]["compactions_since_curate"], 0)
        self.assertNotIn("last_prompted_count", self.saved()["curation"])
        self.write(*turn(), *([CP] * 6))
        self.assertEqual(self.call(), {})
        self.assertEqual(self.saved()["curation"]["compactions_since_curate"], 1)

    def test_stale_ack_keeps_new_checkpoints(self):
        self.write(*turn(), *([CP] * 5))
        result = str(self.call())
        self.assertIn("--through 5", result)
        self.write(*turn(), *([CP] * 6))
        self.call()
        for _ in range(2):
            self.call("--mark-curated", "--through", "5", "--workspace", str(self.work))
            self.assertEqual(self.saved()["curation"]["compactions_since_curate"], 1)

    def test_simultaneous_cli_processes_keep_all_cursors(self):
        self.write(*turn(), *([dict(type="TOOL", content="x" * 1000)] * 1200), CP)

        def send(i):
            event = self.payload(hookEventName="Stop", conversationId=f"user{i}")
            result = subprocess.run(
                [sys.executable, "-B", str(ROOT / "scripts" / "sync_memoir.py")],
                input=json.dumps(event).encode(),
                env=os.environ,
                cwd=self.work,
                timeout=15,
                check=True,
                capture_output=True,
            )
            self.assertEqual(result.stderr, b"")
            self.assertEqual(json.loads(result.stdout), {"decision": "stop"})

        with ThreadPoolExecutor(6) as pool:
            list(pool.map(send, range(6)))
        self.assertEqual(len(self.saved()["conversations"]), 6)
        self.assertEqual(self.saved()["curation"]["compactions_since_curate"], 6)
        send(2)
        self.assertEqual(self.log.read_text(encoding="utf8").count("café"), 6)

    def test_command_line_and_filters(self):
        common = ["--workspace", str(self.work)]
        self.assertTrue(self.call("--init-memoir", *common)["created"])
        self.assertFalse(self.call("--init-memoir", *common)["created"])
        extra = common + ["--conversation-id", "abc", "--transcript", str(self.transcript)]
        self.assertEqual(self.call("--init-cursor", "2", *extra)["cursor"], 2)
        self.assertFalse(self.call("--force", *extra)["synced"])
        self.write(*turn(), CP, *turn("New turn", "Added text."))
        self.assertTrue(self.call("--force", *extra)["synced"])
        self.assertEqual(self.call("--status", *common)["state"], self.saved())
        self.assertNotIn("café", self.log.read_text(encoding="utf8"))

    def test_damaged_cursor_and_invalid_log_do_not_duplicate_history(self):
        self.call()
        before = self.log.read_bytes()
        self.state.write_text("{", encoding="utf8")
        self.assertEqual(self.call(check=False), {})
        self.assertEqual(before, self.log.read_bytes())

    def test_filters_and_opted_out_request_skip_reminder(self):
        self.set_config(curateEveryCompactions=1, excludeTitleKeywords=["Skip"])
        title = self.annotations / "abc.pbtxt"
        title.write_text('title:"Skip the examples"', encoding="utf8")
        self.call()
        self.assertFalse(self.log.exists())
        title.write_text('title:"/home/test"', encoding="utf8")
        result = self.call(payload=self.payload(lastUserInput="Keep this private."))
        self.assertEqual(result, {})
        self.assertNotIn("/home/test", self.log.read_text(encoding="utf8"))
        self.assertIn("injectSteps", self.call())

    def test_filters_before_chat_can_finish(self):
        self.set_config(timezoneOffsetHours=1, periodicTurnThreshold=1)
        self.write(turn("Question pending")[0], CP)
        self.call()
        self.assertFalse(self.log.exists())
        self.write(turn("Question pending")[0], CP, turn()[1])
        self.call(payload=self.payload(hookEventName="Stop", continuationActive=True))
        self.assertFalse(self.log.exists())
        self.call(payload=self.payload(hookEventName="Stop"))
        self.assertIn("Question pending", self.log.read_text(encoding="utf8"))

    def test_trigger_paths(self):
        self.write(*turn())
        self.assertEqual(self.call(payload=self.payload(hookEventName="Stop")), {"decision": "stop"})
        self.call(payload=self.payload(lastUserInput="/compact", invocationNum=1))
        self.assertFalse(self.log.exists())
        self.call(payload=self.payload(lastUserInput="/compact"))
        self.assertIn("Pre-Compact Sync", self.log.read_text(encoding="utf8"))
        self.write(*turn(), *turn(input_tokens=400000))
        self.call(payload=self.payload(hookEventName="Stop"))
        self.assertIn("Threshold Sync", self.log.read_text(encoding="utf8"))
        self.set_config(periodicTurnThreshold=1)
        self.write(*turn(), *turn(input_tokens=400000), *turn(input_tokens=10))
        self.call(payload=self.payload(hookEventName="Stop"))
        self.assertIn("Periodic Auto-Sync", self.log.read_text(encoding="utf8"))


if __name__ == "__main__":
    unittest.main()
