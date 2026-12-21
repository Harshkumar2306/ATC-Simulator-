import { socket } from './socket';

const TARGET_SAMPLE_RATE = 16000;
const SCRIPT_BUFFER_SIZE = 2048; // ~43ms at 48kHz — low latency & smooth streaming
const VAD_THRESHOLD = 0.010;
const VAD_HANG_MS = 600;
const JITTER_BUFFER_SEC = 0.08;

function downsampleToInt16(float32, inputRate, targetRate) {
    if (!float32 || float32.length === 0) return new Int16Array(0);
    if (inputRate === targetRate) {
        const out = new Int16Array(float32.length);
        for (let i = 0; i < float32.length; i++) {
            const s = Math.max(-1, Math.min(1, float32[i]));
            out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        return out;
    }

    const ratio = inputRate / targetRate;
    const outLen = Math.max(1, Math.floor(float32.length / ratio));
    const out = new Int16Array(outLen);
    let offsetResult = 0;
    let offsetBuffer = 0;

    while (offsetResult < outLen) {
        const nextOffsetBuffer = Math.min(float32.length, Math.round((offsetResult + 1) * ratio));
        let accum = 0;
        let count = 0;
        for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
            accum += float32[i];
            count++;
        }
        const avg = count > 0 ? accum / count : 0;
        const s = Math.max(-1, Math.min(1, avg));
        out[offsetResult] = s < 0 ? s * 0x8000 : s * 0x7fff;
        offsetResult++;
        offsetBuffer = nextOffsetBuffer;
    }
    return out;
}

function toInt16Array(pcm) {
    if (!pcm) return null;
    if (pcm instanceof Int16Array) return pcm;
    if (pcm instanceof ArrayBuffer) {
        const len = Math.floor(pcm.byteLength / 2);
        return len > 0 ? new Int16Array(pcm, 0, len) : null;
    }
    if (ArrayBuffer.isView(pcm)) {
        const len = Math.floor(pcm.byteLength / 2);
        if (len === 0) return null;
        if (pcm.byteOffset % 2 === 0) {
            return new Int16Array(pcm.buffer, pcm.byteOffset, len);
        }
        const copy = new Uint8Array(pcm.buffer, pcm.byteOffset, len * 2).slice();
        return new Int16Array(copy.buffer);
    }
    // Fallback if any proxy serialized a Node Buffer as JSON { type: 'Buffer', data: [...] }
    if (pcm.type === 'Buffer' && Array.isArray(pcm.data) && pcm.data.length >= 2) {
        const bytes = new Uint8Array(pcm.data);
        const len = Math.floor(bytes.byteLength / 2);
        return new Int16Array(bytes.buffer, 0, len);
    }
    return null;
}

class VoiceEngine {
    constructor() {
        this.active = false;
        this.micEnabled = false;
        this.localStream = null;
        this.knownPeerIds = new Set(); // other controllers currently in voice room
        this.remotePlayHeads = new Map(); // peerId -> AudioContext scheduled time

        this.playbackCtx = null;
        this.compressor = null;
        this.captureSource = null;
        this.scriptProcessor = null;
        this.captureMuteGain = null;

        this.speaking = false;
        this.lastLoudAt = 0;
        this.playbackBlocked = false;
        this.listenersBound = false;

        this.onError = null;
        this.onLocalSpeaking = null;
        this.onStatusChange = null;
        this.onPlaybackBlocked = null;
    }

    setPlaybackBlocked(blocked) {
        if (this.playbackBlocked !== blocked) {
            this.playbackBlocked = blocked;
            this.onPlaybackBlocked?.(blocked);
        }
    }

    ensurePlaybackContext() {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        if (!this.playbackCtx || this.playbackCtx.state === 'closed') {
            this.playbackCtx = new AudioCtx();
            this.compressor = this.playbackCtx.createDynamicsCompressor();
            this.compressor.threshold.value = -18;
            this.compressor.knee.value = 18;
            this.compressor.ratio.value = 4;
            this.compressor.attack.value = 0.005;
            this.compressor.release.value = 0.12;
            this.compressor.connect(this.playbackCtx.destination);

            this.playbackCtx.onstatechange = () => {
                if (!this.playbackCtx) return;
                if (this.playbackCtx.state === 'running') {
                    this.setPlaybackBlocked(false);
                } else if (this.playbackCtx.state === 'suspended' && this.active) {
                    this.setPlaybackBlocked(true);
                }
            };
        }
        return this.playbackCtx;
    }

