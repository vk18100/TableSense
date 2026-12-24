"""Exercise the adapter and existing state engine without weights or external cameras."""
import json
import multiprocessing as mp
import threading
from pathlib import Path

import cv2
import numpy as np
import pytest

from camera_agent import sources, worker
from camera_agent.preview import PreviewSlot
from vision import detect
from vision.detect import Detections


def test_approved_sources_only(tmp_path):
    local = "rtsp://user:password@example.invalid/stream"
    demo = tmp_path / "data/raw/restaurant_demo.mp4"
    demo.parent.mkdir(parents=True)
    demo.touch()
    with pytest.raises(ValueError):
        sources.discover({},tmp_path)
    inputs = sources.discover({"CAMERA_RTSP_FRONT":local, "CAMERA_WEBCAM":"0", "CAMERA_DEMO":"1"}, tmp_path)
    assert set(inputs) == {"demo", "webcam_0", "rtsp_front"}
    assert inputs["rtsp_front"].address == local
    assert "password" not in repr(inputs)
    assert "example.invalid" not in json.dumps([s.public() for s in inputs.values()])
    with pytest.raises(ValueError):
        sources.discover({"CAMERA_RTSP_FRONT":"file:///etc/config"}, tmp_path)


def test_credentials_require_local_or_encrypted_transport():
    assert sources.endpoint("https://example.org/") == "wss://example.org/ws/camera-agent"
    assert sources.endpoint("http://localhost:8000") == "ws://localhost:8000/ws/camera-agent"
    for bad in ("http://remote.invalid", "https://example.org/api", "https://u:p@example.org"):
        with pytest.raises(ValueError):
            sources.endpoint(bad)


def test_demo_preset_matches_floor():
    root = Path(__file__).resolve().parents[1]
    zones = json.loads((root / "frontend/src/pages/management/demoZones.json").read_text())
    layout = json.loads((root / "backend/app/layout.json").read_text())
    assert set(zones["zones"]) == {x["id"] for x in layout["tables"]} | {"DOOR","QUEUE"}


def test_preview_slot_only_retains_the_latest_frame(monkeypatch):
    slot = PreviewSlot(mp.get_context("spawn"))
    slot.put(b"first")
    slot.put(b"second")
    assert slot.take() == b"second"
    assert slot.take() is None
    slot.put(b"stale")
    slot.timestamp.value -= 2
    assert slot.take() is None


@pytest.mark.parametrize("enabled", [False, True])
def test_capture_uses_existing_pipeline_and_privacy_gate(monkeypatch, tmp_path, enabled):
    monkeypatch.chdir(tmp_path)
    Path("vision").mkdir()
    Path("test.pt").touch()
    Path("vision/config.yaml").write_text(
        "detector: {model: test.pt}\nstate: {hold_seconds: {OCCUPIED: 0}}\nprocess_fps: 12\n")
    unblock = threading.Event()
    monkeypatch.setenv("CAMERA_FAST", "1" if enabled else "0")

    class Detector:
        def __init__(self, **options):
            assert options.get("imgsz", 960) == (640 if enabled else 960)

        def detect(self, frame):
            # The detector cannot finish until the third preview has been encoded.
            if enabled:
                assert unblock.wait(3)
            return Detections(people=[(20,20,1,0.9),(80,80,2,0.9)])

    class Video:
        def __init__(self, *args):
            self.left=5

        def isOpened(self):
            return True

        def get(self, _):
            return 10

        def read(self):
            self.left -= 1
            return self.left >= 0, np.full((100,100,3), self.left + 1, np.uint8)

        def release(self):
            pass

    monkeypatch.setattr(detect, "YoloDetector", Detector)
    monkeypatch.setattr(cv2,"VideoCapture",Video)
    source = sources.Source("demo","Demo","video","test.mp4")
    mapping = {"frame_size":[200,200], "zones":{
        "T01":[[0,0],[100,0],[100,100],[0,100]],
        "QUEUE":[[110,110],[199,110],[199,199],[110,199]],
    }}
    reports = []
    images = []

    class Sink:
        def send(self, packet):
            reports.append(packet)

        def put(self, jpeg):
            images.append(jpeg)
            if len(images) == 3:
                unblock.set()

    watch = threading.Event()
    if enabled:
        watch.set()
    sink = Sink()
    worker.capture(source, dict(mapping=mapping, mode="detect", publish=enabled),
                   watch, sink, threading.Event(), sink)
    active = [r for r in reports if "counts" in r]
    assert active and active[-1]["counts"]["T01"] == active[-1]["queue"] == 1
    events = [event["state"] for r in active for event in r["events"]]
    assert events == (["OCCUPIED"] if enabled else [])
    if enabled:
        assert len(set(images)) >= 3 and len(images) > len(active)
        assert all(img.startswith(b"\xff\xd8") for img in images)
    else:
        assert not images
    assert reports[-1]["status"] == "ended"
