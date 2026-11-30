"""Table state machine: noisy per-frame counts -> stable table states.

States: FREE, OCCUPIED, EATING, NEEDS_CLEARING, READY.
"""

from collections import deque
from dataclasses import dataclass, field
from statistics import median


@dataclass
class StateConfig:
    window_seconds: float = 5.0

    hold_seconds: dict = field(default_factory=lambda: {
        "OCCUPIED": 15,
        "EATING": 10,
        "NEEDS_CLEARING": 20,
        "READY": 30,
        "FREE": 20,
    })

    assume_dirty_after_guests: bool = True
    min_dirty_seconds: float = 60.0
    count_update_seconds: float = 10.0

    @classmethod
    def from_dict(cls, d: dict | None):
        d = d or {}
        base = cls()

        hold = dict(base.hold_seconds)
        hold.update(d.get("hold_seconds", {}))

        return cls(
            window_seconds=d.get("window_seconds", base.window_seconds),
            hold_seconds=hold,
            assume_dirty_after_guests=d.get(
                "assume_dirty_after_guests",
                base.assume_dirty_after_guests
            ),
            min_dirty_seconds=d.get(
                "min_dirty_seconds",
                base.min_dirty_seconds
            ),
            count_update_seconds=d.get(
                "count_update_seconds",
                base.count_update_seconds
            ),
        )


OCCUPIED_LIKE = ("OCCUPIED", "EATING")


class TableStateMachine:

    def __init__(
        self,
        table_id: str,
        cfg: StateConfig | None = None,
        now: float = 0.0
    ):
        self.id = table_id
        self.cfg = cfg or StateConfig()

        self.state = "FREE"
        self.since = now

        self.samples: deque = deque()

        self._cand = None
        self._cand_since = 0.0

        self._last_people_sent = 0
        self._last_count_sent_t = -1e9

        self.people = 0
        self.dishes = False
        # Once dishes are reliably observed during a seating cycle, remember
        # that evidence while people remain seated. This tolerates brief
        # occlusion or missed dish detections.
        self._dish_seen_at: float | None = None

    def _smooth(self, t: float, people: int, dishes: bool):
        self.samples.append((t, max(0, int(people)), bool(dishes)))

        while (
            self.samples
            and t - self.samples[0][0] > self.cfg.window_seconds
        ):
            self.samples.popleft()

        self.people = max(
            0,
            int(round(median(s[1] for s in self.samples)))
        )

        self.dishes = (
            sum(1 for s in self.samples if s[2])
            / len(self.samples)
        ) >= 0.5

    def _raw(self, t: float) -> str:
        p, d, prev = self.people, self.dishes, self.state

        if p > 0:
            # A new seating cycle must first become OCCUPIED.
            if prev == "EATING":
                return "EATING"

            # Dish evidence is latched for the current visit. Start the
            # EATING confirmation only after OCCUPIED has been established.
            if prev == "OCCUPIED" and self._dish_seen_at is not None:
                eating_since = max(self.since, self._dish_seen_at)
                if t - eating_since >= self.cfg.hold_seconds.get("EATING", 10):
                    return "EATING"

            return "OCCUPIED"

        if prev in OCCUPIED_LIKE:
            return (
                "NEEDS_CLEARING"
                if (d or self.cfg.assume_dirty_after_guests)
                else "READY"
            )

        if prev == "NEEDS_CLEARING":
            if d or (t - self.since) < self.cfg.min_dirty_seconds:
                return "NEEDS_CLEARING"
            return "READY"

        if d:
            return "NEEDS_CLEARING"

        return prev

    def _event(self, state: str, conf: float = 0.9) -> dict:
        return {
            "table_id": self.id,
            "state": state,
            "people_count": self.people,
            "dishes_detected": self.dishes,
            "confidence": conf,
        }

    def update(self, t: float, people: int, dishes: bool) -> dict | None:
        self._smooth(t, people, dishes)
        raw = self._raw(t)

        # _smooth() already requires dish evidence in at least half of the
        # active window. Remember that evidence so short occlusions do not
        # continually restart the EATING hold timer.
        if (
            raw == "OCCUPIED"
            and self.people > 0
            and self.dishes
            and self._dish_seen_at is None
        ):
            self._dish_seen_at = t

        if raw == self.state:
            self._cand = None

            # Report both increases and decreases in headcount.
            if (
                self.state in OCCUPIED_LIKE
                and self.people != self._last_people_sent
                and t - self._last_count_sent_t
                >= self.cfg.count_update_seconds
            ):
                self._last_people_sent = self.people
                self._last_count_sent_t = t
                return self._event(self.state)

            return None

        if raw != self._cand:
            self._cand = raw
            self._cand_since = t

        if (
            t - self._cand_since
            >= self.cfg.hold_seconds.get(raw, 10)
        ):
            self.state = raw
            self.since = t
            self._cand = None

            # Dish evidence is visit-scoped. Clear it once the guests have
            # left and the table moves into its cleaning/ready lifecycle.
            if self.state not in OCCUPIED_LIKE:
                self._dish_seen_at = None

            self._last_people_sent = self.people
            self._last_count_sent_t = t

            return self._event(raw)

        return None
