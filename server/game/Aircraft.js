const AIRLINES = ['AA', 'UA', 'DL', 'BA', 'LH', 'AF', 'EK', 'SQ'];
const AIRPORTS = ['JFK', 'LAX', 'ORD', 'LHR', 'CDG', 'FRA', 'DXB', 'SIN', 'HND', 'SFO', 'AMS', 'YYZ'];
const HOME_AIRPORT = 'ATC';
const GATE_BAYS = [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5];
const LOW_FUEL_SEC = 120;
const CRITICAL_FUEL_SEC = 60;

class Aircraft {
    constructor(id, type, gameServer) {
        this.id = id;
        this.type = type; // 'ARRIVAL' or 'DEPARTURE'
        this.gameServer = gameServer;

        // Timestamps
        this.spawnTime = new Date();
        this.actionTime = null;

        // Unique flight identity & route metadata
        this.callsign = this.generateCallsign();
        this.squawk = this.generateOctalSquawk();
        const remote = AIRPORTS[Math.floor(Math.random() * AIRPORTS.length)];
        this.origin = type === 'ARRIVAL' ? remote : HOME_AIRPORT;
        this.dest = type === 'ARRIVAL' ? HOME_AIRPORT : remote;

        // Initial State
        this.state = type === 'ARRIVAL' ? 'AIRBORNE' : 'PARKED';
        this.stateTime = 0;
        this.emergency = false;

        const wcs = ['L', 'M', 'H']; // Light, Medium, Heavy
        this.wakeCategory = wcs[Math.floor(Math.random() * wcs.length)];

        // Physics
        this.x = 0;
        this.y = 0;
        this.altitude = 0;
        this.speed = 0;
        this.heading = 0;

        this.targetRunway = null;
        this.runwayReleased = true;
        this.runwayHeading = 0;
        this.targetHeading = null;
        this.targetAltitude = null;
        this.targetSpeed = null;
        this.targetX = null;
        this.targetY = null;
        this.approachX = null;
        this.approachY = null;
        this.landingPhase = null;
        this.taxiWaypoints = [];
        this.status = type === 'ARRIVAL' ? 'INBOUND' : 'BOARDING';

        this.fuelMax = type === 'ARRIVAL' ? 300 : 800;
        this.fuel = this.fuelMax;

        // Allocate terminal gate bay (prevents overlapping parked departures)
        if (this.gameServer && typeof this.gameServer.allocateGate === 'function') {
            const slot = this.gameServer.allocateGate(this.id);
            this.gateIndex = slot.index;
            this.gateX = slot.x;
            this.gate = slot.label;
        } else {
            this.gateIndex = 0;
            this.gateX = GATE_BAYS[0];
            this.gate = 'A1';
        }
        this.gateY = 3;

        // Staggered wide outer holding radius (28–36nm) so planes don't pile up over runways
        this.holdRadius = 56 + Math.floor(Math.random() * 4) * 5;

        this.initializePosition();
    }

    generateCallsign() {
        const used = new Set();
        if (this.gameServer && this.gameServer.aircrafts) {
            this.gameServer.aircrafts.forEach(a => used.add(a.callsign));
        }
        for (let attempt = 0; attempt < 25; attempt++) {
            const airline = AIRLINES[Math.floor(Math.random() * AIRLINES.length)];
            const number = Math.floor(Math.random() * 9000) + 1000;
            const cs = `${airline}${number}`;
            if (!used.has(cs)) return cs;
        }
        return `AA${Math.floor(Math.random() * 9000) + 1000}`;
    }

    generateOctalSquawk() {
        const used = new Set(['7700', '7600', '7500', '1200']);
        if (this.gameServer && this.gameServer.aircrafts) {
            this.gameServer.aircrafts.forEach(a => used.add(a.squawk));
        }
        for (let attempt = 0; attempt < 30; attempt++) {
            let code = '';
            for (let d = 0; d < 4; d++) {
                code += Math.floor(Math.random() * 8).toString();
            }
            if (code !== '0000' && !used.has(code)) return code;
        }
        return '4321';
    }

    getApproachSpeed() {
        if (this.wakeCategory === 'H') return 148;
        if (this.wakeCategory === 'L') return 122;
        return 135;
    }

