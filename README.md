# \# TableSense — AI-Powered Restaurant Intelligence

# 

# \[!\[Live Demo](https://img.shields.io/badge/Live%20Demo-TableSense-orange?style=for-the-badge)](https://tablesense-api.onrender.com)

# 

# \*\*Live website:\*\* https://tablesense-api.onrender.com · \[API documentation](https://tablesense-api.onrender.com/docs) · \[v1.0.0 pre-release](https://github.com/vk18100/TableSense/releases/tag/v1.0.0)

# 

# An intelligent restaurant monitoring and management system that combines Computer Vision, Machine Learning, Real-Time Analytics, and Full-Stack Web Development to improve restaurant operations.

# !\[Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge\&logo=python\&logoColor=white)

# !\[FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge\&logo=fastapi\&logoColor=white)

# !\[React](https://img.shields.io/badge/React-20232A?style=for-the-badge\&logo=react\&logoColor=61DAFB)

# !\[TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge\&logo=typescript\&logoColor=white)

# !\[PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge\&logo=postgresql\&logoColor=white)

# !\[Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge\&logo=docker\&logoColor=white)

# \---

# 

# \## Overview

# 

# TableSense transforms restaurant camera feeds into actionable operational intelligence.

# Instead of relying entirely on manual observation, the system uses computer vision to monitor table occupancy, detect dining activity, identify service requirements, estimate waiting times, and provide real-time insights to restaurant managers and waiters.

# The platform connects an AI-powered vision pipeline with a centralized backend and an interactive web dashboard.

# 

# \## Problem Statement

# 

# Restaurants frequently experience operational challenges such as:

# Delayed customer service

# Inefficient table allocation

# Long customer waiting times

# Delayed table cleaning

# Uneven staff workload

# Limited operational visibility

# Inaccurate staffing decisions

# Dependency on manual monitoring

# TableSense addresses these challenges through automated monitoring, event-driven communication, and data-driven decision support.

# \---

# 

# \## Key Features

# 

# 

# \### AI-Powered Monitoring

# 

# Real-time person detection using YOLO11

# Multi-object tracking using ByteTrack

# Restaurant table zone mapping

# Automated occupancy monitoring

# Dish and dining activity detection

# Configurable table state transitions

# Waiting queue monitoring

# Video and live camera processing

# Visual detection overlays

# 

# \### Restaurant Management

# 

# Real-time table availability

# Interactive 2D floor plan

# Interactive 3D restaurant visualization

# Table-specific information

# Waiter assignment

# Service response monitoring

# Cleaning management

# Waiting queue management

# Restaurant configuration

# 

# \### Analytics and Forecasting

# 

# Dining duration analytics

# Table occupancy trends

# Hourly restaurant demand

# Historical performance analysis

# Staff workload analysis

# LightGBM-based demand forecasting

# Staffing recommendations

# Estimated waiting times

# 

# \### Authentication and Security

# 

# JWT-based authentication

# Manager and waiter roles

# Protected application routes

# Google OAuth integration

# Account profile management

# Session management

# Account activity monitoring

# Protected event ingestion

# Environment-based configuration

# 

# \### Real-Time Communication

# 

# REST API integration

# WebSocket-based live updates

# Service and cleaning alerts

# Web Push notifications

# Automatic reconnection

# REST-based fallback for live data

# \---

# 

# \## Project Gallery

# 

# \### Ai Detection

# 

# !\[Ai Detection](docs/screenshots/ai-detection.png)

# 

# \### Overview

# 

# !\[Overview](docs/screenshots/overview.png)

# 

# \### Live Floor

# 

# !\[Live Floor](docs/screenshots/live-floor.png)

# 

# \### Spatial View

# 

# !\[Spatial View](docs/screenshots/spatial-view.png)

# 

# \### Table Summary

# 

# !\[Table Summary](docs/screenshots/table-summary.png)

# 

# \### Queue Monitoring

# 

# !\[Queue Monitoring](docs/screenshots/queue-monitoring.png)

# 

# \### Waiter Dashboard

# 

# !\[Waiter Dashboard](docs/screenshots/waiter-dashboard.png)

# 

# \### Analytics

# 

# !\[Analytics](docs/screenshots/analytics.png)

# 

# \### Forecasting

# 

# !\[Forecasting](docs/screenshots/forecasting.png)

# 

