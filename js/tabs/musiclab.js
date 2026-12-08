import * as d3 from "https://cdn.jsdelivr.net/npm/d3@7/+esm";
import { slider, button, seg, fmt } from "../lib/util.js";

// After Salganik, Dodds & Watts (2006): one music market, run in eight parallel worlds.
// The model is ours, the same as on the 5.2 slides (with 12 songs there are clear favourites;
// with the slides' 48 the top songs are so close that chance picks the winner anyway).
//
// Listeners arrive one by one. Each listens to one song: with chance lam they pick it by
// popularity, in proportion to its downloads so far in their world plus one; otherwise by
// their own taste, in proportion to its quality. They then download it with probability
// equal to its quality. lam = 0 is an independent crowd; lam = 1 is close to a Pólya urn.
const NAMES = ["Paper Lanterns", "Slow Comet", "Glass Harbour", "Kite Season", "Velvet Static", "Borrowed Sun",
  "Quiet Engine", "Lemon Weather", "Half a Moon", "Tuesday Rain", "Salt and Neon", "Old Bicycle"];
const K = NAMES.length, WORLDS = 8, N = 1000, RUN_MS = 10000;
const GRADED = NAMES.map((_, i) => 0.6 - (0.5 * i) / (K - 1));   // song 0 is the best
const EQUAL = NAMES.map(() => 0.35);
const SETTINGS = [
  { value: "hidden", lam: 0, label: "Hidden" },
  { value: "shown", lam: 0.5, label: "Shown" },
  { value: "sorted", lam: 0.9, label: "Sorted" },
];
// a typical run: the best song wins 7 of 8 worlds with counts hidden, 4 of 8 with songs sorted
const FIRST_SEED = 10;

const BW = 220, BH = 128;                                   // one world's bar chart
const CW = 900, CH = 280, CM = { l: 64, r: 24, t: 20, b: 52 };
const YOURS = "var(--crowd)", WINNER = "var(--accent)", REST = "var(--series-0)";

let S, root, ctl, raf = null, sweepTimer = null;

export function mount(el) {
  root = el;
  S = { sign: null, lam: 0, equal: false, seed: FIRST_SEED, runs: new Map(), n: 0, live: null, only: null, sweep: null };
  el.innerHTML = `
    <header class="tab-head">
      <h1>Salganik's Music Lab</h1>
      <p class="question">You run a record label and you know which song is best. Can you pick the hit?</p>
    </header>
    <div class="layout">
      <div>
        <div class="card songs-card">
          <h2>Sign a song</h2>
          <p class="note songs-note" style="margin:0 0 .6rem"></p>
          <div class="ml-songs"></div>
        </div>
        <div class="card chart-card worlds-card">
          <h2>Eight worlds, the same songs</h2>
          <div class="ml-run"></div>
          <div class="chart-legend"></div>
          <div class="ml-worlds"></div>
          <p class="note worlds-note" aria-live="polite"></p>
        </div>
        <div class="readouts"></div>
        <div class="card chart-card compare-card">
          <h2>What changed</h2>
          <div class="ml-scroll"><table class="ml-table"></table></div>
          <p class="note"><b>Inequality</b> is the Gini coefficient of the songs' shares of downloads: 0 if all songs do equally well, close to 1 if one song takes everything. <b>Unpredictability</b> is the average gap between a song's share in one world and its share in another.</p>
        </div>
        <div class="card chart-card sweep-card">
          <h2>How often does a song win?</h2>
          <div class="chart-legend sweep-legend"></div>
          <svg class="sweep" viewBox="0 0 ${CW} ${CH}" role="img" aria-label="How often a song comes first, at each strength of social influence"></svg>
          <p class="note" style="margin-top:.2rem">From 400 simulated worlds at each point. Most downloads after ${fmt(N)} listeners wins.</p>
        </div>
        <div class="card chart-card about-card">
          <h2>How the model works</h2>
          <p class="note" style="margin-top:0">Each world starts with no downloads, and ${fmt(N)} listeners arrive one at a time. Each listens to one song. With chance <b>λ</b> (the social influence) they choose it by <b>popularity</b>, so a song with more downloads in their world is more likely to be heard. Otherwise they choose by their own <b>taste</b>, so a better song is more likely to be heard. Then they download it with a probability equal to its quality. No world can see the others.</p>
          <p class="note">This is a simple model, not the paper's. The values of λ for hidden (0), shown (0.5) and sorted (0.9) are our choice, not estimates from the data.</p>
          <h2 style="margin-top:1rem">The real experiment</h2>
          <p class="note" style="margin-top:0">Salganik, Dodds and Watts (2006) built a website where 14,341 people listened to 48 songs by unknown bands, and could download them. Some saw only the names. Others also saw how many times each song had been downloaded, in one of eight separate worlds. In a second experiment, the songs were also sorted by downloads.</p>
          <p class="note">Seeing the counts made success more unequal, and harder to predict: the same song could do well in one world and badly in another. Sorting the songs strengthened both effects. The best songs rarely did badly and the worst rarely did well, but almost anything else could happen.</p>
          <p class="note">In the experiment nobody knew a song's quality in advance. The authors measured it by how popular the song was among people who could not see the counts.</p>
        </div>
      </div>
      <div class="card controls"></div>
    </div>`;
  buildSongs();
  buildWorlds();
  buildControls();
  reset();
}

