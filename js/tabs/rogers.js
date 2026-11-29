import * as d3 from "https://cdn.jsdelivr.net/npm/d3@7/+esm";
import { slider, button, seg, fmt } from "../lib/util.js";

// Rogers' paradox (1988), in the textbook form used by Boyd & Richerson (1995) and
// Enquist, Eriksson & Ghirlanda (2007). The same model as the 4.1 slides.
//
// The world is in one of many states, and one behaviour fits the current state. Each
// generation it changes with probability u; after a change every behaviour learned
// before is out of date. Everyone gets a base payoff w; the behaviour that fits adds b.
//   Individual learners pay c and always find the right behaviour.
//   Social learners pay nothing and copy a random member of the last generation: right
//   only if that model was right and the world has not changed since.
//   Critical social learners copy first; if the copy does not work they learn for
//   themselves and pay c.
// Reproduction is proportional to payoff (Wright–Fisher), with a small mutation rate
// among the strategies present.
//
// While social learners are rare they copy individual learners, so they are right with
// chance (1 − u) and earn w + b(1 − u), more than w + b − c whenever c > b·u. As they
// spread they copy each other, the share p of the last generation that was right falls,
// and they stop spreading when w + b(1 − u)p = w + b − c. Then everyone earns, on
// average, what individual learners earn: w + b − c.
const N = 400, COLS = 40, ROWS = N / COLS, GENS = 200, MU = 0.005, START = 0.01;
const W_BASE = 1, B = 1;
// run 6 is a typical run: copiers settle near the equilibrium share
const FIRST_SEED = 6;

const W = 900, H = 316;
const CW = 900, CH = 230, CM = { l: 64, r: 24, t: 16, b: 44 };
const COL = { I: "var(--series-1, #3B4BE4)", S: "var(--series-2, #e2612c)", K: "var(--series-3, #12966a)" };
const NAME = { I: "individual learners", S: "social learners", K: "critical social learners" };

const PRESETS = {
  alone: { social: false, critical: false, c: 0.4, u: 0.2 },
  rogers: { social: true, critical: false, c: 0.4, u: 0.2 },
  critical: { social: true, critical: true, c: 0.4, u: 0.2 },
};

let S, root, ctl, raf = null, last = 0, acc = 0;

export function mount(el) {
  root = el;
  S = { ...PRESETS.alone, preset: "alone", seed: FIRST_SEED, speed: 10, world: null };
  el.innerHTML = `
    <header class="tab-head">
      <h1>Rogers' paradox</h1>
      <p class="question">Learning for yourself costs something. Copying is free. If copying spreads, is the group better off?</p>
    </header>
    <div class="layout">
      <div>
        <div class="card stage-card">
          <svg class="pop" viewBox="0 0 ${W} ${H}" role="img" aria-label="The population: one dot per person, coloured by how they learn"></svg>
          <div class="chart-legend pop-legend" style="justify-content:center;margin-top:.3rem"></div>
        </div>
        <div class="readouts"></div>
        <div class="card chart-card model-card">
          <h2>How the model works</h2>
          <p class="note" style="margin-top:0"><b>The world.</b> At any time, one behaviour is the right one. Think of a village where, each generation, one crop grows best in the fields. Each generation there is a chance <b>u</b> that conditions change and a different behaviour becomes the right one. Nobody is told when this happens.</p>
          <p class="note"><b>Payoffs.</b> Everyone gets a base payoff of 1, whatever they do: it stands for the rest of life. The right behaviour adds <b>b</b> = 1. Learning for yourself costs <b>c</b>, taken off the payoff.</p>
          <p class="note"><b>Children.</b> Each generation has ${N} people. The next generation is drawn in proportion to payoff, so people who earn more have more children, and children learn the way their parent learned. A way of learning that pays more spreads.</p>
          <p class="note"><b>Three ways to learn.</b> <span style="color:var(--series-1)">●</span> <b>Individual learners</b> find the right behaviour by trial and error. They pay c and are always right. <span style="color:var(--series-2)">●</span> <b>Social learners</b> copy a random person from the last generation. They pay nothing, and are right only if that person was right and the world has not changed since. <span style="color:var(--series-3)">●</span> <b>Critical social learners</b> copy first, check whether it works, and if it does not, learn for themselves and pay c.</p>
        </div>
        <div class="card chart-card formula-card">
          <h2>What each strategy can expect to earn next generation</h2>
          <div class="formula"></div>
        </div>
        <p class="note why"></p>
        <div class="card chart-card shares-card">
          <h2>Who is in the population</h2>
          <div class="chart-legend shares-legend"></div>
          <svg class="shares" viewBox="0 0 ${CW} ${CH}" role="img"></svg>
        </div>
        <div class="card chart-card pay-card">
          <h2>Mean payoff</h2>
          <div class="chart-legend pay-legend"></div>
          <svg class="pay" viewBox="0 0 ${CW} ${CH}" role="img"></svg>
        </div>
        <div class="card chart-card about-card">
          <h2>Rogers, and the way out</h2>
          <p class="note" style="margin-top:0">Alan Rogers (1988) asked whether culture, learning from others, must make a population better adapted. His model said no. Copiers spread because they save the cost of learning, but they live off what individual learners find out. When copying is common, copiers mostly copy other copiers, and their information goes out of date together whenever the world changes. They spread until copying pays no more than learning, and at that point the population earns what it would have earned with no copying at all.</p>
          <p class="note">Boyd and Richerson (1995) showed that culture can raise average fitness only if it makes individual learning cheaper or more accurate, for example when people learn for themselves only when copying lets them down. Enquist, Eriksson and Ghirlanda (2007) called these <b>critical social learners</b>: copy first, and learn for yourself if the copy does not work.</p>
          <p class="note">In Rendell and colleagues' tournament (2010), the winning strategy also learned mostly by copying, and timed its learning to drops in payoff, a sign that the world had changed.</p>
        </div>
      </div>
      <div class="card controls"></div>
    </div>`;
  buildControls();
  applyPreset("alone");
}