    initializePosition() {
        if (this.type === 'ARRIVAL') {
            const angle = Math.random() * Math.PI * 2;
            const distance = 90;
            this.x = Math.cos(angle) * distance;
            this.y = Math.sin(angle) * distance;
            this.altitude = 18000 + Math.floor(Math.random() * 7) * 2000;
            this.speed = this.wakeCategory === 'H' ? 260 : this.wakeCategory === 'L' ? 230 : 250;

            const centerHeading = Aircraft.vectorToHeading(-this.x, -this.y);
            const side = Math.random() < 0.5 ? -1 : 1;
            const offset = side * (18 + Math.random() * 10);
            this.heading = Aircraft.normalizeHeading(centerHeading + offset);
        } else {
            this.x = this.gateX;
            this.y = this.gateY;
            this.altitude = 0;
            this.speed = 0;
            this.heading = 0;
        }
    }

    static normalizeHeading(h) {
        return ((h % 360) + 360) % 360;
    }

    static vectorToHeading(dx, dy) {
        return Aircraft.normalizeHeading(Math.atan2(dy, dx) * (180 / Math.PI) + 90);
    }

    static headingToRadians(h) {
        return (h - 90) * (Math.PI / 180);
    }

    static turnToward(current, target, turnRate, dt) {
        let diff = target - current;
        while (diff > 180) diff -= 360;
        while (diff < -180) diff += 360;

        if (Math.abs(diff) <= Math.max(2, turnRate * dt)) {
            return Aircraft.normalizeHeading(target);
        }
        return Aircraft.normalizeHeading(current + Math.sign(diff) * turnRate * dt);
    }

    setState(newState) {
        if (this.state !== newState) {
            this.state = newState;
            this.stateTime = 0;
        }
    }

    releaseRunway() {
        if (this.targetRunway && !this.runwayReleased) {
            const rw = this.gameServer.runways.get(this.targetRunway);
            if (rw && rw.occupiedBy === this.id) rw.release();
        }
        this.runwayReleased = true;
    }

    releaseGate() {
        if (this.gameServer && typeof this.gameServer.releaseGate === 'function') {
            this.gameServer.releaseGate(this.id);
        }
    }

