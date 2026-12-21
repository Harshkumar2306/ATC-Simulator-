# ATC Simulator — Command Center

A real-time Air Traffic Control (ATC) simulation platform built with **React 19**, **Vite 7**, **Tailwind CSS**, **HTML5 Canvas**, **Node.js**, **Express 5**, **Socket.io 4**, and **MongoDB Atlas**.

**Live Dashboard:** https://atc-simulator-five.vercel.app/

---

## Architecture

```mermaid
graph TD
    subgraph Client ["Frontend (React 19 / Vite 7)"]
        UI["Controller & FIDS UI (2 FPS Throttled)"]
        Canvas["HTML5 Canvas Radar (60 FPS + Offscreen Cache)"]
        Audio["Web Audio + Optional Speech Synthesis"]
        SockClient["Socket.io Client (WS + Polling Fallback)"]
    end

    subgraph Server ["Backend (Node.js / Express 5)"]
        REST["REST API (/login, /health, /api/history, /export, /export/pdf)"]
        SockServer["Socket.io Server (Role Auth + Rate Limit)"]
        GameServer["GameServer (20 Hz Clamped-dt Loop)"]
        Aircraft["Aircraft (Kinematics, Taxi Waypoints, Squawk 7700)"]
        Runway["Runway Mutex (FREE / OCCUPIED / MAINTENANCE)"]
        TCAS["ConflictDetector (TA/RA + Wake Turbulence)"]
        Weather["WeatherSystem (Wind, Storm Cells, Runway Rec)"]
    end

    DB[("MongoDB Atlas (Batched Writes + 24h TTL)")]

    UI <--> SockClient
    Canvas <--> SockClient
    SockClient <-->|"Volatile 20 Hz State + Incremental Logs"| SockServer
    REST --> UI
    SockServer <--> GameServer
    GameServer --> Aircraft
    Aircraft --> Runway
    GameServer --> TCAS
    GameServer --> Weather
    GameServer -.->|"Batched insertMany (5s)"| DB
```

---

## Key Features

- **Interactive 60 FPS HiDPI Radar (`RadarView.jsx`)**
  - Offscreen cached static layer (range rings, 360° compass rose, ILS feathers, `WESTF`/`EASTF` fixes, taxiways, terminal apron gate T-marks `A1–A6`).
  - Smooth native `createConicGradient` radar sweep with **sweep-hit beacon brightening**, rotated jet silhouettes with altitude ground shadows, touchdown smoke puffs, runway rabbit strobes, and thrust/taxi light beams.
  - Calm **hover-only stationary telemetry tag** on desktop (zero jumping labels) with tap-to-peek on touch devices, wheel zoom (`75%–200%`), drag-to-pan, double-click reset, and click-to-vector headings (`VECTOR` / `Shift+Click`).
- **Authoritative 20 Hz Simulation Engine (`server/game/`)**
  - Aviation compass headings (`000°` N, `090°` E matching `09L`, `180°` S, `270°` W matching `27R`).
  - Paved taxiway waypoints, rollout runway lock held until vacating onto taxiway, `TAKEOFF → AIRBORNE` transition above `1,500 ft` so departures are fully vectorable, wide outer holding rings (`28–36 nm`), and safe free-bay gate allocation (`A1–A6`).
  - Unique callsigns & 4-digit octal squawk codes (`7700` on emergency without forcing `300 kt` on final approach).
  - Wake turbulence (`L`/`M`/`H`) performance profiles & expanded TA separation, storm turbulence, off-screen storm pruning, and wind-favored runway recommendation.
- **Role-Based Security & Efficient Pipeline**
  - Separate `CONTROLLER` vs read-only `GUEST` socket roles, per-socket command rate limiting, env-configurable `CORS_ORIGINS`, incremental `'log'` streaming (no 20 Hz log bloat), and volatile state ticks.
  - Fail-soft MongoDB persistence using batched `insertMany()` writes and a 24-hour TTL index.
- **Passenger FIDS Board (`PassengerDashboard.jsx`)**
  - Live ticking clock, field conditions, runway statuses, Route (`ORIGIN / DEST`), Gate (`A1–A6`), active statuses, and recently arrived/departed flights.
- **UTC Corporate Reporting**
  - Streaming **PDF** (`pdfkit`) with UTC timestamps, incident highlighting, routes, and page numbers.
  - Formula-safe RFC-4180 **CSV** including outcome/status, wake category, origin, destination, and gate.
- **Audio & Resilience**
  - Zero-asset Web Audio cues with independent `TA`/`RA` cooldowns, opt-in Web Speech ATC radio readbacks, command rejection toasts, cold-start `/health` retry on login, and a React Error Boundary.

---

## Local Setup

### Prerequisites
- Node.js 18+ (20+ recommended)
- Optional: MongoDB Atlas URI (runs cleanly in memory if unreachable)

### Environment Variables
**`server/.env`** (optional for local dev):
```env
PORT=3001
MONGO_URI=mongodb+srv://<user>:<password>@cluster.mongodb.net/atc_simulator
CORS_ORIGINS=http://localhost:5173
```

**`client/.env`**:
```env
VITE_API_URL=http://localhost:3001
```

### Run Locally
```bash
# Terminal 1 — Backend
cd server && npm install && npm start

# Terminal 2 — Frontend
cd client && npm install && npm run dev
```
Open `http://localhost:5173`.

### Tests, Lint & Build
```bash
npm test      # Backend Jest suite
npm run lint  # Frontend ESLint
npm run build # Frontend Vite production bundle
```

---

## API & Socket Reference

| Protocol | Endpoint / Event | Access | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/login` | Public | Issues ephemeral controller session token (bounded 1,000 FIFO store). |
| `GET` | `/health` | Public | Returns uptime, active flight count, pause state, and DB connection flag. |
| `GET` | `/api/history` | Public | Returns recent MongoDB telemetry snapshots (`?limit=50`, capped at 200). |
| `GET` | `/export` | Public | Streams formula-safe RFC-4180 CSV operations report. |
| `GET` | `/export/pdf` | Public | Streams landscape UTC PDF operations report. |
| `WS` | `gameState` | All | Volatile 20 Hz simulation snapshot (excludes logs). |
| `WS` | `initialLogs` / `log` / `logsCleared` | All | Initial log history + incremental comms stream. |
| `WS` | `command` | Controller only | Directives (`LAND`, `TAKEOFF`, `HOLD`, `EMERGENCY`, `CHANGE_HEADING`, `CHANGE_ALTITUDE`, `CHANGE_SPEED`, `TOGGLE_PAUSE`, `TOGGLE_RUNWAY_MAINTENANCE`, `CLEAR_LOGS`). |
| `WS` | `commandError` | Sender | Emitted when a command is rejected or unauthorized. |
