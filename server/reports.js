const PDFDocument = require('pdfkit');

// Formula-safe RFC-4180 CSV cell escaping (prevents CSV formula injection in Excel/Sheets)
const csvCell = (val) => {
    if (val === null || val === undefined || val === '') return '""';
    let str = String(val);
    if (str !== '-' && /^[=+\-@\t\r]/.test(str)) {
        str = `'${str}`;
    }
    return `"${str.replace(/"/g, '""')}"`;
};

const formatUtcDateTime = (d) => {
    if (!d) return '-';
    const dt = new Date(d);
    if (Number.isNaN(dt.getTime())) return '-';
    return dt.toISOString().replace('T', ' ').slice(0, 19);
};

const formatUtcTime = (d) => {
    if (!d) return '-';
    const dt = new Date(d);
    if (Number.isNaN(dt.getTime())) return '-';
    return dt.toISOString().slice(11, 19);
};

const formatDuration = (seconds) => {
    if (!Number.isFinite(seconds) || seconds < 0) return '-';
    const s = Math.round(seconds);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    if (m < 60) return `${m}m ${String(rem).padStart(2, '0')}s`;
    const h = Math.floor(m / 60);
    return `${h}h ${String(m % 60).padStart(2, '0')}m`;
};

const getDurationSec = (ac, nowMs) => {
    if (!ac?.spawnTime) return 0;
    const start = new Date(ac.spawnTime).getTime();
    if (Number.isNaN(start)) return 0;
    const end = ac.state === 'FINISHED' && ac.actionTime
        ? new Date(ac.actionTime).getTime()
        : nowMs;
    return Math.max(0, Math.round((end - start) / 1000));
};

const getFuelPercent = (ac) => {
    const max = Number(ac?.fuelMax) || (ac?.type === 'DEPARTURE' ? 800 : 300);
    const val = Math.max(0, Number(ac?.fuel) || 0);
    return Math.max(0, Math.min(100, Math.round((val / max) * 100)));
};

const wakeLabel = (code) => {
    if (code === 'H') return 'Heavy (H)';
    if (code === 'L') return 'Light (L)';
    return 'Medium (M)';
};

const collectReportData = (game) => {
    const nowMs = Date.now();
    const active = Array.from(game.aircrafts.values());
    const completed = game.completedFlights || [];
    const allFlights = [...active, ...completed];
    allFlights.sort((a, b) => new Date(b.spawnTime || 0) - new Date(a.spawnTime || 0));

    const total = allFlights.length;
    const arrivals = allFlights.filter(a => a.type === 'ARRIVAL').length;
    const departures = allFlights.filter(a => a.type === 'DEPARTURE').length;
    const crashed = allFlights.filter(a => a.status === 'CRASHED').length;
    const diverted = allFlights.filter(a => a.status === 'DIVERTED/LOST').length;
    const landed = completed.filter(a => a.type === 'ARRIVAL' && a.status !== 'CRASHED' && a.status !== 'DIVERTED/LOST').length;
    const departed = completed.filter(a => a.type === 'DEPARTURE' && a.status !== 'CRASHED' && a.status !== 'DIVERTED/LOST').length;
    const emergencies = allFlights.filter(a => a.emergency).length;
    const activeArr = active.filter(a => a.type === 'ARRIVAL').length;
    const activeDep = active.filter(a => a.type === 'DEPARTURE').length;
    const safetyRate = total > 0 ? Math.round(((total - crashed) / total) * 1000) / 10 : 100;

    const weather = game.weather && typeof game.weather.toJSON === 'function'
        ? game.weather.toJSON()
        : null;
    const runways = game.runways
        ? Array.from(game.runways.values()).map(r => (typeof r.toJSON === 'function' ? r.toJSON() : r))
        : [];

    return {
        nowMs,
        generatedAt: new Date(nowMs),
        active,
        completed,
        allFlights,
        weather,
        runways,
        paused: Boolean(game.paused),
        stats: {
            total,
            arrivals,
            departures,
            crashed,
            diverted,
            landed,
            departed,
            emergencies,
            activeCount: active.length,
            activeArr,
            activeDep,
            completedCount: completed.length,
            safetyRate
        }
    };
};