    update(dt) {
        if (this.state === 'FINISHED') return;

        this.stateTime += dt;

        // Parked arrivals clear from gate after 5 seconds
        if (this.state === 'PARKED' && this.type === 'ARRIVAL' && this.actionTime && this.stateTime > 5) {
            this.status = 'ARRIVED';
            this.releaseGate();
            this.setState('FINISHED');
            return;
        }

        if (this.state === 'AIRBORNE' || this.state === 'LANDING' || this.state === 'TAKEOFF' || this.state === 'TAXIING' || this.state === 'TAXI_OUT') {

            if (this.state === 'AIRBORNE' || this.state === 'LANDING') {
                const burnFactor = this.wakeCategory === 'H' ? 1.1 : this.wakeCategory === 'L' ? 0.9 : 1.0;
                this.fuel -= dt * burnFactor;

                if (this.fuel < CRITICAL_FUEL_SEC && !this.emergency && this.fuel > 0) {
                    this.gameServer.log(`BINGO FUEL: ${this.callsign} has critical fuel levels! MAYDAY declared (SQ 7700).`, 'CRITICAL');
                    this.declareEmergency();
                }

                if (this.fuel <= 0) {
                    this.fuel = 0;
                    this.altitude -= 3000 * dt;
                    if (this.altitude <= 0) {
                        this.altitude = 0;
                        this.speed = 0;
                        this.releaseRunway();
                        this.releaseGate();
                        this.setState('FINISHED');
                        this.status = 'CRASHED';
                        this.gameServer.log(`CRITICAL: ${this.callsign} HAS CRASHED DUE TO FUEL EXHAUSTION!`, 'CRITICAL');
                        return;
                    }
                }

                // Wind drift & storm turbulence
                if (this.gameServer && this.gameServer.weather) {
                    const wind = this.gameServer.weather.getWindVector();
                    // Compensate slightly on final approach so planes stay aligned with centerline
                    const driftScale = this.state === 'LANDING' && this.landingPhase === 'FINAL' ? 0.15 : 1.0;
                    this.x += wind.x * driftScale * dt;
                    this.y += wind.y * driftScale * dt;

                    for (const storm of this.gameServer.weather.stormCells) {
                        const dx = this.x - storm.x;
                        const dy = this.y - storm.y;
                        if (Math.hypot(dx, dy) < storm.radius) {
                            // Subtle heading turbulence proportional to storm intensity
                            if (this.state === 'AIRBORNE') {
                                this.heading = Aircraft.normalizeHeading(
                                    this.heading + (Math.random() - 0.5) * storm.intensity * 8 * dt
                                );
                            }
                            if (Math.random() < 0.05 * dt && !this.emergency) {
                                this.gameServer.log(`TURBULENCE ALERT: ${this.callsign} entered ${storm.intensity === 3 ? 'SEVERE' : 'convective'} storm cell!`, 'WARN');
                                if (storm.intensity === 3 && Math.random() < 0.1) {
                                    this.declareEmergency();
                                    this.gameServer.log(`MAYDAY: ${this.callsign} declaring emergency due to severe weather damage!`, 'CRITICAL');
                                }
                            }
                        }
                    }
                }
            }

            // Target Heading Adjustment
            if (this.targetHeading !== null && this.state === 'AIRBORNE') {
                const turnRate = this.wakeCategory === 'H' ? 14 : this.wakeCategory === 'L' ? 22 : 18;
                this.heading = Aircraft.turnToward(this.heading, this.targetHeading, turnRate, dt);
            }

            // Target Altitude Adjustment
            if (this.targetAltitude !== null && this.state === 'AIRBORNE' && this.fuel > 0) {
                const climbRate = this.wakeCategory === 'H' ? 450 : this.wakeCategory === 'L' ? 600 : 520;
                if (Math.abs(this.altitude - this.targetAltitude) < 50) {
                    this.altitude = this.targetAltitude;
                } else if (this.altitude < this.targetAltitude) {
                    this.altitude += climbRate * dt;
                } else {
                    this.altitude -= climbRate * dt;
                }
            }

            // Target Speed Adjustment
            if (this.targetSpeed !== null && this.state === 'AIRBORNE' && !this.emergency) {
                if (Math.abs(this.speed - this.targetSpeed) < 2) {
                    this.speed = this.targetSpeed;
                } else if (this.speed < this.targetSpeed) {
                    this.speed += 25 * dt;
                } else {
                    this.speed -= 25 * dt;
                }
            }

            // Move based on aviation compass heading and speed
            const moveSpeed = (this.speed / 100) * 2;
            const rad = Aircraft.headingToRadians(this.heading);
            this.x += Math.cos(rad) * moveSpeed * dt;
            this.y += Math.sin(rad) * moveSpeed * dt;

            // Arrival smooth roaming & wide outer holding pattern if unassigned
            if (this.type === 'ARRIVAL' && this.state === 'AIRBORNE' && !this.targetRunway) {
                const dist = Math.hypot(this.x, this.y);
                const holdR = this.holdRadius || 60;
                if (this.targetHeading === null) {
                    if (dist < holdR) {
                        const radialFromCenter = Aircraft.vectorToHeading(this.x, this.y);
                        const orbitHeading = Aircraft.normalizeHeading(radialFromCenter + 90 + (holdR - dist) * 1.5);
                        this.heading = Aircraft.turnToward(this.heading, orbitHeading, 16, dt);
                        this.status = 'HOLDING';
                    } else if (dist > 88 && dist < 115) {
                        const inward = Aircraft.vectorToHeading(-this.x, -this.y);
                        this.heading = Aircraft.turnToward(this.heading, inward, 16, dt);
                    }
                }
            }

            // Landing Logic
            if (this.state === 'LANDING') {
                const dxRunway = this.targetX - this.x;
                const dyRunway = this.targetY - this.y;
                const distToRunway = Math.hypot(dxRunway, dyRunway);

                const angleToRunway = Aircraft.vectorToHeading(dxRunway, dyRunway);
                let diffRunway = Math.abs(angleToRunway - this.runwayHeading);
                if (diffRunway > 180) diffRunway = 360 - diffRunway;
                const passedThreshold = (distToRunway > 0.5 && diffRunway > 90);
                const finalSpd = this.getApproachSpeed();

                if (this.landingPhase === 'APPROACH') {
                    this.status = 'ON APPROACH';
                    if (this.speed > 175) this.speed = Math.max(175, this.speed - 25 * dt);

                    if (this.altitude > 3500) {
                        this.altitude = Math.max(3500, this.altitude - 1600 * dt);
                    }

                    const dx = this.approachX - this.x;
                    const dy = this.approachY - this.y;
                    const distToApproach = Math.hypot(dx, dy);

                    if (distToApproach < 6) {
                        if (this.altitude <= 4200) {
                            this.landingPhase = 'FINAL';
                            this.status = 'FINAL APPROACH';
                        } else {
                            // Wider descending orbit if cleared from high altitude close-in
                            this.altitude = Math.max(3500, this.altitude - 1800 * dt);
                            this.heading = Aircraft.normalizeHeading(this.heading + 36 * dt);
                        }
                    } else {
                        const bearingToFix = Aircraft.vectorToHeading(dx, dy);
                        this.heading = Aircraft.turnToward(this.heading, bearingToFix, 40, dt);
                    }
                } else {
                    this.status = 'FINAL APPROACH';
                    const targetFinalSpd = distToRunway < 10 ? finalSpd : Math.max(finalSpd, 160);
                    if (this.speed > targetFinalSpd) {
                        this.speed = Math.max(targetFinalSpd, this.speed - 22 * dt);
                    }

                    if (passedThreshold) {
                        this.altitude -= 1500 * dt;
                    } else {
                        const targetGlideAlt = distToRunway * 80;
                        if (this.altitude > targetGlideAlt) {
                            this.altitude = Math.max(targetGlideAlt, this.altitude - 1350 * dt);
                        } else {
                            this.altitude = targetGlideAlt;
                        }
                    }
                    if (this.altitude < 0) this.altitude = 0;

                    if (distToRunway < 2 || passedThreshold) {
                        this.heading = Aircraft.turnToward(this.heading, this.runwayHeading, 80, dt);
                    } else {
                        this.heading = Aircraft.turnToward(this.heading, angleToRunway, 55, dt);
                    }
                }

                // Touchdown (keeps runway lock through ROLLOUT until vacating onto taxiway)
                if ((distToRunway < 2 || passedThreshold) && this.altitude <= 60) {
                    this.altitude = 0;
                    this.speed = this.getApproachSpeed();
                    this.heading = this.runwayHeading;
                    this.landingPhase = null;
                    this.status = 'ROLLOUT';
                    const exitX = this.targetRunway === '09L' ? 10 : -10;
                    this.taxiWaypoints = [
                        { x: exitX, y: 3 },
                        { x: this.gateX, y: this.gateY }
                    ];
                    this.setState('TAXIING');
                    this.gameServer.log(`TOUCHDOWN: ${this.callsign} on RWY ${this.targetRunway} (rolling out).`, 'INFO');
                }
            }

            // Taxi In Logic (Arrivals: hold runway lock during ROLLOUT, release once vacating onto taxiway)
            if (this.state === 'TAXIING') {
                if (this.stateTime > 12) {
                    this.releaseRunway();
                    this.releaseGate();
                    this.status = 'ARRIVED';
                    this.setState('FINISHED');
                    return;
                }

                if (this.speed > 42) {
                    this.speed = Math.max(42, this.speed - 28 * dt);
                    this.status = 'ROLLOUT';
                } else {
                    // Aircraft has vacated onto the taxiway — runway is now safe & free
                    if (!this.runwayReleased) {
                        this.releaseRunway();
                        this.gameServer.log(`RWY ${this.targetRunway} vacated by ${this.callsign}.`, 'INFO');
                    }

                    this.status = 'TAXIING TO GATE';
                    const wp = this.taxiWaypoints[0] || { x: this.gateX, y: this.gateY };
                    const dx = wp.x - this.x;
                    const dy = wp.y - this.y;
                    const distToWp = Math.hypot(dx, dy);

                    if (distToWp < 1.1) {
                        if (this.taxiWaypoints.length > 1) {
                            this.taxiWaypoints.shift();
                        } else {
                            this.x = this.gateX;
                            this.y = this.gateY;
                            this.heading = 0;
                            this.setState('PARKED');
                            this.speed = 0;
                            this.taxiWaypoints = [];
                            this.status = 'AT GATE';
                        }
                    } else {
                        if (this.speed > 38) this.speed = Math.max(38, this.speed - 12 * dt);
                        const bearing = Aircraft.vectorToHeading(dx, dy);
                        this.heading = Aircraft.turnToward(this.heading, bearing, 105, dt);
                    }
                }
            }

            // Taxi Out Logic (Departures: follow paved taxiway waypoints to threshold)
            if (this.state === 'TAXI_OUT') {
                this.status = 'TAXIING TO RWY';
                const distToThreshold = Math.hypot(this.targetX - this.x, this.targetY - this.y);
                const wp = this.taxiWaypoints[0] || { x: this.targetX, y: this.targetY };
                const dx = wp.x - this.x;
                const dy = wp.y - this.y;
                const distToWp = Math.hypot(dx, dy);

                if (distToThreshold < 1.1) {
                    this.x = this.targetX;
                    this.y = this.targetY;
                    this.taxiWaypoints = [];
                    this.releaseGate();
                    this.setState('TAKEOFF');
                    this.status = 'TAKEOFF ROLL';
                    this.heading = this.runwayHeading;
                    this.speed = 45;
                } else if (distToWp < 1.1 && this.taxiWaypoints.length > 1) {
                    this.taxiWaypoints.shift();
                } else {
                    const bearing = Aircraft.vectorToHeading(dx, dy);
                    this.heading = Aircraft.turnToward(this.heading, bearing, 120, dt);
                }
            }

            // Takeoff Logic (transitions cleanly to AIRBORNE above 1500ft so controller can vector!)
            if (this.state === 'TAKEOFF') {
                const accel = this.wakeCategory === 'H' ? 26 : this.wakeCategory === 'L' ? 34 : 30;
                if (this.speed < 250) this.speed = Math.min(250, this.speed + accel * dt);

                if (this.speed > 150) {
                    const climbRate = 480 + Math.min(480, (this.speed - 150) * 5);
                    this.altitude += climbRate * dt;
                    this.status = 'CLIMBING';
                }

                // Release the runway after 8 seconds of rolling
                if (this.stateTime > 8) {
                    this.releaseRunway();
                }

                // Hand over into controllable AIRBORNE flight once safely climbing past 1,500 ft
                if (this.altitude >= 1500 && this.runwayReleased) {
                    this.setState('AIRBORNE');
                    this.status = 'CLIMBING';
                    this.targetHeading = Aircraft.normalizeHeading(this.heading);
                    this.targetAltitude = 18000;
                    this.targetSpeed = 250;
                }
            }

            // Out-of-bounds garbage collection
            const distFromCenter = Math.hypot(this.x, this.y);
            if (distFromCenter > 120) {
                this.releaseRunway();
                this.releaseGate();
                this.setState('FINISHED');
                if (this.type === 'ARRIVAL') {
                    this.status = 'DIVERTED/LOST';
                    this.gameServer.log(`LOST RADAR CONTACT: ${this.callsign} has left the airspace.`, 'WARN');
                } else {
                    this.status = 'DEPARTED';
                    this.gameServer.log(`HANDOFF: ${this.callsign} departed the airspace. Radar handoff complete.`, 'INFO');
                }
            }
        }
    }

