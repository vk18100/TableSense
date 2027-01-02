# Cameras for TableSense managers

Open **Cameras** in the manager sidebar. A restaurant PC reads a locally approved recording, USB webcam or RTSP stream. When a manager watches, the PC sends reduced JPEG frames to the API. The manager dashboard streams the newest image independently of AI detection. Audio, playback history and video storage are outside this feature.

## Try it locally on Windows

Start in the existing project root. Keep your Python 3.11 environment, frontend dependencies, local model and demo video. If this is a new checkout, install the project dependencies first.

```cmd
.venv\Scripts\activate.bat
python -m pip install -r requirements-camera.txt
cd frontend
npm ci
cd ..
```

1. Double-click **Test Cameras.cmd**, or run `python -m camera_agent.local_demo`. Choose a temporary practice password when prompted. Input is hidden. Use a different password from your live account. The launcher rebuilds `frontend/dist` and starts the API on an available loopback port with a temporary SQLite database.
2. Choose **1** for `data/raw/restaurant_demo.mp4`, **2** for a local webcam, **3** for a private RTSP address or **4** for another local recording. Enter a complete, working camera address on this PC only. Use a restricted viewing account. The prompt hides the address.
3. Sign in as `manager` with your practice password. Leave the window open. Select **Cameras → Add camera → Save camera → Open preview**.
4. Choose **Map zones**. For the original restaurant demo, select **Use demo zones**. Check all six tables, DOOR and QUEUE against the paused frame and save. The preset comes from `vision/zones_restaurant_seating_v2.json` with near-duplicate closing points removed. For another view, click three or more corners per zone. Use Undo point and Clear zone to correct the outline. Import a matching TableSense JSON if you already have one.
5. Choose **Start detection → Start AI**. Check **Update the local practice floor** to exercise Live Floor and queue changes in this temporary session. The configured detector needs the trusted local weights in `vision/config.yaml` (normally `yolo11s.pt` at the project root). Preview works without weights.
6. Select **Stop** on Cameras before switching. Press Ctrl+C in the terminal to end practice. Practice profiles, zones, passwords and events are temporary. Your normal database and project .env are left alone.

## Preview and detection speed

**Preview** counts frames drawn per second in the browser. The agent targets up to 15 fps. The browser keeps the current frame visible until it finishes decoding the next one. If decoding falls behind, only the newest waiting frame is kept. **Map zones** freezes the last frame shown.

**AI** measures completed analyses per second. The existing `process_fps` setting limits analysis, and actual throughput depends on the PC. Boxes and table labels update after each analysis. Fast movement can briefly put a box behind its subject. Boxes older than two seconds disappear.

Preview encoding and detection have separate workers. The agent skips a preview if the previous JPEG is still being prepared. It keeps the original frame for detection and converts a frame only when a worker needs it. The browser updates the preview image independently of the camera controls.

To compare performance, start detection and let the model warm up. Watch both counters for 30 seconds with the tab visible. Repeat with the same recording, zones and browser settings. The offline dish zoom tool measures how quickly the detector processes samples. Use the Cameras page to measure live preview performance.

For lighter CPU use during practice, close the current session and run this from the project folder in Windows Command Prompt.

```cmd
"Test Cameras.cmd" --fast
```

This caps the detector input at 640 pixels for this session. It uses the same weights and can miss small dishes or distant guests. Run normally to use the original input size. Compare counts with your footage before relying on this mode.

The browser requests an authenticated stream under `/api/cameras/{id}/preview`. Leave response buffering off for this path. If the stream ends or stalls, the dashboard requests snapshots while reconnecting. If neither source supplies a readable image for four seconds, the browser hides the old frame. Hiding the tab or stopping the camera clears the preview immediately.

## Optional dish zoom

When small dishes are hard to see, compare the two detection modes on your PC first.
Run this in the project root with the demo recording and configured weights in place.

```cmd
.venv\Scripts\python.exe -m tools.check_dish_zoom
```

This replays the same recording twice with the six-table seating preset. It prints
table changes, processing speed and the number of analyses that took longer than
the sampling interval. It sends no events and saves no footage. Check the times
against what actually happens in the video. Cups, glasses and bottles count as
dish evidence, so drinks alone can trigger **Eating**. The speed includes model
warm-up and excludes video decoding. The live camera can skip frames on a busy PC.

