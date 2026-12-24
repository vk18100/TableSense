"""Run from the TableSense root with python -m camera_agent."""
import base64
import json
import multiprocessing as mp
import os
import time

from websockets.sync.client import connect
from tsenv import load
from .sources import ROOT, discover, endpoint
from .preview import PreviewSlot
from .worker import capture


class Runner:
    def __init__(self, sources, allow_publish, local_demo=False):
        self.sources = sources
        self.allow_publish = allow_publish
        self.local_demo = local_demo
        self.revision = None
        self.process = self.receiver = None
        self.report = {"status": "idle"}

    def close(self):
        if self.process is not None:
            self.stop.set()
            self.process.join(0.5)
            if self.process.is_alive():
                self.process.terminate()
                self.process.join(1)
            if self.process.is_alive():
                self.process.kill()
                self.process.join()
            self.receiver.close()
            self.process.close()
            self.process = None

    def update(self, cmd):
        if self.revision != cmd["revision"]:
            self.close()
            self.revision = cmd["revision"]
            self.report = {"status": "idle"}
            if cmd["mode"] in ("preview", "detect"):
                source = self.sources[cmd["source"]]
                if cmd["publish"] and (not self.allow_publish or
                                      (source.kind == "video" and not self.local_demo)):
                    raise ValueError("Publishing disabled locally")
                ctx = mp.get_context("spawn")
                self.stop, self.watch = ctx.Event(), ctx.Event()
                self.frames = PreviewSlot(ctx)
                self.receiver, sender = ctx.Pipe(duplex=False)
                self.process = ctx.Process(target=capture, daemon=True,
                    args=(source, cmd, self.watch, sender, self.stop, self.frames))
                self.process.start()
                sender.close()
                self.report = {"status": "opening"}
                self.updated = time.monotonic()

        outgoing = {"revision": self.revision}
        if self.process is None:
            return {**outgoing, **self.report}

        self.watch.set() if cmd["watch"] else self.watch.clear()
        events = []
        try:
            while self.receiver.poll():
                record = self.receiver.recv()
                self.updated = time.monotonic()
                self.report = record
                events.extend(record.pop("events", []))
                if events:
                    break
        except EOFError:
            if self.report["status"] not in ("ended", "camera_error", "model_error", "pipeline_error"):
                self.report = {"status": "camera_error"}
            self.close()

        if self.process and self.frames.ready.is_set():
            jpeg = self.frames.take()
            if cmd["watch"] and jpeg and self.report["status"] in ("preview", "detecting"):
                outgoing["jpeg"] = base64.b64encode(jpeg).decode("ascii")

        age = time.monotonic() - self.updated
        if self.process and age > (120 if self.report["status"] == "loading" else 30):
            self.close()
            self.report = {"status": "camera_error"}
        elif age > 6 and self.report["status"] in ("preview", "detecting"):
            if "jpeg" in outgoing:
                return {**outgoing, "status": self.report["status"]}
            return {"revision": self.revision, "status": "retrying"}
        return {**outgoing, **self.report, "events": events}


def main():
    os.chdir(ROOT)
    sandbox = os.getenv("CAMERA_LOCAL_DEMO") == "1"
    if not sandbox:
        load(ROOT / ".env.cameras")
    try:
        url = endpoint(os.getenv("CAMERA_SERVER_URL", "http://127.0.0.1:8000"))
        sources = discover(os.environ)
        key = os.getenv("CAMERA_AGENT_KEY", "").strip()
        if len(key) < 32 or not key.isascii() or not key.isprintable():
            raise ValueError("Set CAMERA_AGENT_KEY on this PC and in the API environment.")
    except ValueError:
        raise SystemExit("Check your server, agent key and local camera sources in .env.cameras. See docs/cameras.md.")
    can_publish = os.getenv("CAMERA_ALLOW_PUBLISH") == "1"
    hello = dict(sources=[src.public() for src in sources.values()], can_publish=can_publish)
    agent = Runner(sources, can_publish, sandbox and url.startswith("ws://"))
    while True:
        try:
            with connect(url, additional_headers={"Authorization": "Bearer " + key},
                         compression=None, max_size=256000, open_timeout=10, close_timeout=2) as ws:
                ws.send(json.dumps(hello))
                print("Connected. Waiting for manager controls.", flush=True)
                while True:
                    command = json.loads(ws.recv(timeout=15))
                    ws.send(json.dumps(agent.update(command)))
                    if agent.process and command["watch"]:
                        agent.frames.ready.wait(0.12)
                    else:
                        time.sleep(0.2 if agent.process else 0.6)
        except KeyboardInterrupt:
            return
        except Exception as exc:
            print(f"Disconnected ({type(exc).__name__}). Check server, agent key and connection. Retrying in 5s.", flush=True)
        finally:
            agent.close()
            agent.revision = None
        time.sleep(5)


if __name__ == "__main__":
    mp.freeze_support()
    main()