    land(runwayId) {
        if (this.type !== 'ARRIVAL') return false;
        if (this.state !== 'AIRBORNE' && this.state !== 'LANDING') return false;
        if (this.state === 'LANDING' && this.targetRunway === runwayId) return true;

        const runway = this.gameServer.runways.get(runwayId);
        if (!runway) return false;

        this.releaseRunway();
        if (!runway.occupy(this.id)) return false;

        this.runwayReleased = false;
        this.targetRunway = runwayId;
        this.setState('LANDING');
        this.status = 'ON APPROACH';
        this.actionTime = new Date();

        if (runwayId === '09L') {
            this.targetX = -12;
            this.targetY = -5;
            this.runwayHeading = 90;
            this.approachX = -46;
            this.approachY = -5;
        } else if (runwayId === '27R') {
            this.targetX = 12;
            this.targetY = 11;
            this.runwayHeading = 270;
            this.approachX = 46;
            this.approachY = 11;
        }
        this.landingPhase = 'APPROACH';
        return true;
    }

    takeoff(runwayId) {
        if (this.type !== 'DEPARTURE') return false;
        if (this.state !== 'PARKED') return false;

        const runway = this.gameServer.runways.get(runwayId);
        if (!runway) return false;

        this.releaseRunway();
        if (!runway.occupy(this.id)) return false;

        this.runwayReleased = false;
        this.targetRunway = runwayId;
        this.setState('TAXI_OUT');
        this.status = 'TAXIING TO RWY';
        this.actionTime = new Date();

        if (runwayId === '09L') {
            this.targetX = -12;
            this.targetY = -5;
            this.runwayHeading = 90;
            this.taxiWaypoints = [
                { x: -10, y: 3 },
                { x: -12, y: -5 }
            ];
        } else if (runwayId === '27R') {
            this.targetX = 12;
            this.targetY = 11;
            this.runwayHeading = 270;
            this.taxiWaypoints = [
                { x: 10, y: 3 },
                { x: 12, y: 11 }
            ];
        }

        this.speed = 48;
        return true;
    }

