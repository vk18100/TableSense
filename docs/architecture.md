# TableSense — System Architecture

## 1. Architecture Overview

TableSense follows a modular, event-driven architecture that integrates
computer vision, machine learning, backend services, and interactive
frontend applications.

The system consists of five primary layers:

1. Computer Vision Layer
2. Event Processing and Backend Layer
3. Database and Storage Layer
4. Analytics and Forecasting Layer
5. Presentation and Interaction Layer

Each layer has a specific responsibility and communicates through
defined interfaces.

## 2. High-Level Architecture

```mermaid
flowchart TD
    A[Restaurant Camera] --> B[Video Processing]
    B --> C[YOLO11 Detection]
    C --> D[ByteTrack Tracking]
    D --> E[Restaurant Zone Mapping]
    E --> F[Table State Engine]
    F --> G[Event Publisher]

    G -->|REST API| H[FastAPI Backend]

    H --> I[(SQLite / PostgreSQL)]
    H --> J[Alert Engine]
    H --> K[WebSocket Server]

    I --> L[Analytics Engine]
    L --> M[LightGBM Forecasting]

    K --> N[React Frontend]
    L --> N
    M --> N

    N --> O[Manager Dashboard]
    N --> P[Waiter Dashboard]
    N --> Q[2D Floor Plan]
    N --> R[3D Spatial View]

    J --> S[Web Push Service]
    S --> P
```

## 3. Computer Vision Architecture

The computer vision layer converts raw restaurant footage into
structured operational events.

### Core Components

| Component | Responsibility |
|---|---|
| `vision/run.py` | Vision application entry point |
| `vision/detect.py` | YOLO detection and ByteTrack tracking |
| `vision/zones.py` | Restaurant zone mapping |
| `vision/state.py` | Table state management |
| `vision/pipeline.py` | Frame processing orchestration |
| `vision/publish.py` | Backend event publishing |
| `vision/overlay.py` | Detection and state visualization |
| `vision/config.yaml` | Model configuration and thresholds |
| `vision/evaluate.py` | Table state evaluation |
| `vision/train.py` | Custom model training |

### Processing Pipeline

```mermaid
flowchart LR
    A[Input Video] --> B[Frame Acquisition]
    B --> C[Object Detection]
    C --> D[Object Tracking]
    D --> E[Zone Association]
    E --> F[State Estimation]
    F --> G[Event Generation]
    G --> H[Backend API]
```

### Object Detection

YOLO11 detects people and supported dining-related objects within
restaurant video frames.

Detection performance depends on model selection, image resolution,
lighting conditions, camera placement, and object visibility.

### Object Tracking

ByteTrack associates object detections across consecutive frames.

Tracking helps reduce inconsistent observations and supports continuous
monitoring of movement and occupancy.

### Zone Mapping

Restaurant tables are represented using configurable polygon zones.

Zone mapping associates detections with individual tables and supports
monitoring of entrance and waiting areas.

Table identifiers must remain consistent between vision configuration
and backend layout configuration.

### State Engine

The state engine combines detection results, previous observations,
and configurable timing thresholds to estimate table conditions.

Timing thresholds reduce unnecessary state changes caused by temporary
occlusion or inconsistent detections.

## 4. Table State Architecture

TableSense represents restaurant operations using six application states.

| State | Responsibility |
|---|---|
| FREE | Table is available |
| OCCUPIED | Customers are present |
| SERVICE_DUE | Service threshold has been exceeded |
| EATING | Dining activity has been detected |
| NEEDS_CLEARING | Table requires cleaning |
| READY | Table has been prepared for reuse |

```mermaid
stateDiagram-v2
    [*] --> FREE

    FREE --> OCCUPIED
    OCCUPIED --> SERVICE_DUE
    OCCUPIED --> EATING
    SERVICE_DUE --> EATING
    EATING --> NEEDS_CLEARING
    NEEDS_CLEARING --> READY
    READY --> FREE
```

This diagram illustrates the simplified operational lifecycle.

Actual transitions depend on the vision state engine, backend rules,
configured thresholds, and staff actions.

SERVICE_DUE is determined by the backend rather than directly
classified by the object detection model.

