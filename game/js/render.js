// render.js — everything Tumbleworks looks like: a dusk workshop sky, a
// blueprint grid, wood with grain, steel with rivets, beams that glow red
// as their strain climbs, dust and splinters when things break. Drawn fresh
// every frame from the world in physics.js; no image files anywhere.

import { WORLD_W, WORLD_H, GROUND_Y } from './physics.js';

const SKY_TOP = '#1d2b53';
const SKY_MID = '#7e57c2';
const SKY_LOW = '#ff9a5a';

let skyGrad = null;
let hillGrad = null;

function strainColor(strain, base) {
  // strain 0 -> base colour; strain near breaking -> hot red.
  const t = Math.min(1, Math.abs(strain) * 9);
  if (t <= 0.05) return base;
  const r = Math.round(255);
  const g = Math.round(140 * (1 - t) + 60);
  const b = Math.round(60 * (1 - t));
  return `rgb(${r},${g},${b})`;
}

export function drawWorld(ctx, world, view, ui) {
  const { scale, ox, oy } = view;
  ctx.save();
  // Screen shake.
  if (world.shake > 0.3) {
    ctx.translate((Math.random() - 0.5) * world.shake, (Math.random() - 0.5) * world.shake);
  }
  drawSky(ctx, world, view);
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);
  drawGrid(ctx);
  drawTarget(ctx, world);
  drawStatics(ctx, world);
  drawAnchors(ctx, world);
  drawSticks(ctx, world);
  drawPoints(ctx, world);
  drawParticles(ctx, world);
  drawGhost(ctx, world, ui);
  drawPopups(ctx, world);
  ctx.restore();
}

function drawSky(ctx, world, view) {
  const w = view.w, h = view.h;
  if (!skyGrad) {
    skyGrad = ctx.createLinearGradient(0, 0, 0, h);
    skyGrad.addColorStop(0, SKY_TOP);
    skyGrad.addColorStop(0.55, SKY_MID);
    skyGrad.addColorStop(1, SKY_LOW);
  }
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, h);
  // Sun, low and warm.
  const sx = w * 0.82, sy = h * 0.20;
  const glow = ctx.createRadialGradient(sx, sy, 10, sx, sy, 130);
  glow.addColorStop(0, 'rgba(255,214,130,0.95)');
  glow.addColorStop(0.25, 'rgba(255,170,90,0.55)');
  glow.addColorStop(1, 'rgba(255,150,80,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(sx - 140, sy - 140, 280, 280);
  ctx.fillStyle = '#ffd682';
  ctx.beginPath(); ctx.arc(sx, sy, 34, 0, Math.PI * 2); ctx.fill();
  // Drifting clouds.
  ctx.fillStyle = 'rgba(255,235,220,0.16)';
  for (let i = 0; i < 5; i++) {
    const cx = ((world.time * (6 + i * 2) + i * 340) % (w + 320)) - 160;
    const cy = 60 + i * 42;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 90, 20, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 55, cy + 8, 60, 16, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Far hills, two layers.
  ctx.fillStyle = '#3a2d5e';
  ctx.beginPath();
  ctx.moveTo(0, h * 0.78);
  for (let x = 0; x <= w; x += 40) ctx.lineTo(x, h * 0.78 - Math.sin(x * 0.004 + 1.2) * 46 - 20);
  ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#2a2145';
  ctx.beginPath();
  ctx.moveTo(0, h * 0.86);
  for (let x = 0; x <= w; x += 40) ctx.lineTo(x, h * 0.86 - Math.sin(x * 0.006 + 4.0) * 30 - 8);
  ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fill();
}

function drawGrid(ctx) {
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= WORLD_W; x += 40) { ctx.moveTo(x, 0); ctx.lineTo(x, WORLD_H); }
  for (let y = 0; y <= WORLD_H; y += 40) { ctx.moveTo(0, y); ctx.lineTo(WORLD_W, y); }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.13)';
  ctx.beginPath();
  for (let x = 0; x <= WORLD_W; x += 200) { ctx.moveTo(x, 0); ctx.lineTo(x, WORLD_H); }
  for (let y = 0; y <= WORLD_H; y += 200) { ctx.moveTo(0, y); ctx.lineTo(WORLD_W, y); }
  ctx.stroke();
}

