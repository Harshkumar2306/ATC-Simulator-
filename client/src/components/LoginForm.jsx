import React, { useState, useEffect, useRef } from 'react';
import { PlaneTakeoff, AlertCircle, Monitor, Radio, User } from 'lucide-react';

const LoginForm = ({ onLoginSuccess, onGuestLogin }) => {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [nameError, setNameError] = useState('');
    const [shakeName, setShakeName] = useState(false);
    const [operatorName, setOperatorName] = useState(() => localStorage.getItem('atc_operator_name') || '');
    const [serverState, setServerState] = useState('probing'); // 'probing' | 'waking' | 'online' | 'offline'
    const [activeFlights, setActiveFlights] = useState(null);
    const nameInputRef = useRef(null);

    const trimmedName = operatorName.trim();
    const isNameValid = trimmedName.length > 0;

    // Cold-start resilient health probe (retries with backoff for sleeping cloud dynos)
    useEffect(() => {
        let cancelled = false;
        let timer = null;
        let attempt = 0;
        const delays = [3000, 6000, 10000, 10000];

        const probe = async () => {
            try {
                const controller = new AbortController();
                const timeout = setTimeout(() => controller.abort(), 5000);
                const res = await fetch((import.meta.env.VITE_API_URL || '') + '/health', { signal: controller.signal });
                clearTimeout(timeout);
                if (cancelled) return;
                if (res.ok) {
                    const data = await res.json().catch(() => null);
                    setServerState('online');
                    if (data && typeof data.activeAircrafts === 'number') {
                        setActiveFlights(data.activeAircrafts);
                    }
                    return;
                }
            } catch {
                // Retry below
            }
            if (cancelled) return;
            if (attempt < delays.length) {
                setServerState('waking');
                timer = setTimeout(probe, delays[attempt]);
                attempt += 1;
            } else {
                setServerState('offline');
            }
        };

        probe();
        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
        };
    }, []);

    const triggerNameError = (msg) => {
        setNameError(msg);
        setShakeName(false);
        requestAnimationFrame(() => setShakeName(true));
        nameInputRef.current?.focus();
    };

    const handleStart = async (e) => {
        if (e) e.preventDefault();
        if (loading) return;

        if (!isNameValid) {
            triggerNameError('Enter your name to start the simulation.');
            return;
        }

        setNameError('');
        setLoading(true);
        setError('');
        try {
            const response = await fetch((import.meta.env.VITE_API_URL || '') + '/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
            });
            if (!response.ok) {
                throw new Error(`Server responded with ${response.status}`);
            }
            const data = await response.json();
            if (data.success && data.token) {
                const cleanName = trimmedName.slice(0, 32);
                localStorage.setItem('atc_operator_name', cleanName);
                onLoginSuccess(data.token, cleanName);
            } else {
                setError('Authentication failed: invalid token response.');
            }
        } catch (err) {
            console.error('Connection error:', err);
            const isLocal = typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location.hostname);
            setError(
                isLocal
                    ? 'Unable to reach the local ATC server. Verify the backend server is running and try again.'
                    : 'Simulation server is temporarily unavailable or waking up. Please wait a few seconds and retry.'
            );
        } finally {
            setLoading(false);
        }
    };

    const statusDot =
        serverState === 'online'
            ? 'bg-emerald-500 animate-pulse'
            : serverState === 'offline'
            ? 'bg-red-500'
            : 'bg-amber-400 animate-pulse';

    const statusLabel =
        serverState === 'online'
            ? 'Engine Online'
            : serverState === 'waking'
            ? 'Waking Server...'
            : serverState === 'offline'
            ? 'Engine Offline'
            : 'Connecting...';

    return (
        <div className="min-h-screen bg-[#060b14] radar-grid-bg flex flex-col md:flex-row items-center justify-center p-5 sm:p-8 lg:p-14 relative overflow-hidden font-sans gap-6 md:gap-12 lg:gap-20">
            {/* Ambient glow */}
            <div className="absolute top-1/4 left-1/5 w-[420px] h-[420px] bg-emerald-900/12 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute bottom-1/4 right-1/5 w-[420px] h-[420px] bg-cyan-900/10 rounded-full blur-3xl pointer-events-none" />

            {/* Subtle background rings (desktop only) */}
            <div className="absolute right-[-140px] top-1/2 -translate-y-1/2 w-[720px] h-[720px] rounded-full border border-emerald-500/[0.06] pointer-events-none hidden md:block" />
            <div className="absolute right-[-30px] top-1/2 -translate-y-1/2 w-[500px] h-[500px] rounded-full border border-dashed border-emerald-500/[0.08] pointer-events-none hidden md:block" />

            {/* LEFT SECTION — Compact Brand + Animated Mini Radar on Desktop */}
            <div className="z-10 w-full md:w-1/2 flex flex-col items-center md:items-start text-center md:text-left space-y-4 md:space-y-6 max-w-md animate-fade-slide">
                <div className="flex items-center gap-3.5">
                    <div className="relative group shrink-0">
                        <div className="absolute inset-0 bg-emerald-500 blur-xl opacity-20 group-hover:opacity-40 transition-opacity duration-500 rounded-2xl" />
                        <div className="w-12 h-12 sm:w-14 sm:h-14 md:w-16 md:h-16 bg-slate-900/90 border border-slate-700/80 rounded-2xl flex items-center justify-center relative z-10 shadow-2xl overflow-hidden">
                            <img src="/logo.png" alt="ATC Logo" className="w-full h-full object-cover" />
                        </div>
                    </div>

                    <div className="text-left">
                        <h1 className="text-3xl sm:text-4xl lg:text-5xl font-black text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 via-teal-300 to-cyan-400 tracking-tight leading-none">
                            ATC COMMAND
                        </h1>
                        <div className="flex flex-wrap items-center gap-2 mt-1.5">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-900/90 border border-slate-800 text-[10px] font-mono uppercase tracking-widest text-slate-300">
                                <span className={`w-1.5 h-1.5 rounded-full ${statusDot}`} />
                                {statusLabel}
                            </span>
                            {serverState === 'online' && activeFlights !== null && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase tracking-widest text-emerald-400/85">
                                    <Radio className="w-3 h-3" />
                                    {activeFlights} Traffic
                                </span>
                            )}
                        </div>
                    </div>
                </div>

                {/* Short single-line tagline */}
                <p className="text-slate-400 text-xs sm:text-sm font-mono tracking-wide">
                    Live radar scope &bull; Real-time tower voice
                </p>

                {/* Animated Mini Radar Scope (desktop only — keeps phone clean & above-the-fold) */}
                <div className="hidden md:flex items-center justify-center relative w-60 h-60 lg:w-64 lg:h-64 rounded-full bg-[#070d18]/90 border border-emerald-500/25 shadow-[0_0_50px_rgba(16,185,129,0.12)] overflow-hidden">
                    {/* Range rings */}
                    <div className="absolute inset-4 rounded-full border border-emerald-500/15" />
                    <div className="absolute inset-12 rounded-full border border-dashed border-emerald-500/20" />
                    <div className="absolute inset-20 rounded-full border border-emerald-500/15" />

                    {/* Crosshairs */}
                    <div className="absolute inset-x-0 top-1/2 h-px bg-emerald-500/15" />
                    <div className="absolute inset-y-0 left-1/2 w-px bg-emerald-500/15" />

                    {/* Rotating radar sweep beam */}
                    <div
                        className="absolute inset-0 animate-radar-sweep"
                        style={{
                            background: 'conic-gradient(from 0deg, rgba(16,185,129,0.34) 0deg, rgba(16,185,129,0.08) 38deg, transparent 78deg)'
                        }}
                    />

                    {/* Center runway bars */}
                    <div className="relative z-10 flex flex-col gap-2">
                        <div className="w-10 h-1 rounded-full bg-slate-500/70 border border-slate-300/30" />
                        <div className="w-10 h-1 rounded-full bg-slate-500/70 border border-slate-300/30" />
                    </div>

                    {/* Pulsing aircraft blips */}
                    <span
                        className="absolute top-[24%] left-[62%] w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_10px_#34d399] animate-blip-ping"
                        style={{ animationDelay: '0.6s' }}
                    />
                    <span
                        className="absolute top-[64%] left-[28%] w-2 h-2 rounded-full bg-sky-400 shadow-[0_0_10px_#38bdf8] animate-blip-ping"
                        style={{ animationDelay: '2.9s' }}
                    />
                    <span
                        className="absolute top-[36%] left-[26%] w-1.5 h-1.5 rounded-full bg-emerald-300 shadow-[0_0_8px_#6ee7b7] animate-blip-ping"
                        style={{ animationDelay: '3.9s' }}
                    />
                    <span
                        className="absolute top-[72%] left-[68%] w-1.5 h-1.5 rounded-full bg-amber-300 shadow-[0_0_8px_#fcd34d] animate-blip-ping"
                        style={{ animationDelay: '1.8s' }}
                    />

                    {/* Tiny corner label */}
                    <span className="absolute bottom-3 text-[9px] font-mono tracking-[0.25em] text-emerald-400/60 uppercase">
                        09L / 27R
                    </span>
                </div>
            </div>

            {/* RIGHT SECTION — ACCESS TERMINAL (immediately visible on phone with zero scroll) */}
            <div className="z-10 w-full md:w-1/2 flex flex-col items-center md:items-end justify-center max-w-[390px] animate-fade-slide">
                <form
                    onSubmit={handleStart}
                    noValidate
                    className="w-full relative bg-slate-900/75 border border-slate-800/90 p-6 sm:p-7 rounded-2xl backdrop-blur-xl shadow-[0_20px_60px_rgba(0,0,0,0.65)] flex flex-col gap-4 overflow-hidden"
                >
                    <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-emerald-400/60 to-transparent" />
                    <div className="absolute top-2.5 left-2.5 w-2.5 h-2.5 border-t border-l border-emerald-500/40 rounded-tl-sm" />
                    <div className="absolute top-2.5 right-2.5 w-2.5 h-2.5 border-t border-r border-emerald-500/40 rounded-tr-sm" />
                    <div className="absolute bottom-2.5 left-2.5 w-2.5 h-2.5 border-b border-l border-slate-700/70 rounded-bl-sm" />
                    <div className="absolute bottom-2.5 right-2.5 w-2.5 h-2.5 border-b border-r border-slate-700/70 rounded-br-sm" />

                    <div className="text-center space-y-1">
                        <div className="inline-block px-2.5 py-0.5 rounded bg-emerald-950/60 border border-emerald-800/50 text-[10px] font-mono text-emerald-400 uppercase tracking-[0.2em] mb-0.5">
                            Station TRACON-01
                        </div>
                        <h2 className="text-xl font-bold text-slate-100 uppercase tracking-wider">Access Terminal</h2>
                        <p className="text-slate-500 text-[11px] font-mono uppercase tracking-widest">Enter Name to Begin</p>
                    </div>

                    {error && (
                        <div className="bg-red-950/70 border border-red-500/60 text-red-200 text-xs font-mono p-3 rounded-xl flex items-start gap-2 animate-fade-slide">
                            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                            <span>{error}</span>
                        </div>
                    )}

                    {/* Required Controller Name */}
                    <div className="space-y-1.5">
                        <label
                            htmlFor="controller-name-input"
                            className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400 px-0.5"
                        >
                            <span>Your Name</span>
                            <span className="text-emerald-400">Required</span>
                        </label>
                        <div className={`relative ${shakeName ? 'animate-shake' : ''}`}>
                            <User className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${
                                nameError ? 'text-red-400' : 'text-slate-500'
                            }`} />
                            <input
                                ref={nameInputRef}
                                id="controller-name-input"
                                type="text"
                                required
                                value={operatorName}
                                onChange={(e) => {
                                    setOperatorName(e.target.value);
                                    if (nameError && e.target.value.trim().length > 0) {
                                        setNameError('');
                                    }
                                }}
                                maxLength={32}
                                placeholder="e.g. Harsh Kumar"
                                aria-label="Controller name (required)"
                                aria-invalid={Boolean(nameError)}
                                className={`w-full bg-slate-950/80 border rounded-xl pl-9 pr-3 py-2.5 text-sm font-mono text-slate-100 placeholder-slate-600 focus:outline-none transition-colors ${
                                    nameError
                                        ? 'border-red-500/80 focus:border-red-400'
                                        : 'border-slate-700/80 focus:border-emerald-500/80'
                                }`}
                            />
                        </div>
                        {nameError && (
                            <p className="text-[11px] font-mono text-red-400 flex items-center gap-1.5 px-0.5">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>{nameError}</span>
                            </p>
                        )}
                    </div>

                    <button
                        type="submit"
                        disabled={loading}
                        className={`group w-full px-5 py-3.5 text-white rounded-xl transition-all flex items-center justify-between gap-3 ${
                            isNameValid
                                ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 shadow-[0_0_24px_rgba(16,185,129,0.25)] hover:shadow-[0_0_32px_rgba(16,185,129,0.4)] transform hover:-translate-y-0.5'
                                : 'bg-slate-800/90 border border-slate-700 text-slate-400 hover:bg-slate-800'
                        } disabled:opacity-60`}
                    >
                        <div className="text-left">
                            <div className="text-sm font-black uppercase tracking-wider">
                                {loading ? 'Initializing...' : 'Start Simulation'}
                            </div>
                            <div className={`text-[11px] font-normal mt-0.5 ${
                                isNameValid ? 'text-emerald-100/80' : 'text-slate-500'
                            }`}>
                                {isNameValid ? 'Air Traffic Controller Console' : 'Enter your name above first'}
                            </div>
                        </div>
                        <div className={`p-2 rounded-lg transition-colors ${
                            isNameValid ? 'bg-white/15 group-hover:bg-white/25' : 'bg-slate-900/70'
                        }`}>
                            <PlaneTakeoff className="w-5 h-5" />
                        </div>
                    </button>

                    <div className="relative flex items-center">
                        <div className="flex-grow border-t border-slate-800" />
                        <span className="flex-shrink-0 mx-3 text-slate-600 text-[10px] font-mono font-bold uppercase tracking-widest">Or</span>
                        <div className="flex-grow border-t border-slate-800" />
                    </div>

                    <button
                        type="button"
                        onClick={onGuestLogin}
                        className="group w-full px-5 py-3 bg-slate-950/80 hover:bg-slate-800/80 text-slate-200 rounded-xl border border-slate-800 hover:border-slate-600 transition-all flex items-center justify-between gap-3 transform hover:-translate-y-0.5"
                    >
                        <div className="text-left">
                            <div className="text-xs font-bold uppercase tracking-wider text-slate-200">
                                Spectate as Passenger
                            </div>
                            <div className="text-[11px] text-slate-500 font-normal mt-0.5">
                                Live Arrivals &amp; Departures Board
                            </div>
                        </div>
                        <div className="bg-slate-900 p-2 rounded-lg border border-slate-800 group-hover:border-slate-600 transition-colors">
                            <Monitor className="w-4 h-4 text-slate-400 group-hover:text-sky-400 transition-colors" />
                        </div>
                    </button>

                    <div className="pt-2 border-t border-slate-800/70 flex items-center justify-between text-[10px] font-mono text-slate-500 uppercase tracking-wider">
                        <span>RWY 09L / 27R</span>
                        <span>20 Hz Physics</span>
                    </div>
                </form>
            </div>
        </div>
    );
};

export default LoginForm;