## 5. Event-Driven Communication

The vision layer communicates with the backend through REST APIs.

```mermaid
sequenceDiagram
    participant V as Vision Pipeline
    participant B as FastAPI Backend
    participant D as Database
    participant W as WebSocket
    participant F as Frontend

    V->>B: Publish table event
    B->>B: Validate and process event
    B->>D: Persist event
    B->>B: Update live table state
    B->>W: Broadcast updated state
    W-->>F: Receive live update
    F->>F: Update dashboard
```

An event can contain information such as:

- Table identifier
- Detected table state
- People count
- Dining-related object indicator
- Detection confidence
- Event timestamp

The authoritative event schema is defined in:

[Event Contract](contract.md)

Any modification to this contract must be coordinated between
the vision and backend modules.

## 6. Backend Architecture

The backend is responsible for processing vision events, managing
restaurant operations, maintaining live state, and providing
application APIs.

### Backend Components

| Component | Responsibility |
|---|---|
| `app/main.py` | API routes and WebSocket connections |
| `app/live.py` | Live state and event processing |
| `app/alerts.py` | Operational alert generation |
| `app/analytics.py` | Restaurant analytics |
| `app/security.py` | Authentication and authorization |
| `app/accounts.py` | Account-related operations |
| `app/oauth.py` | OAuth integration |
| `app/models.py` | Database models |
| `app/db.py` | Database connectivity |
| `app/config.py` | Application configuration |
| `app/schemas.py` | Request and response validation |
| `app/layout.json` | Restaurant layout configuration |

### Backend Responsibilities

- Validate incoming vision events
- Maintain current table states
- Record restaurant activity
- Track dining visits
- Calculate service requirements
- Manage waiter assignments
- Process staff actions
- Generate operational alerts
- Provide historical analytics
- Broadcast real-time updates
- Enforce authentication and role permissions

## 7. Database Architecture

TableSense supports SQLite for local development and PostgreSQL
through its containerized deployment configuration.

The database stores operational information generated by the
restaurant monitoring system.

### Logical Data Domains

| Domain | Information |
|---|---|
| Table Events | Table state changes and timestamps |
| Dining Visits | Customer seating and dining duration |
| Restaurant Settings | Operational thresholds and opening hours |
| Staff Assignments | Table-to-waiter relationships |
| User Accounts | Authentication and profile information |
| Account Sessions | User session information |
| Account Activity | Account-related activity records |
| OAuth Connections | External authentication associations |

The following diagram represents logical relationships rather than
an exact physical database schema.

```mermaid
flowchart TD
    A[Restaurant Tables] --> B[Table Events]
    A --> C[Dining Visits]
    A --> D[Staff Assignments]

    E[User Accounts] --> D
    E --> F[Account Sessions]
    E --> G[Account Activity]
    E --> H[OAuth Connections]

    I[Restaurant Settings] --> J[Operational Rules]
    B --> K[Analytics]
    C --> K
```

The actual database models and relationships are defined in
the backend source code.

Local database files are runtime artifacts and should not be
committed to the repository.

## 8. Frontend Architecture

The frontend uses React, TypeScript, Vite, and Tailwind CSS.

Its architecture separates application pages, reusable components,
services, authentication, routing, and shared live state.

```mermaid
flowchart TD
    A[React Application] --> B[Authentication Provider]
    B --> C[Protected Routes]
    C --> D[Dashboard Layout]

    D --> E[Manager Dashboard]
    D --> F[Waiter Dashboard]
    D --> G[Live Floor]
    D --> H[Spatial View]
    D --> I[Analytics]
    D --> J[Settings]

    K[Live Provider] --> E
    K --> F
    K --> G
    K --> H

    L[REST API] --> K
    M[WebSocket] --> K
```

### Frontend Layers

| Directory | Responsibility |
|---|---|
| `components/` | Reusable UI components |
| `pages/` | Application screens |
| `layouts/` | Shared page layouts |
| `routes/` | Application routing and access control |
| `hooks/` | Reusable application logic |
| `services/` | Backend communication |
| `config/` | Application configuration |
| `types/` | TypeScript data contracts |
| `styles/` | Global design and styling |

