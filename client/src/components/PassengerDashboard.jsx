import React, { useState, useEffect } from 'react';
import { PlaneLanding, PlaneTakeoff, Search, Wind, LogOut } from 'lucide-react';

const formatTime = (isoString) => {
    if (!isoString) return '--:--';
    return new Date(isoString).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
};

const getStatusBadge = (ac, isCompleted) => {
    if (isCompleted) {
        if (ac.status === 'CRASHED') return { label: 'INCIDENT', style: 'bg-red-950 text-red-300 border border-red-700/60' };
        if (ac.status === 'DIVERTED/LOST') return { label: 'DIVERTED', style: 'bg-amber-950 text-amber-300 border border-amber-700/60' };
        return { label: ac.type === 'ARRIVAL' ? 'LANDED' : 'DEPARTED', style: 'bg-slate-800/80 text-slate-400 border border-slate-700/60' };
    }
    if (ac.emergency) return { label: 'PRIORITY', style: 'bg-red-900/80 text-red-200 border border-red-500/60 animate-pulse' };
    switch (ac.state) {
        case 'LANDING': return { label: 'APPROACHING', style: 'bg-emerald-900/70 text-emerald-300 border border-emerald-700/50' };
        case 'TAXIING': return { label: ac.status === 'ROLLOUT' ? 'LANDED' : 'TO GATE', style: 'bg-teal-900/70 text-teal-300 border border-teal-700/50' };
        case 'TAXI_OUT': return { label: 'TAXI OUT', style: 'bg-amber-900/70 text-amber-300 border border-amber-700/50' };
        case 'TAKEOFF': return { label: 'DEPARTING', style: 'bg-indigo-900/70 text-indigo-300 border border-indigo-700/50' };
        case 'PARKED': return { label: ac.type === 'ARRIVAL' ? 'AT GATE' : 'BOARDING', style: 'bg-slate-800 text-slate-300 border border-slate-700' };
        default: return { label: ac.type === 'ARRIVAL' ? 'ON TIME' : 'EN ROUTE', style: 'bg-blue-900/70 text-blue-300 border border-blue-700/50' };
    }
};

const FlightTable = ({ title, icon, flights, color, routeLabel }) => (
    <div className="flex-1 min-w-[320px] bg-slate-900/90 border border-slate-800 rounded-xl overflow-hidden shadow-2xl flex flex-col">
        <div className={`p-3.5 ${color === 'amber' ? 'bg-gradient-to-r from-amber-600 to-amber-700' : 'bg-gradient-to-r from-blue-600 to-blue-700'} text-white font-black text-lg uppercase tracking-widest flex items-center justify-center gap-3 shadow-md`}>
            {icon}
            <span>{title}</span>
            <span className="text-xs font-mono bg-black/25 px-2 py-0.5 rounded-full">
                {flights.filter(f => !f._completed).length}
            </span>
        </div>
        <div className="overflow-x-auto flex-1">
            <table className="w-full text-left font-mono">
                <thead className="bg-slate-800/80 text-slate-400 text-[10px] uppercase tracking-wider">
                    <tr>
                        <th className="p-3">Time</th>
                        <th className="p-3">Flight</th>
                        <th className="p-3">{routeLabel}</th>
                        <th className="p-3">Gate</th>
                        <th className="p-3">Status</th>
                        <th className="p-3 text-right">Rwy</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs lg:text-sm">
                    {flights.map(f => {
                        const badge = getStatusBadge(f, f._completed);
                        const city = f.type === 'ARRIVAL' ? (f.origin || '---') : (f.dest || '---');
                        return (
                            <tr key={f.id} className={`transition-colors ${f._completed ? 'opacity-55' : 'hover:bg-slate-800/40'}`}>
                                <td className="p-3 text-yellow-400 font-bold">{formatTime(f.actionTime || f.spawnTime)}</td>
                                <td className="p-3 text-white font-bold tracking-wider">{f.callsign}</td>
                                <td className="p-3 text-slate-300 font-bold">{city}</td>
                                <td className="p-3 text-slate-400">{f.gate || '—'}</td>
                                <td className="p-3">
                                    <span className={`px-2 py-0.5 rounded text-[11px] font-bold inline-block ${badge.style}`}>
                                        {badge.label}
                                    </span>
                                </td>
                                <td className="p-3 text-right text-slate-300 font-bold">{f.targetRunway || '—'}</td>
                            </tr>
                        );
                    })}
                    {flights.length === 0 && (
                        <tr>
                            <td colSpan="6" className="p-8 text-center text-slate-600 italic text-sm">No matching flights scheduled</td>
                        </tr>
                    )}
                </tbody>
            </table>
        </div>
    </div>
);

