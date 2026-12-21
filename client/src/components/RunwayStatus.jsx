import React from 'react';
import { Wrench } from 'lucide-react';
import { sound } from '../services/sound';

const RunwayStatus = ({ runways = [], aircrafts = [], weather = null, onCommand, onSelectAircraft }) => {
    const windText = weather
        ? `${weather.windHeading.toString().padStart(3, '0')}/${weather.windSpeed}kt • ${weather.condition || 'VFR'}`
        : 'CALM • VFR';
    const recRunway = weather?.recommendedRunway;

    return (
        <div className="bg-slate-900/65 backdrop-blur-md border border-slate-800/60 rounded-xl px-2.5 py-2 flex flex-col gap-1.5 shadow-xl">
            <div className="flex items-center justify-between text-[10px] leading-none">
                <span className="text-slate-400 font-bold uppercase tracking-wider">Runways</span>
                <span className="text-emerald-400/80 font-mono">{windText}</span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
                {runways?.map(rw => {
                    const occupant = aircrafts?.find(a => a.id === rw.occupiedBy);
                    const occupantName = occupant ? occupant.callsign : rw.occupiedBy;
                    const isMaint = rw.status === 'MAINTENANCE';
                    const isOccupied = rw.status === 'OCCUPIED';
                    const isRec = !isMaint && recRunway === rw.id;

                    return (
                        <div
                            key={rw.id}
                            onClick={() => occupant && onSelectAircraft?.(occupant.id)}
                            title={
                                occupant
                                    ? `${occupantName} (${occupant.status || occupant.state})`
                                    : `${rw.id} ${rw.status}${isRec ? ' • Favored by wind' : ''}`
                            }
                            className={`px-2 py-1 rounded-md border flex items-center justify-between gap-1 transition-all ${
                                occupant ? 'cursor-pointer' : ''
                            } ${
                                isMaint
                                    ? 'bg-amber-950/30 border-amber-600/50'
                                    : isOccupied
                                    ? 'bg-red-950/35 border-red-500/60'
                                    : 'bg-slate-800/40 border-slate-700/60 hover:border-slate-500'
                            }`}
                        >
                            <div className="flex items-center gap-1">
                                <span className="text-xs font-mono font-bold text-white leading-none">{rw.id}</span>
                                {isRec && (
                                    <span
                                        className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                                        title="Headwind-favored runway"
                                    />
                                )}
                            </div>

                            <div className="flex items-center gap-1 min-w-0">
                                <span className={`text-[9px] font-mono font-bold uppercase leading-none truncate ${
                                    isMaint
                                        ? 'text-amber-300'
                                        : isOccupied
                                        ? 'text-red-300 animate-pulse'
                                        : 'text-emerald-400'
                                }`}>
                                    {isOccupied && occupantName ? occupantName : isMaint ? 'MAINT' : 'FREE'}
                                </span>

                                {onCommand && (
                                    <button
                                        disabled={isOccupied}
                                        aria-label={isMaint ? `Reopen runway ${rw.id}` : `Close runway ${rw.id} for maintenance`}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            sound.playClick();
                                            onCommand('TOGGLE_RUNWAY_MAINTENANCE', null, { runwayId: rw.id });
                                        }}
                                        title={isOccupied ? 'Cannot close occupied runway' : isMaint ? `Reopen ${rw.id}` : `Close ${rw.id} for maintenance`}
                                        className={`p-0.5 rounded transition-colors shrink-0 ${
                                            isOccupied
                                                ? 'text-slate-700 cursor-not-allowed'
                                                : isMaint
                                                ? 'text-amber-400 hover:bg-amber-900/50'
                                                : 'text-slate-500 hover:text-slate-200 hover:bg-slate-700/60'
                                        }`}
                                    >
                                        <Wrench className="w-2.5 h-2.5" />
                                    </button>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default RunwayStatus;
