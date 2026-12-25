
"""Glue: frame -> detections -> zones -> per-table state machines -> events."""

import logging

from .state import StateConfig, TableStateMachine
from .zones import Zones


class Pipeline:
    def __init__(
        self,
        detector,
        zones: Zones,
        state_cfg: StateConfig | None = None,
        t0: float = 0.0,
        *,
        dish_zoom: bool = False,
    ):
        self.detector = detector
        self.zones = zones
        self.cfg = state_cfg or StateConfig()

        self.machines = {
            tid: TableStateMachine(tid, self.cfg, now=t0)
            for tid in zones.table_ids
        }

        self.queue_count = 0
        self.last_counts: dict[str, int] = {}
        self.last_dishes: dict[str, int] = {}
        self.last_det = None
        self.dish_zoom = dish_zoom
        self._last_zoom: dict[str, float] = {}
        self._followups: dict[str, int] = {}
        self.zoom_checks = 0
        self.zoom_hits = 0

    def _ready_for_zoom(self, machine: TableStateMachine, count: int, t: float) -> bool:
        if not count or machine.state == "EATING":
            return False
        # Allow early crops for groups only when the last smoothed count agrees.
        if count >= 2 and machine.people >= 2:
            return True

        # A person briefly servicing a table can expose permanent tabletop items.
        # Wait two observation windows after seating before adding solo crop evidence.
        return (
            machine.state == "OCCUPIED"
            and machine.people > 0
            and t - machine.since >= 2 * self.cfg.window_seconds
        )

    def _next_table(self, t, people, dishes):
        eligible = []
        for key, machine in self.machines.items():
            if dishes[key] or not self._ready_for_zoom(machine, people[key], t):
                self._followups.pop(key, None)
                continue
            if int(self._last_zoom.get(key, -1)) != int(t):
                eligible.append(key)

        # A strict round robin across six tables at 3 fps gives each table only
        # one sample every two seconds. Give a hit two more chances to recur,
        # then yield to the oldest waiting table even if every crop was a hit.
        def priority(key):
            return (key not in self._followups, self._last_zoom.get(key, -1))

        return min(eligible, key=priority, default=None)

    def _check_table_crop(self, frame, t, det, people, dishes):
        key = self._next_table(t, people, dishes)
        if key is None:
            return
        self._last_zoom[key] = t
        height, width = frame.shape[:2]
        x, y, right, bottom = self.zones.crop_bounds(key, width, height)
        if right <= x or bottom <= y:
            return

        self.zoom_checks += 1
        try:
            boxes = self.detector.detect_dishes(frame[y:bottom, x:right])
        except Exception as exc:
            # A failed optional predictor should not stop normal tracking or spam retries.
            self.dish_zoom = False
            logging.getLogger(__name__).warning(
                "Dish zoom disabled for this session (%s). Full-frame detection continues.",
                type(exc).__name__,
            )
            return
        for x1, y1, x2, y2, score in boxes:
            cx, cy = x + (x1 + x2) / 2, y + (y1 + y2) / 2
            if self.zones.zone_at(cx, cy) != key:
                continue
            dishes[key] += 1
            det.dishes.append((cx, cy, score))
            det.boxes_dishes.append((x + x1, y + y1, x + x2, y + y2, None))
        remaining = self._followups.pop(key, 3)
        if dishes[key]:
            self.zoom_hits += 1
            if remaining > 1:
                self._followups[key] = remaining - 1

    def process(self, frame, t: float) -> list[dict]:
        """Process one frame and return generated table events."""

        det = self.detector.detect(frame)
        self.last_det = det

        person_points = [
            (x, y) for x, y, *_ in det.people
        ]

        dish_points = [
            (x, y) for x, y, *_ in det.dishes
        ]

        people = self.zones.count(person_points)
        dishes = self.zones.count(dish_points)

        if self.dish_zoom:
            self._check_table_crop(frame, t, det, people, dishes)

        self.last_counts = people
        self.last_dishes = dishes

        # Prefer the dedicated QUEUE zone.
        # Fall back to DOOR for older configurations and existing tests.
        if self.zones.has_queue_zone:
            self.queue_count = self.zones.count_queue(person_points)
        else:
            self.queue_count = people.get(Zones.DOOR, 0)

        events = []

        for tid, machine in self.machines.items():
            ev = machine.update(
                t,
                people.get(tid, 0),
                dishes.get(tid, 0) > 0
            )

            if ev:
                events.append(ev)

        return events

    def states(self) -> dict[str, str]:
        """Return the current state of every configured table."""
        return {
            tid: machine.state
            for tid, machine in self.machines.items()
        }
