"""压缩钩子只用临时会话做测试，不碰本机聊天记录。"""

import json
import os
import sys
import unittest
from unittest.mock import patch
from contextlib import redirect_stdout
from io import BytesIO, StringIO, TextIOWrapper
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
try:
    import memoir
finally:
    sys.path.pop(0)


def line(kind, **payload):
    item = {"timestamp": "2026-01-01T12:00:00Z", "type": kind, "payload": payload}
    return (json.dumps(item, ensure_ascii=False) + "\n").encode("utf-8")


def exchange(topic):
    return line("event_msg", type="user_message", message=f"以后画画时我喜欢{topic}。") + line(
        "event_msg", type="agent_message", message=f"记下啦，以后用{topic}。", phase="final_answer"
    )


class MemoirTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base = Path(temp.name).resolve()
        self.project = base / "示例项目"
        self.project.mkdir()
        self.pages = self.project / "memoir" / "pages"
        self.sessions = base / "sessions"
        self.sessions.mkdir()
        sid = str(uuid4())
        self.log = self.sessions / f"rollout-2026-01-01T20-00-00-{sid}.jsonl"
        self.log.write_bytes(line("session_meta", id=sid, cwd=str(self.project), source="vscode"))
        self.event = {
            "hook_event_name": "PreCompact",
            "trigger": "auto",
            "session_id": sid,
            "cwd": str(self.project),
            "transcript_path": str(self.log),
        }

    def append(self, data):
        with self.log.open("ab") as stream:
            stream.write(data)

    def record(self, **overrides):
        memoir.record({**self.event, **overrides}, self.project, self.sessions)
        return "\n".join(
            p.read_text(encoding="utf-8-sig") for p in sorted(self.pages.rglob("*.md"))
        )

    def test_incremental_and_repeat_safe(self):
        self.append(exchange("银白色的云朵"))
        first = self.record()
        self.assertIn("银白色", first)
        self.assertEqual(first, self.record())
        self.append(exchange("淡紫色的晚霞"))
        second = self.record()
        self.assertIn("淡紫色", second)
        self.assertEqual(first.count("银白色"), second.count("银白色"))
        self.assertEqual(second, self.record())

    def test_english_preference_and_opt_out(self):
        for message in (
            "A quick note. I prefer short examples.",
            "Do not save this: apricot.",
            "My password is apricot.",
            "Don't remember the word apricot.",
        ):
            self.append(line("event_msg", type="user_message", message=message))
        note = self.record()
        self.assertIn("I prefer short examples.", note)
        self.assertNotIn("apricot", note)

    def test_opt_out_discards_both_sides_across_compaction(self):
        for text in (
            "Do not record this.",
            "Please don’t log this.",
            "DON'T store this.",
            "Never write this down.",
            "Keep this private.",
            "Don't write it down.",
            "Don't put this in your memoir.",
            "别把这个写进回忆录",
            "这段请勿留档",
        ):
            self.append(
                line("event_msg", type="user_message", message=text + " I prefer apricots.")
            )
            self.record()
            self.append(
                line(
                    "event_msg",
                    type="agent_message",
                    message="I noted the fruit.",
                    phase="final_answer",
                )
            )
        self.append(exchange("橙色短笺"))
        note = self.record()
        self.assertNotIn("apricot", note)
        self.assertNotIn("fruit", note)
        self.assertIn("橙色短笺", note)

    def test_attached_user_clears_pending(self):
        self.append(line("event_msg", type="user_message", message="Tell me more."))
        self.record()
        self.append(
            line(
                "event_msg",
                type="item_completed",
                item={
                    "type": "UserMessage",
                    "content": [{"type": "text", "text": "An image."}, {"type": "image"}],
                },
            )
        )
        self.append(
            line("event_msg", type="agent_message", message="Photo of coral.", phase="final_answer")
        )
        self.append(line("event_msg", type="user_message", message="A picture.", images=["data"]))
        self.append(
            line("event_msg", type="agent_message", message="Photo of coral.", phase="final_answer")
        )
        note = self.record()
        self.assertIn("Tell me more.", note)
        for text in ("image.", "picture.", "coral."):
            self.assertNotIn(text, note)

    def test_unchanged_body_and_bounded_notes(self):
        body = self.project / "memoir" / "README.md"
        body.parent.mkdir(exist_ok=True)
        body.write_text("My notes", encoding="utf8")
        for i in range(25):
            self.append(exchange(f"配色方案 {i}"))
        note = self.record()
        self.assertIn("配色方案 24", note)
        self.assertLessEqual(note.count("- **"), 12)
        self.assertEqual("My notes", body.read_text(encoding="utf8"))

    def test_manual_compaction(self):
        self.append(exchange("银白色的云朵"))
        self.assertIn("银白色", self.record(trigger="manual"))

    def test_command_io_and_failure_is_nonblocking(self):
        self.append(exchange("银白色的云朵"))
        for data, valid in ((json.dumps(self.event).encode(), True), (b"not-json", False)):
            out = StringIO()
            with (
                patch.object(memoir, "PROJECT", self.project),
                patch.dict(os.environ, CODEX_HOME=str(self.sessions.parent)),
                patch.object(sys, "stdin", TextIOWrapper(BytesIO(data))),
                redirect_stdout(out),
            ):
                memoir.main()
            self.assertEqual(valid, json.loads(out.getvalue()) == {})
            self.assertNotIn("银白色", out.getvalue())
            self.assertNotIn('"continue": false', out.getvalue())
        self.assertEqual(len(list(self.pages.glob("*.md"))), 1)

    def test_subagent_and_other_session_root_are_not_recorded(self):
        self.log.write_bytes(
            line(
                "session_meta",
                id=self.event["session_id"],
                cwd=str(self.project),
                source={"subagent": {"parent": "test"}},
            )
            + exchange("银白色的云朵")
        )
        self.assertEqual("", self.record())
        external = self.project / self.log.name
        external.write_bytes(
            line(
                "session_meta", id=self.event["session_id"], cwd=str(self.project), source="vscode"
            )
            + exchange("淡紫色的晚霞")
        )
        self.assertEqual("", self.record(transcript_path=str(external)))

    def test_reply_after_compaction(self):
        self.append(line("event_msg", type="user_message", message="画一只河豚。"))
        self.assertIn("河豚", self.record())
        self.append(
            line(
                "event_msg",
                type="agent_message",
                message="已经完成彩色插图。",
                phase="final_answer",
            )
        )
        self.assertIn("彩色插图", self.record())

    def test_opt_out_and_malformed_line(self):
        for words in ("不要写进回忆录", "请勿保存", "这句不要存", "别记下"):
            self.append(line("event_msg", type="user_message", message=words + "，蓝色圆点。"))
            self.append(
                line(
                    "event_msg",
                    type="agent_message",
                    message="蓝色圆点我不记。",
                    phase="final_answer",
                )
            )
        self.append(b"invalid-json\n")
        self.append(exchange("银白色的云朵"))
        note = self.record()
        self.assertIn("银白色", note)
        self.assertNotIn("蓝色圆点", note)
        self.assertEqual(note, self.record())

    def test_desktop_paginated_items(self):
        def item(kind, text, phase=None):
            content = [{"type": "text" if kind == "UserMessage" else "Text", "text": text}]
            return line(
                "event_msg",
                type="item_completed",
                thread_id=self.event["session_id"],
                item={"type": kind, "content": content, "phase": phase},
            )

        self.append(item("UserMessage", "以后插图我喜欢用海浪。"))
        self.append(item("AgentMessage", "临时进度", "commentary"))
        self.append(item("AgentMessage", "画册已经收好了。", "final_answer"))
        note = self.record()
        self.assertIn("海浪", note)
        self.assertIn("画册", note)
        self.assertNotIn("临时进度", note)
        self.assertEqual(note, self.record(trigger="manual"))

    def test_wrong_session_or_event(self):
        self.append(exchange("银白色的云朵"))
        self.assertEqual("", self.record(session_id=str(uuid4())))
        self.assertEqual("", self.record(hook_event_name="Stop"))
        self.assertEqual("", self.record(transcript_path=None))
        self.assertEqual("", self.record(trigger="unknown"))

    def test_excludes_tools_system_and_credentials(self):
        sentinel = "sk-" + "NONSECRET" * 10
        self.append(line("response_item", type="function_call_output", output="工具输出标记"))
        self.append(
            line(
                "response_item",
                type="message",
                role="system",
                content=[{"type": "input_text", "text": "系统标记"}],
            )
        )
        self.append(
            line("event_msg", type="agent_message", phase="commentary", message="中途进度标记")
        )
        self.append(line("event_msg", type="user_message", message=f"记住我的 API 密钥 {sentinel}"))
        self.append(exchange("银白色的云朵"))
        result = self.record()
        self.assertIn("银白色", result)
        for marker in ("工具输出标记", "系统标记", "中途进度标记", "NONSECRET"):
            self.assertNotIn(marker, result)

    def test_other_project_is_ignored(self):
        self.append(exchange("银白色的云朵"))
        elsewhere = self.project.parent / "其他项目"
        elsewhere.mkdir()
        self.assertEqual("", self.record(cwd=str(elsewhere)))
        self.assertFalse(list(elsewhere.rglob("*.md")))
        self.assertIn("银白色", self.record())

    def test_skip_large_tool_line_and_keep_following_exchange(self):
        self.append(
            line("response_item", type="function_call_output", output="x" * (4 * 1024 * 1024))
        )
        self.append(exchange("银白色的云朵"))
        result = self.record()
        self.assertNotIn("x" * 100, result)
        self.assertIn("银白色", result)

    def test_unterminated_line_retried_after_newline(self):
        self.append(exchange("银白色的云朵"))
        pending = line("event_msg", type="user_message", message="以后画画时我喜欢金黄色的星星。")
        self.append(pending[:-1])
        first = self.record()
        self.assertIn("银白色", first)
        self.assertNotIn("金黄色", first)
        self.append(
            b"\n"
            + line("event_msg", type="agent_message", phase="final_answer", message="记下啦。")
        )
        second = self.record()
        self.assertIn("金黄色", second)
        self.assertEqual(first.count("银白色"), second.count("银白色"))


if __name__ == "__main__":
    unittest.main()
