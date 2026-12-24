"""Resolve approved inputs on this computer. Only aliases leave the PC."""
import re
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class Source:
    key: str
    label: str
    kind: str
    address: str | int = field(repr=False)

    def public(self):
        return dict(key=self.key, label=self.label, kind=self.kind)


def discover(env, root=ROOT):
    choices = {}
    demo = root / "data/raw/restaurant_demo.mp4"
    if demo.is_file() and env.get("CAMERA_DEMO") == "1":
        choices["demo"] = Source("demo", "Restaurant demo", "video", str(demo))
    if env.get("CAMERA_WEBCAM", ""):
        device = int(env["CAMERA_WEBCAM"])
        if not 0 <= device < 100:
            raise ValueError("Check CAMERA_WEBCAM.")
        key = f"webcam_{device}"
        choices[key] = Source(key, f"Webcam {device}", "webcam", device)
    for name, value in sorted(env.items()):
        match = re.fullmatch(r"CAMERA_(RTSP|VIDEO)_([A-Z0-9_]{1,32})", name)
        if not match or not value:
            continue
        kind, alias = match[1].lower(), match[2].lower()
        label = alias.replace("_", " ").strip().title()
        if not label:
            raise ValueError("Give the camera a name.")
        if kind == "rtsp":
            url = urlsplit(value)
            if url.scheme not in ("rtsp", "rtsps") or not url.hostname:
                raise ValueError(f"Invalid camera address in {name}.")
        else:
            path = (root / value).resolve()
            if path.suffix.lower() not in (".mp4", ".avi", ".mov", ".mkv") or not path.is_file():
                raise ValueError(f"Check recording in {name}.")
            value = str(path)
        key = f"{kind}_{alias}"
        choices[key] = Source(key, label, kind, value)
    if not 1 <= len(choices) <= 32:
        raise ValueError("Enable 1 to 32 sources on this PC. See docs/cameras.md.")
    return choices


def endpoint(server):
    server = server.strip().rstrip("/")
    parsed = urlsplit(server)
    if (not parsed.hostname or parsed.path or parsed.query or parsed.fragment or
            parsed.username is not None or parsed.password is not None):
        raise ValueError("Use a server origin without a path or credentials.")
    if parsed.scheme == "https":
        return "wss://" + parsed.netloc + "/ws/camera-agent"
    if parsed.scheme == "http" and parsed.hostname in ("127.0.0.1", "localhost", "::1"):
        return "ws://" + parsed.netloc + "/ws/camera-agent"
    raise ValueError("Use HTTPS for a remote server.")
