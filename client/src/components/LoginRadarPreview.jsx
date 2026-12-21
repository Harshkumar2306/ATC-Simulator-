import React, { useEffect, useRef } from 'react';

const JET_PATH = new Path2D(
    'M 0 -9.5 C 1.2 -9.5 1.8 -7.8 1.8 -5.5 L 1.8 -2 L 8.8 2.4 L 8.8 4.1 L 1.8 1.8 L 1.8 5.8 L 4.4 7.7 L 4.4 9 L 0 7.6 L -4.4 9 L -4.4 7.7 L -1.8 5.8 L -1.8 1.8 L -8.8 4.1 L -8.8 2.4 L -1.8 -2 L -1.8 -5.5 C -1.8 -7.8 -1.2 -9.5 0 -9.5 Z'
);

const normAngle = (a) => {
    let r = a % (Math.PI * 2);
    if (r < 0) r += Math.PI * 2;
    return r;
};

// Deterministic ambient scenario: arrivals, departures, and holding jets
function createFleet() {
    return [
        { id: 'AI101', alt: 'FL042', spd: '160', role: 'ARR', color: '#34d399', orbitR: 0.56, angle: 0.35, speed: 0.19, dir: 1, trail: [], hitAlpha: 0 },
        { id: 'EK504', alt: 'FL180', spd: '250', role: 'HLD', color: '#34d399', orbitR: 0.78, angle: 2.35, speed: 0.14, dir: -1, trail: [], hitAlpha: 0 },
        { id: 'SQ408', alt: 'FL095', spd: '210', role: 'HLD', color: '#38bdf8', orbitR: 0.68, angle: 4.1, speed: 0.17, dir: 1, trail: [], hitAlpha: 0 },
        { id: 'BA138', alt: 'FL120', spd: '240', role: 'DEP', color: '#38bdf8', orbitR: 0.84, angle: 5.5, speed: 0.15, dir: 1, trail: [], hitAlpha: 0 },
        { id: 'LH760', alt: '018', spd: '138', role: 'ILS', color: '#fbbf24', progress: 0.18, trail: [], hitAlpha: 0 },
        { id: 'QF009', alt: '004', spd: '155', role: 'TKO', color: '#60a5fa', progress: 0.62, trail: [], hitAlpha: 0 }
    ];
}

