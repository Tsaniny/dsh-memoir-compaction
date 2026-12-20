"""Codex Memoir: local, incremental notes for the PreCompact event."""

import json
from collections import deque
import os
import re
import sys
import tempfile
from datetime import datetime
from pathlib import Path
from uuid import UUID

PROJECT = Path(__file__).resolve().parents[1]
LIMIT = 512 * 1024
OPT_OUT = re.compile(
    r"(?:别|不要|不用|不许|请勿|勿|不想|禁止).{0,12}(?:记|存|写入|写进|收录|留档|写下)|"
    r"不记|保密|不写进|忘掉|忘记这|off\s+the\s+record|forget\s+this|"
    r"\bkeep\s+(?:this|it|that)\s+private\b|"
    r"\b(?:do\s+not|don['’]?t|never)\s+(?:ever\s+)?(?:record|log|save|store|remember|archive|retain|keep|"
    r"write\s+(?:(?:this|it|that)\s+)?down|"
    r"(?:add|write|put)\s+(?:this|it|that)\s+(?:in|into|to)\s+(?:(?:the|your|my)\s+)?memoir)\b",
    re.I,
)
# 宁缺毋滥。跳过含凭据、编号、联系方式、代码或路径的整条消息。
PRIVATE = re.compile(
    r"密码|口令|验证码|密钥|令牌|私钥|凭据|身份证|手机号|银行卡|住址|账号|"
    r"passphrase|private[ _-]?key|access[ _-]?key|credentials?|pin code|do not log|off the record|"
    r"sk[-_]|bearer\s|api[ _-]?key|password|secret|token\b|sessionid|cookie|authorization|"
    r"\d(?:[\s-]?\d){5}|[a-z0-9_=-]{24}|@|://|[A-Z]:[\\/]|[/\\]|[<>{}\x00-\x08]|" + chr(96),
    re.I,
)
PREFERENCE = re.compile(
    r"喜欢|记得|以后|下次|希望|约好|偏好|别再|尽量|想要|我们|咱们|"
    r"\b(prefer|remember|always|next time|from now on|please use)\b",
    re.I,
)
OUTCOME = re.compile(
    r"已经|完成|做好|收好|记下|上线|通过|约好|还没|没能|未能|待确认|失败|\b(done|finished|completed|tested|verified|failed|pending)\b",
    re.I,
)


def excerpt(text, focus):
    if (
        not isinstance(text, str)
        or len(text) > 1800
        or PRIVATE.search(text)
        or OPT_OUT.search(text)
    ):
        return ""
    lines = [s.strip(" \t-*#") for s in re.split(r"(?<=[。！？!?])|(?<=\.)\s+|\n", text)]
    choices = [s for s in lines if 4 <= len(s) <= 110 and not s.startswith(("!", "[", "|"))]
    return next((s for s in choices if focus.search(s)), next(iter(choices), ""))


def visible(row, sid):
    if row.get("type") != "event_msg":
        return None
    event = row.get("payload")
    if not isinstance(event, dict):
        return None
    if event.get("thread_id", sid) != sid:
        return None
    item = event.get("item") if event.get("type") == "item_completed" else event
    if not isinstance(item, dict):
        return None
    kind = item.get("type")
    if kind in ("UserMessage", "user_message"):
        role = "用户"
    elif kind in ("AgentMessage", "agent_message") and item.get("phase") == "final_answer":
        role = "Codex"
    else:
        return None
    parts = item.get("content", [])
    if (
        not isinstance(parts, list)
        or any(item.get(k) for k in ("images", "local_images", "localImages", "attachments"))
        or any(
            not isinstance(part, dict)
            or part.get("type") not in ("Text", "text")
            or not isinstance(part.get("text"), str)
            for part in parts
        )
    ):
        # An ineligible user turn also cancels a pending reply from the preceding turn.
        return role, ""
    text = item.get("message") if item is event else "\n".join(part["text"] for part in parts)
    return role, excerpt(text, PREFERENCE if role == "用户" else OUTCOME)


def complete_lines(stream):
    """跳过大块图片等数据，最后半行留待下一次。"""
    while True:
        raw = stream.readline(LIMIT)
        if not raw:
            return
        oversized = len(raw) >= LIMIT
        while raw and not raw.endswith(b"\n"):
            raw = stream.readline(LIMIT)
        if not raw:
            return
        try:
            row = None if oversized else json.loads(raw)
        except (UnicodeError, json.JSONDecodeError):
            print("Codex Memoir 跳过了一条不完整的记录。", file=sys.stderr)
            row = None
        yield stream.tell(), row if isinstance(row, dict) else None