export function onKey(k) {
  if (k === "r") runAgain();
  if (k === "c") changeNow();
}
export function unmount() { stop(); root = null; }

// ---------- the model (no d3 here, so it can be tested on its own) ----------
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

const present = P => ["I", ...(P.social ? ["S"] : []), ...(P.critical ? ["K"] : [])];

function newWorld(P, seed) {
  const rand = mulberry32(seed);
  const strat = new Array(N).fill("I");
  // a few of each other strategy present, in random places
  for (const t of present(P).slice(1)) {
    let k = Math.round(START * N);
    while (k > 0) { const i = Math.floor(rand() * N); if (strat[i] === "I") { strat[i] = t; k--; } }
  }
  // generation 0 has just learned: everyone's behaviour fits the world
  const w = { rand, strat, right: new Array(N).fill(true), t: 0, changes: 0, changed: false, sum: 0, hist: [], force: false };
  record(w, null);
  return w;
}

function counts(strat) {
  const n = { I: 0, S: 0, K: 0 };
  for (const s of strat) n[s]++;
  return n;
}

function record(w, pay) {
  const n = counts(w.strat);
  const pRight = w.right.filter(Boolean).length / N;
  w.hist.push({ t: w.t, I: n.I / N, S: n.S / N, K: n.K / N, pay, avg: w.t ? w.sum / w.t : null, changed: w.changed, pRight });
}

// one generation: the world may change, everyone learns, earns, and has children
function stepWorld(w, P) {
  const { rand } = w;
  w.changed = w.force || rand() < P.u;
  w.force = false;
  if (w.changed) { w.changes++; w.right.fill(false); }
  const right = new Array(N), pay = new Array(N);
  let total = 0;
  for (let i = 0; i < N; i++) {
    const s = w.strat[i];
    const copied = w.right[Math.floor(rand() * N)];
    if (s === "I") { right[i] = true; pay[i] = W_BASE + B - P.c; }
    else if (s === "S") { right[i] = copied; pay[i] = W_BASE + (copied ? B : 0); }
    else { right[i] = true; pay[i] = W_BASE + B - (copied ? 0 : P.c); }
    total += pay[i];
  }
  const mean = total / N;
  w.sum += mean;
  // the next generation is drawn in proportion to payoff
  const cum = []; let acc = 0;
  for (let i = 0; i < N; i++) { acc += pay[i]; cum.push(acc); }
  const types = present(P), strat = new Array(N), kids = new Array(N);
  for (let i = 0; i < N; i++) {
    const r = rand() * acc;
    let lo = 0, hi = N - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m + 1; else hi = m; }
    strat[i] = w.strat[lo]; kids[i] = right[lo];
    if (types.length > 1 && rand() < MU) strat[i] = types[Math.floor(rand() * types.length)];
  }
  // what is on screen is this generation: who learned how, and who was right
  w.screenStrat = w.strat; w.screenRight = right;
  w.strat = strat; w.right = kids;
  w.t++;
  // the record holds this generation's shares (before reproduction) and payoff
  const n = counts(w.screenStrat);
  w.hist.push({ t: w.t, I: n.I / N, S: n.S / N, K: n.K / N, pay: mean, avg: w.sum / w.t, changed: w.changed,
    pRight: right.filter(Boolean).length / N });
  return mean;
}