export function onKey(k) { if (k === "r") newRun(); }
export function unmount() { stop(); clearTimeout(sweepTimer); root = null; }

// ---------- the model ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// `log[k]` is the song listener k downloaded, or -1. A tie for first goes to whoever led first.
function runWorld(q, lam, rand, n = N) {
  const d = new Array(q.length).fill(0), log = new Array(n), Q = q.reduce((a, b) => a + b, 0);
  let total = 0, lead = -1;
  for (let k = 0; k < n; k++) {
    const social = rand() < lam;
    let r = rand() * (social ? total + q.length : Q), i = 0;
    for (; i < q.length - 1; i++) { r -= social ? d[i] + 1 : q[i]; if (r < 0) break; }
    const got = rand() < q[i];
    log[k] = got ? i : -1;
    if (got) { d[i]++; total++; if (lead < 0 || d[i] > d[lead]) lead = i; }
  }
  return { d, log, total, lead };
}

function runAll(q, lam, seed) {
  return Array.from({ length: WORLDS }, (_, w) => runWorld(q, lam, mulberry32(seed * 1000 + w * 7919)));
}

const shares = w => w.d.map(x => x / (w.total || 1));
function gini(m) {
  let s = 0;
  for (const a of m) for (const b of m) s += Math.abs(a - b);
  return s / (2 * m.length * m.reduce((a, b) => a + b, 0));
}
function unpredictability(ms) {
  let s = 0, n = 0;
  for (let j = 0; j < ms.length; j++) for (let k = j + 1; k < ms.length; k++)
    for (let i = 0; i < ms[0].length; i++) { s += Math.abs(ms[j][i] - ms[k][i]); n++; }
  return s / n;
}
function stats(worlds) {
  const ms = worlds.map(shares);
  return {
    wins: i => worlds.filter(w => w.lead === i).length,
    winners: new Set(worlds.map(w => w.lead)).size,
    gini: ms.reduce((a, m) => a + gini(m), 0) / ms.length,
    u: unpredictability(ms),
  };
}

// ---------- running ----------
const quality = () => (S.equal ? EQUAL : GRADED);
const setting = lam => SETTINGS.find(s => s.lam === lam);
const finished = () => S.n >= N && !raf;
const over = () => ctl.play.dispatchEvent(new CustomEvent("run-over", { bubbles: true }));

// back to the start of a run at the present setting
function reset() {
  stop();
  S.n = 0; S.only = null;
  S.live = Array.from({ length: WORLDS }, () => ({ d: new Array(K).fill(0), total: 0, lead: -1 }));
  draw();
}