# \### Team Management

# 

# !\[Team Management](docs/screenshots/team-management.png)

# 

# \### Notifications

# 

# !\[Notifications](docs/screenshots/notifications.png)

# 

# \### Settings

# 

# !\[Settings](docs/screenshots/settings.png)

# 

# \### Login

# 

# !\[Login](docs/screenshots/login.png)

# 

# \---

# 

# \## System Architecture

# 

# ```mermaid

# flowchart TD

# &#x20;   A\[Restaurant Camera / Video] --> B\[YOLO11 Object Detection]

# &#x20;   B --> C\[ByteTrack Object Tracking]

# &#x20;   C --> D\[Table Zone Mapping]

# &#x20;   D --> E\[Table State Engine]

# &#x20;   E --> F\[Event Publisher]

# 

# &#x20;   F --> G\[FastAPI Backend]

# &#x20;   G --> H\[(Database)]

# &#x20;   G --> I\[Alert Engine]

# &#x20;   G --> J\[WebSocket Server]

# 

# &#x20;   H --> K\[Analytics Engine]

# &#x20;   K --> L\[LightGBM Forecasting]

# 

# &#x20;   J --> M\[React Frontend]

# &#x20;   K --> M

# &#x20;   L --> M

# 

# &#x20;   M --> N\[Manager Dashboard]

# &#x20;   M --> O\[Waiter Dashboard]

# 

# &#x20;   I --> P\[Web Push Notifications]

# &#x20;   P --> O

# ```

# The system separates computer vision, backend processing, forecasting, and frontend visualization into dedicated modules.

# This modular architecture allows individual components to be maintained and extended without redesigning the entire system.

# \---

# 

# \## Technology Stack

# 

# | Layer | Technologies |

# | --- | --- |

# | Programming Languages | Python, TypeScript, JavaScript |

# | Computer Vision | OpenCV, Ultralytics YOLO11 |

# | Object Tracking | ByteTrack |

# | Machine Learning | LightGBM |

# | Data Processing | NumPy, Pandas |

# | Backend | FastAPI, Uvicorn |

# | Frontend | React, TypeScript, Vite |

# | UI Styling | Tailwind CSS |

# | 3D Visualization | Three.js, React Three Fiber, Drei |

# | Data Visualization | Recharts |

# | Database | SQLite, PostgreSQL |

# | Communication | REST API, WebSocket |

# | Authentication | JWT, Google OAuth |

# | Notifications | Web Push, Service Workers, VAPID |

# | Containerization | Docker, Docker Compose |

# | Testing | Pytest, TypeScript |

# | Version Control | Git, GitHub |

# \---

# 

# \## AI and Computer Vision Pipeline

# 

# The vision pipeline processes restaurant video frames and converts detected activities into structured table events.

# 1\. Object Detection

# YOLO11 identifies people and supported dining-related objects within the camera frame.

# 2\. Object Tracking

# ByteTrack associates detections across consecutive frames and maintains temporary tracking identifiers.

# 3\. Zone Mapping

# Restaurant tables are represented using configurable polygon zones.

# Detected people and objects are associated with relevant table zones based on their positions.

# 4\. State Detection

# The state engine combines occupancy, dining activity, timing thresholds, and previous observations to determine the current table condition.

# 5\. Event Publishing

# Structured events are published to the backend through authenticated API requests.

# The publisher supports buffering and retries to improve reliability during temporary connection failures.

# 6\. Dashboard Synchronization

# The backend processes incoming events, updates restaurant data, and broadcasts live changes through WebSockets.

# \---

# 

# \## Table State Management

# 

# | State | Description |

# | --- | --- |

# | `FREE` | Table is available for customers |

# | `OCCUPIED` | Customers are present |

# | `SERVICE\_DUE` | Customers require service |

# | `EATING` | Dining activity is detected |

# | `NEEDS\_CLEARING` | Table requires cleaning |

# | `READY` | Table has been prepared for reuse |

# ```mermaid

# flowchart LR

# &#x20;   FREE --> OCCUPIED

# &#x20;   OCCUPIED --> SERVICE\_DUE

# &#x20;   OCCUPIED --> EATING

# &#x20;   SERVICE\_DUE --> EATING

# &#x20;   EATING --> NEEDS\_CLEARING

# &#x20;   NEEDS\_CLEARING --> READY

# &#x20;   READY --> FREE

