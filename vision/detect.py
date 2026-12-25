"""YOLO detection + ByteTrack (built into ultralytics). Heavy imports are lazy so the rest of the code is testable."""
from dataclasses import dataclass, field

DISH_NAMES = {"cup", "bowl", "bottle", "wine glass", "fork", "knife", "spoon", "plate", "glass", "dish", "mug"}
PERSON_NAMES = {"person", "people", "customer"}


@dataclass
class Detections:
    people: list = field(default_factory=list)   # [(x, y, track_id, conf)]
    dishes: list = field(default_factory=list)   # [(x, y, conf)]
    boxes_people: list = field(default_factory=list)   # [(x1,y1,x2,y2,id)] for drawing
    boxes_dishes: list = field(default_factory=list)


class YoloDetector:
    def __init__(self, model="yolo11s.pt", person_conf=0.35, dish_conf=0.25, imgsz=960,
                 person_anchor="bottom", device=None, **_):
        from ultralytics import YOLO       # pip install ultralytics
        self.model = YOLO(model)
        self._weights = model
        self._crop_model = None
        self.person_conf, self.dish_conf, self.imgsz, self.anchor, self.device = person_conf, dish_conf, imgsz, person_anchor, device
        names = self.model.names
        self.person_ids = [i for i, n in names.items() if n.lower() in PERSON_NAMES]
        self.dish_ids = [i for i, n in names.items() if n.lower() in DISH_NAMES]
        self.names = names

    def detect_dishes(self, crop) -> list[tuple]:
        """Return dish boxes and scores in crop pixels, without touching ByteTrack."""
        if not self.dish_ids:
            return []
        if self._crop_model is None:
            # track(persist=True) attaches callbacks to the full-frame predictor.
            from ultralytics import YOLO
            self._crop_model = YOLO(self._weights)
        result = self._crop_model.predict(
            crop, imgsz=min(640, self.imgsz), classes=self.dish_ids,
            conf=self.dish_conf, device=self.device, verbose=False,
        )[0]
        if result.boxes is None:
            return []
        return [
            (x1, y1, x2, y2, score)
            for x1, y1, x2, y2, score, label in result.boxes.data.tolist()
            if int(label) in self.dish_ids and score >= self.dish_conf
        ]

    def detect(self, frame) -> Detections:
        r = self.model.track(frame, persist=True, tracker="bytetrack.yaml", conf=min(self.person_conf, self.dish_conf),
                             imgsz=self.imgsz, classes=self.person_ids + self.dish_ids, device=self.device, verbose=False)[0]
        out = Detections()
        if r.boxes is None:
            return out
        ids = r.boxes.id.int().tolist() if r.boxes.id is not None else [None] * len(r.boxes)
        for (x1, y1, x2, y2), c, cls, tid in zip(r.boxes.xyxy.tolist(), r.boxes.conf.tolist(), r.boxes.cls.int().tolist(), ids):
            if cls in self.person_ids and c >= self.person_conf:
                y = y2 if self.anchor == "bottom" else (y1 + y2) / 2
                out.people.append(((x1 + x2) / 2, y, tid, c))
                out.boxes_people.append((x1, y1, x2, y2, tid))
            elif cls in self.dish_ids and c >= self.dish_conf:
                out.dishes.append(((x1 + x2) / 2, (y1 + y2) / 2, c))
                out.boxes_dishes.append((x1, y1, x2, y2, None))
        return out
