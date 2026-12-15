import React, { useEffect, useRef, useState } from 'react';
import { socket } from '../services/socket';
import { sound } from '../services/sound';
import { Crosshair, ZoomIn, ZoomOut, RotateCcw, Layers, Navigation } from 'lucide-react';

const vectorToHeading = (dx, dy) => {
    return ((Math.atan2(dy, dx) * (180 / Math.PI) + 90) % 360 + 360) % 360;
};

const headingToRadians = (h) => (h - 90) * (Math.PI / 180);

const LABEL_ANGLES = [
    -Math.PI / 4,      // NE (default)
    Math.PI / 4,       // SE
    -3 * Math.PI / 4,  // NW
    3 * Math.PI / 4,   // SW
    -Math.PI / 2,      // N
    Math.PI / 2,       // S
    0,                 // E
    Math.PI            // W
];
const LABEL_RINGS = [20, 42, 68, 96];

const rectsOverlapArea = (a, b, pad = 4) => {
    const ox = Math.max(0, Math.min(a.x + a.w + pad, b.x + b.w + pad) - Math.max(a.x - pad, b.x - pad));
    const oy = Math.max(0, Math.min(a.y + a.h + pad, b.y + b.h + pad) - Math.max(a.y - pad, b.y - pad));
    return ox * oy;
};