# ```

# The diagram represents a simplified operational lifecycle. Actual transitions depend on detection results, configured hold times, backend rules, and manual staff actions.

# `SERVICE\_DUE` is determined by the backend using configurable service thresholds and waiter actions.

# \---

# 

# \## Application Modules

# 

# 

# \### Manager Dashboard

# 

# The manager dashboard provides a centralized view of restaurant operations.

# Occupancy overview

# Table availability

# Service requirements

# Staff assignments

# Operational notifications

# Analytics and forecasting

# Restaurant settings

# 

# \### Live Floor

# 

# An interactive two-dimensional representation of restaurant tables.

# Table colors and information are synchronized with backend table states.

# 

# \### Spatial View

# 

# A three-dimensional representation of the restaurant layout using Three.js and React Three Fiber.

# 

# \### Waiter Dashboard

# 

# A role-specific interface designed for restaurant staff.

# Assigned tables

# Pending service requirements

# Service timers

# Arrived and served actions

# Cleaning confirmation

# Relevant notifications

# 

# \### Analytics

# 

# Historical restaurant information is processed into operational charts and staffing insights.

# 

# \### Queue Management

# 

# Monitors waiting customers and provides estimated availability information using restaurant occupancy and historical dining duration.

# \---

# 

# \## Machine Learning Forecasting

# 

# TableSense uses LightGBM to forecast hourly restaurant demand and support staffing decisions.

# The forecasting module uses historical restaurant activity to estimate future demand.

# Its outputs can assist managers with:

# Peak-hour identification

# Staff scheduling

# Resource allocation

# Capacity planning

# Operational preparation

# Forecast quality depends on the quantity, consistency, and relevance of available historical data.

# Simulated data is supported for development and demonstration, but it must not be treated as evidence of real-world forecasting accuracy.

# \---

# 

# \## Project Structure

# 

# ```text

# TableSense/

# │

# ├── analytics/

# │   └── forecast.py

# │

# ├── backend/

# │   ├── app/

# │   │   ├── main.py

# │   │   ├── live.py

# │   │   ├── alerts.py

# │   │   ├── analytics.py

# │   │   ├── security.py

# │   │   └── layout.json

# │   └── tests/

# │

# ├── frontend/

# │   ├── public/

# │   ├── src/

# │   │   ├── components/

# │   │   ├── config/

# │   │   ├── hooks/

# │   │   ├── layouts/

# │   │   ├── pages/

# │   │   ├── routes/

# │   │   ├── services/

# │   │   ├── styles/

# │   │   └── types/

# │   └── package.json

# │

# ├── vision/

# │   ├── config.yaml

# │   ├── detect.py

# │   ├── zones.py

# │   ├── state.py

# │   ├── pipeline.py

# │   ├── publish.py

# │   ├── run.py

# │   ├── overlay.py

# │   ├── evaluate.py

# │   └── train.py

# │

# ├── tools/

# │   ├── fake\_events.py

# │   ├── make\_history.py

# │   ├── draw\_zones.py

# │   ├── extract\_frames.py

# │   └── gen\_vapid.py

# │

# ├── scripts/

# │   └── demo.py

# │

# ├── data/

# ├── docs/

# ├── tests/

# ├── .github/

# ├── .env.example

# ├── .gitignore

# ├── docker-compose.yml

# ├── requirements.txt

# ├── requirements-vision.txt

# ├── pytest.ini

# └── README.md

# ```

# \---

# 

# \## Getting Started

# 

# 

# \### Prerequisites

# 

# Python 3.11 or later

# Node.js 20 or later

# npm

# Git

# Webcam or restaurant video for real monitoring

# Docker Desktop (optional)

# A GPU is recommended for improved computer vision performance but is not mandatory for basic CPU-based execution.

# 1\. Clone the Repository

# ```bash

# git clone https://github.com/vk18100/TableSense.git

# cd TableSense

# ```

# 2\. Create a Python Virtual Environment

# Windows Command Prompt:

# ```cmd

# python -m venv .venv

# .venv\\Scripts\\activate.bat

# ```

# Windows PowerShell:

# ```powershell

# python -m venv .venv

# .\\.venv\\Scripts\\Activate.ps1

# ```

# Linux or macOS:

# ```bash

# python3 -m venv .venv

# source .venv/bin/activate

# ```

# 3\. Install Dependencies

