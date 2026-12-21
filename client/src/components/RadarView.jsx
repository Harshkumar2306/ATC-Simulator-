import React, { useEffect, useRef, useState } from 'react';
import { socket } from '../services/socket';
import { sound } from '../services/sound';
import { ZoomIn, ZoomOut, RotateCcw, Navigation } from 'lucide-react';

const GATE_BAYS = [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5];
const CRITICAL_FUEL_SEC = 60;
const LOW_FUEL_SEC = 120;

const vectorToHeading = (dx, dy) => ((Math.atan2(dy, dx) * (180 / Math.PI) + 90) % 360 + 360) % 360;
const headingToRadians = (h) => (h - 90) * (Math.PI / 180);

const closestPointOnRect = (px, py, rx, ry, rw, rh) => ({
    x: Math.max(rx, Math.min(px, rx + rw)),
    y: Math.max(ry, Math.min(py, ry + rh))
});

const angleDiffAbs = (a, b) => {
    let d = Math.abs(a - b) % (Math.PI * 2);
    if (d > Math.PI) d = Math.PI * 2 - d;
    return d;
};

const drawJetPath = (ctx) => {
    ctx.beginPath();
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
};

const drawJetIcon = (ctx, x, y, headingDeg, iconScale, color, isAirborne, strobeOn, altitude, sweepBoost) => {
    // 3D ground shadow offset proportional to altitude
    if (isAirborne && altitude > 80) {
        const shadowOffset = Math.min(8, (altitude / 30000) * 7.5);
        ctx.save();
        ctx.translate(x + shadowOffset, y + shadowOffset * 1.15);
        ctx.rotate(headingDeg * (Math.PI / 180));
        ctx.scale(iconScale * 0.9, iconScale * 0.9);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
        drawJetPath(ctx);
        ctx.fill();
        ctx.restore();
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(headingDeg * (Math.PI / 180));
    ctx.scale(iconScale, iconScale);

    if (sweepBoost > 0.05) {
        ctx.shadowBlur = 10 * sweepBoost;
        ctx.shadowColor = color;
    }

    ctx.fillStyle = color;
    drawJetPath(ctx);
    ctx.fill();

    if (isAirborne && strobeOn) {
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, 1.35, 0, Math.PI * 2);
        ctx.fill();
    }

    ctx.restore();
};

