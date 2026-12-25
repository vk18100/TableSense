"""Compare both modes on the local demo. No server, events or saved frames."""
import json
import math
from pathlib import Path
from time import perf_counter

import cv2

from camera_agent.worker import build_pipeline


def replay(video, mapping, zoom):
    print("\nDish zoom", "ON" if zoom else "OFF", flush=True)
    try:
        pipe, target = build_pipeline(mapping)
    except FileNotFoundError as error:
        raise SystemExit("Check the model path and vision/config.yaml in the project root.") from error
    pipe.dish_zoom = zoom
    cap = cv2.VideoCapture(str(video))
    index = samples = slow = 0
    elapsed = 0.0
    try:
        fps = cap.get(cv2.CAP_PROP_FPS)
        if not cap.isOpened() or not math.isfinite(fps) or fps <= 0:
            raise SystemExit("Cannot open the demo or read its frame rate.")
        step = max(1, round(fps / target))
        while cap.grab():
            index += 1
            if index % step:
                continue
            ok, frame = cap.retrieve()
            if not ok:
                raise SystemExit(f"Could not decode frame {index}.")
            t = index / fps
            pipe.zones.set_frame_size(frame.shape[1], frame.shape[0])
            start = perf_counter()
            events = pipe.process(frame, t)
            duration = perf_counter() - start
            elapsed += duration
            samples += 1
            slow += duration > step / fps
            for event in events:
                print(f"{t:5.1f}s {event['table_id']} {event['state']} "
                      f"guests={event['people_count']}", flush=True)
    finally:
        cap.release()
    if not samples:
        raise SystemExit("No samples decoded.")
    print(f"{samples} samples through {t:.1f}s | {samples / max(elapsed, 1e-9):.2f} AI frames/s "
          f"| {slow} over {1000 * step / fps:.0f} ms")
    if zoom:
        print(f"Table crops with a dish: {pipe.zoom_hits}/{pipe.zoom_checks}")
        if not pipe.dish_zoom:
            raise SystemExit("Zoom failed. Only full-frame detection continued.")
    return samples


def main():
    video = Path("data/raw/restaurant_demo.mp4")
    if not video.is_file():
        raise SystemExit(f"Run from the TableSense root with {video} present.")
    mapping = json.loads(Path("vision/zones_restaurant_seating_v2.json").read_text())
    cv2.setNumThreads(1)
    print("Offline processing speed includes warm-up. Live preview FPS can differ.")
    baseline = replay(video, mapping, False)
    if replay(video, mapping, True) != baseline:
        raise SystemExit("Sample counts differ. Check that the video decoded fully both times.")


if __name__ == "__main__":
    main()
