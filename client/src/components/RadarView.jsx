import React, { useEffect, useRef, useState } from 'react';
import { socket } from '../services/socket';
import { sound } from '../services/sound';
import { ZoomIn, ZoomOut, RotateCcw, Navigation } from 'lucide-react';

const vectorToHeading = (dx, dy) => {
    return ((Math.atan2(dy, dx) * (180 / Math.PI) + 90) % 360 + 360) % 360;
};

const headingToRadians = (h) => (h - 90) * (Math.PI / 180);

const LABEL_ANGLES = [
    -Math.PI / 4,      // NE
    Math.PI / 4,       // SE
    -3 * Math.PI / 4,  // NW
    3 * Math.PI / 4,   // SW
    -Math.PI / 2,      // N
    Math.PI / 2,       // S
    0,                 // E
    Math.PI            // W
];
const LABEL_RINGS = [18, 36, 58, 84];

const rectsOverlapArea = (a, b, pad = 4) => {
    const ox = Math.max(0, Math.min(a.x + a.w + pad, b.x + b.w + pad) - Math.max(a.x - pad, b.x - pad));
    const oy = Math.max(0, Math.min(a.y + a.h + pad, b.y + b.h + pad) - Math.max(a.y - pad, b.y - pad));
    return ox * oy;
};

const closestPointOnRect = (px, py, rx, ry, rw, rh) => ({
    x: Math.max(rx, Math.min(px, rx + rw)),
    y: Math.max(ry, Math.min(py, ry + rh))
});

const drawJetIcon = (ctx, x, y, headingDeg, iconScale, color, isAirborne, strobeOn) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(headingDeg * (Math.PI / 180));
    ctx.scale(iconScale, iconScale);

    ctx.fillStyle = color;
    ctx.beginPath();
    // Nose -> swept wingtips -> tail -> swept wingtips
    ctx.moveTo(0, -7.5);
    ctx.lineTo(1.5, -2.5);
    ctx.lineTo(7, 1.8);
    ctx.lineTo(7, 3.2);
    ctx.lineTo(1.5, 1.4);
    ctx.lineTo(1.1, 5);
    ctx.lineTo(3.2, 6.8);
    ctx.lineTo(3.2, 7.8);
    ctx.lineTo(0, 6.6);
    ctx.lineTo(-3.2, 7.8);
    ctx.lineTo(-3.2, 6.8);
    ctx.lineTo(-1.1, 5);
    ctx.lineTo(-1.5, 1.4);
    ctx.lineTo(-7, 3.2);
    ctx.lineTo(-7, 1.8);
    ctx.lineTo(-1.5, -2.5);
    ctx.closePath();
    ctx.fill();

    // Subtle anti-collision beacon strobe
    if (isAirborne && strobeOn) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, 1.3, 0, Math.PI * 2);
        ctx.fill();
    }

    ctx.restore();
};

