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
        this.tickRate = 50; // ms (20 updates/sec)
        this.intervals = []; // Tracked so the simulation can be cleanly stopped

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
        const id = uuidv4();
        const aircraft = new Aircraft(id, type, this);
        this.aircrafts.set(id, aircraft);
        this.log(`New aircraft detected: ${aircraft.callsign}`);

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

        // Randomly spawn aircraft every 25 seconds
        this.intervals.push(setInterval(() => {
            if (this.aircrafts.size < 15) {
                const type = Math.random() > 0.4 ? 'ARRIVAL' : 'DEPARTURE';
                this.spawnAircraft(type);
            }
        }, 25000));

        // Database Logging Interval (Every 5 seconds)
        this.intervals.push(setInterval(() => {
            this.aircrafts.forEach(aircraft => {
                db.logAircraftState(aircraft);
            });
        }, 5000));
    }

    stop() {
        this.isRunning = false;
        this.intervals.forEach(clearInterval);
        this.intervals = [];
    }

    update() {
        // Update weather
        this.weather.update(this.tickRate / 1000);

        // Update all aircraft
        this.aircrafts.forEach(aircraft => {
            aircraft.update(this.tickRate / 1000);

            // Cleanup finished aircraft
            if (aircraft.state === 'FINISHED') {
                this.aircrafts.delete(aircraft.id);

                // Add to history
                this.completedFlights.unshift(aircraft);
                if (this.completedFlights.length > 100) this.completedFlights.pop(); // Keep last 100 completed

                this.log(`Aircraft ${aircraft.callsign} has left airspace/parked.`);
            }
        });

        // Check conflicts
        this.conflicts = this.conflictDetector.checkConflicts();

        // Broadcast state
        this.io.emit('gameState', this.getState());
    }

    handleCommand(command) {
        const { type, aircraftId, payload } = command;
        const aircraft = this.aircrafts.get(aircraftId);

        if (!aircraft) return;

        switch (type) {
            case 'LAND':
                if (aircraft.land(payload.runwayId)) {
                    this.log(`Command: ${aircraft.callsign} cleared to land on ${payload.runwayId}`);
                } else {
                    this.log(`Negative: ${aircraft.callsign} cannot land on ${payload.runwayId} (runway occupied or invalid state)`);
                }
                break;
            case 'TAKEOFF':
                if (aircraft.takeoff(payload.runwayId)) {
                    this.log(`Command: ${aircraft.callsign} cleared for takeoff on ${payload.runwayId}`);
                } else {
                    this.log(`Negative: ${aircraft.callsign} cannot depart on ${payload.runwayId} (runway occupied or invalid state)`);
                }
                break;
            case 'HOLD':
                if (aircraft.hold()) {
                    this.log(`Command: ${aircraft.callsign} going around, placed in holding pattern`);
                } else {
                    this.log(`Negative: ${aircraft.callsign} cannot hold (not on approach)`);
                }
                break;
            case 'EMERGENCY':
                aircraft.declareEmergency();
                this.log(`ALERT: ${aircraft.callsign} declared EMERGENCY!`);
                break;
            case 'CHANGE_HEADING':
                if (aircraft.setHeading(payload.heading)) {
                    this.log(`Command: ${aircraft.callsign} turning to heading ${Math.round(payload.heading)}`);
                }
                break;
            case 'CHANGE_ALTITUDE':
                if (aircraft.setAltitude(payload.altitude)) {
                    this.log(`Command: ${aircraft.callsign} changing altitude to ${Math.round(payload.altitude)}ft`);
                }
                break;
        }
    }

    log(message) {
        const logEntry = {
            id: uuidv4(),
            timestamp: new Date().toISOString(),
            message
        };
        this.logs.push(logEntry);
        if (this.logs.length > 50) this.logs.shift(); // Keep last 50
        this.io.emit('log', logEntry);
    }

    getState() {
        return {
            aircrafts: Array.from(this.aircrafts.values()).map(a => a.toJSON()),
            runways: Array.from(this.runways.values()).map(r => r.toJSON()),
            weather: this.weather.toJSON(),
            conflicts: this.conflicts || [],
            logs: this.logs
        };
    }
}

module.exports = GameServer;