# ```bash

# python -m pip install --upgrade pip

# python -m pip install -r requirements.txt

# python -m pip install -r requirements-vision.txt

# ```

# 4\. Configure Environment Variables

# Windows:

# ```cmd

# copy .env.example .env

# ```

# Linux or macOS:

# ```bash

# cp .env.example .env

# ```

# Configure the required values inside `.env`.

# | Variable | Purpose |

# | --- | --- |

# | `AUTH\_ENABLED` | Enables user authentication |

# | `JWT\_SECRET` | JWT signing secret |

# | `INGEST\_API\_KEY` | Protects vision event ingestion |

# | `MANAGER\_PASSWORD` | Manager account password |

# | `WAITER\_PASSWORD` | Waiter account password |

# | `GOOGLE\_CLIENT\_ID` | Google OAuth client identifier |

# | `GOOGLE\_CLIENT\_SECRET` | Google OAuth secret |

# | `GOOGLE\_REDIRECT\_URI` | OAuth callback address |

# | `APP\_ORIGIN` | Frontend application origin |

# | `VAPID\_PUBLIC\_KEY` | Web Push public key |

# | `VAPID\_PRIVATE\_KEY` | Web Push private key |

# | `VAPID\_SUBJECT` | Web Push contact information |

# | `LOCAL\_UTC\_OFFSET\_MIN` | Restaurant time zone offset |

# For India:

# ```env

# LOCAL\_UTC\_OFFSET\_MIN=330

# ```

# Use strong, unique credentials. Never commit the actual `.env` file.

# \---

# 

# \## Running the Application

# 

# Start the backend, frontend, and vision pipeline in separate terminals.

# Terminal 1 — Backend

# From the project root, activate the Python environment and run:

# ```bash

# cd backend

# python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 --env-file ../.env

# ```

# Backend:

# http://localhost:8000

# Interactive API documentation:

# http://localhost:8000/docs

# Terminal 2 — Frontend

# From the project root:

# ```bash

# cd frontend

# npm install

# npm run dev

# ```

# Application:

# http://localhost:5173

# Terminal 3 — Computer Vision

# Activate the Python environment from the project root.

# First, configure restaurant zones:

# ```bash

# python tools/draw\_zones.py --source data/clip1.mp4 --door

# ```

# Then start the vision pipeline:

# ```bash

# python -m vision.run --source data/clip1.mp4 --zones vision/zones.json --show

# ```

# When authenticated ingestion is enabled, supply the configured key through the `--api-key` option.

# The example video path must be replaced with an available local video.

# Table identifiers in `vision/zones.json` must match the identifiers defined in `backend/app/layout.json`.

# \---

# 

# \## Camera and Video Sources

# 

# 

# \### Recorded Video

# 

# ```bash

# python -m vision.run --source data/clip1.mp4 --zones vision/zones.json --show

# ```

# 

# \### Webcam

# 

# ```bash

# python -m vision.run --source 0 --zones vision/zones.json --show

# ```

# 

# \### RTSP Camera

# 

# ```bash

# python -m vision.run --source "rtsp://USERNAME:PASSWORD@CAMERA\_IP:554/stream1" --zones vision/zones.json --show

# ```

# Replace the placeholders with authorized camera connection details.

# 

# \### Save Detection Output

# 

# ```bash

# python -m vision.run --source data/clip1.mp4 --zones vision/zones.json --show --save output.mp4

# ```

# 

# \### Dry Run

# 

# ```bash

# python -m vision.run --source data/clip1.mp4 --zones vision/zones.json --dry-run --fast

# ```

# Dry-run mode allows vision processing to be evaluated without publishing operational events.

# \---

# 

# \## Demo Mode

# 

# TableSense includes simulation tools for development and demonstration without requiring a physical camera.

# ```bash

# python scripts/demo.py

# ```

# The demo initializes simulated restaurant activity, historical information, forecasting, the backend, and the dashboard.

# Warning: The demo can reset database contents. Use an isolated development database and back up existing restaurant data before running it.

# Never run simulated events alongside a real restaurant monitoring pipeline.

# 

# \### Simulated Events

# 

# ```bash

# python tools/fake\_events.py

# ```

# 

# \### Simulated Service Delays

# 

# ```bash

# python tools/fake\_events.py --no-waiter

# ```

# 

# \### Generate Historical Data

# 

