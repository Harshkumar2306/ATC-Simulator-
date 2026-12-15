import React from 'react';
import { Wrench } from 'lucide-react';
import { sound } from '../services/sound';

const RunwayStatus = ({ runways = [], aircrafts = [], weather = null, onCommand, onSelectAircraft }) => {
    const windText = weather
        ? `${weather.windHeading.toString().padStart(3, '0')}/${weather.windSpeed}kt • ${weather.condition || 'VFR'}`
        : 'CALM • VFR';

    return (
        <div className="bg-slate-900/65 backdrop-blur-md border border-slate-800/60 rounded-xl p-3 flex flex-col gap-2 shadow-xl">
            <h2 className="text-slate-400 text-xs font-bold uppercase tracking-wider mb-0 flex items-center justify-between">
                <span>Runway Status</span>
                <span className="text-[10px] text-emerald-400/80 font-mono">{windText}</span>
            </h2>

            <div className="grid grid-cols-2 gap-2">
                {runways?.map(rw => {
                    const occupant = aircrafts?.find(a => a.id === rw.occupiedBy);
                    const occupantName = occupant ? occupant.callsign : rw.occupiedBy;
                    const isMaint = rw.status === 'MAINTENANCE';
                    const isOccupied = rw.status === 'OCCUPIED';

                    return (
                        <div
                            key={rw.id}
                            onClick={() => occupant && onSelectAircraft?.(occupant.id)}
                            className={`p-2 rounded-lg border flex flex-col justify-between transition-all ${
                                occupant ? 'cursor-pointer' : ''
                            } ${
                                isMaint
                                    ? 'bg-amber-950/30 border-amber-600/50'
                                    : isOccupied
                                    ? 'bg-red-950/30 border-red-500/60'
                                    : 'bg-slate-800/40 border-slate-700/60 hover:border-slate-500'
                            }`}
                        >
                            <div className="flex justify-between items-center gap-1">
                                <span className="text-sm font-mono font-bold text-white leading-none">{rw.id}</span>
                                <div className="flex items-center gap-1">
                                    <span className={`px-1 py-0.5 rounded text-[9px] font-mono font-bold uppercase leading-none ${
                                        isMaint
                                            ? 'text-amber-300 bg-amber-900/50'
                                            : isOccupied
                                            ? 'text-red-400 animate-pulse'
                                            : 'text-emerald-400'
                                    }`}>
                                        {isMaint ? 'MAINT' : rw.status}
                                    </span>

                                    {onCommand && (
                                        <button
                                            disabled={isOccupied}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                sound.playClick();
                                                onCommand('TOGGLE_RUNWAY_MAINTENANCE', null, { runwayId: rw.id });
                                            }}
                                            title={isOccupied ? 'Cannot close occupied runway' : isMaint ? `Reopen ${rw.id}` : `Close ${rw.id} for maintenance`}
                                            className={`p-0.5 rounded transition-colors ${
                                                isOccupied
                                                    ? 'text-slate-700 cursor-not-allowed'
                                                    : isMaint
                                                    ? 'text-amber-400 hover:bg-amber-900/50'
                                                    : 'text-slate-500 hover:text-slate-200 hover:bg-slate-700/60'
                                            }`}
                                        >
                                            <Wrench className="w-3 h-3" />
                                        </button>
                                    )}
                                </div>
                            </div>

                            {rw.occupiedBy ? (
                                <div className="text-[10px] text-red-200 mt-1.5 font-mono text-center bg-slate-950/70 rounded py-0.5 px-1 overflow-hidden text-ellipsis whitespace-nowrap border border-red-900/40">
                                    {occupantName} {occupant?.status ? `• ${occupant.status}` : ''}
                                </div>
                            ) : (
                                <div className="text-[9px] text-slate-500 mt-1.5 font-mono text-center">
                                    {isMaint ? 'CLOSED - NO OPS' : rw.id === '09L' ? 'HDG 090° • ILS' : 'HDG 270° • ILS'}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default RunwayStatus;
