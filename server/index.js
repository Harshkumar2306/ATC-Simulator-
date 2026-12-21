const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const GameServer = require('./game/GameServer');
const db = require('./db');
const { csvCell, buildCsvReport, streamPdfReport } = require('./reports');

const app = express();

// Env-configurable CORS allowlist (defaults to open in dev / unset so existing deploys stay working)
const allowedOrigins = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',').map(s => s.trim()).filter(Boolean)
    : null;

const corsOptions = allowedOrigins
    ? { origin: allowedOrigins, methods: ['GET', 'POST'] }
    : { origin: '*', methods: ['GET', 'POST'] };

app.use(cors(corsOptions));
app.use(express.json());

// In-memory token store, bounded so it can never grow forever
const TOKENS = new Set();
const MAX_TOKENS = 1000;

function issueToken() {
    if (TOKENS.size >= MAX_TOKENS) {
        TOKENS.delete(TOKENS.values().next().value);
    }
    const token = crypto.randomUUID();
    TOKENS.add(token);
    return token;
}

app.post('/login', (req, res) => {
    res.json({ success: true, token: issueToken() });
});

app.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        uptime: Math.round(process.uptime()),
        activeAircrafts: game.aircrafts.size,
        paused: game.paused,
        dbConnected: db.isConnected()
    });
});

app.get('/api/history', (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    db.getAllLogs((err, logs) => {
        if (err) {
            return res.status(500).json({ error: 'Failed to retrieve history logs.' });
        }
        res.json({ count: logs.length, logs });
    }, limit);
});

app.get('/export', (req, res) => {
    const csv = buildCsvReport(game);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="atc_full_report.csv"');
    res.send(csv);
});

app.get('/export/pdf', (req, res) => {
    streamPdfReport(game, res);
});

const server = http.createServer(app);
const io = new Server(server, { cors: corsOptions });

const PORT = process.env.PORT || 3001;
const game = new GameServer(io);
game.start();

// Role-based Socket Authentication
io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (token === 'GUEST') {
        socket.data.role = 'GUEST';
        return next();
    }
    if (TOKENS.has(token)) {
        socket.data.role = 'CONTROLLER';
        return next();
    }
    return next(new Error('Unauthorized'));
});

const CONTROLLERS_ROOM = 'atc-controllers';
const VOICE_ROOM = 'atc-voice';
const onlineControllers = new Map(); // socketId -> { id, name }
const voicePeers = new Map(); // socketId -> { id, name, speaking, listening, micOn }

const sanitizeName = (val) => {
    const clean = String(val || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 32);
    return clean || 'Controller';
};

const getOnlineControllersCount = () => {
    return onlineControllers.size || (io.sockets.adapter.rooms.get(CONTROLLERS_ROOM)?.size || 0);
};

const buildControllersList = () => {
    const list = [];
    for (const [id, ctrl] of onlineControllers.entries()) {
        const vp = voicePeers.get(id);
        list.push({
            id,
            name: vp?.name || ctrl.name,
            speaking: Boolean(vp?.speaking),
            listening: Boolean(vp?.listening),
            micOn: Boolean(vp?.micOn)
        });
    }
    return list;
};

const broadcastVoiceMeta = () => {
    const peers = Array.from(voicePeers.values());
    const listeningCount = peers.filter(p => p.listening).length;
    const micCount = peers.filter(p => p.micOn).length;
    io.to(CONTROLLERS_ROOM).emit('voice:meta', {
        onlineControllers: getOnlineControllersCount(),
        voiceCount: peers.length,
        listeningCount,
        micCount
    });
    io.to(CONTROLLERS_ROOM).emit('controllers:list', buildControllersList());
};

const broadcastVoicePeers = () => {
    io.to(CONTROLLERS_ROOM).emit('voice:peers', Array.from(voicePeers.values()));
    broadcastVoiceMeta();
};