// Rogers' equilibrium with individual and social learners only: the share p of social
// learners who are right solves w + b(1 − u)p = w + b − c, and the share of social learners
// x then satisfies p = (1 − x) / (1 − (1 − u)x). Copiers cannot invade when c ≤ b·u.
function equilibrium(P) {
  if (P.c <= B * P.u) return 0;
  if (P.u <= 0) return 1;
  const p = (1 - P.c / B) / (1 - P.u);
  return Math.min(1, Math.max(0, (1 - p) / (1 - (1 - P.u) * p)));
}

// ---------- running ----------
const params = () => ({ social: S.social, critical: S.critical, c: S.c, u: S.u });
const done = () => S.world.t >= GENS;

function reset() { stop(); S.world = newWorld(params(), S.seed); draw(); }
function runAgain() { S.seed++; reset(); }
function step() { stop(); if (!done()) { stepWorld(S.world, params()); draw(); } }
function changeNow() {
  if (!S.world || done()) return;
  S.world.force = true;
  stepWorld(S.world, params());
  draw();
}

const over = () => root?.querySelector('[data-tour="play"]')?.dispatchEvent(new CustomEvent("run-over", { bubbles: true }));

function toggle() { raf ? stop() : start(); }
function start() {
  if (done()) reset();
  ctl.play.textContent = "Pause";
  last = performance.now(); acc = 0;
  const tick = now => {
    acc += ((now - last) / 1000) * S.speed; last = now;
    let k = 0;
    while (acc >= 1 && k < 30 && !done()) { stepWorld(S.world, params()); acc -= 1; k++; }
    if (k) draw();
    if (done()) { stop(); draw(); over(); return; }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}
function stop() {
  if (raf) cancelAnimationFrame(raf);
  raf = null;
  if (ctl?.play) ctl.play.textContent = "Play";
}

function applyPreset(name) {
  Object.assign(S, PRESETS[name], { preset: name, seed: FIRST_SEED });
  ctl.c.set(S.c); ctl.u.set(S.u);
  syncToggles();
  reset();
}

function syncToggles() {
  for (const [k, el] of [["social", ctl.social], ["critical", ctl.critical]])
    el.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.value === (S[k] ? "on" : "off"))));
}

// switching a strategy on mid-run brings in a few newcomers who use it; switching it off
// turns its users into individual learners. The run goes on.
function setStrategy(key, on) {
  S[key] = on;
  S.preset = Object.keys(PRESETS).find(k => ["social", "critical", "c", "u"].every(q => PRESETS[k][q] === S[q])) ?? null;
  syncToggles();
  // before the first generation, just start again with the new mix
  if (S.world.t === 0) { reset(); return; }
  S.preset = null;
  const t = key === "social" ? "S" : "K", w = S.world;
  if (on) {
    let k = Math.round(START * N), guard = 0;
    while (k > 0 && guard++ < 10 * N) { const i = Math.floor(w.rand() * N); if (w.strat[i] === "I") { w.strat[i] = t; k--; } }
  } else w.strat.forEach((s, i) => { if (s === t) w.strat[i] = "I"; });
  syncToggles();
  draw();
}