function drawTarget(ctx, world) {
  const t = world.target;
  if (!t) return;
  ctx.save();
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.textAlign = 'center';
  if (t.kind === 'zone') {
    ctx.fillStyle = 'rgba(80,255,150,0.14)';
    ctx.strokeStyle = '#50ff96';
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 8]);
    ctx.fillRect(t.x1, t.y1, t.x2 - t.x1, t.y2 - t.y1);
    ctx.strokeRect(t.x1, t.y1, t.x2 - t.x1, t.y2 - t.y1);
    ctx.setLineDash([]);
    ctx.fillStyle = '#50ff96';
    ctx.fillText(t.label, (t.x1 + t.x2) / 2, t.y1 - 12);
  } else if (t.kind === 'line') {
    ctx.strokeStyle = '#ffd23c';
    ctx.lineWidth = 3;
    ctx.setLineDash([16, 10]);
    ctx.beginPath(); ctx.moveTo(60, t.y); ctx.lineTo(WORLD_W - 60, t.y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffd23c';
    ctx.fillText(t.label, WORLD_W / 2, t.y - 14);
  } else if (t.kind === 'flag') {
    ctx.strokeStyle = '#ffd23c';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(t.x, GROUND_Y); ctx.lineTo(t.x, GROUND_Y - 130); ctx.stroke();
    ctx.fillStyle = '#ffd23c';
    ctx.beginPath(); ctx.moveTo(t.x, GROUND_Y - 130); ctx.lineTo(t.x + 64, GROUND_Y - 108); ctx.lineTo(t.x, GROUND_Y - 86); ctx.closePath(); ctx.fill();
    ctx.fillText(t.label, t.x - 90, GROUND_Y - 150);
  } else if (t.kind === 'note') {
    ctx.fillStyle = '#ffd23c';
    ctx.fillText(t.label, WORLD_W / 2, 90);
  }
  ctx.restore();
}

function drawStatics(ctx, world) {
  // Ground: dark earth with a grassy top edge.
  ctx.fillStyle = '#241a33';
  ctx.fillRect(0, GROUND_Y, WORLD_W, WORLD_H - GROUND_Y);
  ctx.fillStyle = '#4caf6d';
  ctx.fillRect(0, GROUND_Y, WORLD_W, 10);
  ctx.fillStyle = '#3d8f57';
  ctx.fillRect(0, GROUND_Y + 10, WORLD_W, 5);
  // Dirt speckles.
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  for (let x = 20; x < WORLD_W; x += 53) {
    ctx.fillRect(x, GROUND_Y + 26 + ((x * 7) % 34), 5, 4);
  }
  for (const s of world.statics) {
    if (s.kind === 'ground') continue;
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
    const len = Math.hypot(dx, dy);
    const nx = -dy / len, ny = dx / len;
    ctx.save();
    ctx.strokeStyle = '#8a7a5a';
    ctx.lineWidth = s.half * 2;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke();
    ctx.strokeStyle = '#6d5f45';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(s.x1 + nx * s.half, s.y1 + ny * s.half);
    ctx.lineTo(s.x2 + nx * s.half, s.y2 + ny * s.half);
    ctx.stroke();
    ctx.restore();
  }
}