function buildCsvReport(game) {
    const { allFlights, nowMs } = collectReportData(game);

    const columns = [
        { title: 'Start Time (UTC)', get: ac => formatUtcDateTime(ac.spawnTime) },
        { title: 'Flight', get: ac => ac.callsign || '-' },
        { title: 'Wake Class', get: ac => wakeLabel(ac.wakeCategory) },
        { title: 'Type', get: ac => ac.type || '-' },
        { title: 'Route', get: ac => `${ac.origin || '-'} -> ${ac.dest || '-'}` },
        { title: 'Origin', get: ac => ac.origin || '-' },
        { title: 'Destination', get: ac => ac.dest || '-' },
        { title: 'Gate', get: ac => ac.gate || '-' },
        { title: 'Squawk', get: ac => ac.squawk || '-' },
        { title: 'Emergency', get: ac => (ac.emergency ? 'YES' : 'NO') },
        { title: 'Phase', get: ac => ac.state || '-' },
        { title: 'Outcome / Status', get: ac => ac.status || ac.state || '-' },
        { title: 'Action Time (UTC)', get: ac => (ac.actionTime ? formatUtcDateTime(ac.actionTime) : '-') },
        { title: 'Duration (s)', get: ac => getDurationSec(ac, nowMs) },
        { title: 'Altitude (ft)', get: ac => Math.round(Number(ac.altitude) || 0) },
        { title: 'Speed (kts)', get: ac => Math.round(Number(ac.speed) || 0) },
        { title: 'Heading (deg)', get: ac => String(Math.round(Number(ac.heading) || 0) % 360).padStart(3, '0') },
        { title: 'Fuel (s)', get: ac => Math.round(Number(ac.fuel) || 0) },
        { title: 'Fuel (%)', get: ac => `${getFuelPercent(ac)}%` },
        { title: 'Runway', get: ac => ac.targetRunway || '-' }
    ];

    const rows = [columns.map(c => csvCell(c.title)).join(',')];
    for (const ac of allFlights) {
        rows.push(columns.map(c => csvCell(c.get(ac))).join(','));
    }

    // UTF-8 BOM guarantees clean Excel/Google Sheets encoding on Windows & macOS
    return '\uFEFF' + rows.join('\r\n');
}

const getStatusStyle = (ac) => {
    const status = String(ac.status || ac.state || 'ACTIVE').toUpperCase();
    if (status === 'CRASHED') {
        return { bg: '#fee2e2', fg: '#b91c1c', border: '#fca5a5', label: 'CRASHED' };
    }
    if (status === 'DIVERTED/LOST') {
        return { bg: '#fef3c7', fg: '#b45309', border: '#fcd34d', label: 'DIVERTED' };
    }
    if (ac.state === 'FINISHED' && (status === 'LANDED' || ac.type === 'ARRIVAL')) {
        return { bg: '#dcfce7', fg: '#15803d', border: '#86efac', label: status };
    }
    if (ac.state === 'FINISHED' && (status === 'DEPARTED' || ac.type === 'DEPARTURE')) {
        return { bg: '#dbeafe', fg: '#1d4ed8', border: '#93c5fd', label: status };
    }
    if (ac.emergency) {
        return { bg: '#fee2e2', fg: '#b91c1c', border: '#f87171', label: status };
    }
    return { bg: '#e0f2fe', fg: '#0369a1', border: '#7dd3fc', label: status };
};

function drawRadarLogo(doc, cx, cy, r) {
    doc.save();
    doc.circle(cx, cy, r).fillAndStroke('#0f172a', '#10b981');
    doc.lineWidth(0.6).strokeColor('#065f46');
    doc.circle(cx, cy, r * 0.62).stroke();
    doc.moveTo(cx - r * 0.85, cy).lineTo(cx + r * 0.85, cy).stroke();
    doc.moveTo(cx, cy - r * 0.85).lineTo(cx, cy + r * 0.85).stroke();
    doc.lineWidth(1.5).strokeColor('#34d399');
    doc.moveTo(cx, cy).lineTo(cx + r * 0.65, cy - r * 0.45).stroke();
    doc.circle(cx + r * 0.38, cy - r * 0.25, 1.8).fill('#6ee7b7');
    doc.circle(cx - r * 0.35, cy + r * 0.32, 1.4).fill('#38bdf8');
    doc.restore();
}

function drawRoundedRect(doc, x, y, w, h, r) {
    return doc.roundedRect(x, y, w, h, r);
}

