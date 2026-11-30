import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from vision.state import TableStateMachine


def feed(machine, start, count, people, dishes):
    events = []
    for t in range(start, start + count):
        event = machine.update(float(t), people, dishes)
        if event:
            events.append((t, event["state"]))
    return events


def test_confirmed_dish_evidence_survives_temporary_occlusion():
    machine = TableStateMachine("T04")

    # Establish a new occupied visit.
    occupied = feed(machine, 0, 20, people=2, dishes=False)
    assert ("OCCUPIED" in [state for _, state in occupied])

    # Dish detection is confirmed in the smoothing window once.
    feed(machine, 20, 7, people=2, dishes=True)

    # The dish is then occluded/missed, but people remain seated.
    later = feed(machine, 27, 20, people=2, dishes=False)

    transitions = [
        state for i, (_, state) in enumerate(occupied + later)
        if i == 0 or state != (occupied + later)[i - 1][1]
    ]
    assert transitions == ["OCCUPIED", "EATING"]
    assert machine.state == "EATING"


def test_dish_evidence_resets_after_guests_leave():
    machine = TableStateMachine("T01")
    feed(machine, 0, 20, people=2, dishes=False)
    feed(machine, 20, 7, people=2, dishes=True)
    feed(machine, 27, 20, people=2, dishes=False)
    assert machine.state == "EATING"

    # Guests leave; the table enters cleaning. A later visit must not inherit
    # dish evidence from the previous visit.
    feed(machine, 47, 30, people=0, dishes=True)
    assert machine.state == "NEEDS_CLEARING"

    feed(machine, 77, 100, people=0, dishes=False)
    assert machine.state == "READY"

    feed(machine, 177, 20, people=2, dishes=False)
    assert machine.state == "OCCUPIED"
    assert machine._dish_seen_at is None
