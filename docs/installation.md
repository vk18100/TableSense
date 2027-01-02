# TableSense — Installation and Setup Guide

This guide explains how to install, configure, run, test, and
troubleshoot TableSense in a local development environment.

## 1. System Requirements

### Software Requirements

| Software | Requirement |
|---|---|
| Python | 3.11+ |
| Node.js | 20.19+ (20.x) or 22.12+ |
| npm | Compatible with Node.js |
| Git | Installed |
| Docker Desktop | Optional |
| PostgreSQL | Optional for local development |
| VS Code | Recommended |

### Recommended Hardware

| Component | Recommended |
|---|---|
| Processor | Intel Core i5 / AMD Ryzen 5 or equivalent |
| RAM | 16 GB |
| Storage | 10 GB available |
| GPU | NVIDIA GPU recommended for vision processing |
| Camera | 1080p webcam or restaurant camera |

These hardware recommendations are guidelines, not measured
minimum requirements.

CPU-based inference is supported, although performance depends
on model size and video resolution.

## 2. Clone the Repository

```bash
git clone https://github.com/vk18100/TableSense.git
cd TableSense
```

For an existing repository:

```bash
git pull --ff-only origin main
```

Review local modifications before updating.

## 3. Python Environment Setup

Create a virtual environment from the project root.

### Windows CMD

```cmd
python -m venv .venv
.venv\Scripts\activate.bat
```

### Windows PowerShell

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

### Linux and macOS

```bash
python3 -m venv .venv
source .venv/bin/activate
```

Verify Python:

```bash
python --version
python -m pip --version
```

## 4. Install Python Dependencies

Install the backend and analytics dependencies:

```bash
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

Install computer vision dependencies:

```bash
python -m pip install -r requirements-vision.txt
```

Verify dependency compatibility:

```bash
python -m pip check
```

The vision dependencies include PyTorch and Ultralytics.
Installation size depends on the selected packages and platform.

## 5. Environment Configuration

Create a local environment configuration file.

### Windows CMD

```cmd
copy .env.example .env
```

### Linux and macOS

```bash
cp .env.example .env
```

Do not overwrite an existing configured .env file.

Open the configuration:

```bash
code .env
```

### Authentication

Configure authentication using the variables defined
in the repository's .env.example file.

```env
AUTH_ENABLED=true
JWT_SECRET=REPLACE_WITH_SECURE_SECRET
MANAGER_PASSWORD=REPLACE_WITH_STRONG_PASSWORD
WAITER_PASSWORD=REPLACE_WITH_STRONG_PASSWORD
INGEST_API_KEY=REPLACE_WITH_SECURE_API_KEY
LOCAL_UTC_OFFSET_MIN=330
```

Generate a secure random secret:

```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Generate separate values for JWT_SECRET and INGEST_API_KEY.

Never commit generated credentials to GitHub.

### Sign-in and live updates

Set `APP_ORIGIN` to the public site origin, including `https://`. Leave `CORS_ORIGINS` empty
for a single site. For a separate dashboard, list only the exact extra origins, separated
by commas. Wildcards are ignored. Use a trusted proxy that preserves the host and scheme.
The Vite dev server listens on localhost by default.

Sign-in uses a five-minute window. It allows five failed attempts per account and 60
per client address. A successful login clears that account's failure count, and
a verified password reset clears the account limit. Configure the server to trust
forwarding headers only from your reverse proxy.

For authenticated dashboards, connect to `/ws` over WSS and send the bearer token as
the first text frame within five seconds, without a Bearer prefix. Refresh existing
tabs after deploying this update. Camera agents continue using their own authorization
header. Existing connection keys keep working.

## 6. Google OAuth Configuration

Google authentication is optional.

Configure a Google OAuth web application using
Google Cloud Console.

Local development configuration:

```env
GOOGLE_CLIENT_ID=YOUR_GOOGLE_CLIENT_ID
GOOGLE_CLIENT_SECRET=YOUR_GOOGLE_CLIENT_SECRET
APP_ORIGIN=http://localhost:5173
GOOGLE_REDIRECT_URI=http://localhost:5173/api/oauth/google/callback
```

Register the corresponding frontend origin and callback URL
in the Google OAuth configuration.

The callback must match the configured redirect URI exactly.

Restart the backend after changing environment variables.

Verify provider configuration:

```bash
curl http://localhost:8000/api/oauth/providers
```

A provider being enabled does not guarantee that the complete
OAuth login flow is working. Test the actual login separately.

## 7. Backend Setup

Open a terminal in the project root and activate the
Python virtual environment.

```bash
cd backend
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 --env-file ../.env
```

Backend URL:

http://localhost:8000

Interactive API documentation:

http://localhost:8000/docs

Health check:

```bash
curl http://localhost:8000/api/health
```

When authentication is enabled, the health response should
indicate auth_enabled as true.

The application uses its configured database connection.
Local SQLite database files should not be committed to GitHub.

## 8. Frontend Setup

Open a separate terminal in the project root.

