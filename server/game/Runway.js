class Runway {
    constructor(id, name) {
        this.id = id;
        this.name = name;
        this.status = 'FREE'; // FREE, OCCUPIED, MAINTENANCE
        this.occupiedBy = null;
    }

    occupy(aircraftId) {
        if (this.status !== 'FREE') return false;
        this.status = 'OCCUPIED';
        this.occupiedBy = aircraftId;
        return true;
    }

    release() {
        if (this.status === 'MAINTENANCE') return;
        this.status = 'FREE';
        this.occupiedBy = null;
    }

    setMaintenance(enabled) {
        if (enabled) {
            if (this.status === 'OCCUPIED') return false;
            this.status = 'MAINTENANCE';
            this.occupiedBy = null;
            return true;
        }
        if (this.status === 'MAINTENANCE') {
            this.status = 'FREE';
            this.occupiedBy = null;
        }
        return true;
    }

    toJSON() {
        return {
            id: this.id,
            name: this.name,
            status: this.status,
            occupiedBy: this.occupiedBy
        };
    }
}

module.exports = Runway;