function advance(to) {
  const worlds = S.runs.get(S.lam);
  for (; S.n < to; S.n++) worlds.forEach((w, j) => {
    const i = w.log[S.n], v = S.live[j];
    if (i < 0) return;
    v.d[i]++; v.total++;
    if (v.lead < 0 || v.d[i] > v.d[v.lead]) v.lead = i;
  });
}

function play() {
  if (S.sign == null) return;
  if (raf) { finish(); return; }
  if (S.n >= N) { newRun(); return; }
  start();
}

function start() {
  reset();
  S.runs.set(S.lam, runAll(quality(), S.lam, S.seed));
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { finish(); return; }
  // on a phone, bring the worlds up so the run can be watched
  if (innerWidth < 760) ctl.play.scrollIntoView({ block: "start", behavior: "smooth" });
  const t0 = performance.now();
  const tick = now => {
    const p = Math.max(0, Math.min(1, (now - t0) / RUN_MS));
    advance(Math.floor(N * p ** 1.8));   // slow at first: the early downloads are the ones to watch
    if (p >= 1) { finish(); return; }
    raf = requestAnimationFrame(tick);
    draw();
  };
  raf = requestAnimationFrame(tick);
  draw();
}

function finish() {
  stop();
  if (!S.runs.has(S.lam)) S.runs.set(S.lam, runAll(quality(), S.lam, S.seed));
  advance(N);
  draw();
  over();
}

function stop() { if (raf) cancelAnimationFrame(raf); raf = null; }

// new listeners; earlier results no longer compare
function newRun() {
  if (S.sign == null) return;
  S.seed++;
  S.runs.clear();
  start();
}

function setLam(lam) {
  S.lam = lam;
  ctl.lam.set(lam);
  syncSetting();
  reset();
}

function setEqual(on) {
  S.equal = on;
  S.runs.clear(); S.sweep = null;
  ctl.equal.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.value === (on ? "equal" : "graded"))));
  buildSongs();
  reset();
}

function signSong(i) { S.sign = i; draw(); }

// ---------- controls ----------
function buildControls() {
  const c = root.querySelector(".controls");
  c.innerHTML = `<h2>The market</h2>`;
  ctl = {};
  const row = document.createElement("div"); row.className = "btn-row";
  ctl.play = button("Release the songs", play, "primary"); ctl.play.dataset.tour = "play";
  ctl.again = button("New listeners", newRun); ctl.again.dataset.tour = "again";
  row.append(ctl.play, ctl.again);
  // next to the worlds, not in the side panel: on a phone that sits far below them
  const run = root.querySelector(".ml-run");

  ctl.setting = document.createElement("div"); ctl.setting.className = "control"; ctl.setting.dataset.tour = "setting";
  ctl.setting.innerHTML = `<label><span>Download counts</span></label>`;
  ctl.setting.appendChild(seg(SETTINGS, "hidden", v => setLam(SETTINGS.find(s => s.value === v).lam)));
  ctl.setting.insertAdjacentHTML("beforeend", `<p class="hint">What listeners see: no counts, the counts, or the songs sorted with the most downloaded on top.</p>`);
  run.append(ctl.setting, row);

  ctl.lam = slider({ label: "Social influence, λ", min: 0, max: 1, step: 0.05, value: 0, tour: "lam",
    format: v => v.toFixed(2), hint: "How often a listener chooses by popularity rather than by their own taste.",
    onInput: v => { S.lam = v; syncSetting(); reset(); } });
  c.appendChild(ctl.lam);

  ctl.equal = document.createElement("div"); ctl.equal.className = "control"; ctl.equal.dataset.tour = "equal";
  ctl.equal.innerHTML = `<label><span>The songs are</span></label>`;
  ctl.equal.appendChild(seg([{ label: "Different", value: "graded" }, { label: "Equally good", value: "equal" }], "graded", v => setEqual(v === "equal")));
  c.appendChild(ctl.equal);

  ctl.only = button("Show one world only", () => { S.only = S.only == null ? Math.floor(Math.random() * WORLDS) : null; draw(); });
  ctl.only.dataset.tour = "only";
  c.appendChild(ctl.only);
}