const closestPointOnRect = (px, py, rx, ry, rw, rh) => ({
    x: Math.max(rx, Math.min(px, rx + rw)),
    y: Math.max(ry, Math.min(py, ry + rh))
});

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
    const [layers, setLayers] = useState({
        rings: true,
        weather: true,
        ils: true,
        paths: true,
        sweep: true
    });
    const layersRef = useRef(layers);
    const [showLayersMenu, setShowLayersMenu] = useState(false);

    const mousePosRef = useRef(null);
    const hoveredIdRef = useRef(null);
    const sweepAngleRef = useRef(0);
    const hitBoxesRef = useRef([]);
    const labelStateRef = useRef(new Map());
    const viewportRef = useRef({ width: 800, height: 800, centerX: 400, centerY: 400, scale: 3.3 });

    // Keep mutable refs synced with React props without re-binding canvas loop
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
        layersRef.current = layers;
    }, [layers]);

    useEffect(() => {
        vectorModeRef.current = vectorMode;
    }, [vectorMode]);

    // Direct high-speed 20Hz pipeline to bypass React DOM throttling
    useEffect(() => {
        const handleFastState = (data) => {
            // Shallow clone aircraft objects so client extrapolation doesn't mutate shared state unexpectedly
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

    // ResizeObserver for crisp HiDPI Canvas sizing (uses clientWidth/clientHeight & equality guard to prevent expansion loops)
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
                if (ctx) {
                    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                }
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

    // Main 60 FPS Canvas render loop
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

            const activeLayers = layersRef.current;
            const isPaused = pausedRef.current;
            const curSelectedId = selectedIdRef.current;
            const mouse = mousePosRef.current;

            // Phosphor persistence fade
            ctx.fillStyle = isPaused ? 'rgba(11, 18, 33, 0.45)' : 'rgba(11, 18, 33, 0.28)';
            ctx.fillRect(0, 0, width, height);

            // Range Rings & Compass Rose
            if (activeLayers.rings) {
                ctx.strokeStyle = 'rgba(16, 185, 129, 0.14)';
                ctx.lineWidth = 1;
                ctx.setLineDash([4, 4]);

                for (let r = 20; r <= 100; r += 20) {
                    ctx.beginPath();
                    ctx.arc(centerX, centerY, r * scale, 0, Math.PI * 2);
                    ctx.stroke();

                    // Range label along NE radial
                    ctx.fillStyle = 'rgba(100, 116, 139, 0.65)';
                    ctx.font = '9px "Space Mono", monospace';
                    ctx.fillText(`${r / 2}nm`, centerX + r * scale * 0.707 + 3, centerY - r * scale * 0.707 - 3);
                }

                // Cardinal Crosshairs
                ctx.beginPath();
                ctx.moveTo(centerX, 0);
                ctx.lineTo(centerX, height);
                ctx.moveTo(0, centerY);
                ctx.lineTo(width, centerY);
                ctx.stroke();
                ctx.setLineDash([]);

                // 360-degree Compass Rose Ticks around outer ring
                for (let deg = 0; deg < 360; deg += 10) {
                    const rad = headingToRadians(deg);
                    const isMajor = deg % 30 === 0;
                    const innerR = (isMajor ? 99 : 101) * scale;
                    const outerR = 104 * scale;

                    ctx.strokeStyle = isMajor ? 'rgba(52, 211, 153, 0.45)' : 'rgba(148, 163, 184, 0.25)';
                    ctx.lineWidth = isMajor ? 1.5 : 1;
                    ctx.beginPath();
                    ctx.moveTo(centerX + Math.cos(rad) * innerR, centerY + Math.sin(rad) * innerR);
                    ctx.lineTo(centerX + Math.cos(rad) * outerR, centerY + Math.sin(rad) * outerR);
                    ctx.stroke();

                    if (isMajor) {
                        const labelR = 110 * scale;
                        const label = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : deg.toString().padStart(3, '0');
                        ctx.fillStyle = ['N', 'E', 'S', 'W'].includes(label) ? 'rgba(52, 211, 153, 0.85)' : 'rgba(148, 163, 184, 0.55)';
                        ctx.font = ['N', 'E', 'S', 'W'].includes(label) ? 'bold 11px "Space Mono", monospace' : '9px "Space Mono", monospace';
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(label, centerX + Math.cos(rad) * labelR, centerY + Math.sin(rad) * labelR);
                    }
                }
                ctx.textAlign = 'left';
                ctx.textBaseline = 'alphabetic';
            }

            // Weather / Convective Storm Cells
            if (activeLayers.weather && weatherRef.current && weatherRef.current.storms) {
                weatherRef.current.storms.forEach(storm => {
                    const x = centerX + storm.x * scale;
                    const y = centerY + storm.y * scale;
                    const r = storm.radius * scale;

                    ctx.save();
                    ctx.translate(x, y);

                    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
                    let colorCenter, colorBorder, label;
                    if (storm.intensity === 1) {
                        colorCenter = 'rgba(34, 197, 94, 0.32)';
                        colorBorder = 'rgba(34, 197, 94, 0.35)';
                        label = 'WX L1';
                    } else if (storm.intensity === 2) {
                        colorCenter = 'rgba(234, 179, 8, 0.42)';
                        colorBorder = 'rgba(234, 179, 8, 0.5)';
                        label = 'WX H2';
                    } else {
                        colorCenter = 'rgba(239, 68, 68, 0.5)';
                        colorBorder = 'rgba(239, 68, 68, 0.65)';
                        label = 'WX S3!';
                    }

                    gradient.addColorStop(0, colorCenter);
                    gradient.addColorStop(1, 'rgba(0,0,0,0)');

                    ctx.fillStyle = gradient;
                    ctx.beginPath();
                    ctx.arc(0, 0, r, 0, Math.PI * 2);
                    ctx.fill();

                    ctx.setLineDash([3, 3]);
                    ctx.strokeStyle = colorBorder;
                    ctx.lineWidth = 1;
                    ctx.stroke();
                    ctx.setLineDash([]);

                    ctx.fillStyle = colorBorder;
                    ctx.font = 'bold 9px "Space Mono", monospace';
                    ctx.textAlign = 'center';
                    ctx.fillText(label, 0, 3);
                    ctx.restore();
                });
            }

            // ILS Approach Cones
            if (activeLayers.ils) {
                ctx.save();
                ctx.translate(centerX, centerY);

                // ILS 09L (Approaching from West, heading 090° East)
                const gradient09 = ctx.createLinearGradient(-50 * scale, 0, -10 * scale, 0);
                gradient09.addColorStop(0, 'rgba(16, 185, 129, 0)');
                gradient09.addColorStop(1, 'rgba(16, 185, 129, 0.22)');
                ctx.fillStyle = gradient09;
                ctx.beginPath();
                ctx.moveTo(-10 * scale, 0);
                ctx.lineTo(-50 * scale, -12 * scale);
                ctx.lineTo(-50 * scale, 12 * scale);
                ctx.closePath();
                ctx.fill();

                // Centerline extended localizer 09L
                ctx.setLineDash([4, 4]);
                ctx.strokeStyle = 'rgba(16, 185, 129, 0.3)';
                ctx.beginPath();
                ctx.moveTo(-10 * scale, 0);
                ctx.lineTo(-55 * scale, 0);
                ctx.stroke();

                // ILS 27R (Approaching from East, heading 270° West)
                const gradient27 = ctx.createLinearGradient(50 * scale, 8 * scale, 10 * scale, 8 * scale);
                gradient27.addColorStop(0, 'rgba(16, 185, 129, 0)');
                gradient27.addColorStop(1, 'rgba(16, 185, 129, 0.22)');
                ctx.fillStyle = gradient27;
                ctx.beginPath();
                ctx.moveTo(10 * scale, 8 * scale);
                ctx.lineTo(50 * scale, -4 * scale);
                ctx.lineTo(50 * scale, 20 * scale);
                ctx.closePath();
                ctx.fill();

                ctx.beginPath();
                ctx.moveTo(10 * scale, 8 * scale);
                ctx.lineTo(55 * scale, 8 * scale);
                ctx.stroke();
                ctx.setLineDash([]);
                ctx.restore();
            }

            // Runways
            runwaysRef.current.forEach(runway => {
                ctx.save();
                ctx.translate(centerX, centerY);

                const is09 = runway.id === '09L';
                const ry = is09 ? -2 * scale : 6 * scale;
                const centerRy = is09 ? 0 : 8 * scale;

                if (runway.status === 'MAINTENANCE') {
                    ctx.fillStyle = 'rgba(180, 83, 9, 0.5)';
                    ctx.shadowColor = '#d97706';
                } else if (runway.status === 'OCCUPIED') {
                    ctx.fillStyle = 'rgba(153, 27, 27, 0.85)';
                    ctx.shadowColor = '#ef4444';
                } else {
                    ctx.fillStyle = 'rgba(51, 65, 85, 0.9)';
                    ctx.shadowColor = '#334155';
                }
                ctx.shadowBlur = 6;
                ctx.fillRect(-10 * scale, ry, 20 * scale, 4 * scale);

                // Runway centerline markings
                ctx.shadowBlur = 0;
                ctx.strokeStyle = 'rgba(226, 232, 240, 0.5)';
                ctx.lineWidth = 1;
                ctx.setLineDash([2.5, 2.5]);
                ctx.beginPath();
                ctx.moveTo(-9 * scale, centerRy);
                ctx.lineTo(9 * scale, centerRy);
                ctx.stroke();
                ctx.setLineDash([]);

                // Maintenance X overlay
                if (runway.status === 'MAINTENANCE') {
                    ctx.strokeStyle = '#fbbf24';
                    ctx.lineWidth = 1.5;
                    ctx.beginPath();
                    ctx.moveTo(-4 * scale, ry);
                    ctx.lineTo(4 * scale, ry + 4 * scale);
                    ctx.moveTo(4 * scale, ry);
                    ctx.lineTo(-4 * scale, ry + 4 * scale);
                    ctx.stroke();
                }

                // Accurate threshold labels (09L on West end, 27R on East end)
                ctx.fillStyle = runway.status === 'MAINTENANCE' ? '#fbbf24' : runway.status === 'OCCUPIED' ? '#fca5a5' : '#94a3b8';
                ctx.font = 'bold 9px "Space Mono", monospace';
                ctx.textBaseline = 'middle';
                if (is09) {
                    ctx.textAlign = 'right';
                    ctx.fillText('09L', -11.5 * scale, centerRy);
                } else {
                    ctx.textAlign = 'left';
                    ctx.fillText('27R', 11.5 * scale, centerRy);
                }
                ctx.restore();
            });

            // Maintain history & label positions for active aircraft
            const currentIds = new Set(aircraftsRef.current.map(a => a.id));
            for (const id of historyMap.current.keys()) {
                if (!currentIds.has(id)) historyMap.current.delete(id);
            }
            for (const id of labelStateRef.current.keys()) {
                if (!currentIds.has(id)) labelStateRef.current.delete(id);
            }

            // Client-side Extrapolation (skip when paused)
            if (!isPaused) {
                aircraftsRef.current.forEach(ac => {
                    if (ac.state === 'FINISHED') return;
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
                ctx.lineWidth = isRA ? 2 : 1.5;
                ctx.setLineDash([4, 4]);
                ctx.beginPath();
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
                ctx.stroke();
                ctx.setLineDash([]);

                // Conflict midpoint badge
                const mx = (x1 + x2) / 2;
                const my = (y1 + y2) / 2;
                const label = `${c.type} ${(c.dist / 2).toFixed(1)}nm`;
                ctx.fillStyle = isRA ? 'rgba(127, 29, 29, 0.9)' : 'rgba(113, 63, 18, 0.9)';
                ctx.fillRect(mx - 26, my - 8, 52, 15);
                ctx.fillStyle = isRA ? '#fecaca' : '#fef08a';
                ctx.font = 'bold 8px "Space Mono", monospace';
                ctx.textAlign = 'center';
                ctx.fillText(label, mx, my + 2);
                ctx.restore();
            });

            // Pass 1: Draw Flight Paths, Trails, Reticles & Blips (so no blip is ever buried under a label)
            const prevHoverId = hoveredIdRef.current;
            const renderItems = [];

            aircraftsRef.current.forEach(ac => {
                if (ac.state === 'FINISHED') return;

                const x = centerX + ac.x * scale;
                const y = centerY + ac.y * scale;
                const isSelected = ac.id === curSelectedId;
                const isHovered = prevHoverId === ac.id || (mouse && Math.hypot(mouse.x - x, mouse.y - y) < 16);

                // Update breadcrumb history (record every 850ms while unpaused)
                if (!historyMap.current.has(ac.id)) historyMap.current.set(ac.id, []);
                const history = historyMap.current.get(ac.id);
                const now = Date.now();
                if (!isPaused && (history.length === 0 || now - history[history.length - 1].time > 850)) {
                    history.push({ x: ac.x, y: ac.y, time: now });
                    if (history.length > 6) history.shift();
                }

                // Check TCAS Conflicts
                const conflict = conflictsRef.current.find(c => c.a1 === ac.id || c.a2 === ac.id);

                // Determine Colors
                let color, glowColor;
                if (ac.emergency || (conflict && conflict.type === 'RA')) {
                    color = '#ef4444';
                    glowColor = 'rgba(239, 68, 68, 1)';
                } else if (conflict && conflict.type === 'TA') {
                    color = '#eab308';
                    glowColor = 'rgba(234, 179, 8, 0.85)';
                } else if (ac.type === 'ARRIVAL') {
                    color = '#34d399';
                    glowColor = 'rgba(52, 211, 153, 0.85)';
                } else {
                    color = '#60a5fa';
                    glowColor = 'rgba(96, 165, 250, 0.85)';
                }

                // Flight Paths (Assigned approach route or target heading vector)
                if (activeLayers.paths) {
                    if (ac.state === 'LANDING' && ac.targetX !== null) {
                        ctx.save();
                        ctx.strokeStyle = isSelected ? 'rgba(56, 189, 248, 0.75)' : 'rgba(52, 211, 153, 0.35)';
                        ctx.lineWidth = isSelected ? 1.5 : 1;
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
                        ctx.lineTo(x + Math.cos(tRad) * 45 * scale, y + Math.sin(tRad) * 45 * scale);
                        ctx.stroke();
                        ctx.setLineDash([]);
                        ctx.restore();
                    }
                }

                // Phosphor Trail (Breadcrumbs)
                ctx.save();
                history.forEach((pt, i) => {
                    const alpha = Math.pow((i + 1) / (history.length + 1), 2) * 0.75;
                    ctx.fillStyle = color;
                    ctx.globalAlpha = alpha;
                    ctx.beginPath();
                    ctx.arc(centerX + pt.x * scale, centerY + pt.y * scale, 1.4, 0, Math.PI * 2);
                    ctx.fill();
                });
                ctx.restore();

                // Interactive Reticle for Selected or Hovered Aircraft
                if (isSelected || isHovered) {
                    ctx.save();
                    ctx.translate(x, y);
                    ctx.strokeStyle = isSelected ? '#38bdf8' : 'rgba(226, 232, 240, 0.6)';
                    ctx.lineWidth = isSelected ? 1.5 : 1;
                    const ringR = isSelected ? 11 + Math.sin(time / 200) * 1.5 : 10;
                    ctx.beginPath();
                    ctx.arc(0, 0, ringR, 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.restore();
                }

                // Aircraft Blip + Altitude 3D scaling + Predictive 6-Second Leader
                ctx.save();
                ctx.translate(x, y);

                const altRatio = Math.max(0, Math.min(1, ac.altitude / 30000));
                const dotScale = 0.65 + altRatio * 0.85;
                const shadowRadius = 3 + altRatio * 14;

                ctx.shadowBlur = shadowRadius;
                ctx.shadowColor = glowColor;
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.arc(0, 0, 3.5 * dotScale, 0, Math.PI * 2);
                ctx.fill();

                // Accurate 6-second velocity vector leader
                ctx.shadowBlur = 0;
                ctx.strokeStyle = color;
                ctx.lineWidth = 1.2;
                ctx.globalAlpha = 0.65;
                ctx.beginPath();
                ctx.moveTo(0, 0);
                const rad = headingToRadians(ac.heading);
                const trendLen = (ac.speed / 100) * 2 * 6 * scale;
                ctx.lineTo(Math.cos(rad) * trendLen, Math.sin(rad) * trendLen);
                ctx.stroke();
                ctx.globalAlpha = 1.0;
                ctx.restore();

                renderItems.push({ ac, x, y, color, isSelected, isHovered });
            });

            // Pass 2: Anti-Overlap Data Block Solver (keeps labels from blocking each other & runways)
            const prioritySort = [...renderItems].sort((a, b) => {
                if (a.isSelected !== b.isSelected) return a.isSelected ? -1 : 1;
                if (a.isHovered !== b.isHovered) return a.isHovered ? -1 : 1;
                if (a.ac.emergency !== b.ac.emergency) return a.ac.emergency ? -1 : 1;
                return (b.ac.altitude || 0) - (a.ac.altitude || 0);
            });

            const runwayExclusion = {
                x: centerX - 18 * scale,
                y: centerY - 6 * scale,
                w: 36 * scale,
                h: 18 * scale
            };
            const placedBoxes = [];

            prioritySort.forEach(item => {
                const { ac, x, y, isSelected, isHovered } = item;
                const isCompact = ac.state === 'PARKED' && !isSelected && !isHovered;
                const boxW = isCompact ? 56 : 88;
                const boxH = isCompact ? 17 : 42;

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
                        const by = Math.max(48, Math.min(height - boxH - 54, cy - boxH / 2));
                        const candidateRect = { x: bx, y: by, w: boxW, h: boxH };

                        let score = dist * 2.2 + aIdx * 3;
                        const slotKey = `${rIdx}:${aIdx}`;
                        if (prevState && prevState.slotKey === slotKey) {
                            score -= 55; // Hysteresis prevents flicker
                        }

                        // Heavy penalty for overlapping already-placed data blocks
                        for (let p = 0; p < placedBoxes.length; p++) {
                            const area = rectsOverlapArea(candidateRect, placedBoxes[p], 5);
                            if (area > 0) score += 12000 + area * 12;
                        }

                        // Penalty for covering runways & 09L/27R threshold labels
                        const rwyOverlap = rectsOverlapArea(candidateRect, runwayExclusion, 3);
                        if (rwyOverlap > 0) score += 4500 + rwyOverlap * 4;

                        // Penalty for covering any aircraft blip
                        for (let k = 0; k < renderItems.length; k++) {
                            const bp = renderItems[k];
                            const nearest = closestPointOnRect(bp.x, bp.y, bx, by, boxW, boxH);
                            const dBlip = Math.hypot(bp.x - nearest.x, bp.y - nearest.y);
                            if (dBlip < 10) score += 3200;
                        }

                        if (score < bestScore) {
                            bestScore = score;
                            bestCandidate = { bx, by, slotKey };
                        }
                    }
                }

                // Smoothly lerp label position to target slot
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
                item.isCompact = isCompact;
            });

            // Pass 3: Render Leader Lines & Data Blocks (draw selected/hovered last so they float on top)
            const drawOrder = [...prioritySort].reverse();
            const nextHitBoxes = [];
            let hoveredId = null;

            drawOrder.forEach(item => {
                const { ac, x, y, color, isSelected, isHovered, lblX, lblY, boxW, boxH, isCompact } = item;

                if (mouse && (Math.hypot(mouse.x - x, mouse.y - y) < 16 || (mouse.x >= lblX && mouse.x <= lblX + boxW && mouse.y >= lblY && mouse.y <= lblY + boxH))) {
                    hoveredId = ac.id;
                }

                nextHitBoxes.push({ id: ac.id, x, y, lblX, lblY, boxW, boxH });

                // Leader line attaches cleanly to closest perimeter point of the data block
                const attach = closestPointOnRect(x, y, lblX, lblY, boxW, boxH);
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.lineTo(attach.x, attach.y);
                ctx.strokeStyle = isSelected ? '#38bdf8' : color;
                ctx.lineWidth = isSelected ? 1.2 : 1.0;
                ctx.globalAlpha = isSelected ? 0.95 : isCompact ? 0.45 : 0.65;
                ctx.stroke();
                ctx.globalAlpha = 1.0;

                ctx.fillStyle = isSelected ? 'rgba(12, 34, 58, 0.94)' : isCompact ? 'rgba(15, 23, 42, 0.72)' : 'rgba(15, 23, 42, 0.84)';
                ctx.fillRect(lblX, lblY, boxW, boxH);
                ctx.strokeStyle = isSelected ? '#38bdf8' : ac.emergency ? 'rgba(239, 68, 68, 0.8)' : isHovered ? 'rgba(148, 163, 184, 0.8)' : 'rgba(51, 65, 85, 0.65)';
                ctx.lineWidth = isSelected ? 1.5 : 1;
                ctx.strokeRect(lblX, lblY, boxW, boxH);

                if (isCompact) {
                    ctx.fillStyle = color;
                    ctx.font = 'bold 10px "Space Mono", monospace';
                    ctx.fillText(ac.callsign, lblX + 5, lblY + 12);
                } else {
                    ctx.fillStyle = color;
                    ctx.font = 'bold 10px "Space Mono", monospace';
                    ctx.fillText(ac.callsign, lblX + 4, lblY + 12);

                    ctx.fillStyle = '#94a3b8';
                    ctx.font = '9px "Space Mono", monospace';
                    ctx.fillText(`${ac.type.charAt(0)}/${ac.wakeCategory || 'M'}`, lblX + 56, lblY + 12);

                    ctx.fillStyle = '#cbd5e1';
                    ctx.fillText(`${Math.floor(ac.altitude).toString().padStart(5, '0')}`, lblX + 4, lblY + 24);
                    ctx.fillStyle = '#94a3b8';
                    ctx.fillText(`[${ac.squawk}]`, lblX + 48, lblY + 24);

                    ctx.fillStyle = '#cbd5e1';
                    ctx.fillText(`${Math.floor(ac.speed).toString().padStart(3, '0')}kt`, lblX + 4, lblY + 36);
                    ctx.fillStyle = ac.fuel < 100 ? '#ef4444' : '#64748b';
                    ctx.fillText(`F${Math.floor(ac.fuel)}`, lblX + 52, lblY + 36);
                }
            });

            hitBoxesRef.current = nextHitBoxes;
            hoveredIdRef.current = hoveredId;

            // Interactive Vector Preview Line when Shift is held or Vector Mode is active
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
                    ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
                    ctx.lineWidth = 1.5;
                    ctx.setLineDash([5, 4]);
                    ctx.beginPath();
                    ctx.moveTo(sx, sy);
                    ctx.lineTo(mouse.x, mouse.y);
                    ctx.stroke();
                    ctx.setLineDash([]);

                    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
                    ctx.fillRect(mouse.x + 10, mouse.y - 22, 86, 18);
                    ctx.strokeStyle = '#38bdf8';
                    ctx.strokeRect(mouse.x + 10, mouse.y - 22, 86, 18);
                    ctx.fillStyle = '#38bdf8';
                    ctx.font = 'bold 10px "Space Mono", monospace';
                    ctx.fillText(`${bearing.toString().padStart(3, '0')}° • ${nm}nm`, mouse.x + 14, mouse.y - 9);
                    ctx.restore();
                }
            }

            // Radar Sweep Effect
            if (activeLayers.sweep) {
                if (!isPaused) {
                    sweepAngleRef.current = (sweepAngleRef.current + dt * 1.4) % (Math.PI * 2);
                }
                const angle = sweepAngleRef.current;

                ctx.save();
                ctx.translate(centerX, centerY);
                ctx.rotate(angle);

                ctx.beginPath();
                ctx.moveTo(0, 0);
                ctx.arc(0, 0, 104 * scale, -0.18, 0);
                ctx.closePath();
                ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
                ctx.fill();

                ctx.beginPath();
                ctx.moveTo(0, 0);
                ctx.lineTo(104 * scale, 0);
                ctx.strokeStyle = '#10b981';
                ctx.lineWidth = 2;
                ctx.shadowBlur = 12;
                ctx.shadowColor = '#10b981';
                ctx.stroke();
                ctx.restore();
            }

            // Update cursor based on hover/vector mode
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

        // Hit-test topmost aircraft blips & data blocks first
        const hit = [...hitBoxesRef.current].reverse().find(b => {
            const nearBlip = Math.hypot(pos.x - b.x, pos.y - b.y) <= 15;
            const inBox = pos.x >= b.lblX && pos.x <= b.lblX + b.boxW && pos.y >= b.lblY && pos.y <= b.lblY + b.boxH;
            return nearBlip || inBox;
        });

        if (hit) {
            sound.playClick();
            onSelectAircraft?.(hit.id);
            return;
        }

        // Vectoring mode or Shift+Click on empty radar space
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

        // Click empty space deselects
        if (selectedIdRef.current) {
            onSelectAircraft?.(null);
        }
    };

    const selectedAircraft = aircrafts.find(a => a.id === selectedAircraftId);
    const canVector = selectedAircraft && selectedAircraft.state === 'AIRBORNE';

    return (
        <div ref={containerRef} className="relative w-full h-full min-h-0 bg-[#0b1221] rounded-xl overflow-hidden shadow-2xl border border-slate-800 select-none">
            {/* Top-Right Interactive Radar Controls */}
            <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
                {canVector && (
                    <button
                        onClick={() => {
                            sound.playClick();
                            setVectorMode(v => !v);
                        }}
                        title="Click anywhere on radar to vector selected flight (or Shift+Click)"
                        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[11px] font-mono font-bold border transition-all ${
                            vectorMode
                                ? 'bg-sky-500/20 text-sky-300 border-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.35)]'
                                : 'bg-slate-950/85 text-slate-300 border-slate-700/70 hover:border-sky-500/60 hover:text-sky-300'
                        }`}
                    >
                        <Navigation size={12} />
                        {vectorMode ? 'CLICK SCOPE TO VECTOR' : 'VECTOR HDG'}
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

                <div className="relative">
                    <button
                        onClick={() => setShowLayersMenu(v => !v)}
                        title="Toggle Radar Overlays"
                        className={`flex items-center gap-1 px-2.5 py-1.5 rounded text-[11px] font-mono border backdrop-blur transition-colors ${
                            showLayersMenu
                                ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/60'
                                : 'bg-slate-950/85 text-slate-300 border-slate-700/70 hover:border-slate-500'
                        }`}
                    >
                        <Layers size={12} />
                        LAYERS
                    </button>

                    {showLayersMenu && (
                        <div className="absolute right-0 mt-1.5 w-36 bg-slate-950/95 backdrop-blur-md border border-slate-700 rounded-lg p-2 shadow-2xl flex flex-col gap-1 z-30">
                            {[
                                ['rings', 'Range Rings'],
                                ['weather', 'Weather Radar'],
                                ['ils', 'ILS Cones'],
                                ['paths', 'Flight Paths'],
                                ['sweep', 'Radar Sweep']
                            ].map(([key, label]) => (
                                <label key={key} className="flex items-center justify-between text-[11px] font-mono text-slate-300 px-1.5 py-1 rounded hover:bg-slate-800/70 cursor-pointer">
                                    <span>{label}</span>
                                    <input
                                        type="checkbox"
                                        checked={layers[key]}
                                        onChange={() => setLayers(prev => ({ ...prev, [key]: !prev[key] }))}
                                        className="accent-emerald-500"
                                    />
                                </label>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Bottom-Left Selected Contact Telemetry / Hint Pill */}
            <div className="absolute bottom-3 left-3 z-10 flex items-center gap-2 bg-slate-950/85 backdrop-blur px-3 py-1.5 rounded border border-slate-800 text-[11px] font-mono text-slate-400">
                <Crosshair size={12} className={selectedAircraft ? 'text-sky-400' : 'text-slate-600'} />
                {selectedAircraft ? (
                    <div className="flex items-center gap-2">
                        <span className="text-sky-300 font-bold">{selectedAircraft.callsign}</span>
                        <span className="text-slate-500">|</span>
                        <span>HDG {Math.round(selectedAircraft.heading).toString().padStart(3, '0')}°</span>
                        <span>ALT {Math.round(selectedAircraft.altitude)}ft</span>
                        <span>{Math.round(selectedAircraft.speed)}kt</span>
                        {canVector && (
                            <span className="text-slate-500 hidden xl:inline">• Shift+Click scope to vector</span>
                        )}
                    </div>
                ) : (
                    <span>Click any blip on scope to track or vector</span>
                )}
            </div>

            {/* Paused Overlay Banner */}
            {paused && (
                <div className="absolute inset-0 pointer-events-none flex items-center justify-center z-10">
                    <div className="bg-amber-950/80 border border-amber-500/60 text-amber-300 font-mono text-sm font-bold tracking-[0.25em] px-5 py-2 rounded-full backdrop-blur-sm shadow-2xl">
                        SIMULATION PAUSED
                    </div>
                </div>
            )}

            {/* Bottom-Right Surface Wind & Weather Condition */}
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
