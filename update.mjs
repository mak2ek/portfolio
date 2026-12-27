// 가격(종가)을 가져와 data.json을 갱신하고, 빠진 토요일 기록을 채웁니다. (Node 20+)
import fs from "node:fs";
const FILE = "data.json", DAY = 86400e3;
const data = JSON.parse(fs.readFileSync(FILE, "utf8"));
const codes = [...new Set(data.people.flatMap(p => p.items.map(i => i.code)))].filter(c => c !== "CASH");
const iso = t => new Date(t).toISOString().slice(0, 10);
const todayKST = iso(Date.now() + 9 * 36e5);
const UA = { "User-Agent": "Mozilla/5.0" };

async function naver(code) {
  const r = await fetch(`https://fchart.stock.naver.com/sise.nhn?symbol=${code}&timeframe=day&count=150&requestType=0`, { headers: UA });
  if (!r.ok) throw new Error("naver HTTP " + r.status);
  const t = await r.text();
  const m = [...t.matchAll(/(\d{8})\|[^|]*\|[^|]*\|[^|]*\|(\d+)/g)];
  if (!m.length) throw new Error("naver 데이터 없음");
  return new Map(m.map(x => [`${x[1].slice(0, 4)}-${x[1].slice(4, 6)}-${x[1].slice(6, 8)}`, +x[2]]));
}
async function yahoo(code) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${code}.KS?range=6mo&interval=1d`, { headers: UA });
  if (!r.ok) throw new Error("yahoo HTTP " + r.status);
  const j = (await r.json()).chart.result[0], c = j.indicators.quote[0].close, out = new Map();
  j.timestamp.forEach((ts, k) => { if (c[k] > 0) out.set(iso(ts * 1000 + 9 * 36e5), Math.round(c[k])); });
  if (!out.size) throw new Error("yahoo 데이터 없음");
  return out;
}
async function closes(code) {
  for (const f of [naver, yahoo]) {
    try { const m = await f(code); console.log(code, f.name, "OK", m.size, "일"); return m; }
    catch (e) { console.log(code, f.name, "실패:", e.message); }
  }
  throw new Error(code + " 가격을 가져오지 못했어요");
}
const lastOn = (m, day) => { let b = null; for (const [d, v] of m) if (d <= day && (!b || d > b[0])) b = [d, v]; return b; };

const px = {};
for (const c of codes) px[c] = await closes(c);

// 1) 최신 종가
data.prices = {}; let asOf = "";
for (const c of codes) { const b = lastOn(px[c], todayKST); data.prices[c] = { p: b[1], d: b[0] }; if (b[0] > asOf) asOf = b[0]; }
data.pricesAsOf = asOf; data.updated = todayKST;

// 2) 지난 토요일(오전 10시가 지난 것) 중 빠진 주 기록 (최대 8주)
const sats = [];
for (let k = 0; k < 70; k++) {
  const ds = iso(Date.now() + 9 * 36e5 - k * DAY);
  if (new Date(ds + "T00:00:00Z").getUTCDay() === 6 && Date.parse(ds + "T10:00:00+09:00") <= Date.now()) sats.push(ds);
}
for (const d of sats.slice(0, 8).reverse()) {
  for (const p of data.people) {
    const h = data.history[p.id];
    if (h.some(r => r.d === d)) continue;
    let t = 0, ok = true;
    for (const i of p.items) {
      if (i.code === "CASH") { t += i.q; continue; }
      const b = lastOn(px[i.code], d);
      if (!b || Date.parse(d) - Date.parse(b[0]) > 7 * DAY) { ok = false; break; }
      t += b[1] * i.q;
    }
    if (!ok) { console.log("건너뜀", d, p.name, "(가격 부족)"); continue; }
    h.push({ d, t: Math.round(t) }); h.sort((a, b) => (a.d < b.d ? -1 : 1));
    console.log("기록 추가", d, p.name, Math.round(t));
  }
}

// 3) 저장 (읽기 쉬운 형식)
const out = "{\n" +
  `"updated":${JSON.stringify(data.updated)},\n"pricesAsOf":${JSON.stringify(data.pricesAsOf)},\n` +
  `"people":${JSON.stringify(data.people, null, 1)},\n"prices":${JSON.stringify(data.prices)},\n"history":{\n` +
  Object.entries(data.history).map(([k, v]) => `"${k}":[\n${v.map(r => JSON.stringify(r)).join(",\n")}\n]`).join(",\n") + "\n}\n}\n";
fs.writeFileSync(FILE, out);
console.log("저장 완료. 가격 기준일", asOf);