function buildControls() {
  const c = root.querySelector(".controls");
  c.innerHTML = `<h2>The population</h2>`;
  ctl = {};
  const row = document.createElement("div"); row.className = "btn-row";
  ctl.play = button("Play", toggle, "primary"); ctl.play.dataset.tour = "play";
  row.appendChild(ctl.play);
  row.appendChild(button("Step", step)); row.lastChild.dataset.tour = "step";
  row.appendChild(button("Reset", reset)); row.lastChild.dataset.tour = "reset";
  row.appendChild(button("Run again", runAgain)); row.lastChild.dataset.tour = "again";
  c.appendChild(row);
  ctl.change = button("Change the world now", changeNow);
  ctl.change.dataset.tour = "change";
  c.appendChild(ctl.change);
  ctl.speed = slider({ label: "Speed", min: 2, max: 40, step: 1, value: S.speed, tour: "speed",
    format: v => `${v} generations/s`, hint: `A run is ${GENS} generations.`, onInput: v => { S.speed = v; } });
  c.appendChild(ctl.speed);

  const toggleCtl = (key, label, hint) => {
    const el = document.createElement("div"); el.className = "control"; el.dataset.tour = key;
    el.innerHTML = `<label><span>${label}</span></label>`;
    el.appendChild(seg([{ label: "On", value: "on" }, { label: "Off", value: "off" }], S[key] ? "on" : "off", v => setStrategy(key, v === "on")));
    el.insertAdjacentHTML("beforeend", `<p class="hint">${hint}</p>`);
    return el;
  };
  ctl.social = toggleCtl("social", "Social learners", "Copy a random member of the last generation, for free.");
  ctl.critical = toggleCtl("critical", "Critical social learners", "Copy first. If the copy does not work, learn for yourself and pay the cost.");
  c.append(ctl.social, ctl.critical);

  ctl.c = slider({ label: "Cost of learning for yourself, c", min: 0.05, max: 0.95, step: 0.05, value: 0.4, tour: "c",
    format: v => v.toFixed(2), hint: "The right behaviour is worth b = 1, on top of a base payoff of 1.",
    onInput: v => { S.c = v; S.preset = null; draw(); } });
  ctl.u = slider({ label: "Chance the world changes, u", min: 0, max: 0.5, step: 0.01, value: 0.2, tour: "u",
    format: v => `${Math.round(v * 100)}%`, hint: "Each generation. After a change, everything learned before is out of date.",
    onInput: v => { S.u = v; S.preset = null; draw(); } });
  c.append(ctl.c, ctl.u);

  const note = document.createElement("p"); note.className = "note";
  note.innerHTML = `${N} people per generation. Each generation the world may change, everyone learns in their own way and earns a payoff, and the next generation is drawn in proportion to payoff: strategies that earn more have more children. A few children (${MU * 100}%) switch to another strategy at random.
    <br><br>This is the textbook version of Rogers' model (Boyd and Richerson, 1995), the same as on the session slides.`;
  c.appendChild(note);
  ctl.seed = document.createElement("p"); ctl.seed.className = "note"; ctl.seed.style.margin = "0";
  c.appendChild(ctl.seed);
}

// ---------- drawing ----------
function draw() {
  if (!root) return;
  ctl.seed.textContent = `Run ${S.seed}. Reset replays it; Run again draws a new one.`;
  drawPop();
  drawReadouts();
  drawFormula();
  drawShares();
  drawPay();
}

function drawPop() {
  const svg = d3.select(root.querySelector("svg.pop"));
  svg.selectAll("*").remove();
  const w = S.world;
  const strat = w.screenStrat || w.strat, right = w.screenRight || w.right;
  // sorted into bands, so the shares can be read off the grid
  const order = { I: 0, K: 1, S: 2 };
  const people = strat.map((s, i) => ({ s, ok: right[i] }))
    .sort((a, b) => order[a.s] - order[b.s] || (b.ok - a.ok));
  const gap = 21.5, x0 = (W - (COLS - 1) * gap) / 2, y0 = 92;
  people.forEach((p, k) => {
    const col = Math.floor(k / ROWS), row = k % ROWS;
    svg.append("circle").attr("cx", x0 + col * gap).attr("cy", y0 + row * gap).attr("r", 8)
      .attr("fill", p.ok ? COL[p.s] : "var(--card)").attr("stroke", COL[p.s]).attr("stroke-width", p.ok ? 0 : 2.5);
  });
  svg.append("text").attr("class", "hand").attr("x", W / 2).attr("y", 34).attr("text-anchor", "middle").attr("font-size", 32)
    .text(w.t ? `Generation ${w.t} · the world has changed ${w.changes} time${w.changes === 1 ? "" : "s"}` : "Generation 0 · everyone has just learned the right behaviour");
  if (w.t && w.changed)
    svg.append("text").attr("class", "hand").attr("x", W / 2).attr("y", 68).attr("text-anchor", "middle").attr("font-size", 24)
      .style("fill", "var(--wrong)").text("The world just changed: everything copied from the last generation is out of date");
  drawPopLegend();
}

