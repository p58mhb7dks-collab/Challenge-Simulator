// Kern: Daten, Indikatoren, Strategien, Simulation. Neue Strategie = neue Funktion in STRATS.
export const FEE = 0.0008; // 0,08 % pro Trade (Gebühr + Slippage)
const API = ['https://data-api.binance.vision', 'https://api.binance.com', 'https://api.binance.us'];
export const f = (n, d = 2) => Number(n).toLocaleString('de-DE', { maximumFractionDigits: d, minimumFractionDigits: d });
export const day = (t, tz = 'Europe/Vienna') => new Date(t).toLocaleDateString('sv-SE', { timeZone: tz });

export async function klines(sym, iv, n) {
  let out = [], end = Date.now();
  while (out.length < n) {
    const lim = Math.min(1000, n - out.length); let r = null;
    for (const b of API) {
      try { const x = await fetch(`${b}/api/v3/klines?symbol=${sym}&interval=${iv}&limit=${lim}&endTime=${end}`); if (x.ok) { r = await x.json(); break } } catch (e) {}
    }
    if (!r || !r.length) break;
    out = r.map(k => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], ct: k[6] })).concat(out);
    end = r[0][0] - 1;
  }
  if (!out.length) throw new Error('Keine Kursdaten ' + sym);
  return out;
}
export const ema = (a, p) => { const k = 2 / (p + 1); let e = a[0]; return a.map((v, i) => i ? (e = v * k + e * (1 - k)) : e) };
export function rsi(c, p = 14) {
  const r = Array(c.length).fill(50); let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1], u = Math.max(d, 0), w = Math.max(-d, 0);
    if (i <= p) { g += u / p; l += w / p } else { g = (g * (p - 1) + u) / p; l = (l * (p - 1) + w) / p }
    if (i >= p) r[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return r;
}
export function atr(cs, p = 14) { let a = 0; return cs.map((x, i) => { const t = i ? Math.max(x.h - x.l, Math.abs(x.h - cs[i - 1].c), Math.abs(x.l - cs[i - 1].c)) : x.h - x.l; a = i ? (a * (p - 1) + t) / p : t; return a }) }

