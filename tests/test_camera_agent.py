"""Exercise the adapter and existing state engine without weights or external cameras."""
import json
import threading
from pathlib import Path

import cv2
import numpy as np
import pytest

from camera_agent import sources, worker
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


def test_capture_uses_existing_pipeline_and_privacy_gate(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    Path("vision").mkdir()
    Path("test.pt").touch()
    Path("vision/config.yaml").write_text(
        "detector: {model: test.pt}\nstate: {hold_seconds: {OCCUPIED: 0}}\nprocess_fps: 12\n")
    class Detector:
        def __init__(self, **options):
            pass

        def detect(self, frame):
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
            return self.left >= 0, np.zeros((100,100,3),np.uint8)

        def release(self):
            pass

    monkeypatch.setattr(detect, "YoloDetector", Detector)
    monkeypatch.setattr(cv2,"VideoCapture",Video)
    source = sources.Source("demo","Demo","video","test.mp4")
    mapping = {"frame_size":[200,200], "zones":{
        "T01":[[0,0],[100,0],[100,100],[0,100]],
        "QUEUE":[[110,110],[199,110],[199,199],[110,199]],
    }}
    for enabled in (False, True):
        reports = []
        class Sink:
            def send(self, packet):
                reports.append(packet)
        watch = threading.Event()
        if enabled:
            watch.set()
        worker.capture(source, dict(mapping=mapping,mode="detect",publish=enabled), watch, Sink(), threading.Event())
        active = [r for r in reports if r["status"] == "detecting"]
        assert len(active) == 5 and active[-1]["counts"]["T01"] == active[-1]["queue"] == 1
        events = [event["state"] for r in active for event in r["events"]]
        assert events == (["OCCUPIED"] if enabled else [])
        assert all(bool(r.get("jpeg")) == enabled for r in active)
        assert reports[-1]["status"] == "ended"