function drawAnchors(ctx, world) {
  for (const a of world.anchors) {
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.fillStyle = '#ff5a5a';
    ctx.strokeStyle = '#7a1f1f';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ffd23c';
    ctx.beginPath(); ctx.arc(0, 0, 4, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
}

function drawSticks(ctx, world) {
  for (const s of world.sticks) {
    if (s.dead) continue;
    const { a, b } = s;
    ctx.save();
    if (s.type === 'rope') {
      // Rope sags: a shallow curve between the joints.
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 + Math.hypot(b.x - a.x, b.y - a.y) * 0.06;
      ctx.strokeStyle = strainColor(s.strain, '#c9a86a');
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(mx, my, b.x, b.y); ctx.stroke();
    } else if (s.type === 'spring') {
      // Coil: a zigzag between the joints.
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len;
      const coils = Math.max(3, Math.round(len / 16));
      ctx.strokeStyle = strainColor(s.strain, '#e8e8f0');
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      for (let i = 1; i < coils; i++) {
        const t = i / coils;
        const off = (i % 2 === 0 ? 7 : -7);
        ctx.lineTo(a.x + dx * t + nx * off, a.y + dy * t + ny * off);
      }
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    } else {
      const base = s.material === 'steel' ? '#8b9bb5'
        : s.material === 'glass' ? 'rgba(190,232,255,0.85)'
        : '#b07a3f';
      const width = s.material === 'steel' ? 9 : s.material === 'glass' ? 7 : 11;
      ctx.strokeStyle = strainColor(s.strain, base);
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      if (s.material === 'wood') {
        ctx.strokeStyle = 'rgba(90,50,15,0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      if (s.material === 'steel') {
        ctx.fillStyle = '#5d6b84';
        ctx.beginPath(); ctx.arc(a.x, a.y, 3, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(b.x, b.y, 3, 0, Math.PI * 2); ctx.fill();
      }
      // Stress glow on the most strained beams.
      if (Math.abs(s.strain) > 0.045) {
        ctx.strokeStyle = `rgba(255,60,40,${Math.min(0.8, Math.abs(s.strain) * 6)})`;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
    }
    ctx.restore();
  }
}

function drawPoints(ctx, world) {
  for (const p of world.points) {
    if (p.dead) continue;
    ctx.save();
    ctx.translate(p.x, p.y);
    if (p.role === 'joint') {
      if (!p.fixed) {
        ctx.fillStyle = '#3a2b1c';
        ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffd23c';
        ctx.beginPath(); ctx.arc(0, 0, 3.5, 0, Math.PI * 2); ctx.fill();
      }
    } else if (p.role === 'wheel') {
      ctx.rotate(p.spin);
      ctx.fillStyle = '#23232e';
      ctx.beginPath(); ctx.arc(0, 0, p.r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ffd23c';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, p.r - 2, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#e8e8f0';
      ctx.lineWidth = 3;
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI) / 3;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * (p.r - 3), Math.sin(a) * (p.r - 3)); ctx.stroke();
      }
      ctx.fillStyle = '#ffd23c';
      ctx.beginPath(); ctx.arc(0, 0, 4, 0, Math.PI * 2); ctx.fill();
    } else if (p.role === 'ball') {
      const g = ctx.createRadialGradient(-5, -6, 2, 0, 0, p.r);
      g.addColorStop(0, '#c8d4e8');
      g.addColorStop(1, '#4a5a78');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, p.r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#2c3850';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (p.role === 'crate') {
      ctx.rotate(p.angle * 0.15);
      ctx.fillStyle = '#c98f4a';
      ctx.fillRect(-p.r, -p.r, p.r * 2, p.r * 2);
      ctx.strokeStyle = '#7a5220';
      ctx.lineWidth = 3;
      ctx.strokeRect(-p.r, -p.r, p.r * 2, p.r * 2);
      ctx.beginPath();
      ctx.moveTo(-p.r, -p.r); ctx.lineTo(p.r, p.r);
      ctx.moveTo(p.r, -p.r); ctx.lineTo(-p.r, p.r);
      ctx.stroke();
    } else if (p.role === 'balloon') {
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, p.r * 0.7); ctx.lineTo(0, p.r + 14); ctx.stroke();
      const g = ctx.createRadialGradient(-5, -7, 2, 0, 0, p.r + 4);
      g.addColorStop(0, '#ff8fb0');
      g.addColorStop(1, '#e83e6e');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(0, 0, p.r, p.r + 4, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#c22a55';
      ctx.beginPath(); ctx.moveTo(-4, p.r + 2); ctx.lineTo(4, p.r + 2); ctx.lineTo(0, p.r + 9); ctx.closePath(); ctx.fill();
    } else if (p.role === 'rocket') {
      ctx.rotate(p.angle + Math.PI / 2);
      ctx.fillStyle = '#e8e8f0';
      ctx.beginPath(); ctx.moveTo(0, -18); ctx.lineTo(9, 6); ctx.lineTo(6, 14); ctx.lineTo(-6, 14); ctx.lineTo(-9, 6); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ff5a3c';
      ctx.beginPath(); ctx.moveTo(-9, 6); ctx.lineTo(-15, 14); ctx.lineTo(-6, 12); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(9, 6); ctx.lineTo(15, 14); ctx.lineTo(6, 12); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#3aa0ff';
      ctx.beginPath(); ctx.arc(0, -4, 4, 0, Math.PI * 2); ctx.fill();
      if (p.fuel > 0 && world.input.ignite) {
        ctx.fillStyle = '#ffb03c';
        ctx.beginPath(); ctx.moveTo(-5, 14); ctx.lineTo(0, 14 + 16 + Math.random() * 14); ctx.lineTo(5, 14); ctx.closePath(); ctx.fill();
      }
    } else if (p.role === 'tnt') {
      ctx.fillStyle = '#c22a2a';
      ctx.beginPath(); ctx.arc(0, 0, p.r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#7a1414';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, p.r - 2, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('TNT', 0, 1);
    }
    ctx.restore();
  }
}

function drawParticles(ctx, world) {
  for (const pt of world.particles) {
    const a = Math.max(0, 1 - pt.life / pt.max);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = pt.color;
    if (pt.kind === 'smoke') {
      ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.size * (1 + pt.life * 2), 0, Math.PI * 2); ctx.fill();
    } else if (pt.kind === 'flame' || pt.kind === 'spark') {
      ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.size * a, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size * 0.6);
    }
    ctx.restore();
  }
}

function drawGhost(ctx, world, ui) {
  if (!ui || !ui.ghost) return;
  const g = ui.ghost;
  ctx.save();
  ctx.strokeStyle = 'rgba(255,210,60,0.9)';
  ctx.fillStyle = 'rgba(255,210,60,0.25)';
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 6]);
  if (g.kind === 'drag') {
    ctx.beginPath(); ctx.moveTo(g.x1, g.y1); ctx.lineTo(g.x2, g.y2); ctx.stroke();
    ctx.beginPath(); ctx.arc(g.x1, g.y1, 8, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(g.x2, g.y2, 8, 0, Math.PI * 2); ctx.fill();
    const len = Math.hypot(g.x2 - g.x1, g.y2 - g.y1);
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffd23c';
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(len)} px`, (g.x1 + g.x2) / 2, (g.y1 + g.y2) / 2 - 14);
  } else if (g.kind === 'place') {
    ctx.beginPath(); ctx.arc(g.x, g.y, g.r ?? 18, 0, Math.PI * 2); ctx.stroke();
    if (g.tool === 'rocket') {
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.rotate((g.angle ?? -Math.PI / 2) + Math.PI / 2);
      ctx.beginPath(); ctx.moveTo(0, -18); ctx.lineTo(9, 14); ctx.lineTo(-9, 14); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawPopups(ctx, world) {
  ctx.save();
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (const pp of world.popups) {
    ctx.globalAlpha = Math.max(0, 1 - pp.life / 1.6);
    ctx.fillStyle = pp.color;
    ctx.fillText(pp.text, pp.x, pp.y - pp.life * 30);
  }
  ctx.restore();
}
