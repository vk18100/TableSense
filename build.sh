
#!/usr/bin/env bash
set -e

echo "Installing backend dependencies..."
pip install -r backend/requirements.txt

echo "Installing frontend dependencies..."
cd frontend
npm ci

echo "Building TableSense frontend..."
npm run build

echo "Build completed successfully."