### Live State Management

The shared LiveProvider coordinates live restaurant information
received from backend APIs and WebSocket connections.

This provides consistent table information across application pages.

REST requests support initialization and fallback when live
communication is unavailable.

### 2D Visualization

The two-dimensional floor plan represents restaurant tables using
layout coordinates and current backend states.

### 3D Visualization

The spatial view uses Three.js, React Three Fiber, and Drei to
represent the restaurant layout in an interactive 3D environment.

The visualization uses restaurant layout information and live table
states rather than independently generating detection results.

## 9. Authentication and Authorization

TableSense supports JWT-based authentication and role-based access.

### User Roles

| Capability | Manager | Waiter |
|---|---|---|
| Restaurant overview | Yes | Restricted |
| Staff management | Yes | No |
| Analytics | Yes | No |
| Restaurant settings | Yes | No |
| Assigned table management | Yes | Yes |
| Service and cleaning actions | Yes | Yes |
| Account management | Yes | Yes |

Actual permissions are enforced by the backend.

### Authentication Flow

```mermaid
sequenceDiagram
    participant U as User
    participant F as Frontend
    participant B as Backend

    U->>F: Submit credentials
    F->>B: POST /api/login
    B->>B: Validate credentials
    B-->>F: JWT and user information
    F->>B: Authenticated API request
    B->>B: Validate token and permissions
    B-->>F: Authorized response
```

Google OAuth integration is also supported when valid provider
credentials and callback URLs are configured.

Frontend route protection improves the user experience but does not
replace backend authorization.

## 10. Analytics Architecture

The analytics layer transforms stored restaurant activity into
meaningful operational information.

### Analytics Categories

- Table occupancy
- Dining duration
- Hourly restaurant demand
- Staff workload
- Table performance
- Queue waiting estimates
- Historical activity trends

```mermaid
flowchart LR
    A[Stored Events] --> B[Data Processing]
    C[Dining Visits] --> B
    B --> D[Aggregation]
    D --> E[Analytics API]
    E --> F[Dashboard Charts]
```

Analytics results depend on available historical information and
the accuracy of recorded operational events.

## 11. Machine Learning Forecasting

TableSense uses LightGBM for restaurant demand forecasting.

The forecasting module is implemented in:

`analytics/forecast.py`

### Forecasting Pipeline

```mermaid
flowchart TD
    A[Historical Restaurant Activity] --> B[Data Preparation]
    B --> C[Hourly Aggregation]
    C --> D[Feature Engineering]
    D --> E[LightGBM Model]
    E --> F[Demand Forecast]
    F --> G[Staffing Recommendations]
    G --> H[Analytics Dashboard]
```

### Evaluation

Forecasting performance should be evaluated using historical
hold-out data and appropriate error metrics.

Relevant metrics include:

- Mean Absolute Percentage Error (MAPE)
- Weighted Absolute Percentage Error (WAPE)
- Comparison against historical baseline forecasts

Simulated and real-world evaluation results must be reported
separately.

## 12. Alert and Notification Architecture

The backend alert engine identifies operational conditions requiring
staff attention.

### Alert Categories

- Delayed customer service
- Table cleaning requirements
- Escalated service requirements
- Customer seating opportunities

```mermaid
flowchart LR
    A[Table State] --> C[Alert Engine]
    B[Restaurant Settings] --> C
    C --> D[Operational Alert]
    D --> E[WebSocket]
    D --> F[Web Push]
    E --> G[Dashboard]
    F --> H[Staff Device]
```

Web Push notifications require valid VAPID configuration,
browser permission, and a secure execution context.

## 13. API Communication Architecture

| Interface | Communication |
|---|---|
| Vision to Backend | REST API |
| Frontend to Backend | REST API |
| Backend to Frontend | WebSocket |
| Backend to Database | Database access layer |
| Backend to Staff Device | Web Push |
| Forecasting to Application | Forecast output and analytics API |

### Important Endpoints