// a dot like the ones in the grid: filled when the behaviour is right, hollow when out of date
const dot = (colour, ok) => `<span aria-hidden="true" style="display:inline-block;width:15px;height:15px;border-radius:50%;box-sizing:border-box;vertical-align:-2px;margin-right:.35rem;background:${ok ? colour : "var(--card)"};border:${ok ? "0" : `2.5px solid ${colour}`}"></span>`;
function drawPopLegend() {
  const items = [[COL.I, true, "individual learner (always right)"]];
  if (S.social) items.push([COL.S, true, "social learner, right"], [COL.S, false, "social learner, out of date"]);
  if (S.critical) items.push([COL.K, true, "critical social learner"]);
  root.querySelector(".pop-legend").innerHTML = items.map(([c, ok, label]) => `<span class="key">${dot(c, ok)}${label}</span>`).join("");
}

const last1 = () => S.world.hist[S.world.hist.length - 1];
const ref = () => W_BASE + B - S.c;

function drawReadouts() {
  const w = S.world, h = last1();
  const rows = [];
  if (S.social) rows.push(["", "Social learners", `${Math.round(h.S * 100)}%`]);
  if (S.critical) rows.push(["", "Critical social learners", `${Math.round(h.K * 100)}%`]);
  rows.push([h.pay == null ? "" : h.pay >= ref() ? "truth" : "wrong", "Mean payoff, this generation", h.pay == null ? "–" : fmt(h.pay, 2)]);
  const avgCls = h.avg == null ? "" : h.avg > ref() + 0.05 ? "truth" : h.avg < ref() - 0.05 ? "wrong" : "crowd";
  rows.push([avgCls, `Average payoff so far (no copying: ${fmt(ref(), 2)})`, h.avg == null ? "–" : fmt(h.avg, 2)]);
  root.querySelector(".readouts").innerHTML = rows.map(([c, k, v]) =>
    `<div class="readout ${c}"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("");

  const el = root.querySelector(".why");
  let note = "";
  if (done()) {
    const tail = w.hist.slice(-100), mS = d3.mean(tail, d => d.S), mK = d3.mean(tail, d => d.K);
    const avg = h.avg, diff = avg - ref();
    const verdict = Math.abs(diff) < 0.05 ? `${Math.abs(diff) < 0.01 ? "about the same as" : diff > 0 ? "only a little more than" : "only a little less than"} a population with no copying at all (${fmt(ref(), 2)})`
      : diff > 0 ? `more than a population with no copying at all (${fmt(ref(), 2)})` : `less than a population with no copying at all (${fmt(ref(), 2)})`;
    if (!S.social && !S.critical)
      note = `Everyone learned for themselves, paid ${fmt(S.c, 2)} every generation, and was always right. The average payoff is ${fmt(avg, 2)}.`;
    else if (S.social && !S.critical)
      note = `Over the last 100 generations, ${Math.round(mS * 100)}% of the population were social learners, close to Rogers' equilibrium of ${Math.round(equilibrium(S) * 100)}%. The average payoff over the run was ${fmt(avg, 2)}: ${verdict}.`;
    else
      note = `Over the last 100 generations, ${Math.round(mK * 100)}% were critical social learners and ${Math.round(mS * 100)}% plain social learners. The average payoff over the run was ${fmt(avg, 2)}: ${verdict}.`;
  }
  el.innerHTML = note; el.hidden = !note;
}