const leaveVoiceChannel = (socket) => {
    const existing = voicePeers.get(socket.id);
    if (!existing) return;
    voicePeers.delete(socket.id);
    socket.leave(VOICE_ROOM);
    socket.to(VOICE_ROOM).emit('voice:peer-left', { id: socket.id });
    broadcastVoicePeers();
    game.log(`Radio: ${existing.name} left voice frequency.`, 'INFO');
};

io.on('connection', (socket) => {
    console.log(`Client connected: ${socket.id} (${socket.data.role})`);

    // Send initial state + log history once (subsequent logs stream incrementally via 'log')
    socket.emit('gameState', game.getState());
    socket.emit('initialLogs', game.logs);

    // Track controllers in their own room so everyone sees who is joined & speaking (even while muted)
    if (socket.data.role === 'CONTROLLER') {
        const initialName = sanitizeName(socket.handshake.auth?.name);
        onlineControllers.set(socket.id, { id: socket.id, name: initialName });
        socket.join(CONTROLLERS_ROOM);
        socket.emit('voice:peers', Array.from(voicePeers.values()));
        broadcastVoiceMeta();
    }

    socket.on('controller:rename', (payload) => {
        if (socket.data.role !== 'CONTROLLER') return;
        const clean = sanitizeName(payload?.name);
        const ctrl = onlineControllers.get(socket.id);
        if (ctrl) ctrl.name = clean;
        const vp = voicePeers.get(socket.id);
        if (vp) vp.name = clean;
        broadcastVoicePeers();
    });

    // Per-socket command rate limiter (max 25 commands / sec)
    let cmdCount = 0;
    let cmdWindowStart = Date.now();

    socket.on('command', (data) => {
        if (socket.data.role !== 'CONTROLLER') {
            socket.emit('commandError', { message: 'Read-only guest sessions cannot issue ATC commands.' });
            return;
        }
        const now = Date.now();
        if (now - cmdWindowStart > 1000) {
            cmdWindowStart = now;
            cmdCount = 0;
        }
        cmdCount += 1;
        if (cmdCount > 25) {
            socket.emit('commandError', { message: 'Command rate limit exceeded. Slow down.' });
            return;
        }

        const result = game.handleCommand(data);
        if (result && !result.ok && result.error) {
            socket.emit('commandError', { message: result.error });
        }
    });

    // --- Live Controller-to-Controller Voice Signaling (WebRTC Mesh + Listen-Only Support) ---
    socket.on('voice:join', (payload) => {
        if (socket.data.role !== 'CONTROLLER') {
            socket.emit('commandError', { message: 'Voice comms are restricted to controllers.' });
            return;
        }
        const name = sanitizeName(payload?.name);
        const ctrl = onlineControllers.get(socket.id);
        if (ctrl) ctrl.name = name;
        const micOn = Boolean(payload?.micOn);
        const listening = payload?.listening === undefined ? true : Boolean(payload.listening);
        const alreadyIn = voicePeers.has(socket.id);
        voicePeers.set(socket.id, {
            id: socket.id,
            name,
            speaking: false,
            listening,
            micOn
        });
        socket.join(VOICE_ROOM);

        // Provide current peer list so joiner initiates WebRTC connections
        const others = Array.from(voicePeers.values()).filter(p => p.id !== socket.id);
        socket.emit('voice:existing-peers', others);
        if (!alreadyIn) {
            socket.to(VOICE_ROOM).emit('voice:peer-joined', { id: socket.id, name, listening, micOn });
            game.log(`Radio: ${name} joined voice frequency (${micOn ? 'mic & speaker' : 'listening'}).`, 'INFO');
        }
        broadcastVoicePeers();
    });

    socket.on('voice:state', (payload) => {
        const peer = voicePeers.get(socket.id);
        if (!peer || !payload) return;
        let changed = false;
        if (typeof payload.micOn === 'boolean' && peer.micOn !== payload.micOn) {
            peer.micOn = payload.micOn;
            if (!peer.micOn && peer.speaking) {
                peer.speaking = false;
            }
            changed = true;
        }
        if (typeof payload.listening === 'boolean' && peer.listening !== payload.listening) {
            peer.listening = payload.listening;
            changed = true;
        }
        if (changed) broadcastVoicePeers();
    });

    socket.on('voice:leave', () => {
        leaveVoiceChannel(socket);
    });

    socket.on('voice:rename', (payload) => {
        const clean = sanitizeName(payload?.name);
        const ctrl = onlineControllers.get(socket.id);
        if (ctrl) ctrl.name = clean;
        const peer = voicePeers.get(socket.id);
        if (peer) peer.name = clean;
        broadcastVoicePeers();
    });

    socket.on('voice:speaking', (payload) => {
        const peer = voicePeers.get(socket.id);
        if (!peer) return;
        const isSpeaking = Boolean(payload?.speaking) && peer.micOn;
        if (peer.speaking !== isSpeaking) {
            peer.speaking = isSpeaking;
            broadcastVoicePeers();
        }
    });

    socket.on('voice:offer', ({ to, sdp } = {}) => {
        if (socket.data.role !== 'CONTROLLER' || !sdp) return;
        const sender = voicePeers.get(socket.id);
        if (!sender || !voicePeers.has(to)) return;
        io.to(to).emit('voice:offer', { from: socket.id, name: sender.name, sdp });
    });

    socket.on('voice:answer', ({ to, sdp } = {}) => {
        if (socket.data.role !== 'CONTROLLER' || !sdp) return;
        if (!voicePeers.has(socket.id) || !voicePeers.has(to)) return;
        io.to(to).emit('voice:answer', { from: socket.id, sdp });
    });

    socket.on('voice:ice', ({ to, candidate } = {}) => {
        if (socket.data.role !== 'CONTROLLER' || !candidate) return;
        if (!voicePeers.has(socket.id) || !voicePeers.has(to)) return;
        io.to(to).emit('voice:ice', { from: socket.id, candidate });
    });

    // Automatic low-bandwidth binary PCM relay fallback (ensures phone 4G/5G <-> Wi-Fi works behind symmetric NAT)
    socket.on('voice:audio', (payload) => {
        if (socket.data.role !== 'CONTROLLER' || !payload) return;
        const sender = voicePeers.get(socket.id);
        if (!sender || !sender.micOn) return;
        const { pcm, sampleRate } = payload;
        if (!pcm || typeof pcm !== 'object' || Array.isArray(pcm)) return;
        const byteLen = pcm.byteLength || pcm.length || 0;
        if (byteLen === 0 || byteLen > 32768) return;
        const safeRate = Math.max(8000, Math.min(48000, Number(sampleRate) || 16000));
        socket.to(VOICE_ROOM).emit('voice:audio', {
            from: socket.id,
            name: sender.name,
            sampleRate: safeRate,
            pcm
        });
    });

    socket.on('disconnect', () => {
        onlineControllers.delete(socket.id);
        leaveVoiceChannel(socket);
        if (socket.data.role === 'CONTROLLER') {
            broadcastVoiceMeta();
        }
        console.log(`Client disconnected: ${socket.id}`);
    });
});

// Serve static frontend files (only when the production build exists)
const distPath = path.join(__dirname, '../client/dist');
const hasDist = fs.existsSync(path.join(distPath, 'index.html'));

if (hasDist) {
    app.use(express.static(distPath));
}

app.use((req, res) => {
    if (hasDist) {
        return res.sendFile(path.join(distPath, 'index.html'));
    }
    res.status(404).json({
        error: 'Frontend not built.',
        hint: 'Run "npm run build" in client/ for production, or "npm run dev" in client/ for development.'
    });
});

if (require.main === module) {
    server.listen(PORT, () => {
        console.log(`ATC Server running on port ${PORT}`);
    });
}

module.exports = { app, server, io, game, issueToken, csvCell };