const PassengerDashboard = ({ gameState, connected = false, onLogout }) => {
    const [now, setNow] = useState(() => new Date());
    const [search, setSearch] = useState('');

    useEffect(() => {
        const timer = setInterval(() => setNow(new Date()), 1000);
        return () => clearInterval(timer);
    }, []);

    const { aircrafts = [], recentCompleted = [], runways = [], weather = null, paused = false } = gameState || {};

    const combined = [
        ...aircrafts.map(a => ({ ...a, _completed: false })),
        ...recentCompleted.map(a => ({ ...a, _completed: true }))
    ];

    const filtered = combined.filter(a => {
        if (!search.trim()) return true;
        const q = search.trim().toLowerCase();
        return (
            a.callsign.toLowerCase().includes(q) ||
            (a.origin && a.origin.toLowerCase().includes(q)) ||
            (a.dest && a.dest.toLowerCase().includes(q))
        );
    });

    const arrivals = filtered.filter(a => a.type === 'ARRIVAL');
    const departures = filtered.filter(a => a.type === 'DEPARTURE');

    return (
        <div className="min-h-screen bg-slate-950 radar-grid-bg p-4 lg:p-6 flex flex-col gap-6 font-sans">
            <header className="flex flex-wrap justify-between items-center gap-4 border-b border-slate-800 pb-5">
                <div>
                    <div className="flex items-center gap-3">
                        <h1 className="text-3xl lg:text-4xl font-black text-white tracking-widest uppercase">
                            <span className="text-blue-500">AIRPORT</span> STATUS
                        </h1>
                        <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                            connected ? 'bg-emerald-950/70 text-emerald-400 border-emerald-700' : 'bg-red-950/70 text-red-400 border-red-700'
                        }`}>
                            {paused ? 'PAUSED' : connected ? 'LIVE FEED' : 'RECONNECTING'}
                        </span>
                    </div>
                    <p className="text-slate-500 text-xs lg:text-sm mt-1 uppercase tracking-widest">
                        Live Flight Information Display System • Read-Only
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-4">
                    {weather && (
                        <div className="bg-slate-900/80 px-4 py-2.5 rounded-lg border border-slate-800 flex items-center gap-3 font-mono text-xs">
                            <Wind className="w-4 h-4 text-sky-400" />
                            <div>
                                <div className="text-[10px] text-slate-500 uppercase">Field Conditions</div>
                                <div className="text-slate-200 font-bold">
                                    {weather.windHeading.toString().padStart(3, '0')}° @ {weather.windSpeed}kt • {weather.condition || 'VFR'}
                                </div>
                            </div>
                        </div>
                    )}

                    <div className="bg-slate-900/80 px-5 py-2.5 rounded-lg border border-slate-800 text-right">
                        <div className="text-[10px] text-slate-500 uppercase tracking-widest">Local Time</div>
                        <div className="text-xl lg:text-2xl font-mono text-yellow-400 font-bold leading-tight">
                            {now.toLocaleTimeString([], { hour12: false })}
                        </div>
                    </div>

                    <button
                        onClick={onLogout}
                        className="flex items-center gap-2 text-xs text-slate-400 hover:text-white font-mono uppercase tracking-wider border border-slate-800 px-4 py-3 rounded-lg hover:bg-slate-800 transition-colors"
                    >
                        <LogOut className="w-3.5 h-3.5" />
                        Exit View
                    </button>
                </div>
            </header>

            <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="relative w-full sm:w-80">
                    <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search flight or airport (e.g. JFK, AA)..."
                        aria-label="Search flights or airports"
                        className="w-full bg-slate-900 border border-slate-800 rounded-lg pl-9 pr-3 py-2 text-xs font-mono text-slate-200 placeholder-slate-600 focus:outline-none focus:border-blue-500"
                    />
                </div>

                <div className="flex items-center gap-2 text-xs font-mono">
                    {runways.map(rw => (
                        <span key={rw.id} className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
                            RWY <strong className="text-white">{rw.id}</strong>:{' '}
                            <span className={rw.status === 'FREE' ? 'text-emerald-400' : rw.status === 'MAINTENANCE' ? 'text-amber-400' : 'text-red-400'}>
                                {rw.status}
                            </span>
                        </span>
                    ))}
                </div>
            </div>

            <div className="flex flex-wrap gap-6 flex-1">
                <FlightTable title="Arrivals" icon={<PlaneLanding className="w-5 h-5" />} flights={arrivals} color="blue" routeLabel="From" />
                <FlightTable title="Departures" icon={<PlaneTakeoff className="w-5 h-5" />} flights={departures} color="amber" routeLabel="To" />
            </div>

            <footer className="mt-auto text-center text-slate-600 text-xs uppercase tracking-widest py-3">
                <p>Information provided for real-time ATC simulation purposes only</p>
            </footer>
        </div>
    );
};

export default PassengerDashboard;