function drawFormula() {
  const w = S.world;
  // p: the share of the last generation whose behaviour fitted; a copier is right if its
  // model was right and the world does not change
  const p = w.t ? (w.screenRight.filter(Boolean).length / N) : 1;
  const ind = W_BASE + B - S.c, soc = W_BASE + B * (1 - S.u) * p;
  const eq = equilibrium(S);
  const better = soc > ind + 1e-9 ? "Copying pays more, so social learners spread." : soc < ind - 1e-9 ? "Learning pays more, so social learners shrink." : "The two pay the same.";
  let eqText;
  if (S.c <= B * S.u) eqText = `Here c ≤ u, so copying does not pay even when everyone else learns: social learners cannot spread.`;
  else if (S.u === 0) eqText = `The world never changes, so copies never go out of date: social learners can take over.`;
  else eqText = `They stop spreading when the two are equal. Rogers' equilibrium, for this c and u: <b>${Math.round(eq * 100)}%</b> social learners.`;
  root.querySelector(".formula").innerHTML = `
    <p class="equation"><span>individual learner:</span><span>1 + 1 − c =</span><span class="div">${fmt(ind, 2)}</span></p>
    <p class="equation"><span>social learner:</span><span>1 + 1 · (1 − u) · p =</span><span class="avg">${fmt(soc, 2)}</span></p>
    <p class="note" style="margin-top:.2rem"><i>p</i> is the share of this generation whose behaviour fits the world, the people the next generation will copy: now ${Math.round(p * 100)}%. ${S.social ? better : ""} ${S.social && !S.critical ? eqText : ""}</p>`;
}

function axes(svg, y, yFormat) {
  const x = d3.scaleLinear([0, GENS], [CM.l, CW - CM.r]);
  svg.append("g").attr("class", "grid").attr("transform", `translate(${CM.l},0)`)
    .call(d3.axisLeft(y).ticks(4).tickSize(-(CW - CM.l - CM.r)).tickFormat("")).select(".domain").remove();
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${CH - CM.b})`).call(d3.axisBottom(x).ticks(6));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${CM.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(d3.format(yFormat)));
  svg.append("text").attr("x", CW - CM.r).attr("y", CH - 4).attr("text-anchor", "end").attr("font-size", 15).style("fill", "var(--ink-soft)").text("generation");
  return x;
}

function refLine(svg, y, v, colour, label, below = false) {
  svg.append("line").attr("x1", CM.l).attr("x2", CW - CM.r).attr("y1", y(v)).attr("y2", y(v))
    .attr("stroke", colour).attr("stroke-width", 2).attr("stroke-dasharray", "7 6");
  svg.append("text").attr("class", "hand").attr("x", CW - CM.r - 4).attr("y", below ? y(v) + 21 : y(v) - 6)
    .attr("text-anchor", "end").attr("font-size", 22).style("fill", colour)
    .attr("stroke", "var(--card)").attr("stroke-width", 5).attr("stroke-linejoin", "round").style("paint-order", "stroke")
    .text(label);
}

function drawShares() {
  const keys = present(S);
  root.querySelector(".shares-legend").innerHTML = keys.map(t =>
    `<span class="key"><span class="swatch" style="background:${COL[t]}"></span>${NAME[t]}</span>`).join("")
    + (S.social && !S.critical ? `<span class="key"><span class="swatch dashed"></span>Rogers' equilibrium</span>` : "");
  const svg = d3.select(root.querySelector("svg.shares"));
  svg.selectAll("*").remove();
  const y = d3.scaleLinear([0, 1], [CH - CM.b, CM.t]);
  const x = axes(svg, y, ".0%");
  // social learners at the bottom, so their share reads straight off the axis
  const stack = d3.stack().keys(["S", "K", "I"])(S.world.hist);
  svg.append("g").selectAll("path").data(stack).join("path").attr("fill", s => COL[s.key]).attr("opacity", 0.85)
    .attr("d", d3.area().x(d => x(d.data.t)).y0(d => y(d[0])).y1(d => y(d[1])));
  if (S.social && !S.critical) {
    const eq = equilibrium(S);
    refLine(svg, y, eq, "var(--ink)", `Rogers' equilibrium: ${Math.round(eq * 100)}%`, eq > 0.85);
  }
}

