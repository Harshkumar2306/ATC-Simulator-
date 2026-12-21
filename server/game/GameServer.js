const { performance } = require('perf_hooks');
const Aircraft = require('./Aircraft');
const Runway = require('./Runway');
const ConflictDetector = require('./ConflictDetector');
const WeatherSystem = require('./Weather');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');

class GameServer {
    constructor(io) {
        this.io = io;
        this.aircrafts = new Map();
        this.completedFlights = [];
        this.runways = new Map();
        this.logs = [];
        this.isRunning = false;
        this.paused = false;
        this.tickRate = 50; // ms (20 updates/sec)
        this.lastTickTime = performance.now();
        this.intervals = [];
        this.gateOwners = new Array(Aircraft.GATE_BAYS.length).fill(null);
        this.metrics = {
            landed: 0,
            departed: 0,
            goArounds: 0,
            crashed: 0,
            diverted: 0
        };

        this.addRunway('09L', 'Left Runway');
        this.addRunway('27R', 'Right Runway');

        this.conflictDetector = new ConflictDetector(this);
        this.weather = new WeatherSystem();
        this.conflicts = [];

        this.spawnAircraft('ARRIVAL', { skipDb: true });
        this.spawnAircraft('DEPARTURE', { skipDb: true });
    }

    addRunway(id, name) {
        this.runways.set(id, new Runway(id, name));
    }

    allocateGate(aircraftId) {
        let index = this.gateOwners.findIndex(owner => owner === null);
        if (index === -1) {
            index = Math.floor(Math.random() * Aircraft.GATE_BAYS.length);
        }
        this.gateOwners[index] = aircraftId;
        return {
            index,
            x: Aircraft.GATE_BAYS[index],
            label: `A${index + 1}`
        };
    }

    releaseGate(aircraftId) {
        for (let i = 0; i < this.gateOwners.length; i++) {
            if (this.gateOwners[i] === aircraftId) {
                this.gateOwners[i] = null;
            }
        }
    }

    spawnAircraft(type, options = {}) {
        const normalizedType = type === 'DEPARTURE' ? 'DEPARTURE' : 'ARRIVAL';
        const id = uuidv4();
        const aircraft = new Aircraft(id, normalizedType, this);
        this.aircrafts.set(id, aircraft);
        this.log(`Radar contact: ${aircraft.callsign} [${aircraft.squawk}] (${aircraft.type})`, 'INFO');

        if (!options.skipDb) {
            db.logAircraftState(aircraft);
        }
        return aircraft;
    }

    start() {
        if (this.isRunning) return;
        this.isRunning = true;
        this.lastTickTime = performance.now();

        this.intervals.push(setInterval(() => {
            this.update();
        }, this.tickRate));

        this.intervals.push(setInterval(() => {
            if (!this.paused && this.aircrafts.size < 15) {
                const type = Math.random() > 0.4 ? 'ARRIVAL' : 'DEPARTURE';
                this.spawnAircraft(type);
            }
        }, 25000));

        // Batched MongoDB telemetry flush (1 insertMany round-trip instead of N save() calls)
        this.intervals.push(setInterval(() => {
            if (!this.paused && this.aircrafts.size > 0) {
                const list = Array.from(this.aircrafts.values());
                if (typeof db.logAircraftBatch === 'function') {
                    db.logAircraftBatch(list);
                } else {
                    list.forEach(aircraft => db.logAircraftState(aircraft));
                }
            }
        }, 5000));
    }

    stop() {
        this.isRunning = false;
        this.intervals.forEach(clearInterval);
        this.intervals = [];
    }

    broadcastState(guaranteed = false) {
        const state = this.getState();
        if (!guaranteed && this.io.volatile && typeof this.io.volatile.emit === 'function') {
            this.io.volatile.emit('gameState', state);
        } else {
            this.io.emit('gameState', state);
        }
    }

    update(overrideDt) {
        const now = performance.now();
        let dt = overrideDt !== undefined ? overrideDt : (now - this.lastTickTime) / 1000;
        this.lastTickTime = now;
        // Clamp dt to protect physics against event-loop stalls
        dt = Math.max(0.001, Math.min(0.15, Number.isFinite(dt) ? dt : this.tickRate / 1000));

        if (!this.paused) {
            this.weather.update(dt);

            this.aircrafts.forEach(aircraft => {
                aircraft.update(dt);

                if (aircraft.state === 'FINISHED') {
                    this.aircrafts.delete(aircraft.id);
                    this.releaseGate(aircraft.id);

                    if (aircraft.status === 'CRASHED') {
                        this.metrics.crashed += 1;
                    } else if (aircraft.status === 'DIVERTED/LOST') {
                        this.metrics.diverted += 1;
                    } else if (aircraft.type === 'DEPARTURE') {
                        this.metrics.departed += 1;
                    } else {
                        this.metrics.landed += 1;
                    }

                    this.completedFlights.unshift(aircraft);
                    if (this.completedFlights.length > 100) this.completedFlights.pop();

                    this.log(`Flight ${aircraft.callsign} closed (${aircraft.status || 'FINISHED'}).`, 'INFO');
                }
            });

            this.conflicts = this.conflictDetector.checkConflicts();
        }

        this.broadcastState(false);
    }