```bash
cd frontend
npm ci
npm run dev
```

If a compatible package-lock.json is unavailable, use npm install.

Open:

http://localhost:5173

### Application Routes

| Route | Description |
|---|---|
| `/login` | Authentication |
| `/register` | Account registration |
| `/` | Manager overview |
| `/floor` | Interactive 2D floor plan |
| `/spatial` | Interactive 3D restaurant view |
| `/waiter` | Waiter dashboard |
| `/queue` | Waiting queue |
| `/analytics` | Restaurant analytics |
| `/notifications` | Operational alerts |
| `/team` | Staff management |
| `/settings` | Restaurant configuration |
| `/profile` | Account profile |
| `/account/activity` | Account activity |
| `/account/security` | Account security |

Route access depends on the authenticated user's role.

## 9. Computer Vision Setup

Open a third terminal in the project root and activate
the Python virtual environment.

### Prepare Input Data

Recommended local directory structure:

```text
data/
├── raw/
├── processed/
└── predictions/
```

Place authorized restaurant videos inside data/raw
or another suitable local directory.

These directories may be excluded from Git tracking.

### Configure Restaurant Zones

```bash
python tools/draw_zones.py --source data/clip1.mp4 --door
```

Replace the example video path with an existing video.

The zone configuration identifies individual restaurant
tables and entrance areas.

Reference configuration:

```text
vision/zones.example.json
```

Local zone configuration:

```text
vision/zones.json
```

Table identifiers must match:

```text
backend/app/layout.json
```

### Run Video Detection

```bash
python -m vision.run --source data/clip1.mp4 --zones vision/zones.json --show
```

For protected event ingestion:

```bash
python -m vision.run --source data/clip1.mp4 --zones vision/zones.json --show --api-key YOUR_INGEST_API_KEY
```

Replace the placeholder with the configured local ingestion key.

Do not publish terminal screenshots containing credentials.

### Webcam Detection

```bash
python -m vision.run --source 0 --zones vision/zones.json --show
```

### RTSP Camera

```bash
python -m vision.run --source "rtsp://USERNAME:PASSWORD@CAMERA_IP:554/stream1" --zones vision/zones.json --show
```

Use authorized camera access only.

### Save Detection Video

```bash
python -m vision.run --source data/clip1.mp4 --zones vision/zones.json --show --save output.mp4
```

### Dry Run

```bash
python -m vision.run --source data/clip1.mp4 --zones vision/zones.json --dry-run --fast
```

Dry-run mode is useful for testing detection without
publishing operational events.

## 10. Vision Configuration

Computer vision settings are maintained in:

```text
vision/config.yaml
```

Configuration includes model settings, detection thresholds,
and state transition timing.

The supported parameters are defined by the existing
vision implementation.

Do not replace a working restaurant-specific configuration
without keeping a backup.

### Model Selection

The vision system supports YOLO model weights.

Downloaded model files may need to be obtained again after
cloning the repository.

Custom model weights must be supplied separately when they
are not distributed with the source code.

Example custom model inference:

```bash
python -m vision.run --source data/clip1.mp4 --zones vision/zones.json --model runs/detect/tablesense/weights/best.pt --show
```

## 11. Demo Mode

TableSense supports simulated restaurant activity.

```bash
python scripts/demo.py
```

The demo script initializes simulated history, forecasting,
backend services, live events, and the frontend.

Important:

- Use an isolated development database.
- Back up existing data before running the demo.
- The demo may reset database contents.
- Do not run simulated events alongside real camera monitoring.
- Simulation results must not be presented as real-world results.

### Simulate Live Events

```bash
python tools/fake_events.py
```

### Simulate Delayed Service

```bash
python tools/fake_events.py --no-waiter
```

Simulation tools must use compatible authentication and
ingestion configuration when protection is enabled.

## 12. Analytics and Forecasting

Generate synthetic historical data for development:

```bash
python tools/make_history.py --weeks 8
```

Run LightGBM forecasting:

```bash
python analytics/forecast.py
```

Use synthetic history only in an isolated test database.

Forecast quality depends on the available historical data.

## 13. Web Push Notifications

Generate VAPID credentials:

```bash
python tools/gen_vapid.py
```

Configure the generated values in .env:

```env
VAPID_PUBLIC_KEY=YOUR_PUBLIC_KEY
VAPID_PRIVATE_KEY=YOUR_PRIVATE_KEY
VAPID_SUBJECT=mailto:YOUR_EMAIL
```

Restart the backend.

Open the waiter dashboard and enable phone alerts.

Web Push requires:

- Browser notification permission
- Service worker support
- Valid VAPID configuration
- HTTPS or another supported secure context

Actual delivery must be tested on the target browser and device.

## 14. Docker Deployment

Install and start Docker Desktop.

Configure .env before building containers.

```bash
docker compose config --quiet
docker compose up --build
```

Default service addresses:

| Service | URL |
|---|---|
| Frontend | http://localhost:8080 |
| Backend | http://localhost:8000 |
| API documentation | http://localhost:8000/docs |

