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
        this.landingPhase = null;
        this.squawk = Math.floor(Math.random() * 7000 + 1000).toString(); // Generates 1000-7999
        this.fuel = type === 'ARRIVAL' ? 300 : 800; // 5 mins for arrivals, 13 mins for departures

        this.initializePosition();
    }

    generateCallsign() {
        const airlines = ['AA', 'UA', 'DL', 'BA', 'LH', 'AF'];
        const airline = airlines[Math.floor(Math.random() * airlines.length)];
        const number = Math.floor(Math.random() * 9000) + 1000;
        return `${airline}${number}`;
    }

    initializePosition() {
        if (this.type === 'ARRIVAL') {
            // Spawn at edge of "radar" (radius ~100)
            const angle = Math.random() * Math.PI * 2;
            const distance = 90;
            this.x = Math.cos(angle) * distance;
            this.y = Math.sin(angle) * distance;
            this.altitude = 30000;
            this.speed = 250; // knots

            // Point towards center (0,0) roughly
            this.heading = Aircraft.normalizeHeading(Math.atan2(-this.y, -this.x) * (180 / Math.PI));
        } else {
            // Parked at airport center
            this.x = (Math.random() - 0.5) * 10;
            this.y = (Math.random() - 0.5) * 10;
            this.altitude = 0;
            this.speed = 0;
            this.heading = Math.random() * 360;
        }
    }

    static normalizeHeading(h) {
        return ((h % 360) + 360) % 360;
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
            this.setState('FINISHED');
            return;
        }

        if (this.state === 'AIRBORNE' || this.state === 'LANDING' || this.state === 'TAKEOFF' || this.state === 'TAXIING' || this.state === 'TAXI_OUT') {

            if (this.state === 'AIRBORNE' || this.state === 'LANDING') {
                this.fuel -= dt;
                if (this.fuel < 60 && !this.emergency && this.fuel > 0) {
                    this.gameServer.log(`BINGO FUEL: ${this.callsign} has critical fuel levels! MAYDAY declared.`);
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
                        this.gameServer.log(`CRITICAL: ${this.callsign} HAS CRASHED DUE TO FUEL EXHAUSTION!`);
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
                                this.gameServer.log(`TURBULENCE ALERT: ${this.callsign} has entered a storm cell!`);
                                if (storm.intensity === 3 && Math.random() < 0.1) {
                                    this.declareEmergency();
                                    this.gameServer.log(`MAYDAY: ${this.callsign} declaring emergency due to severe weather damage!`);
                                }
                            }
                        }
                    }
                }
            }

            // Target Heading Adjustment
            if (this.targetHeading !== null && this.state === 'AIRBORNE') {
                let diff = this.targetHeading - this.heading;
                while (diff > 180) diff -= 360;
                while (diff < -180) diff += 360;

                if (Math.abs(diff) < 2) {
                    this.heading = this.targetHeading;
                } else {
                    this.heading += Math.sign(diff) * 15 * dt;
                }
                this.heading = Aircraft.normalizeHeading(this.heading);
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

            // Move based on heading and speed
            const moveSpeed = (this.speed / 100) * 2;

            const rad = this.heading * (Math.PI / 180);
            this.x += Math.cos(rad) * moveSpeed * dt;
            this.y += Math.sin(rad) * moveSpeed * dt;

            // Logic for Arrival
            if (this.type === 'ARRIVAL' && this.state === 'AIRBORNE') {
                const dist = Math.sqrt(this.x * this.x + this.y * this.y);
                if (dist < 20 && !this.targetRunway) {
                    this.heading += 30 * dt; // Orbit
                }
            }

            // Landing Logic
            if (this.state === 'LANDING') {
                if (this.speed > 160) this.speed -= 20 * dt; // Slow down to approach speed

                const distToRunway = Math.sqrt(Math.pow(this.targetX - this.x, 2) + Math.pow(this.targetY - this.y, 2));

                const dxRunway = this.targetX - this.x;
                const dyRunway = this.targetY - this.y;
                let angleToRunway = Math.atan2(dyRunway, dxRunway) * (180 / Math.PI);
                if (angleToRunway < 0) angleToRunway += 360;
                let diffRunway = Math.abs(angleToRunway - this.runwayHeading);
                if (diffRunway > 180) diffRunway = 360 - diffRunway;
                const passedThreshold = (diffRunway > 90);

                // Two-phase approach: go to approach fix first, then straight in
                if (this.landingPhase === 'APPROACH') {
                    // Descend to intercept altitude (3000ft) before final approach
                    if (this.altitude > 3000) {
                        this.altitude -= 1500 * dt;
                    }

                    const dx = this.approachX - this.x;
                    const dy = this.approachY - this.y;
                    const distToApproach = Math.sqrt(dx * dx + dy * dy);

                    // If we reach the approach fix, check altitude
                    if (distToApproach < 5) {
                        if (this.altitude <= 4000) {
                            // Low enough to begin final approach
                            this.landingPhase = 'FINAL';
                        } else {
                            // Too high! Orbit in a holding pattern to lose altitude
                            this.heading += 45 * dt;
                        }
                    } else {
                        // Fly to approach fix
                        this.heading = Math.atan2(dy, dx) * (180 / Math.PI);
                    }
                } else {
                    // Final approach: fly directly to runway threshold

                    if (passedThreshold) {
                        this.altitude -= 1500 * dt; // Force down if floating past threshold
                    } else {
                        const targetGlideAlt = distToRunway * 100;
                        if (this.altitude > targetGlideAlt) {
                            this.altitude -= 1500 * dt; // Catch the glide slope
                        } else {
                            this.altitude = targetGlideAlt; // Follow the glide slope perfectly
                        }
                    }
                    if (this.altitude < 0) this.altitude = 0;

                    if (distToRunway < 2 || passedThreshold) {
                        // Over the runway threshold - maintain runway heading to prevent vibrating
                        this.heading = this.runwayHeading;
                    } else {
                        this.heading = angleToRunway;
                    }
                }

                // Touchdown logic
                if ((distToRunway < 2 || passedThreshold) && this.altitude <= 50) {
                    this.altitude = 0;
                    this.speed = 60; // Taxi speed
                    this.setState('TAXIING');
                    this.releaseRunway(); // Runway is clear once we are on the ground
                }
            }

            // Taxi In Logic (Arrivals)
            if (this.state === 'TAXIING') {
                // Safety net: force disappear after ~12 seconds on the ground
                if (this.stateTime > 12) {
                    this.setState('FINISHED');
                    return;
                }

                const terminalX = 0;
                const terminalY = 2; // Center terminal area
                const dx = terminalX - this.x;
                const dy = terminalY - this.y;
                const distToTerminal = Math.sqrt(dx * dx + dy * dy);

                if (distToTerminal < 1) {
                    this.setState('PARKED');
                    this.speed = 0;
                    this.status = 'TAXIED TO GATE';
                } else {
                    // Decelerate to taxi speed and steer to terminal
                    if (this.speed > 20) this.speed -= 10 * dt;
                    this.heading = Math.atan2(dy, dx) * (180 / Math.PI);
                }
            }

            // Taxi Out Logic (Departures)
            if (this.state === 'TAXI_OUT') {
                const dx = this.targetX - this.x;
                const dy = this.targetY - this.y;
                const distToRunway = Math.sqrt(dx * dx + dy * dy);

                if (distToRunway < 1) {
                    // Reached runway, start takeoff roll
                    this.setState('TAKEOFF');
                    this.heading = this.runwayHeading;
                    this.speed = 40;
                } else {
                    // Taxi to runway threshold
                    this.heading = Math.atan2(dy, dx) * (180 / Math.PI);
                }
            }

            // Takeoff Logic
            if (this.state === 'TAKEOFF') {
                // Accelerate down the runway
                if (this.speed < 250) this.speed += 30 * dt;

                // Lift off (Vr speed)
                if (this.speed > 140) {
                    this.altitude += 500 * dt;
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
                    this.gameServer.log(`LOST RADAR CONTACT: ${this.callsign} has left the airspace.`);
                } else {
                    this.status = 'DEPARTED';
                    this.gameServer.log(`HANDOFF: ${this.callsign} departed the airspace. Radar handoff complete.`);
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
        this.actionTime = new Date();

        // Set runway threshold, approach fix, and heading
        if (runwayId === '09L') {
            this.targetX = -10;
            this.targetY = 0;
            this.runwayHeading = 0;
            this.approachX = -45; // Approach fix 35 units out
            this.approachY = 0;
        } else if (runwayId === '27R') {
            this.targetX = 10;
            this.targetY = 8;
            this.runwayHeading = 180;
            this.approachX = 45; // Approach fix 35 units out
            this.approachY = 8;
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
        this.actionTime = new Date();

        // Set threshold coordinates to taxi to
        if (runwayId === '09L') {
            this.targetX = -10;
            this.targetY = 0;
            this.runwayHeading = 0;
        } else if (runwayId === '27R') {
            this.targetX = 10;
            this.targetY = 8;
            this.runwayHeading = 180;
        }

        this.speed = 20; // Taxi speed
        return true;
    }

    hold() {
        if (this.state !== 'LANDING') return false;

        this.releaseRunway();
        this.targetRunway = null;
        this.actionTime = null;
        this.landingPhase = null;
        this.setState('AIRBORNE');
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

    declareEmergency() {
        this.emergency = true;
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
            emergency: this.emergency,
            x: this.x,
            y: this.y,
            altitude: this.altitude,
            speed: this.speed,
            heading: this.heading,
            targetHeading: this.targetHeading,
            targetAltitude: this.targetAltitude,
            targetRunway: this.targetRunway,
            spawnTime: this.spawnTime,
            actionTime: this.actionTime,
            squawk: this.squawk,
            fuel: this.fuel,
            wakeCategory: this.wakeCategory
        };
    }
}

module.exports = Aircraft;