const PN = 5; // Pivot-Breite: ein Pivot gilt erst PN Kerzen später als bestätigt (kein Blick in die Zukunft)
export function prep(c5, c1) {
  const cc = c5.map(x => x.c), e21 = ema(cc, 21), R = rsi(cc), A = atr(c5);
  const cl = c1.map(x => x.c), e50 = ema(cl, 50), e200 = ema(cl, 200), tr = []; let j = -1;
  for (let i = 0; i < c5.length; i++) {
    while (j + 1 < c1.length && c1[j + 1].ct < c5[i].t) j++;
    tr.push(j < 0 ? 0 : (cl[j] > e50[j] && e50[j] > e200[j] ? 1 : (cl[j] < e50[j] && e50[j] < e200[j] ? -1 : 0)));
  }
  const pv = [];
  for (let j2 = PN; j2 < c5.length - PN; j2++) {
    let hi = true, lo = true;
    for (let k = j2 - PN; k <= j2 + PN; k++) { if (k == j2) continue; if (c5[k].h >= c5[j2].h) hi = false; if (c5[k].l <= c5[j2].l) lo = false }
    if (hi) pv.push({ j: j2, ty: 'H', p: c5[j2].h, conf: j2 + PN });
    else if (lo) pv.push({ j: j2, ty: 'L', p: c5[j2].l, conf: j2 + PN });
  }
  return { e21, R, A, tr, pv };
}
function lastPivots(P, i, n = 3) { // letzte n abwechselnde, bestätigte Pivots
  let lo = 0, hi = P.pv.length; while (lo < hi) { const m = (lo + hi) >> 1; if (P.pv[m].conf <= i) lo = m + 1; else hi = m }
  const out = [];
  for (let k = lo - 1; k >= 0 && out.length < n; k--) { if (!out.length || out[out.length - 1].ty !== P.pv[k].ty) out.push(P.pv[k]) }
  return out.reverse();
}
export const STRATS = {
  pullback(c, P, i, p) {
    if (i < 30) return null;
    const x = c[i], pv = c[i - 1], T = P.tr[i], a = P.A[i], R = P.R[i];
    if (!T) return null;
    let touch = false;
    for (let k = i - p.touch; k < i; k++) { if (T == 1 ? c[k].l <= P.e21[k] : c[k].h >= P.e21[k]) touch = true }
    if (!touch) return null;
    const w = c.slice(i - 4, i + 1);
    if (T == 1 && x.c > P.e21[i] && x.c > pv.h && R > p.rl && R < p.rh) {
      const sl = Math.min(...w.map(z => z.l)) - p.buf * a, d = x.c - sl;
      if (d > p.dmin * a && d < p.dmax * a) return { dir: 1, e: x.c, sl, tp: x.c + p.rr * d, t: x.t, rsi: R, k: d / a };
    }
    if (T == -1 && x.c < P.e21[i] && x.c < pv.l && R < 100 - p.rl && R > 100 - p.rh) {
      const sl = Math.max(...w.map(z => z.h)) + p.buf * a, d = sl - x.c;
      if (d > p.dmin * a && d < p.dmax * a) return { dir: -1, e: x.c, sl, tp: x.c - p.rr * d, t: x.t, rsi: R, k: d / a };
    }
    return null;
  },
  // Regelbasierte Elliott-Näherung: Welle 1 (P0-P1), Welle 2 korrigiert 50-78,6 % (Fibonacci), Einstieg beim Ausbruch über P1 (Start Welle 3).
  // Stop unter Ende Welle 2 (Regel: Welle 2 darf Start von Welle 1 nie unterschreiten). Ziel: 1,618 x Welle 1.
  elliott(c, P, i, p) {
    if (i < 60) return null;
    const T = P.tr[i], a = P.A[i], x = c[i]; if (!T) return null;
    const q = lastPivots(P, i); if (q.length < 3 || i - q[2].conf > 60) return null;
    const [q0, q1, q2] = q, w1 = Math.abs(q1.p - q0.p), ret = Math.abs(q1.p - q2.p) / w1;
    if (ret < p.fl || ret > p.fh) return null;
    if (T == 1 && q0.ty == 'L' && q2.p > q0.p && x.c > q1.p && c[i - 1].c <= q1.p) {
      const sl = q2.p - p.buf * a, d = x.c - sl, tp = q2.p + 1.618 * w1;
      if (d > p.dmin * a && d < p.dmax * a && (tp - x.c) / d >= p.minrr) return { dir: 1, e: x.c, sl, tp, t: x.t, rsi: P.R[i], k: d / a };
    }
    if (T == -1 && q0.ty == 'H' && q2.p < q0.p && x.c < q1.p && c[i - 1].c >= q1.p) {
      const sl = q2.p + p.buf * a, d = sl - x.c, tp = q2.p - 1.618 * w1;
      if (d > p.dmin * a && d < p.dmax * a && (x.c - tp) / d >= p.minrr) return { dir: -1, e: x.c, sl, tp, t: x.t, rsi: P.R[i], k: d / a };
    }
    return null;
  }
};
export function sim(c, i, s, maxN = 288) {
  const d = Math.abs(s.e - s.sl), rr = Math.abs(s.tp - s.e) / d, fee = s.e * FEE / d, end = Math.min(c.length - 1, i + maxN);
  for (let j = i + 1; j <= end; j++) {
    const sl = s.dir == 1 ? c[j].l <= s.sl : c[j].h >= s.sl, tp = s.dir == 1 ? c[j].h >= s.tp : c[j].l <= s.tp;
    if (sl) return { r: -1 - fee, j }; // bei gleichzeitiger Berührung gilt pessimistisch der Stop
    if (tp) return { r: rr - fee, j };
  }
  if (i + maxN <= c.length - 1) return { r: ((c[end].c - s.e) * s.dir) / d - fee, j: end };
  return null;
}
export function stats(rs) {
  const n = rs.length, w = rs.filter(r => r > 0).length, sum = rs.reduce((a, b) => a + b, 0);
  const gw = rs.filter(r => r > 0).reduce((a, b) => a + b, 0), gl = -rs.filter(r => r <= 0).reduce((a, b) => a + b, 0);
  return { n, w, sum, avg: n ? sum / n : 0, pf: gl ? gw / gl : (gw ? 99 : 0) };
}

