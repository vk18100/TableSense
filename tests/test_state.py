import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from vision.pipeline import Pipeline
from vision.state import StateConfig, TableStateMachine
from vision.zones import Zones


def run(m, seconds, people, dishes=False, t0=0.0, dt=1.0):
    evs, t = [], t0
    while t < t0 + seconds:
        e = m.update(t, people, dishes)
        if e:
            evs.append((t, e["state"]))
        t += dt
    return evs, t


def test_short_blip_does_not_change_state():
    m = TableStateMachine("T1")
    evs, t = run(m, 8, people=2)          # < 15 s hold
    assert evs == [] and m.state == "FREE"


def test_free_to_occupied_after_hold():
    m = TableStateMachine("T1")
    evs, _ = run(m, 30, people=2)
    assert [s for _, s in evs] == ["OCCUPIED"]
    assert 14 <= evs[0][0] <= 17


def test_flicker_is_smoothed():
    m = TableStateMachine("T1")
    t, states = 0.0, []
    for i in range(60):
        people = 2 if i % 4 else 0        # mostly present, occasional missed detection
        e = m.update(t, people, False)
        if e:
            states.append(e["state"])
        t += 1
    assert states == ["OCCUPIED"]


def test_full_cycle_with_dishes():
    m = TableStateMachine("T1")
    seq = []
    e, t = run(m, 20, 3); seq += e
    e, t = run(m, 30, 3, dishes=True, t0=t); seq += e
    e, t = run(m, 40, 0, dishes=True, t0=t); seq += e          # guests leave, dishes remain
    e, t = run(m, 120, 0, dishes=False, t0=t); seq += e        # staff cleared
    # Same-state events may carry headcount updates; assert only transitions.
    transitions = [
        state for i, (_, state) in enumerate(seq)
        if i == 0 or state != seq[i - 1][1]
    ]
    assert transitions == ["OCCUPIED", "EATING", "NEEDS_CLEARING", "READY"]


def test_eating_is_sticky_when_dishes_hidden():
    m = TableStateMachine("T1")
    run(m, 20, 2); run(m, 30, 2, True, t0=20)
    evs, _ = run(m, 40, 2, False, t0=50)             # plates hidden behind people
    assert evs == [] and m.state == "EATING"


def test_min_dirty_time_even_without_dishes_seen():
    m = TableStateMachine("T1")
    _, t = run(m, 20, 2)
    evs, t = run(m, 170, 0, False, t0=t)
    states = [s for _, s in evs]
    assert states == ["NEEDS_CLEARING", "READY"]
    assert evs[1][0] - evs[0][0] >= 60              # not READY before min_dirty_seconds


def test_headcount_update_event():
    m = TableStateMachine("T1")
    _, t = run(m, 20, 2)
    evs, _ = run(m, 30, 4, t0=t)
    assert any(s == "OCCUPIED" for _, s in evs)      # re-sent with more people (same state)

def test_headcount_decrease_event():
    m = TableStateMachine("T1")
    _, t = run(m, 20, 4)
    evs, _ = run(m, 30, 2, t0=t)
    assert any(s == "OCCUPIED" for _, s in evs)
    assert m.people == 2


def test_config_from_dict():
    c = StateConfig.from_dict({"hold_seconds": {"OCCUPIED": 3}, "window_seconds": 2})
    assert c.hold_seconds["OCCUPIED"] == 3 and c.hold_seconds["READY"] == 30 and c.window_seconds == 2


# ---------- zones + pipeline with a scripted fake detector ----------
class FakeDet:
    def __init__(self, script):
        self.script, self.i = script, 0

    def detect(self, frame):
        from vision.detect import Detections
        people, dishes = self.script(self.i)
        self.i += 1
        return Detections(people=[(x, y, k, 0.9) for k, (x, y) in enumerate(people)],
                          dishes=[(x, y, 0.9) for x, y in dishes])


ZONES = Zones({"T01": [[0, 0], [100, 0], [100, 100], [0, 100]],
               "T02": [[200, 0], [300, 0], [300, 100], [200, 100]],
               "DOOR": [[0, 300], [100, 300], [100, 400], [0, 400]]})


def test_zones_count_and_rescale():
    c = ZONES.count([(50, 50), (60, 60), (250, 50), (500, 500), (50, 350)])
    assert c == {"T01": 2, "T02": 1, "DOOR": 1}
    z = Zones({"T01": [[0, 0], [100, 0], [100, 100], [0, 100]]}, frame_size=(100, 100))
    z.set_frame_size(200, 200)
    assert z.count([(150, 150)]) == {"T01": 1}


def test_pipeline_end_to_end():
    def script(i):               # one frame = 1 s
        if i < 40:
            return [(50, 50), (60, 60)], []                    # T01 occupied
        if i < 80:
            return [(50, 50), (60, 60)], [(55, 55)]            # eating
        if i < 140:
            return [(50, 350)], [(55, 55)]                     # guests gone, one person waiting at door
        return [], []
    pipe = Pipeline(FakeDet(script), ZONES)
    out = []
    for i in range(220):
        for ev in pipe.process(None, float(i)):
            out.append((ev["table_id"], ev["state"]))
    t1 = [s for tid, s in out if tid == "T01"]
    # Headcount changes can emit repeated EATING events without a state change.
    transitions = [
        state for i, state in enumerate(t1)
        if i == 0 or state != t1[i - 1]
    ]
    assert transitions == ["OCCUPIED", "EATING", "NEEDS_CLEARING", "READY"]
    assert [s for tid, s in out if tid == "T02"] == []
    pipe2 = Pipeline(FakeDet(lambda i: ([(50, 350)], [])), ZONES)
    pipe2.process(None, 0.0)
    assert pipe2.queue_count == 1
