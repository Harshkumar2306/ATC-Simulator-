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
                if (a1.state === 'PARKED' || a1.state === 'FINISHED' || a1.state === 'TAXIING') continue;
                if (a2.state === 'PARKED' || a2.state === 'FINISHED' || a2.state === 'TAXIING') continue;

                // 2D distance
                const dist = Math.sqrt(Math.pow(a1.x - a2.x, 2) + Math.pow(a1.y - a2.y, 2));
                // Altitude difference
                const altDiff = Math.abs(a1.altitude - a2.altitude);

                // If altitude separation is sufficient, no conflict
                if (altDiff >= this.verticalMinima) continue;

                if (dist < this.raThreshold) {
                    conflicts.push({ a1: a1.id, a2: a2.id, dist, altDiff, type: 'RA' }); // Resolution Advisory (Critical)
                    if (Math.random() < 0.05) { // Log occasionally to avoid spam
                        this.gameServer.log(`TCAS RA: ${a1.callsign} & ${a2.callsign} - COLLISION IMMINENT!`, 'CRITICAL');
                    }
                } else if (dist < this.taThreshold) {
                    conflicts.push({ a1: a1.id, a2: a2.id, dist, altDiff, type: 'TA' }); // Traffic Advisory (Warning)
                }
            }
        }

        return conflicts;
    }
}

module.exports = ConflictDetector;