    hold() {
        if (this.state !== 'LANDING') return false;

        this.releaseRunway();
        this.targetRunway = null;
        this.actionTime = null;
        this.landingPhase = null;
        this.targetX = null;
        this.targetY = null;
        this.approachX = null;
        this.approachY = null;
        this.setState('AIRBORNE');
        this.status = 'GO AROUND';
        this.targetHeading = Aircraft.normalizeHeading(this.heading);
        this.targetAltitude = Math.max(this.altitude, 3000);
        return true;
    }

    setHeading(heading) {
        if (this.state !== 'AIRBORNE') return false;
        const h = Number(heading);
        if (!Number.isFinite(h)) return false;
        this.targetHeading = Aircraft.normalizeHeading(h);
        if (this.status === 'HOLDING') this.status = 'VECTORS';
        return true;
    }

    setAltitude(alt) {
        if (this.state !== 'AIRBORNE') return false;
        const a = Number(alt);
        if (!Number.isFinite(a)) return false;
        this.targetAltitude = Math.max(0, Math.min(45000, a));
        return true;
    }

    setSpeed(spd) {
        if (this.state !== 'AIRBORNE') return false;
        const s = Number(spd);
        if (!Number.isFinite(s)) return false;
        this.targetSpeed = Math.max(140, Math.min(350, s));
        return true;
    }

