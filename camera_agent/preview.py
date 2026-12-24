"""Bounded preview transport and thumbnail annotations for the manager dashboard."""
import time

PREVIEW_FPS = 15
MAX_JPEG = 260000


class PreviewSlot:
    """One shared frame. A slow connection can skip pictures but never table events."""

    def __init__(self, ctx):
        self.ready = ctx.Event()
        self.buffer = ctx.RawArray("B", MAX_JPEG)
        self.size = ctx.Value("i", 0)
        self.timestamp = ctx.RawValue("d", 0)

    def put(self, jpeg):
        with self.size.get_lock():
            memoryview(self.buffer).cast("B")[:len(jpeg)] = jpeg
            self.size.value = len(jpeg)
            self.timestamp.value = time.monotonic()
            self.ready.set()

    def take(self):
        with self.size.get_lock():
            size = self.size.value
            self.size.value = 0
            self.ready.clear()
            if size and time.monotonic() - self.timestamp.value < 1:
                return bytes(memoryview(self.buffer)[:size])
        return None


def preview_size(frame):
    h, w = frame.shape[:2]
    ratio = min(1.0, 960 / w, 720 / h)
    return max(1, round(w * ratio)), max(1, round(h * ratio))


class Overlay:
    """Rasterize zones and labels once per analysis, outside the playback loop."""

    def __init__(self, pipeline, frame, elapsed):
        import cv2
        import numpy as np
        from vision.overlay import COLORS

        self.size = width, height = preview_size(frame)
        self.elapsed = elapsed
        self.tint = np.zeros((height, width, 3), np.uint8)
        self.mask = np.zeros((height, width), np.uint8)
        self.labels = np.zeros_like(self.tint)
        zone_w, zone_h = pipeline.zones.frame_size
        for key, points in pipeline.zones.raw.items():
            poly = np.array([(x * width / zone_w, y * height / zone_h) for x, y in points], np.int32)
            machine = pipeline.machines.get(key)
            color = COLORS.get(machine.state, (255, 255, 255)) if machine else (220, 220, 220)
            label = key
            if machine:
                label += f" {machine.state} p={pipeline.last_counts.get(key, 0)}"
            elif key == "QUEUE" or (key == "DOOR" and not pipeline.zones.has_queue_zone):
                label += f" {pipeline.queue_count}"
            cv2.fillPoly(self.tint, [poly], color)
            cv2.fillPoly(self.mask, [poly], 255)
            cv2.polylines(self.labels, [poly], True, color, 2)
            scale = min(0.5, max(0.32, width / 1900))
            (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, scale, 1)
            x = max(4, min(width - tw - 5, int(poly[:, 0].mean()) - tw // 2))
            y = max(th + 5, min(height - 5, int(poly[:, 1].min()) + th + 5))
            cv2.rectangle(self.labels, (x-3, y-th-3), (x+tw+3, y+3), (24, 24, 24), -1)
            cv2.putText(self.labels, label, (x, y), cv2.FONT_HERSHEY_SIMPLEX, scale,
                        (255, 255, 255), 1, cv2.LINE_AA)
        self.ink = cv2.cvtColor(self.labels, cv2.COLOR_BGR2GRAY)
        sx, sy = width / frame.shape[1], height / frame.shape[0]
        self.boxes = []
        det = pipeline.last_det
        for boxes, color in ((det.boxes_people, (255, 255, 255)), (det.boxes_dishes, (0, 200, 255))):
            for x, y, right, bottom, track in boxes:
                self.boxes.append(((int(x*sx), int(y*sy)), (int(right*sx), int(bottom*sy)), color, track))

    def draw(self, frame, elapsed):
        import cv2
        if elapsed - self.elapsed > 4:
            return
        cv2.copyTo(cv2.addWeighted(self.tint, 0.25, frame, 0.75, 0), self.mask, frame)
        if elapsed - self.elapsed <= 2:
            for start, end, color, track in self.boxes:
                cv2.rectangle(frame, start, end, color, 1)
                if track is not None:
                    cv2.putText(frame, f"#{track}", (start[0], start[1]-4),
                                cv2.FONT_HERSHEY_SIMPLEX, 0.4, color, 1)
        cv2.copyTo(self.labels, self.ink, frame)


def preview(frame, overlay, elapsed):
    import cv2
    size = preview_size(frame)
    if size != frame.shape[1::-1]:
        frame = cv2.resize(frame, size)
    elif overlay is not None:
        # A small input may still be in use by the detector.
        frame = frame.copy()
    if overlay is not None and overlay.size == size:
        overlay.draw(frame, elapsed)
    for quality in (65, 42, 20):
        ok, image = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, quality])
        if ok and len(image) < MAX_JPEG:
            return image.tobytes()
    return None
