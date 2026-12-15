import React, { useState, useEffect } from 'react';
import { PlaneTakeoff, ShieldAlert, Activity, CloudLightning, AlertCircle } from 'lucide-react';

const LoginForm = ({ onLoginSuccess, onGuestLogin }) => {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [serverOnline, setServerOnline] = useState(null);

    useEffect(() => {
        const controller = new AbortController();
        fetch((import.meta.env.VITE_API_URL || '') + '/health', { signal: controller.signal })
            .then(res => setServerOnline(res.ok))
            .catch(() => setServerOnline(false));
        return () => controller.abort();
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
                onLoginSuccess(data.token);
            } else {
                setError('Authentication failed: invalid token response.');
            }
        } catch (err) {
            console.error('Connection error:', err);
            setError('Unable to reach ATC Command Server. Ensure backend is running on port 3001.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen bg-slate-950 radar-grid-bg flex flex-col md:flex-row items-center justify-center p-6 lg:p-16 relative overflow-hidden font-sans gap-8 lg:gap-16">
            {/* Background decorative glows & subtle radar rings */}
            <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-emerald-900/15 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-blue-900/15 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute -right-40 -top-40 w-[600px] h-[600px] border border-emerald-500/10 rounded-full pointer-events-none" />
            <div className="absolute -right-24 -top-24 w-[420px] h-[420px] border border-emerald-500/10 rounded-full pointer-events-none" />

            {/* LEFT SECTION: Information & Features */}
            <div className="z-10 w-full md:w-1/2 flex flex-col items-start text-left space-y-6 max-w-xl animate-fade-slide">
                {/* Hero Title & Logo */}
                <div className="flex items-center gap-4 mb-1">
                    <div className="relative group shrink-0">
                        <div className="absolute inset-0 bg-emerald-500 blur-lg opacity-25 group-hover:opacity-45 transition-opacity duration-500 rounded-full"></div>
                        <div className="w-16 h-16 bg-slate-900 border border-slate-700 rounded-2xl flex items-center justify-center relative z-10 shadow-2xl overflow-hidden">
                            <img src="/logo.png" alt="ATC Logo" className="w-full h-full object-cover" />
                        </div>
                    </div>

                    <div>
                        <h1 className="text-4xl lg:text-5xl font-black text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-cyan-400 tracking-tight leading-tight">
                            ATC COMMAND
                        </h1>
                        <div className="flex items-center gap-2 mt-1">
                            <span className={`w-2 h-2 rounded-full ${
                                serverOnline === true ? 'bg-emerald-500 animate-pulse' : serverOnline === false ? 'bg-red-500' : 'bg-amber-400 animate-pulse'
                            }`} />
                            <span className="text-[11px] font-mono uppercase tracking-widest text-slate-400">
                                {serverOnline === true ? 'Simulation Engine Online' : serverOnline === false ? 'Simulation Engine Offline' : 'Probing Engine...'}
                            </span>
                        </div>
                    </div>
                </div>

                {/* Hero Description */}
                <p className="text-slate-400 text-base lg:text-lg leading-relaxed font-light">
                    Step into the high-stakes environment of a modern Air Traffic Control tower.
                    Manage real-time airspace physics, click-to-vector radar headings, coordinate ILS landings, and resolve TCAS conflicts.
                </p>

                {/* Vertical Feature List */}
                <div className="grid grid-cols-1 gap-4 w-full mt-2">
                    <div className="flex items-start gap-4">
                        <div className="bg-emerald-900/30 w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border border-emerald-500/30 shadow-sm">
                            <Activity className="w-5 h-5 text-emerald-400" />
                        </div>
                        <div className="pt-0.5">
                            <h3 className="text-slate-200 text-sm font-bold mb-0.5">60 FPS Interactive Radar Scope</h3>
                            <p className="text-slate-500 text-xs leading-relaxed">Server-authoritative 20 Hz physics smoothly extrapolated at 60 FPS with click-to-vector headings and phosphor trails.</p>
                        </div>
                    </div>

                    <div className="flex items-start gap-4">
                        <div className="bg-red-900/30 w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border border-red-500/30 shadow-sm">
                            <ShieldAlert className="w-5 h-5 text-red-400" />
                        </div>
                        <div className="pt-0.5">
                            <h3 className="text-slate-200 text-sm font-bold mb-0.5">TCAS II Collision & Runway Mutex</h3>
                            <p className="text-slate-500 text-xs leading-relaxed">3D spatial separation alerts (TA/RA) paired with strict runway occupancy locks and synthesized audio warnings.</p>
                        </div>
                    </div>

                    <div className="flex items-start gap-4">
                        <div className="bg-amber-900/30 w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border border-amber-500/30 shadow-sm">
                            <CloudLightning className="w-5 h-5 text-amber-400" />
                        </div>
                        <div className="pt-0.5">
                            <h3 className="text-slate-200 text-sm font-bold mb-0.5">Dynamic Meteorology & Reporting</h3>
                            <p className="text-slate-500 text-xs leading-relaxed">Live wind drift, convective storm cells, fuel emergencies, and instant PDF/CSV flight log exports.</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* RIGHT SECTION: Action Buttons */}
            <div className="z-10 w-full md:w-1/2 flex flex-col items-center md:items-end justify-center max-w-sm mt-4 md:mt-0 animate-fade-slide">
                <div className="w-full bg-slate-900/70 border border-slate-800 p-8 rounded-3xl backdrop-blur-md shadow-2xl flex flex-col gap-5 hover:border-slate-700 transition-colors">
                    <div className="text-center mb-1">
                        <h2 className="text-xl font-bold text-slate-100 mb-1 uppercase tracking-wide">Access Terminal</h2>
                        <p className="text-slate-500 text-xs font-semibold tracking-widest uppercase">Select Operating Mode</p>
                    </div>

                    {error && (
                        <div className="bg-red-950/70 border border-red-500/60 text-red-200 text-xs font-mono p-3 rounded-xl flex items-start gap-2 animate-fade-slide">
                            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                            <span>{error}</span>
                        </div>
                    )}

                    <button
                        onClick={handleStart}
                        disabled={loading}
                        className="w-full px-6 py-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-black rounded-xl shadow-[0_0_20px_rgba(16,185,129,0.2)] hover:shadow-[0_0_30px_rgba(16,185,129,0.35)] transition-all uppercase tracking-widest flex items-center justify-center gap-3 transform hover:-translate-y-0.5"
                    >
                        {loading ? 'Initializing...' : 'Start Simulation'}
                        {!loading && <PlaneTakeoff className="w-5 h-5" />}
                    </button>

                    <div className="relative flex py-1 items-center">
                        <div className="flex-grow border-t border-slate-800"></div>
                        <span className="flex-shrink-0 mx-4 text-slate-600 text-xs font-bold uppercase tracking-widest">Or</span>
                        <div className="flex-grow border-t border-slate-800"></div>
                    </div>

                    <button
                        onClick={onGuestLogin}
                        className="w-full px-6 py-4 bg-slate-950 hover:bg-slate-800 text-slate-300 text-sm font-bold rounded-xl border border-slate-700 hover:border-slate-500 transition-all uppercase tracking-widest flex items-center justify-center transform hover:-translate-y-0.5"
                    >
                        Spectate as Passenger
                    </button>
                </div>
            </div>
        </div>
    );
};

export default LoginForm;