function drawPay() {
  root.querySelector(".pay-legend").innerHTML =
    `<span class="key"><span class="swatch" style="background:var(--series-0);opacity:.6"></span>each generation</span>
     <span class="key"><span class="swatch" style="background:var(--accent)"></span>average so far</span>
     <span class="key"><span class="swatch dashed"></span>a population of individual learners</span>`;
  const svg = d3.select(root.querySelector("svg.pay"));
  svg.selectAll("*").remove();
  const y = d3.scaleLinear([1, 2], [CH - CM.b, CM.t]);
  const x = axes(svg, y, ".1f");
  const hist = S.world.hist.filter(d => d.pay != null);
  // the generations in which the world changed
  svg.append("g").selectAll("line").data(hist.filter(d => d.changed)).join("line")
    .attr("x1", d => x(d.t)).attr("x2", d => x(d.t)).attr("y1", CM.t).attr("y2", CH - CM.b)
    .attr("stroke", "var(--wrong)").attr("stroke-width", 1).attr("opacity", 0.25);
  refLine(svg, y, ref(), "var(--series-0)", `no copying: ${fmt(ref(), 2)}`, ref() < 1.85);
  svg.append("path").datum(hist).attr("fill", "none").attr("stroke", "var(--series-0)").attr("stroke-width", 2).attr("opacity", 0.6)
    .attr("stroke-linejoin", "round").attr("d", d3.line(d => x(d.t), d => y(Math.max(1, d.pay))));
  svg.append("path").datum(hist).attr("fill", "none").attr("stroke", "var(--accent)").attr("stroke-width", 4)
    .attr("stroke-linejoin", "round").attr("d", d3.line(d => x(d.t), d => y(d.avg)));
}

// ---------- guided story ----------
const STORY_SPEED = 20;
function storyPreset(name) {
  applyPreset(name);
  S.speed = STORY_SPEED; ctl.speed.set(STORY_SPEED);
}
// make sure the finished run of a preset is on screen; if the reader went Back, skipped
// ahead or moved a slider, run it again at once
function storyFinish(name) {
  const want = PRESETS[name];
  const same = S.preset === name && S.seed === FIRST_SEED && done()
    && ["social", "critical", "c", "u"].every(k => S[k] === want[k]);
  if (same) return;
  storyPreset(name);
  while (!done()) stepWorld(S.world, params());
  draw();
}
const tailMean = (k, n = 100) => d3.mean(S.world.hist.slice(-n), d => d[k]);
const PLAY = '[data-tour="play"]';
const waitRun = (until, prompt) => ({ event: "run-over", target: PLAY, until, prompt });

