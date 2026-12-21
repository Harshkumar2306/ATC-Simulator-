import { socket } from './socket';

const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
];

class VoiceEngine {
    constructor() {
        this.active = false;
        this.localStream = null;
        this.peers = new Map(); // peerId -> RTCPeerConnection
        this.remoteAudios = new Map(); // peerId -> HTMLAudioElement
        this.pendingIce = new Map(); // peerId -> RTCIceCandidateInit[]
        this.audioCtx = null;
        this.vadInterval = null;
        this.speaking = false;
        this.lastLoudAt = 0;
        this.listenersBound = false;
        this.onError = null;
        this.onLocalSpeaking = null;
    }

    bindSocketListeners() {
        if (this.listenersBound) return;
        this.listenersBound = true;

        socket.on('voice:existing-peers', (list = []) => {
            if (!this.active) return;
            list.forEach((peer) => {
                if (peer?.id && peer.id !== socket.id) {
                    this.createPeerAndOffer(peer.id);
                }
            });
        });

        socket.on('voice:offer', async ({ from, sdp } = {}) => {
            if (!this.active || !from || !sdp) return;
            try {
                const pc = this.ensurePeerConnection(from);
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

        socket.on('voice:peer-left', ({ id } = {}) => {
            if (id) this.closePeer(id);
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
                audioEl.style.display = 'none';
                document.body.appendChild(audioEl);
                this.remoteAudios.set(peerId, audioEl);
            }
            audioEl.srcObject = stream;
            audioEl.play().catch(() => {
                // Browser autoplay policy fallback — user interaction already occurred via mic click
            });
        };

        pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
                this.closePeer(peerId);
            }
        };

        return pc;
    }

    async createPeerAndOffer(peerId) {
        try {
            const pc = this.ensurePeerConnection(peerId);
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socket.emit('voice:offer', { to: peerId, sdp: pc.localDescription });
        } catch (err) {
            console.error('Failed creating WebRTC offer:', err);
        }
    }

    closePeer(peerId) {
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

    startVAD(stream) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;

        try {
            this.audioCtx = new AudioCtx();
            const source = this.audioCtx.createMediaStreamSource(stream);
            const analyser = this.audioCtx.createAnalyser();
            analyser.fftSize = 512;
            source.connect(analyser);

            const data = new Uint8Array(analyser.fftSize);
            this.lastLoudAt = 0;
            this.speaking = false;

            this.vadInterval = setInterval(() => {
                if (!this.active) return;
                analyser.getByteTimeDomainData(data);
                let sum = 0;
                for (let i = 0; i < data.length; i++) {
                    const v = (data[i] - 128) / 128;
                    sum += v * v;
                }
                const rms = Math.sqrt(sum / data.length);
                const now = Date.now();
                if (rms > 0.025) {
                    this.lastLoudAt = now;
                }
                const nextSpeaking = (now - this.lastLoudAt) < 420;
                if (nextSpeaking !== this.speaking) {
                    this.speaking = nextSpeaking;
                    this.onLocalSpeaking?.(nextSpeaking);
                    socket.emit('voice:speaking', { speaking: nextSpeaking });
                }
            }, 90);
        } catch (err) {
            console.warn('VAD unavailable:', err);
        }
    }

    async join(name) {
        if (this.active) return true;
        this.bindSocketListeners();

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
            this.localStream = stream;
            this.active = true;
            this.startVAD(stream);
            socket.emit('voice:join', { name });
            return true;
        } catch (err) {
            let msg = 'Microphone access denied. Allow mic permission in browser settings.';
            if (err?.name === 'NotFoundError') {
                msg = 'No microphone device detected.';
            }
            this.onError?.(msg);
            this.leave();
            return false;
        }
    }

    rename(name) {
        if (this.active) {
            socket.emit('voice:rename', { name });
        }
    }

    leave() {
        const wasActive = this.active;
        this.active = false;

        if (this.vadInterval) {
            clearInterval(this.vadInterval);
            this.vadInterval = null;
        }
        if (this.audioCtx) {
            this.audioCtx.close().catch(() => {});
            this.audioCtx = null;
        }
        if (this.localStream) {
            this.localStream.getTracks().forEach((track) => track.stop());
            this.localStream = null;
        }
        for (const peerId of Array.from(this.peers.keys())) {
            this.closePeer(peerId);
        }
        if (this.speaking) {
            this.speaking = false;
            this.onLocalSpeaking?.(false);
        }
        if (wasActive && socket.connected) {
            socket.emit('voice:leave');
        }
    }
}

export const voice = new VoiceEngine();
