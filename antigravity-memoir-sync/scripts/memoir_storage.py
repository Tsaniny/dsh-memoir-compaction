"""Workspace selection and cross-process file coordination for the sync command."""

from __future__ import annotations

from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import time


LOCK = ".memoir-sync.lock"
NAMES = ("stateFileName", "autoFileName", "curatedFileName")


def read_config(defaults, plugin_root, override=None):
    """Only an absent optional config means defaults. Never ignore broken filters."""
    specified = override or os.environ.get("MEMOIR_SYNC_CONFIG")
    path = Path(specified).expanduser() if specified else plugin_root / "memoir.config.json"
    user = {}
    if specified or path.exists() or path.is_symlink():
        user = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(user, dict) or user.keys() - defaults.keys():
            raise ValueError("Expected known memoir configuration keys")
    cfg = {**defaults, **user}
    if os.environ.get("MEMOIR_DIR"):
        cfg["memoirDir"] = os.environ["MEMOIR_DIR"]
    for key, default in defaults.items():
        value = cfg[key]
        if key == "timezoneOffsetHours":
            if value is not None and (type(value) not in (int, float) or not -24 < value < 24):
                raise ValueError("Invalid timezoneOffsetHours")
        elif type(value) is not type(default):
            raise ValueError(f"Invalid type for {key}")
        elif isinstance(value, list) and not all(isinstance(v, str) and v.strip() for v in value):
            raise ValueError(f"Invalid filter for {key}")
        elif type(value) is int and value < (0 if key == "curateEveryCompactions" else 1):
            raise ValueError(f"Invalid threshold for {key}")
    names = [cfg[k] for k in NAMES]
    for name in names:
        if (
            not name.strip()
            or name in (".", "..")
            or name != name.strip()
            or re.search(r'[/\\:*?"<>|\x00-\x1f]', name)
        ):
            raise ValueError("Memoir filenames must be plain filenames")
    reserved = [LOCK, ".gitignore", names[0] + ".tmp"]
    if len({name.casefold() for name in names + reserved}) != len(names + reserved):
        raise ValueError("Memoir and internal filenames must differ")
    return cfg


def workspace(payload):
    """Prefer the most specific root containing cwd; never guess between roots."""
    raw = payload.get("workspacePaths") or []
    if not isinstance(raw, list):
        raise ValueError("Invalid workspacePaths")
    roots = {Path(s).expanduser().resolve() for s in raw if isinstance(s, str) and s.strip()}
    cwd = Path(payload["cwd"]).resolve() if payload.get("cwd") else None
    if len(roots) <= 1:
        return next(iter(roots), cwd)
    candidates = [root for root in roots if cwd and cwd.is_relative_to(root)]
    return max(candidates, key=lambda root: len(root.parts), default=None)


def matches_filters(cfg, payload, title):
    root = workspace(payload)
    if root is None:
        return False
    allowed = [Path(p).expanduser().resolve() for p in cfg["includeWorkspaces"]]
    if allowed and not any(root.is_relative_to(path) for path in allowed):
        return False
    if any(k.casefold() in title.casefold() for k in cfg["excludeTitleKeywords"]):
        return False
    excluded = {part.casefold() for part in cfg["excludePathParts"]}
    cwd = Path(payload["cwd"]).resolve() if payload.get("cwd") else root
    return not any(p.casefold() in excluded for p in (*root.parts, *cwd.parts))


def resolve_memoir_dir(cfg, payload):
    configured = cfg.get("memoirDir")
    if configured:
        return Path(configured).expanduser().resolve()
    root = workspace(payload)
    if root is None:
        raise ValueError("No unambiguous workspace")
    folder = root / "memoir"
    if folder.resolve() != folder:
        raise ValueError("Refusing redirected memoir folder")
    return folder


def ensure_private(directory, cfg):
    """Protect only plugin output. Keep other workspace files and rules intact."""
    names = [cfg[key] for key in NAMES] + [LOCK, cfg["stateFileName"] + ".tmp"]
    for name in names + [".gitignore"]:
        path = directory / name
        if path.is_symlink() or path.resolve() != path:
            raise ValueError("Redirected output file")
    rules = directory / ".gitignore"
    old = rules.read_bytes() if rules.exists() else b""
    lines = old.decode("utf-8-sig").splitlines()
    wanted = ["/" + re.sub(r"([\[\]])", r"\\\1", name) for name in names]
    missing = [line for line in wanted if line not in lines]
    if missing:
        with rules.open("ab") as stream:
            if old and not old.endswith(b"\n"):
                stream.write(b"\n")
            stream.write(("\n".join(missing) + "\n").encode("utf-8"))


@contextmanager
def locked(directory, cfg):
    """Serialize all state and note writes. OS releases the lock if a hook exits."""
    directory.mkdir(parents=True, exist_ok=True)
    lock = directory / LOCK
    if lock.is_symlink() or lock.resolve() != lock:
        raise ValueError("Redirected lock")
    with lock.open("a+b") as stream:
        deadline = time.monotonic() + 5
        while True:
            try:
                if os.name == "nt":
                    import msvcrt

                    stream.seek(0)
                    msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl

                    fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except (PermissionError, BlockingIOError):
                if time.monotonic() >= deadline:
                    raise TimeoutError("Memoir busy")
                time.sleep(0.025)
        ensure_private(directory, cfg)
        yield
