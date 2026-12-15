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
        this.simSpeed = 1; // 1x, 2x, 4x
        this.tickRate = 50; // ms (20 updates/sec)
        this.intervals = []; // Tracked so the simulation can be cleanly stopped
        this.metrics = {
            landed: 0,
            departed: 0,
            goArounds: 0,
            crashed: 0,
            diverted: 0,
            score: 0
        };

        // Initialize Runways
        this.addRunway('09L', 'Left Runway');
        this.addRunway('27R', 'Right Runway');

        this.conflictDetector = new ConflictDetector(this);
        this.weather = new WeatherSystem();
        this.conflicts = [];

        // Spawn some initial aircraft for testing
        this.spawnAircraft('ARRIVAL');
        this.spawnAircraft('DEPARTURE');
    }

    addRunway(id, name) {
        this.runways.set(id, new Runway(id, name));
    }

    spawnAircraft(type) {
        const normalizedType = type === 'DEPARTURE' ? 'DEPARTURE' : 'ARRIVAL';
        const id = uuidv4();
        const aircraft = new Aircraft(id, normalizedType, this);
        this.aircrafts.set(id, aircraft);
        this.log(`Radar contact: ${aircraft.callsign} [${aircraft.squawk}] (${aircraft.type})`, 'INFO');

        // Log initial state
        db.logAircraftState(aircraft);
        return aircraft;
    }

    start() {
        if (this.isRunning) return;
        this.isRunning = true;

        this.intervals.push(setInterval(() => {
            this.update();
        }, this.tickRate));

        // Randomly spawn aircraft every 25 seconds (respecting pause)
        this.intervals.push(setInterval(() => {
            if (!this.paused && this.aircrafts.size < 15) {
                const type = Math.random() > 0.4 ? 'ARRIVAL' : 'DEPARTURE';
                this.spawnAircraft(type);
            }
        }, 25000));

        // Database Logging Interval (Every 5 seconds)
        this.intervals.push(setInterval(() => {
            if (!this.paused) {
                this.aircrafts.forEach(aircraft => {
                    db.logAircraftState(aircraft);
                });
            }
        }, 5000));
    }

    stop() {
        this.isRunning = false;
        this.intervals.forEach(clearInterval);
        this.intervals = [];
    }

    update() {
        if (!this.paused) {
            const dt = (this.tickRate / 1000) * this.simSpeed;

            // Update weather
            this.weather.update(dt);

            // Update all aircraft
            this.aircrafts.forEach(aircraft => {
                aircraft.update(dt);

                // Cleanup finished aircraft
                if (aircraft.state === 'FINISHED') {
                    this.aircrafts.delete(aircraft.id);

                    // Update KPIs
                    if (aircraft.status === 'CRASHED') {
                        this.metrics.crashed += 1;
                        this.metrics.score = Math.max(0, this.metrics.score - 500);
                    } else if (aircraft.status === 'DIVERTED/LOST') {
                        this.metrics.diverted += 1;
                        this.metrics.score = Math.max(0, this.metrics.score - 100);
                    } else if (aircraft.type === 'DEPARTURE') {
                        this.metrics.departed += 1;
                        this.metrics.score += 150;
                    } else {
                        this.metrics.landed += 1;
                        this.metrics.score += aircraft.emergency ? 300 : 200;
                    }

                    // Add to history
                    this.completedFlights.unshift(aircraft);
                    if (this.completedFlights.length > 100) this.completedFlights.pop(); // Keep last 100 completed

                    this.log(`Flight ${aircraft.callsign} closed (${aircraft.status || 'FINISHED'}).`, 'INFO');
                }
            });

            // Check conflicts
            this.conflicts = this.conflictDetector.checkConflicts();
        }

        // Broadcast state
        this.io.emit('gameState', this.getState());
    }

    handleCommand(command) {
        if (!command || typeof command !== 'object') return;
        const { type, aircraftId, payload = {} } = command;

        // System-wide commands (no aircraftId required)
        switch (type) {
            case 'TOGGLE_PAUSE':
                this.paused = !this.paused;
                this.log(this.paused ? 'SIMULATION PAUSED by controller.' : 'SIMULATION RESUMED.', 'CMD');
                this.io.emit('gameState', this.getState());
                return;
            case 'SET_SIM_SPEED': {
                const spd = Number(payload.speed);
                if ([1, 2, 4].includes(spd)) {
                    this.simSpeed = spd;
                    this.log(`Simulation time scale set to ${spd}x.`, 'CMD');
                    this.io.emit('gameState', this.getState());
                }
                return;
            }
            case 'SPAWN_AIRCRAFT':
                if (this.aircrafts.size >= 20) {
                    this.log('Airspace at maximum capacity (20 flights).', 'WARN');
                } else {
                    this.spawnAircraft(payload.flightType);
                }
                this.io.emit('gameState', this.getState());
                return;
            case 'TOGGLE_RUNWAY_MAINTENANCE': {
                const rw = this.runways.get(payload.runwayId);
                if (!rw) return;
                const enable = rw.status !== 'MAINTENANCE';
                if (rw.setMaintenance(enable)) {
                    this.log(`Runway ${rw.id} ${enable ? 'CLOSED for maintenance' : 'REOPENED for operations'}.`, enable ? 'WARN' : 'CMD');
                } else {
                    this.log(`Negative: Runway ${rw.id} is currently occupied and cannot enter maintenance.`, 'WARN');
                }
                this.io.emit('gameState', this.getState());
                return;
            }
            case 'CLEAR_LOGS':
                this.logs = [];
                this.io.emit('gameState', this.getState());
                return;
        }

        const aircraft = this.aircrafts.get(aircraftId);
        if (!aircraft) return;

        switch (type) {
            case 'LAND':
                if (aircraft.land(payload.runwayId)) {
                    this.log(`${aircraft.callsign}, cleared ILS approach Runway ${payload.runwayId}.`, 'CMD');
                } else {
                    this.log(`Unable: ${aircraft.callsign} cannot land on ${payload.runwayId} (runway unavailable or invalid state).`, 'WARN');
                }
                break;
            case 'TAKEOFF':
                if (aircraft.takeoff(payload.runwayId)) {
                    this.log(`${aircraft.callsign}, taxi and cleared for takeoff Runway ${payload.runwayId}.`, 'CMD');
                } else {
                    this.log(`Unable: ${aircraft.callsign} cannot depart on ${payload.runwayId} (runway unavailable or invalid state).`, 'WARN');
                }
                break;
            case 'HOLD':
                if (aircraft.hold()) {
                    this.metrics.goArounds += 1;
                    this.log(`${aircraft.callsign}, execute missed approach, climb and maintain 3000ft.`, 'WARN');
                } else {
                    this.log(`Unable: ${aircraft.callsign} is not on approach.`, 'WARN');
                }
                break;
            case 'EMERGENCY':
                aircraft.declareEmergency();
                this.log(`MAYDAY: ${aircraft.callsign} declared IN-FLIGHT EMERGENCY!`, 'CRITICAL');
                break;
            case 'CHANGE_HEADING':
                if (aircraft.setHeading(payload.heading)) {
                    const hdg = Math.round(aircraft.targetHeading).toString().padStart(3, '0');
                    this.log(`${aircraft.callsign}, fly heading ${hdg}.`, 'CMD');
                }
                break;
            case 'CHANGE_ALTITUDE':
                if (aircraft.setAltitude(payload.altitude)) {
                    this.log(`${aircraft.callsign}, climb/descend to ${Math.round(aircraft.targetAltitude)}ft.`, 'CMD');
                }
                break;
            case 'CHANGE_SPEED':
                if (aircraft.setSpeed(payload.speed)) {
                    this.log(`${aircraft.callsign}, maintain ${Math.round(aircraft.targetSpeed)} knots.`, 'CMD');
                }
                break;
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
        if (this.logs.length > 80) this.logs.shift(); // Keep last 80
        this.io.emit('log', logEntry);
    }

    getState() {
        return {
            aircrafts: Array.from(this.aircrafts.values()).map(a => a.toJSON()),
            runways: Array.from(this.runways.values()).map(r => r.toJSON()),
            weather: this.weather.toJSON(),
            conflicts: this.conflicts || [],
            logs: this.logs,
            paused: this.paused,
            simSpeed: this.simSpeed,
            metrics: this.metrics
        };
    }
}

module.exports = GameServer;
