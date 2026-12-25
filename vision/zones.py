
"""Table and queue zones: polygons drawn on the camera image."""

import json
from pathlib import Path

from shapely.geometry import Point, Polygon


class Zones:
    DOOR = "DOOR"
    QUEUE = "QUEUE"

    def __init__(
        self,
        polygons: dict[str, list],
        frame_size: tuple[int, int] | None = None
    ):
        self.raw = polygons
        self.frame_size = frame_size
        self._scale = (1.0, 1.0)
        self._polys: dict[str, Polygon] = {}
        self._build()

    @classmethod
    def load(cls, path: str | Path):
        d = json.loads(Path(path).read_text(encoding="utf-8"))
        fs = tuple(d["frame_size"]) if d.get("frame_size") else None
        return cls(d["zones"], fs)

    def set_frame_size(self, w: int, h: int):
        """Rescale zones when video resolution differs from calibration."""
        if self.frame_size and (w, h) != tuple(self.frame_size):
            self._scale = (
                w / self.frame_size[0],
                h / self.frame_size[1]
            )
            self._build()

    def _build(self):
        sx, sy = self._scale
        self._polys = {}

        for name, points in self.raw.items():
            if len(points) >= 3:
                polygon = Polygon([
                    (x * sx, y * sy)
                    for x, y in points
                ])

                if not polygon.is_valid:
                    polygon = polygon.buffer(0)

                if not polygon.is_empty:
                    self._polys[name] = polygon

    @property
    def table_ids(self) -> list[str]:
        """Return table IDs, excluding special zones."""
        return sorted(
            name for name in self._polys
            if name not in {self.DOOR, self.QUEUE}
        )

    def crop_bounds(self, name: str, width: int, height: int) -> tuple[int, int, int, int]:
        """Give a table some context while keeping the crop inside the current frame."""
        left, top, right, bottom = self._polys[name].bounds
        pad = max(right - left, bottom - top) * 0.1
        # Snap large crops to a coarse grid so tiny mapping edits keep a stable view.
        step = max(1, int(pad / 4))

        def snap(value):
            return round(value / step) * step

        return (
            max(0, snap(left - pad)), max(0, snap(top - pad)),
            min(width, snap(right + pad)), min(height, snap(bottom + pad)),
        )

    def zone_at(self, x: float, y: float) -> str | None:
        point = Point(x, y)
        return next((key for key, poly in self._polys.items() if poly.covers(point)), None)

    def count(self, points: list[tuple[float, float]]) -> dict[str, int]:
        """Count points inside zones. Each point is assigned to one zone."""
        out = {name: 0 for name in self._polys}

        for x, y in points:
            name = self.zone_at(x, y)
            if name is not None:
                out[name] += 1

        return out

    def count_queue(self, points: list[tuple[float, float]]) -> int:
        """Count detected people inside the dedicated QUEUE polygon."""
        queue_polygon = self._polys.get(self.QUEUE)

        if queue_polygon is None:
            return 0

        return sum(
            1
            for x, y in points
            if queue_polygon.covers(Point(x, y))
        )

    @property
    def has_queue_zone(self) -> bool:
        """Check whether a queue polygon is configured."""
        return self.QUEUE in self._polys
