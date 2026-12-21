import React, { useState, useEffect } from 'react';
import { PlaneTakeoff, ShieldAlert, Activity, CloudLightning, AlertCircle, Monitor, Radio, User } from 'lucide-react';

const LoginForm = ({ onLoginSuccess, onGuestLogin }) => {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [operatorName, setOperatorName] = useState(() => localStorage.getItem('atc_operator_name') || '');
    const [serverState, setServerState] = useState('probing'); // 'probing' | 'waking' | 'online' | 'offline'
    const [activeFlights, setActiveFlights] = useState(null);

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

    const handleStart = async () => {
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
                const cleanName = operatorName.trim().slice(0, 32) || 'Controller';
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
        <div className="min-h-screen bg-[#060b14] radar-grid-bg flex flex-col md:flex-row items-center justify-center p-6 lg:p-16 relative overflow-hidden font-sans gap-10 lg:gap-20">
            <div className="absolute top-1/4 left-1/5 w-[440px] h-[440px] bg-emerald-900/12 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute bottom-1/4 right-1/5 w-[440px] h-[440px] bg-cyan-900/10 rounded-full blur-3xl pointer-events-none" />

            <div className="absolute right-[-140px] top-1/2 -translate-y-1/2 w-[720px] h-[720px] rounded-full border border-emerald-500/[0.06] pointer-events-none hidden md:block" />
            <div className="absolute right-[-30px] top-1/2 -translate-y-1/2 w-[500px] h-[500px] rounded-full border border-dashed border-emerald-500/[0.08] pointer-events-none hidden md:block" />
            <div className="absolute right-[80px] top-1/2 -translate-y-1/2 w-[280px] h-[280px] rounded-full border border-emerald-500/[0.08] pointer-events-none hidden md:block" />

            {/* LEFT SECTION */}
            <div className="z-10 w-full md:w-1/2 flex flex-col items-start text-left space-y-6 max-w-xl animate-fade-slide">
                <div className="flex items-center gap-4">
                    <div className="relative group shrink-0">
                        <div className="absolute inset-0 bg-emerald-500 blur-xl opacity-20 group-hover:opacity-40 transition-opacity duration-500 rounded-2xl"></div>
                        <div className="w-16 h-16 bg-slate-900/90 border border-slate-700/80 rounded-2xl flex items-center justify-center relative z-10 shadow-2xl overflow-hidden">
                            <img src="/logo.png" alt="ATC Logo" className="w-full h-full object-cover" />
                        </div>
                    </div>

                    <div>
                        <h1 className="text-4xl lg:text-5xl font-black text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 via-teal-300 to-cyan-400 tracking-tight leading-none">
                            ATC COMMAND
                        </h1>
                        <div className="flex flex-wrap items-center gap-2.5 mt-2">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-900/90 border border-slate-800 text-[10px] font-mono uppercase tracking-widest text-slate-300">
                                <span className={`w-1.5 h-1.5 rounded-full ${statusDot}`} />
                                {statusLabel}
                            </span>
                            {serverState === 'online' && activeFlights !== null && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase tracking-widest text-emerald-400/80">
                                    <Radio className="w-3 h-3" />
                                    {activeFlights} Active Traffic
                                </span>
                            )}
                        </div>
                    </div>
                </div>

                <p className="text-slate-400 text-sm lg:text-base leading-relaxed font-normal max-w-lg">
                    Step into a real-time Terminal Radar Approach Control center. Manage airspace separation, vector inbound arrivals onto ILS glidescopes, clear departures, and resolve TCAS advisories.
                </p>

                <div className="grid grid-cols-1 gap-3 w-full">
                    <div className="flex items-start gap-3.5 bg-slate-900/45 border border-slate-800/80 hover:border-emerald-500/30 rounded-xl p-3.5 backdrop-blur-sm transition-colors">
                        <div className="bg-emerald-950/70 w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border border-emerald-500/30">
                            <Activity className="w-4 h-4 text-emerald-400" />
                        </div>
                        <div>
                            <h3 className="text-slate-200 text-sm font-bold leading-snug">60 FPS Interactive Radar Scope</h3>
                            <p className="text-slate-500 text-xs leading-relaxed mt-0.5">
                                20 Hz server physics extrapolated smoothly at 60 FPS with hover-to-inspect telemetry, wheel zoom/pan, and click-to-vector headings.
                            </p>
                        </div>
                    </div>

                    <div className="flex items-start gap-3.5 bg-slate-900/45 border border-slate-800/80 hover:border-red-500/30 rounded-xl p-3.5 backdrop-blur-sm transition-colors">
                        <div className="bg-red-950/70 w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border border-red-500/30">
                            <ShieldAlert className="w-4 h-4 text-red-400" />
                        </div>
                        <div>
                            <h3 className="text-slate-200 text-sm font-bold leading-snug">TCAS II Collision & Runway Mutex</h3>
                            <p className="text-slate-500 text-xs leading-relaxed mt-0.5">
                                3D spatial & wake-turbulence advisories (TA/RA) paired with strict runway occupancy locks and optional radio voice readbacks.
                            </p>
                        </div>
                    </div>

                    <div className="flex items-start gap-3.5 bg-slate-900/45 border border-slate-800/80 hover:border-amber-500/30 rounded-xl p-3.5 backdrop-blur-sm transition-colors">
                        <div className="bg-amber-950/70 w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border border-amber-500/30">
                            <CloudLightning className="w-4 h-4 text-amber-400" />
                        </div>
                        <div>
                            <h3 className="text-slate-200 text-sm font-bold leading-snug">Dynamic Meteorology & Reporting</h3>
                            <p className="text-slate-500 text-xs leading-relaxed mt-0.5">
                                Live wind drift, storm turbulence, fuel emergency squawk 7700, and instant UTC PDF/CSV operations reports.
                            </p>
                        </div>
                    </div>
                </div>
            </div>

            {/* RIGHT SECTION */}
            <div className="z-10 w-full md:w-1/2 flex flex-col items-center md:items-end justify-center max-w-[400px] mt-2 md:mt-0 animate-fade-slide">
                <div className="w-full relative bg-slate-900/75 border border-slate-800/90 p-7 lg:p-8 rounded-2xl backdrop-blur-xl shadow-[0_20px_60px_rgba(0,0,0,0.65)] flex flex-col gap-5 overflow-hidden">
                    <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-emerald-400/60 to-transparent" />
                    <div className="absolute top-2.5 left-2.5 w-2.5 h-2.5 border-t border-l border-emerald-500/40 rounded-tl-sm" />
                    <div className="absolute top-2.5 right-2.5 w-2.5 h-2.5 border-t border-r border-emerald-500/40 rounded-tr-sm" />
                    <div className="absolute bottom-2.5 left-2.5 w-2.5 h-2.5 border-b border-l border-slate-700/70 rounded-bl-sm" />
                    <div className="absolute bottom-2.5 right-2.5 w-2.5 h-2.5 border-b border-r border-slate-700/70 rounded-br-sm" />

                    <div className="text-center space-y-1">
                        <div className="inline-block px-2.5 py-0.5 rounded bg-emerald-950/60 border border-emerald-800/50 text-[10px] font-mono text-emerald-400 uppercase tracking-[0.2em] mb-1">
                            Station TRACON-01
                        </div>
                        <h2 className="text-xl font-bold text-slate-100 uppercase tracking-wider">Access Terminal</h2>
                        <p className="text-slate-500 text-xs font-mono uppercase tracking-widest">Select Operating Mode</p>
                    </div>

                    {error && (
                        <div className="bg-red-950/70 border border-red-500/60 text-red-200 text-xs font-mono p-3 rounded-xl flex items-start gap-2 animate-fade-slide">
                            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                            <span>{error}</span>
                        </div>
                    )}

                    {/* Operator Name for Live Radio Voice Comms */}
                    <div className="relative">
                        <User className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                            type="text"
                            value={operatorName}
                            onChange={(e) => setOperatorName(e.target.value)}
                            maxLength={32}
                            placeholder="Controller name (e.g. Harsh Kumar)"
                            aria-label="Controller name for live voice comms"
                            className="w-full bg-slate-950/80 border border-slate-800 rounded-xl pl-9 pr-3 py-2.5 text-xs font-mono text-slate-200 placeholder-slate-600 focus:outline-none focus:border-emerald-500/70 transition-colors"
                        />
                    </div>

                    <button
                        onClick={handleStart}
                        disabled={loading}
                        className="group w-full px-5 py-4 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-60 text-white rounded-xl shadow-[0_0_24px_rgba(16,185,129,0.2)] hover:shadow-[0_0_32px_rgba(16,185,129,0.35)] transition-all flex items-center justify-between gap-3 transform hover:-translate-y-0.5"
                    >
                        <div className="text-left">
                            <div className="text-sm font-black uppercase tracking-wider">
                                {loading ? 'Initializing...' : 'Start Simulation'}
                            </div>
                            <div className="text-[11px] text-emerald-100/80 font-normal mt-0.5">
                                Air Traffic Controller Console
                            </div>
                        </div>
                        <div className="bg-white/15 p-2 rounded-lg group-hover:bg-white/25 transition-colors">
                            <PlaneTakeoff className="w-5 h-5" />
                        </div>
                    </button>

                    <div className="relative flex items-center">
                        <div className="flex-grow border-t border-slate-800"></div>
                        <span className="flex-shrink-0 mx-3 text-slate-600 text-[10px] font-mono font-bold uppercase tracking-widest">Or</span>
                        <div className="flex-grow border-t border-slate-800"></div>
                    </div>

                    <button
                        onClick={onGuestLogin}
                        className="group w-full px-5 py-3.5 bg-slate-950/80 hover:bg-slate-800/80 text-slate-200 rounded-xl border border-slate-800 hover:border-slate-600 transition-all flex items-center justify-between gap-3 transform hover:-translate-y-0.5"
                    >
                        <div className="text-left">
                            <div className="text-xs font-bold uppercase tracking-wider text-slate-200">
                                Spectate as Passenger
                            </div>
                            <div className="text-[11px] text-slate-500 font-normal mt-0.5">
                                Live Arrivals & Departures Board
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
                </div>
            </div>
        </div>
    );
};

export default LoginForm;
