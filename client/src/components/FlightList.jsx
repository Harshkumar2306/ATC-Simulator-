import React, { useState, useEffect, useRef } from 'react';
import { Plane, AlertTriangle, Search, X, Fuel } from 'lucide-react';
import { sound } from '../services/sound';

const LOW_FUEL_SEC = 120;
const CRITICAL_FUEL_SEC = 60;

const FlightList = ({
    aircrafts = [],
    runways = [],
    conflicts = [],
    selectedAircraftId = null,
    onSelectAircraft,
    onCommand
}) => {
    const [filter, setFilter] = useState('ALL');
    const [search, setSearch] = useState('');
    const cardRefs = useRef(new Map());

    const stateWeights = {
        'LANDING': 4,
        'TAKEOFF': 3,
        'TAXI_OUT': 2.5,
        'AIRBORNE': 2,
        'TAXIING': 1,
        'PARKED': 0,
        'FINISHED': -1
    };

    useEffect(() => {
        if (selectedAircraftId) {
            const el = cardRefs.current.get(selectedAircraftId);
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
        }
    }, [selectedAircraftId]);

    const getConflictType = (id) => {
        const conflict = conflicts.find(c => c.a1 === id || c.a2 === id);
        return conflict ? conflict.type : null;
    };

    const isRunwayAvailable = (id) => {
        const rw = runways?.find(r => r.id === id);
        return rw && rw.status === 'FREE';
    };

    const getRunwayLabel = (id) => {
        const rw = runways?.find(r => r.id === id);
        if (!rw) return id;
        if (rw.status === 'MAINTENANCE') return `${id} (CLSD)`;
        return id;
    };

    const filtered = aircrafts.filter(ac => {
        const tcas = getConflictType(ac.id);
        if (filter === 'ARR' && ac.type !== 'ARRIVAL') return false;
        if (filter === 'DEP' && ac.type !== 'DEPARTURE') return false;
        if (filter === 'ALERT' && !ac.emergency && !tcas && ac.fuel >= LOW_FUEL_SEC) return false;

        if (search.trim()) {
            const q = search.trim().toLowerCase();
            if (!ac.callsign.toLowerCase().includes(q) && !String(ac.squawk).includes(q)) {
                return false;
            }
        }
        return true;
    });

    const sorted = [...filtered].sort((a, b) => {
        if (a.emergency && !b.emergency) return -1;
        if (!a.emergency && b.emergency) return 1;
        const aTcas = getConflictType(a.id);
        const bTcas = getConflictType(b.id);
        if (aTcas === 'RA' && bTcas !== 'RA') return -1;
        if (bTcas === 'RA' && aTcas !== 'RA') return 1;
        const weightA = stateWeights[a.state] || 0;
        const weightB = stateWeights[b.state] || 0;
        return weightB - weightA;
    });

    const alertCount = aircrafts.filter(ac => ac.emergency || getConflictType(ac.id) || ac.fuel < LOW_FUEL_SEC).length;

    const issueCmd = (e, type, aircraftId, payload) => {
        e.stopPropagation();
        sound.playCommand();
        onCommand(type, aircraftId, payload);
    };

    return (
        <div className="bg-slate-900/65 backdrop-blur-md border border-slate-800/60 rounded-xl p-3.5 h-full flex flex-col shadow-xl">
            <div className="flex items-center justify-between mb-2.5 shrink-0">
                <h2 className="text-slate-300 text-xs font-bold uppercase tracking-wider flex items-center gap-2">
                    <Plane className="w-4 h-4 text-emerald-400" />
                    Active Flights
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[10px]">
                        {aircrafts.length}
                    </span>
                </h2>

                {alertCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-red-950/80 border border-red-500/50 text-red-300 text-[10px] font-mono font-bold animate-pulse">
                        {alertCount} ALERT{alertCount > 1 ? 'S' : ''}
                    </span>
                )}
            </div>

            {/* Filter Pills & Search */}
            <div className="flex flex-col gap-2 mb-2.5 shrink-0">
                <div className="grid grid-cols-4 gap-1 bg-slate-950/60 p-1 rounded-lg border border-slate-800/80">
                    {[
                        ['ALL', 'ALL'],
                        ['ARR', 'ARR'],
                        ['DEP', 'DEP'],
                        ['ALERT', `ALRT${alertCount ? `(${alertCount})` : ''}`]
                    ].map(([key, label]) => (
                        <button
                            key={key}
                            onClick={() => setFilter(key)}
                            className={`text-[10px] font-mono font-bold py-1 rounded transition-colors ${
                                filter === key
                                    ? key === 'ALERT' && alertCount > 0
                                        ? 'bg-red-600/80 text-white'
                                        : 'bg-emerald-600/80 text-white'
                                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                            }`}
                        >
                            {label}
                        </button>
                    ))}
                </div>

                <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Filter callsign or squawk..."
                        aria-label="Filter flights by callsign or squawk"
                        className="w-full bg-slate-950/60 border border-slate-800 rounded-lg pl-8 pr-7 py-1 text-[11px] font-mono text-slate-200 placeholder-slate-600 focus:outline-none focus:border-emerald-500/60"
                    />
                    {search && (
                        <button
                            onClick={() => setSearch('')}
                            aria-label="Clear flight filter"
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                        >
                            <X className="w-3 h-3" />
                        </button>
                    )}
                </div>
            </div>

            {/* Flight Strip Cards */}
            <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1">
                {sorted.map(ac => {
                    const tcas = getConflictType(ac.id);
                    const isSelected = ac.id === selectedAircraftId;
                    const fuelPct = Math.max(0, Math.min(100, (ac.fuel / (ac.fuelMax || (ac.type === 'ARRIVAL' ? 300 : 800))) * 100));

                    let cardStyle = 'bg-slate-800/40 border-slate-700/60 hover:border-slate-500 hover:bg-slate-800/60';
                    if (ac.emergency) cardStyle = 'bg-red-950/40 border-red-500/70 shadow-[0_0_15px_rgba(239,68,68,0.2)]';
                    else if (tcas === 'RA') cardStyle = 'bg-red-950/50 border-red-500/90 shadow-[0_0_12px_rgba(239,68,68,0.45)] animate-pulse';
                    else if (tcas === 'TA') cardStyle = 'bg-yellow-950/35 border-yellow-500/70 shadow-[0_0_10px_rgba(234,179,8,0.25)]';

                    if (isSelected) {
                        cardStyle += ' ring-1 ring-sky-400 border-sky-400/90';
                    }

                    const baseHeading = ac.targetHeading !== null && ac.targetHeading !== undefined ? ac.targetHeading : ac.heading;
                    const baseAlt = ac.targetAltitude !== null && ac.targetAltitude !== undefined ? ac.targetAltitude : ac.altitude;
                    const baseSpd = ac.targetSpeed !== null && ac.targetSpeed !== undefined ? ac.targetSpeed : ac.speed;

                    return (
                        <div
                            key={ac.id}
                            ref={(el) => {
                                if (el) cardRefs.current.set(ac.id, el);
                                else cardRefs.current.delete(ac.id);
                            }}
                            onClick={() => {
                                sound.playClick();
                                onSelectAircraft?.(isSelected ? null : ac.id);
                            }}
                            className={`p-2.5 rounded-lg border flex flex-col gap-1.5 transition-all duration-200 cursor-pointer ${cardStyle}`}
                        >
                            {/* Top Strip */}
                            <div className="flex justify-between items-start gap-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className={`font-mono font-bold text-sm leading-none ${ac.emergency ? 'text-red-400' : isSelected ? 'text-sky-300' : 'text-slate-100'}`}>
                                        {ac.callsign}
                                    </span>
                                    <span className="text-[9px] font-mono px-1 py-0.5 rounded bg-slate-900/80 text-slate-400 border border-slate-700/70">
                                        {ac.wakeCategory || 'M'}
                                    </span>
                                    <span className={`text-[10px] font-mono ${ac.squawk === '7700' ? 'text-red-400 font-bold' : 'text-slate-500'}`}>
                                        [{ac.squawk}]
                                    </span>
                                </div>

                                <div className="flex flex-col items-end shrink-0">
                                    <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded ${
                                        ac.type === 'ARRIVAL' ? 'bg-emerald-950/80 text-emerald-400 border border-emerald-800/60' : 'bg-sky-950/80 text-sky-400 border border-sky-800/60'
                                    }`}>
                                        {ac.type === 'ARRIVAL' ? 'ARR' : 'DEP'}
                                    </span>
                                    {tcas && (
                                        <span className={`text-[9px] font-mono font-bold mt-0.5 ${tcas === 'RA' ? 'text-red-400' : 'text-yellow-400'}`}>
                                            TCAS {tcas}
                                        </span>
                                    )}
                                </div>
                            </div>

                            {/* Telemetry Grid */}
                            <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] text-slate-400 font-mono">
                                <div>
                                    ALT: <span className="text-slate-200">{Math.floor(ac.altitude)}</span>
                                    {ac.state === 'AIRBORNE' && ac.targetAltitude !== null && Math.abs(ac.targetAltitude - ac.altitude) > 60 && (
                                        <span className="text-sky-400">→{Math.round(ac.targetAltitude)}</span>
                                    )}
                                </div>
                                <div>
                                    SPD: <span className="text-slate-200">{Math.floor(ac.speed)}</span>
                                    {ac.state === 'AIRBORNE' && ac.targetSpeed !== null && Math.abs(ac.targetSpeed - ac.speed) > 5 && (
                                        <span className="text-sky-400">→{Math.round(ac.targetSpeed)}</span>
                                    )}
                                </div>
                                <div>
                                    HDG: <span className="text-slate-200">{Math.round(ac.heading).toString().padStart(3, '0')}°</span>
                                    {ac.state === 'AIRBORNE' && ac.targetHeading !== null && Math.abs(ac.targetHeading - ac.heading) > 3 && (
                                        <span className="text-sky-400">→{Math.round(ac.targetHeading).toString().padStart(3, '0')}°</span>
                                    )}
                                </div>
                                <div className="truncate">
                                    <span className={getStatusColor(ac)}>
                                        {ac.emergency ? 'MAYDAY' : (ac.status || ac.state)}
                                    </span>
                                </div>
                            </div>

                            {/* Fuel Bar */}
                            <div className="flex items-center gap-1.5">
                                <Fuel className={`w-3 h-3 shrink-0 ${ac.fuel < CRITICAL_FUEL_SEC ? 'text-red-400 animate-pulse' : ac.fuel < LOW_FUEL_SEC ? 'text-amber-400' : 'text-slate-500'}`} />
                                <div className="flex-1 h-1.5 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
                                    <div
                                        className={`h-full transition-all duration-500 ${
                                            ac.fuel < CRITICAL_FUEL_SEC ? 'bg-red-500' : ac.fuel < LOW_FUEL_SEC ? 'bg-amber-500' : 'bg-emerald-500/80'
                                        }`}
                                        style={{ width: `${fuelPct}%` }}
                                    />
                                </div>
                                <span className={`text-[9px] font-mono w-9 text-right ${ac.fuel < CRITICAL_FUEL_SEC ? 'text-red-400 font-bold' : ac.fuel < LOW_FUEL_SEC ? 'text-amber-300' : 'text-slate-500'}`}>
                                    {Math.floor(ac.fuel)}s
                                </span>
                            </div>

                            {/* Airborne Tactical Vectoring Controls (HDG / ALT / SPD) */}
                            {ac.state === 'AIRBORNE' && (
                                <>
                                    <div className="grid grid-cols-3 gap-1 pt-1.5 border-t border-slate-700/50">
                                        <div className="flex items-center justify-between bg-slate-900/70 rounded px-1 py-0.5 border border-slate-700/70">
                                            <span className="text-[9px] text-slate-500 font-bold">HDG</span>
                                            <div className="flex">
                                                <button
                                                    aria-label={`Turn ${ac.callsign} left 10 degrees`}
                                                    onClick={(e) => issueCmd(e, 'CHANGE_HEADING', ac.id, { heading: Math.round(baseHeading - 10) })}
                                                    className="text-[10px] px-1 text-slate-400 hover:text-white hover:bg-slate-700 rounded"
                                                    title="Turn Left 10°"
                                                >-</button>
                                                <button
                                                    aria-label={`Turn ${ac.callsign} right 10 degrees`}
                                                    onClick={(e) => issueCmd(e, 'CHANGE_HEADING', ac.id, { heading: Math.round(baseHeading + 10) })}
                                                    className="text-[10px] px-1 text-slate-400 hover:text-white hover:bg-slate-700 rounded"
                                                    title="Turn Right 10°"
                                                >+</button>
                                            </div>
                                        </div>

                                        <div className="flex items-center justify-between bg-slate-900/70 rounded px-1 py-0.5 border border-slate-700/70">
                                            <span className="text-[9px] text-slate-500 font-bold">ALT</span>
                                            <div className="flex">
                                                <button
                                                    aria-label={`Descend ${ac.callsign} 1000 feet`}
                                                    onClick={(e) => issueCmd(e, 'CHANGE_ALTITUDE', ac.id, { altitude: Math.max(0, Math.round(baseAlt - 1000)) })}
                                                    className="text-[10px] px-1 text-slate-400 hover:text-white hover:bg-slate-700 rounded"
                                                    title="Descend 1,000ft"
                                                >-</button>
                                                <button
                                                    aria-label={`Climb ${ac.callsign} 1000 feet`}
                                                    onClick={(e) => issueCmd(e, 'CHANGE_ALTITUDE', ac.id, { altitude: Math.min(45000, Math.round(baseAlt + 1000)) })}
                                                    className="text-[10px] px-1 text-slate-400 hover:text-white hover:bg-slate-700 rounded"
                                                    title="Climb 1,000ft"
                                                >+</button>
                                            </div>
                                        </div>

                                        <div className="flex items-center justify-between bg-slate-900/70 rounded px-1 py-0.5 border border-slate-700/70">
                                            <span className="text-[9px] text-slate-500 font-bold">SPD</span>
                                            <div className="flex">
                                                <button
                                                    aria-label={`Slow ${ac.callsign} 20 knots`}
                                                    onClick={(e) => issueCmd(e, 'CHANGE_SPEED', ac.id, { speed: Math.max(140, Math.round(baseSpd - 20)) })}
                                                    className="text-[10px] px-1 text-slate-400 hover:text-white hover:bg-slate-700 rounded"
                                                    title="Reduce Speed 20kt"
                                                >-</button>
                                                <button
                                                    aria-label={`Speed up ${ac.callsign} 20 knots`}
                                                    onClick={(e) => issueCmd(e, 'CHANGE_SPEED', ac.id, { speed: Math.min(350, Math.round(baseSpd + 20)) })}
                                                    className="text-[10px] px-1 text-slate-400 hover:text-white hover:bg-slate-700 rounded"
                                                    title="Increase Speed 20kt"
                                                >+</button>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Quick Altitude/Speed Presets when selected */}
                                    {isSelected && (
                                        <div className="flex flex-wrap gap-1 pt-0.5">
                                            {[3500, 10000, 18000].map(alt => (
                                                <button
                                                    key={alt}
                                                    onClick={(e) => issueCmd(e, 'CHANGE_ALTITUDE', ac.id, { altitude: alt })}
                                                    className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-950/70 border border-slate-700/70 text-slate-300 hover:border-sky-500/60 hover:text-sky-300 transition-colors"
                                                >
                                                    {alt >= 10000 ? `FL${alt / 100}` : `${alt}ft`}
                                                </button>
                                            ))}
                                            {[180, 250].map(spd => (
                                                <button
                                                    key={spd}
                                                    onClick={(e) => issueCmd(e, 'CHANGE_SPEED', ac.id, { speed: spd })}
                                                    className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-950/70 border border-slate-700/70 text-slate-300 hover:border-emerald-500/60 hover:text-emerald-300 transition-colors"
                                                >
                                                    {spd}kt
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </>
                            )}

                            {/* Clearance Actions */}
                            <div className="flex gap-1 mt-0.5">
                                {ac.type === 'ARRIVAL' && ac.state === 'AIRBORNE' && !ac.targetRunway && (
                                    <>
                                        <button
                                            disabled={!isRunwayAvailable('09L')}
                                            onClick={(e) => issueCmd(e, 'LAND', ac.id, { runwayId: '09L' })}
                                            className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-all ${
                                                isRunwayAvailable('09L')
                                                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white hover:shadow-[0_0_10px_rgba(16,185,129,0.45)]'
                                                    : 'bg-slate-800/80 text-slate-600 cursor-not-allowed border border-slate-700/60'
                                            }`}
                                        >LAND {getRunwayLabel('09L')}</button>
                                        <button
                                            disabled={!isRunwayAvailable('27R')}
                                            onClick={(e) => issueCmd(e, 'LAND', ac.id, { runwayId: '27R' })}
                                            className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-all ${
                                                isRunwayAvailable('27R')
                                                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white hover:shadow-[0_0_10px_rgba(16,185,129,0.45)]'
                                                    : 'bg-slate-800/80 text-slate-600 cursor-not-allowed border border-slate-700/60'
                                            }`}
                                        >LAND {getRunwayLabel('27R')}</button>
                                    </>
                                )}

                                {ac.type === 'DEPARTURE' && ac.state === 'PARKED' && (
                                    <>
                                        <button
                                            disabled={!isRunwayAvailable('09L')}
                                            onClick={(e) => issueCmd(e, 'TAKEOFF', ac.id, { runwayId: '09L' })}
                                            className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-all ${
                                                isRunwayAvailable('09L')
                                                    ? 'bg-sky-600 hover:bg-sky-500 text-white hover:shadow-[0_0_10px_rgba(14,165,233,0.45)]'
                                                    : 'bg-slate-800/80 text-slate-600 cursor-not-allowed border border-slate-700/60'
                                            }`}
                                        >DEP {getRunwayLabel('09L')}</button>
                                        <button
                                            disabled={!isRunwayAvailable('27R')}
                                            onClick={(e) => issueCmd(e, 'TAKEOFF', ac.id, { runwayId: '27R' })}
                                            className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-all ${
                                                isRunwayAvailable('27R')
                                                    ? 'bg-sky-600 hover:bg-sky-500 text-white hover:shadow-[0_0_10px_rgba(14,165,233,0.45)]'
                                                    : 'bg-slate-800/80 text-slate-600 cursor-not-allowed border border-slate-700/60'
                                            }`}
                                        >DEP {getRunwayLabel('27R')}</button>
                                    </>
                                )}

                                {ac.state === 'LANDING' && (
                                    <button
                                        onClick={(e) => issueCmd(e, 'HOLD', ac.id)}
                                        className="bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors"
                                    >GO AROUND</button>
                                )}

                                {!ac.emergency && ac.state !== 'FINISHED' && (
                                    <button
                                        onClick={(e) => issueCmd(e, 'EMERGENCY', ac.id)}
                                        aria-label={`Declare emergency for ${ac.callsign}`}
                                        title="Declare In-Flight Emergency"
                                        className="bg-red-900/50 hover:bg-red-700 text-red-200 text-[10px] px-2 py-1 rounded ml-auto flex items-center transition-colors"
                                    >
                                        <AlertTriangle className="w-3 h-3" />
                                    </button>
                                )}
                            </div>
                        </div>
                    );
                })}

                {sorted.length === 0 && (
                    <div className="text-slate-600 text-center text-xs font-mono py-6">
                        {aircrafts.length === 0 ? 'No active flights in sector' : 'No flights match filter'}
                    </div>
                )}
            </div>
        </div>
    );
};

const getStatusColor = (ac) => {
    if (ac.emergency) return 'text-red-400 font-bold animate-pulse';
    const status = ac.status || ac.state;
    switch (status) {
        case 'FINAL APPROACH':
        case 'ON APPROACH': return 'text-cyan-400';
        case 'ROLLOUT': return 'text-emerald-400';
        case 'CLIMBING':
        case 'TAKEOFF ROLL': return 'text-sky-400';
        case 'HOLDING':
        case 'GO AROUND':
        case 'TAXIING TO RWY':
        case 'TAXIING TO GATE': return 'text-amber-300';
        case 'VECTORS': return 'text-indigo-300';
        default: return 'text-slate-300';
    }
};

export default FlightList;
