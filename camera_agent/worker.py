"""One bounded capture process. No camera credentials in logs or on the wire."""
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import math
import os
import time
from pathlib import Path

from .preview import Overlay, PREVIEW_FPS, preview


def build_pipeline(mapping):
    import yaml
    from vision.detect import YoloDetector
    from vision.pipeline import Pipeline
    from vision.state import StateConfig
    from vision.zones import Zones

    cfg = yaml.safe_load(Path("vision/config.yaml").read_text(encoding="utf-8-sig"))
    detector = cfg["detector"]
    if os.getenv("CAMERA_FAST") == "1":
        detector["imgsz"] = min(640, detector.get("imgsz", 960))
    if not Path(detector["model"]).is_file():
        raise FileNotFoundError("Missing local model")
    zones = Zones(mapping["zones"], tuple(mapping["frame_size"]))
    pipe = Pipeline(
        YoloDetector(**detector), zones, StateConfig.from_dict(cfg.get("state")),
        dish_zoom=os.getenv("CAMERA_DISH_ZOOM") == "1",
    )
    return pipe, max(1, min(12, float(cfg.get("process_fps", 3))))


def analyze(pipeline, frame, elapsed, watching):
    """Only this thread accesses the tracker and its mutable state."""
    h, w = frame.shape[:2]
    pipeline.zones.set_frame_size(w, h)
    events = pipeline.process(frame, elapsed)
    queue = pipeline.queue_count if {"QUEUE", "DOOR"} & pipeline.zones.raw.keys() else None
    overlay = Overlay(pipeline, frame, elapsed) if watching.is_set() else None
    return events, dict(pipeline.last_counts), queue, overlay, time.monotonic()


def send_preview(frame, overlay, elapsed, watching, stop, frames):
    jpeg = preview(frame, overlay, elapsed)
    if jpeg and watching.is_set() and not stop.is_set():
        frames.put(jpeg)


def next_tick(elapsed, rate):
    # Keep the sampling clock aligned after a late frame, without catching up in bursts.
    return (math.floor(elapsed * rate + 1e-6) + 1) / rate


def play(stream, video, pipeline, rate, publish, watching, sender, stop, frames):
    import cv2
    fps = stream.get(cv2.CAP_PROP_FPS)
    if not math.isfinite(fps) or not 1 <= fps <= 240:
        fps = 25.0
    samples = deque(maxlen=6)
    pending = encoding = overlay = None
    start = time.monotonic()
    index = 0
    next_preview = next_analysis = 0.0
    heartbeat = 1.0
    status = "detecting" if pipeline else "preview"
    sender.send({"status": status})

    def finish_analysis():
        events, counts, queue, snapshot, done = pending.result()
        samples.append(done)
        measured = (len(samples) - 1) / max(0.001, done - samples[0])
        sender.send(dict(status=status, counts=counts, queue=queue,
                         events=events if publish else [], fps=round(min(rate, measured), 1)))
        return snapshot

    with (
        ThreadPoolExecutor(max_workers=1, thread_name_prefix="detection") as executor,
        ThreadPoolExecutor(max_workers=1, thread_name_prefix="preview") as encoder,
    ):
        while not stop.is_set():
            if not stream.grab():
                if pending is not None and not stop.is_set():
                    finish_analysis()
                if encoding is not None:
                    encoding.result()
                    encoding = None
                if not video:
                    return False
                if index and not pipeline and stream.set(cv2.CAP_PROP_POS_FRAMES, 0):
                    index = 0
                    next_preview = 0
                    heartbeat = 0
                    continue
                sender.send({"status": "ended" if index else "camera_error"})
                return True

            if video:
                # Keep the recording on its own clock even when inference falls behind.
                if not index:
                    start = time.monotonic()
                elapsed = index / fps
                index += 1
                delay = start + elapsed - time.monotonic()
                if delay < -1 / fps:
                    continue
                if stop.wait(max(0, delay)):
                    return True
            else:
                elapsed = time.monotonic() - start

            if pending is not None and pending.done():
                overlay = finish_analysis()
                pending = None
            if encoding is not None and encoding.done():
                encoding.result()
                encoding = None
            if not pipeline and elapsed >= heartbeat:
                sender.send({"status": status})
                heartbeat = elapsed + 1

            analyze_now = pipeline is not None and pending is None and elapsed + 1e-6 >= next_analysis
            preview_now = encoding is None and elapsed + 1e-6 >= next_preview and watching.is_set()
            if not (analyze_now or preview_now):
                continue
            # Only convert a grabbed image to BGR when a consumer can use it.
            ok, frame = stream.retrieve()
            if not ok:
                if pending is not None and not stop.is_set():
                    finish_analysis()
                if not video:
                    return False
                sender.send({"status": "camera_error"})
                return True
            if analyze_now:
                pending = executor.submit(analyze, pipeline, frame, elapsed, watching)
                next_analysis = next_tick(elapsed, rate)
            if preview_now:
                # Never queue a second image behind a slow JPEG encode or a busy slot.
                encoding = encoder.submit(send_preview, frame, overlay, elapsed, watching, stop, frames)
                next_preview = next_tick(elapsed, PREVIEW_FPS)
    return True


def capture(source, command, watching, sender, stop, frames):
    # Some FFmpeg builds print full RTSP credentials on failure.
    if source.kind == "rtsp":
        os.environ["OPENCV_LOG_LEVEL"] = "SILENT"
        with open(os.devnull, "w") as null:
            os.dup2(null.fileno(), 2)
    import cv2
    cv2.setNumThreads(1)
    pipeline = None
    rate = PREVIEW_FPS
    if command["mode"] == "detect":
        sender.send({"status": "loading"})
        try:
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
            elif source.kind == "video" and hasattr(cv2, "CAP_PROP_N_THREADS"):
                # Leave CPU time for the detector and browser on the same PC.
                stream = cv2.VideoCapture(source.address, cv2.CAP_FFMPEG, [cv2.CAP_PROP_N_THREADS, 1])
                if not stream.isOpened():
                    stream.release()
                    stream = cv2.VideoCapture(source.address)
            else:
                stream = cv2.VideoCapture(source.address)
            if not stream.isOpened():
                continue
            if play(stream, source.kind == "video", pipeline, rate, command.get("publish", False),
                    watching, sender, stop, frames):
                return
        except Exception:
            sender.send({"status": "pipeline_error" if pipeline else "camera_error"})
            return
        finally:
            if stream is not None:
                stream.release()
    sender.send({"status": "camera_error"})