    handleCommand(command) {
        if (!command || typeof command !== 'object') {
            return { ok: false, error: 'Malformed command payload.' };
        }
        const { type, aircraftId, payload = {} } = command;

        switch (type) {
            case 'TOGGLE_PAUSE':
                this.paused = !this.paused;
                this.lastTickTime = performance.now();
                this.log(this.paused ? 'SIMULATION PAUSED by controller.' : 'SIMULATION RESUMED.', 'CMD');
                this.broadcastState(true);
                return { ok: true };
            case 'TOGGLE_RUNWAY_MAINTENANCE': {
                const rw = this.runways.get(payload.runwayId);
                if (!rw) return { ok: false, error: `Unknown runway ${payload.runwayId}.` };
                const enable = rw.status !== 'MAINTENANCE';
                if (rw.setMaintenance(enable)) {
                    this.log(`Runway ${rw.id} ${enable ? 'CLOSED for maintenance' : 'REOPENED for operations'}.`, enable ? 'WARN' : 'CMD');
                    this.broadcastState(true);
                    return { ok: true };
                }
                const msg = `Runway ${rw.id} is occupied and cannot enter maintenance.`;
                this.log(`Negative: ${msg}`, 'WARN');
                this.broadcastState(true);
                return { ok: false, error: msg };
            }
            case 'CLEAR_LOGS':
                this.logs = [];
                this.io.emit('logsCleared');
                return { ok: true };
        }

        const aircraft = this.aircrafts.get(aircraftId);
        if (!aircraft) return { ok: false, error: 'Flight is no longer active.' };

        switch (type) {
            case 'LAND':
                if (aircraft.land(payload.runwayId)) {
                    this.log(`${aircraft.callsign}, cleared ILS approach Runway ${payload.runwayId}.`, 'CMD');
                    return { ok: true };
                }
                this.log(`Unable: ${aircraft.callsign} cannot land on ${payload.runwayId} (runway unavailable or invalid state).`, 'WARN');
                return { ok: false, error: `${aircraft.callsign} cannot land on ${payload.runwayId} right now.` };
            case 'TAKEOFF':
                if (aircraft.takeoff(payload.runwayId)) {
                    this.log(`${aircraft.callsign}, taxi and cleared for takeoff Runway ${payload.runwayId}.`, 'CMD');
                    return { ok: true };
                }
                this.log(`Unable: ${aircraft.callsign} cannot depart on ${payload.runwayId} (runway unavailable or invalid state).`, 'WARN');
                return { ok: false, error: `${aircraft.callsign} cannot depart on ${payload.runwayId} right now.` };
            case 'HOLD':
                if (aircraft.hold()) {
                    this.metrics.goArounds += 1;
                    this.log(`${aircraft.callsign}, execute missed approach, climb and maintain 3000ft.`, 'WARN');
                    return { ok: true };
                }
                this.log(`Unable: ${aircraft.callsign} is not on approach.`, 'WARN');
                return { ok: false, error: `${aircraft.callsign} is not on approach.` };
            case 'EMERGENCY':
                aircraft.declareEmergency();
                this.log(`MAYDAY: ${aircraft.callsign} declared IN-FLIGHT EMERGENCY (SQ 7700)!`, 'CRITICAL');
                return { ok: true };
            case 'CHANGE_HEADING':
                if (aircraft.setHeading(payload.heading)) {
                    const hdg = Math.round(aircraft.targetHeading).toString().padStart(3, '0');
                    this.log(`${aircraft.callsign}, fly heading ${hdg}.`, 'CMD');
                    return { ok: true };
                }
                return { ok: false, error: 'Heading commands require airborne flight.' };
            case 'CHANGE_ALTITUDE':
                if (aircraft.setAltitude(payload.altitude)) {
                    this.log(`${aircraft.callsign}, climb/descend to ${Math.round(aircraft.targetAltitude)}ft.`, 'CMD');
                    return { ok: true };
                }
                return { ok: false, error: 'Altitude commands require airborne flight.' };
            case 'CHANGE_SPEED':
                if (aircraft.setSpeed(payload.speed)) {
                    this.log(`${aircraft.callsign}, maintain ${Math.round(aircraft.targetSpeed)} knots.`, 'CMD');
                    return { ok: true };
                }
                return { ok: false, error: 'Speed commands require airborne flight.' };
            default:
                return { ok: false, error: `Unsupported command: ${String(type)}` };
        }
    }

    log(message, level = 'INFO') {
        const logEntry = {
            id: uuidv4(),
            timestamp: new Date().toISOString(),
            level,
            message
        };
        this.logs.push(logEntry);
        if (this.logs.length > 80) this.logs.shift();
        this.io.emit('log', logEntry);
    }

    getState() {
        return {
            aircrafts: Array.from(this.aircrafts.values()).map(a => a.toJSON()),
            runways: Array.from(this.runways.values()).map(r => r.toJSON()),
            weather: this.weather.toJSON(),
            conflicts: this.conflicts || [],
            paused: this.paused,
            metrics: this.metrics,
            recentCompleted: this.completedFlights.slice(0, 6).map(a => ({
                id: a.id,
                callsign: a.callsign,
                type: a.type,
                origin: a.origin,
                dest: a.dest,
                gate: a.gate,
                status: a.status,
                targetRunway: a.targetRunway,
                spawnTime: a.spawnTime,
                actionTime: a.actionTime
            }))
        };
    }
}

module.exports = GameServer;