| Method | Endpoint |
|---|---|
| POST | `/api/events` |
| POST | `/api/events/bulk` |
| POST | `/api/heartbeat` |
| GET | `/api/tables` |
| GET | `/api/layout` |
| GET | `/api/queue` |
| GET | `/api/alerts` |
| POST | `/api/login` |
| GET | `/api/me` |
| GET | `/api/analytics/staffing` |
| GET / PUT | `/api/settings` |
| WS | `/ws` |

Complete API schemas are available through FastAPI documentation
when the backend is running.

## 14. Deployment Architecture

TableSense separates camera processing from the web application.

```mermaid
flowchart TD
    subgraph Restaurant
        A[Camera]
        B[Vision Processing Machine]
        A --> B
    end

    subgraph ApplicationServer
        C[Reverse Proxy]
        D[FastAPI Backend]
        E[PostgreSQL]
        F[Frontend Application]

        C --> D
        C --> F
        D --> E
    end

    B -->|Authenticated Events| C

    G[Manager Browser] -->|HTTPS| C
    H[Waiter Device] -->|HTTPS| C
```

The repository includes Docker Compose configuration for the
frontend, backend, and PostgreSQL services.

Production deployment requires environment-specific validation,
secure credentials, HTTPS, database persistence, and backups.

## 15. Security Architecture

Security controls include:

- JWT-based authentication
- Role-based authorization
- Protected event ingestion
- Environment-based credential management
- OAuth configuration
- Session management
- Restricted account operations
- HTTPS for production environments

### Security Requirements

- Never commit actual environment credentials.
- Rotate any exposed secrets.
- Do not publish restaurant database backups.
- Restrict access to camera streams.
- Validate incoming API requests.
- Enforce permissions at backend endpoints.
- Protect database storage and backups.
- Review dependencies before deployment.

## 16. Privacy Architecture

TableSense focuses on restaurant activity rather than personal
identification.

Operational processing should minimize the retention of
identifiable customer information.

The application primarily requires table identifiers, event
timestamps, occupancy information, and operational states.

Raw footage and exported detection videos must be handled
according to restaurant authorization and privacy requirements.

## 17. Reliability and Error Handling

The architecture includes mechanisms to handle temporary
communication and processing failures.

| Failure | Handling Approach |
|---|---|
| Temporary ingestion failure | Event publishing retries and buffering |
| WebSocket disconnection | Reconnection and REST fallback |
| Invalid authentication | Reject unauthorized access |
| Temporary detection inconsistency | Configurable state hold times |
| Missing historical data | Avoid unsupported analytics conclusions |
| Invalid zone configuration | Review and correct zone mapping |
| Unavailable 3D rendering | Provide an alternative floor visualization |

Failure recovery should be validated through integration tests
before production deployment.

## 18. Scalability Considerations

The modular architecture provides a foundation for future
improvements, including:

- Independent vision processing workers
- Multiple camera streams
- Multiple restaurant locations
- Centralized database infrastructure
- Asynchronous event processing
- Background forecasting jobs
- Distributed application services
- Centralized monitoring and logging

These are architectural extension opportunities and should not
be interpreted as currently implemented distributed features.

## 19. Module Ownership

| Module | Developer |
|---|---|
| Computer Vision | Vishal Kumar Singh |
| Object Detection and Tracking | Vishal Kumar Singh |
| State Estimation | Vishal Kumar Singh |
| Data Processing | Vishal Kumar Singh |
| Machine Learning Forecasting | Vishal Kumar Singh |
| Backend and API Integration | Sristi Gupta |
| Frontend Application | Sristi Gupta |
| Authentication Integration | Sristi Gupta |
| Real-Time Dashboard | Sristi Gupta |
| System Integration | Both Contributors |

Changes to shared interfaces should be reviewed by both
contributors.

## 20. Architecture Principles

TableSense follows these engineering principles:

- Separation of concerns
- Modular software design
- Explicit communication contracts
- Event-driven processing
- Centralized application state
- Configuration-driven behavior
- Role-based access control
- Responsible data handling
- Reproducible development environments
- Measurable model evaluation

---

## Conclusion

TableSense integrates computer vision, machine learning, real-time
communication, and full-stack development into a unified restaurant
monitoring platform.

Its modular architecture provides a foundation for maintaining,
evaluating, and extending individual components while preserving
the integration between vision processing, backend services,
and frontend applications.