    updatePeers(peers = [], myId = socket.id) {
        const next = new Set();
        for (const peer of peers) {
            if (peer?.id && (!myId || peer.id !== myId)) {
                next.add(peer.id);
            }
        }
        this.knownPeerIds = next;
    }

    // Must be called synchronously inside a user tap/click handler on iOS Safari & Android Chrome
    unlockAudio() {
        try {
            const ctx = this.ensurePlaybackContext();
            if (!ctx) return;
            if (ctx.state === 'suspended') {
                ctx.resume()
                    .then(() => {
                        if (ctx.state === 'running') this.setPlaybackBlocked(false);
                    })
                    .catch(() => {});
            }
            // Play a 1-sample silent buffer to unlock iOS Safari Web Audio hardware path
            const silent = ctx.createBuffer(1, 1, 22050);
            const src = ctx.createBufferSource();
            src.buffer = silent;
            src.connect(ctx.destination);
            src.start(0);
            if (ctx.state === 'running') {
                this.setPlaybackBlocked(false);
            }
        } catch (err) {
            console.warn('AudioContext unlock failed:', err);
        }
    }

    bindSocketListeners() {
        if (this.listenersBound) return;
        this.listenersBound = true;

        socket.on('voice:existing-peers', (list = []) => {
            if (!this.active) return;
            list.forEach((peer) => {
                if (peer?.id && (!socket.id || peer.id !== socket.id)) {
                    this.knownPeerIds.add(peer.id);
                }
            });
        });

        socket.on('voice:peer-joined', ({ id } = {}) => {
            if (!this.active || !id || (socket.id && id === socket.id)) return;
            this.knownPeerIds.add(id);
        });

        socket.on('voice:audio', (payload) => {
            this.handleIncomingAudio(payload);
        });

        socket.on('voice:peer-left', ({ id } = {}) => {
            if (!id) return;
            this.knownPeerIds.delete(id);
            this.remotePlayHeads.delete(id);
        });
    }

    handleIncomingAudio(payload) {
        if (!this.active || !payload) return;
        const { from, sampleRate, pcm } = payload;
        if (!from || (socket.id && from === socket.id) || !pcm) return;

        const int16 = toInt16Array(pcm);
        if (!int16 || int16.length === 0) return;

        let ctx;
        try {
            ctx = this.ensurePlaybackContext();
        } catch {
            this.setPlaybackBlocked(true);
            return;
        }
        if (!ctx) return;

        if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
            this.setPlaybackBlocked(true);
            return;
        }

        this.setPlaybackBlocked(false);

