"""Offline checks for the optional table crop. No real weights or footage required."""
import json
from pathlib import Path
import sys
from types import SimpleNamespace

import numpy as np
import pytest
import yaml

from camera_agent.worker import build_pipeline
from vision.detect import Detections, YoloDetector
from vision.pipeline import Pipeline
from vision.state import StateConfig
from vision.zones import Zones


ROOT = Path(__file__).resolve().parents[1]
PRESET = ROOT / "vision/zones_restaurant_seating_v2.json"
FRAME = np.zeros((720, 1280, 3), dtype=np.uint8)
GUEST = (200, 500, 1, 0.9)
PAIR = [GUEST, (250, 500, 2, 0.9)]
CUP = (185, 180, 215, 220, 0.32)  # T03 crop starts at (0, 300).


class Detector:
    def __init__(self):
        self.people = []
        self.dishes = []
        self.crops = []
        self.boxes = []

    def detect(self, frame):
        return Detections(people=list(self.people), dishes=list(self.dishes))

    def detect_dishes(self, crop):
        self.crops.append(crop.shape)
        return self.boxes


def replay_solo(*, zoom, stay=False, full_frame=False, duplicate=False):
    """Simulate the short T06 visit with a dish-like object visible from 6s."""
    cfg = yaml.safe_load((ROOT / "vision/config.yaml").read_text())
    detector = Detector()
    pipe = Pipeline(detector, Zones.load(PRESET), StateConfig.from_dict(cfg["state"]),
                    dish_zoom=zoom)
    left, top, *_ = pipe.zones.crop_bounds("T06", 1280, 720)
    x, y = 380 - left, 265 - top
    events = []
    for i in range(1, 91):
        detector.people = [(370, 240, 1, .9)] if i >= 4 and (stay or i <= 37) else []
        if duplicate and i == 18:
            detector.people.append((375, 245, 2, .8))
        if i >= 18:
            if full_frame:
                detector.dishes = [(380, 265, .8)]
            else:
                detector.boxes = [(x-4, y-4, x+4, y+4, .8)]
        for event in pipe.process(FRAME, i / 3):
            events.append((round(i / 3, 1), event["state"]))
    return events, pipe.zoom_checks


@pytest.mark.parametrize("duplicate", [False, True])
def test_brief_solo_service_visit_cannot_gain_a_meal_from_zoom(duplicate):
    baseline = replay_solo(zoom=False, duplicate=duplicate)
    assert baseline == ([(7.3, "OCCUPIED"), (16.0, "FREE")], 0)
    assert replay_solo(zoom=True, duplicate=duplicate) == baseline


def test_solo_diner_can_still_benefit_from_zoom():
    events, checks = replay_solo(zoom=True, stay=True)
    assert [state for _, state in events] == ["OCCUPIED", "EATING"]
    assert checks > 0


def test_solo_full_frame_detections_keep_the_original_timing():
    baseline = replay_solo(zoom=False, stay=True, full_frame=True)
    assert baseline[0][-1][1] == "EATING"
    assert replay_solo(zoom=True, stay=True, full_frame=True) == baseline


def test_zoom_is_opt_in_and_ignores_empty_tables_queue_and_existing_dishes():
    detector = Detector()
    detector.people = PAIR
    pipe = Pipeline(detector, Zones.load(PRESET))
    pipe.process(FRAME, 0)
    pipe.process(FRAME, .5)
    pipe.dish_zoom = True
    detector.people = [(916, 249, 2, .9)]
    pipe.process(FRAME, 1)
    assert pipe.queue_count == 1
    detector.people.extend(PAIR)
    detector.dishes = [(200, 500, .5)]
    pipe.process(FRAME, 2)
    assert pipe.last_dishes["T03"] == 1
    assert not detector.crops


@pytest.mark.parametrize("preset", [PRESET, ROOT / "frontend/src/pages/management/demoZones.json"])
def test_zoom_restores_coordinates_and_ignores_neighbours(preset):
    detector = Detector()
    detector.people = [*PAIR, (916, 249, 3, .9)]
    detector.boxes = [CUP, (420, 220, 440, 240, .99)]  # Inside the crop but on T02.
    pipe = Pipeline(detector, Zones.load(preset), dish_zoom=True)
    pipe.process(FRAME, 0)
    pipe.process(FRAME, 1)
    assert detector.crops == [(420, 500, 3)]
    assert pipe.last_counts["T03"] == 2 and pipe.queue_count == 1
    assert pipe.last_det.people == detector.people
    assert pipe.last_det.dishes == [(200, 500, .32)]
    assert pipe.last_det.boxes_dishes == [(185, 480, 215, 520, None)]
    assert pipe.last_dishes["T03"] == 1 and not pipe.last_dishes["T02"]
    assert pipe.zoom_hits == pipe.zoom_checks == 1


def test_scaled_zones_and_overlaps_use_the_same_assignment_as_full_frame():
    zones = Zones({"A": [(0, 0), (60, 0), (60, 60), (0, 60)],
                   "B": [(40, 0), (100, 0), (100, 60), (40, 60)]}, (100, 60))
    zones.set_frame_size(200, 120)
    detector = Detector()
    detector.people = [(165, 50, 3, .9), (175, 50, 4, .9)]
    left, top, right, bottom = zones.crop_bounds("B", 200, 120)
    assert right == 200 and top == 0 and bottom == 120
    detector.boxes = [(x-left-5, 45, x-left+5, 55, .6) for x in (100, 170)]
    pipe = Pipeline(detector, zones, dish_zoom=True)
    pipe.process(FRAME[:120, :200], 0)
    pipe.process(FRAME[:120, :200], 1)
    assert pipe.last_det.dishes == [(170, 50, .6)]
    assert pipe.last_dishes == {"A": 0, "B": 1}


