const mongoose = require('mongoose');
require('dotenv').config();

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/atc_simulator';

// Disable buffering so operations fail immediately if not connected, and set a short timeout
mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 3000 })
    .then(() => console.log('Connected to MongoDB (MERN Stack Active)'))
    .catch(() => console.error('MongoDB connection failed - running without database logging'));

const flightLogSchema = new mongoose.Schema({
    timestamp: { type: Date, default: Date.now },
    aircraft_id: String,
    callsign: String,
    type: String,
    state: String,
    status: String,
    altitude: Number,
    speed: Number,
    heading: Number,
    x: Number,
    y: Number,
    target_runway: String,
    squawk: String,
    fuel: Number,
    wake_category: String
});

// Auto-expire telemetry after 24 hours so the collection can never grow unbounded
flightLogSchema.index({ timestamp: 1 }, { expireAfterSeconds: 86400 });

const FlightLog = mongoose.model('FlightLog', flightLogSchema);

function toLogDoc(aircraft) {
    return {
        aircraft_id: aircraft.id,
        callsign: aircraft.callsign,
        type: aircraft.type,
        state: aircraft.state,
        status: aircraft.status || aircraft.state,
        altitude: Math.round(aircraft.altitude || 0),
        speed: Math.round(aircraft.speed || 0),
        heading: Math.round(aircraft.heading || 0),
        x: aircraft.x,
        y: aircraft.y,
        target_runway: aircraft.targetRunway || 'NONE',
        squawk: aircraft.squawk,
        fuel: Math.round(aircraft.fuel || 0),
        wake_category: aircraft.wakeCategory || 'M'
    };
}

function logAircraftState(aircraft) {
    if (mongoose.connection.readyState !== 1 || !aircraft) {
        return;
    }

    const logEntry = new FlightLog(toLogDoc(aircraft));
    logEntry.save().catch(err => console.error('Error logging to MongoDB:', err));
}

function logAircraftBatch(aircraftList) {
    if (mongoose.connection.readyState !== 1 || !Array.isArray(aircraftList) || aircraftList.length === 0) {
        return;
    }

    const docs = aircraftList.map(toLogDoc);
    FlightLog.insertMany(docs, { ordered: false })
        .catch(err => console.error('Error batch-logging to MongoDB:', err));
}

function getAllLogs(callback, limit = 500) {
    if (mongoose.connection.readyState !== 1) {
        return callback(null, []);
    }
    const safeLimit = Math.max(1, Math.min(1000, Number(limit) || 500));
    FlightLog.find().sort({ timestamp: -1 }).limit(safeLimit).lean()
        .then(logs => callback(null, logs))
        .catch(err => callback(err, null));
}

function isConnected() {
    return mongoose.connection.readyState === 1;
}

module.exports = {
    logAircraftState,
    logAircraftBatch,
    getAllLogs,
    isConnected
};
