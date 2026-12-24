"""One bounded capture process. No camera credentials in logs or on the wire."""
import base64
import math
import os
import time
from pathlib import Path


def build_pipeline(mapping):
    import yaml
    from vision.detect import YoloDetector
    from vision.pipeline import Pipeline
    from vision.state import StateConfig
    from vision.zones import Zones

    cfg = yaml.safe_load(Path("vision/config.yaml").read_text(encoding="utf-8-sig"))
    detector = cfg["detector"]
    if not Path(detector["model"]).is_file():
        raise FileNotFoundError("Missing local model")
    zones = Zones(mapping["zones"], tuple(mapping["frame_size"]))
    pipe = Pipeline(YoloDetector(**detector), zones, StateConfig.from_dict(cfg.get("state")))
    return pipe, max(1, min(12, float(cfg.get("process_fps", 3))))


def preview(frame):
    import cv2
    h, w = frame.shape[:2]
    ratio = min(1.0, 960 / w, 720 / h)
    if ratio < 1:
        frame = cv2.resize(frame, (round(w * ratio), round(h * ratio)))
    for quality in (70, 42, 20):
        ok, image = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, quality])
        if ok and len(image) < 260000:
            return base64.b64encode(image).decode("ascii")
    return None


def capture(source, command, watching, sender, stop):
    # Some FFmpeg builds print full RTSP credentials on failure.
    if source.kind == "rtsp":
        os.environ["OPENCV_LOG_LEVEL"] = "SILENT"
        with open(os.devnull, "w") as null:
            os.dup2(null.fileno(), 2)
    import cv2
    pipeline = None
    rate = 4.0
    if command["mode"] == "detect":
        sender.send({"status": "loading"})
        try:
            from vision.overlay import draw
            pipeline, rate = build_pipeline(command["mapping"])
        except Exception:
            sender.send({"status": "model_error"})
            return

    for attempt in range(4):
        if stop.is_set():
            return
        if attempt:
            sender.send({"status": "retrying"})
            if stop.wait(2):
                return
        stream = None
        try:
            if source.kind == "rtsp":
                stream = cv2.VideoCapture(source.address, cv2.CAP_FFMPEG, [
                    cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 5000, cv2.CAP_PROP_READ_TIMEOUT_MSEC, 5000])
            else:
                stream = cv2.VideoCapture(source.address)
            if not stream.isOpened():
                continue
            video = source.kind == "video"
            fps = stream.get(cv2.CAP_PROP_FPS)
            if not math.isfinite(fps) or fps < 1 or fps > 240:
                fps = 25.0
            start = due = time.monotonic()
            index = 0
            previous = None
            while not stop.is_set():
                ok, frame = stream.read()
                if not ok:
                    if video:
                        if index and not pipeline and stream.set(cv2.CAP_PROP_POS_FRAMES, 0):
                            index = 0
                            start = due = time.monotonic()
                            continue
                        sender.send({"status": "ended" if index else "camera_error"})
                        return
                    break
                now = time.monotonic()
                if video:
                    elapsed = index / fps
                    index += 1
                    if start + elapsed < due:
                        continue
                    if stop.wait(max(0, start + elapsed - now)):
                        return
                    due = start + elapsed + 1 / rate - 0.00001
                else:
                    if now < due:
                        continue
                    elapsed = now - start
                    due = now + 1 / rate
                report = {"status": "preview"}
                if pipeline:
                    h, w = frame.shape[:2]
                    pipeline.zones.set_frame_size(w, h)
                    events = pipeline.process(frame, elapsed)
                    if watching.is_set():
                        frame = draw(frame, pipeline)
                    report.update(status="detecting", counts=pipeline.last_counts,
                                  events=events if command["publish"] else [],
                                  queue=pipeline.queue_count if {"QUEUE","DOOR"} & pipeline.zones.raw.keys() else None)
                tick = time.monotonic()
                report["fps"] = round(min(rate, 1 / max(0.001, tick - previous)), 1) if previous else 0
                previous = tick
                if watching.is_set():
                    report["jpeg"] = preview(frame)
                sender.send(report)
        except Exception:
            sender.send({"status": "pipeline_error" if pipeline else "camera_error"})
            return
        finally:
            if stream is not None:
                stream.release()
    sender.send({"status": "camera_error"})