def test_limit_to_one_crop_per_frame_and_rotate_between_eligible_tables():
    detector = Detector()
    detector.people = [*PAIR, (925, 370, 3, .9), (945, 370, 4, .9)]
    pipe = Pipeline(detector, Zones.load(PRESET), dish_zoom=True)
    pipe.process(FRAME, 0)
    for i in range(6):
        pipe.process(FRAME, 1 + i / 3)
        assert len(detector.crops) == [1, 2, 2, 3, 4, 4][i]
    assert detector.crops[0] != detector.crops[1]
    assert detector.crops[:2] == detector.crops[2:]


def test_six_busy_tables_can_all_confirm_dishes_with_one_crop_per_frame():
    cfg = yaml.safe_load((ROOT / "vision/config.yaml").read_text())
    zones = Zones.load(PRESET)
    detector = Detector()
    detector.people = [(x, y, i, .9) for i, (x, y) in enumerate([
        (900, 600), (550, 550), (200, 500), (925, 370), (650, 280), (370, 240),
    ])]

    def centered_dish(crop):
        h, w = crop.shape[:2]
        return [(w / 2 - 5, h / 2 - 5, w / 2 + 5, h / 2 + 5, .8)]

    detector.detect_dishes = centered_dish
    pipe = Pipeline(detector, zones, StateConfig.from_dict(cfg["state"]), dish_zoom=True)
    for i in range(60):
        previous = pipe.zoom_checks
        pipe.process(FRAME, i / 3)
        assert pipe.zoom_checks - previous <= 1
    assert set(pipe.states().values()) == {"EATING"}


@pytest.mark.parametrize("enabled,expected", [(False, "OCCUPIED"), (True, "EATING")])
def test_intermittent_cup_scores_during_seating(enabled, expected):
    # Replay sparse object scores against simulated counts, not a claim about real video.
    cfg = yaml.safe_load((ROOT / "vision/config.yaml").read_text())
    detector = Detector()
    pipe = Pipeline(detector, Zones.load(PRESET), StateConfig.from_dict(cfg["state"]),
                    dish_zoom=enabled)
    scores = {38: .32, 39: .26, 40: .30, 41: .26, 42: .32, 43: .28}
    events = []
    for i in range(1, 131):
        t = i / 3
        detector.people = [GUEST] * 4 if i >= 98 else []
        detector.dishes = [(430, 530, .8)]  # A persistent object at empty T02.
        detector.boxes = [(*CUP[:4], scores[t])] if t in scores else []
        for event in pipe.process(FRAME, t):
            events.append((t, event["table_id"], event["state"]))
    assert events[0] == (39, "T03", "OCCUPIED")
    assert events[-1] == (43 if enabled else 39, "T03", expected)
    assert pipe.states()["T02"] == "FREE"
    checks = pipe.zoom_checks
    if enabled:
        pipe.process(FRAME, 44)
        assert pipe.zoom_checks == checks


def test_failed_crop_does_not_break_full_frame_or_retry(caplog):
    detector = Detector()
    detector.people = PAIR

    def broken(crop):
        raise RuntimeError("private details")

    detector.detect_dishes = broken
    pipe = Pipeline(detector, Zones.load(PRESET), dish_zoom=True)
    for i in range(20):
        pipe.process(FRAME, i)
    assert pipe.zoom_checks == 1 and not pipe.dish_zoom
    assert pipe.states()["T03"] == "OCCUPIED"
    assert "zoom disabled" in caplog.text and "private details" not in caplog.text


def test_crop_model_is_lazy_isolated_and_keeps_the_configured_threshold(monkeypatch):
    models = []

    class Model:
        names = {0: "person", 1: "cup"}

        def __init__(self, weights):
            assert weights == "local.pt"
            models.append(self)

        def track(self, frame, **options):
            assert self is models[0] and options["persist"]
            return [SimpleNamespace(boxes=None)]

        def predict(self, frame, **options):
            assert self is models[1]
            assert options["imgsz"] == 640 and options["device"] == "cpu"
            assert options["classes"] == [1] and options["conf"] == .3
            boxes = np.array([[1, 2, 3, 4, .4, 1], [1, 2, 3, 4, .29, 1], [1, 2, 3, 4, .8, 0]])
            return [SimpleNamespace(boxes=SimpleNamespace(data=boxes))]

    monkeypatch.setitem(sys.modules, "ultralytics", SimpleNamespace(YOLO=Model))
    detector = YoloDetector("local.pt", dish_conf=.3, device="cpu")
    detector.detect(FRAME)
    assert len(models) == 1
    for _ in range(2):
        assert detector.detect_dishes(FRAME) == [(1, 2, 3, 4, .4)]
        detector.detect(FRAME)
    assert len(models) == 2


@pytest.mark.parametrize("setting,enabled", [(None, False), ("0", False), ("1", True)])
def test_camera_agent_option(tmp_path, monkeypatch, setting, enabled):
    monkeypatch.chdir(tmp_path)
    (tmp_path / "vision").mkdir()
    (tmp_path / "test.pt").touch()
    (tmp_path / "vision/config.yaml").write_text("detector: {model: test.pt}\n")
    monkeypatch.setattr("vision.detect.YoloDetector", lambda **kwargs: Detector())
    monkeypatch.delenv("CAMERA_DISH_ZOOM", raising=False)
    if setting is not None:
        monkeypatch.setenv("CAMERA_DISH_ZOOM", setting)
    pipe, rate = build_pipeline(json.loads(PRESET.read_text()))
    assert pipe.dish_zoom is enabled and rate == 3