Check running containers:

```bash
docker compose ps
```

View logs:

```bash
docker compose logs --tail=100
```

Stop containers:

```bash
docker compose down
```

Do not use docker compose down -v unless you intentionally
want to remove the associated volumes.

Docker deployment must be validated on the target environment
before being considered production-ready.

## 15. Testing

### Vision and Utility Tests

From the project root:

```bash
python -m pytest -q tests
```

### Backend Tests

From the project root:

```bash
cd backend
python -m pytest -q
```

Use an isolated test database.

### Frontend TypeScript Check

From the project root:

```bash
cd frontend
npm run typecheck
```

### Production Build

From the frontend directory:

```bash
npm run build
```

Build output:

```text
frontend/dist/
```

### Production Build Preview

```bash
npm run preview
```

The preview server is intended for local build verification,
not production hosting.

## 16. Model Evaluation

Generate predicted table events:

```bash
python -m vision.run --source data/test_clip.mp4 --zones vision/zones.json --dry-run --fast --log-events data/pred_events.csv
```

Prepare manually annotated ground-truth data:

```csv
table_id,time_s,state
```

Run evaluation:

```bash
python -m vision.evaluate --labels data/labels.csv --events data/pred_events.csv
```

Record actual evaluation results alongside the dataset,
model configuration, and testing conditions.

## 17. Troubleshooting

### Python Module Not Found

Verify that the correct virtual environment is active:

```bash
python -m pip check
python -m pip install -r requirements.txt
```

For missing vision packages:

```bash
python -m pip install -r requirements-vision.txt
```

### Backend Port Already in Use

Windows:

```cmd
netstat -ano | findstr :8000
```

Identify the process before stopping it.

### Frontend Port Already in Use

```cmd
netstat -ano | findstr :5173
```

Stop the existing development server or configure an
alternative port and update the corresponding proxy and
OAuth configuration.

### Backend Connection Refused

Verify that the backend is running:

```bash
curl http://localhost:8000/api/health
```

Check frontend proxy configuration and backend port.

### Authentication Returns 401

Check:

- AUTH_ENABLED configuration
- Account credentials
- Token validity
- JWT_SECRET configuration
- INGEST_API_KEY for protected vision requests

Do not disable authentication as a production workaround.

### Google Login Fails

Verify the client ID, client secret, allowed origin,
redirect URI, and OAuth provider configuration.

### Video Cannot Be Opened

Check the video path, file permissions, codec support,
and camera availability.

### Incorrect Table Detection

Review camera position, table polygons, model confidence,
and the existing vision configuration.

### Dashboard Does Not Receive Live Updates

Check:

- Backend connectivity
- WebSocket connection
- Vision event publishing
- Authentication
- Matching table identifiers
- Browser developer console

### 3D View Does Not Load

Verify browser WebGL support and graphics acceleration.

Use the 2D floor view when 3D rendering is unavailable.

### Large JavaScript Chunk Warning

The 3D visualization depends on substantial graphics libraries.

A chunk-size warning does not necessarily indicate a failed build.

Review lazy loading and bundle optimization separately.

## 18. Updating an Existing Installation

Review local changes:

```bash
git status
git fetch origin
git diff --name-status HEAD..origin/main
```

Back up local databases and configuration when necessary.

Update without rewriting local commit history:

```bash
git pull --ff-only origin main
```

Reinstall dependencies when requirement files change.

Do not use destructive reset commands on an installation
containing important local models, datasets, or configuration.

## 19. Security Checklist

Before deployment:

- [ ] Authentication enabled
- [ ] Default passwords replaced
- [ ] Strong JWT secret configured
- [ ] Secure ingestion key configured
- [ ] Previously exposed credentials rotated
- [ ] Environment files excluded from Git
- [ ] Database backups excluded from Git
- [ ] Repository history reviewed for secrets
- [ ] HTTPS configured
- [ ] Database persistence configured
- [ ] Camera access authorized
- [ ] Backend authorization tested
- [ ] Dependencies reviewed
- [ ] Production configuration tested

## 20. Installation Verification Checklist

- [ ] Python environment configured
- [ ] Dependencies installed successfully
- [ ] Backend health endpoint responding
- [ ] Frontend running successfully
- [ ] Manager authentication working
- [ ] Waiter authentication working
- [ ] Table zone configuration valid
- [ ] Computer vision pipeline running
- [ ] Events reaching backend
- [ ] WebSocket updates reaching frontend
- [ ] 2D floor visualization working
- [ ] 3D spatial visualization working
- [ ] Staff actions working
- [ ] Analytics displaying actual stored data
- [ ] Forecasting module evaluated
- [ ] Backend tests passing
- [ ] Frontend TypeScript check passing
- [ ] Production build successful

---

## Related Documentation

- [Project Overview](../README.md)
- [System Architecture](architecture.md)
- [Event Contract](contract.md)

---

Maintained by the TableSense development team.

Vishal Kumar Singh — AI/ML and Data Science

Sristi Gupta — Full-Stack Development