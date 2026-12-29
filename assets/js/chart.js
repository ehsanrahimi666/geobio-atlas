// Small SVG charts for the analysis tools: a time series with a hover readout, monthly temperature and precipitation,
// a histogram, and a density image for the niche comparison.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nice = (lo, hi, n = 4) => {
  if (!(hi > lo)) { hi = lo + 1; }
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p, step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  const a = Math.floor(lo / step) * step, out = [];
  for (let v = a; v <= hi + step * 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
};
const fmtN = v => (Math.abs(v) >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 }) : +v.toPrecision(3));

// series: [{ name, color, points: [[Date or number, value], ...] }]; opts: { yLabel, height }
export function lineChart(el, series, { yLabel = '', height = 220, dates = true } = {}) {
  const W = Math.max(280, el.clientWidth || 380), H = height, m = { l: 46, r: 10, t: 12, b: 28 };
  const pts = series.flatMap(s => s.points).filter(p => Number.isFinite(p[1]));
  if (!pts.length) { el.innerHTML = '<p class="small muted">No values to draw.</p>'; return; }
  const xv = p => (dates ? +p[0] : p[0]);
  const x0 = Math.min(...pts.map(xv)), x1 = Math.max(...pts.map(xv)), yt = nice(Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[1])));
  const y0 = yt[0], y1 = yt[yt.length - 1];
  const X = v => m.l + ((v - x0) / (x1 - x0 || 1)) * (W - m.l - m.r), Y = v => H - m.b - ((v - y0) / (y1 - y0 || 1)) * (H - m.t - m.b);
  let xticks = [];
  if (dates) {
    const a = new Date(x0).getUTCFullYear(), b = new Date(x1).getUTCFullYear(), step = Math.max(1, Math.ceil((b - a + 1) / 6));
    for (let yv = a; yv <= b + 1; yv += step) { const t = Date.UTC(yv, 0, 1); if (t >= x0 && t <= x1) xticks.push([t, String(yv)]); }
  } else xticks = nice(x0, x1).filter(v => v >= x0 && v <= x1).map(v => [v, fmtN(v)]);
  const path = s => {
    let d = '', pen = false;
    for (const p of s.points) {
      if (!Number.isFinite(p[1])) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${X(xv(p)).toFixed(1)},${Y(p[1]).toFixed(1)}`; pen = true;
    }
    return d;
  };
  el.innerHTML = `<svg class="lchart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(series.map(s => s.name).join(', '))}">
    ${yt.map(v => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end" class="ax">${fmtN(v)}</text>`).join('')}
    ${xticks.map(([v, l]) => `<text x="${X(v)}" y="${H - 8}" text-anchor="middle" class="ax">${l}</text>`).join('')}
    ${yLabel ? `<text x="12" y="${m.t + 2}" class="ax" text-anchor="start" dy="-2">${esc(yLabel)}</text>` : ''}
    ${series.map(s => `<path d="${path(s)}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>`).join('')}
    <line class="xhair" y1="${m.t}" y2="${H - m.b}" visibility="hidden"/><rect class="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent"/></svg>
    ${series.length > 1 ? `<div class="lleg">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>` : ''}<div class="ltip" hidden></div>`;
  const svg = el.querySelector('svg'), tip = el.querySelector('.ltip'), xh = svg.querySelector('.xhair');
  const all = series.map(s => s.points.filter(p => Number.isFinite(p[1])));
  svg.querySelector('.hit').addEventListener('mousemove', ev => {
    const r = svg.getBoundingClientRect(), px = ((ev.clientX - r.left) / r.width) * W, v = x0 + ((px - m.l) / (W - m.l - m.r)) * (x1 - x0);
    const near = all.map(ps => ps.reduce((b, p) => (Math.abs(xv(p) - v) < Math.abs(xv(b) - v) ? p : b), ps[0])).filter(Boolean);
    if (!near.length) return;
    const xx = X(xv(near[0]));
    xh.setAttribute('x1', xx); xh.setAttribute('x2', xx); xh.setAttribute('visibility', 'visible');
    const when = dates ? new Date(near[0][0]).toISOString().slice(0, 10) : fmtN(near[0][0]);
    tip.innerHTML = `<b>${when}</b>${near.map((p, i) => `<span><i style="background:${series[i].color}"></i>${esc(series[i].name)}: ${fmtN(p[1])}</span>`).join('')}`;
    tip.hidden = false; tip.style.left = `${Math.min(r.width - 170, Math.max(0, (xx / W) * r.width + 10))}px`;
  });
  svg.querySelector('.hit').addEventListener('mouseleave', () => { tip.hidden = true; xh.setAttribute('visibility', 'hidden'); });
}

// Climate by month in two panels on one month axis: temperature lines (°C) above, precipitation bars (mm) below,
// each panel with its own scale.
export function climateChart(el, { tmean, tmax, tmin, precMm }) {
  const W = Math.max(280, el.clientWidth || 380), M = 'JFMAMJJASOND', m = { l: 40, r: 10 }, top = { t: 14, h: 130 }, bot = { t: 172, h: 78 }, H = 272;
  const tt = nice(Math.min(...tmin), Math.max(...tmax)), pt = nice(0, Math.max(...precMm, 10), 3);
  const bw = (W - m.l - m.r) / 12, X = i => m.l + bw * (i + 0.5);
  const Yt = v => top.t + top.h - ((v - tt[0]) / (tt[tt.length - 1] - tt[0])) * top.h;
  const Yp = v => bot.t + bot.h - (v / pt[pt.length - 1]) * bot.h;
  const line = (a, c, name) => `<path d="${a.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Yt(v).toFixed(1)}`).join('')}" fill="none" stroke="${c}" stroke-width="2"/>${a.map((v, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Yt(v).toFixed(1)}" r="7" fill="transparent"><title>${M[i]}, ${name}: ${fmtN(v)} °C</title></circle>`).join('')}`;
  el.innerHTML = `<svg class="lchart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Monthly temperature and precipitation">
    <text x="${m.l}" y="${top.t - 4}" class="ax">Temperature (°C)</text>
    ${tt.map(v => `<line x1="${m.l}" x2="${W - m.r}" y1="${Yt(v)}" y2="${Yt(v)}" class="grid"/><text x="${m.l - 6}" y="${Yt(v) + 4}" text-anchor="end" class="ax">${fmtN(v)}</text>`).join('')}
    ${line(tmax, '#c0392b', 'mean daily maximum')}${line(tmean, '#2d6a2e', 'mean')}${line(tmin, '#2471a3', 'mean daily minimum')}
    <text x="${m.l}" y="${bot.t - 6}" class="ax">Precipitation (mm)</text>
    ${pt.map(v => `<line x1="${m.l}" x2="${W - m.r}" y1="${Yp(v)}" y2="${Yp(v)}" class="grid"/><text x="${m.l - 6}" y="${Yp(v) + 4}" text-anchor="end" class="ax">${fmtN(v)}</text>`).join('')}
    ${precMm.map((v, i) => `<rect x="${(X(i) - bw * 0.35).toFixed(1)}" y="${Yp(v).toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${Math.max(0, bot.t + bot.h - Yp(v)).toFixed(1)}" rx="2" fill="#4a90c2"><title>${M[i]}: ${fmtN(v)} mm</title></rect>`).join('')}
    ${[...M].map((c, i) => `<text x="${X(i)}" y="${H - 6}" text-anchor="middle" class="ax">${c}</text>`).join('')}</svg>
    <div class="lleg"><span><i style="background:#c0392b"></i>Mean daily maximum</span><span><i style="background:#2d6a2e"></i>Mean</span><span><i style="background:#2471a3"></i>Mean daily minimum</span><span><i style="background:#4a90c2"></i>Precipitation</span></div>`;
}

// Histogram: bins [{ x0, x1, n }], bars with a 2 px gap and a hover title.
export function histChart(el, bins, { xLabel = '', yLabel = '' } = {}) {
  const W = Math.max(280, el.clientWidth || 380), H = 170, m = { l: 46, r: 10, t: 16, b: 30 };
  const lo = bins[0].x0, hi = bins[bins.length - 1].x1, yt = nice(0, Math.max(...bins.map(b => b.n), 1), 3);
  const X = v => m.l + ((v - lo) / (hi - lo || 1)) * (W - m.l - m.r), Y = v => H - m.b - (v / yt[yt.length - 1]) * (H - m.t - m.b);
  const xt = nice(lo, hi, 4).filter(v => v >= lo - 1e-9 && v <= hi + 1e-9);
  el.innerHTML = `<svg class="lchart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Histogram of ${esc(xLabel)}">
    ${yt.map(v => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end" class="ax">${fmtN(v)}</text>`).join('')}
    ${bins.map(b => `<rect x="${(X(b.x0) + 1).toFixed(1)}" y="${Y(b.n).toFixed(1)}" width="${Math.max(0.5, X(b.x1) - X(b.x0) - 2).toFixed(1)}" height="${(H - m.b - Y(b.n)).toFixed(1)}" rx="2" fill="#2d8a3e"><title>${fmtN(b.x0)} to ${fmtN(b.x1)}: ${fmtN(b.n)} ${esc(yLabel)}</title></rect>`).join('')}
    ${xt.map(v => `<text x="${X(v)}" y="${H - 12}" text-anchor="middle" class="ax">${fmtN(v)}</text>`).join('')}
    <text x="${W - m.r}" y="${H - 1}" text-anchor="end" class="ax">${esc(xLabel)}</text><text x="${m.l}" y="${m.t - 5}" class="ax">${esc(yLabel)}</text></svg>`;
}

// Density of two areas in the plane of the first two principal components, drawn on a canvas: area A in green,
// area B in orange; where both are present the colours mix. Intensity is the square root of the density relative to
// its maximum, so that thin tails stay visible.
export function densityImage(canvas, dA, dB) {
  const R = dA.R, ctx = canvas.getContext('2d'), img = ctx.createImageData(R, R);
  const maxA = Math.max(...dA.z), maxB = Math.max(...dB.z);
  for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
    const q = j * R + i, a = Math.sqrt(dA.z[q] / maxA), b = Math.sqrt(dB.z[q] / maxB), o = ((R - 1 - j) * R + i) * 4;
    // white background; A pulls towards green (#2d8a3e), B towards orange (#e07404)
    img.data[o] = 255 - a * (255 - 45) * (1 - b * 0.5) - b * (255 - 224) * (1 - a * 0.5);
    img.data[o + 1] = 255 - a * (255 - 138) * (1 - b * 0.5) - b * (255 - 116) * (1 - a * 0.5);
    img.data[o + 2] = 255 - a * (255 - 62) * (1 - b * 0.5) - b * 255 * (1 - a * 0.5);
    img.data[o + 3] = 255;
  }
  canvas.width = R; canvas.height = R;
  ctx.putImageData(img, 0, 0);
}
