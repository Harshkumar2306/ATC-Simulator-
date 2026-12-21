const WeatherSystem = require('../Weather');
const GameServer = require('../GameServer');
const Aircraft = require('../Aircraft');

let mockUuidCounter = 0;
jest.mock('uuid', () => ({
    v4: jest.fn(() => `wx-uuid-${++mockUuidCounter}`)
}));

jest.mock('../../db', () => ({
    logAircraftState: jest.fn(),
    logAircraftBatch: jest.fn(),
    getAllLogs: jest.fn((cb) => cb(null, [])),
    isConnected: jest.fn(() => false)
}));

describe('WeatherSystem & ConflictDetector Tests', () => {
    test('WeatherSystem prunes off-screen storm cells and recommends headwind runway', () => {
        const wx = new WeatherSystem();
        wx.stormCells.push({
            id: 'far-storm',
            x: 160,
            y: 0,
            radius: 10,
            intensity: 2,
            lifeTime: 100,
            update(dt) { this.x += dt; this.lifeTime -= dt; },
            toJSON() { return { id: this.id, x: this.x, y: this.y }; }
        });

        wx.update(0.1);
        expect(wx.stormCells.length).toBe(0);

        // Wind blowing East (090°) means headwind faces West (27R)
        wx.windHeading = 90;
        expect(wx.getRecommendedRunway()).toBe('27R');

        // Wind blowing West (270°) means headwind faces East (09L)
        wx.windHeading = 270;
        expect(wx.getRecommendedRunway()).toBe('09L');
    });

    test('ConflictDetector enforces vertical separation, RA threshold, and wake-turbulence TA expansion', () => {
        const ioMock = { emit: jest.fn() };
        const game = new GameServer(ioMock);
        game.aircrafts.clear();

        const heavy = new Aircraft('H1', 'ARRIVAL', game);
        heavy.x = 0; heavy.y = 0; heavy.altitude = 10000; heavy.wakeCategory = 'H'; heavy.state = 'AIRBORNE';

        const light = new Aircraft('L1', 'ARRIVAL', game);
        light.x = 13; light.y = 0; light.altitude = 10000; light.wakeCategory = 'L'; light.state = 'AIRBORNE';

        game.aircrafts.set('H1', heavy);
        game.aircrafts.set('L1', light);

        // Distance 13 > standard TA (12), but inside Heavy+Light wake TA (14)
        let conflicts = game.conflictDetector.checkConflicts();
        expect(conflicts.length).toBe(1);
        expect(conflicts[0].type).toBe('TA');
        expect(conflicts[0].wake).toBe(true);

        // Vertical separation >= 1000ft clears conflict completely
        light.altitude = 11000;
        expect(game.conflictDetector.checkConflicts().length).toBe(0);

        // Close proximity at same altitude triggers RA
        light.altitude = 10000;
        light.x = 3;
        conflicts = game.conflictDetector.checkConflicts();
        expect(conflicts.length).toBe(1);
        expect(conflicts[0].type).toBe('RA');
    });
});
