import { socket } from './socket';

const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
];

const TARGET_SAMPLE_RATE = 16000;
const SCRIPT_BUFFER_SIZE = 4096;
const VAD_THRESHOLD = 0.015;
const VAD_HANG_MS = 500;
const JITTER_BUFFER_SEC = 0.06;
const CONNECTING_GRACE_MS = 2500;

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
    return null;
}

class VoiceEngine {
    constructor() {
        this.active = false;
        this.micEnabled = false;
        this.localStream = null;
        this.peers = new Map(); // peerId -> RTCPeerConnection
        this.p2pConnected = new Set(); // peerIds with connected WebRTC P2P
        this.knownPeerIds = new Set(); // other controllers currently in voice room
        this.remoteAudios = new Map(); // peerId -> HTMLAudioElement
        this.pendingIce = new Map(); // peerId -> RTCIceCandidateInit[]
        this.remotePlayHeads = new Map(); // peerId -> AudioContext scheduled time

        this.captureCtx = null;
        this.captureSource = null;
        this.scriptProcessor = null;
        this.captureMuteGain = null;
        this.playbackCtx = null;

        this.speaking = false;
        this.lastLoudAt = 0;
        this.status = 'off';
        this.playbackBlocked = false;
        this.joinedAt = 0;
        this.statusTimer = null;
        this.listenersBound = false;

        this.onError = null;
        this.onLocalSpeaking = null;
        this.onStatusChange = null;
        this.onPlaybackBlocked = null;
    }

    setStatus(next) {
        if (this.status !== next) {
            this.status = next;
            this.onStatusChange?.(next);
        }
    }

    setPlaybackBlocked(blocked) {
        if (this.playbackBlocked !== blocked) {
            this.playbackBlocked = blocked;
            this.onPlaybackBlocked?.(blocked);
        }
    }

    needsRelay() {
        for (const id of this.knownPeerIds) {
            if (!this.p2pConnected.has(id)) return true;
        }
        return false;
    }

    computeStatus() {
        if (!this.active) return 'off';
        if (this.knownPeerIds.size === 0) return 'waiting';
        if (!this.needsRelay()) return 'p2p';

        const elapsed = Date.now() - this.joinedAt;
        if (elapsed < CONNECTING_GRACE_MS) {
            for (const id of this.knownPeerIds) {
                const pc = this.peers.get(id);
                if (pc && (pc.connectionState === 'new' || pc.connectionState === 'connecting')) {
                    return 'connecting';
                }
            }
        }
        return 'relay';
    }

    refreshStatus() {
        this.setStatus(this.computeStatus());
    }

    updatePeers(peers = [], myId = socket.id) {
        const next = new Set();
        for (const peer of peers) {
            if (peer?.id && peer.id !== myId) {
                next.add(peer.id);
            }
        }
        this.knownPeerIds = next;
        // Clean up p2pConnected entries for peers that left
        for (const id of Array.from(this.p2pConnected)) {
            if (!next.has(id)) this.p2pConnected.delete(id);
        }
        this.refreshStatus();
    }

    // Must be called synchronously inside a user tap/click handler on iOS Safari & Android Chrome
    unlockAudio() {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
            try {
                if (!this.playbackCtx || this.playbackCtx.state === 'closed') {
                    this.playbackCtx = new AudioCtx();
                }
                if (this.playbackCtx.state === 'suspended') {
                    this.playbackCtx.resume().catch(() => {});
                }
                // Play a 1-sample silent buffer to unlock iOS Safari Web Audio hardware path
                const silent = this.playbackCtx.createBuffer(1, 1, 22050);
                const src = this.playbackCtx.createBufferSource();
                src.buffer = silent;
                src.connect(this.playbackCtx.destination);
                src.start(0);
            } catch (err) {
                console.warn('AudioContext unlock failed:', err);
            }
        }

        if (this.captureCtx && this.captureCtx.state === 'suspended') {
            this.captureCtx.resume().catch(() => {});
        }

        let anyBlocked = false;
        const retries = [];
        for (const audioEl of this.remoteAudios.values()) {
            try {
                const p = audioEl.play();
                if (p && typeof p.catch === 'function') {
                    retries.push(
                        p.catch(() => {
                            anyBlocked = true;
                        })
                    );
                }
            } catch {
                anyBlocked = true;
            }
        }

