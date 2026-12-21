class ConflictDetector {
    constructor(gameServer) {
        this.gameServer = gameServer;
        this.taThreshold = 12;      // Traffic Advisory: horizontal distance (units)
        this.raThreshold = 5;       // Resolution Advisory: horizontal distance (units)
        this.verticalMinima = 1000; // Vertical separation (ft) that clears any conflict
    }

    checkConflicts() {
        const aircrafts = Array.from(this.gameServer.aircrafts.values());
        const conflicts = [];

        for (let i = 0; i < aircrafts.length; i++) {
            for (let j = i + 1; j < aircrafts.length; j++) {
                const a1 = aircrafts[i];
                const a2 = aircrafts[j];

                // Only check airborne/landing/takeoff aircraft
                if (a1.state === 'PARKED' || a1.state === 'FINISHED' || a1.state === 'TAXIING' || a1.state === 'TAXI_OUT') continue;
                if (a2.state === 'PARKED' || a2.state === 'FINISHED' || a2.state === 'TAXIING' || a2.state === 'TAXI_OUT') continue;

                const dist = Math.hypot(a1.x - a2.x, a1.y - a2.y);
                const altDiff = Math.abs(a1.altitude - a2.altitude);

                if (altDiff >= this.verticalMinima) continue;

                // Wake turbulence adds 2 units to TA caution radius when a Heavy mixes with a Light/Medium
                const hasWakePair = (a1.wakeCategory === 'H' && a2.wakeCategory !== 'H') ||
                    (a2.wakeCategory === 'H' && a1.wakeCategory !== 'H');
                const effectiveTA = hasWakePair ? this.taThreshold + 2 : this.taThreshold;

                if (dist < this.raThreshold) {
                    conflicts.push({ a1: a1.id, a2: a2.id, dist, altDiff, type: 'RA', wake: hasWakePair });
                    if (Math.random() < 0.05) {
                        this.gameServer.log(`TCAS RA: ${a1.callsign} & ${a2.callsign} - COLLISION IMMINENT!`, 'CRITICAL');
                    }
                } else if (dist < effectiveTA) {
                    conflicts.push({ a1: a1.id, a2: a2.id, dist, altDiff, type: 'TA', wake: hasWakePair });
                }
            }
        }

        return conflicts;
    }
}

module.exports = ConflictDetector;
