"""Offline review tests with synthetic local notes and no model."""

import json
import os
import sys
import unittest
from contextlib import redirect_stdout
from io import BytesIO, StringIO, TextIOWrapper
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
try:
    import memoir_review as review
finally:
    sys.path.pop(0)


def section(i):
    label = "手动" if i % 2 else "自动"
    return f"## 2026-01-02 10:{i:02} · {label}压缩前\n\n- **用户**　I love café 🐉 中文 {i}.\n\n"


class ReviewTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.pages = self.root / review.PAGES
        self.pages.mkdir(parents=True)
        self.book = self.root / review.BOOK
        self.book.write_text("# Notes 🐉\n", encoding="utf8")
        self.sessions = self.root / "sessions"
        self.sessions.mkdir()
        self.sid = str(uuid4())
        self.log = self.sessions / f"rollout-day-{self.sid}.jsonl"
        self.event = dict(
            hook_event_name="UserPromptSubmit",
            session_id=self.sid,
            cwd=str(self.root),
            transcript_path=str(self.log),
            prompt="private prompt",
        )
        self.meta()

    def meta(self, **kwargs):
        base = dict(id=self.sid, cwd=str(self.root), source="vscode", thread_source="user")
        self.log.write_text(
            json.dumps(dict(type="session_meta", payload={**base, **kwargs})) + "\n",
            encoding="utf8",
        )

    def add(self, sid, *indices):
        page = self.pages / f"{sid}.md"
        page.write_text(
            "## 2026-01-01 · 开卷\n\n"
            + "".join(map(section, indices))
            + "<!-- offset=500 pending=1 -->\n",
            encoding="utf-8-sig",
        )

    def invoke(self, **overrides):
        return review.review_request({**self.event, **overrides}, self.root, self.sessions)

    def test_batch_commit_and_retry(self):
        other = str(uuid4())
        self.add(self.sid, 1, 3, 5, 6)
        self.add("invalid", *range(10))
        self.assertEqual(self.invoke(), {})
        self.add(other, 2, 4)
        before = self.book.read_bytes()
        result = self.invoke()
        extra = result["hookSpecificOutput"]
        self.assertEqual(extra["hookEventName"], "UserPromptSubmit")
        text = extra["additionalContext"]
        self.assertNotIn("café", text)
        self.assertNotIn("private prompt", text)
        self.assertNotIn(str(self.root), text)
        self.assertIn(f"{self.sid}.md", text)
        self.assertIn(f"{other}.md", text)
        self.assertEqual(result, self.invoke())
        self.assertEqual(before, self.book.read_bytes())
        for sid, n in ((self.sid, 3), (other, 2)):
            marker = f"<!-- memoir-reviewed:{sid}:{n} -->"
            self.assertIn(marker, text)
            with self.book.open("a", encoding="utf8") as f:
                f.write(marker + "\n")
        self.assertEqual(self.invoke(), {})
        self.add(self.sid, 1, 3, 5, 6, 7, 8, 9, 10)
        self.assertIn(f"memoir-reviewed:{self.sid}:8", str(self.invoke()))

    def test_config_and_empty_rounds(self):
        setting = self.book.parent / "review-every.txt"
        setting.write_text("10\n", encoding="utf-8-sig")
        self.add(self.sid, *range(9))
        with (self.pages / f"{self.sid}.md").open("a", encoding="utf8") as f:
            f.write("## 2026-01-02 10:09 · 自动压缩前\n\n")
        self.assertEqual(self.invoke(), {})
        self.add(self.sid, *range(10))
        self.assertIn(f"memoir-reviewed:{self.sid}:10", str(self.invoke()))
        setting.write_text("0", encoding="utf8")
        with self.assertRaises(ValueError):
            self.invoke()

    def test_scope_and_agent(self):
        self.add(self.sid, *range(5))
        for change in (
            dict(cwd=str(self.root.parent)),
            dict(transcript_path=None),
            dict(session_id=str(uuid4())),
            dict(hook_event_name="Stop"),
        ):
            self.assertEqual(self.invoke(**change), {})
        self.meta(source={"subagent": {}})
        self.assertEqual(self.invoke(), {})
        self.meta(thread_source="subagent")
        self.assertEqual(self.invoke(), {})
        self.meta()
        self.book.unlink()
        self.assertEqual(self.invoke(), {})

    def test_opt_out_skips_pending_review(self):
        self.add(self.sid, *range(5))
        for prompt in (
            "Do not record this. I prefer apricots.",
            "Keep this private.",
            "Do not write this in my memoir.",
            "Please don’t log this.",
            "别记住这些。",
        ):
            self.assertEqual(self.invoke(prompt=prompt), {})
        self.assertIn("hookSpecificOutput", self.invoke())

    def test_unconfirmed_batch_has_one_owner_and_expires(self):
        self.add(self.sid, *range(10))
        first = self.sid
        other = str(uuid4())
        log = self.sessions / f"rollout-day-{other}.jsonl"
        log.write_text(
            json.dumps(dict(type="session_meta", payload=dict(id=other, cwd=str(self.root)))) + "\n"
        )
        second = dict(session_id=other, transcript_path=str(log))
        with patch("time.time", return_value=1000):
            offer = self.invoke()
            self.assertEqual(offer, self.invoke())
            self.assertEqual(self.invoke(**second), {})
        with patch("time.time", return_value=2000):
            taken = self.invoke(**second)
            first_text = offer["hookSpecificOutput"]["additionalContext"]
            next_text = taken["hookSpecificOutput"]["additionalContext"]
            self.assertIn(other, next_text.splitlines()[0])
            self.assertEqual(first_text.splitlines()[1:], next_text.splitlines()[1:])
            self.book.write_text(f"<!-- memoir-reviewed:{first}:5 -->\n", encoding="utf8")
            self.assertIn(f"memoir-reviewed:{first}:10", str(self.invoke()))

    def test_main(self):
        self.add(self.sid, *range(5))
        for data, key in [
            (json.dumps(self.event).encode(), "hookSpecificOutput"),
            (b"!", "systemMessage"),
        ]:
            out = StringIO()
            with (
                patch.object(review, "PROJECT", self.root),
                patch.dict(os.environ, CODEX_HOME=str(self.root)),
                patch.object(sys, "stdin", TextIOWrapper(BytesIO(data))),
                redirect_stdout(out),
            ):
                review.main()
            self.assertIn(key, json.loads(out.getvalue()))
            self.assertNotIn("private prompt", out.getvalue())


if __name__ == "__main__":
    unittest.main()