const RadarView = ({
    aircrafts = [],
    runways = [],
    weather = null,
    conflicts = [],
    paused = false,
    selectedAircraftId = null,
    onSelectAircraft,
    onCommand
}) => {
    const containerRef = useRef(null);
    const canvasRef = useRef(null);

    const aircraftsRef = useRef(aircrafts);
    const runwaysRef = useRef(runways);
    const weatherRef = useRef(weather);
    const conflictsRef = useRef(conflicts);
    const pausedRef = useRef(paused);
    const selectedIdRef = useRef(selectedAircraftId);
    const historyMap = useRef(new Map());

    const [zoom, setZoom] = useState(1);
    const zoomRef = useRef(1);
    const [vectorMode, setVectorMode] = useState(false);
    const vectorModeRef = useRef(false);

    const mousePosRef = useRef(null);
    const hoveredIdRef = useRef(null);
    const sweepAngleRef = useRef(0);
    const hitBoxesRef = useRef([]);
    const labelStateRef = useRef(new Map());
    const viewportRef = useRef({ width: 800, height: 800, centerX: 400, centerY: 400, scale: 3.3 });

    useEffect(() => {
        aircraftsRef.current = aircrafts;
        runwaysRef.current = runways;
        weatherRef.current = weather;
        conflictsRef.current = conflicts;
        pausedRef.current = paused;
        selectedIdRef.current = selectedAircraftId;
    }, [aircrafts, runways, weather, conflicts, paused, selectedAircraftId]);

    useEffect(() => {
        zoomRef.current = zoom;
    }, [zoom]);

    useEffect(() => {
        vectorModeRef.current = vectorMode;
    }, [vectorMode]);

    // Direct 20Hz socket feed bypassing React DOM throttling
    useEffect(() => {
        const handleFastState = (data) => {
            aircraftsRef.current = (data.aircrafts || []).map(a => ({ ...a }));
            runwaysRef.current = data.runways || [];
            weatherRef.current = data.weather || null;
            conflictsRef.current = data.conflicts || [];
            pausedRef.current = Boolean(data.paused);
        };

        socket.on('gameState', handleFastState);
        return () => {
            socket.off('gameState', handleFastState);
        };
    }, []);

    // HiDPI ResizeObserver with equality guard (zero layout feedback)
    useEffect(() => {
        const container = containerRef.current;
        const canvas = canvasRef.current;
        if (!container || !canvas) return;

        const updateSize = () => {
            const dpr = window.devicePixelRatio || 1;
            const w = Math.max(300, container.clientWidth);
            const h = Math.max(300, container.clientHeight);
            const targetW = Math.floor(w * dpr);
            const targetH = Math.floor(h * dpr);

            if (canvas.width !== targetW || canvas.height !== targetH) {
                canvas.width = targetW;
                canvas.height = targetH;
                const ctx = canvas.getContext('2d');
                if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            }

            viewportRef.current = {
                width: w,
                height: h,
                centerX: w / 2,
                centerY: h / 2,
                scale: (Math.min(w, h) / 240) * zoomRef.current
            };
        };

        updateSize();
        const observer = new ResizeObserver(updateSize);
        observer.observe(container);
        window.addEventListener('resize', updateSize);

        return () => {
            observer.disconnect();
            window.removeEventListener('resize', updateSize);
        };
    }, []);

    // Crisp 60 FPS Canvas Render Loop (Zero smearing)
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        let animationId;
        let lastTime = performance.now();

        const render = (time) => {
            const dt = Math.min(0.1, (time - lastTime) / 1000);
            lastTime = time;

            const dpr = window.devicePixelRatio || 1;
            const width = canvas.width / dpr;
            const height = canvas.height / dpr;
            const centerX = width / 2;
            const centerY = height / 2;
            const scale = (Math.min(width, height) / 240) * zoomRef.current;
            viewportRef.current = { width, height, centerX, centerY, scale };

            const isPaused = pausedRef.current;
            const curSelectedId = selectedIdRef.current;
            const mouse = mousePosRef.current;

            // Clean radar scope clear (no blurry frame smearing)
            ctx.fillStyle = '#070d18';
            ctx.fillRect(0, 0, width, height);

            // Range Rings & Compass Rose
            ctx.strokeStyle = 'rgba(16, 185, 129, 0.12)';
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 5]);

            for (let r = 20; r <= 100; r += 20) {
                ctx.beginPath();
                ctx.arc(centerX, centerY, r * scale, 0, Math.PI * 2);
                ctx.stroke();

                ctx.fillStyle = 'rgba(100, 116, 139, 0.55)';
                ctx.font = '9px "Space Mono", monospace';
                ctx.fillText(`${r / 2}nm`, centerX + r * scale * 0.707 + 4, centerY - r * scale * 0.707 - 3);
            }

            // Cardinal Axes
            ctx.strokeStyle = 'rgba(16, 185, 129, 0.08)';
            ctx.beginPath();
            ctx.moveTo(centerX, 0);
            ctx.lineTo(centerX, height);
            ctx.moveTo(0, centerY);
            ctx.lineTo(width, centerY);
            ctx.stroke();
            ctx.setLineDash([]);

            // 360-degree Compass Rose Ticks
            for (let deg = 0; deg < 360; deg += 10) {
                const rad = headingToRadians(deg);
                const isMajor = deg % 30 === 0;
                const innerR = (isMajor ? 99 : 101) * scale;
                const outerR = 104 * scale;

                ctx.strokeStyle = isMajor ? 'rgba(52, 211, 153, 0.4)' : 'rgba(148, 163, 184, 0.2)';
                ctx.lineWidth = isMajor ? 1.5 : 1;
                ctx.beginPath();
                ctx.moveTo(centerX + Math.cos(rad) * innerR, centerY + Math.sin(rad) * innerR);
                ctx.lineTo(centerX + Math.cos(rad) * outerR, centerY + Math.sin(rad) * outerR);
                ctx.stroke();

                if (isMajor) {
                    const labelR = 110 * scale;
                    const label = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : deg.toString().padStart(3, '0');
                    ctx.fillStyle = ['N', 'E', 'S', 'W'].includes(label) ? 'rgba(52, 211, 153, 0.8)' : 'rgba(148, 163, 184, 0.45)';
                    ctx.font = ['N', 'E', 'S', 'W'].includes(label) ? 'bold 10px "Space Mono", monospace' : '9px "Space Mono", monospace';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(label, centerX + Math.cos(rad) * labelR, centerY + Math.sin(rad) * labelR);
                }
            }
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';

            // Convective Weather / Storm Cells
            if (weatherRef.current && weatherRef.current.storms) {
                weatherRef.current.storms.forEach(storm => {
                    const sx = centerX + storm.x * scale;
                    const sy = centerY + storm.y * scale;
                    const sr = storm.radius * scale;

                    ctx.save();
                    ctx.translate(sx, sy);

                    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, sr);
                    let colorCenter, colorBorder, label;
                    if (storm.intensity === 1) {
                        colorCenter = 'rgba(34, 197, 94, 0.25)';
                        colorBorder = 'rgba(34, 197, 94, 0.35)';
                        label = 'WX L1';
                    } else if (storm.intensity === 2) {
                        colorCenter = 'rgba(234, 179, 8, 0.32)';
                        colorBorder = 'rgba(234, 179, 8, 0.45)';
                        label = 'WX H2';
                    } else {
                        colorCenter = 'rgba(239, 68, 68, 0.38)';
                        colorBorder = 'rgba(239, 68, 68, 0.55)';
                        label = 'WX S3!';
                    }

                    gradient.addColorStop(0, colorCenter);
                    gradient.addColorStop(1, 'rgba(0,0,0,0)');

                    ctx.fillStyle = gradient;
                    ctx.beginPath();
                    ctx.arc(0, 0, sr, 0, Math.PI * 2);
                    ctx.fill();

                    ctx.setLineDash([3, 3]);
                    ctx.strokeStyle = colorBorder;
                    ctx.lineWidth = 1;
                    ctx.stroke();
                    ctx.setLineDash([]);

                    ctx.fillStyle = colorBorder;
                    ctx.font = 'bold 8px "Space Mono", monospace';
                    ctx.textAlign = 'center';
                    ctx.fillText(label, 0, 3);
                    ctx.restore();
                });
            }

            // Clean Smooth Radar Sweep Beam (multi-step conic wedge, zero ghosting smear)
            if (!isPaused) {
                sweepAngleRef.current = (sweepAngleRef.current + dt * 1.1) % (Math.PI * 2);
            }
            const sweepAngle = sweepAngleRef.current;
            ctx.save();
            ctx.translate(centerX, centerY);
            ctx.rotate(sweepAngle);

            const wedgeSteps = 14;
            const wedgeArc = 0.42;
            for (let s = 0; s < wedgeSteps; s++) {
                const a0 = -(s / wedgeSteps) * wedgeArc;
                const a1 = -((s + 1) / wedgeSteps) * wedgeArc;
                const alpha = (1 - s / wedgeSteps) * 0.11;
                ctx.beginPath();
                ctx.moveTo(0, 0);
                ctx.arc(0, 0, 104 * scale, a1, a0);
                ctx.closePath();
                ctx.fillStyle = `rgba(16, 185, 129, ${alpha})`;
                ctx.fill();
            }

            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(104 * scale, 0);
            ctx.strokeStyle = 'rgba(16, 185, 129, 0.45)';
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.restore();

            // Airport Infrastructure: ILS Cones, Taxiways, Terminal Apron, Parallel Runways
            ctx.save();
            ctx.translate(centerX, centerY);

            // ILS 09L Localizer Feather (West of -12, -5)
            const grad09 = ctx.createLinearGradient(-52 * scale, -5 * scale, -12 * scale, -5 * scale);
            grad09.addColorStop(0, 'rgba(16, 185, 129, 0)');
            grad09.addColorStop(1, 'rgba(16, 185, 129, 0.16)');
            ctx.fillStyle = grad09;
            ctx.beginPath();
            ctx.moveTo(-12 * scale, -5 * scale);
            ctx.lineTo(-52 * scale, -14 * scale);
            ctx.lineTo(-52 * scale, 4 * scale);
            ctx.closePath();
            ctx.fill();

            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = 'rgba(16, 185, 129, 0.25)';
            ctx.beginPath();
            ctx.moveTo(-12 * scale, -5 * scale);
            ctx.lineTo(-54 * scale, -5 * scale);
            ctx.stroke();

            // ILS 27R Localizer Feather (East of +12, +11)
            const grad27 = ctx.createLinearGradient(52 * scale, 11 * scale, 12 * scale, 11 * scale);
            grad27.addColorStop(0, 'rgba(16, 185, 129, 0)');
            grad27.addColorStop(1, 'rgba(16, 185, 129, 0.16)');
            ctx.fillStyle = grad27;
            ctx.beginPath();
            ctx.moveTo(12 * scale, 11 * scale);
            ctx.lineTo(52 * scale, 2 * scale);
            ctx.lineTo(52 * scale, 20 * scale);
            ctx.closePath();
            ctx.fill();

            ctx.beginPath();
            ctx.moveTo(12 * scale, 11 * scale);
            ctx.lineTo(54 * scale, 11 * scale);
            ctx.stroke();
            ctx.setLineDash([]);

            // Central Terminal Apron & Taxiways (between 09L at y=-5 and 27R at y=11)
            ctx.strokeStyle = 'rgba(71, 85, 105, 0.45)';
            ctx.lineWidth = Math.max(2, 1.2 * scale);
            // West & East taxiway loops connecting apron to thresholds
            ctx.beginPath();
            ctx.moveTo(-12 * scale, -5 * scale);
            ctx.lineTo(-10 * scale, 3 * scale);
            ctx.lineTo(10 * scale, 3 * scale);
            ctx.lineTo(12 * scale, 11 * scale);
            ctx.moveTo(12 * scale, -5 * scale);
            ctx.lineTo(10 * scale, 3 * scale);
            ctx.moveTo(-12 * scale, 11 * scale);
            ctx.lineTo(-10 * scale, 3 * scale);
            ctx.stroke();

            // Terminal Apron Pad
            ctx.fillStyle = 'rgba(30, 41, 59, 0.65)';
            ctx.strokeStyle = 'rgba(71, 85, 105, 0.5)';
            ctx.lineWidth = 1;
            ctx.fillRect(-9.5 * scale, 1 * scale, 19 * scale, 4 * scale);
            ctx.strokeRect(-9.5 * scale, 1 * scale, 19 * scale, 4 * scale);
            ctx.restore();

            // Runways 09L & 27R
            runwaysRef.current.forEach(runway => {
                ctx.save();
                ctx.translate(centerX, centerY);

                const is09 = runway.id === '09L';
                const centerRy = is09 ? -5 * scale : 11 * scale;
                const halfH = 1.6 * scale;
                const ry = centerRy - halfH;

                if (runway.status === 'MAINTENANCE') {
                    ctx.fillStyle = 'rgba(180, 83, 9, 0.45)';
                    ctx.strokeStyle = '#f59e0b';
                } else if (runway.status === 'OCCUPIED') {
                    ctx.fillStyle = 'rgba(153, 27, 27, 0.75)';
                    ctx.strokeStyle = '#ef4444';
                } else {
                    ctx.fillStyle = 'rgba(51, 65, 85, 0.9)';
                    ctx.strokeStyle = 'rgba(100, 116, 139, 0.6)';
                }

                ctx.lineWidth = 1;
                ctx.fillRect(-12 * scale, ry, 24 * scale, halfH * 2);
                ctx.strokeRect(-12 * scale, ry, 24 * scale, halfH * 2);

                // Runway centerline dashes
                ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
                ctx.lineWidth = 1;
                ctx.setLineDash([2.5, 2.5]);
                ctx.beginPath();
                ctx.moveTo(-10.5 * scale, centerRy);
                ctx.lineTo(10.5 * scale, centerRy);
                ctx.stroke();
                ctx.setLineDash([]);

                // Maintenance X
                if (runway.status === 'MAINTENANCE') {
                    ctx.strokeStyle = '#fbbf24';
                    ctx.lineWidth = 1.5;
                    ctx.beginPath();
                    ctx.moveTo(-3 * scale, ry);
                    ctx.lineTo(3 * scale, ry + halfH * 2);
                    ctx.moveTo(3 * scale, ry);
                    ctx.lineTo(-3 * scale, ry + halfH * 2);
                    ctx.stroke();
                }

                // Threshold labels
                ctx.fillStyle = runway.status === 'MAINTENANCE' ? '#fbbf24' : runway.status === 'OCCUPIED' ? '#fca5a5' : '#94a3b8';
                ctx.font = 'bold 9px "Space Mono", monospace';
                ctx.textBaseline = 'middle';
                if (is09) {
                    ctx.textAlign = 'right';
                    ctx.fillText('09L', -13.5 * scale, centerRy);
                } else {
                    ctx.textAlign = 'left';
                    ctx.fillText('27R', 13.5 * scale, centerRy);
                }
                ctx.restore();
            });

            // Maintain history & label state for active aircraft
            const currentIds = new Set(aircraftsRef.current.map(a => a.id));
            for (const id of historyMap.current.keys()) {
                if (!currentIds.has(id)) historyMap.current.delete(id);
            }
            for (const id of labelStateRef.current.keys()) {
                if (!currentIds.has(id)) labelStateRef.current.delete(id);
            }

            // Client-side Extrapolation (skip when paused or stationary)
            if (!isPaused) {
                aircraftsRef.current.forEach(ac => {
                    if (ac.state === 'FINISHED' || ac.state === 'PARKED') return;
                    if (['AIRBORNE', 'LANDING', 'TAKEOFF', 'TAXIING', 'TAXI_OUT'].includes(ac.state)) {
                        const moveSpeed = (ac.speed / 100) * 2;
                        const rad = headingToRadians(ac.heading);
                        ac.x += Math.cos(rad) * moveSpeed * dt;
                        ac.y += Math.sin(rad) * moveSpeed * dt;
                    }
                });
            }

            // TCAS Conflict Connecting Lines
            const acById = new Map(aircraftsRef.current.map(a => [a.id, a]));
            conflictsRef.current.forEach(c => {
                const a1 = acById.get(c.a1);
                const a2 = acById.get(c.a2);
                if (!a1 || !a2) return;

                const x1 = centerX + a1.x * scale;
                const y1 = centerY + a1.y * scale;
                const x2 = centerX + a2.x * scale;
                const y2 = centerY + a2.y * scale;

                const isRA = c.type === 'RA';
                const pulse = 0.55 + 0.45 * Math.sin(time / 120);

                ctx.save();
                ctx.strokeStyle = isRA ? `rgba(239, 68, 68, ${pulse})` : `rgba(234, 179, 8, ${pulse})`;
                ctx.lineWidth = isRA ? 1.8 : 1.3;
                ctx.setLineDash([4, 4]);
                ctx.beginPath();
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
                ctx.stroke();
                ctx.setLineDash([]);

                const mx = (x1 + x2) / 2;
                const my = (y1 + y2) / 2;
                const label = `${c.type} ${(c.dist / 2).toFixed(1)}nm`;
                ctx.fillStyle = isRA ? 'rgba(127, 29, 29, 0.9)' : 'rgba(113, 63, 18, 0.9)';
                ctx.fillRect(mx - 25, my - 7, 50, 14);
                ctx.fillStyle = isRA ? '#fecaca' : '#fef08a';
                ctx.font = 'bold 8px "Space Mono", monospace';
                ctx.textAlign = 'center';
                ctx.fillText(label, mx, my + 2.5);
                ctx.restore();
            });

            // Pass 1: Draw Flight Paths, Breadcrumb Dots, Reticles, Jet Icons & Velocity Leaders
            const prevHoverId = hoveredIdRef.current;
            const airborneItems = [];
            const parkedItems = [];
            const strobeOn = Math.sin(time / 140) > 0.65;

            aircraftsRef.current.forEach(ac => {
                if (ac.state === 'FINISHED') return;

                const x = centerX + ac.x * scale;
                const y = centerY + ac.y * scale;
                const isSelected = ac.id === curSelectedId;
                const isHovered = prevHoverId === ac.id || (mouse && Math.hypot(mouse.x - x, mouse.y - y) < 14);

                // Track history dots for moving aircraft
                if (!historyMap.current.has(ac.id)) historyMap.current.set(ac.id, []);
                const history = historyMap.current.get(ac.id);
                const now = Date.now();
                if (!isPaused && ac.state !== 'PARKED' && (history.length === 0 || now - history[history.length - 1].time > 800)) {
                    history.push({ x: ac.x, y: ac.y, time: now });
                    if (history.length > 5) history.shift();
                }

                const conflict = conflictsRef.current.find(c => c.a1 === ac.id || c.a2 === ac.id);

                let color;
                if (ac.emergency || (conflict && conflict.type === 'RA')) {
                    color = '#ef4444';
                } else if (conflict && conflict.type === 'TA') {
                    color = '#eab308';
                } else if (ac.type === 'ARRIVAL') {
                    color = '#34d399';
                } else {
                    color = '#60a5fa';
                }

                // Assigned approach path or selected heading preview
                if (ac.state === 'LANDING' && ac.targetX !== null) {
                    ctx.save();
                    ctx.strokeStyle = isSelected ? 'rgba(56, 189, 248, 0.7)' : 'rgba(52, 211, 153, 0.28)';
                    ctx.lineWidth = isSelected ? 1.4 : 1;
                    ctx.setLineDash([4, 4]);
                    ctx.beginPath();
                    ctx.moveTo(x, y);
                    if (ac.landingPhase === 'APPROACH' && ac.approachX !== null) {
                        ctx.lineTo(centerX + ac.approachX * scale, centerY + ac.approachY * scale);
                    }
                    ctx.lineTo(centerX + ac.targetX * scale, centerY + ac.targetY * scale);
                    ctx.stroke();
                    ctx.setLineDash([]);
                    ctx.restore();
                } else if (isSelected && ac.state === 'AIRBORNE' && ac.targetHeading !== null) {
                    const tRad = headingToRadians(ac.targetHeading);
                    ctx.save();
                    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
                    ctx.lineWidth = 1;
                    ctx.setLineDash([3, 3]);
                    ctx.beginPath();
                    ctx.moveTo(x, y);
                    ctx.lineTo(x + Math.cos(tRad) * 42 * scale, y + Math.sin(tRad) * 42 * scale);
                    ctx.stroke();
                    ctx.setLineDash([]);
                    ctx.restore();
                }

                // Crisp Track History Dots
                if (ac.state !== 'PARKED') {
                    ctx.save();
                    history.forEach((pt, i) => {
                        const alpha = Math.pow((i + 1) / (history.length + 1), 2) * 0.55;
                        ctx.fillStyle = color;
                        ctx.globalAlpha = alpha;
                        ctx.beginPath();
                        ctx.arc(centerX + pt.x * scale, centerY + pt.y * scale, 1.3, 0, Math.PI * 2);
                        ctx.fill();
                    });
                    ctx.restore();
                }

                // Touchdown rollout ripple animation
                if (ac.status === 'ROLLOUT') {
                    const pulseR = 6 + ((time / 35) % 10);
                    ctx.save();
                    ctx.strokeStyle = 'rgba(52, 211, 153, 0.45)';
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.arc(x, y, pulseR, 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.restore();
                }

                // Interactive Selection / Hover Ring
                if (isSelected || isHovered) {
                    ctx.save();
                    ctx.translate(x, y);
                    ctx.strokeStyle = isSelected ? '#38bdf8' : 'rgba(226, 232, 240, 0.65)';
                    ctx.lineWidth = isSelected ? 1.5 : 1;
                    const ringR = isSelected ? 11 + Math.sin(time / 200) * 1.2 : 10;
                    ctx.beginPath();
                    ctx.arc(0, 0, ringR, 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.restore();
                }

                // Draw crisp rotated jet silhouette
                const altRatio = Math.max(0, Math.min(1, ac.altitude / 30000));
                const iconScale = ac.state === 'PARKED' ? 0.65 : 0.8 + altRatio * 0.4;
                const isMovingAir = ['AIRBORNE', 'LANDING', 'TAKEOFF'].includes(ac.state);
                drawJetIcon(ctx, x, y, ac.heading, iconScale, color, isMovingAir, strobeOn);

                // Clean velocity leader line for airborne / approach / takeoff aircraft
                if (isMovingAir && ac.speed > 40) {
                    ctx.save();
                    ctx.translate(x, y);
                    ctx.strokeStyle = color;
                    ctx.lineWidth = 1;
                    ctx.globalAlpha = 0.5;
                    ctx.beginPath();
                    ctx.moveTo(0, 0);
                    const rad = headingToRadians(ac.heading);
                    const trendLen = (ac.speed / 100) * 2 * 4.5 * scale;
                    ctx.lineTo(Math.cos(rad) * trendLen, Math.sin(rad) * trendLen);
                    ctx.stroke();
                    ctx.restore();
                }

                if (ac.state === 'PARKED' && !isSelected && !isHovered) {
                    parkedItems.push({ ac, x, y, color, isSelected, isHovered });
                } else {
                    airborneItems.push({ ac, x, y, color, isSelected, isHovered });
                }
            });

            // Pass 2: Clean Ground Tags for Parked Gate Aircraft (no leader lines crossing runways!)
            const nextHitBoxes = [];
            let hoveredId = null;

            parkedItems.forEach(item => {
                const { ac, x, y, color } = item;
                const boxW = 44;
                const boxH = 12;
                const lblX = x - boxW / 2;
                const lblY = y + 7;

                if (mouse && (Math.hypot(mouse.x - x, mouse.y - y) < 12 || (mouse.x >= lblX && mouse.x <= lblX + boxW && mouse.y >= lblY && mouse.y <= lblY + boxH))) {
                    hoveredId = ac.id;
                }
                nextHitBoxes.push({ id: ac.id, x, y, lblX, lblY, boxW, boxH });

                ctx.fillStyle = 'rgba(7, 13, 24, 0.72)';
                ctx.fillRect(lblX, lblY, boxW, boxH);
                ctx.fillStyle = color;
                ctx.globalAlpha = 0.75;
                ctx.font = '9px "Space Mono", monospace';
                ctx.textAlign = 'center';
                ctx.fillText(ac.callsign, x, lblY + 9);
                ctx.textAlign = 'left';
                ctx.globalAlpha = 1.0;
            });

            // Pass 3: Anti-Overlap STARS Tag Placement for Moving / Selected Aircraft
            const prioritySort = [...airborneItems].sort((a, b) => {
                if (a.isSelected !== b.isSelected) return a.isSelected ? -1 : 1;
                if (a.isHovered !== b.isHovered) return a.isHovered ? -1 : 1;
                if (a.ac.emergency !== b.ac.emergency) return a.ac.emergency ? -1 : 1;
                return (b.ac.altitude || 0) - (a.ac.altitude || 0);
            });

            const airportExclusion = {
                x: centerX - 18 * scale,
                y: centerY - 8 * scale,
                w: 36 * scale,
                h: 22 * scale
            };
            const placedBoxes = [];

            prioritySort.forEach(item => {
                const { ac, x, y, isSelected, isHovered } = item;
                const expanded = isSelected || isHovered;
                const boxW = expanded ? 88 : 74;
                const boxH = expanded ? 40 : 25;

                const prevState = labelStateRef.current.get(ac.id);
                let bestCandidate = null;
                let bestScore = Infinity;

                for (let rIdx = 0; rIdx < LABEL_RINGS.length; rIdx++) {
                    const dist = LABEL_RINGS[rIdx];
                    for (let aIdx = 0; aIdx < LABEL_ANGLES.length; aIdx++) {
                        const ang = LABEL_ANGLES[aIdx];
                        const cx = x + Math.cos(ang) * (dist + boxW * 0.42);
                        const cy = y + Math.sin(ang) * (dist + boxH * 0.42);
                        const bx = Math.max(10, Math.min(width - boxW - 10, cx - boxW / 2));
                        const by = Math.max(46, Math.min(height - boxH - 46, cy - boxH / 2));
                        const candidateRect = { x: bx, y: by, w: boxW, h: boxH };

                        let score = dist * 2.2 + aIdx * 3;
                        const slotKey = `${rIdx}:${aIdx}`;
                        if (prevState && prevState.slotKey === slotKey) {
                            score -= 55;
                        }

                        for (let p = 0; p < placedBoxes.length; p++) {
                            const area = rectsOverlapArea(candidateRect, placedBoxes[p], 6);
                            if (area > 0) score += 12000 + area * 12;
                        }

                        const rwyOverlap = rectsOverlapArea(candidateRect, airportExclusion, 3);
                        if (rwyOverlap > 0) score += 4500 + rwyOverlap * 4;

                        for (let k = 0; k < airborneItems.length; k++) {
                            const bp = airborneItems[k];
                            const nearest = closestPointOnRect(bp.x, bp.y, bx, by, boxW, boxH);
                            if (Math.hypot(bp.x - nearest.x, bp.y - nearest.y) < 11) score += 3200;
                        }

                        if (score < bestScore) {
                            bestScore = score;
                            bestCandidate = { bx, by, slotKey };
                        }
                    }
                }

                let lblX = bestCandidate.bx;
                let lblY = bestCandidate.by;
                if (prevState && !isPaused) {
                    lblX = prevState.x + (bestCandidate.bx - prevState.x) * 0.25;
                    lblY = prevState.y + (bestCandidate.by - prevState.y) * 0.25;
                }
                labelStateRef.current.set(ac.id, { x: lblX, y: lblY, slotKey: bestCandidate.slotKey });
                placedBoxes.push({ x: lblX, y: lblY, w: boxW, h: boxH });

                item.lblX = lblX;
                item.lblY = lblY;
                item.boxW = boxW;
                item.boxH = boxH;
                item.expanded = expanded;
            });

            // Pass 4: Render Clean Borderless STARS Data Tags (Selected/Hovered drawn last)
            const drawOrder = [...prioritySort].reverse();
            drawOrder.forEach(item => {
                const { ac, x, y, color, isSelected, lblX, lblY, boxW, boxH, expanded } = item;

                if (mouse && (Math.hypot(mouse.x - x, mouse.y - y) < 14 || (mouse.x >= lblX && mouse.x <= lblX + boxW && mouse.y >= lblY && mouse.y <= lblY + boxH))) {
                    hoveredId = ac.id;
                }

                nextHitBoxes.push({ id: ac.id, x, y, lblX, lblY, boxW, boxH });

                // Crisp leader line from jet icon to tag edge
                const attach = closestPointOnRect(x, y, lblX, lblY, boxW, boxH);
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.lineTo(attach.x, attach.y);
                ctx.strokeStyle = isSelected ? '#38bdf8' : color;
                ctx.lineWidth = isSelected ? 1.2 : 0.85;
                ctx.globalAlpha = isSelected ? 0.9 : 0.45;
                ctx.stroke();
                ctx.globalAlpha = 1.0;

                // Subtle translucent backdrop (no heavy opaque rectangles obscuring the scope)
                ctx.fillStyle = expanded ? 'rgba(10, 22, 40, 0.86)' : 'rgba(7, 13, 24, 0.58)';
                ctx.fillRect(lblX, lblY, boxW, boxH);

                if (expanded) {
                    ctx.strokeStyle = isSelected ? '#38bdf8' : 'rgba(148, 163, 184, 0.65)';
                    ctx.lineWidth = isSelected ? 1.3 : 1;
                    ctx.strokeRect(lblX, lblY, boxW, boxH);
                }

                // Line 1: Callsign (+ Emergency / Wake when expanded)
                ctx.fillStyle = color;
                ctx.font = 'bold 10px "Space Mono", monospace';
                ctx.fillText(ac.callsign, lblX + 4, lblY + 11);

                if (expanded) {
                    ctx.fillStyle = '#94a3b8';
                    ctx.font = '9px "Space Mono", monospace';
                    ctx.fillText(`${ac.type.charAt(0)}/${ac.wakeCategory || 'M'}`, lblX + 56, lblY + 11);
                } else if (ac.emergency) {
                    ctx.fillStyle = '#ef4444';
                    ctx.font = 'bold 8px "Space Mono", monospace';
                    ctx.fillText('EMG', lblX + 50, lblY + 11);
                }

                // Line 2: Flight Level / Alt & Ground Speed
                const fl = ac.altitude >= 10000
                    ? `FL${Math.round(ac.altitude / 100).toString().padStart(3, '0')}`
                    : `${Math.round(ac.altitude / 100).toString().padStart(3, '0')} `;
                ctx.fillStyle = '#cbd5e1';
                ctx.font = '9px "Space Mono", monospace';
                ctx.fillText(`${fl} ${Math.floor(ac.speed).toString().padStart(3, '0')}k`, lblX + 4, lblY + 22);

                // Line 3 (Expanded on Select/Hover only): Squawk & Fuel
                if (expanded) {
                    ctx.fillStyle = '#94a3b8';
                    ctx.fillText(`[${ac.squawk}]`, lblX + 4, lblY + 34);
                    ctx.fillStyle = ac.fuel < 100 ? '#ef4444' : '#64748b';
                    ctx.fillText(`F${Math.floor(ac.fuel)}s`, lblX + 50, lblY + 34);
                }
            });

            hitBoxesRef.current = nextHitBoxes;
            hoveredIdRef.current = hoveredId;

            // Interactive Vector Preview Line when Vector Mode is active
            if (curSelectedId && mouse && vectorModeRef.current) {
                const selectedAc = acById.get(curSelectedId);
                if (selectedAc && selectedAc.state === 'AIRBORNE') {
                    const sx = centerX + selectedAc.x * scale;
                    const sy = centerY + selectedAc.y * scale;
                    const dx = mouse.x - sx;
                    const dy = mouse.y - sy;
                    const bearing = Math.round(vectorToHeading(dx, dy));
                    const nm = (Math.hypot(dx, dy) / scale / 2).toFixed(1);

                    ctx.save();
                    ctx.strokeStyle = 'rgba(56, 189, 248, 0.8)';
                    ctx.lineWidth = 1.2;
                    ctx.setLineDash([5, 4]);
                    ctx.beginPath();
                    ctx.moveTo(sx, sy);
                    ctx.lineTo(mouse.x, mouse.y);
                    ctx.stroke();
                    ctx.setLineDash([]);

                    ctx.fillStyle = 'rgba(7, 13, 24, 0.9)';
                    ctx.fillRect(mouse.x + 10, mouse.y - 22, 86, 18);
                    ctx.strokeStyle = '#38bdf8';
                    ctx.strokeRect(mouse.x + 10, mouse.y - 22, 86, 18);
                    ctx.fillStyle = '#38bdf8';
                    ctx.font = 'bold 10px "Space Mono", monospace';
                    ctx.fillText(`${bearing.toString().padStart(3, '0')}° • ${nm}nm`, mouse.x + 14, mouse.y - 9);
                    ctx.restore();
                }
            }

            // Cursor state
            if (vectorModeRef.current && curSelectedId) {
                canvas.style.cursor = 'crosshair';
            } else if (hoveredId) {
                canvas.style.cursor = 'pointer';
            } else {
                canvas.style.cursor = 'default';
            }

            animationId = requestAnimationFrame(render);
        };

        animationId = requestAnimationFrame(render);
        return () => cancelAnimationFrame(animationId);
    }, []);

    const getCanvasCoords = (e) => {
        const canvas = canvasRef.current;
        if (!canvas) return null;
        const rect = canvas.getBoundingClientRect();
        return {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top
        };
    };

    const handleCanvasMouseMove = (e) => {
        mousePosRef.current = getCanvasCoords(e);
    };

    const handleCanvasMouseLeave = () => {
        mousePosRef.current = null;
        hoveredIdRef.current = null;
    };

    const handleCanvasClick = (e) => {
        const pos = getCanvasCoords(e);
        if (!pos) return;

        const hit = [...hitBoxesRef.current].reverse().find(b => {
            const nearBlip = Math.hypot(pos.x - b.x, pos.y - b.y) <= 14;
            const inBox = pos.x >= b.lblX && pos.x <= b.lblX + b.boxW && pos.y >= b.lblY && pos.y <= b.lblY + b.boxH;
            return nearBlip || inBox;
        });

        if (hit) {
            sound.playClick();
            onSelectAircraft?.(hit.id);
            return;
        }

        const selectedAc = aircraftsRef.current.find(a => a.id === selectedIdRef.current);
        if (selectedAc && selectedAc.state === 'AIRBORNE' && (vectorModeRef.current || e.shiftKey)) {
            const { centerX, centerY, scale } = viewportRef.current;
            const sx = centerX + selectedAc.x * scale;
            const sy = centerY + selectedAc.y * scale;
            const heading = Math.round(vectorToHeading(pos.x - sx, pos.y - sy));
            sound.playCommand();
            onCommand?.('CHANGE_HEADING', selectedAc.id, { heading });
            if (vectorModeRef.current) setVectorMode(false);
            return;
        }

        if (selectedIdRef.current) {
            onSelectAircraft?.(null);
        }
    };

    const selectedAircraft = aircrafts.find(a => a.id === selectedAircraftId);
    const canVector = selectedAircraft && selectedAircraft.state === 'AIRBORNE';

    return (
        <div ref={containerRef} className="relative w-full h-full min-h-0 bg-[#070d18] rounded-xl overflow-hidden shadow-2xl border border-slate-800 select-none">
            {/* Minimal Top-Right Zoom & Vector Control */}
            <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
                {canVector && (
                    <button
                        onClick={() => {
                            sound.playClick();
                            setVectorMode(v => !v);
                        }}
                        title="Click anywhere on scope to vector selected aircraft (or Shift+Click)"
                        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[11px] font-mono font-bold border transition-all ${
                            vectorMode
                                ? 'bg-sky-500/20 text-sky-300 border-sky-400'
                                : 'bg-slate-950/85 text-slate-300 border-slate-700/70 hover:border-sky-500/60 hover:text-sky-300'
                        }`}
                    >
                        <Navigation size={12} />
                        {vectorMode ? 'CLICK SCOPE' : 'VECTOR'}
                    </button>
                )}

                <div className="flex items-center bg-slate-950/85 backdrop-blur rounded border border-slate-700/70 p-0.5">
                    <button
                        onClick={() => setZoom(z => Math.max(0.75, +(z - 0.15).toFixed(2)))}
                        title="Zoom Out"
                        className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 rounded transition-colors"
                    >
                        <ZoomOut size={13} />
                    </button>
                    <span className="text-[10px] font-mono text-slate-300 px-1.5 min-w-[36px] text-center">
                        {Math.round(zoom * 100)}%
                    </span>
                    <button
                        onClick={() => setZoom(z => Math.min(1.75, +(z + 0.15).toFixed(2)))}
                        title="Zoom In"
                        className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 rounded transition-colors"
                    >
                        <ZoomIn size={13} />
                    </button>
                    {zoom !== 1 && (
                        <button
                            onClick={() => setZoom(1)}
                            title="Reset Zoom"
                            className="p-1 text-slate-400 hover:text-emerald-400 hover:bg-slate-800 rounded transition-colors"
                        >
                            <RotateCcw size={12} />
                        </button>
                    )}
                </div>
            </div>

            {paused && (
                <div className="absolute inset-0 pointer-events-none flex items-center justify-center z-10">
                    <div className="bg-amber-950/80 border border-amber-500/60 text-amber-300 font-mono text-sm font-bold tracking-[0.25em] px-5 py-2 rounded-full backdrop-blur-sm shadow-2xl">
                        SIMULATION PAUSED
                    </div>
                </div>
            )}

            {/* Bottom-Right Surface Wind */}
            {weather && (
                <div className="absolute bottom-3 right-3 z-10 flex flex-col items-end gap-1 bg-slate-950/85 backdrop-blur px-3 py-2 rounded border border-slate-700/60 shadow-lg">
                    <div className="flex items-center gap-2">
                        <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded ${
                            weather.condition === 'IFR'
                                ? 'bg-red-900/60 text-red-300 border border-red-700/60'
                                : weather.condition === 'MVFR'
                                ? 'bg-amber-900/60 text-amber-300 border border-amber-700/60'
                                : 'bg-emerald-900/50 text-emerald-300 border border-emerald-700/60'
                        }`}>
                            {weather.condition || 'VFR'}
                        </span>
                        <span className="text-[10px] text-slate-500 font-bold uppercase tracking-widest">SURFACE WIND</span>
                    </div>
                    <div className="flex items-center gap-2 text-emerald-400 font-mono font-bold text-sm">
                        <span>{weather.windHeading.toString().padStart(3, '0')}°</span>
                        <span className="text-slate-600">@</span>
                        <span>{weather.windSpeed}kts</span>
                        <div
                            className="w-5 h-5 border-2 border-emerald-500/50 rounded-full flex items-center justify-center ml-1 transition-transform duration-500"
                            style={{ transform: `rotate(${weather.windHeading}deg)` }}
                        >
                            <div className="w-0.5 h-2.5 bg-emerald-400 shadow-[0_0_5px_#34d399] -mt-2 rounded-full"></div>
                        </div>
                    </div>
                </div>
            )}

            <canvas
                ref={canvasRef}
                onMouseMove={handleCanvasMouseMove}
                onMouseLeave={handleCanvasMouseLeave}
                onClick={handleCanvasClick}
                className="absolute inset-0 w-full h-full block"
            />
        </div>
    );
};

export default RadarView;
