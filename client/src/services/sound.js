// Synthesized Web Audio sound effects (zero external audio asset dependencies)
class SoundEngine {
    constructor() {
        this.ctx = null;
        this.muted = localStorage.getItem('atc_muted') === 'true';
        this.lastAlertTime = 0;
    }

    ensureContext() {
        if (this.muted || typeof window === 'undefined') return null;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        if (!this.ctx) {
            this.ctx = new AudioCtx();
        }
        if (this.ctx.state === 'suspended') {
            this.ctx.resume().catch(() => {});
        }
        return this.ctx;
    }

    setMuted(muted) {
        this.muted = Boolean(muted);
        localStorage.setItem('atc_muted', String(this.muted));
    }

    isMuted() {
        return this.muted;
    }

    tone(freq, duration, type = 'sine', volume = 0.06, delay = 0) {
        const ctx = this.ensureContext();
        if (!ctx) return;

        const now = ctx.currentTime + delay;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);

        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(volume, now + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now);
        osc.stop(now + duration + 0.02);
    }

    playClick() {
        this.tone(1200, 0.04, 'triangle', 0.04);
    }

    playCommand() {
        this.tone(920, 0.05, 'sine', 0.05, 0);
        this.tone(1320, 0.06, 'sine', 0.05, 0.055);
    }

    playCaution() {
        const now = Date.now();
        if (now - this.lastAlertTime < 2500) return;
        this.lastAlertTime = now;
        this.tone(740, 0.12, 'triangle', 0.07, 0);
        this.tone(587, 0.16, 'triangle', 0.07, 0.14);
    }

    playAlert() {
        const now = Date.now();
        if (now - this.lastAlertTime < 2500) return;
        this.lastAlertTime = now;
        this.tone(880, 0.1, 'sawtooth', 0.05, 0);
        this.tone(622, 0.1, 'sawtooth', 0.05, 0.12);
        this.tone(880, 0.12, 'sawtooth', 0.05, 0.24);
    }

    playSuccess() {
        this.tone(523.25, 0.08, 'sine', 0.04, 0);
        this.tone(659.25, 0.12, 'sine', 0.04, 0.08);
    }
}

export const sound = new SoundEngine();