export const story = [
  { target: ".tab-head", setup: () => storyPreset("alone"),
    text: `<p><b>The question.</b> People learn a lot by copying others. Copying is cheap, so it seems obvious that a group where people copy each other does better than one where everyone works things out alone.</p>
           <p>Alan Rogers (1988) built a simple model that says this is not true. This walkthrough builds his model one piece at a time, then shows what goes wrong and how it can be fixed.</p>` },
  { target: [".model-card", '[data-tour="u"]'], reveal: [".model-card", ".controls"],
    text: `<p><b>The world.</b> At any time, one behaviour is the right one. Think of a village where, each generation, one crop grows best in the fields.</p>
           <p>Each generation there is a chance <b>u</b> that conditions change, and a different crop becomes the right one. Here u = 20%: on average the world changes once every five generations. Nobody is told when it happens.</p>` },
  { target: [".model-card"],
    text: `<p><b>Payoffs.</b> Everyone gets a base payoff of 1, whatever they plant. It stands for the rest of life, so being wrong costs something but is not fatal. Planting the right crop adds <b>b</b> = 1.</p>
           <p><b>Payoff decides children.</b> The next generation is drawn in proportion to payoff, and children learn the way their parent learned. So whichever way of learning pays more becomes more common over the generations.</p>` },
  { target: [".stage-card", '[data-tour="c"]'], reveal: [".stage-card", ".readouts"],
    text: `<p><b>Individual learners</b> find the right crop by trial and error, say by testing a few plots. This costs <b>c</b> = 0.4 of their payoff, and they are always right. Each earns 1 + 1 − 0.4 = <b>1.6</b>.</p>
           <p>Each dot is one person. For now all ${N} are individual learners: blue and filled, because they are right. This population earns 1.6 every generation, whatever the world does. Keep that number in mind: it is the benchmark.</p>` },
  { target: ['[data-tour="social"]', PLAY], reveal: [".shares-card"],
    text: `<p><b>Social learners</b> skip the trials. Each picks a random person from the last generation and plants what they planted. Copying is free.</p>
           <p>It works only if the person copied was right <i>and</i> the world has not changed since. A social learner with the wrong crop is drawn hollow.</p>
           <p>A few appear. Turn <b>Social learners</b> on, then click <b>Play</b>.</p>`,
    waitFor: waitRun(() => S.social && !S.critical, "Turn Social learners on, then Play, and wait for generation 200.") },
  { target: [".stage-card", ".shares-card"], setup: () => storyFinish("rogers"),
    text: () => `<p>Social learners spread quickly at first, then stopped spreading. Their share rises and falls with the changes in the world. Over the last 100 generations it averaged ${Math.round(tailMean("S") * 100)}%.</p>
                 <p>Why did copying not take over, if it is free?</p>` },
  { target: ".formula-card", reveal: [".formula-card"],
    text: `<p><b>Why they stop.</b> A social learner earns 1 + 1 · (1 − u) · <i>p</i>, where <i>p</i> is the share of people they might copy who are right.</p>
           <p>When social learners are rare, almost everyone they copy is an individual learner, so <i>p</i> is close to 1. They are right whenever the world has not changed: 80% of the time. They earn 1.8, more than 1.6, so they spread.</p>
           <p>As they spread, they increasingly copy other social learners, some of whom are out of date, so <i>p</i> falls. When their payoff falls to 1.6 they stop spreading. Rogers calls that point the equilibrium: here, ${Math.round(equilibrium(PRESETS.rogers) * 100)}% social learners.</p>` },
  { target: [".stage-card", '[data-tour="change"]'], reveal: [".pay-card"],
    text: `<p>Now watch what happens when the world changes. Click <b>Change the world now</b>.</p>`,
    waitFor: { event: "click", target: '[data-tour="change"]', prompt: "Click Change the world now." },
    setup: () => { storyPreset("rogers"); for (let i = 0; i < 120; i++) stepWorld(S.world, params()); while (S.world.changed && !done()) stepWorld(S.world, params()); draw(); } },
  { target: [".stage-card", ".pay-card"],
    text: () => `<p>Every social learner went hollow at once. They all copied the last generation, and what the last generation knew is now out of date. Individual learners paid to learn this generation, so they are still right.</p>
                 <p>The mean payoff fell to ${fmt(last1().pay, 2)}. On the payoff chart, the faint red lines mark every change in this run.</p>` },
  { target: ".pay-card", setup: () => storyFinish("rogers"),
    text: () => `<p><b>The paradox.</b> Between changes, a population with social learners earns more than 1.6. Just after each change it earns less. Averaged over the whole run it earned ${fmt(S.world.hist[GENS].avg, 2)}, close to the 1.6 of a population where nobody copies. (Most runs end a little above 1.6, because the population rarely sits exactly at the equilibrium.)</p>
                 <p>Copying spread because it paid each person who did it. But the group as a whole gained almost nothing. Social learners live off what individual learners find out, and add nothing of their own.</p>` },
  { target: ['[data-tour="critical"]', PLAY], setup: () => storyPreset("rogers"),
    text: `<p><b>The way out</b> (Enquist, Eriksson and Ghirlanda, 2007). <b>Critical social learners</b> copy first, then check whether the copy works. If it does, they paid nothing. If it does not, they learn for themselves and pay c.</p>
           <p>Turn <b>Critical social learners</b> on, then click <b>Play</b>.</p>`,
    waitFor: waitRun(() => S.social && S.critical, "Turn Critical social learners on, then Play, and wait for generation 200.") },
  { target: [".shares-card", ".pay-card"], setup: () => storyFinish("critical"),
    text: () => `<p>Critical learners took over: ${Math.round(tailMean("K") * 100)}% of the population over the last 100 generations. The average payoff was ${fmt(S.world.hist[GENS].avg, 2)}, well above 1.6.</p>
                 <p>They pay to learn only when copying lets them down, which is just after the world changes. So the population's knowledge stays up to date, and copying stays worth doing. Rendell's tournament winner did something similar: it learned when its payoffs dropped.</p>` },
  { target: ['[data-tour="c"]', '[data-tour="u"]'], reveal: [".about-card"], setup: () => storyPreset("rogers"),
    text: `<p><b>Your turn.</b> The two sliders are the model's two parameters. <b>c</b> is how expensive it is to learn for yourself. <b>u</b> is how often the world changes.</p>
           <p>Try making the world never change (u = 0). Then try making learning cheap, with c below u. The formula card says what to expect before you click Play.</p>` },
];

// for checking the model outside the page
export const _model = { newWorld, stepWorld, equilibrium, PRESETS, GENS, N };