const renderStaticLayer = (canvas, w, h, dpr, centerX, centerY, scale) => {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#070d18';
    ctx.fillRect(0, 0, w, h);

    // Subtle radial vignette around outer scope
    const bgGlow = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, 120 * scale);
    bgGlow.addColorStop(0, 'rgba(16, 185, 129, 0.035)');
    bgGlow.addColorStop(0.75, 'rgba(15, 23, 42, 0.02)');
    bgGlow.addColorStop(1, 'rgba(0, 0, 0, 0.35)');
    ctx.fillStyle = bgGlow;
    ctx.fillRect(0, 0, w, h);

    // Range Rings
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
    ctx.lineTo(centerX, h);
    ctx.moveTo(0, centerY);
    ctx.lineTo(w, centerY);
    ctx.stroke();
    ctx.setLineDash([]);

    // 360° Compass Rose Ticks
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
            ctx.fillStyle = ['N', 'E', 'S', 'W'].includes(label) ? 'rgba(52, 211, 153, 0.85)' : 'rgba(148, 163, 184, 0.45)';
            ctx.font = ['N', 'E', 'S', 'W'].includes(label) ? 'bold 10px "Space Mono", monospace' : '9px "Space Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, centerX + Math.cos(rad) * labelR, centerY + Math.sin(rad) * labelR);
        }
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // ILS Localizer Feathers & Waypoint Fixes (WESTF / EASTF)
    ctx.save();
    ctx.translate(centerX, centerY);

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

    // Navigation Fix Diamonds (ILS Outer Markers)
    const drawFix = (fx, fy, name) => {
        const px = fx * scale;
        const py = fy * scale;
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.48)';
        ctx.fillStyle = 'rgba(7, 13, 24, 0.8)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, py - 4);
        ctx.lineTo(px + 4, py);
        ctx.lineTo(px, py + 4);
        ctx.lineTo(px - 4, py);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
        ctx.font = '8px "Space Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(name, px, py + 12);
    };
    drawFix(-46, -5, 'WESTF');
    drawFix(46, 11, 'EASTF');
    ctx.textAlign = 'left';

    // Paved Taxiways connecting apron edges (-10,3 / 10,3) to runway thresholds
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.48)';
    ctx.lineWidth = Math.max(2, 1.25 * scale);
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

    // Terminal Apron Pad & Gate Bay T-Lines (A1–A6)
    ctx.fillStyle = 'rgba(30, 41, 59, 0.72)';
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.55)';
    ctx.lineWidth = 1;
    ctx.fillRect(-9.5 * scale, 1 * scale, 19 * scale, 4 * scale);
    ctx.strokeRect(-9.5 * scale, 1 * scale, 19 * scale, 4 * scale);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 0.8;
    GATE_BAYS.forEach((gx) => {
        ctx.beginPath();
        ctx.moveTo(gx * scale, 1.4 * scale);
        ctx.lineTo(gx * scale, 4.4 * scale);
        ctx.stroke();
    });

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
    const staticCanvasRef = useRef(null);
    const staticKeyRef = useRef('');

    const aircraftsRef = useRef(aircrafts);
    const runwaysRef = useRef(runways);
    const weatherRef = useRef(weather);
    const conflictsRef = useRef(conflicts);
    const pausedRef = useRef(paused);
    const selectedIdRef = useRef(selectedAircraftId);
    const historyMap = useRef(new Map());
    const smokePuffsRef = useRef([]);
    const prevStatusesRef = useRef(new Map());

    const [zoom, setZoom] = useState(1);
    const [isPanned, setIsPanned] = useState(false);
    const zoomRef = useRef(1);
    const panRef = useRef({ x: 0, y: 0 });
    const dragRef = useRef({ active: false, startX: 0, startY: 0, origPanX: 0, origPanY: 0, moved: false });
    const [vectorForId, setVectorForId] = useState(null);
    const vectorModeRef = useRef(false);

    const mousePosRef = useRef(null);
    const touchPeekIdRef = useRef(null);
    const hoveredIdRef = useRef(null);
    const sweepAngleRef = useRef(0);
    const hitBoxesRef = useRef([]);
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
        if (zoom <= 1) panRef.current = { x: 0, y: 0 };
    }, [zoom]);

    // Derived vector mode automatically disarms when selection changes or leaves AIRBORNE
    const selectedAircraft = aircrafts.find(a => a.id === selectedAircraftId);
    const canVector = Boolean(selectedAircraft && selectedAircraft.state === 'AIRBORNE');
    const isVectorActive = Boolean(canVector && vectorForId === selectedAircraftId);

    useEffect(() => {
        vectorModeRef.current = isVectorActive;
    }, [isVectorActive]);

    // Direct 20Hz socket feed bypassing React DOM throttling
    useEffect(() => {
        const handleFastState = (data) => {
            const incoming = data.aircrafts || [];
            // Smooth correction blend against previous client-extrapolated positions
            const prevById = new Map(aircraftsRef.current.map(a => [a.id, a]));
            aircraftsRef.current = incoming.map(a => {
                const prev = prevById.get(a.id);
                if (prev && a.state !== 'PARKED' && Math.hypot(a.x - prev.x, a.y - prev.y) < 3.5) {
                    return { ...a, x: prev.x + (a.x - prev.x) * 0.65, y: prev.y + (a.y - prev.y) * 0.65 };
                }
                return { ...a };
            });
            runwaysRef.current = data.runways || [];
            weatherRef.current = data.weather || null;
            conflictsRef.current = data.conflicts || [];
            pausedRef.current = Boolean(data.paused);
        };

        socket.on('gameState', handleFastState);
        return () => socket.off('gameState', handleFastState);
    }, []);

    // HiDPI ResizeObserver + cross-monitor DPI watcher
    useEffect(() => {
        const container = containerRef.current;
        const canvas = canvasRef.current;
        if (!container || !canvas) return;
        if (!staticCanvasRef.current) {
            staticCanvasRef.current = document.createElement('canvas');
        }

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
                staticKeyRef.current = '';
            }
        };

        updateSize();
        const observer = new ResizeObserver(updateSize);
        observer.observe(container);
        window.addEventListener('resize', updateSize);

        const dprMedia = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
        if (dprMedia.addEventListener) dprMedia.addEventListener('change', updateSize);

        return () => {
            observer.disconnect();
            window.removeEventListener('resize', updateSize);
            if (dprMedia.removeEventListener) dprMedia.removeEventListener('change', updateSize);
        };
    }, []);

    // Crisp 60 FPS Render Loop with cached static layer & conic sweep
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!staticCanvasRef.current) {
            staticCanvasRef.current = document.createElement('canvas');
        }

        let animationId;
        let lastTime = performance.now();

        const render = (time) => {
            const dt = Math.min(0.1, (time - lastTime) / 1000);
            lastTime = time;

            const dpr = window.devicePixelRatio || 1;
            const width = Math.max(1, Math.round(canvas.width / dpr));
            const height = Math.max(1, Math.round(canvas.height / dpr));
            const z = zoomRef.current;
            const pan = panRef.current;
            const centerX = width / 2 + pan.x;
            const centerY = height / 2 + pan.y;
            const scale = (Math.min(width, height) / 240) * z;
            viewportRef.current = { width, height, centerX, centerY, scale };

            // Rebuild cached offscreen static layer only when dimensions, DPI, zoom, or pan change
            const staticKey = `${width}x${height}@${dpr}:${z.toFixed(2)}:${Math.round(pan.x)},${Math.round(pan.y)}`;
            if (staticKeyRef.current !== staticKey) {
                renderStaticLayer(staticCanvasRef.current, width, height, dpr, centerX, centerY, scale);
                staticKeyRef.current = staticKey;
            }

            // Blit cached static radar background in 1 GPU call
            ctx.drawImage(staticCanvasRef.current, 0, 0, width, height);

            const isPaused = pausedRef.current;
            const curSelectedId = selectedIdRef.current;
            const mouse = mousePosRef.current;
            const wx = weatherRef.current;

            // Convective Weather / Storm Cells
            if (wx && wx.storms) {
                wx.storms.forEach(storm => {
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
                        colorCenter = 'rgba(239, 68, 68, 0.4)';
                        colorBorder = 'rgba(239, 68, 68, 0.6)';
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

            // Native conic-gradient radar sweep (1 smooth draw call with fallback)
            if (!isPaused) {
                sweepAngleRef.current = (sweepAngleRef.current + dt * 1.1) % (Math.PI * 2);
            }
            const sweepAngle = sweepAngleRef.current;
            ctx.save();
            ctx.translate(centerX, centerY);
            ctx.rotate(sweepAngle);
            if (typeof ctx.createConicGradient === 'function') {
                const conic = ctx.createConicGradient(-0.48, 0, 0);
                conic.addColorStop(0, 'rgba(16, 185, 129, 0)');
                conic.addColorStop(0.075, 'rgba(16, 185, 129, 0.16)');
                conic.addColorStop(0.0765, 'rgba(16, 185, 129, 0)');
                conic.addColorStop(1, 'rgba(16, 185, 129, 0)');
                ctx.fillStyle = conic;
                ctx.beginPath();
                ctx.moveTo(0, 0);
                ctx.arc(0, 0, 104 * scale, -0.48, 0);
                ctx.closePath();
                ctx.fill();
            } else {
                ctx.fillStyle = 'rgba(16, 185, 129, 0.08)';
                ctx.beginPath();
                ctx.moveTo(0, 0);
                ctx.arc(0, 0, 104 * scale, -0.35, 0);
                ctx.closePath();
                ctx.fill();
            }

            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(104 * scale, 0);
            ctx.strokeStyle = 'rgba(16, 185, 129, 0.5)';
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.restore();

            // Dynamic Runways 09L & 27R (with threshold piano keys & active light animations)
            const recRunway = wx?.recommendedRunway;
            runwaysRef.current.forEach(runway => {
                ctx.save();
                ctx.translate(centerX, centerY);

                const is09 = runway.id === '09L';
                const centerRy = is09 ? -5 * scale : 11 * scale;
                const halfH = 1.65 * scale;
                const ry = centerRy - halfH;

                if (runway.status === 'MAINTENANCE') {
                    ctx.fillStyle = 'rgba(180, 83, 9, 0.45)';
                    ctx.strokeStyle = '#f59e0b';
                } else if (runway.status === 'OCCUPIED') {
                    ctx.fillStyle = 'rgba(153, 27, 27, 0.72)';
                    ctx.strokeStyle = '#ef4444';
                } else {
                    ctx.fillStyle = 'rgba(51, 65, 85, 0.92)';
                    ctx.strokeStyle = recRunway === runway.id ? 'rgba(52, 211, 153, 0.55)' : 'rgba(100, 116, 139, 0.6)';
                }

                ctx.lineWidth = 1;
                ctx.fillRect(-12 * scale, ry, 24 * scale, halfH * 2);
                ctx.strokeRect(-12 * scale, ry, 24 * scale, halfH * 2);

                // Threshold piano-key markings on both ends
                ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
                for (let k = -1; k <= 1; k++) {
                    const ky = centerRy + k * (halfH * 0.55) - 0.5;
                    ctx.fillRect(-11.4 * scale, ky, 1.3 * scale, 1.1);
                    ctx.fillRect(10.1 * scale, ky, 1.3 * scale, 1.1);
                }

                // Centerline dashes
                ctx.strokeStyle = 'rgba(226, 232, 240, 0.48)';
                ctx.lineWidth = 1;
                ctx.setLineDash([2.5, 2.5]);
                ctx.beginPath();
                ctx.moveTo(-9.2 * scale, centerRy);
                ctx.lineTo(9.2 * scale, centerRy);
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

                // Active landing/takeoff light animations
                const occupantAc = runway.occupiedBy
                    ? aircraftsRef.current.find(a => a.id === runway.occupiedBy)
                    : null;
                if (occupantAc) {
                    const isLandingOps = occupantAc.state === 'LANDING' || occupantAc.status === 'ROLLOUT';
                    const isTakeoffOps = occupantAc.state === 'TAXI_OUT' || occupantAc.state === 'TAKEOFF';
                    const activeColor = isLandingOps ? '52, 211, 153' : '56, 189, 248';
                    const dir = is09 ? 1 : -1;

                    const activeIdx = Math.floor((time / 110) % 7);
                    for (let i = 0; i < 7; i++) {
                        const lx = (-10.5 + i * 3.5) * dir * scale;
                        const lit = i === activeIdx || i === (activeIdx + 6) % 7;
                        ctx.fillStyle = `rgba(${activeColor}, ${lit ? 0.95 : 0.25})`;
                        ctx.beginPath();
                        ctx.arc(lx, centerRy, lit ? 1.8 : 1.05, 0, Math.PI * 2);
                        ctx.fill();
                    }

                    if (occupantAc.state === 'LANDING') {
                        const rabbitIdx = Math.floor((time / 95) % 6);
                        for (let r = 0; r < 6; r++) {
                            const rx = (is09 ? -44 + r * 5.5 : 44 - r * 5.5) * scale;
                            const isLit = r === rabbitIdx;
                            ctx.fillStyle = `rgba(52, 211, 153, ${isLit ? 0.95 : 0.2})`;
                            ctx.beginPath();
                            ctx.arc(rx, centerRy, isLit ? 2.1 : 1.05, 0, Math.PI * 2);
                            ctx.fill();
                        }
                    } else if (isTakeoffOps && occupantAc.state === 'TAKEOFF') {
                        const pulseAlpha = 0.4 + 0.4 * Math.sin(time / 100);
                        ctx.strokeStyle = `rgba(56, 189, 248, ${pulseAlpha})`;
                        ctx.lineWidth = 1.5;
                        ctx.strokeRect(-12 * scale, ry, 24 * scale, halfH * 2);
                    }
                }

                // Threshold labels
                ctx.fillStyle = runway.status === 'MAINTENANCE' ? '#fbbf24' : runway.status === 'OCCUPIED' ? '#fca5a5' : recRunway === runway.id ? '#6ee7b7' : '#94a3b8';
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

            // Maintain history & detect touchdown smoke puff triggers
            const currentIds = new Set(aircraftsRef.current.map(a => a.id));
            for (const id of historyMap.current.keys()) {
                if (!currentIds.has(id)) historyMap.current.delete(id);
            }
            for (const id of prevStatusesRef.current.keys()) {
                if (!currentIds.has(id)) prevStatusesRef.current.delete(id);
            }

            // Wind-corrected client-side extrapolation
            if (!isPaused) {
                let windX = 0;
                let windY = 0;
                if (wx) {
                    const wrad = headingToRadians(wx.windHeading);
                    windX = Math.cos(wrad) * (wx.windSpeed / 100);
                    windY = Math.sin(wrad) * (wx.windSpeed / 100);
                }

                aircraftsRef.current.forEach(ac => {
                    if (ac.state === 'FINISHED' || ac.state === 'PARKED') return;
                    if (['AIRBORNE', 'LANDING', 'TAKEOFF', 'TAXIING', 'TAXI_OUT'].includes(ac.state)) {
                        const moveSpeed = (ac.speed / 100) * 2;
                        const rad = headingToRadians(ac.heading);
                        ac.x += Math.cos(rad) * moveSpeed * dt;
                        ac.y += Math.sin(rad) * moveSpeed * dt;
                        if (ac.state === 'AIRBORNE' || ac.state === 'LANDING') {
                            const dScale = ac.state === 'LANDING' && ac.landingPhase === 'FINAL' ? 0.15 : 1;
                            ac.x += windX * dScale * dt;
                            ac.y += windY * dScale * dt;
                        }
                    }

                    const prevStatus = prevStatusesRef.current.get(ac.id);
                    if (ac.status === 'ROLLOUT' && prevStatus !== 'ROLLOUT') {
                        for (let p = 0; p < 3; p++) {
                            smokePuffsRef.current.push({
                                x: ac.x + (Math.random() - 0.5) * 1.4,
                                y: ac.y + (Math.random() - 0.5) * 1.4,
                                age: 0,
                                maxAge: 1.4 + Math.random() * 0.5
                            });
                        }
                    }
                    prevStatusesRef.current.set(ac.id, ac.status);
                });
            }

            // Render fading touchdown smoke puffs
            for (let i = smokePuffsRef.current.length - 1; i >= 0; i--) {
                const puff = smokePuffsRef.current[i];
                if (!isPaused) puff.age += dt;
                if (puff.age >= puff.maxAge) {
                    smokePuffsRef.current.splice(i, 1);
                    continue;
                }
                const t = puff.age / puff.maxAge;
                const px = centerX + puff.x * scale;
                const py = centerY + puff.y * scale;
                ctx.fillStyle = `rgba(226, 232, 240, ${(1 - t) * 0.42})`;
                ctx.beginPath();
                ctx.arc(px, py, 2.2 + t * 7.5, 0, Math.PI * 2);
                ctx.fill();
            }

            // TCAS Conflict Lines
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
                const label = `${c.type}${c.wake ? '•W' : ''} ${(c.dist / 2).toFixed(1)}nm`;
                ctx.fillStyle = isRA ? 'rgba(127, 29, 29, 0.85)' : 'rgba(113, 63, 18, 0.85)';
                ctx.fillRect(mx - 28, my - 20, 56, 13);
                ctx.fillStyle = isRA ? '#fecaca' : '#fef08a';
                ctx.font = 'bold 8px "Space Mono", monospace';
                ctx.textAlign = 'center';
                ctx.fillText(label, mx, my - 10.5);
                ctx.restore();
            });

            // Hover / Touch-Peek Selection (zoom-aware hit radius, single closest target)
            const nextHitBoxes = [];
            let hoveredId = null;
            let closestHoverDist = Math.max(14, Math.min(22, 16 * Math.sqrt(z)));
            const labelItems = [];
            const strobeOn = Math.sin(time / 140) > 0.65;

            if (mouse) {
                aircraftsRef.current.forEach(ac => {
                    if (ac.state === 'FINISHED') return;
                    const ax = centerX + ac.x * scale;
                    const ay = centerY + ac.y * scale;
                    const d = Math.hypot(mouse.x - ax, mouse.y - ay);
                    if (d < closestHoverDist) {
                        closestHoverDist = d;
                        hoveredId = ac.id;
                    }
                });
            }

            const peekId = hoveredId || touchPeekIdRef.current;

            aircraftsRef.current.forEach(ac => {
                if (ac.state === 'FINISHED') return;

                const x = centerX + ac.x * scale;
                const y = centerY + ac.y * scale;
                const isSelected = ac.id === curSelectedId;
                const isLabelVisible = ac.id === peekId;

                // Track history dots
                if (!historyMap.current.has(ac.id)) historyMap.current.set(ac.id, []);
                const history = historyMap.current.get(ac.id);
                const now = Date.now();
                if (!isPaused && ac.state !== 'PARKED' && (history.length === 0 || now - history[history.length - 1].time > 800)) {
                    history.push({ x: ac.x, y: ac.y, time: now });
                    if (history.length > 5) history.shift();
                }

                const conflict = conflictsRef.current.find(c => c.a1 === ac.id || c.a2 === ac.id);
                let color;
                if (ac.emergency || (conflict && conflict.type === 'RA')) color = '#ef4444';
                else if (conflict && conflict.type === 'TA') color = '#eab308';
                else if (ac.type === 'ARRIVAL') color = '#34d399';
                else color = '#60a5fa';

                // Sweep-hit beacon intensification (briefly brightens when rotating sweep crosses plane angle)
                const acAngle = (Math.atan2(y - centerY, x - centerX) + Math.PI * 2) % (Math.PI * 2);
                const angDelta = angleDiffAbs(sweepAngle, acAngle);
                const sweepBoost = angDelta < 0.35 ? 1 - angDelta / 0.35 : 0;

                // Approach route or selected target heading preview
                if (ac.state === 'LANDING' && ac.targetX !== null) {
                    ctx.save();
                    ctx.strokeStyle = isSelected ? 'rgba(56, 189, 248, 0.72)' : 'rgba(52, 211, 153, 0.28)';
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

                // Track history dots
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

                // Emergency / RA expanding halo ring
                if (ac.emergency || (conflict && conflict.type === 'RA')) {
                    const eR = 9 + ((time / 45) % 12);
                    ctx.save();
                    ctx.strokeStyle = `rgba(239, 68, 68, ${(1 - (eR - 9) / 12) * 0.65})`;
                    ctx.lineWidth = 1.2;
                    ctx.beginPath();
                    ctx.arc(x, y, eR, 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.restore();
                }

                // Taxi nose light beam
                if (ac.state === 'TAXI_OUT' || (ac.state === 'TAXIING' && ac.status !== 'ROLLOUT')) {
                    ctx.save();
                    ctx.translate(x, y);
                    ctx.rotate(ac.heading * (Math.PI / 180));
                    const taxiGrad = ctx.createLinearGradient(0, -4, 0, -18);
                    taxiGrad.addColorStop(0, 'rgba(251, 191, 36, 0.55)');
                    taxiGrad.addColorStop(1, 'rgba(251, 191, 36, 0)');
                    ctx.fillStyle = taxiGrad;
                    ctx.beginPath();
                    ctx.moveTo(0, -4);
                    ctx.lineTo(-4.5, -18);
                    ctx.lineTo(4.5, -18);
                    ctx.closePath();
                    ctx.fill();
                    ctx.restore();
                }

                // Takeoff thrust trail
                if (ac.state === 'TAKEOFF') {
                    ctx.save();
                    ctx.translate(x, y);
                    ctx.rotate(ac.heading * (Math.PI / 180));
                    const thrustLen = 10 + Math.min(18, (ac.speed / 250) * 18);
                    const thrustGrad = ctx.createLinearGradient(0, 5, 0, 5 + thrustLen);
                    thrustGrad.addColorStop(0, 'rgba(56, 189, 248, 0.85)');
                    thrustGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
                    ctx.strokeStyle = thrustGrad;
                    ctx.lineWidth = 2.4;
                    ctx.beginPath();
                    ctx.moveTo(0, 6);
                    ctx.lineTo(0, 6 + thrustLen);
                    ctx.stroke();
                    ctx.restore();
                }

                // Touchdown rollout ripple
                if (ac.status === 'ROLLOUT') {
                    const pulseR = 6 + ((time / 35) % 10);
                    ctx.save();
                    ctx.strokeStyle = 'rgba(52, 211, 153, 0.5)';
                    ctx.lineWidth = 1.1;
                    ctx.beginPath();
                    ctx.arc(x, y, pulseR, 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.restore();
                }

                // Selection / Hover Ring
                if (isSelected || isLabelVisible) {
                    ctx.save();
                    ctx.translate(x, y);
                    ctx.strokeStyle = isSelected ? '#38bdf8' : 'rgba(226, 232, 240, 0.72)';
                    ctx.lineWidth = isSelected ? 1.5 : 1;
                    const ringR = isSelected ? 11 + Math.sin(time / 200) * 1.2 : 10;
                    ctx.beginPath();
                    ctx.arc(0, 0, ringR, 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.restore();
                }

                // Jet icon with altitude shadow & sweep-hit brightness
                const altRatio = Math.max(0, Math.min(1, ac.altitude / 30000));
                const iconScale = ac.state === 'PARKED' ? 0.65 : 0.8 + altRatio * 0.4;
                const isMovingAir = ['AIRBORNE', 'LANDING', 'TAKEOFF'].includes(ac.state);
                drawJetIcon(ctx, x, y, ac.heading, iconScale, color, isMovingAir, strobeOn, ac.altitude, sweepBoost);

                // Velocity leader
                if (isMovingAir && ac.speed > 40) {
                    ctx.save();
                    ctx.translate(x, y);
                    ctx.strokeStyle = color;
                    ctx.lineWidth = 1;
                    ctx.globalAlpha = 0.48 + sweepBoost * 0.25;
                    ctx.beginPath();
                    ctx.moveTo(0, 0);
                    const rad = headingToRadians(ac.heading);
                    const trendLen = (ac.speed / 100) * 2 * 4.5 * scale;
                    ctx.lineTo(Math.cos(rad) * trendLen, Math.sin(rad) * trendLen);
                    ctx.stroke();
                    ctx.restore();
                }

                nextHitBoxes.push({ id: ac.id, x, y, lblX: x, lblY: y, boxW: 0, boxH: 0 });

                // Strictly hover-only on desktop (stationary offset, zero jumping); touch tap-to-peek on mobile
                if (isLabelVisible) {
                    labelItems.push({ ac, x, y, color, isSelected });
                }
            });

            // Stationary Hover Tag
            labelItems.forEach(({ ac, x, y, color, isSelected }) => {
                const boxW = 104;
                const boxH = 52;
                const lblX = Math.max(10, Math.min(width - boxW - 10, x + 14));
                const lblY = Math.max(46, Math.min(height - boxH - 46, y - 28));

                const attach = closestPointOnRect(x, y, lblX, lblY, boxW, boxH);
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.lineTo(attach.x, attach.y);
                ctx.strokeStyle = isSelected ? '#38bdf8' : color;
                ctx.lineWidth = 1.1;
                ctx.globalAlpha = 0.85;
                ctx.stroke();
                ctx.globalAlpha = 1.0;

                ctx.fillStyle = 'rgba(7, 13, 24, 0.92)';
                ctx.fillRect(lblX, lblY, boxW, boxH);
                ctx.strokeStyle = isSelected ? '#38bdf8' : color;
                ctx.lineWidth = isSelected ? 1.3 : 1;
                ctx.strokeRect(lblX, lblY, boxW, boxH);

                // Line 1: Callsign & Wake/Type
                ctx.fillStyle = color;
                ctx.font = 'bold 10px "Space Mono", monospace';
                ctx.fillText(ac.callsign, lblX + 5, lblY + 12);
                ctx.fillStyle = '#94a3b8';
                ctx.font = '9px "Space Mono", monospace';
                ctx.fillText(`${ac.type.charAt(0)}/${ac.wakeCategory || 'M'}`, lblX + 70, lblY + 12);

                // Line 2: Altitude + climb/descent trend arrow & Speed
                let trend = '';
                if (ac.state === 'LANDING' && ac.altitude > 100) trend = '▼';
                else if (ac.state === 'TAKEOFF' && ac.speed > 150) trend = '▲';
                else if (ac.state === 'AIRBORNE' && ac.targetAltitude !== null) {
                    if (ac.targetAltitude - ac.altitude > 100) trend = '▲';
                    else if (ac.altitude - ac.targetAltitude > 100) trend = '▼';
                }
                const altText = ac.altitude >= 10000
                    ? `FL${Math.round(ac.altitude / 100).toString().padStart(3, '0')}${trend}`
                    : `${Math.round(ac.altitude).toString().padStart(4, '0')}${trend}`;
                ctx.fillStyle = '#e2e8f0';
                ctx.fillText(altText, lblX + 5, lblY + 24);
                ctx.fillText(`${Math.floor(ac.speed).toString().padStart(3, '0')}kt`, lblX + 64, lblY + 24);

                // Line 3: Squawk & Fuel (unified LOW/CRITICAL thresholds)
                ctx.fillStyle = ac.squawk === '7700' ? '#ef4444' : '#94a3b8';
                ctx.fillText(`[${ac.squawk}]`, lblX + 5, lblY + 36);
                ctx.fillStyle = ac.fuel < CRITICAL_FUEL_SEC ? '#ef4444' : ac.fuel < LOW_FUEL_SEC ? '#fbbf24' : '#64748b';
                ctx.fillText(`F${Math.floor(ac.fuel)}s`, lblX + 64, lblY + 36);

                // Line 4: Route & Phase
                ctx.fillStyle = '#64748b';
                ctx.font = '8px "Space Mono", monospace';
                ctx.fillText(`${ac.origin || '---'}→${ac.dest || '---'} • ${ac.status || ac.state}`, lblX + 5, lblY + 47);
            });

            hitBoxesRef.current = nextHitBoxes;
            hoveredIdRef.current = hoveredId;

            // Vector Preview Line when Vector Mode is active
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
                    ctx.lineWidth = 1.2;
                    ctx.setLineDash([5, 4]);
                    ctx.beginPath();
                    ctx.moveTo(sx, sy);
                    ctx.lineTo(mouse.x, mouse.y);
                    ctx.stroke();
                    ctx.setLineDash([]);

                    ctx.fillStyle = 'rgba(7, 13, 24, 0.92)';
                    ctx.fillRect(mouse.x + 10, mouse.y - 22, 88, 18);
                    ctx.strokeStyle = '#38bdf8';
                    ctx.strokeRect(mouse.x + 10, mouse.y - 22, 88, 18);
                    ctx.fillStyle = '#38bdf8';
                    ctx.font = 'bold 10px "Space Mono", monospace';
                    ctx.fillText(`${bearing.toString().padStart(3, '0')}° • ${nm}nm`, mouse.x + 14, mouse.y - 9);
                    ctx.restore();
                }
            }

            if (dragRef.current.active && dragRef.current.moved) {
                canvas.style.cursor = 'grabbing';
            } else if (vectorModeRef.current && curSelectedId) {
                canvas.style.cursor = 'crosshair';
            } else if (hoveredId) {
                canvas.style.cursor = 'pointer';
            } else {
                canvas.style.cursor = 'crosshair';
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
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    const handlePointerDown = (e) => {
        if (e.button !== 0 || vectorModeRef.current) return;
        dragRef.current = {
            active: true,
            startX: e.clientX,
            startY: e.clientY,
            origPanX: panRef.current.x,
            origPanY: panRef.current.y,
            moved: false
        };
    };

    const handlePointerMove = (e) => {
        mousePosRef.current = getCanvasCoords(e);
        if (dragRef.current.active && zoomRef.current > 1) {
            const dx = e.clientX - dragRef.current.startX;
            const dy = e.clientY - dragRef.current.startY;
            if (Math.hypot(dx, dy) > 4) {
                dragRef.current.moved = true;
                const maxPan = 140 * (zoomRef.current - 0.85);
                const nextX = Math.max(-maxPan, Math.min(maxPan, dragRef.current.origPanX + dx));
                const nextY = Math.max(-maxPan, Math.min(maxPan, dragRef.current.origPanY + dy));
                panRef.current = { x: nextX, y: nextY };
                if (!isPanned && (nextX !== 0 || nextY !== 0)) setIsPanned(true);
            }
        }
    };

    const handlePointerUp = (e) => {
        const wasDragged = dragRef.current.moved;
        dragRef.current.active = false;
        dragRef.current.moved = false;
        if (wasDragged) return;

        const pos = getCanvasCoords(e);
        if (!pos) return;

        const hitRadius = Math.max(14, Math.min(22, 16 * Math.sqrt(zoomRef.current)));
        const hit = [...hitBoxesRef.current].reverse().find(b => Math.hypot(pos.x - b.x, pos.y - b.y) <= hitRadius);

        if (hit) {
            sound.playClick();
            if (e.pointerType === 'touch') {
                touchPeekIdRef.current = touchPeekIdRef.current === hit.id ? null : hit.id;
            }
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
            if (vectorModeRef.current) setVectorForId(null);
            return;
        }

        touchPeekIdRef.current = null;
        if (selectedIdRef.current) {
            onSelectAircraft?.(null);
        }
    };

    const handlePointerLeave = () => {
        mousePosRef.current = null;
        hoveredIdRef.current = null;
        dragRef.current.active = false;
        dragRef.current.moved = false;
    };

    const handleWheel = (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.15 : -0.15;
        setZoom(z => Math.max(0.75, Math.min(2, +(z + delta).toFixed(2))));
    };

    const handleResetView = () => {
        setZoom(1);
        panRef.current = { x: 0, y: 0 };
        setIsPanned(false);
    };

    return (
        <div ref={containerRef} className="relative w-full h-full min-h-0 bg-[#070d18] rounded-xl overflow-hidden shadow-2xl border border-slate-800 select-none touch-none">
            {/* Minimal Top-Right Zoom & Vector Control */}
            <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
                {canVector && (
                    <button
                        onClick={() => {
                            sound.playClick();
                            setVectorForId(prev => prev === selectedAircraftId ? null : selectedAircraftId);
                        }}
                        aria-label="Toggle heading vector mode"
                        title="Click anywhere on scope to vector selected aircraft (or Shift+Click)"
                        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[11px] font-mono font-bold border transition-all ${
                            isVectorActive
                                ? 'bg-sky-500/20 text-sky-300 border-sky-400'
                                : 'bg-slate-950/85 text-slate-300 border-slate-700/70 hover:border-sky-500/60 hover:text-sky-300'
                        }`}
                    >
                        <Navigation size={12} />
                        {isVectorActive ? 'CLICK SCOPE' : 'VECTOR'}
                    </button>
                )}

                <div className="flex items-center bg-slate-950/85 backdrop-blur rounded border border-slate-700/70 p-0.5">
                    <button
                        onClick={() => setZoom(z => Math.max(0.75, +(z - 0.15).toFixed(2)))}
                        aria-label="Zoom out"
                        title="Zoom Out (Wheel)"
                        className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 rounded transition-colors"
                    >
                        <ZoomOut size={13} />
                    </button>
                    <span className="text-[10px] font-mono text-slate-300 px-1.5 min-w-[36px] text-center">
                        {Math.round(zoom * 100)}%
                    </span>
                    <button
                        onClick={() => setZoom(z => Math.min(2, +(z + 0.15).toFixed(2)))}
                        aria-label="Zoom in"
                        title="Zoom In (Wheel)"
                        className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 rounded transition-colors"
                    >
                        <ZoomIn size={13} />
                    </button>
                    {(zoom !== 1 || isPanned) && (
                        <button
                            onClick={handleResetView}
                            aria-label="Reset radar zoom and pan"
                            title="Reset View (Double-Click)"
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
                <div className="absolute bottom-3 right-3 z-10 flex flex-col items-end gap-1 bg-slate-950/85 backdrop-blur px-3 py-2 rounded border border-slate-700/60 shadow-lg pointer-events-none">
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
                role="img"
                aria-label="Interactive air traffic control radar scope"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={handlePointerLeave}
                onWheel={handleWheel}
                onDoubleClick={handleResetView}
                className="absolute inset-0 w-full h-full block"
            />
        </div>
    );
};

export default RadarView;