function syncSetting() {
  const cur = setting(S.lam)?.value;
  ctl.setting.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.value === cur)));
}

function buildSongs() {
  const q = quality(), el = root.querySelector(".ml-songs");
  el.replaceChildren(...NAMES.map((name, i) => {
    const b = button("", () => signSong(i), "ml-song");
    b.dataset.song = i;
    b.innerHTML = `<span class="ml-name">${name}</span><span class="ml-q">${Math.round(q[i] * 100)}%</span><span class="ml-bar"><span style="width:${(q[i] / 0.6) * 100}%"></span></span>`;
    return b;
  }));
}

function buildWorlds() {
  root.querySelector(".ml-worlds").innerHTML = Array.from({ length: WORLDS }, (_, j) => `
    <div class="ml-world" data-world="${j}">
      <div class="ml-world-head">World ${j + 1}</div>
      <svg viewBox="0 0 ${BW} ${BH}" role="img"></svg>
      <div class="ml-world-foot"></div>
    </div>`).join("");
}

// ---------- drawing ----------
function draw() {
  if (!root) return;
  drawSongs();
  drawWorlds();
  ctl.play.textContent = raf ? "Skip to the end" : S.n >= N ? "Release again" : "Release the songs";
  ctl.play.disabled = ctl.again.disabled = S.sign == null;
  ctl.only.disabled = !finished();
  ctl.only.textContent = S.only == null ? "Show one world only" : "Show all eight worlds";
  if (raf) return;                       // the rest only changes between runs
  drawReadouts();
  drawCompare();
  drawSweep();
}

function drawSongs() {
  root.querySelectorAll(".ml-song").forEach((b, i) => b.setAttribute("aria-pressed", String(i === S.sign)));
  root.querySelector(".songs-note").innerHTML = S.sign == null
    ? `The percentage is the song's quality: the chance that someone who hears it downloads it. Pick one.`
    : `You signed <b>${NAMES[S.sign]}</b>. ${S.equal ? "All twelve songs are equally good." : "The percentage is the chance that someone who hears the song downloads it."} Pick another to switch.`;
}

const pct = v => `${Math.round(v * 100)}%`;

function drawWorlds() {
  root.querySelector(".worlds-card .chart-legend").innerHTML =
    `<span class="key"><span class="swatch" style="background:${YOURS}"></span>your song</span>
     <span class="key"><span class="swatch" style="background:${WINNER}"></span>in the lead, if not yours</span>
     <span class="key">${S.equal ? "same song order in every world" : "songs in order of quality, best on the left"}</span>`;
  const top = Math.max(200, d3.max(S.live, w => d3.max(w.d)));
  const x = d3.scaleBand(d3.range(K), [4, BW - 4]).padding(0.18), y = d3.scaleLinear([0, top], [BH - 4, 20]);
  root.querySelectorAll(".ml-world").forEach((el, j) => {
    const w = S.live[j], dark = S.only != null && S.only !== j;
    el.classList.toggle("dark", dark);
    const svg = d3.select(el.querySelector("svg"));
    svg.selectAll("*").remove();
    const foot = el.querySelector(".ml-world-foot");
    if (dark) { foot.innerHTML = "&nbsp;"; svg.attr("aria-label", "hidden"); return; }
    svg.attr("aria-label", w.lead < 0 ? `World ${j + 1}: no downloads yet` : `World ${j + 1}: ${NAMES[w.lead]} leads with ${w.d[w.lead]} downloads`);
    svg.append("line").attr("x1", 0).attr("x2", BW).attr("y1", BH - 4).attr("y2", BH - 4).attr("stroke", "var(--ink-soft)");
    w.d.forEach((v, i) => {
      svg.append("rect").attr("x", x(i)).attr("width", x.bandwidth()).attr("y", y(v)).attr("height", BH - 4 - y(v)).attr("rx", 2)
        .attr("fill", i === S.sign ? YOURS : i === w.lead ? WINNER : REST).attr("opacity", i === S.sign || i === w.lead ? 1 : 0.5)
        .append("title").text(`${NAMES[i]}: ${v} downloads`);
    });
    if (w.lead >= 0) svg.append("text").attr("x", x(w.lead) + x.bandwidth() / 2).attr("y", y(w.d[w.lead]) - 4)
      .attr("text-anchor", "middle").attr("font-size", 15).text("★");
    foot.innerHTML = w.lead < 0 ? "&nbsp;" : `★ ${NAMES[w.lead]}, ${pct(w.d[w.lead] / w.total)}`;
    foot.classList.toggle("yours", w.lead === S.sign);
  });
  root.querySelector(".worlds-note").innerHTML = raf ? `${fmt(S.n)} of ${fmt(N)} listeners in each world.`
    : S.sign == null ? "Sign a song first."
    : S.only != null ? `This is all you would see in real life: history runs once. Was ${NAMES[S.live[S.only].lead]} simply the best song?`
    : S.n >= N ? `★ marks the song with the most downloads, with its share of all downloads in that world.`
    : `Nobody has listened yet. ${setting(S.lam)?.value === "hidden" ? "Download counts are hidden: listeners choose for themselves." : `Listeners choose by popularity ${pct(S.lam)} of the time.`}`;
}