# ```bash

# python tools/make\_history.py --weeks 8

# ```

# 

# \### Train the Forecast

# 

# ```bash

# python analytics/forecast.py

# ```

# These utilities generate synthetic data and are intended for testing and demonstrations only.

# \---

# 

# \## API Reference

# 

# | Method | Endpoint | Purpose |

# | --- | --- | --- |

# | GET | `/api/health` | Backend health |

# | POST | `/api/login` | User authentication |

# | GET | `/api/me` | Current user |

# | GET | `/api/tables` | Table information |

# | GET | `/api/layout` | Restaurant floor layout |

# | GET | `/api/queue` | Waiting queue |

# | GET | `/api/alerts` | Operational alerts |

# | GET | `/api/waiters` | Waiter information |

# | POST | `/api/events` | Vision event ingestion |

# | POST | `/api/events/bulk` | Bulk event ingestion |

# | POST | `/api/heartbeat` | Queue monitoring updates |

# | POST | `/api/tables/{id}/assign` | Assign waiter |

# | POST | `/api/tables/{id}/arrived` | Confirm waiter arrival |

# | POST | `/api/tables/{id}/served` | Confirm service |

# | POST | `/api/tables/{id}/cleaned` | Confirm cleaning |

# | GET | `/api/analytics/dining-time` | Dining duration analysis |

# | GET | `/api/analytics/hourly` | Hourly demand analysis |

# | GET | `/api/analytics/staffing` | Staffing recommendations |

# | GET | `/api/analytics/series` | Historical time series |

# | GET | `/api/settings` | Restaurant configuration |

# | PUT | `/api/settings` | Update configuration |

# | POST | `/api/push/subscribe` | Register push subscription |

# | WS | `/ws` | Real-time updates |

# Access permissions depend on authentication and user roles.

# Complete request and response schemas are available through FastAPI's interactive documentation.

# The vision-to-backend event contract is documented in:

# Event Contract

# \---

# 

# \## Web Push Notifications

# 

# Generate VAPID credentials:

# ```bash

# python tools/gen\_vapid.py

# ```

# Add the generated configuration to the local `.env` file and restart the backend.

# Open the waiter dashboard and enable phone alerts.

# Web Push requires browser permission and a secure context, normally HTTPS or localhost.

# \---

# 

# \## Model Training and Customization

# 

# The vision system supports custom YOLO training for restaurant-specific detection requirements.

# 

# \### Extract Training Frames

# 

# Use the frame extraction utility:

# ```text

# tools/extract\_frames.py

# ```

# Annotate relevant objects using a suitable dataset annotation platform.

# Configure the dataset using:

# ```text

# vision/dataset.yaml

# ```

# Start training:

# ```bash

# python -m vision.train

# ```

# Run inference using custom trained weights:

# ```bash

# python -m vision.run --source data/clip1.mp4 --zones vision/zones.json --model runs/detect/tablesense/weights/best.pt --show

# ```

# The specified model file must exist before running inference.

# Detection thresholds, model settings, and state transition timings can be adjusted inside:

# ```text

# vision/config.yaml

# ```

# \---

# 

# \## Model Evaluation

# 

# Evaluate table state predictions using manually annotated ground-truth data.

# Generate predicted events:

# ```bash

# python -m vision.run --source data/test\_clip.mp4 --zones vision/zones.json --dry-run --fast --log-events data/pred\_events.csv

# ```

# Prepare a ground-truth CSV with the following columns:

# ```csv

# table\_id,time\_s,state

# ```

# Run the evaluation:

# ```bash

# python -m vision.evaluate --labels data/labels.csv --events data/pred\_events.csv

# ```

# 

# \### Evaluation Metrics

# 

# Relevant evaluation criteria include:

# Table state classification accuracy

# Precision

# Recall

# F1-score

# State transition reliability

# Detection and processing speed

# Forecast MAPE

# Forecast WAPE

# Quantitative results should be reported using actual evaluation outputs and clearly identified test datasets.

# \---

# 

# \## Testing

# 

# 

# \### Vision and Utility Tests

# 

# From the project root:

# ```bash

# python -m pytest -q tests

# ```

# 

# \### Backend Tests

# 

# ```bash

# cd backend

# python -m pytest -q

# ```

# 

# \### Frontend TypeScript Validation

# 

# ```bash

# cd frontend

