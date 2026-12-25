
"""Run the TableSense vision pipeline."""

import sys
from pathlib import Path as _P

sys.path.insert(0, str(_P(__file__).resolve().parents[1]))

import tsenv
tsenv.load()

import argparse
import os
import time
from pathlib import Path

import yaml

from .pipeline import Pipeline
from .publish import Publisher
from .state import StateConfig
from .zones import Zones


def parse():
    p = argparse.ArgumentParser(description="TableSense vision pipeline")

    p.add_argument("--source", required=True)
    p.add_argument("--zones", default="vision/zones.json")
    p.add_argument("--config", default="vision/config.yaml")
    p.add_argument("--api", default=os.getenv("API_URL", "http://localhost:8000"))
    p.add_argument("--api-key", default=os.getenv("INGEST_API_KEY", ""))
    p.add_argument("--camera-id", default=None)
    p.add_argument("--model", default=None)
    p.add_argument("--show", action="store_true")
    p.add_argument("--save", default=None)
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--dish-zoom", action="store_true",
                   help="Check a cropped table when guests are visible but dishes are missing")
    p.add_argument("--fast", action="store_true")
    p.add_argument("--loop", action="store_true")
    p.add_argument("--log-events", default=None)
    p.add_argument("--max-seconds", type=float, default=None)

    return p.parse_args()


def main():
    import cv2
    from .detect import YoloDetector
    from .overlay import draw

    a = parse()

    cfg = yaml.safe_load(Path(a.config).read_text())

    cam = a.camera_id or cfg.get("camera_id", "cam1")

    dcfg = dict(cfg.get("detector", {}))

    if a.model:
        dcfg["model"] = a.model

    detector = YoloDetector(**dcfg)
    zones = Zones.load(a.zones)

    src = int(a.source) if a.source.isdigit() else a.source
    is_file = isinstance(src, str) and Path(src).exists()

    pub = Publisher(
        a.api,
        a.api_key,
        cam,
        a.dry_run,
        **{
            k: v
            for k, v in cfg.get("publish", {}).items()
            if k in ("retry", "buffer_max", "heartbeat_seconds")
        }
    )

    logf = open(a.log_events, "w", buffering=1) if a.log_events else None

    if logf:
        logf.write("time_s,table_id,state,people\n")

    target_fps = cfg.get("process_fps", 3)

    writer = None
    pipe = None
    wall0 = time.time()

    try:
        while True:
            cap = cv2.VideoCapture(src)

            if not cap.isOpened():
                print("Cannot open source, retrying in 5 seconds...")
                time.sleep(5)
                continue

            fps = cap.get(cv2.CAP_PROP_FPS) or 25
            step = max(1, round(fps / target_fps))

            w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
            h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

            zones.set_frame_size(w, h)

            if pipe is None:
                pipe = Pipeline(
                    detector,
                    zones,
                    StateConfig.from_dict(cfg.get("state")),
                    dish_zoom=a.dish_zoom,
                )

            idx = 0

            print(
                f"Running: {w}x{h} @ {fps:.1f} FPS, "
                f"analysing every {step}th frame, "
                f"tables={zones.table_ids}, "
                f"queue_zone={zones.has_queue_zone}"
            )

            while True:
                ok = cap.grab()

                if not ok:
                    break

                idx += 1

                if idx % step:
                    continue

                ok, frame = cap.retrieve()

                if not ok:
                    break

                if is_file and not a.fast:
                    t = time.time() - wall0
                    video_t = idx / fps

                    if video_t > t:
                        time.sleep(video_t - t)

                    t = video_t

                elif is_file:
                    t = idx / fps

                else:
                    t = time.time() - wall0

                epoch = wall0 + t

                # Process frame and publish table events.
                for ev in pipe.process(frame, t):
                    print(
                        f"[{t:7.1f}s] {ev['table_id']} -> "
                        f"{ev['state']} "
                        f"(people={ev['people_count']}, "
                        f"dishes={ev['dishes_detected']})"
                    )

                    pub.send_event(ev, epoch)

                    if logf:
                        logf.write(
                            f"{t:.1f},{ev['table_id']},"
                            f"{ev['state']},{ev['people_count']}\n"
                        )

                # Publish queue count to FastAPI.
                pub.heartbeat(pipe.queue_count, t)

                # Retry buffered requests.
                pub.flush()

                # Display or save annotated video.
                if a.show or a.save:
                    vis = draw(frame.copy(), pipe)

                    if a.save and writer is None:
                        writer = cv2.VideoWriter(
                            a.save,
                            cv2.VideoWriter_fourcc(*"mp4v"),
                            target_fps,
                            (w, h)
                        )

                    if writer:
                        writer.write(vis)

                    if a.show:
                        cv2.imshow("TableSense", vis)

                        if cv2.waitKey(1) & 0xFF == ord("q"):
                            return

                if a.max_seconds and t >= a.max_seconds:
                    return

            cap.release()

            if is_file and not a.loop:
                break

            time.sleep(1)

    finally:
        if writer:
            writer.release()

        if logf:
            logf.close()

        pub.flush()
        pub.close()

        if a.show:
            cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