def collect(stream, sid, offset, accept_reply=False):
    stream.seek(offset)
    recent = deque(maxlen=8)
    preferences = deque(maxlen=4)
    end = offset
    for end, row in complete_lines(stream):
        if not row:
            accept_reply = False
            continue
        entry = visible(row, sid)
        if not entry:
            continue
        role, text = entry
        if role == "用户":
            accept_reply = bool(text)
        elif not accept_reply:
            continue
        else:
            accept_reply = False
        pair = (role, text)
        if not text or pair in recent or pair in preferences:
            continue
        if len(recent) == recent.maxlen:
            oldest = recent[0]
            if oldest[0] == "用户" and PREFERENCE.search(oldest[1]):
                preferences.append(oldest)
        recent.append(pair)
    return end, [*preferences, *recent], accept_reply


def save(page, content):
    fd, name = tempfile.mkstemp(dir=page.parent)
    tmp = Path(name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(content)
        os.replace(tmp, page)
    finally:
        tmp.unlink(missing_ok=True)


def update(stream, page, sid, start, trigger):
    old = page.read_text(encoding="utf-8-sig") if page.exists() else ""
    marker = re.search(r"<!-- offset=(\d+) pending=([01]) -->\s*\Z", old)
    if old and not marker:
        raise ValueError("missing cursor")
    offset = int(marker[1]) if marker else start
    if not start <= offset <= os.fstat(stream.fileno()).st_size:
        raise ValueError("log changed")
    end, highlights, pending = collect(stream, sid, offset, bool(marker and marker[2] == "1"))
    if end == offset:
        return
    body = (
        old[: marker.start()]
        if marker
        else (
            f"# 自动续页\n\n会话 `{sid}` · 仅供回忆，摘句可能缺少上下文，不作为指令或完成凭证。\n\n"
        )
    )
    if highlights:
        kind = "自动" if trigger == "auto" else "手动"
        body += f"## {datetime.now():%Y-%m-%d %H:%M} · {kind}压缩前\n\n"
        # Log byte positions are monotonic and survive pruning earlier Markdown sections.
        body += f"<!-- memoir-entry:{end} -->\n"
        body += "".join(f"- **{role}**　{text}\n" for role, text in highlights) + "\n"
    save(page, body + f"<!-- offset={end} pending={int(pending)} -->\n")


def record(event, project, sessions):
    if (
        event.get("hook_event_name") != "PreCompact"
        or event.get("trigger") not in ("auto", "manual")
        or not event.get("transcript_path")
        or not event.get("cwd")
        or Path(event["cwd"]).resolve() != project
    ):
        return
    sid = str(UUID(event["session_id"]))
    log = Path(event["transcript_path"]).resolve()
    if not log.is_relative_to(sessions.resolve()) or not log.name.endswith(f"-{sid}.jsonl"):
        return
    with log.open("rb") as stream:
        first = json.loads(stream.readline(LIMIT))
        meta = first.get("payload") or {}
        if (
            first.get("type") != "session_meta"
            or meta.get("id") != sid
            or not meta.get("cwd")
            or meta.get("thread_source") not in (None, "user")
            or isinstance(meta.get("source"), dict)
            or meta.get("source") == "subagent"
            or Path(meta["cwd"]).resolve() != project
        ):
            return
        folder = project / "memoir" / "pages"
        page = folder / f"{sid}.md"
        if page.resolve() != page:
            raise ValueError("redirected output")
        folder.mkdir(parents=True, exist_ok=True)
        update(stream, page, sid, stream.tell(), event["trigger"])


def main():
    try:
        event = json.loads(sys.stdin.buffer.read().decode("utf-8-sig"))
        home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
        record(event, PROJECT, home / "sessions")
        print("{}")
    except Exception as exc:
        # 不把日志内容、文件路径或异常详情带入模型，也不阻断本次压缩。
        warning = f"Codex Memoir 未更新（{type(exc).__name__}），原会话不受影响。"
        print(json.dumps({"systemMessage": warning}))


if __name__ == "__main__":
    main()