Zoom is off by default. To try it in a practice session, run
`"Test Cameras.cmd" --dish-zoom` and choose **Use demo zones** for the demo.
For the standalone pipeline add `--dish-zoom` to `python -m vision.run`.
For a connected camera PC, set `CAMERA_DISH_ZOOM=1` in its local
`.env.cameras` file and restart the agent. Remove the setting and restart to turn it off.

The agent checks a table only when it sees a person, misses dishes in the full
frame and has yet to confirm **Eating**. Groups can be checked during seating
when both the latest and smoothed counts show at least two people. For a single
person the agent waits two observation windows (six seconds with the demo
settings) after **Occupied** before checking a crop. Full-frame evidence
still counts immediately. This reduces false meal alerts during brief service
visits. It cannot distinguish a staff member who stays longer from a guest.
It runs at most one crop per analysis and one per table per video second.
Busy scenes can leave fewer samples per table. The crop predictor loads a separate
copy of the same weights on first use, so allow extra memory and processing time.
People, track IDs and queue counts always come from the full frame.

## Connect the hosted manager dashboard

The API and frontend must both include this change. The PC with the camera needs the project source, weights and Python camera dependencies. A browser alone cannot run this PC agent.

1. On the restaurant PC, open the repository, activate the environment and run `python -m camera_agent.setup`. Enter the HTTPS origin of your own TableSense deployment without a path. Use the generated agent key or supply a dedicated fresh random key. Choose whether live updates are allowed and approve one source. Repeat to add other sources. The PC file `.env.cameras` is ignored by Git. Keep it private.
2. In your hosted API environment use `AUTH_ENABLED=true`, set `CAMERA_AGENT_KEY` to the same generated value, and use a separate, nonempty `INGEST_API_KEY` to protect the existing event endpoints. Update any existing event senders to use that ingest key. Keep `CAMERA_LOCAL_DEMO` unset. Do not put camera URLs, credentials or these keys into Vite variables, the README or Git. Use a durable database for saved profiles.
3. Deploy the updated frontend and API together. Keep one FastAPI process and one instance. Forward both `/ws` and `/ws/camera-agent` as WebSockets. The existing Render web service must run a single worker. The server creates the camera profile table during normal startup.
4. On the PC run `python -m camera_agent` and keep it running. For a persistent local API instead, use `http://127.0.0.1:8000` and set the matching server values in its own environment. Source aliases and credentials for the agent use the separate PC file.
5. Sign in as a manager, choose **Cameras → Add camera**, select a registered source, set a display name and save. Open the preview, map the actual tables and save. Each alias may have one saved profile. All manager accounts on this server share the restaurant's cameras. Waiter accounts have no access.
6. For a live webcam or RTSP source, stop any other publisher for those tables before opting into **Update Live Floor**. The agent needs `CAMERA_ALLOW_PUBLISH=1` and the manager must explicitly check the box. Check the current floor before switching sources. Stopping or losing the camera keeps previous table states until new events arrive. Recordings can update only the isolated practice floor under the supplied configuration.

The PC initiates the connection. Leave the camera on its private network. No inbound camera port or browser plug-in is needed. Only register cameras and footage you have permission to use. Limit who can sign in as a manager and replace any previously shared credentials before connecting real footage.

## Operation and limits

- One restaurant, one connected PC, one active source at a time. A manager can save multiple profiles. Profiles store the source alias, name, type and polygons. The API holds the most recent frame in memory for a few seconds. The PC sends preview images only while a manager is watching, with a short grace period when the tab closes.
- A preview expires about 20 seconds after the last viewer leaves. Detection keeps running until explicitly stopped, the recording ends or the agent disconnects. Reconnecting requires a new preview and manual start. There is no event replay across outages.
- The PC calls the existing YOLO detector, zone mapper and state machines. It draws overlays at preview resolution. The server accepts mapped events and uses the existing live store, visits, queue and WebSocket snapshots. Detection quality depends on the camera angle, local weights and zones. The agent does not add staff recognition.
- For an offline PC, check the API URL, matching key, authentication and whether another PC is already connected. For camera errors, verify the source locally and restart the agent after changing source settings. For model errors, check the weights and vision dependencies on the PC. To change a saved mapping, stop detection, reopen preview and edit the zones.

## Check preview rendering offline

From the project root, run this optional browser test after installing the frontend dependencies. It uses synthetic frames and a simulated API. No camera, credentials or model files are needed.

```sh
npm --prefix frontend run build
python -m pip install playwright
python -m playwright install chromium
python -m tools.check_camera_preview
```