        try {
            const safeRate = Math.max(8000, Math.min(48000, Number(sampleRate) || TARGET_SAMPLE_RATE));
            const buffer = ctx.createBuffer(1, int16.length, safeRate);
            const channel = buffer.getChannelData(0);
            for (let i = 0; i < int16.length; i++) {
                channel[i] = int16[i] / 0x8000;
            }

            const src = ctx.createBufferSource();
            src.buffer = buffer;
            src.connect(this.compressor || ctx.destination);

            const now = ctx.currentTime;
            let startAt = this.remotePlayHeads.get(from) || 0;
            if (startAt < now || startAt > now + 0.5) {
                startAt = now + JITTER_BUFFER_SEC;
            }
            src.start(startAt);
            this.remotePlayHeads.set(from, startAt + buffer.duration);
        } catch (err) {
            console.warn('Voice audio playback failed:', err);
        }
    }

    startCapturePipeline(stream) {
        try {
            const ctx = this.ensurePlaybackContext();
            if (!ctx) return;
            if (ctx.state === 'suspended') {
                ctx.resume().catch(() => {});
            }

            this.captureSource = ctx.createMediaStreamSource(stream);
            this.scriptProcessor = ctx.createScriptProcessor(SCRIPT_BUFFER_SIZE, 1, 1);
            this.captureMuteGain = ctx.createGain();
            this.captureMuteGain.gain.value = 0;

            this.lastLoudAt = 0;
            this.speaking = false;

            this.scriptProcessor.onaudioprocess = (e) => {
                if (!this.active || !this.micEnabled || !this.playbackCtx) return;
                const input = e.inputBuffer.getChannelData(0);
                let sum = 0;
                for (let i = 0; i < input.length; i++) {
                    sum += input[i] * input[i];
                }
                const rms = Math.sqrt(sum / input.length);
                const now = Date.now();
                if (rms > VAD_THRESHOLD) {
                    this.lastLoudAt = now;
                }
                const nextSpeaking = (now - this.lastLoudAt) < VAD_HANG_MS;
                if (nextSpeaking !== this.speaking) {
                    this.speaking = nextSpeaking;
                    this.onLocalSpeaking?.(nextSpeaking);
                    if (socket.connected) {
                        socket.emit('voice:speaking', { speaking: nextSpeaking });
                    }
                }

                // Stream compact 16 kHz mono Int16 PCM whenever speaking and other controllers are in the room
                if (nextSpeaking && socket.connected && this.knownPeerIds.size > 0) {
                    const int16 = downsampleToInt16(input, this.playbackCtx.sampleRate, TARGET_SAMPLE_RATE);
                    if (int16.length > 0) {
                        socket.emit('voice:audio', {
                            sampleRate: TARGET_SAMPLE_RATE,
                            pcm: int16.buffer
                        });
                    }
                }
            };

            this.captureSource.connect(this.scriptProcessor);
            this.scriptProcessor.connect(this.captureMuteGain);
            this.captureMuteGain.connect(ctx.destination);
        } catch (err) {
            console.warn('Voice capture pipeline unavailable:', err);
            this.onError?.('Unable to initialize microphone audio pipeline.');
        }
    }

    stopCapturePipeline() {
        if (this.scriptProcessor) {
            this.scriptProcessor.onaudioprocess = null;
            try { this.scriptProcessor.disconnect(); } catch { /* noop */ }
            this.scriptProcessor = null;
        }
        if (this.captureSource) {
            try { this.captureSource.disconnect(); } catch { /* noop */ }
            this.captureSource = null;
        }
        if (this.captureMuteGain) {
            try { this.captureMuteGain.disconnect(); } catch { /* noop */ }
            this.captureMuteGain = null;
        }
        if (this.localStream) {
            this.localStream.getTracks().forEach((track) => track.stop());
            this.localStream = null;
        }
        if (this.speaking) {
            this.speaking = false;
            this.onLocalSpeaking?.(false);
            if (socket.connected) {
                socket.emit('voice:speaking', { speaking: false });
            }
        }
    }

    async enableMic() {
        if (!this.active || this.micEnabled) return true;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            this.onError?.('Live microphone requires HTTPS (or localhost) and a modern browser.');
            return false;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                },
                video: false
            });
            // If user muted speaker / disconnected while the permission prompt was open, clean up
            if (!this.active) {
                stream.getTracks().forEach((track) => track.stop());
                return false;
            }
            this.localStream = stream;
            this.micEnabled = true;

            // Tell server BEFORE starting capture so zero initial audio chunks are rejected
            if (socket.connected) {
                socket.emit('voice:state', { micOn: true, listening: true });
            }
            this.startCapturePipeline(stream);
            return true;
        } catch (err) {
            let msg = 'Microphone access denied. You can still listen to others with Speaker ON.';
            if (err?.name === 'NotFoundError') {
                msg = 'No microphone device detected. Listen-only mode stays active.';
            }
            this.onError?.(msg);
            this.micEnabled = false;
            if (socket.connected && this.active) {
                socket.emit('voice:state', { micOn: false, listening: true });
            }
            return false;
        }
    }

    disableMic() {
        if (!this.micEnabled && !this.localStream) return;
        this.micEnabled = false;
        this.stopCapturePipeline();
        if (this.active && socket.connected) {
            socket.emit('voice:state', { micOn: false, listening: true });
        }
    }

    async setMicEnabled(enabled) {
        if (!this.active) return false;
        if (enabled) {
            return this.enableMic();
        }
        this.disableMic();
        return true;
    }

    async join(name, withMic = false) {
        if (this.active) {
            await this.setMicEnabled(withMic);
            return true;
        }
        this.bindSocketListeners();

        this.active = true;
        this.micEnabled = false;
        socket.emit('voice:join', { name, micOn: false, listening: true });

        if (withMic) {
            await this.enableMic();
        }
        return true;
    }

    rename(name) {
        if (this.active) {
            socket.emit('voice:rename', { name });
        }
    }

    leave() {
        const wasActive = this.active;
        this.active = false;
        this.micEnabled = false;

        this.stopCapturePipeline();

        if (this.compressor) {
            try { this.compressor.disconnect(); } catch { /* noop */ }
            this.compressor = null;
        }
        if (this.playbackCtx) {
            this.playbackCtx.onstatechange = null;
            this.playbackCtx.close().catch(() => {});
            this.playbackCtx = null;
        }
        this.remotePlayHeads.clear();
        this.setPlaybackBlocked(false);

        if (wasActive && socket.connected) {
            socket.emit('voice:leave');
        }
    }
}

export const voice = new VoiceEngine();
