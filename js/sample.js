/* Procedural sample photograph — drawn locally with Canvas 2D.
   Used for preset thumbnails and the "Try a sample photo" button, so the
   editor is fully demoable offline with no image files bundled. */
(function (global) {
  'use strict';

  function seeded(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function pine(ctx, x, yBase, size, color, rng) {
    ctx.fillStyle = color;
    // trunk
    ctx.fillRect(x - size * 0.03, yBase - size * 0.12, size * 0.06, size * 0.12);
    var tiers = 4;
    for (var i = 0; i < tiers; i++) {
      var ty = yBase - size * (0.14 + i * 0.2);
      var tw = size * (0.52 - i * 0.09) * (0.9 + rng() * 0.2);
      var th = size * 0.26;
      ctx.beginPath();
      ctx.moveTo(x - tw / 2, ty);
      ctx.lineTo(x, ty - th);
      ctx.lineTo(x + tw / 2, ty);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawScene(ctx, w, h) {
    var rng = seeded(20261222);
    var horizon = h * 0.60;

    // --- sky ---
    var sky = ctx.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, '#22355e');
    sky.addColorStop(0.35, '#5b548c');
    sky.addColorStop(0.68, '#c96f5a');
    sky.addColorStop(1, '#f2b264');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, horizon + 1);

    // stars in the upper sky
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    for (var i = 0; i < 90; i++) {
      var sx = rng() * w, sy = rng() * horizon * 0.4;
      var sr = rng() * 1.4 + 0.4;
      ctx.globalAlpha = 0.25 + rng() * 0.6;
      ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // sun + glow
    var sunX = w * 0.66, sunY = horizon - h * 0.06;
    var glow = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, w * 0.22);
    glow.addColorStop(0, 'rgba(255,230,160,0.95)');
    glow.addColorStop(0.25, 'rgba(255,190,110,0.55)');
    glow.addColorStop(1, 'rgba(255,170,90,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(sunX - w * 0.22, sunY - w * 0.22, w * 0.44, w * 0.44);
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath(); ctx.arc(sunX, sunY, w * 0.028, 0, Math.PI * 2); ctx.fill();

    // clouds
    for (i = 0; i < 14; i++) {
      var cx = rng() * w, cy = rng() * horizon * 0.55 + h * 0.05;
      var cw = w * (0.10 + rng() * 0.16);
      ctx.fillStyle = rng() > 0.5 ? 'rgba(255,214,190,0.35)' : 'rgba(120,90,140,0.30)';
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw, cw * 0.16, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + cw * 0.4, cy - cw * 0.06, cw * 0.6, cw * 0.12, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // --- far mountains ---
    ctx.fillStyle = '#65507e';
    ctx.beginPath();
    ctx.moveTo(0, horizon);
    var peaks = [0.42, 0.30, 0.48, 0.36, 0.52, 0.33, 0.47, 0.38, 0.5, 0.34, 0.45, 0.4];
    for (i = 0; i < peaks.length; i++) {
      ctx.lineTo((i + 0.5) * w / peaks.length, horizon - h * peaks[i] * 0.55);
      ctx.lineTo((i + 1) * w / peaks.length - w / peaks.length * 0.15, horizon - h * 0.05);
    }
    ctx.lineTo(w, horizon);
    ctx.closePath(); ctx.fill();

    // snow-ish highlights on far peaks
    ctx.fillStyle = 'rgba(255,235,220,0.5)';
    for (i = 0; i < peaks.length; i++) {
      var px = (i + 0.5) * w / peaks.length, py = horizon - h * peaks[i] * 0.55;
      ctx.beginPath();
      ctx.moveTo(px - w * 0.012, py + h * 0.02);
      ctx.lineTo(px, py);
      ctx.lineTo(px + w * 0.012, py + h * 0.018);
      ctx.closePath(); ctx.fill();
    }

    // --- mid hills ---
    var mid = ctx.createLinearGradient(0, horizon - h * 0.1, 0, horizon + h * 0.05);
    mid.addColorStop(0, '#3c5a6d'); mid.addColorStop(1, '#2c4658');
    ctx.fillStyle = mid;
    ctx.beginPath();
    ctx.moveTo(0, horizon + h * 0.01);
    ctx.quadraticCurveTo(w * 0.3, horizon - h * 0.09, w * 0.55, horizon - h * 0.02);
    ctx.quadraticCurveTo(w * 0.8, horizon - h * 0.07, w, horizon);
    ctx.lineTo(w, horizon + h * 0.02);
    ctx.lineTo(0, horizon + h * 0.02);
    ctx.closePath(); ctx.fill();

    // --- lake ---
    var lake = ctx.createLinearGradient(0, horizon, 0, h);
    lake.addColorStop(0, '#c97e52');
    lake.addColorStop(0.12, '#7a6a72');
    lake.addColorStop(0.35, '#31566e');
    lake.addColorStop(1, '#152a3c');
    ctx.fillStyle = lake;
    ctx.fillRect(0, horizon, w, h - horizon);

    // sun reflection streaks
    for (i = 0; i < 110; i++) {
      var ry = horizon + rng() * (h - horizon) * 0.55;
      var spread = (ry - horizon) / (h - horizon);
      var rx = sunX + (rng() - 0.5) * w * 0.16 * (0.3 + spread);
      var rw = w * (0.008 + rng() * 0.03) * (0.5 + spread);
      ctx.fillStyle = 'rgba(255,196,120,' + (0.5 - spread * 0.35 + rng() * 0.25) + ')';
      ctx.fillRect(rx - rw / 2, ry, rw, Math.max(1.5, h * 0.0035));
    }
    // ripple lines elsewhere
    ctx.fillStyle = 'rgba(190,220,240,0.18)';
    for (i = 0; i < 160; i++) {
      var qy = horizon + rng() * (h - horizon);
      var qx = rng() * w;
      ctx.fillRect(qx, qy, w * (0.006 + rng() * 0.02), 1.4);
    }

    // --- near shores + pines ---
    function shore(side) {
      ctx.fillStyle = '#1d2f33';
      ctx.beginPath();
      if (side < 0) {
        ctx.moveTo(0, horizon);
        ctx.lineTo(w * 0.30, horizon + h * 0.02);
        ctx.lineTo(w * 0.22, h * 0.78);
        ctx.lineTo(0, h);
      } else {
        ctx.moveTo(w, horizon);
        ctx.lineTo(w * 0.72, horizon + h * 0.02);
        ctx.lineTo(w * 0.84, h * 0.80);
        ctx.lineTo(w, h);
      }
      ctx.closePath(); ctx.fill();
    }
    shore(-1); shore(1);

    var pineColors = ['#17352c', '#1c4034', '#122b26', '#24503e'];
    for (i = 0; i < 46; i++) {
      var left = i % 2 === 0;
      var tx = left ? rng() * w * 0.20 : w - rng() * w * 0.20;
      var baseY = horizon + h * 0.03 + rng() * h * 0.30;
      var size = h * (0.07 + rng() * 0.13);
      pine(ctx, tx, baseY + size * 0.12, size, pineColors[Math.floor(rng() * pineColors.length)], rng);
    }
    // a few hero pines near the water
    pine(ctx, w * 0.10, h * 0.62, h * 0.30, '#0f2b24', rng);
    pine(ctx, w * 0.16, h * 0.65, h * 0.22, '#14332b', rng);
    pine(ctx, w * 0.90, h * 0.63, h * 0.27, '#0f2b24', rng);

    // foreground rocks
    ctx.fillStyle = '#26313a';
    var rocks = [[0.05, 0.95, 0.09], [0.16, 0.98, 0.06], [0.88, 0.96, 0.08], [0.77, 0.99, 0.05]];
    rocks.forEach(function (rk) {
      ctx.beginPath();
      ctx.ellipse(w * rk[0], h * rk[1], w * rk[2], h * 0.035, 0, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    rocks.forEach(function (rk) {
      ctx.beginPath();
      ctx.ellipse(w * rk[0] - w * 0.01, h * rk[1] - h * 0.012, w * rk[2] * 0.5, h * 0.012, 0, 0, Math.PI * 2);
      ctx.fill();
    });

    // birds
    ctx.strokeStyle = 'rgba(20,24,40,0.85)';
    ctx.lineWidth = Math.max(1.2, w * 0.0016);
    for (i = 0; i < 9; i++) {
      var bx = w * (0.08 + rng() * 0.5), by = h * (0.10 + rng() * 0.22);
      var bs = w * (0.006 + rng() * 0.008);
      ctx.beginPath();
      ctx.arc(bx - bs, by, bs, Math.PI * 1.15, Math.PI * 1.85);
      ctx.arc(bx + bs, by, bs, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    }

    // gentle overall warmth at the horizon line
    var warm = ctx.createLinearGradient(0, horizon - h * 0.05, 0, horizon + h * 0.05);
    warm.addColorStop(0, 'rgba(255,180,100,0)');
    warm.addColorStop(0.5, 'rgba(255,180,100,0.20)');
    warm.addColorStop(1, 'rgba(255,180,100,0)');
    ctx.fillStyle = warm;
    ctx.fillRect(0, horizon - h * 0.05, w, h * 0.1);
  }

  function makeSampleCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    drawScene(c.getContext('2d'), w, h);
    return c;
  }

  global.PhotoSample = { drawScene: drawScene, makeSampleCanvas: makeSampleCanvas, seeded: seeded };
})(typeof window !== 'undefined' ? window : globalThis);
