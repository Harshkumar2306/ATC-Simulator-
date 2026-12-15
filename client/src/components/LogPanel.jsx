import React, { useRef, useEffect, useState } from 'react';
import { Radio, Trash2 } from 'lucide-react';

const LogPanel = ({ logs = [], onClear }) => {
    const endRef = useRef(null);
    const [alertsOnly, setAlertsOnly] = useState(false);

    const visibleLogs = alertsOnly
        ? logs.filter(l => l.level === 'CRITICAL' || l.level === 'WARN' || l.message.includes('EMERGENCY') || l.message.includes('TCAS') || l.message.includes('CRITICAL'))
        : logs;

    const lastLogId = visibleLogs.length > 0 ? visibleLogs[visibleLogs.length - 1].id : null;

    useEffect(() => {
        endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [lastLogId]);

    const getLogStyling = (log) => {
        const level = log.level;
        const msg = log.message || '';

        if (level === 'CRITICAL' || msg.includes('EMERGENCY') || msg.includes('CRITICAL') || msg.includes('MAYDAY') || msg.includes('TCAS RA')) {
            return { border: 'border-red-500', text: 'text-red-400 font-bold' };
        }
        if (level === 'WARN' || msg.includes('TURBULENCE') || msg.includes('LOST RADAR') || msg.includes('Unable')) {
            return { border: 'border-amber-500', text: 'text-amber-300' };
        }
        if (level === 'CMD' || msg.includes('cleared') || msg.includes('heading') || msg.includes('maintain')) {
            return { border: 'border-emerald-500/70', text: 'text-emerald-300' };
        }
        return { border: 'border-slate-700', text: 'text-slate-300' };
    };

    return (
        <div className="bg-slate-900/65 backdrop-blur-md border border-slate-800/60 rounded-xl p-3.5 h-full flex flex-col shadow-xl relative overflow-hidden">
            <div className="absolute top-0 left-0 w-full h-px bg-gradient-to-r from-transparent via-emerald-500/30 to-transparent"></div>

            <div className="flex items-center justify-between mb-2">
                <h2 className="text-slate-400 text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5 text-emerald-400" />
                    Comms Log
                </h2>

                <div className="flex items-center gap-1">
                    <button
                        onClick={() => setAlertsOnly(v => !v)}
                        className={`text-[9px] font-mono px-1.5 py-0.5 rounded border transition-colors ${
                            alertsOnly
                                ? 'bg-red-950/70 border-red-500/60 text-red-300'
                                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                    >
                        {alertsOnly ? 'ALERTS' : 'ALL'}
                    </button>
                    {onClear && logs.length > 0 && (
                        <button
                            onClick={onClear}
                            title="Clear Comms Log"
                            className="p-1 text-slate-500 hover:text-slate-200 rounded hover:bg-slate-800 transition-colors"
                        >
                            <Trash2 className="w-3 h-3" />
                        </button>
                    )}
                </div>
            </div>

            <div className="flex-1 overflow-y-auto font-mono text-[11px] space-y-1 pr-1">
                {visibleLogs.map(log => {
                    const style = getLogStyling(log);
                    return (
                        <div key={log.id} className={`border-l-2 pl-2 py-0.5 leading-snug animate-fade-slide ${style.border}`}>
                            <span className="text-slate-600 mr-1.5 text-[10px]">
                                [{new Date(log.timestamp).toLocaleTimeString([], { hour12: false })}]
                            </span>
                            <span className={style.text}>
                                {log.message}
                            </span>
                        </div>
                    );
                })}
                {visibleLogs.length === 0 && (
                    <div className="text-slate-600 text-center py-4 text-[10px]">
                        {alertsOnly ? 'No active alerts in log' : 'Awaiting radio transmissions...'}
                    </div>
                )}
                <div ref={endRef} />
            </div>
        </div>
    );
};

export default LogPanel;
