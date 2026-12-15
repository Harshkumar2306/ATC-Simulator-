class Aircraft {
    constructor(id, type, gameServer) {
        this.id = id;
        this.type = type; // 'ARRIVAL' or 'DEPARTURE'
        this.gameServer = gameServer;

        // Timestamps
        this.spawnTime = new Date(); // When it appeared/scheduled
        this.actionTime = null;      // When it took off or landed

        // Random flight info
        this.callsign = this.generateCallsign();

        // Initial State
        this.state = type === 'ARRIVAL' ? 'AIRBORNE' : 'PARKED';
        this.stateTime = 0; // Seconds spent in the current state (replaces fragile setTimeout logic)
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
        this.runwayReleased = true; // True while this aircraft holds no runway lock
        this.runwayHeading = 0;
        this.targetHeading = null;
        this.targetAltitude = null;
        this.targetSpeed = null;
        this.targetX = null;
        this.targetY = null;
        this.approachX = null;
        this.approachY = null;
        this.landingPhase = null;
        this.status = type === 'ARRIVAL' ? 'INBOUND' : 'BOARDING';
        this.squawk = Math.floor(Math.random() * 7000 + 1000).toString(); // Generates 1000-7999
        this.fuelMax = type === 'ARRIVAL' ? 300 : 800; // 5 mins for arrivals, 13 mins for departures
        this.fuel = this.fuelMax;

        this.gateX = ((Math.random() - 0.5) * 12);
        this.gateY = 3;
        if (this.gameServer && typeof this.gameServer.allocateGateX === 'function') {
            this.gateX = this.gameServer.allocateGateX();
        }
        // Staggered wide outer holding radius (28–36nm) so planes don't pile up over runways
        this.holdRadius = 56 + Math.floor(Math.random() * 4) * 5;

        this.initializePosition();
    }

    generateCallsign() {
        const airlines = ['AA', 'UA', 'DL', 'BA', 'LH', 'AF', 'EK', 'SQ'];
        const airline = airlines[Math.floor(Math.random() * airlines.length)];
        const number = Math.floor(Math.random() * 9000) + 1000;
        return `${airline}${number}`;
    }

    initializePosition() {
        if (this.type === 'ARRIVAL') {
            // Spawn at edge of "radar" (radius ~90)
            const angle = Math.random() * Math.PI * 2;
            const distance = 90;
            this.x = Math.cos(angle) * distance;
            this.y = Math.sin(angle) * distance;
            // Varied realistic arrival altitudes (18,000 - 30,000 ft)
            this.altitude = 18000 + Math.floor(Math.random() * 7) * 2000;
            this.speed = 240 + Math.floor(Math.random() * 4) * 10; // 240-270 knots

            // Stagger entry heading (±18-28 deg off center) so arrivals don't converge into a tight center crosshair
            const centerHeading = Aircraft.vectorToHeading(-this.x, -this.y);
            const side = Math.random() < 0.5 ? -1 : 1;
            const offset = side * (18 + Math.random() * 10);
            this.heading = Aircraft.normalizeHeading(centerHeading + offset);
        } else {
            // Parked neatly at central Terminal Gate Apron (y = 3, between 09L at y=-5 and 27R at y=11)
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

    // Centralized state transition so the in-state timer always resets
    setState(newState) {
        if (this.state !== newState) {
            this.state = newState;
            this.stateTime = 0;
        }
    }

    // Release the runway lock held by this aircraft (idempotent, safe).
    // Never releases a runway that has since been re-assigned to someone else.
    releaseRunway() {
        if (this.targetRunway && !this.runwayReleased) {
            const rw = this.gameServer.runways.get(this.targetRunway);
            if (rw && rw.occupiedBy === this.id) rw.release();
        }
        this.runwayReleased = true;
    }

    update(dt) {
        if (this.state === 'FINISHED') return;

        this.stateTime += dt;

        // Parked arrivals that reached the gate disappear after 5 seconds
        if (this.state === 'PARKED' && this.type === 'ARRIVAL' && this.actionTime && this.stateTime > 5) {
            this.status = 'ARRIVED';
            this.setState('FINISHED');
            return;
        }

        if (this.state === 'AIRBORNE' || this.state === 'LANDING' || this.state === 'TAKEOFF' || this.state === 'TAXIING' || this.state === 'TAXI_OUT') {

            if (this.state === 'AIRBORNE' || this.state === 'LANDING') {
                this.fuel -= dt;
                if (this.fuel < 60 && !this.emergency && this.fuel > 0) {
                    this.gameServer.log(`BINGO FUEL: ${this.callsign} has critical fuel levels! MAYDAY declared.`, 'CRITICAL');
                    this.declareEmergency();
                }

                if (this.fuel <= 0) {
                    this.altitude -= 3000 * dt; // Rapid descent (falling)
                    if (this.altitude <= 0) {
                        this.altitude = 0;
                        this.speed = 0;
                        this.releaseRunway(); // Never leave a runway locked by a crashed plane
                        this.setState('FINISHED');
                        this.status = 'CRASHED';
                        this.gameServer.log(`CRITICAL: ${this.callsign} HAS CRASHED DUE TO FUEL EXHAUSTION!`, 'CRITICAL');
                        return; // Stop processing this frame
                    }
                }

                // Apply Wind Drift
                if (this.gameServer && this.gameServer.weather) {
                    const wind = this.gameServer.weather.getWindVector();
                    this.x += wind.x * dt;
                    this.y += wind.y * dt;

                    // Check Storms
                    for (const storm of this.gameServer.weather.stormCells) {
                        const dx = this.x - storm.x;
                        const dy = this.y - storm.y;
                        if (Math.sqrt(dx * dx + dy * dy) < storm.radius) {
                            if (Math.random() < 0.05 * dt && !this.emergency) {
                                this.gameServer.log(`TURBULENCE ALERT: ${this.callsign} has entered a storm cell!`, 'WARN');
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
                this.heading = Aircraft.turnToward(this.heading, this.targetHeading, 18, dt);
            }

            // Target Altitude Adjustment
            if (this.targetAltitude !== null && this.state === 'AIRBORNE' && this.fuel > 0) {
                if (Math.abs(this.altitude - this.targetAltitude) < 50) {
                    this.altitude = this.targetAltitude;
                } else if (this.altitude < this.targetAltitude) {
                    this.altitude += 500 * dt;
                } else {
                    this.altitude -= 500 * dt;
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

            // Logic for Arrival smooth roaming & wide outer holding pattern if unassigned
            if (this.type === 'ARRIVAL' && this.state === 'AIRBORNE' && !this.targetRunway) {
                const dist = Math.sqrt(this.x * this.x + this.y * this.y);
                const holdR = this.holdRadius || 60;
                if (this.targetHeading === null) {
                    if (dist < holdR) {
                        // Wide outer sector orbit (~30nm) keeping the airport approach corridor & runways completely clear
                        const radialFromCenter = Aircraft.vectorToHeading(this.x, this.y);
                        const orbitHeading = Aircraft.normalizeHeading(radialFromCenter + 90 + (holdR - dist) * 1.5);
                        this.heading = Aircraft.turnToward(this.heading, orbitHeading, 16, dt);
                        this.status = 'HOLDING';
                    } else if (dist > 88 && dist < 115) {
                        // Gently steer back toward the outer holding sector
                        const inward = Aircraft.vectorToHeading(-this.x, -this.y);
                        this.heading = Aircraft.turnToward(this.heading, inward, 16, dt);
                    }
                }
            }

            // Landing Logic
            if (this.state === 'LANDING') {
                const dxRunway = this.targetX - this.x;
                const dyRunway = this.targetY - this.y;
                const distToRunway = Math.sqrt(dxRunway * dxRunway + dyRunway * dyRunway);

                const angleToRunway = Aircraft.vectorToHeading(dxRunway, dyRunway);
                let diffRunway = Math.abs(angleToRunway - this.runwayHeading);
                if (diffRunway > 180) diffRunway = 360 - diffRunway;
                const passedThreshold = (distToRunway > 0.5 && diffRunway > 90);

                // Two-phase approach: go to approach fix first, then straight in on localizer
                if (this.landingPhase === 'APPROACH') {
                    this.status = 'ON APPROACH';
                    if (this.speed > 175) this.speed = Math.max(175, this.speed - 22 * dt);

                    // Descend smoothly to intercept altitude (3500ft) before final approach
                    if (this.altitude > 3500) {
                        this.altitude = Math.max(3500, this.altitude - 1400 * dt);
                    }

                    const dx = this.approachX - this.x;
                    const dy = this.approachY - this.y;
                    const distToApproach = Math.sqrt(dx * dx + dy * dy);

                    if (distToApproach < 6) {
                        if (this.altitude <= 4200) {
                            this.landingPhase = 'FINAL';
                            this.status = 'FINAL APPROACH';
                        } else {
                            this.heading = Aircraft.normalizeHeading(this.heading + 36 * dt);
                        }
                    } else {
                        const bearingToFix = Aircraft.vectorToHeading(dx, dy);
                        this.heading = Aircraft.turnToward(this.heading, bearingToFix, 38, dt);
                    }
                } else {
                    this.status = 'FINAL APPROACH';
                    // Smooth deceleration from 175kt down to 135kt final approach speed
                    const targetFinalSpd = distToRunway < 10 ? 135 : 160;
                    if (this.speed > targetFinalSpd) {
                        this.speed = Math.max(targetFinalSpd, this.speed - 18 * dt);
                    }

                    // Smooth 3-degree glide slope capture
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

                // Touchdown logic
                if ((distToRunway < 2 || passedThreshold) && this.altitude <= 60) {
                    this.altitude = 0;
                    this.speed = 135; // Realistic touchdown rollout speed along the runway
                    this.heading = this.runwayHeading;
                    this.landingPhase = null;
                    this.status = 'ROLLOUT';
                    this.setState('TAXIING');
                    this.releaseRunway(); // Runway is clear once we are on the ground
                    this.gameServer.log(`TOUCHDOWN: ${this.callsign} safely landed on RWY ${this.targetRunway}.`, 'INFO');
                }
            }

            // Taxi In Logic (Arrivals: visible runway rollout down the centerline, then taxi to gate)
            if (this.state === 'TAXIING') {
                // Safety net: force finish after ~12 seconds on the ground
                if (this.stateTime > 12) {
                    this.status = 'ARRIVED';
                    this.setState('FINISHED');
                    return;
                }

                // Decelerate along runway centerline before turning off onto taxiway
                if (this.speed > 42) {
                    this.speed = Math.max(42, this.speed - 24 * dt);
                    this.status = 'ROLLOUT';
                } else {
                    this.status = 'TAXIING TO GATE';
                    const dx = this.gateX - this.x;
                    const dy = this.gateY - this.y;
                    const distToTerminal = Math.sqrt(dx * dx + dy * dy);

                    if (distToTerminal < 1) {
                        this.x = this.gateX;
                        this.y = this.gateY;
                        this.heading = 0;
                        this.setState('PARKED');
                        this.speed = 0;
                        this.status = 'AT GATE';
                    } else {
                        if (this.speed > 36) this.speed = Math.max(36, this.speed - 12 * dt);
                        const bearing = Aircraft.vectorToHeading(dx, dy);
                        this.heading = Aircraft.turnToward(this.heading, bearing, 95, dt);
                    }
                }
            }

            // Taxi Out Logic (Departures: crisp taxi along taxiway to runway threshold)
            if (this.state === 'TAXI_OUT') {
                this.status = 'TAXIING TO RWY';
                const dx = this.targetX - this.x;
                const dy = this.targetY - this.y;
                const distToRunway = Math.sqrt(dx * dx + dy * dy);

                if (distToRunway < 1) {
                    this.x = this.targetX;
                    this.y = this.targetY;
                    this.setState('TAKEOFF');
                    this.status = 'TAKEOFF ROLL';
                    this.heading = this.runwayHeading;
                    this.speed = 45;
                } else {
                    const bearing = Aircraft.vectorToHeading(dx, dy);
                    this.heading = Aircraft.turnToward(this.heading, bearing, 110, dt);
                }
            }

            // Takeoff Logic
            if (this.state === 'TAKEOFF') {
                // Accelerate smoothly down the runway asphalt
                if (this.speed < 250) this.speed = Math.min(250, this.speed + 30 * dt);

                // Smooth rotation & accelerating climb past Vr (150 kts, roughly halfway down the runway)
                if (this.speed > 150) {
                    const climbRate = 480 + Math.min(480, (this.speed - 150) * 5);
                    this.altitude += climbRate * dt;
                    this.status = 'CLIMBING';
                }

                // Release the runway after 8 seconds of rolling (simulation-time based)
                if (this.stateTime > 8) {
                    this.releaseRunway();
                }
            }

            // Global Garbage Collection for Out of Bounds (Ghost Planes)
            const distFromCenter = Math.sqrt(this.x * this.x + this.y * this.y);
            if (distFromCenter > 120) {
                this.releaseRunway(); // Never leave a runway locked by a plane that left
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
        // Only airborne (or already landing, i.e. runway reassignment) aircraft can land
        if (this.state !== 'AIRBORNE' && this.state !== 'LANDING') return false;
        // Already cleared for this exact runway - treat as a no-op success
        if (this.state === 'LANDING' && this.targetRunway === runwayId) return true;

        const runway = this.gameServer.runways.get(runwayId);
        if (!runway) return false;

        // Release any previously assigned runway first so it can never stay locked
        this.releaseRunway();

        if (!runway.occupy(this.id)) return false;

        this.runwayReleased = false;
        this.targetRunway = runwayId;
        this.setState('LANDING');
        this.status = 'ON APPROACH';
        this.actionTime = new Date();

        // Set runway threshold, approach fix, and true compass heading (09L=090° at y=-5, 27R=270° at y=11)
        if (runwayId === '09L') {
            this.targetX = -12;
            this.targetY = -5;
            this.runwayHeading = 90;
            this.approachX = -46; // Approach fix 34 units West of threshold
            this.approachY = -5;
        } else if (runwayId === '27R') {
            this.targetX = 12;
            this.targetY = 11;
            this.runwayHeading = 270;
            this.approachX = 46; // Approach fix 34 units East of threshold
            this.approachY = 11;
        }
        this.landingPhase = 'APPROACH';
        return true;
    }

    takeoff(runwayId) {
        if (this.type !== 'DEPARTURE') return false;
        // Only parked aircraft can begin a takeoff sequence
        if (this.state !== 'PARKED') return false;

        const runway = this.gameServer.runways.get(runwayId);
        if (!runway) return false;

        this.releaseRunway(); // Safety: an aircraft can never hold two runways

        if (!runway.occupy(this.id)) return false;

        this.runwayReleased = false;
        this.targetRunway = runwayId;
        this.setState('TAXI_OUT');
        this.status = 'TAXIING TO RWY';
        this.actionTime = new Date();

        // Set threshold coordinates to taxi to (09L=090° at y=-5, 27R=270° at y=11)
        if (runwayId === '09L') {
            this.targetX = -12;
            this.targetY = -5;
            this.runwayHeading = 90;
        } else if (runwayId === '27R') {
            this.targetX = 12;
            this.targetY = 11;
            this.runwayHeading = 270;
        }

        this.speed = 45; // Brisk taxi speed so departure roll starts promptly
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
        this.targetHeading = Aircraft.normalizeHeading(this.heading); // Maintain current heading when holding
        this.targetAltitude = Math.max(this.altitude, 3000); // Climb (at least) to hold altitude
        return true;
    }

    setHeading(heading) {
        if (this.state !== 'AIRBORNE') return false;
        const h = Number(heading);
        if (!Number.isFinite(h)) return false;
        this.targetHeading = Aircraft.normalizeHeading(h);
        return true;
    }

    setAltitude(alt) {
        if (this.state !== 'AIRBORNE') return false;
        const a = Number(alt);
        if (!Number.isFinite(a)) return false;
        this.targetAltitude = Math.max(0, Math.min(45000, a)); // Clamp to a sane flight envelope
        return true;
    }

    setSpeed(spd) {
        if (this.state !== 'AIRBORNE') return false;
        const s = Number(spd);
        if (!Number.isFinite(s)) return false;
        this.targetSpeed = Math.max(140, Math.min(350, s)); // Clamp to safe jet envelope
        return true;
    }

    declareEmergency() {
        this.emergency = true;
        this.status = 'MAYDAY';
        if (this.state === 'AIRBORNE' || this.state === 'LANDING') {
            this.speed = Math.max(this.speed, 300);
        }
    }

    toJSON() {
        return {
            id: this.id,
            type: this.type,
            callsign: this.callsign,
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

module.exports = Aircraft;