    declareEmergency() {
        this.emergency = true;
        this.squawk = '7700';
        this.status = 'MAYDAY';
        // Never force an aircraft on final approach to accelerate to 300 kt
        if (this.state === 'AIRBORNE') {
            this.speed = Math.max(this.speed, 300);
        }
    }

    toJSON() {
        return {
            id: this.id,
            type: this.type,
            callsign: this.callsign,
            origin: this.origin,
            dest: this.dest,
            gate: this.gate,
            state: this.state,
            status: this.status,
            landingPhase: this.landingPhase,
            emergency: this.emergency,
            x: this.x,
            y: this.y,
            altitude: this.altitude,
            speed: this.speed,
            heading: this.heading,
            targetHeading: this.targetHeading,
            targetAltitude: this.targetAltitude,
            targetSpeed: this.targetSpeed,
            targetRunway: this.targetRunway,
            targetX: this.targetX,
            targetY: this.targetY,
            approachX: this.approachX,
            approachY: this.approachY,
            spawnTime: this.spawnTime,
            actionTime: this.actionTime,
            squawk: this.squawk,
            fuel: this.fuel,
            fuelMax: this.fuelMax,
            wakeCategory: this.wakeCategory
        };
    }
}

Aircraft.GATE_BAYS = GATE_BAYS;
Aircraft.LOW_FUEL_SEC = LOW_FUEL_SEC;
Aircraft.CRITICAL_FUEL_SEC = CRITICAL_FUEL_SEC;

module.exports = Aircraft;
