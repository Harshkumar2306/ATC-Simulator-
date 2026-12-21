import React, { useRef, useEffect, useState } from 'react';
import { Radio, Trash2, ArrowDown } from 'lucide-react';

const LogPanel = ({ logs = [], onClear }) => {
    const scrollRef = useRef(null);
    const isNearBottomRef = useRef(true);
    const [alertsOnly, setAlertsOnly] = useState(false);
    const [seenLogId, setSeenLogId] = useState(null);
    const [isNearBottom, setIsNearBottom] = useState(true);

    const visibleLogs = alertsOnly
        ? logs.filter(l => l.level === 'CRITICAL' || l.level === 'WARN' || l.message.includes('EMERGENCY') || l.message.includes('TCAS') || l.message.includes('CRITICAL'))
        : logs;

    const lastLogId = visibleLogs.length > 0 ? visibleLogs[visibleLogs.length - 1].id : null;
    const hasUnread = Boolean(lastLogId && !isNearBottom && lastLogId !== seenLogId);

    const handleScroll = () => {
        const el = scrollRef.current;
        if (!el) return;
        const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
        isNearBottomRef.current = nearBottom;
        setIsNearBottom(nearBottom);
        if (nearBottom && lastLogId) {
            setSeenLogId(lastLogId);
        }
    };

    const jumpToBottom = () => {
        const el = scrollRef.current;
        if (!el) return;
        el.scrollTop = el.scrollHeight;
        isNearBottomRef.current = true;
        setIsNearBottom(true);
        setSeenLogId(lastLogId);
    };

    // Only auto-scroll container when user is already near bottom
    useEffect(() => {
        const el = scrollRef.current;
        if (!el || !lastLogId) return;
        if (isNearBottomRef.current) {
            el.scrollTop = el.scrollHeight;
        }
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
        <div className="bg-slate-900/65 backdrop-blur-md border border-slate-800/60 rounded-xl p-3 h-full flex flex-col shadow-xl relative overflow-hidden">
            <div className="absolute top-0 left-0 w-full h-px bg-gradient-to-r from-transparent via-emerald-500/30 to-transparent"></div>

            <div className="flex items-center justify-between mb-1.5 shrink-0">
                <h2 className="text-slate-400 text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5 text-emerald-400" />
                    Comms Log
                </h2>

                <div className="flex items-center gap-1">
                    <button
                        onClick={() => setAlertsOnly(v => !v)}
                        aria-label={alertsOnly ? 'Show all log entries' : 'Show alerts only'}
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
                            aria-label="Clear comms log"
                            title="Clear Comms Log"
                            className="p-1 text-slate-500 hover:text-slate-200 rounded hover:bg-slate-800 transition-colors"
                        >
                            <Trash2 className="w-3 h-3" />
                        </button>
                    )}
                </div>
            </div>

            <div
                ref={scrollRef}
                onScroll={handleScroll}
                className="flex-1 min-h-0 overflow-y-auto font-mono text-[11px] space-y-1 pr-1"
            >
                {visibleLogs.map(log => {
                    const style = getLogStyling(log);
                    return (
                        <div key={log.id} className={`border-l-2 pl-2 py-0.5 leading-snug ${style.border}`}>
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
            </div>

            {hasUnread && (
                <button
                    onClick={jumpToBottom}
                    className="absolute bottom-2.5 right-3 flex items-center gap-1 px-2 py-1 rounded-full bg-emerald-600/90 hover:bg-emerald-500 text-white text-[9px] font-mono font-bold shadow-lg transition-colors"
                >
                    <ArrowDown className="w-2.5 h-2.5" />
                    NEW
                </button>
            )}
        </div>
    );
};

export default LogPanel;
