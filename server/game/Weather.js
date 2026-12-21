const { v4: uuidv4 } = require('uuid');

class StormCell {
    constructor(x, y, radius, intensity, dx, dy) {
        this.id = uuidv4();
        this.x = x;
        this.y = y;
        this.radius = radius;
        this.intensity = intensity; // 1: Light (Green), 2: Heavy (Yellow), 3: Severe (Red)
        this.dx = dx; // Velocity X
        this.dy = dy; // Velocity Y
        this.lifeTime = Math.random() * 300 + 300; // Lives for 5 to 10 minutes (seconds)
    }

    update(dt) {
        this.x += this.dx * dt;
        this.y += this.dy * dt;
        this.lifeTime -= dt;
    }

    toJSON() {
        return {
            id: this.id,
            x: this.x,
            y: this.y,
            radius: this.radius,
            intensity: this.intensity
        };
    }
}

class WeatherSystem {
    constructor() {
        this.windHeading = Math.floor(Math.random() * 360);
        this.windSpeed = Math.floor(Math.random() * 20) + 5; // 5 to 25 knots

        this.stormCells = [];
        this.nextWindUpdate = 60; // Update wind every 60 seconds
    }

    update(dt) {
        this.nextWindUpdate -= dt;
        if (this.nextWindUpdate <= 0) {
            // Slowly shift wind
            this.windHeading += (Math.random() - 0.5) * 10;
            if (this.windHeading >= 360) this.windHeading -= 360;
            if (this.windHeading < 0) this.windHeading += 360;

            this.windSpeed += (Math.random() - 0.5) * 4;
            if (this.windSpeed < 0) this.windSpeed = 0;
            if (this.windSpeed > 40) this.windSpeed = 40; // Max 40 knots

            this.nextWindUpdate = 60;
        }

        // Randomly spawn storm cells moving inward across the radar
        if (Math.random() < 0.005 * dt && this.stormCells.length < 3) {
            const angle = Math.random() * Math.PI * 2;
            const distance = 100;
            const x = Math.cos(angle) * distance;
            const y = Math.sin(angle) * distance;

            const windRad = (this.windHeading - 90) * (Math.PI / 180);
            const dx = Math.cos(windRad) * (this.windSpeed / 12) + (Math.random() - 0.5) * 0.4;
            const dy = Math.sin(windRad) * (this.windSpeed / 12) + (Math.random() - 0.5) * 0.4;

            const radius = Math.random() * 14 + 9;
            const intensity = Math.floor(Math.random() * 3) + 1;

            this.stormCells.push(new StormCell(x, y, radius, intensity, dx, dy));
        }

        // Update storms and prune expired or far-off-screen cells
        for (let i = this.stormCells.length - 1; i >= 0; i--) {
            const cell = this.stormCells[i];
            cell.update(dt);
            const distFromCenter = Math.hypot(cell.x, cell.y);
            if (cell.lifeTime <= 0 || distFromCenter > 145) {
                this.stormCells.splice(i, 1);
            }
        }
    }

    getWindVector() {
        const rad = (this.windHeading - 90) * (Math.PI / 180);
        return {
            x: Math.cos(rad) * (this.windSpeed / 100),
            y: Math.sin(rad) * (this.windSpeed / 100)
        };
    }

    getCondition() {
        const hasSevere = this.stormCells.some(s => s.intensity === 3);
        if (hasSevere || this.windSpeed >= 30) return 'IFR';
        if (this.stormCells.length > 0 || this.windSpeed >= 20) return 'MVFR';
        return 'VFR';
    }

    // Recommend the runway with the strongest headwind component (windHeading represents drift direction)
    getRecommendedRunway() {
        // If wind pushes East (090°), headwind faces West (27R). If wind pushes West (270°), headwind faces East (09L).
        const rad = (this.windHeading - 90) * (Math.PI / 180);
        const eastComponent = Math.cos(rad);
        return eastComponent >= 0 ? '27R' : '09L';
    }

    toJSON() {
        return {
            windHeading: Math.floor(this.windHeading),
            windSpeed: Math.floor(this.windSpeed),
            condition: this.getCondition(),
            recommendedRunway: this.getRecommendedRunway(),
            storms: this.stormCells.map(s => s.toJSON())
        };
    }
}

module.exports = WeatherSystem;