// ---- weitere Strategie-Familien (jede liefert "why" = Begründung des Setups) ----
const E = (P, c, n) => ((P._e ??= {})[n] ??= ema(c.map(x => x.c), n));
const mkS = (dir, x, a, p, why, P, i) => { const d = p.sk * a; return { dir, e: x.c, sl: x.c - dir * d, tp: x.c + dir * p.rr * d, t: x.t, rsi: P.R[i], k: p.sk, why } };
STRATS.donchian = (c, P, i, p) => {
  if (i < p.n + 2) return null; const T = P.tr[i], a = P.A[i], x = c[i]; if (!T) return null;
  let hh = -Infinity, ll = Infinity; for (let k = i - p.n; k < i; k++) { hh = Math.max(hh, c[k].h); ll = Math.min(ll, c[k].l) }
  if (T == 1 && x.c > hh) return mkS(1, x, a, p, `Ausbruch über das ${p.n}-Kerzen-Hoch, übergeordneter Trend aufwärts`, P, i);
  if (T == -1 && x.c < ll) return mkS(-1, x, a, p, `Ausbruch unter das ${p.n}-Kerzen-Tief, übergeordneter Trend abwärts`, P, i);
  return null;
};
STRATS.emacross = (c, P, i, p) => {
  if (i < p.slow + 2) return null; const T = P.tr[i], a = P.A[i], x = c[i]; if (!T) return null;
  const fa = E(P, c, p.fast), sa = E(P, c, p.slow);
  if (T == 1 && fa[i] > sa[i] && fa[i - 1] <= sa[i - 1]) return mkS(1, x, a, p, `EMA${p.fast} kreuzt über EMA${p.slow}, Trend aufwärts`, P, i);
  if (T == -1 && fa[i] < sa[i] && fa[i - 1] >= sa[i - 1]) return mkS(-1, x, a, p, `EMA${p.fast} kreuzt unter EMA${p.slow}, Trend abwärts`, P, i);
  return null;
};
STRATS.bbrevert = (c, P, i, p) => {
  if (i < 25) return null; const a = P.A[i], x = c[i], R = P.R[i], T = P.tr[i];
  let m = 0; for (let k = i - 19; k <= i; k++) m += c[k].c; m /= 20;
  let v = 0; for (let k = i - 19; k <= i; k++) v += (c[k].c - m) ** 2; const sd = Math.sqrt(v / 20);
  if (x.c < m - p.k * sd && R < 30 && T >= 0) return mkS(1, x, a, p, `Preis ${p.k} Standardabweichungen unter dem 20er-Schnitt, RSI ${Math.round(R)} (überverkauft), Rückkehr zum Mittel erwartet`, P, i);
  if (x.c > m + p.k * sd && R > 70 && T <= 0) return mkS(-1, x, a, p, `Preis ${p.k} Standardabweichungen über dem 20er-Schnitt, RSI ${Math.round(R)} (überkauft), Rückkehr zum Mittel erwartet`, P, i);
  return null;
};
for (const nm of ['pullback', 'elliott']) {
  const g = STRATS[nm];
  STRATS[nm] = (c, P, i, p) => { const s = g(c, P, i, p); if (s) s.why = (nm == 'pullback' ? 'Pullback an die EMA21 im 1h-Trend' : 'Elliott: Welle 2 korrigiert 38-79 %, Ausbruch über das Hoch von Welle 1') + `, RSI ${Math.round(s.rsi)}, Stop ${s.k.toFixed(1)} ATR`; return s };
}

