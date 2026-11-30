// Challenge-Simulator: spielt Ausbruchs-Strategien (Donchian) mit den Challenge-Regeln über ca. 5 Jahre durch.
// Beispielregeln: Ziel +8 %, max. 5 % Tagesverlust, max. 10 % Verlust, max. 60 Tage, max. 2 offene Positionen.
import fs from 'fs';
import { klines, prep, STRATS, sim } from './core.mjs';
const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8')), SC = +process.env.SCALE || 1, DAY = 864e5;
const SYMS = [...cfg.symbols, 'BNBUSDT', 'XRPUSDT', 'ADAUSDT'], RISKS = [0.25, 0.5, 1];
const RULE = { target: 8, daily: 5, dd: 10, maxDays: 60, maxOpen: 2 };
const TFS = [{ tf: '1h', htf: '4h', bars: 96, n: 43800, hd: 4 }, { tf: '4h', htf: '1d', bars: 60, n: 10950, hd: 6 }];
const cands = []; for (const n of [20, 55]) for (const rr of [2, 3]) for (const sk of [2, 2.5, 3]) cands.push({ n, rr, sk, key: `Ausbruch ${n} Kerzen, Ziel ${rr}x, Stop ${sk} ATR` });
function book(ts) { // höchstens maxOpen gleichzeitige Positionen
  const out = [], open = [];
  for (const x of [...ts].sort((a, b) => a.t - b.t)) { while (open.length && open[0] <= x.t) open.shift(); if (open.length >= RULE.maxOpen) continue; out.push(x); open.push(x.xt); open.sort((a, b) => a - b) }
  return out.sort((a, b) => a.xt - b.xt);
}
function challenge(tr, s, risk) {
  let eq = 0; const dm = {}, end = s + RULE.maxDays * DAY;
  for (const x of tr) {
    if (x.t < s || x.t >= end) continue;
    const p = x.r * risk; eq += p; const d = Math.floor(x.xt / DAY); dm[d] = (dm[d] || 0) + p;
    if (dm[d] <= -RULE.daily || eq <= -RULE.dd) return { res: 'fail' };
    if (eq >= RULE.target) return { res: 'pass', days: (x.xt - s) / DAY };
  }
  return { res: 'open' };
}
function summary(tr, a, b, risk) {
  let p = 0, f = 0, o = 0; const ds = [];
  for (let s = a; s <= b; s += 7 * DAY) { const r = challenge(tr, s, risk); if (r.res == 'pass') { p++; ds.push(r.days) } else if (r.res == 'fail') f++; else o++ }
  const n = p + f + o; ds.sort((x, y) => x - y);
  return { n, pass: n ? +(p / n * 100).toFixed(1) : 0, fail: n ? +(f / n * 100).toFixed(1) : 0, open: n ? +(o / n * 100).toFixed(1) : 0, med: ds.length ? +ds[ds.length >> 1].toFixed(0) : null };
}
const out = [];
for (const T of TFS) {
  const n = Math.round(T.n * SC), tr = new Map(cands.map(c => [c.key, []]));
  for (const sym of SYMS) {
    const c = (await klines(sym, T.tf, n)).slice(0, -1), h = await klines(sym, T.htf, Math.ceil(n / T.hd) + 300), P = prep(c, h);
    for (const cd of cands) {
      let cool = 0;
      for (let i = 60; i < c.length - 1; i++) {
        if (i < cool) continue; const s = STRATS.donchian(c, P, i, cd); if (!s) continue;
        const o = sim(c, i, s, T.bars); if (!o) continue; tr.get(cd.key).push({ t: s.t, xt: c[o.j].t, r: o.r }); cool = o.j + 1;
      }
    }
    console.log(T.tf, sym, 'fertig', c.length, 'Kerzen');
  }
  const all = [...tr.values()].flat(), t0 = all.reduce((a, x) => Math.min(a, x.t), Infinity), t1 = all.reduce((a, x) => Math.max(a, x.t), -Infinity);
  const split = t0 + (t1 - t0) * 0.6, last = t1 - RULE.maxDays * DAY, jahre = +((t1 - t0) / (365 * DAY)).toFixed(1);
  const rows = cands.map(cd => {
    const b = book(tr.get(cd.key)), r = {};
    for (const k of RISKS) r[k] = { all: summary(b, t0, last, k), train: summary(b, t0, split - RULE.maxDays * DAY, k), test: summary(b, split, last, k) };
    return { key: cd.key, trades: b.length, sum: +b.reduce((a, x) => a + x.r, 0).toFixed(1), r };
  }).sort((a, b) => b.r['0.5'].train.pass - a.r['0.5'].train.pass);
  const w = rows[0], t = w.r['0.5'];
  console.log(`== ${T.tf} (${jahre} Jahre): Bester auf Trainingsdaten: ${w.key}\n   Train bestanden ${t.train.pass} % -> Test bestanden ${t.test.pass} %, gescheitert ${t.test.fail} %`);
  out.push({ tf: T.tf, jahre, rows });
}
fs.writeFileSync('challenge.json', JSON.stringify({ datum: new Date().toISOString(), regeln: `Ziel +${RULE.target} %, max. ${RULE.daily} % Tagesverlust, max. ${RULE.dd} % Verlust, ${RULE.maxDays} Tage, max. ${RULE.maxOpen} Positionen gleichzeitig, Gebühren 0,08 % pro Trade. Jede Woche startet ein neuer Versuch.`, hinweis: 'Train = die ersten 60 % der Daten (Auswahl), Test = die letzten 40 % (ungesehen). Vereinfacht: Tagesverlust und Verlust werden nur bei geschlossenen Trades geprüft, Gewinn zählt erst beim Schließen.', tfs: out }));