function streamPdfReport(game, res) {
    const data = collectReportData(game);
    const { stats, allFlights, weather, runways, generatedAt, nowMs, paused, completed } = data;

    const doc = new PDFDocument({
        size: 'LETTER', // 792 x 612 pt landscape
        layout: 'landscape',
        margin: 0,
        bufferPages: true
    });

    let closed = false;
    res.on('close', () => { closed = true; });
    doc.on('error', (err) => {
        console.error('PDF generation error:', err);
        if (!res.headersSent) res.status(500).end('PDF generation failed');
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="atc_full_report.pdf"');
    doc.pipe(res);

    const LEFT = 36;
    const RIGHT = 756;
    const WIDTH = RIGHT - LEFT; // 720 pt
    const GENERATED_STR = formatUtcDateTime(generatedAt) + ' UTC';

    // --- PAGE 1 TOP HERO BANNER ---
    doc.rect(0, 0, 792, 66).fill('#0b1220');
    doc.rect(0, 66, 792, 3).fill('#10b981');

    drawRadarLogo(doc, LEFT + 18, 33, 16);

    doc.font('Helvetica-Bold').fontSize(19).fillColor('#ffffff')
        .text('ATC COMMAND CENTER', LEFT + 44, 17, { lineBreak: false });
    doc.font('Helvetica').fontSize(8.5).fillColor('#94a3b8')
        .text('OFFICIAL TERMINAL OPERATIONS REPORT  •  STATION TRACON-01  •  UTC', LEFT + 44, 41, { lineBreak: false });

    // Right side status chips inside header
    const wxCond = weather?.condition || 'VFR';
    const wxColor = wxCond === 'IFR' ? '#ef4444' : wxCond === 'MVFR' ? '#f59e0b' : '#10b981';
    const windStr = weather
        ? `${String(Math.round(weather.windHeading || 0)).padStart(3, '0')}° / ${Math.round(weather.windSpeed || 0)} kt`
        : 'CALM';

    // Live / Paused chip
    const stateLabel = paused ? 'PAUSED' : 'LIVE';
    const stateColor = paused ? '#f59e0b' : '#10b981';
    drawRoundedRect(doc, RIGHT - 54, 16, 54, 17, 4).fill(stateColor);
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#0b1220')
        .text(stateLabel, RIGHT - 54, 21, { width: 54, align: 'center', lineBreak: false });

    // Weather chip
    drawRoundedRect(doc, RIGHT - 166, 16, 106, 17, 4).fill('#1e293b');
    doc.circle(RIGHT - 157, 24.5, 2.8).fill(wxColor);
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#e2e8f0')
        .text(`${wxCond}  ${windStr}`, RIGHT - 150, 21, { width: 86, lineBreak: false });

    // Generated timestamp
    doc.font('Helvetica').fontSize(7.5).fillColor('#94a3b8')
        .text(`Generated: ${GENERATED_STR}`, RIGHT - 210, 42, { width: 210, align: 'right', lineBreak: false });

    // --- 5 KPI STAT CARDS ---
    const cardY = 82;
    const cardH = 54;
    const gap = 10;
    const cardW = (WIDTH - gap * 4) / 5; // 136 pt each

    const kpis = [
        {
            label: 'TOTAL FLIGHTS',
            value: String(stats.total),
            sub: `${stats.arrivals} ARR  •  ${stats.departures} DEP`,
            accent: '#0f172a',
            valueColor: '#0f172a'
        },
        {
            label: 'ACTIVE TRAFFIC',
            value: String(stats.activeCount),
            sub: `${stats.activeArr} ARR  •  ${stats.activeDep} DEP`,
            accent: '#0284c7',
            valueColor: '#0369a1'
        },
        {
            label: 'COMPLETED',
            value: String(stats.landed + stats.departed),
            sub: `${stats.landed} LANDED  •  ${stats.departed} DEP`,
            accent: '#10b981',
            valueColor: '#047857'
        },
        {
            label: 'SAFETY RATE',
            value: `${stats.safetyRate.toFixed(1)}%`,
            sub: stats.crashed === 0 ? 'ZERO CRASH EVENTS' : `${stats.crashed} HULL LOSS`,
            accent: stats.safetyRate >= 95 ? '#10b981' : stats.safetyRate >= 80 ? '#f59e0b' : '#dc2626',
            valueColor: stats.safetyRate >= 95 ? '#047857' : stats.safetyRate >= 80 ? '#b45309' : '#b91c1c'
        },
        {
            label: 'INCIDENTS / EMG',
            value: String(stats.crashed + stats.diverted),
            sub: `${stats.crashed} CRASH • ${stats.diverted} DIV • ${stats.emergencies} EMG`,
            accent: (stats.crashed + stats.diverted + stats.emergencies) > 0 ? '#dc2626' : '#10b981',
            valueColor: (stats.crashed + stats.diverted) > 0 ? '#b91c1c' : '#0f172a'
        }
    ];

    kpis.forEach((k, i) => {
        const cx = LEFT + i * (cardW + gap);
        drawRoundedRect(doc, cx, cardY, cardW, cardH, 6).fillAndStroke('#f8fafc', '#e2e8f0');
        doc.save();
        drawRoundedRect(doc, cx, cardY, cardW, cardH, 6).clip();
        doc.rect(cx, cardY, cardW, 3.5).fill(k.accent);
        doc.restore();
        doc.font('Helvetica-Bold').fontSize(6.8).fillColor('#64748b')
            .text(k.label, cx + 10, cardY + 11, { width: cardW - 20, lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(19).fillColor(k.valueColor)
            .text(k.value, cx + 10, cardY + 21, { width: cardW - 20, lineBreak: false });
        doc.font('Helvetica').fontSize(6.6).fillColor('#64748b')
            .text(k.sub, cx + 10, cardY + 42, { width: cardW - 20, lineBreak: false });
    });

    // --- VISUAL ANALYTICS ROW (2 PANELS) ---
    const chartY = 148;
    const chartH = 92;
    const leftPanelW = 410;
    const rightPanelX = LEFT + leftPanelW + 12;
    const rightPanelW = WIDTH - leftPanelW - 12; // 298 pt

    // Left Panel: Flight Outcome Horizontal Bar Chart
    drawRoundedRect(doc, LEFT, chartY, leftPanelW, chartH, 6).fillAndStroke('#ffffff', '#e2e8f0');
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#0f172a')
        .text('FLIGHT OUTCOME BREAKDOWN', LEFT + 12, chartY + 9, { lineBreak: false });

    const denom = Math.max(1, stats.total);
    const bars = [
        { label: 'Active', count: stats.activeCount, color: '#0ea5e9' },
        { label: 'Landed', count: stats.landed, color: '#10b981' },
        { label: 'Departed', count: stats.departed, color: '#3b82f6' },
        { label: 'Diverted', count: stats.diverted, color: '#f59e0b' },
        { label: 'Crashed', count: stats.crashed, color: '#ef4444' }
    ];

    const barTrackX = LEFT + 68;
    const barTrackW = 266;
    bars.forEach((b, idx) => {
        const by = chartY + 25 + idx * 12.5;
        const pct = Math.round((b.count / denom) * 100);
        const fillW = b.count > 0 ? Math.max(4, (b.count / denom) * barTrackW) : 0;

        doc.font('Helvetica').fontSize(7.2).fillColor('#475569')
            .text(b.label, LEFT + 12, by, { width: 52, lineBreak: false });
        drawRoundedRect(doc, barTrackX, by + 1, barTrackW, 6.5, 3).fill('#f1f5f9');
        if (fillW > 0) {
            drawRoundedRect(doc, barTrackX, by + 1, fillW, 6.5, 3).fill(b.color);
        }
        doc.font('Helvetica-Bold').fontSize(7.2).fillColor('#1e293b')
            .text(`${b.count}  (${pct}%)`, barTrackX + barTrackW + 8, by, { width: 60, lineBreak: false });
    });

    // Right Panel: Traffic Mix & Airfield Snapshot
    drawRoundedRect(doc, rightPanelX, chartY, rightPanelW, chartH, 6).fillAndStroke('#ffffff', '#e2e8f0');
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#0f172a')
        .text('TRAFFIC MIX & AIRFIELD STATUS', rightPanelX + 12, chartY + 9, { lineBreak: false });

    const mixBarX = rightPanelX + 12;
    const mixBarW = rightPanelW - 24;
    const arrRatio = stats.total > 0 ? stats.arrivals / stats.total : 0.5;
    const arrW = Math.round(mixBarW * arrRatio);

    doc.font('Helvetica').fontSize(7).fillColor('#047857')
        .text(`Arrivals: ${stats.arrivals} (${Math.round(arrRatio * 100)}%)`, mixBarX, chartY + 24, { lineBreak: false });
    doc.font('Helvetica').fontSize(7).fillColor('#1d4ed8')
        .text(`Departures: ${stats.departures} (${stats.total > 0 ? 100 - Math.round(arrRatio * 100) : 50}%)`, mixBarX, chartY + 24, { width: mixBarW, align: 'right', lineBreak: false });

    drawRoundedRect(doc, mixBarX, chartY + 35, mixBarW, 9, 4).fill('#3b82f6');
    if (arrW > 0) {
        doc.save();
        drawRoundedRect(doc, mixBarX, chartY + 35, mixBarW, 9, 4).clip();
        doc.rect(mixBarX, chartY + 35, arrW, 9).fill('#10b981');
        doc.restore();
    }

    // Runways row
    doc.font('Helvetica-Bold').fontSize(7).fillColor('#64748b')
        .text('RUNWAYS', mixBarX, chartY + 51, { lineBreak: false });
    const rwList = runways.length > 0 ? runways : [{ id: '09L', status: 'FREE' }, { id: '27R', status: 'FREE' }];
    const rwW = (mixBarW - 8) / Math.max(2, rwList.length);
    rwList.slice(0, 2).forEach((rw, idx) => {
        const rx = mixBarX + idx * (rwW + 8);
        const st = String(rw.status || 'FREE').toUpperCase();
        const rBg = st === 'MAINTENANCE' ? '#fef3c7' : st === 'OCCUPIED' ? '#fee2e2' : '#dcfce7';
        const rFg = st === 'MAINTENANCE' ? '#b45309' : st === 'OCCUPIED' ? '#b91c1c' : '#15803d';
        drawRoundedRect(doc, rx, chartY + 62, rwW, 20, 4).fillAndStroke(rBg, '#e2e8f0');
        doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#0f172a')
            .text(`RWY ${rw.id}`, rx + 7, chartY + 68.5, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(6.6).fillColor(rFg)
            .text(st === 'MAINTENANCE' ? 'MAINT' : st, rx + 7, chartY + 69, { width: rwW - 14, align: 'right', lineBreak: false });
    });

    // --- FLIGHT OPERATIONS TABLE ---
    const cols = {
        time: { x: 42, w: 46 },
        flight: { x: 90, w: 72 },
        route: { x: 164, w: 54 },
        gate: { x: 220, w: 26 },
        squawk: { x: 248, w: 34 },
        type: { x: 284, w: 30 },
        status: { x: 318, w: 96 },
        alt: { x: 418, w: 44 },
        spd: { x: 464, w: 34 },
        hdg: { x: 500, w: 32 },
        fuel: { x: 536, w: 76 },
        rwy: { x: 616, w: 32 },
        action: { x: 650, w: 48 },
        dur: { x: 700, w: 48 }
    };

    const drawTableHeader = (startY) => {
        drawRoundedRect(doc, LEFT, startY, WIDTH, 22, 4).fill('#0f172a');
        doc.fillColor('#e2e8f0').font('Helvetica-Bold').fontSize(7.2);
        const ty = startY + 7.5;
        doc.text('START (Z)', cols.time.x, ty, { width: cols.time.w, lineBreak: false });
        doc.text('FLIGHT / WAKE', cols.flight.x, ty, { width: cols.flight.w, lineBreak: false });
        doc.text('ROUTE', cols.route.x, ty, { width: cols.route.w, lineBreak: false });
        doc.text('GATE', cols.gate.x, ty, { width: cols.gate.w, lineBreak: false });
        doc.text('SQWK', cols.squawk.x, ty, { width: cols.squawk.w, lineBreak: false });
        doc.text('TYPE', cols.type.x, ty, { width: cols.type.w, lineBreak: false });
        doc.text('OUTCOME / STATUS', cols.status.x, ty, { width: cols.status.w, align: 'center', lineBreak: false });
        doc.text('ALT (FT)', cols.alt.x, ty, { width: cols.alt.w, align: 'right', lineBreak: false });
        doc.text('SPD', cols.spd.x, ty, { width: cols.spd.w, align: 'right', lineBreak: false });
        doc.text('HDG', cols.hdg.x, ty, { width: cols.hdg.w, align: 'right', lineBreak: false });
        doc.text('FUEL LEVEL', cols.fuel.x, ty, { width: cols.fuel.w, align: 'center', lineBreak: false });
        doc.text('RWY', cols.rwy.x, ty, { width: cols.rwy.w, align: 'center', lineBreak: false });
        doc.text('ACTION (Z)', cols.action.x, ty, { width: cols.action.w, align: 'center', lineBreak: false });
        doc.text('DURATION', cols.dur.x, ty, { width: cols.dur.w, align: 'right', lineBreak: false });
    };

    const drawContHeader = () => {
        doc.rect(0, 0, 792, 34).fill('#0b1220');
        doc.rect(0, 34, 792, 2).fill('#10b981');
        doc.font('Helvetica-Bold').fontSize(11).fillColor('#ffffff')
            .text('ATC COMMAND CENTER  —  FLIGHT OPERATIONS LOG (CONT.)', LEFT, 11.5, { lineBreak: false });
        doc.font('Helvetica').fontSize(7.5).fillColor('#94a3b8')
            .text(GENERATED_STR, RIGHT - 160, 13, { width: 160, align: 'right', lineBreak: false });
    };

    let y = 252;
    drawTableHeader(y);
    y += 23;

    if (allFlights.length === 0) {
        drawRoundedRect(doc, LEFT, y + 6, WIDTH, 44, 6).fillAndStroke('#f8fafc', '#e2e8f0');
        doc.font('Helvetica').fontSize(9.5).fillColor('#64748b')
            .text('No flight records recorded in this session yet.', LEFT, y + 23, { width: WIDTH, align: 'center', lineBreak: false });
    } else {
        const ROW_H = 20;
        allFlights.forEach((ac, index) => {
            if (closed) return;
            if (y + ROW_H > 554) {
                doc.addPage({ size: 'LETTER', layout: 'landscape', margin: 0 });
                drawContHeader();
                y = 48;
                drawTableHeader(y);
                y += 23;
            }

            const isIncident = Boolean(ac.emergency || ac.status === 'CRASHED');
            const rowBg = isIncident ? '#fef2f2' : (index % 2 === 0 ? '#f8fafc' : '#ffffff');
            doc.rect(LEFT, y, WIDTH, ROW_H).fill(rowBg);
            if (isIncident) {
                doc.rect(LEFT, y, 2.5, ROW_H).fill('#dc2626');
            }
            doc.rect(LEFT, y + ROW_H - 0.5, WIDTH, 0.5).fill('#e2e8f0');

            const ty = y + 6.5;
            doc.font('Helvetica').fontSize(7.2).fillColor('#64748b')
                .text(formatUtcTime(ac.spawnTime), cols.time.x, ty, { width: cols.time.w, lineBreak: false });

            // Callsign + Wake + tiny EMG marker
            doc.font('Helvetica-Bold').fontSize(7.6).fillColor(isIncident ? '#b91c1c' : '#0f172a')
                .text(`${ac.callsign || '-'}`, cols.flight.x, ty, { lineBreak: false });
            const wakeText = `(${ac.wakeCategory || 'M'})`;
            const csWidth = doc.widthOfString(ac.callsign || '-');
            doc.font('Helvetica').fontSize(6.6).fillColor('#64748b')
                .text(wakeText, cols.flight.x + csWidth + 3, ty + 0.5, { lineBreak: false });
            if (ac.emergency) {
                const emgX = cols.flight.x + csWidth + doc.widthOfString(wakeText) + 6;
                drawRoundedRect(doc, emgX, y + 5, 20, 10, 2).fill('#dc2626');
                doc.font('Helvetica-Bold').fontSize(5.5).fillColor('#ffffff')
                    .text('EMG', emgX, y + 7.5, { width: 20, align: 'center', lineBreak: false });
            }

            // Route
            doc.font('Helvetica').fontSize(7.2).fillColor('#475569')
                .text(`${ac.origin || '-'} - ${ac.dest || '-'}`, cols.route.x, ty, { width: cols.route.w, lineBreak: false });

            // Gate & Squawk
            doc.fillColor('#475569').text(ac.gate || '-', cols.gate.x, ty, { width: cols.gate.w, lineBreak: false });
            doc.fillColor(ac.squawk === '7700' ? '#dc2626' : '#64748b')
                .font(ac.squawk === '7700' ? 'Helvetica-Bold' : 'Helvetica')
                .text(ac.squawk || '-', cols.squawk.x, ty, { width: cols.squawk.w, lineBreak: false });

            // Type mini badge
            const isArr = ac.type === 'ARRIVAL';
            drawRoundedRect(doc, cols.type.x, y + 5, 26, 10.5, 3).fill(isArr ? '#dcfce7' : '#dbeafe');
            doc.font('Helvetica-Bold').fontSize(6).fillColor(isArr ? '#15803d' : '#1d4ed8')
                .text(isArr ? 'ARR' : 'DEP', cols.type.x, y + 7.5, { width: 26, align: 'center', lineBreak: false });

            // Status color pill
            const st = getStatusStyle(ac);
            drawRoundedRect(doc, cols.status.x + 2, y + 4, cols.status.w - 4, 12, 4).fillAndStroke(st.bg, st.border);
            doc.font('Helvetica-Bold').fontSize(6.2).fillColor(st.fg)
                .text(st.label, cols.status.x + 4, y + 7.4, { width: cols.status.w - 8, align: 'center', ellipsis: true, lineBreak: false });

            // Telemetry numbers
            doc.font('Helvetica').fontSize(7.2).fillColor('#334155');
            doc.text(Math.round(Number(ac.altitude) || 0).toLocaleString('en-US'), cols.alt.x, ty, { width: cols.alt.w, align: 'right', lineBreak: false });
            doc.text(`${Math.round(Number(ac.speed) || 0)}k`, cols.spd.x, ty, { width: cols.spd.w, align: 'right', lineBreak: false });
            doc.text(`${String(Math.round(Number(ac.heading) || 0) % 360).padStart(3, '0')}°`, cols.hdg.x, ty, { width: cols.hdg.w, align: 'right', lineBreak: false });

            // Visual mini fuel progress bar + %
            const fuelPct = getFuelPercent(ac);
            const fColor = (Number(ac.fuel) || 0) < 60 ? '#ef4444' : (Number(ac.fuel) || 0) < 120 ? '#f59e0b' : '#10b981';
            const barX = cols.fuel.x + 4;
            const barW = 42;
            drawRoundedRect(doc, barX, y + 7.5, barW, 5, 2.5).fill('#e2e8f0');
            if (fuelPct > 0) {
                drawRoundedRect(doc, barX, y + 7.5, Math.max(3, (fuelPct / 100) * barW), 5, 2.5).fill(fColor);
            }
            doc.font('Helvetica-Bold').fontSize(6.5).fillColor(fColor === '#ef4444' ? '#b91c1c' : '#475569')
                .text(`${fuelPct}%`, barX + barW + 4, ty + 0.3, { width: 24, align: 'right', lineBreak: false });

            // Runway, Action time, Duration
            doc.font('Helvetica').fontSize(7.2).fillColor('#334155')
                .text(ac.targetRunway || '-', cols.rwy.x, ty, { width: cols.rwy.w, align: 'center', lineBreak: false });
            doc.fillColor('#64748b')
                .text(formatUtcTime(ac.actionTime), cols.action.x, ty, { width: cols.action.w, align: 'center', lineBreak: false });
            doc.fillColor('#334155')
                .text(formatDuration(getDurationSec(ac, nowMs)), cols.dur.x, ty, { width: cols.dur.w, align: 'right', lineBreak: false });

            y += ROW_H;
        });
    }

    // --- FOOTERS ON EVERY PAGE ---
    const range = doc.bufferedPageRange();
    const note = completed.length >= 100 ? '  •  Showing latest 100 closed flights' : '';
    for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        doc.rect(LEFT, 570, WIDTH, 0.75).fill('#cbd5e1');
        doc.font('Helvetica').fontSize(7.2).fillColor('#64748b')
            .text(`ATC Command Center  •  Operations Log Report${note}`, LEFT, 578, { lineBreak: false });
        doc.text(GENERATED_STR, LEFT, 578, { width: WIDTH, align: 'center', lineBreak: false });
        doc.font('Helvetica-Bold').fillColor('#334155')
            .text(`Page ${i + 1} of ${range.count}`, LEFT, 578, { width: WIDTH, align: 'right', lineBreak: false });
    }

    doc.end();
}

module.exports = {
    csvCell,
    buildCsvReport,
    streamPdfReport,
    collectReportData
};