// ---- Quant-Familien: Kalman-Filter, adaptive Durchschnitte, Regime-Filter, Volatilität, Momentum ----
const M = (P, k, fn) => ((P._m ??= {})[k] ??= fn());
const cls = c => c.map(x => x.c);
const kamaOf = (c, n) => {
  const cl = cls(c), er = Array(cl.length).fill(0), k = [...cl];
  for (let i = n; i < cl.length; i++) {
    let v = 0; for (let j = i - n + 1; j <= i; j++) v += Math.abs(cl[j] - cl[j - 1]);
    er[i] = v ? Math.abs(cl[i] - cl[i - n]) / v : 0; const sc = (er[i] * (2 / 3 - 2 / 31) + 2 / 31) ** 2; k[i] = k[i - 1] + sc * (cl[i] - k[i - 1]);
  } return { k, er };
};
const abOf = (c, al) => { // Alpha-Beta-Filter = stationärer Kalman-Filter mit Level und Geschwindigkeit
  const be = al * al / (2 - al), cl = cls(c), L = [...cl], V = Array(cl.length).fill(0);
  for (let i = 1; i < cl.length; i++) { const pr = L[i - 1] + V[i - 1], r = cl[i] - pr; L[i] = pr + al * r; V[i] = V[i - 1] + be * r } return V;
};
const stOf = (c, P, m) => {
  const n = c.length, d = Array(n).fill(0), fu = [], fl = [];
  for (let i = 1; i < n; i++) {
    const hl = (c[i].h + c[i].l) / 2, ub = hl + m * P.A[i], lb = hl - m * P.A[i];
    fu[i] = (i == 1 || ub < fu[i - 1] || c[i - 1].c > fu[i - 1]) ? ub : fu[i - 1]; fl[i] = (i == 1 || lb > fl[i - 1] || c[i - 1].c < fl[i - 1]) ? lb : fl[i - 1];
    d[i] = d[i - 1] || 1; if (d[i] == 1 && c[i].c < fl[i]) d[i] = -1; else if (d[i] == -1 && c[i].c > fu[i]) d[i] = 1;
  } return d;
};
const vrOf = (c, q, W) => { // Lo-MacKinlay-Varianzverhältnis: > 1 = trendend, < 1 = Rücklauf
  const cl = cls(c), n = cl.length, r1 = Array(n).fill(0), rq = Array(n).fill(0), vr = Array(n).fill(1);
  for (let i = 1; i < n; i++) r1[i] = Math.log(cl[i] / cl[i - 1]); for (let i = q; i < n; i++) rq[i] = Math.log(cl[i] / cl[i - q]);
  const pre = a => { const s = [0]; for (const v of a) s.push(s[s.length - 1] + v); return s };
  const s1 = pre(r1), s2 = pre(r1.map(v => v * v)), t1 = pre(rq), t2 = pre(rq.map(v => v * v));
  for (let i = W + q; i < n; i++) { const a = i - W + 1, m1 = (s1[i + 1] - s1[a]) / W, v1 = (s2[i + 1] - s2[a]) / W - m1 * m1, mq = (t1[i + 1] - t1[a]) / W, vq = (t2[i + 1] - t2[a]) / W - mq * mq; vr[i] = v1 > 0 ? vq / (q * v1) : 1 }
  return vr;
};
const bwOf = c => { // Prozentrang der Bollinger-Bandbreite der letzten 120 Kerzen
  const cl = cls(c), n = cl.length, bw = Array(n).fill(.5), pr = Array(n).fill(.5);
  for (let i = 19; i < n; i++) { let m = 0; for (let j = i - 19; j <= i; j++) m += cl[j]; m /= 20; let v = 0; for (let j = i - 19; j <= i; j++) v += (cl[j] - m) ** 2; bw[i] = 4 * Math.sqrt(v / 20) / m }
  for (let i = 139; i < n; i++) { let lo = 0; for (let j = i - 119; j <= i; j++) if (bw[j] <= bw[i]) lo++; pr[i] = lo / 120 } return pr;
};
const hl = (c, i, n) => { let h = -Infinity, l = Infinity; for (let k = i - n; k < i; k++) { h = Math.max(h, c[k].h); l = Math.min(l, c[k].l) } return [h, l] };
STRATS.kama = (c, P, i, p) => {
  if (i < p.n + 3) return null; const T = P.tr[i], a = P.A[i], x = c[i]; if (!T) return null; const { k, er } = M(P, 'k' + p.n, () => kamaOf(c, p.n));
  if (T == 1 && c[i - 1].c <= k[i - 1] && x.c > k[i] && er[i] > p.er) return mkS(1, x, a, p, `Preis kreuzt über die adaptive KAMA-Linie (n=${p.n}), Trend-Effizienz ${er[i].toFixed(2)}, Trend aufwärts`, P, i);
  if (T == -1 && c[i - 1].c >= k[i - 1] && x.c < k[i] && er[i] > p.er) return mkS(-1, x, a, p, `Preis kreuzt unter die adaptive KAMA-Linie (n=${p.n}), Trend-Effizienz ${er[i].toFixed(2)}, Trend abwärts`, P, i);
  return null;
};
STRATS.kalman = (c, P, i, p) => {
  if (i < 60) return null; const T = P.tr[i], a = P.A[i], x = c[i]; if (!T) return null; const V = M(P, 'ab' + p.alpha, () => abOf(c, p.alpha)), v = V[i] / a, w = V[i - 1] / a;
  if (T == 1 && v > p.v && w <= p.v) return mkS(1, x, a, p, `Kalman-Filter: geschätzte Trendgeschwindigkeit steigt über ${p.v} ATR pro Kerze, Trend aufwärts`, P, i);
  if (T == -1 && v < -p.v && w >= -p.v) return mkS(-1, x, a, p, `Kalman-Filter: geschätzte Trendgeschwindigkeit fällt unter -${p.v} ATR pro Kerze, Trend abwärts`, P, i);
  return null;
};
STRATS.supertrend = (c, P, i, p) => {
  if (i < 30) return null; const T = P.tr[i], a = P.A[i], x = c[i]; if (!T) return null; const d = M(P, 'st' + p.m, () => stOf(c, P, p.m));
  if (T == 1 && d[i] == 1 && d[i - 1] == -1) return mkS(1, x, a, p, `Supertrend (${p.m}x ATR) dreht nach oben, Trend aufwärts`, P, i);
  if (T == -1 && d[i] == -1 && d[i - 1] == 1) return mkS(-1, x, a, p, `Supertrend (${p.m}x ATR) dreht nach unten, Trend abwärts`, P, i);
  return null;
};
STRATS.regime = (c, P, i, p) => {
  if (i < p.n + 130) return null; const T = P.tr[i], a = P.A[i], x = c[i]; if (!T) return null; const vr = M(P, 'vr', () => vrOf(c, 8, 120))[i]; if (vr < p.vr) return null; const [h, l] = hl(c, i, p.n);
  if (T == 1 && x.c > h) return mkS(1, x, a, p, `Ausbruch über das ${p.n}-Kerzen-Hoch im Trendregime (Varianzverhältnis ${vr.toFixed(2)})`, P, i);
  if (T == -1 && x.c < l) return mkS(-1, x, a, p, `Ausbruch unter das ${p.n}-Kerzen-Tief im Trendregime (Varianzverhältnis ${vr.toFixed(2)})`, P, i);
  return null;
};
STRATS.squeeze = (c, P, i, p) => {
  if (i < 150) return null; const T = P.tr[i], a = P.A[i], x = c[i]; if (!T) return null; const pr = M(P, 'bw', () => bwOf(c)); if (pr[i - 1] > p.pct) return null; const [h, l] = hl(c, i, 20);
  if (T == 1 && x.c > h) return mkS(1, x, a, p, `Ausbruch nach Volatilitäts-Squeeze (Bandbreite im untersten ${Math.round(p.pct * 100)} %), Trend aufwärts`, P, i);
  if (T == -1 && x.c < l) return mkS(-1, x, a, p, `Ausbruch nach Volatilitäts-Squeeze (Bandbreite im untersten ${Math.round(p.pct * 100)} %), Trend abwärts`, P, i);
  return null;
};
STRATS.tsmom = (c, P, i, p) => {
  if (i < p.look + 3) return null; const T = P.tr[i], x = c[i]; if (!T) return null;
  const z = k => (c[k].c / c[k - p.look].c - 1) / (P.A[k] / c[k].c * Math.sqrt(p.look)), a = P.A[i], z0 = z(i), z1 = z(i - 1);
  if (T == 1 && z0 > p.z && z1 <= p.z) return mkS(1, x, a, p, `Zeitreihen-Momentum: ${p.look}-Kerzen-Rendite überschreitet ${p.z} Volatilitäten, Trend aufwärts`, P, i);
  if (T == -1 && z0 < -p.z && z1 >= -p.z) return mkS(-1, x, a, p, `Zeitreihen-Momentum: ${p.look}-Kerzen-Rendite unterschreitet -${p.z} Volatilitäten, Trend abwärts`, P, i);
  return null;
};