        if (retries.length > 0) {
            Promise.all(retries).then(() => {
                const ctxSuspended = this.playbackCtx && this.playbackCtx.state === 'suspended';
                this.setPlaybackBlocked(anyBlocked || Boolean(ctxSuspended));
            });
        } else if (this.playbackCtx && this.playbackCtx.state !== 'suspended') {
            this.setPlaybackBlocked(false);
        }
    }

    bindSocketListeners() {
        if (this.listenersBound) return;
        this.listenersBound = true;

        socket.on('voice:existing-peers', (list = []) => {
            if (!this.active) return;
            list.forEach((peer) => {
                if (peer?.id && peer.id !== socket.id) {
                    this.knownPeerIds.add(peer.id);
                    this.createPeerAndOffer(peer.id);
                }
            });
            this.refreshStatus();
        });

        socket.on('voice:peer-joined', ({ id } = {}) => {
            if (!this.active || !id || id === socket.id) return;
            this.knownPeerIds.add(id);
            this.refreshStatus();
        });

        socket.on('voice:offer', async ({ from, sdp } = {}) => {
            if (!this.active || !from || !sdp) return;
            this.knownPeerIds.add(from);
            this.refreshStatus();
            try {
                const pc = this.ensurePeerConnection(from);
                // Polite-peer glare resolution when both users toggle Mic simultaneously
                if (pc.signalingState !== 'stable') {
                    const isPolite = String(socket.id || '') < String(from);
                    if (!isPolite) return;
                    await pc.setLocalDescription({ type: 'rollback' });
                }
                await pc.setRemoteDescription(new RTCSessionDescription(sdp));
                await this.flushPendingIce(from, pc);
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                socket.emit('voice:answer', { to: from, sdp: pc.localDescription });
            } catch (err) {
                console.error('Voice offer handling failed:', err);
            }
        });

        socket.on('voice:answer', async ({ from, sdp } = {}) => {
            if (!this.active || !from || !sdp) return;
            const pc = this.peers.get(from);
            if (!pc) return;
            try {
                await pc.setRemoteDescription(new RTCSessionDescription(sdp));
                await this.flushPendingIce(from, pc);
            } catch (err) {
                console.error('Voice answer handling failed:', err);
            }
        });

        socket.on('voice:ice', async ({ from, candidate } = {}) => {
            if (!this.active || !from || !candidate) return;
            const pc = this.peers.get(from);
            if (!pc || !pc.remoteDescription) {
                if (!this.pendingIce.has(from)) this.pendingIce.set(from, []);
                this.pendingIce.get(from).push(candidate);
                return;
            }
            try {
                await pc.addIceCandidate(new RTCIceCandidate(candidate));
            } catch (err) {
                console.error('ICE candidate error:', err);
            }
        });

        socket.on('voice:audio', (payload) => {
            this.handleIncomingAudio(payload);
        });

        socket.on('voice:peer-left', ({ id } = {}) => {
            if (!id) return;
            this.knownPeerIds.delete(id);
            this.p2pConnected.delete(id);
            this.remotePlayHeads.delete(id);
            this.closePeer(id);
            this.refreshStatus();
        });
    }

    async flushPendingIce(peerId, pc) {
        const queued = this.pendingIce.get(peerId);
        if (!queued || queued.length === 0) return;
        this.pendingIce.delete(peerId);
        for (const cand of queued) {
            try {
                await pc.addIceCandidate(new RTCIceCandidate(cand));
            } catch (err) {
                console.error('Queued ICE candidate error:', err);
            }
        }
    }

    ensurePeerConnection(peerId) {
        const existing = this.peers.get(peerId);
        if (existing) return existing;

        const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
        this.peers.set(peerId, pc);

        if (this.localStream) {
            this.localStream.getTracks().forEach((track) => {
                pc.addTrack(track, this.localStream);
            });
        }

        pc.onicecandidate = (e) => {
            if (e.candidate && this.active) {
                socket.emit('voice:ice', { to: peerId, candidate: e.candidate });
            }
        };

        pc.ontrack = (e) => {
            if (!this.active) return;
            const stream = e.streams?.[0];
            if (!stream) return;
            let audioEl = this.remoteAudios.get(peerId);
            if (!audioEl) {
                audioEl = document.createElement('audio');
                audioEl.autoplay = true;
                audioEl.playsInline = true;
                audioEl.setAttribute('playsinline', '');
                audioEl.muted = false;
                audioEl.volume = 1;
                audioEl.style.cssText = 'position:fixed;width:0;height:0;opacity:0;pointer-events:none;';
                document.body.appendChild(audioEl);
                this.remoteAudios.set(peerId, audioEl);
            }
            audioEl.srcObject = stream;
            const playPromise = audioEl.play();
            if (playPromise && typeof playPromise.then === 'function') {
                playPromise
                    .then(() => {
                        if (this.playbackCtx?.state !== 'suspended') {
                            this.setPlaybackBlocked(false);
                        }
                    })
                    .catch(() => {
                        this.setPlaybackBlocked(true);
                    });
            }
        };

        pc.onconnectionstatechange = () => {
            const state = pc.connectionState;
            if (state === 'connected') {
                this.p2pConnected.add(peerId);
                this.refreshStatus();
            } else if (state === 'disconnected' || state === 'failed' || state === 'closed') {
                this.p2pConnected.delete(peerId);
                if (state === 'failed' || state === 'closed') {
                    this.closePeer(peerId);
                }
                this.refreshStatus();
            } else {
                this.refreshStatus();
            }
        };

        return pc;
    }

    async createPeerAndOffer(peerId) {
        try {
            const pc = this.ensurePeerConnection(peerId);
            if (!this.localStream && pc.getTransceivers().length === 0) {
                // Ensure listen-only peers still negotiate an incoming audio channel
                pc.addTransceiver('audio', { direction: 'recvonly' });
            }
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socket.emit('voice:offer', { to: peerId, sdp: pc.localDescription });
        } catch (err) {
            console.error('Failed creating WebRTC offer:', err);
        }
    }

    async renegotiatePeer(peerId, pc) {
        if (!this.active || !pc || pc.signalingState !== 'stable') return;
        try {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socket.emit('voice:offer', { to: peerId, sdp: pc.localDescription });
        } catch (err) {
            console.warn('Voice renegotiation failed:', err);
        }
    }

    closePeer(peerId) {
        this.p2pConnected.delete(peerId);
        const pc = this.peers.get(peerId);
        if (pc) {
            try { pc.close(); } catch { /* noop */ }
            this.peers.delete(peerId);
        }
        const audioEl = this.remoteAudios.get(peerId);
        if (audioEl) {
            try {
                audioEl.pause();
                audioEl.srcObject = null;
                audioEl.remove();
            } catch { /* noop */ }
            this.remoteAudios.delete(peerId);
        }
        this.pendingIce.delete(peerId);
    }

    handleIncomingAudio(payload) {
        if (!this.active || !payload) return;
        const { from, sampleRate, pcm } = payload;
        if (!from || from === socket.id || !pcm) return;

        // Avoid double audio / echo when direct WebRTC P2P is already connected to this peer
        if (this.p2pConnected.has(from)) return;

        const int16 = toInt16Array(pcm);
        if (!int16 || int16.length === 0) return;

        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;

        if (!this.playbackCtx || this.playbackCtx.state === 'closed') {
            try {
                this.playbackCtx = new AudioCtx();
            } catch {
                this.setPlaybackBlocked(true);
                return;
            }
        }

        if (this.playbackCtx.state === 'suspended') {
            this.playbackCtx.resume().catch(() => {});
            if (this.playbackCtx.state === 'suspended') {
                this.setPlaybackBlocked(true);
                return;
            }
        }

        this.setPlaybackBlocked(false);

        try {
            const safeRate = Math.max(8000, Math.min(48000, Number(sampleRate) || TARGET_SAMPLE_RATE));
            const buffer = this.playbackCtx.createBuffer(1, int16.length, safeRate);
            const channel = buffer.getChannelData(0);
            for (let i = 0; i < int16.length; i++) {
                channel[i] = int16[i] / 0x8000;
            }

            const src = this.playbackCtx.createBufferSource();
            src.buffer = buffer;
            src.connect(this.playbackCtx.destination);

            const now = this.playbackCtx.currentTime;
            let startAt = this.remotePlayHeads.get(from) || 0;
            if (startAt < now || startAt > now + 0.5) {
                startAt = now + JITTER_BUFFER_SEC;
            }
            src.start(startAt);
            this.remotePlayHeads.set(from, startAt + buffer.duration);
        } catch (err) {
            console.warn('Relay audio playback failed:', err);
        }
    }

    startCapturePipeline(stream) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;

        try {
            // Reuse the gesture-unlocked playbackCtx so iOS Safari never leaves captureCtx suspended after getUserMedia()
            if (!this.playbackCtx || this.playbackCtx.state === 'closed') {
                this.playbackCtx = new AudioCtx();
            }
            this.captureCtx = this.playbackCtx;
            if (this.captureCtx.state === 'suspended') {
                this.captureCtx.resume().catch(() => {});
            }

            this.captureSource = this.captureCtx.createMediaStreamSource(stream);
            this.scriptProcessor = this.captureCtx.createScriptProcessor(SCRIPT_BUFFER_SIZE, 1, 1);
            this.captureMuteGain = this.captureCtx.createGain();
            this.captureMuteGain.gain.value = 0;

            this.lastLoudAt = 0;
            this.speaking = false;

            this.scriptProcessor.onaudioprocess = (e) => {
                if (!this.active || !this.micEnabled) return;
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
                    socket.emit('voice:speaking', { speaking: nextSpeaking });
                }

                // Stream compact 16 kHz mono Int16 PCM only while speaking and when any peer lacks P2P
                if (nextSpeaking && this.needsRelay() && socket.connected) {
                    const int16 = downsampleToInt16(input, this.captureCtx.sampleRate, TARGET_SAMPLE_RATE);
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
            this.captureMuteGain.connect(this.captureCtx.destination);
        } catch (err) {
            console.warn('Voice capture pipeline unavailable:', err);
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
        if (this.captureCtx && this.captureCtx !== this.playbackCtx) {
            this.captureCtx.close().catch(() => {});
        }
        this.captureCtx = null;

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
            const msg = 'Live microphone requires HTTPS (or localhost) and a modern browser.';
            this.onError?.(msg);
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
            // If user muted speaker / left while permission dialog was open, stop immediately
            if (!this.active) {
                stream.getTracks().forEach((track) => track.stop());
                return false;
            }
            this.localStream = stream;
            this.micEnabled = true;
            this.startCapturePipeline(stream);

            const audioTrack = stream.getAudioTracks()[0];
            if (audioTrack) {
                for (const [peerId, pc] of this.peers.entries()) {
                    const transceiver = pc.getTransceivers().find(
                        (t) => t.sender?.track?.kind === 'audio' || t.receiver?.track?.kind === 'audio'
                    );
                    if (transceiver) {
                        await transceiver.sender.replaceTrack(audioTrack).catch(() => {});
                        try { transceiver.direction = 'sendrecv'; } catch { /* noop */ }
                    } else {
                        pc.addTrack(audioTrack, stream);
                    }
                    this.renegotiatePeer(peerId, pc);
                }
            }

            if (socket.connected) {
                socket.emit('voice:state', { micOn: true, listening: true });
            }
            this.refreshStatus();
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

        for (const pc of this.peers.values()) {
            const senders = pc.getSenders();
            for (const sender of senders) {
                if (sender.track === null || sender.track?.kind === 'audio') {
                    sender.replaceTrack(null).catch(() => {});
                }
            }
        }
        if (this.active && socket.connected) {
            socket.emit('voice:state', { micOn: false, listening: true });
        }
        this.refreshStatus();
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
        this.joinedAt = Date.now();
        this.refreshStatus();

        if (this.statusTimer) clearInterval(this.statusTimer);
        this.statusTimer = setInterval(() => {
            if (!this.active) return;
            this.refreshStatus();
        }, 700);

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

        if (this.statusTimer) {
            clearInterval(this.statusTimer);
            this.statusTimer = null;
        }

        this.stopCapturePipeline();

        if (this.playbackCtx) {
            this.playbackCtx.close().catch(() => {});
            this.playbackCtx = null;
        }
        this.remotePlayHeads.clear();

        for (const peerId of Array.from(this.peers.keys())) {
            this.closePeer(peerId);
        }
        this.p2pConnected.clear();
        this.setPlaybackBlocked(false);
        this.setStatus('off');

        if (wasActive && socket.connected) {
            socket.emit('voice:leave');
        }
    }
}

export const voice = new VoiceEngine();