# npm run typecheck

# ```

# 

# \### Frontend Production Build

# 

# ```bash

# npm run build

# ```

# The generated frontend production files are available inside:

# ```text

# frontend/dist/

# ```

# \---

# 

# \## Live Cloud Deployment

# 

# The React frontend and FastAPI backend are hosted together on Render, with Neon PostgreSQL for cloud storage. REST and WebSocket traffic use the same HTTPS origin. The vision pipeline runs on a separate local machine and publishes authenticated events to the cloud API. Live detections stop when that machine is offline. Free hosting may sleep during inactivity. Access requires authorized credentials; do not publish manager or ingestion secrets. Docker runtime and production-scale model accuracy remain unverified.

# 

# \## Docker Deployment

# 

# Configure `.env` before starting the containers.

# ```bash

# docker compose up --build

# ```

# Default services:

# | Service | Address |

# | --- | --- |

# | Frontend | http://localhost:8080 |

# | Backend | http://localhost:8000 |

# | API Documentation | http://localhost:8000/docs |

# Docker Compose provides a containerized setup for the web application, backend, and PostgreSQL database.

# The computer vision pipeline can run independently on a machine connected to the restaurant cameras.

# Production deployments require appropriate HTTPS configuration, database persistence, secure credentials, and environment-specific testing.

# \---

# 

# \## Security and Privacy

# 

# TableSense is designed to extract operational information rather than identify individual customers.

# Security and privacy considerations include:

# Role-based application access

# JWT authentication

# Protected vision event ingestion

# Environment-based secret management

# Restricted database access

# Session management

# HTTPS for production deployment

# Controlled access to restaurant cameras

# Avoidance of persistent customer identity tracking

# Raw restaurant footage should not be committed to the repository.

# Recording and processing restaurant footage must be authorized by the restaurant operator and follow applicable privacy requirements.

# \---

# 

# \## Limitations

# 

# Detection performance depends on camera quality and positioning.

# Heavy occlusion may affect tracking accuracy.

# Staff and customers may not always be distinguished by the default detection model.

# Dining-related object detection may require restaurant-specific fine-tuning.

# Incorrect zone configuration can affect table state predictions.

# Forecast accuracy depends on historical data quality.

# Waiting-time estimates are probabilistic rather than guaranteed.

# Manual staff confirmation remains necessary for selected operational actions.

# Production-scale performance and deployment require further validation.

# \---

# 

# \## Future Scope

# 

# Multi-camera restaurant monitoring

# Improved staff and customer classification

# Restaurant-specific custom detection models

# Multi-restaurant management

# Advanced demand forecasting

# Intelligent table recommendation

# Reservation system integration

# POS system integration

# Automated staff scheduling

# Cloud-based centralized monitoring

# Improved mobile application support

# Advanced monitoring and observability

# Scalable production infrastructure

# \---

# 

# \## Contributors

# 

# 

# \### Vishal Kumar Singh

# 

# AI/ML and Data Science Developer

# Computer vision pipeline

# YOLO object detection

# ByteTrack integration

# Restaurant zone mapping

# Table state engine

# Model training and evaluation

# Data preprocessing

# Forecasting and predictive analytics

# GitHub: vk18100

# 

# \### Sristi Gupta

# 

# Full-Stack Developer

# Frontend architecture

# Backend integration

# React and TypeScript development

# Authentication and authorization

# Real-time WebSocket integration

# Interactive 2D and 3D restaurant visualization

# Manager and waiter interfaces

# Account management

# Application deployment configuration

# GitHub: sristigupta04

# \---

# 

# \## Academic Project

# 

# TableSense was developed as a Bachelor of Technology project in Computer Science and Engineering.

# The project combines artificial intelligence, data science, computer vision, software engineering, and real-time application development to address practical restaurant management challenges.

# Project Supervisor: Tauqeer Akhtar, Assistant Professor

# \---

# 

# \## Acknowledgements

# 

# We acknowledge the open-source communities and contributors behind:

# Ultralytics

# OpenCV

# ByteTrack

# LightGBM

# FastAPI

# React

# Three.js

# PostgreSQL

# Docker

# Their tools and frameworks contributed to the development of TableSense.

# \---

# <div align="center">

# TableSense

# Turning restaurant activity into actionable intelligence.

# Developed by Vishal Kumar Singh and Sristi Gupta.

# </div>