const LoginRadarPreview = () => {
    const canvasRef = useRef(null);
    const pointerRef = useRef({ x: -999, y: -999 });

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const SIZE = 320;
        canvas.width = SIZE * dpr;
        canvas.height = SIZE * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const cx = SIZE / 2;
        const cy = SIZE / 2;
        const R = SIZE * 0.43;

        const fleet = createFleet();
        let sweep = -Math.PI / 2;
        let lastTs = performance.now();
        let trailAccum = 0;
        let rafId = 0;

        // Precompute jet screen position & heading for this frame
        const updateAndLocate = (ac, dt, recordTrail) => {
            let x = cx;
            let y = cy;
            let hdg = 0; // radians, 0 = right, canvas coords

            if (ac.role === 'ILS') {
                ac.progress = (ac.progress + dt * 0.085) % 1;
                const p = ac.progress;
                // Inbound from west (-R) lining up onto 09L (y = cy - 9)
                x = cx - R * (1.05 - p * 1.05);
                y = cy - 9;
                hdg = 0;
            } else if (ac.role === 'TKO') {
                ac.progress = (ac.progress + dt * 0.11) % 1;
                const p = ac.progress;
                // Roll & climb out east off 27R (y = cy + 9)
                x = cx - 22 + p * (R * 1.15);
                y = cy + 9 - Math.pow(Math.max(0, p - 0.32), 1.55) * 95;
                hdg = Math.atan2(-(p > 0.32 ? 1.55 * Math.pow(p - 0.32, 0.55) * 95 : 0), R * 1.15);
            } else {
                ac.angle = normAngle(ac.angle + dt * ac.speed * ac.dir);
                const rx = R * ac.orbitR;
                const ry = R * ac.orbitR * 0.88;
                x = cx + Math.cos(ac.angle) * rx;
                y = cy + Math.sin(ac.angle) * ry;
                const dx = -Math.sin(ac.angle) * rx * ac.dir;
                const dy = Math.cos(ac.angle) * ry * ac.dir;
                hdg = Math.atan2(dy, dx);
            }

            ac.x = x;
            ac.y = y;
            ac.hdg = hdg;

            if (recordTrail) {
                ac.trail.push({ x, y });
                if (ac.trail.length > 7) ac.trail.shift();
            }

            // Detect sweep beam pass for realistic phosphor glow flare
            const jetAng = normAngle(Math.atan2(y - cy, x - cx));
            const diff = normAngle(sweep - jetAng);
            if (diff < 0.14) {
                ac.hitAlpha = 1;
            } else {
                ac.hitAlpha = Math.max(0, ac.hitAlpha - dt * 0.36);
            }
        };

        const render = (ts) => {
            const dt = Math.min(0.05, (ts - lastTs) / 1000);
            lastTs = ts;
            sweep = normAngle(sweep + dt * 1.05);
            trailAccum += dt;
            const recordTrail = trailAccum > 0.24;
            if (recordTrail) trailAccum = 0;

            ctx.clearRect(0, 0, SIZE, SIZE);

            // Clip everything cleanly to the circular CRT bezel
            ctx.save();
            ctx.beginPath();
            ctx.arc(cx, cy, R + 2, 0, Math.PI * 2);
            ctx.clip();

            // Deep phosphor scope backdrop
            const bgGrad = ctx.createRadialGradient(cx, cy, 8, cx, cy, R + 4);
            bgGrad.addColorStop(0, '#0a1626');
            bgGrad.addColorStop(0.7, '#070f1c');
            bgGrad.addColorStop(1, '#040912');
            ctx.fillStyle = bgGrad;
            ctx.fillRect(0, 0, SIZE, SIZE);

            // Concentric range rings
            ctx.lineWidth = 1;
            [0.33, 0.66, 1].forEach((f, idx) => {
                ctx.beginPath();
                ctx.setLineDash(idx === 1 ? [3, 5] : []);
                ctx.strokeStyle = idx === 2 ? 'rgba(52, 211, 153, 0.28)' : 'rgba(52, 211, 153, 0.12)';
                ctx.arc(cx, cy, R * f, 0, Math.PI * 2);
                ctx.stroke();
            });
            ctx.setLineDash([]);

            // Subtle crosshairs
            ctx.beginPath();
            ctx.strokeStyle = 'rgba(52, 211, 153, 0.1)';
            ctx.moveTo(cx - R, cy);
            ctx.lineTo(cx + R, cy);
            ctx.moveTo(cx, cy - R);
            ctx.lineTo(cx, cy + R);
            ctx.stroke();

            // Dashed ILS localizer guide for 09L
            ctx.beginPath();
            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = 'rgba(251, 191, 36, 0.28)';
            ctx.moveTo(cx - R * 0.96, cy - 9);
            ctx.lineTo(cx - 24, cy - 9);
            ctx.stroke();
            ctx.setLineDash([]);

            // Rotating phosphor sweep sector
            if (typeof ctx.createConicGradient === 'function') {
                const cone = ctx.createConicGradient(sweep - 1.15, cx, cy);
                cone.addColorStop(0, 'rgba(16, 185, 129, 0)');
                cone.addColorStop(0.14, 'rgba(16, 185, 129, 0.08)');
                cone.addColorStop(0.183, 'rgba(52, 211, 153, 0.34)');
                cone.addColorStop(0.185, 'rgba(16, 185, 129, 0)');
                ctx.fillStyle = cone;
                ctx.beginPath();
                ctx.arc(cx, cy, R, 0, Math.PI * 2);
                ctx.fill();
            }

            // Crisp leading sweep line
            ctx.beginPath();
            ctx.strokeStyle = 'rgba(110, 231, 183, 0.85)';
            ctx.lineWidth = 1.5;
            ctx.moveTo(cx, cy);
            ctx.lineTo(cx + Math.cos(sweep) * R, cy + Math.sin(sweep) * R);
            ctx.stroke();

            // Parallel Runways 09L & 27R
            const drawRunway = (ry, label, isLeft) => {
                ctx.fillStyle = '#1e293b';
                ctx.fillRect(cx - 24, ry - 3, 48, 6);
                ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
                ctx.lineWidth = 0.8;
                ctx.strokeRect(cx - 24, ry - 3, 48, 6);

                ctx.beginPath();
                ctx.setLineDash([3, 3]);
                ctx.strokeStyle = 'rgba(226, 232, 240, 0.65)';
                ctx.moveTo(cx - 20, ry);
                ctx.lineTo(cx + 20, ry);
                ctx.stroke();
                ctx.setLineDash([]);

                ctx.font = 'bold 7.5px ui-monospace, SFMono-Regular, monospace';
                ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
                ctx.textBaseline = 'middle';
                ctx.textAlign = isLeft ? 'right' : 'left';
                ctx.fillText(label, isLeft ? cx - 28 : cx + 28, ry);
            };
            drawRunway(cy - 9, '09L', true);
            drawRunway(cy + 9, '27R', false);

            // Animated approach rabbit strobes on 09L
            const strobeIdx = Math.floor((ts / 180) % 5);
            for (let i = 0; i < 5; i++) {
                const sx = cx - 72 + i * 9;
                ctx.beginPath();
                ctx.fillStyle = i === strobeIdx ? 'rgba(253, 224, 71, 0.95)' : 'rgba(251, 191, 36, 0.22)';
                ctx.arc(sx, cy - 9, i === strobeIdx ? 1.8 : 1.1, 0, Math.PI * 2);
                ctx.fill();
            }

            // Range labels
            ctx.font = '8px ui-monospace, SFMono-Regular, monospace';
            ctx.fillStyle = 'rgba(100, 116, 139, 0.75)';
            ctx.textAlign = 'center';
            ctx.fillText('10nm', cx + R * 0.33, cy - 7);
            ctx.fillText('20nm', cx + R * 0.66, cy - 7);

            // Update & draw aircraft fleet
            let hovered = null;
            const px = pointerRef.current.x;
            const py = pointerRef.current.y;

            fleet.forEach((ac) => {
                updateAndLocate(ac, dt, recordTrail);
                const dist = Math.hypot(px - ac.x, py - ac.y);
                if (dist < 18 && (!hovered || dist < hovered.dist)) {
                    hovered = { ac, dist };
                }

                // Breadcrumb trail dots
                ac.trail.forEach((pt, idx) => {
                    const a = ((idx + 1) / (ac.trail.length + 1)) * 0.36;
                    ctx.beginPath();
                    ctx.fillStyle = ac.color;
                    ctx.globalAlpha = a;
                    ctx.arc(pt.x, pt.y, 1.35, 0, Math.PI * 2);
                    ctx.fill();
                });
                ctx.globalAlpha = 1;

                // Subtle phosphor ring flare on sweep pass
                if (ac.hitAlpha > 0.08) {
                    ctx.beginPath();
                    ctx.strokeStyle = ac.color;
                    ctx.globalAlpha = ac.hitAlpha * 0.45;
                    ctx.lineWidth = 1.2;
                    ctx.arc(ac.x, ac.y, 8 + (1 - ac.hitAlpha) * 10, 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.globalAlpha = 1;
                }

                // Short heading vector line
                ctx.beginPath();
                ctx.strokeStyle = ac.color;
                ctx.globalAlpha = 0.55;
                ctx.lineWidth = 1;
                ctx.moveTo(ac.x, ac.y);
                ctx.lineTo(ac.x + Math.cos(ac.hdg) * 16, ac.y + Math.sin(ac.hdg) * 16);
                ctx.stroke();
                ctx.globalAlpha = 1;

                // Jet silhouette rotated cleanly to heading
                ctx.save();
                ctx.translate(ac.x, ac.y);
                ctx.rotate(ac.hdg + Math.PI / 2);
                ctx.scale(0.86, 0.86);
                ctx.fillStyle = ac.color;
                ctx.shadowColor = ac.color;
                ctx.shadowBlur = ac.hitAlpha > 0.25 ? 10 : 4;
                ctx.fill(JET_PATH);
                ctx.restore();

                // Tiny phosphor data tag that softly fades in when the sweep hits the jet
                const tagAlpha = hovered?.ac === ac ? 1 : ac.hitAlpha * 0.85;
                if (tagAlpha > 0.18) {
                    ctx.save();
                    ctx.globalAlpha = tagAlpha;
                    const tx = ac.x > cx + 20 ? ac.x - 52 : ac.x + 11;
                    const ty = ac.y < cy - R * 0.5 ? ac.y + 12 : ac.y - 11;
                    ctx.fillStyle = 'rgba(7, 15, 28, 0.86)';
                    ctx.strokeStyle = 'rgba(52, 211, 153, 0.35)';
                    ctx.lineWidth = 0.8;
                    ctx.fillRect(tx - 2, ty - 8, 46, 20);
                    ctx.strokeRect(tx - 2, ty - 8, 46, 20);

                    ctx.font = 'bold 8px ui-monospace, SFMono-Regular, monospace';
                    ctx.fillStyle = ac.color;
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'top';
                    ctx.fillText(ac.id, tx + 1, ty - 6);
                    ctx.font = '7px ui-monospace, SFMono-Regular, monospace';
                    ctx.fillStyle = 'rgba(203, 213, 225, 0.88)';
                    ctx.fillText(`${ac.alt} ${ac.spd}k`, tx + 1, ty + 3);
                    ctx.restore();
                }
            });

            ctx.restore();

            // Outer compass bezel ring + degree ticks (unclipped)
            ctx.beginPath();
            ctx.strokeStyle = 'rgba(52, 211, 153, 0.32)';
            ctx.lineWidth = 1.5;
            ctx.arc(cx, cy, R + 2, 0, Math.PI * 2);
            ctx.stroke();

            for (let deg = 0; deg < 360; deg += 15) {
                const rad = ((deg - 90) * Math.PI) / 180;
                const major = deg % 90 === 0;
                const inner = R + 2;
                const outer = R + (major ? 9 : 5.5);
                ctx.beginPath();
                ctx.strokeStyle = major ? 'rgba(110, 231, 183, 0.7)' : 'rgba(52, 211, 153, 0.28)';
                ctx.lineWidth = major ? 1.4 : 0.9;
                ctx.moveTo(cx + Math.cos(rad) * inner, cy + Math.sin(rad) * inner);
                ctx.lineTo(cx + Math.cos(rad) * outer, cy + Math.sin(rad) * outer);
                ctx.stroke();

                if (major) {
                    ctx.font = 'bold 9px ui-monospace, SFMono-Regular, monospace';
                    ctx.fillStyle = 'rgba(110, 231, 183, 0.8)';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    const lx = cx + Math.cos(rad) * (R + 18);
                    const ly = cy + Math.sin(rad) * (R + 18);
                    ctx.fillText(deg === 0 ? '360' : String(deg).padStart(3, '0'), lx, ly);
                }
            }

            rafId = requestAnimationFrame(render);
        };

        rafId = requestAnimationFrame(render);
        return () => cancelAnimationFrame(rafId);
    }, []);

    const handleMove = (e) => {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        pointerRef.current = {
            x: ((e.clientX - rect.left) / rect.width) * 320,
            y: ((e.clientY - rect.top) / rect.height) * 320
        };
    };

    const handleLeave = () => {
        pointerRef.current = { x: -999, y: -999 };
    };

    return (
        <div className="relative flex flex-col items-center select-none">
            <canvas
                ref={canvasRef}
                onMouseMove={handleMove}
                onMouseLeave={handleLeave}
                aria-label="Animated radar scope preview"
                className="w-[290px] h-[290px] lg:w-[320px] lg:h-[320px] cursor-crosshair drop-shadow-[0_0_40px_rgba(16,185,129,0.16)]"
            />
            <div className="mt-2 flex items-center gap-3 text-[10px] font-mono uppercase tracking-[0.18em] text-slate-500">
                <span className="text-emerald-400/80">RWY 09L / 27R</span>
                <span className="text-slate-700">&bull;</span>
                <span>ILS CAT III</span>
                <span className="text-slate-700">&bull;</span>
                <span>118.70 MHz</span>
            </div>
        </div>
    );
};

export default LoginRadarPreview;
