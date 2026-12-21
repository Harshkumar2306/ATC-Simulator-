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
    if (m < 60) return `${m}m${String(rem).padStart(2, '0')}s`;
    const h = Math.floor(m / 60);
    return `${h}h${String(m % 60).padStart(2, '0')}m`;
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

// Formal monochrome official document palette
const INK = '#111827';
const INK_MUTED = '#4b5563';
const INK_LIGHT = '#6b7280';
const RULE_DARK = '#1f2937';
const RULE_MID = '#9ca3af';
const RULE_LIGHT = '#d1d5db';
const TINT = '#f3f4f6';
const TINT_ALT = '#f9fafb';
const ALERT_INK = '#991b1b';

function drawDoubleRule(doc, x, y, w) {
    doc.moveTo(x, y).lineTo(x + w, y).lineWidth(1.4).strokeColor(INK).stroke();
    doc.moveTo(x, y + 2.6).lineTo(x + w, y + 2.6).lineWidth(0.5).strokeColor(INK).stroke();
}

function drawFormCell(doc, x, y, w, h, label, value, valueColor = INK) {
    doc.rect(x, y, w, h).lineWidth(0.5).strokeColor(RULE_MID).stroke();
    doc.font('Courier-Bold').fontSize(5.8).fillColor(INK_LIGHT)
        .text(label, x + 5, y + 4, { width: w - 10, lineBreak: false });
    doc.font('Courier-Bold').fontSize(9.2).fillColor(valueColor)
        .text(value, x + 5, y + 14.5, { width: w - 10, lineBreak: false });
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

    const LEFT = 34;
    const RIGHT = 758;
    const WIDTH = RIGHT - LEFT; // 724 pt
    const GENERATED_STR = formatUtcDateTime(generatedAt) + ' UTC';
    const DOC_REF = `TRACON01-${generatedAt.toISOString().slice(0, 10).replace(/-/g, '')}`;

    // =========================================================================
    // PAGE 1 — OFFICIAL LETTERHEAD
    // =========================================================================
    drawDoubleRule(doc, LEFT, 28, WIDTH);

    doc.font('Courier-Bold').fontSize(15).fillColor(INK)
        .text('AIR TRAFFIC CONTROL OPERATIONS LOG', LEFT, 38, { lineBreak: false });
    doc.font('Courier').fontSize(7.5).fillColor(INK_MUTED)
        .text('TERMINAL RADAR APPROACH CONTROL  |  STATION: TRACON-01  |  RUNWAYS: 09L / 27R', LEFT, 56, { lineBreak: false });
    doc.font('Courier').fontSize(7).fillColor(INK_LIGHT)
        .text('OFFICIAL SYSTEM-GENERATED RECORD  —  ALL TIMESTAMPS IN COORDINATED UNIVERSAL TIME (UTC)', LEFT, 67, { lineBreak: false });

    // Right-side official document control stamp box
    const stampX = RIGHT - 176;
    const stampY = 36;
    const stampW = 176;
    const stampH = 40;
    doc.rect(stampX, stampY, stampW, stampH).fillAndStroke(TINT, RULE_DARK);
    doc.font('Courier-Bold').fontSize(6.5).fillColor(INK)
        .text(`FORM NO. : ATC-OPS-01 (REV 2.0)`, stampX + 7, stampY + 5, { lineBreak: false });
    doc.font('Courier').fontSize(6.5).fillColor(INK_MUTED)
        .text(`DOC REF. : ${DOC_REF}`, stampX + 7, stampY + 14.5, { lineBreak: false });
    doc.text(`ISSUED   : ${GENERATED_STR}`, stampX + 7, stampY + 24, { lineBreak: false });

    drawDoubleRule(doc, LEFT, 82, WIDTH);

    // =========================================================================
    // SECTION I — SESSION & METEOROLOGICAL SUMMARY (OFFICIAL FORM GRID)
    // =========================================================================
    let y = 94;
    doc.font('Courier-Bold').fontSize(7.5).fillColor(INK)
        .text('SECTION I.  SESSION PARAMETERS & OPERATIONAL SUMMARY', LEFT, y, { lineBreak: false });
    y += 11;

    const wxCond = weather?.condition || 'VFR';
    const windStr = weather
        ? `${String(Math.round(weather.windHeading || 0)).padStart(3, '0')} DEG / ${Math.round(weather.windSpeed || 0)} KT`
        : 'CALM';
    const c5 = WIDTH / 5;

    // Row 1 — Facility / Meteorology
    drawFormCell(doc, LEFT + c5 * 0, y, c5, 29, 'FACILITY / SECTOR', 'TRACON-01');
    drawFormCell(doc, LEFT + c5 * 1, y, c5, 29, 'AIRSPACE STATUS', paused ? 'HOLD / PAUSED' : 'ACTIVE / LIVE');
    drawFormCell(doc, LEFT + c5 * 2, y, c5, 29, 'FLIGHT RULES (WX)', wxCond, wxCond === 'IFR' ? ALERT_INK : INK);
    drawFormCell(doc, LEFT + c5 * 3, y, c5, 29, 'SURFACE WIND', windStr);
    drawFormCell(doc, LEFT + c5 * 4, y, c5, 29, 'TIME STANDARD', 'UTC (ZULU)');
    y += 29;

    // Row 2 — Operational KPIs
    drawFormCell(doc, LEFT + c5 * 0, y, c5, 29, 'TOTAL FLIGHTS', `${stats.total}  (${stats.arrivals}A / ${stats.departures}D)`);
    drawFormCell(doc, LEFT + c5 * 1, y, c5, 29, 'ACTIVE TRAFFIC', `${stats.activeCount}  (${stats.activeArr}A / ${stats.activeDep}D)`);
    drawFormCell(doc, LEFT + c5 * 2, y, c5, 29, 'COMPLETED OPS', `${stats.landed + stats.departed}  (${stats.landed} LND / ${stats.departed} DEP)`);
    drawFormCell(doc, LEFT + c5 * 3, y, c5, 29, 'SAFETY RATE', `${stats.safetyRate.toFixed(1)}%`, stats.safetyRate < 95 ? ALERT_INK : INK);
    drawFormCell(
        doc,
        LEFT + c5 * 4,
        y,
        c5,
        29,
        'INCIDENTS (C/D/EMG)',
        `${stats.crashed} / ${stats.diverted} / ${stats.emergencies}`,
        (stats.crashed + stats.diverted + stats.emergencies) > 0 ? ALERT_INK : INK
    );
    y += 38;

    // =========================================================================
    // SECTION II — STATISTICAL LEDGER & RUNWAY STATUS
    // =========================================================================
    doc.font('Courier-Bold').fontSize(7.5).fillColor(INK)
        .text('SECTION II.  OUTCOME DISTRIBUTION & AIRFIELD DISPOSITION', LEFT, y, { lineBreak: false });
    y += 11;

    const leftW = 434;
    const rightX = LEFT + leftW + 14;
    const rightW = WIDTH - leftW - 14; // 276 pt
    const boxH = 74;

    // Left Box: Outcome Distribution Ledger
    doc.rect(LEFT, y, leftW, boxH).lineWidth(0.6).strokeColor(RULE_DARK).stroke();
    doc.rect(LEFT, y, leftW, 14).fill(TINT);
    doc.moveTo(LEFT, y + 14).lineTo(LEFT + leftW, y + 14).lineWidth(0.5).strokeColor(RULE_MID).stroke();
    doc.font('Courier-Bold').fontSize(6.5).fillColor(INK)
        .text('OUTCOME', LEFT + 8, y + 4.5, { lineBreak: false })
        .text('QTY', LEFT + 110, y + 4.5, { width: 32, align: 'right', lineBreak: false })
        .text('SHARE', LEFT + 150, y + 4.5, { width: 42, align: 'right', lineBreak: false })
        .text('PROPORTIONAL BAR', LEFT + 206, y + 4.5, { lineBreak: false });

    const denom = Math.max(1, stats.total);
    const ledger = [
        { label: 'ACTIVE / IN PROGRESS', count: stats.activeCount, color: '#374151' },
        { label: 'LANDED (ARRIVALS)', count: stats.landed, color: '#1f2937' },
        { label: 'DEPARTED (OUTBOUND)', count: stats.departed, color: '#4b5563' },
        { label: 'DIVERTED / LOST', count: stats.diverted, color: '#6b7280' },
        { label: 'CRASHED (INCIDENT)', count: stats.crashed, color: ALERT_INK }
    ];
    ledger.forEach((row, idx) => {
        const ry = y + 18 + idx * 10.6;
        const pct = ((row.count / denom) * 100).toFixed(1);
        const barW = 212;
        const fillW = row.count > 0 ? Math.max(2, (row.count / denom) * barW) : 0;

        doc.font('Courier').fontSize(6.3).fillColor(row.count > 0 && row.color === ALERT_INK ? ALERT_INK : INK)
            .text(row.label, LEFT + 8, ry, { lineBreak: false });
        doc.font('Courier-Bold').text(String(row.count), LEFT + 110, ry, { width: 32, align: 'right', lineBreak: false });
        doc.font('Courier').fillColor(INK_MUTED)
            .text(`${pct}%`, LEFT + 150, ry, { width: 42, align: 'right', lineBreak: false });

        doc.rect(LEFT + 206, ry + 0.8, barW, 5.2).lineWidth(0.4).strokeColor(RULE_LIGHT).stroke();
        if (fillW > 0) {
            doc.rect(LEFT + 206, ry + 0.8, fillW, 5.2).fill(row.color);
        }
    });

    // Right Box: Traffic Split & Runway Conditions
    doc.rect(rightX, y, rightW, boxH).lineWidth(0.6).strokeColor(RULE_DARK).stroke();
    doc.rect(rightX, y, rightW, 14).fill(TINT);
    doc.moveTo(rightX, y + 14).lineTo(rightX + rightW, y + 14).lineWidth(0.5).strokeColor(RULE_MID).stroke();
    doc.font('Courier-Bold').fontSize(6.5).fillColor(INK)
        .text('ITEM', rightX + 8, y + 4.5, { lineBreak: false })
        .text('RECORDED STATUS', rightX + 120, y + 4.5, { width: rightW - 128, align: 'right', lineBreak: false });

    const rwList = runways.length > 0 ? runways : [{ id: '09L', status: 'FREE' }, { id: '27R', status: 'FREE' }];
    const rightRows = [
        { k: 'ARRIVAL MOVEMENTS', v: `${stats.arrivals} (${stats.total > 0 ? Math.round((stats.arrivals / stats.total) * 100) : 0}%)` },
        { k: 'DEPARTURE MOVEMENTS', v: `${stats.departures} (${stats.total > 0 ? Math.round((stats.departures / stats.total) * 100) : 0}%)` },
        { k: 'ACTIVE EMERGENCIES', v: stats.emergencies > 0 ? `${stats.emergencies} [SQUAWK 7700]` : 'NONE RECORDED', alert: stats.emergencies > 0 },
        { k: `RUNWAY ${rwList[0]?.id || '09L'}`, v: String(rwList[0]?.status || 'FREE').toUpperCase(), alert: String(rwList[0]?.status).toUpperCase() === 'OCCUPIED' },
        { k: `RUNWAY ${rwList[1]?.id || '27R'}`, v: String(rwList[1]?.status || 'FREE').toUpperCase(), alert: String(rwList[1]?.status).toUpperCase() === 'OCCUPIED' }
    ];
    rightRows.forEach((item, idx) => {
        const ry = y + 18 + idx * 10.6;
        doc.font('Courier').fontSize(6.3).fillColor(INK_MUTED)
            .text(item.k, rightX + 8, ry, { lineBreak: false });
        doc.font('Courier-Bold').fillColor(item.alert ? ALERT_INK : INK)
            .text(item.v, rightX + 120, ry, { width: rightW - 128, align: 'right', lineBreak: false });
    });

    y += boxH + 14;

    // =========================================================================
    // SECTION III — CHRONOLOGICAL FLIGHT OPERATIONS LOG
    // =========================================================================
    doc.font('Courier-Bold').fontSize(7.5).fillColor(INK)
        .text('SECTION III.  CHRONOLOGICAL FLIGHT OPERATIONS RECORD', LEFT, y, { lineBreak: false });
    doc.font('Courier').fontSize(6.5).fillColor(INK_LIGHT)
        .text(`SORTED: MOST RECENT FIRST  |  ENTRIES: ${allFlights.length}`, RIGHT - 210, y + 0.5, { width: 210, align: 'right', lineBreak: false });
    y += 11;

    const cols = {
        time: { x: LEFT + 4, w: 46 },
        callsign: { x: LEFT + 52, w: 52 },
        wake: { x: LEFT + 106, w: 14 },
        route: { x: LEFT + 122, w: 54 },
        gate: { x: LEFT + 178, w: 26 },
        squawk: { x: LEFT + 206, w: 32 },
        type: { x: LEFT + 240, w: 24 },
        status: { x: LEFT + 266, w: 112 },
        alt: { x: LEFT + 380, w: 48 },
        spd: { x: LEFT + 430, w: 36 },
        hdg: { x: LEFT + 468, w: 30 },
        fuel: { x: LEFT + 500, w: 62 },
        rwy: { x: LEFT + 564, w: 30 },
        end: { x: LEFT + 596, w: 48 },
        dur: { x: LEFT + 646, w: 74 }
    };

    const drawTableHeader = (startY) => {
        doc.rect(LEFT, startY, WIDTH, 18).fill(TINT);
        doc.moveTo(LEFT, startY).lineTo(RIGHT, startY).lineWidth(1.1).strokeColor(INK).stroke();
        doc.moveTo(LEFT, startY + 18).lineTo(RIGHT, startY + 18).lineWidth(0.9).strokeColor(INK).stroke();

        doc.font('Courier-Bold').fontSize(6.3).fillColor(INK);
        const ty = startY + 6;
        doc.text('START(Z)', cols.time.x, ty, { width: cols.time.w, lineBreak: false });
        doc.text('CALLSIGN', cols.callsign.x, ty, { width: cols.callsign.w, lineBreak: false });
        doc.text('W', cols.wake.x, ty, { width: cols.wake.w, align: 'center', lineBreak: false });
        doc.text('ROUTE', cols.route.x, ty, { width: cols.route.w, lineBreak: false });
        doc.text('GATE', cols.gate.x, ty, { width: cols.gate.w, lineBreak: false });
        doc.text('SQWK', cols.squawk.x, ty, { width: cols.squawk.w, lineBreak: false });
        doc.text('TYP', cols.type.x, ty, { width: cols.type.w, lineBreak: false });
        doc.text('PHASE / STATUS', cols.status.x, ty, { width: cols.status.w, lineBreak: false });
        doc.text('ALT(FT)', cols.alt.x, ty, { width: cols.alt.w, align: 'right', lineBreak: false });
        doc.text('SPD', cols.spd.x, ty, { width: cols.spd.w, align: 'right', lineBreak: false });
        doc.text('HDG', cols.hdg.x, ty, { width: cols.hdg.w, align: 'right', lineBreak: false });
        doc.text('FUEL(S/%)', cols.fuel.x, ty, { width: cols.fuel.w, align: 'right', lineBreak: false });
        doc.text('RWY', cols.rwy.x, ty, { width: cols.rwy.w, align: 'center', lineBreak: false });
        doc.text('ACTION(Z)', cols.end.x, ty, { width: cols.end.w, align: 'center', lineBreak: false });
        doc.text('DURATION', cols.dur.x, ty, { width: cols.dur.w, align: 'right', lineBreak: false });
    };

    const drawContHeader = () => {
        drawDoubleRule(doc, LEFT, 24, WIDTH);
        doc.font('Courier-Bold').fontSize(9.5).fillColor(INK)
            .text('AIR TRAFFIC CONTROL OPERATIONS LOG  (CONTINUED)', LEFT, 33, { lineBreak: false });
        doc.font('Courier').fontSize(6.5).fillColor(INK_MUTED)
            .text(`DOC REF: ${DOC_REF}  |  ${GENERATED_STR}`, RIGHT - 260, 35, { width: 260, align: 'right', lineBreak: false });
        doc.moveTo(LEFT, 47).lineTo(RIGHT, 47).lineWidth(0.6).strokeColor(RULE_DARK).stroke();
    };

    drawTableHeader(y);
    y += 18;

    const ROW_H = 16.5;

    if (allFlights.length === 0) {
        doc.rect(LEFT, y, WIDTH, 34).lineWidth(0.5).strokeColor(RULE_LIGHT).stroke();
        doc.font('Courier').fontSize(7.5).fillColor(INK_MUTED)
            .text('--- NO FLIGHT RECORDS RECORDED IN CURRENT SESSION ---', LEFT, y + 13, { width: WIDTH, align: 'center', lineBreak: false });
        y += 34;
    } else {
        allFlights.forEach((ac, idx) => {
            if (closed) return;
            if (y + ROW_H > 544) {
                doc.addPage({ size: 'LETTER', layout: 'landscape', margin: 0 });
                drawContHeader();
                y = 54;
                drawTableHeader(y);
                y += 18;
            }

            if (idx % 2 === 0) {
                doc.rect(LEFT, y, WIDTH, ROW_H).fill(TINT_ALT);
            }
            doc.moveTo(LEFT, y + ROW_H).lineTo(RIGHT, y + ROW_H).lineWidth(0.35).strokeColor(RULE_LIGHT).stroke();

            const rawStatus = String(ac.status || ac.state || 'ACTIVE').toUpperCase();
            const isCrashed = rawStatus === 'CRASHED';
            const isDiverted = rawStatus === 'DIVERTED/LOST';
            const isEmergency = Boolean(ac.emergency);
            const isAlert = isCrashed || isEmergency;
            const statusText = isCrashed
                ? '[!] CRASHED'
                : isDiverted
                ? 'DIVERTED/LOST'
                : isEmergency
                ? `[!] ${rawStatus}`
                : rawStatus;

            const ty = y + 5.2;
            const fuelSec = Math.round(Number(ac.fuel) || 0);
            const fuelPct = getFuelPercent(ac);
            const lowFuel = fuelSec < 60;

            doc.font('Courier').fontSize(6.5).fillColor(INK_MUTED)
                .text(formatUtcTime(ac.spawnTime), cols.time.x, ty, { width: cols.time.w, lineBreak: false });

            doc.font('Courier-Bold').fillColor(isAlert ? ALERT_INK : INK)
                .text(ac.callsign || '-', cols.callsign.x, ty, { width: cols.callsign.w, lineBreak: false });

            doc.font('Courier').fillColor(INK_MUTED)
                .text(ac.wakeCategory || 'M', cols.wake.x, ty, { width: cols.wake.w, align: 'center', lineBreak: false });

            doc.fillColor(INK)
                .text(`${ac.origin || '-'}-${ac.dest || '-'}`, cols.route.x, ty, { width: cols.route.w, lineBreak: false });

            doc.fillColor(INK_MUTED)
                .text(ac.gate || '-', cols.gate.x, ty, { width: cols.gate.w, lineBreak: false });

            doc.font(ac.squawk === '7700' ? 'Courier-Bold' : 'Courier')
                .fillColor(ac.squawk === '7700' ? ALERT_INK : INK_MUTED)
                .text(ac.squawk || '-', cols.squawk.x, ty, { width: cols.squawk.w, lineBreak: false });

            doc.font('Courier').fillColor(INK)
                .text(ac.type === 'ARRIVAL' ? 'ARR' : 'DEP', cols.type.x, ty, { width: cols.type.w, lineBreak: false });

            doc.font(isAlert || isDiverted ? 'Courier-Bold' : 'Courier')
                .fillColor(isAlert ? ALERT_INK : INK)
                .text(statusText, cols.status.x, ty, { width: cols.status.w, ellipsis: true, lineBreak: false });

            doc.font('Courier').fillColor(INK)
                .text(Math.round(Number(ac.altitude) || 0).toLocaleString('en-US'), cols.alt.x, ty, { width: cols.alt.w, align: 'right', lineBreak: false })
                .text(`${Math.round(Number(ac.speed) || 0)}KT`, cols.spd.x, ty, { width: cols.spd.w, align: 'right', lineBreak: false })
                .text(`${String(Math.round(Number(ac.heading) || 0) % 360).padStart(3, '0')}°`, cols.hdg.x, ty, { width: cols.hdg.w, align: 'right', lineBreak: false });

            doc.font(lowFuel ? 'Courier-Bold' : 'Courier')
                .fillColor(lowFuel ? ALERT_INK : INK)
                .text(`${fuelSec}s/${fuelPct}%`, cols.fuel.x, ty, { width: cols.fuel.w, align: 'right', lineBreak: false });

            doc.font('Courier').fillColor(INK)
                .text(ac.targetRunway || '-', cols.rwy.x, ty, { width: cols.rwy.w, align: 'center', lineBreak: false });

            doc.fillColor(INK_MUTED)
                .text(formatUtcTime(ac.actionTime), cols.end.x, ty, { width: cols.end.w, align: 'center', lineBreak: false });

            doc.fillColor(INK)
                .text(formatDuration(getDurationSec(ac, nowMs)), cols.dur.x, ty, { width: cols.dur.w, align: 'right', lineBreak: false });

            y += ROW_H;
        });
    }

    // Bottom heavy rule closing the ledger
    doc.moveTo(LEFT, y).lineTo(RIGHT, y).lineWidth(0.9).strokeColor(INK).stroke();

    // =========================================================================
    // SECTION IV — OFFICIAL ENDORSEMENT & CERTIFICATION BLOCK
    // =========================================================================
    if (y + 72 > 554) {
        doc.addPage({ size: 'LETTER', layout: 'landscape', margin: 0 });
        drawContHeader();
        y = 66;
    } else {
        y += 14;
    }

    doc.font('Courier-Bold').fontSize(7).fillColor(INK)
        .text('SECTION IV.  CERTIFICATION & ENDORSEMENT', LEFT, y, { lineBreak: false });
    y += 10;

    doc.rect(LEFT, y, WIDTH, 44).lineWidth(0.5).strokeColor(RULE_MID).stroke();
    doc.font('Courier').fontSize(6.5).fillColor(INK_MUTED);
    doc.text('DUTY CONTROLLER SIGNATURE: ____________________________', LEFT + 10, y + 11, { lineBreak: false });
    doc.text('SUPERVISOR VERIFICATION:   ____________________________', LEFT + 382, y + 11, { lineBreak: false });
    doc.text('DATE / TIME (UTC):         ____________________________', LEFT + 10, y + 27, { lineBreak: false });
    const remarkNote = completed.length >= 100 ? 'END OF LOG (LATEST 100 CLOSED SHOWN)' : 'END OF OFFICIAL OPERATIONS LOG';
    doc.font('Courier-Bold').fillColor(INK)
        .text(`REMARKS: ${remarkNote}`, LEFT + 382, y + 27, { lineBreak: false });

    // =========================================================================
    // RUNNING FOOTER ON EVERY PAGE
    // =========================================================================
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        doc.moveTo(LEFT, 566).lineTo(RIGHT, 566).lineWidth(0.6).strokeColor(RULE_DARK).stroke();
        doc.font('Courier').fontSize(6.5).fillColor(INK_LIGHT)
            .text('FORM ATC-OPS-01  |  TRACON-01 OFFICIAL OPERATIONS RECORD', LEFT, 574, { lineBreak: false });
        doc.text(`GENERATED: ${GENERATED_STR}`, LEFT, 574, { width: WIDTH, align: 'center', lineBreak: false });
        doc.font('Courier-Bold').fillColor(INK)
            .text(`PAGE ${i + 1} OF ${range.count}`, LEFT, 574, { width: WIDTH, align: 'right', lineBreak: false });
    }

    doc.end();
}

module.exports = {
    csvCell,
    buildCsvReport,
    streamPdfReport,
    collectReportData
};