function drawReadouts() {
  const el = root.querySelector(".readouts");
  if (S.n < N || S.only != null) { el.innerHTML = ""; return; }
  const st = stats(S.runs.get(S.lam)), won = st.wins(S.sign);
  const rows = [["crowd", "Worlds your song won", `${won} of ${WORLDS}`]];
  if (!S.equal && S.sign !== 0) rows.push(["", `Worlds the best song won`, `${st.wins(0)} of ${WORLDS}`]);
  rows.push(["", "Different winners", st.winners], ["", "Inequality (Gini)", fmt(st.gini, 2)], ["", "Unpredictability", `${fmt(st.u * 100, 1)} points`]);
  el.innerHTML = rows.map(([c, k, v]) => `<div class="readout ${c}"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("");
}

function drawCompare() {
  const t = root.querySelector(".ml-table");
  const lams = [...S.runs.keys()].filter(l => l !== S.lam || S.n >= N).sort((a, b) => a - b);
  if (!lams.length) { t.innerHTML = `<tbody><tr><td>Release the songs at two settings to compare them.</td></tr></tbody>`; return; }
  t.innerHTML = `<thead><tr><th>Download counts</th><th>Your song won</th>${S.equal ? "" : "<th>Best song won</th>"}<th>Different winners</th><th>Inequality</th><th>Unpredictability</th></tr></thead><tbody>`
    + lams.map(l => {
      const st = stats(S.runs.get(l)), s = setting(l);
      return `<tr><td>${s ? s.label : "Custom"} (λ = ${l})</td><td>${st.wins(S.sign)} of ${WORLDS}</td>${S.equal ? "" : `<td>${st.wins(0)} of ${WORLDS}</td>`}<td>${st.winners}</td><td>${fmt(st.gini, 2)}</td><td>${fmt(st.u * 100, 1)} points</td></tr>`;
    }).join("") + "</tbody>";
}

// the share of 400 worlds each song wins, at each strength of influence
const LAMS = d3.range(0, 1.01, 0.1).map(l => Math.round(l * 10) / 10), SWEEP_N = 400;
function sweep(q) {
  const rand = mulberry32(2026);
  return LAMS.map(lam => {
    const wins = new Array(K).fill(0);
    for (let r = 0; r < SWEEP_N; r++) wins[runWorld(q, lam, rand).lead]++;
    return { lam, wins: wins.map(w => w / SWEEP_N) };
  });
}

function drawSweep() {
  const svg = d3.select(root.querySelector("svg.sweep"));
  svg.selectAll("*").remove();
  if (!S.sweep) {
    clearTimeout(sweepTimer);
    sweepTimer = setTimeout(() => { if (root) { S.sweep = sweep(quality()); if (!raf) drawSweep(); } }, 60);
    return;
  }
  const x = d3.scaleLinear([0, 1], [CM.l, CW - CM.r]), y = d3.scaleLinear([0, 1], [CH - CM.b, CM.t]);
  svg.append("g").attr("class", "grid").attr("transform", `translate(${CM.l},0)`)
    .call(d3.axisLeft(y).ticks(4).tickSize(-(CW - CM.l - CM.r)).tickFormat("")).select(".domain").remove();
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${CH - CM.b})`).call(d3.axisBottom(x).ticks(6));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${CM.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(d3.format(".0%")));
  svg.append("text").attr("x", CW - CM.r).attr("y", CH - 6).attr("text-anchor", "end").attr("font-size", 16).style("fill", "var(--ink-soft)").text("social influence, λ");
  svg.append("line").attr("x1", x(S.lam)).attr("x2", x(S.lam)).attr("y1", CM.t).attr("y2", CH - CM.b)
    .attr("stroke", "var(--ink-soft)").attr("stroke-width", 2).attr("stroke-dasharray", "3 5");
  const line = (i, colour) => svg.append("path").datum(S.sweep).attr("fill", "none").attr("stroke", colour).attr("stroke-width", 4)
    .attr("stroke-linejoin", "round").attr("d", d3.line(d => x(d.lam), d => y(d.wins[i])));
  const key = [];
  if (!S.equal && S.sign !== 0) { line(0, "var(--person)"); key.push(["var(--person)", `the best song (${NAMES[0]})`]); }
  if (S.sign != null) { line(S.sign, YOURS); key.push([YOURS, `your song (${NAMES[S.sign]})`]); }
  root.querySelector(".sweep-legend").innerHTML = key.map(([c, l]) => `<span class="key"><span class="swatch" style="background:${c}"></span>${l}</span>`).join("")
    + `<span class="key">dotted: where you are now</span>`;
}

