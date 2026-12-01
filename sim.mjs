// Challenge Simulator v2: 7 Strategie-Familien, 5 Jahre, Jahresauswertung, strenge Prüfung mit offenen Trades.
import fs from 'fs';
import { klines, prep, STRATS, sim, stats } from './core.mjs';
const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8')), SC = +process.env.SCALE || 1, DAY = 864e5;
const SYMS = [...cfg.symbols, 'BNBUSDT', 'XRPUSDT', 'ADAUSDT'], RISKS = [0.25, 0.5, 1];
const RULE = { daily: 5, dd: 10, maxDays: 120, maxOpen: 2, share: 0.4, phases: [{ target: 10, minDays: 10 }, { target: 5, minDays: 5 }] }; // HyroTrader 2-Step
const TFS = [{ tf: '1h', htf: '4h', bars: 96, n: 43800, hd: 4 }, { tf: '4h', htf: '1d', bars: 60, n: 10950, hd: 6 }];
const LAB = { donchian: 'Ausbruch', kama: 'KAMA-Adaptiv', kalman: 'Kalman-Filter', supertrend: 'Supertrend', regime: 'Varianzverhältnis-Ausbruch', squeeze: 'Volatilitäts-Squeeze', tsmom: 'Zeitreihen-Momentum' };
const grid = { donchian: { n: [20, 55], rr: [2, 3], sk: [2, 2.5, 3] }, kama: { n: [10, 20], er: [.3, .5], rr: [2, 3], sk: [2.5] }, kalman: { alpha: [.1, .2], v: [.1, .2], rr: [2, 3], sk: [2.5] }, supertrend: { m: [2, 3], rr: [2, 3], sk: [2, 3] }, regime: { n: [20, 55], vr: [1.05, 1.15], rr: [2, 3], sk: [2.5] }, squeeze: { pct: [.2, .35], rr: [2, 3], sk: [2, 3] }, tsmom: { look: [24, 72], z: [.5, 1], rr: [2, 3], sk: [2.5] } };
const cands = [];
for (const [fam, g] of Object.entries(grid)) {
  let a = [{}]; for (const [k, vals] of Object.entries(g)) a = a.flatMap(o => vals.map(v => ({ ...o, [k]: v })));
  for (const p of a) { const rest = Object.entries(p).filter(([k]) => k != 'rr' && k != 'sk').map(([k, v]) => k + ' ' + v).join(', '); cands.push({ fam, ...p, key: `${LAB[fam]}${rest ? ' (' + rest + ')' : ''}, Ziel ${p.rr}x, Stop ${p.sk} ATR` }) }
}
const maeOf = (c, i, j, s) => { const d = Math.abs(s.e - s.sl); let w = 0, wt = c[i + 1].t; for (let k = i + 1; k <= j; k++) { const a = s.dir == 1 ? (s.e - c[k].l) / d : (c[k].h - s.e) / d; if (a > w) { w = a; wt = c[k].t } } return [Math.min(w, 1), wt] };
function book(ts) {
  const out = [], open = [];
  for (const x of [...ts].sort((a, b) => a.t - b.t)) { while (open.length && open[0] <= x.t) open.shift(); if (open.length >= RULE.maxOpen) continue; out.push(x); open.push(x.xt); open.sort((a, b) => a - b) }
  return out.sort((a, b) => a.xt - b.xt);
}
function challenge(tr, s, risk) { // 2 Phasen, Tagesverlust trailing ab Tageshoch, Gesamtverlust statisch, 40-%-Regel, Mindesttage
  const end = s + RULE.maxDays * DAY, ev = []; for (const x of tr) if (x.t >= s && x.t < end) { ev.push([x.maeT, 0, x]); ev.push([x.xt, 1, x]) }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let ph = 0, eq = 0, days = new Set(), maxP = 0, pk = {};
  for (const [t, ty, x] of ev) {
    const d = Math.floor(t / DAY); if (pk[d] == null) pk[d] = eq;
    if (ty == 0) { const w = eq - x.mae * risk; if (w <= -RULE.dd || w <= pk[d] - RULE.daily) return { res: 'fail' } }
    else {
      const p = x.r * risk; eq += p; pk[d] = Math.max(pk[d], eq); days.add(d); maxP = Math.max(maxP, p);
      if (eq <= -RULE.dd || eq <= pk[d] - RULE.daily) return { res: 'fail' };
      const P = RULE.phases[ph];
      if (eq >= P.target && days.size >= P.minDays && maxP <= RULE.share * eq) { ph++; if (ph >= RULE.phases.length) return { res: 'pass', days: (t - s) / DAY }; eq = 0; days = new Set(); maxP = 0; pk = {} }
    }
  }
  return { res: 'open' };
}
function summary(tr, a, b, risk) {
  let p = 0, f = 0, o = 0; const ds = [];
  for (let s = a; s <= b; s += 7 * DAY) { const r = challenge(tr, s, risk); if (r.res == 'pass') { p++; ds.push(r.days) } else if (r.res == 'fail') f++; else o++ }
  const n = p + f + o; ds.sort((x, y) => x - y);
  return { n, pass: n ? +(p / n * 100).toFixed(1) : 0, fail: n ? +(f / n * 100).toFixed(1) : 0, med: ds.length ? +ds[ds.length >> 1].toFixed(0) : null };
}
const out = [];
for (const T of TFS) {
  const n = Math.round(T.n * SC), tr = new Map(cands.map(c => [c.key, []]));
  for (const sym of SYMS) {
    const c = (await klines(sym, T.tf, n)).slice(0, -1), h = await klines(sym, T.htf, Math.ceil(n / T.hd) + 300), P = prep(c, h);
    for (const cd of cands) {
      let cool = 0;
      for (let i = 60; i < c.length - 1; i++) {
        if (i < cool) continue; const s = STRATS[cd.fam](c, P, i, cd); if (!s) continue;
        const o = sim(c, i, s, T.bars); if (!o) continue; const [mae, maeT] = maeOf(c, i, o.j, s);
        tr.get(cd.key).push({ t: s.t, xt: c[o.j].t, r: o.r, mae, maeT, sym }); cool = o.j + 1;
      }
    }
    console.log(T.tf, sym, 'fertig', c.length, 'Kerzen');
  }
  const all = [...tr.values()].flat(), t0 = all.reduce((a, x) => Math.min(a, x.t), Infinity), t1 = all.reduce((a, x) => Math.max(a, x.t), -Infinity);
  const split = t0 + (t1 - t0) * 0.6, last = t1 - RULE.maxDays * DAY, jahre = +((t1 - t0) / (365 * DAY)).toFixed(1), books = {};
  const rows = cands.map(cd => {
    const b = books[cd.key] = book(tr.get(cd.key)), r = {};
    for (const k of RISKS) r[k] = { train: summary(b, t0, split - RULE.maxDays * DAY, k), test: summary(b, split, last, k) };
    return { key: cd.key, fam: LAB[cd.fam], trades: b.length, sum: +b.reduce((a, x) => a + x.r, 0).toFixed(1), r };
  }).sort((a, b) => b.r['0.5'].train.pass - a.r['0.5'].train.pass);
  const fam = Object.values(LAB).map(L => rows.find(r => r.fam == L)).filter(Boolean).map(r => ({ fam: r.fam, key: r.key, trades: r.trades, tr: r.r['0.5'].train, te: r.r['0.5'].test }));
  const years = rows.slice(0, 3).map(r => {
    const b = books[r.key], ys = [...new Set(b.map(x => new Date(x.t).getUTCFullYear()))].sort();
    return { key: r.key, last: b.slice(-40).map(x => ({ t: x.t, xt: x.xt, r: +x.r.toFixed(3), sym: x.sym })), list: ys.map(y => { const ts = b.filter(x => new Date(x.t).getUTCFullYear() == y), s = stats(ts.map(x => x.r)), a = Date.UTC(y, 0, 1), e = Math.min(Date.UTC(y, 11, 31) - RULE.maxDays * DAY, last), q = e > a ? summary(b, a, e, 0.5) : { pass: null, fail: null }; return { y, n: s.n, avg: +s.avg.toFixed(3), pf: +s.pf.toFixed(2), pass: q.pass, fail: q.fail } }) };
  });
  const w = rows[0], t = w.r['0.5'];
  console.log(`== ${T.tf} (${jahre} Jahre): Bester auf Trainingsdaten: ${w.key}\n   Train ${t.train.pass} % -> Test ${t.test.pass} % bestanden, ${t.test.fail} % gescheitert`);
  for (const f of fam) console.log(`   ${f.fam}: Train ${f.tr.pass} % -> Test ${f.te.pass} % (gescheitert ${f.te.fail} %)`);
  out.push({ tf: T.tf, jahre, rows: rows.slice(0, 12), fam, years });
}
fs.writeFileSync('challenge.json', JSON.stringify({ datum: new Date().toISOString(), regeln: `HyroTrader 2-Step: Phase 1 Ziel +10 %, Phase 2 Ziel +5 %, max. ${RULE.daily} % Tagesverlust (trailing ab Tageshoch), max. ${RULE.dd} % Gesamtverlust, mindestens 10 bzw. 5 Handelstage, kein Einzeltrade über 40 % des Gewinns, höchstens ${RULE.maxOpen} Positionen, Gebühren 0,08 % pro Trade. Zeitlimit hier 120 Tage (echt: unbegrenzt). Jede Woche startet ein neuer Versuch.`, hinweis: 'Train = erste 60 % der Daten (Auswahl), Test = letzte 40 % (ungesehen). Streng: Der schlechteste Zwischenstand jedes Trades zählt. Die Regeln stammen aus Drittquellen und können sich ändern, vor einem Kauf auf der offiziellen Seite prüfen.', tfs: out }));
