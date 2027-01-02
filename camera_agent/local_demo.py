"""Launch the real manager app with a disposable database on 127.0.0.1."""
import getpass
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
import webbrowser
from .sources import ROOT, discover


def practice_password():
    if not sys.stdin.isatty():
        raise SystemExit("Run Test Cameras in an interactive terminal.")
    while True:
        value = getpass.getpass("Choose a temporary practice password (8-128 characters, hidden): ")
        if 8 <= len(value) <= 128 and value.strip() and "\x00" not in value:
            if secrets.compare_digest(value.encode(), getpass.getpass("Confirm password: ").encode()):
                return value
        print("Passwords must match and contain 8-128 characters. Try again.")


def prepare(env, folder, port, *, manager_password=None):
    local = {k: v for k,v in env.items() if not k.startswith(("CAMERA_", "VITE_"))}
    url = f"http://127.0.0.1:{port}"
    local.update(
        AUTH_ENABLED="true", SEED_USERS="true", CAMERA_LOCAL_DEMO="1",
        CAMERA_SERVER_URL=url, CAMERA_ALLOW_PUBLISH="1",
        CAMERA_AGENT_KEY=secrets.token_hex(32), INGEST_API_KEY=secrets.token_hex(32),
        DATABASE_URL="sqlite:///" + (folder / "practice.db").as_posix(),
        JWT_SECRET=secrets.token_hex(64), MANAGER_PASSWORD=manager_password or secrets.token_urlsafe(24),
        WAITER_PASSWORD=secrets.token_urlsafe(24), APP_ORIGIN=url, CORS_ORIGINS=url,
        GOOGLE_CLIENT_ID="", GOOGLE_CLIENT_SECRET="", VAPID_PRIVATE_KEY="", VAPID_PUBLIC_KEY="",
        LAYOUT_FILE=str(ROOT / "backend/app/layout.json"), FORECAST_FILE=str(folder / "none.json"),
    )
    return local


def choose(env):
    has_demo = (ROOT / "data/raw/restaurant_demo.mp4").is_file()
    if has_demo:
        env["CAMERA_DEMO"] = "1"
    print("1. Restaurant demo MP4   2. USB webcam   3. RTSP CCTV   4. Another video")
    choice = input("Which source should the manager be allowed to open? [1] ").strip() or "1"
    if choice == "1" and not has_demo:
        choice = "4"
    if choice == "2":
        env["CAMERA_WEBCAM"] = input("Webcam number [0] ").strip() or "0"
    elif choice == "3":
        env["CAMERA_RTSP_DINING_ROOM"] = getpass.getpass("Paste your RTSP address here (hidden): ").strip()
        if not env["CAMERA_RTSP_DINING_ROOM"]:
            raise SystemExit("No address entered.")
    elif choice == "4":
        env["CAMERA_VIDEO_LOCAL_FILE"] = input("Drag your MP4 here and press Enter: ").strip().strip('"')
    elif choice != "1":
        raise SystemExit("Choose 1, 2, 3 or 4.")
    if choice != "1":
        env.pop("CAMERA_DEMO", None)
    try:
        discover(env)
    except ValueError:
        raise SystemExit("Check your source and try again.")


def main():
    os.chdir(ROOT)
    if sys.version_info < (3, 10):
        raise SystemExit("Use the TableSense Python 3.11 environment.")
    try:
        import cv2
        import websockets
        from websockets.sync.client import connect
        if not 14 <= int(websockets.__version__.split(".")[0]) < 17:
            raise ImportError()
    except ImportError:
        raise SystemExit("In your project environment run: python -m pip install -r requirements-camera.txt")
    if not (ROOT / "frontend/node_modules/vite/bin/vite.js").is_file():
        raise SystemExit("Run npm ci in the frontend folder, then try again.")
    print("Building the dashboard. Your existing .env and restaurant database stay separate.")
    for script in (["typescript/bin/tsc", "--noEmit"], ["vite/bin/vite.js", "build"]):
        subprocess.run(["node", "node_modules/" + script[0], *script[1:]], cwd=ROOT / "frontend", check=True)

    with tempfile.TemporaryDirectory(prefix="tablesense-practice-") as tmp:
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        env = prepare(os.environ, Path(tmp), port, manager_password=practice_password())
        server = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1",
             "--port", str(port), "--no-access-log", "--log-level", "warning"],
            cwd=ROOT / "backend", env=env)
        env.pop("MANAGER_PASSWORD", None)
        env.pop("WAITER_PASSWORD", None)
        agent = None
        try:
            url = env["CAMERA_SERVER_URL"]
            for _ in range(90):
                if server.poll() is not None:
                    raise SystemExit("Backend stopped. Check the message above.")
                try:
                    with urllib.request.urlopen(url + "/api/health", timeout=1):
                        break
                except OSError:
                    time.sleep(.35)
            else:
                raise SystemExit("Local server startup timed out.")
            choose(env)
            if "--dish-zoom" in sys.argv[1:]:
                env["CAMERA_DISH_ZOOM"] = "1"
                print("Dish zoom enabled. Extra table checks can reduce AI speed.")
            if "--fast" in sys.argv[1:]:
                env["CAMERA_FAST"] = "1"
                print("Fast practice mode uses up to 640 px for AI. Small objects may be missed.")
            agent = subprocess.Popen([sys.executable, "-m", "camera_agent"], cwd=ROOT, env=env)
            print("\nOpen", url + "/cameras")
            print("Temporary username: manager")
            print("Sign in with the practice password you chose for this session.")
            print("After sign-in choose Cameras > Add camera. Close this practice session with Ctrl+C.")
            print("Practice cameras, zones and events are discarded on exit.\n", flush=True)
            webbrowser.open(url + "/cameras")
            while agent.poll() is None and server.poll() is None:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
        finally:
            for process in (agent, server):
                if process and process.poll() is None:
                    process.terminate()
                    process.wait(timeout=8)


if __name__ == "__main__":
    main()