// ---------- guided story ----------
const PLAY = '[data-tour="play"]';
const worldsOf = lam => S.runs.get(lam);
// the finished run at this setting on screen, run at once if the reader skipped or changed something
function storyFinish(lam, only = null) {
  if (S.equal) setEqual(false);
  if (S.sign == null) S.sign = 0;
  if (S.lam !== lam || S.n < N || raf) {
    setLam(lam);
    if (!S.runs.has(lam)) S.runs.set(lam, runAll(quality(), lam, S.seed));
    advance(N);
  }
  S.only = only;
  draw();
}
function storyReady(lam) {
  if (S.equal) setEqual(false);
  if (S.sign == null) S.sign = 0;
  setLam(lam);
}
// a world whose winner is not the best song, for the one-world step
const upset = () => Math.max(0, worldsOf(0.9).findIndex(w => w.lead !== 0));
const ofEight = n => (n === 0 ? "none of the eight worlds" : n === WORLDS ? "all eight worlds" : `${n} of the ${WORLDS} worlds`);

export const story = [
  { target: ".tab-head", setup: () => { S.seed = FIRST_SEED; S.runs.clear(); S.sign = null; if (S.equal) setEqual(false); setLam(0); },
    text: `<p>Hit songs sell many times more than the average song, so it looks as if the best are very different from the rest. Yet experts keep failing to predict which songs will be hits.</p>
           <p>Salganik, Dodds and Watts (2006) asked whether this is because people follow each other. They ran the same music market several times over. Here you can too.</p>` },
  { target: ".songs-card", reveal: [".songs-card"],
    text: `<p>You run a record label, and you have an advantage no real label has: you know how good each song is. The percentage is the chance that someone who hears it downloads it.</p>
           <p><b>Sign one song.</b></p>`,
    waitFor: { event: "click", target: ".ml-songs", until: () => S.sign != null, prompt: "Click the song you want to sign." } },
  { target: ".worlds-card", reveal: [".worlds-card"], setup: () => storyReady(0),
    text: () => `<p>Your songs are released in <b>eight separate worlds</b>: same songs, same kind of listeners, ${fmt(N)} in each. For now nobody can see what others downloaded.</p>
           <p>Your song, ${NAMES[S.sign]}, is in gold. Click <b>Release the songs</b>.</p>`,
    waitFor: { event: "run-over", target: PLAY, until: () => S.lam === 0, prompt: "Click Release the songs, and watch." } },
  { target: ".worlds-card", reveal: [".readouts"], setup: () => storyFinish(0),
    text: () => {
      const st = stats(worldsOf(0)), b = st.wins(0);
      return `<p>The eight worlds look much alike: the better the song, the more downloads. ${NAMES[0]}, the best song, won in <b>${ofEight(b)}</b>.${S.sign ? ` Yours won in ${ofEight(st.wins(S.sign))}.` : ""}</p>`;
    } },
  { target: ".worlds-card", setup: () => storyReady(0.9),
    text: `<p>Now let listeners see what others downloaded, with the most popular songs on top. The setting is now <b>Sorted</b>. The songs are the same.</p>
           <p>Click <b>Release the songs</b>, and watch the first few downloads.</p>`,
    waitFor: { event: "run-over", target: PLAY, until: () => S.lam === 0.9, prompt: "Click Release the songs, and watch." } },
  { target: ".worlds-card", setup: () => { if (!S.runs.has(0)) S.runs.set(0, runAll(quality(), 0, S.seed)); storyFinish(0.9); },
    text: () => {
      const st = stats(worldsOf(0.9)), b = st.wins(0);
      return `<p>The hits are bigger, and they are not the same hits. The best song won in <b>${ofEight(b)}</b>, against ${stats(worldsOf(0)).wins(0)} before.${S.sign ? ` Yours won in ${ofEight(st.wins(S.sign))}.` : ""}</p>
              <p>A song that gets a few early downloads by luck is heard more, so it gets more downloads, so it is heard more still.</p>`;
    } },
  { target: ".worlds-card", setup: () => { storyFinish(0.9); S.only = upset(); draw(); },
    text: () => {
      const w = worldsOf(0.9)[upset()];
      return `<p>In real life you see <b>one world</b>. Here ${NAMES[w.lead]} is the hit, with ${pct(w.d[w.lead] / w.total)} of all downloads.</p>
              <p>It would be easy to explain why: the chorus, the timing, the marketing. Would you have guessed how it did elsewhere?</p>`;
    } },
  { target: ".worlds-card", setup: () => storyFinish(0.9),
    text: () => {
      const w = worldsOf(0.9), j = upset(), lead = w[j].lead, rank = lead + 1;
      const sh = w.map(v => v.d[lead] / v.total);
      return `<p>${NAMES[lead]} ${rank === 1 ? "is the best song" : `is number ${rank} of ${K} on quality`}. It won in ${ofEight(stats(w).wins(lead))}, and its share of downloads ran from <b>${pct(Math.min(...sh))}</b> to <b>${pct(Math.max(...sh))}</b>.</p>
              <p>Knowing a song's quality tells you roughly how it might do, not how it will do.</p>`;
    } },
  { target: ".compare-card", reveal: [".compare-card"],
    text: `<p>The paper's two findings, side by side. With social influence, success is more <b>unequal</b>, and it is more <b>unpredictable</b>: a song's share differs more from one world to the next.</p>` },
  { target: ".sweep-card", reveal: [".sweep-card"],
    text: `<p>Eight worlds is a small sample, so here are 400 at each strength of influence. The more listeners follow the counts, the less often the best song wins. But it still wins more often than any other: quality matters, it just does not settle things.</p>` },
  { target: ['[data-tour="equal"]', '[data-tour="lam"]'], reveal: [".about-card", ".controls"],
    text: `<p><b>Your turn.</b> Make all the songs <b>equally good</b> and release them again. Will there still be hits?</p>
           <p>Then move λ to find how much influence it takes before your song stops being a safe bet.</p>` },
];

// for checking the model outside the page
export const _model = { runWorld, runAll, stats, sweep, GRADED, EQUAL, mulberry32 };
