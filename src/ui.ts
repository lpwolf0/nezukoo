import { PICK_OPTIONS } from "./pickOptions.js";

const groups = [...new Set(PICK_OPTIONS.map((o) => o.group))];
const PICK_BOXES = groups
  .map((g) => `<fieldset><legend>${g}</legend>${PICK_OPTIONS.filter((o) => o.group === g)
    .map((o) => `<label class="pick"><input type="checkbox" name="g-pick" value="${o.key}" checked><span>${o.label}</span></label>`)
    .join("")}</fieldset>`)
  .join("");

/** Single-page web interface served at "/". Self-contained: no external assets. */
export const INDEX_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SportyBet tools</title>
<style>
  :root { --bg:#0b0d10; --panel:#12161b; --line:#1f262e; --text:#e6e9ed; --muted:#8a94a0; --accent:#5ee0a0; --bad:#ff7a7a; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif; }
  main { max-width:1500px; margin:0 auto; padding:28px 18px 60px; }
  h1 { font-size:20px; margin:0 0 4px; font-weight:600; }
  .sub { color:var(--muted); margin:0 0 22px; }
  .controls { display:flex; flex-wrap:wrap; gap:10px; align-items:flex-end; background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:14px; }
  label { display:flex; flex-direction:column; gap:5px; color:var(--muted); font-size:12px; }
  input, select { background:#0b0e12; color:var(--text); border:1px solid var(--line); border-radius:8px; padding:9px 10px; font:inherit; min-width:120px; }
  input:focus, select:focus { outline:none; border-color:var(--accent); }
  button, a.btn { background:var(--accent); color:#06110b; border:0; border-radius:8px; padding:10px 16px; font:inherit; font-weight:600; cursor:pointer; text-decoration:none; display:inline-block; }
  button:disabled { opacity:.5; cursor:wait; }
  a.btn.ghost { background:transparent; color:var(--text); border:1px solid var(--line); }
  a.btn.ghost[aria-disabled="true"] { opacity:.4; pointer-events:none; }
  .spacer { flex:1; }
  .status { margin:16px 2px; color:var(--muted); min-height:20px; }
  .status.err { color:var(--bad); }
  .tablewrap { overflow:auto; max-height:75vh; background:var(--panel); border:1px solid var(--line); border-radius:12px; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { text-align:left; padding:8px 9px; border-top:1px solid var(--line); vertical-align:top; }
  thead th { position:sticky; top:0; background:var(--panel); border-top:0; border-bottom:1px solid var(--line); color:var(--muted); font-size:11px; cursor:pointer; user-select:none; vertical-align:bottom; }
  thead th:hover { color:var(--text); }
  td.r, th.r { text-align:right; font-variant-numeric:tabular-nums; }
  td.r, td.nw { white-space:nowrap; }
  td.odds { color:var(--accent); }
  .teams { min-width:260px; font-size:12px; line-height:1.5; }
  .teams div { white-space:nowrap; }
  .form { min-width:250px; font-size:12px; }
  .form span { color:var(--muted); }
  .lines { display:grid; grid-template-columns:repeat(3, max-content); gap:2px 14px; font-size:12px; color:var(--muted); font-variant-numeric:tabular-nums; white-space:nowrap; }
  .tabs { display:flex; flex-wrap:wrap; gap:6px; margin:0 0 18px; }
  .tabs button { background:transparent; color:var(--muted); border:1px solid var(--line); }
  .tabs button.on { background:var(--panel); color:var(--text); border-color:var(--accent); }
  .panel[hidden] { display:none; }
  .note { color:var(--muted); font-size:12px; margin:8px 2px 0; }
  body.light { --bg:#ffffff; --panel:#ffffff; --line:#e5e7eb; --text:#171a1f; --muted:#667085; --accent:#12834f; --bad:#c0271f; }
  body.light input, body.light select { background:#fff; }
  body.light button, body.light a.btn { color:#fff; }
  body.light .tabs button { color:var(--muted); } body.light .tabs button.on { color:var(--text); }
  .an { max-width:680px; margin:0 auto; }
  .antitle { font-size:24px; margin:0 0 4px; }
  .center { text-align:center; }
  #c-form { padding:20px; }
  #c-form h3 { margin:0 0 4px; font-size:17px; }
  #c-form .sub { margin-bottom:14px; }
  button.wide { width:100%; margin-top:12px; }
  .guide { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-top:16px; }
  .guide div { border-radius:10px; padding:10px; font-size:12px; }
  .guide b { display:block; margin-bottom:3px; }
  .guide span { color:var(--text); }
  @media (max-width:520px) { .guide { grid-template-columns:1fr; } }
  #c-code { text-transform:uppercase; }
  #c-code::placeholder { text-transform:none; }
  button.ghost, body.light button.ghost, body.light a.btn.ghost { background:transparent; color:var(--text); border:1px solid var(--line); }
  button:disabled.go { cursor:default; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:14px; padding:14px; margin:12px 0; box-shadow:0 1px 3px rgba(16,24,40,.06); }
  .row { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
  .muted { color:var(--muted); font-size:12px; }
  .pill { border-radius:999px; padding:3px 10px; font-size:11px; font-weight:700; text-transform:uppercase; }
  .keep { color:#12834f; background:#e7f6ee; } .review { color:#a85b07; background:#fdf1df; } .remove { color:#c0271f; background:#fdeceb; }
  .moderate { color:#a85b07; background:#fdf1df; } .low { color:#12834f; background:#e7f6ee; } .high { color:#c0271f; background:#fdeceb; }
  .tiles { display:grid; grid-template-columns:repeat(4,1fr); gap:8px; margin:10px 0; }
  .tile { background:rgba(127,127,127,.09); border-radius:10px; padding:8px; text-align:center; color:var(--muted); font-size:11px; text-transform:uppercase; }
  .tile b { display:block; font-size:20px; color:var(--text); }
  .tile.k b { color:#12834f; } .tile.v b { color:#a85b07; } .tile.x b { color:#c0271f; }
  .teamsline { font-size:16px; font-weight:600; margin:10px 0 2px; }
  .pickline { margin:6px 0; } .pickline b { color:var(--accent); }
  .why { font-size:13px; margin:8px 0; }
  .watch { margin:8px 0; padding:8px 10px; border-radius:10px; background:#fdf1df; color:#7a4206; font-size:12px; }
  .subtabs { display:flex; gap:6px; margin:10px 0 8px; }
  .subtabs button, body.light .subtabs button { background:transparent; color:var(--muted); border:1px solid var(--line); padding:5px 10px; font-size:12px; }
  .subtabs button.on, body.light .subtabs button.on { color:var(--text); border-color:var(--accent); }
  .probbar { display:flex; height:10px; border-radius:6px; overflow:hidden; margin:4px 0; }
  .probbar i:nth-child(1) { background:#2563eb; } .probbar i:nth-child(2) { background:#9ca3af; } .probbar i:nth-child(3) { background:#d97706; }
  .probkey { display:flex; justify-content:space-between; gap:8px; font-size:12px; color:var(--muted); margin-bottom:8px; }
  .scroll { max-height:220px; overflow:auto; }
  .scroll tr.mine td { font-weight:700; color:var(--accent); }
  .newcode { border-color:var(--accent); }
  .newcode b { font-size:26px; letter-spacing:2px; color:var(--accent); margin-right:6px; user-select:all; }
  .warn { color:var(--bad); margin:8px 0 0; }
  .spin { width:26px; height:26px; margin:4px auto 10px; border-radius:50%; border:3px solid var(--line); border-top-color:var(--accent); animation:spin .8s linear infinite; }
  @keyframes spin { to { transform:rotate(360deg); } }
  [hidden] { display:none !important; }
  .top { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:14px; }
  #flakes { position:fixed; inset:0; width:100%; height:100%; pointer-events:none; z-index:20; }
  body:not(.light) .keep, body:not(.light) .low { color:#5ee0a0; background:#10291d; }
  body:not(.light) .review, body:not(.light) .moderate, body:not(.light) .watch { color:#f2b45c; background:#2d2110; }
  body:not(.light) .remove, body:not(.light) .high { color:#ff8b8b; background:#301716; }
  body:not(.light) .tile.k b { color:#5ee0a0; } body:not(.light) .tile.v b { color:#f2b45c; } body:not(.light) .tile.x b { color:#ff8b8b; }
  .checks { font-size:12px; color:var(--muted); margin:8px 0; }
  .picks { display:grid; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); gap:10px; margin:10px 0; }
  .picks fieldset { border:1px solid var(--line); border-radius:12px; margin:0; padding:6px 12px 10px; min-width:0; }
  .picks legend { color:var(--muted); font-size:12px; padding:0 4px; }
  label.pick { flex-direction:row; align-items:center; gap:8px; color:var(--text); font-size:14px; padding:4px 0; cursor:pointer; }
  label.pick input { min-width:0; width:16px; height:16px; accent-color:var(--accent); }
</style>
</head>
<body>
<canvas id="flakes" aria-hidden="true" hidden></canvas>
<main>
  <header class="top"><h1>SportyBet tools</h1><span class="spacer"></span><button class="ghost" id="snow" aria-pressed="false">Let it snow</button><button class="ghost" id="theme">Light mode</button><a class="btn ghost" href="/logout">Sign out</a></header>
  <div class="tabs">
    <button id="t-b" class="on">Basketball totals</button>
    <button id="t-f">Football picks</button>
    <button id="t-d">Draw leagues</button>
    <button id="t-c">Bet analysis</button>
    <button id="t-o">Daily 3 odds</button>
    <button id="t-g">Bet builder</button>
  </div>
  <section class="panel" id="p-b" >
  <p class="sub">Highest and lowest half-time, full-time, quarter and lowest-scoring-quarter (LSQ) point lines per match, with Over odds, plus recent team scoring.</p>
  <div class="controls">
    <label>From (WAT)<input id="b-date" type="date"></label>
    <label>To (WAT)<input id="b-to" type="date"></label>
    <label>League or country contains<input id="b-league" type="text" placeholder="e.g. NBA"></label>
    <span class="spacer"></span>
    <a id="b-csv" class="btn ghost" aria-disabled="true" href="#" >Download CSV</a>
    <button id="b-go">Fetch</button>
  </div>
  <div id="b-status" class="status"></div>
  <div id="b-results" hidden>
    <div class="tablewrap"><table>
      <thead><tr id="b-head"></tr></thead>
      <tbody id="b-rows"></tbody>
    </table></div>
    <p class="note" id="b-note"></p>
  </div>
  </section>
  <section class="panel" id="p-f" hidden>
  <p class="sub">Main markets for every football match on the date: 1X2, Double Chance, Over/Under 2.5 and GG/NG.</p>
  <div class="controls">
    <label>From (WAT)<input id="f-date" type="date"></label>
    <label>To (WAT)<input id="f-to" type="date"></label>
    <label>League or country contains<input id="f-league" type="text" placeholder="e.g. England"></label>
    <span class="spacer"></span>
    <a id="f-csv" class="btn ghost" aria-disabled="true" href="#" download="football.csv">Download CSV</a>
    <button id="f-go">Fetch</button>
  </div>
  <div id="f-status" class="status"></div>
  <div id="f-results" hidden>
    <div class="tablewrap"><table>
      <thead><tr id="f-head"></tr></thead>
      <tbody id="f-rows"></tbody>
    </table></div>
    <p class="note" id="f-note"></p>
  </div>
  </section>
  <section class="panel" id="p-d" hidden>
  <p class="sub">Leagues playing on the date, ranked by Draw odds, with each league's recent draw rate. Click a heading to sort.</p>
  <div class="controls">
    <label>From (WAT)<input id="d-date" type="date"></label>
    <label>To (WAT)<input id="d-to" type="date"></label>
    <label>League or country contains<input id="d-league" type="text" placeholder="e.g. England"></label>
    <span class="spacer"></span>
    <a id="d-csv" class="btn ghost" aria-disabled="true" href="#" download="draw-leagues.csv">Download CSV</a>
    <button id="d-go">Fetch</button>
  </div>
  <div id="d-status" class="status"></div>
  <div id="d-results" hidden>
    <div class="tablewrap"><table>
      <thead><tr id="d-head"></tr></thead>
      <tbody id="d-rows"></tbody>
    </table></div>
    <p class="note" id="d-note"></p>
  </div>
  </section>
  <section class="panel an" id="p-c" hidden>
  <h2 class="antitle">Bet analysis</h2>
  <p class="sub">Paste a booking code. Each pick comes back as keep, review or remove.</p>
  <p class="muted center">These help you decide. They are not a guarantee. Bet responsibly (18+).</p>
  <div class="card" id="c-form">
    <h3>Check a booking code</h3>
    <p class="sub">One code, or a few separated by commas. SportyBet codes work here.</p>
    <label>Booking code<input id="c-code" type="text" placeholder="Paste a code" autocomplete="off" spellcheck="false"></label>
    <button id="c-go" class="wide">Analyse this slip</button>
    <div class="guide">
      <div class="keep"><b>KEEP</b><span>The pick looks sound.</span></div>
      <div class="review"><b>REVIEW</b><span>Mixed. Read it before you leave it in.</span></div>
      <div class="remove"><b>REMOVE</b><span>A weak pick. Drop it, then make a new code.</span></div>
    </div>
  </div>
  <div id="c-status" class="status"></div>
  <div id="c-wait" class="card" hidden style="text-align:center"><div class="spin"></div><b>Starting analysis</b><div class="muted" id="c-waittext"></div></div>
  <div id="c-results" hidden>
    <div class="card row"><span class="pill remove" id="c-tag"></span><span class="muted" id="c-active"></span><span class="spacer"></span><button class="go" id="c-new">New code</button><button class="ghost" id="c-over">Start over</button></div>
    <div id="c-out" class="card newcode" hidden></div>
    <div class="card" id="c-slip"></div>
    <div class="row"><b>Picks</b><span class="spacer"></span><select id="c-sort"><option value="safe">Safer picks first</option><option value="risk">Riskier picks first</option><option value="time">By kickoff</option></select></div>
    <div class="row" style="margin-top:8px"><button class="ghost" id="c-weak" hidden></button><button class="ghost" id="c-undo" hidden></button></div>
    <div class="card muted" id="c-empty" hidden></div>
    <div id="c-legs"></div>
    <p class="note" id="c-note"></p>
  </div>
  </section>
  <section class="panel an" id="p-o" hidden>
  <h2 class="antitle">Daily 3 odds</h2>
  <p class="sub">Verified football picks between your dates, combined to about 3.00 odds. A slip like this loses more often than it wins. 18+.</p>
  <div class="controls"><label>From (WAT)<input id="o-date" type="date"></label>
    <label>To (WAT)<input id="o-to" type="date"></label></div>
  <button id="o-go">Get picks</button>
  <div id="o-status" class="status"></div>
  <div id="o-out"></div>
  </section>
  <section class="panel an" id="p-g" hidden>
  <h2 class="antitle">Bet builder</h2>
  <p class="sub">Choose your total odds, dates and the types of pick you want. One pick per match. No slip is guaranteed. 18+.</p>
  <div class="controls"><label>Total odds<input id="g-odds" type="number" value="5" min="1.2" max="1000" step="0.1"></label>
    <label>From (WAT)<input id="g-date" type="date"></label>
    <label>To (WAT)<input id="g-to" type="date"></label></div>
  <div class="row" style="margin-top:14px"><b>Pick types</b><span class="spacer"></span><button class="ghost" id="g-all">Select all</button><button class="ghost" id="g-none">Clear</button></div>
  <div class="picks">${PICK_BOXES}</div>
  <button id="g-go" class="wide">Build slip</button>
  <div id="g-status" class="status" role="status"></div>
  <div id="g-out"></div>
  </section>

</main>
<script>
(function () {
  var token = new URLSearchParams(location.search).get("token") || "";
  var headers = token ? { Authorization: "Bearer " + token } : {};

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function odds(v) { return v == null ? "" : Number(v).toFixed(2); }
  function cls(t) { return t === "n" || t === "p" ? "r" : t === "o" ? "r odds" : t === "t" ? "nw" : ""; }
  // "Label: Q1 40 · Q2 38" on its own line; nothing when no value exists.
  function qline(label, pairs) {
    var parts = pairs.filter(function (p) { return p[1] != null; }).map(function (p) { return p[0] + " " + esc(p[1]); });
    return parts.length ? "<br>" + label + ": " + parts.join(" &middot; ") : "";
  }
  function span(b) { return b.dateTo && b.dateTo !== b.date ? b.date + " to " + b.dateTo : b.date; }
  function tomorrow() { return new Date(Date.now() + 3600000 + 86400000).toISOString().slice(0, 10); }

  // Column types: n number, o odds, p percent, t no-wrap text, w wrapping text,
  // f recent form block, l list of lines.
  var basketCols = [
    ["sn", "S/N", "n"], ["date", "DATE", "t"], ["kickoff", "KICKOFF TIME", "t"],
    ["league", "LEAGUE", "w"], ["home", "HOME", "w"], ["away", "AWAY", "w"],
    ["homeTotal", "HOME RECENT", "f"], ["awayTotal", "AWAY RECENT", "f"],
    ["htHigh", "HT HIGHEST", "n"], ["htHighOdds", "HT HIGHEST ODDS", "o"],
    ["htLow", "HT LOWEST", "n"], ["htLowOdds", "HT LOWEST ODDS", "o"], ["htOthers", "HT OTHER LINES (line @ Over odds)", "l"],
    ["ftHigh", "FT HIGHEST", "n"], ["ftHighOdds", "FT HIGHEST ODDS", "o"],
    ["ftLow", "FT LOWEST", "n"], ["ftLowOdds", "FT LOWEST ODDS", "o"], ["ftOthers", "FT OTHER LINES (line @ Over odds)", "l"],
    ["lsqHigh", "LSQ HIGHEST", "n"], ["lsqHighOdds", "LSQ HIGHEST ODDS", "o"],
    ["lsqLow", "LSQ LOWEST", "n"], ["lsqLowOdds", "LSQ LOWEST ODDS", "o"], ["lsqOthers", "LSQ OTHER LINES (line @ Over odds)", "l"]
  ];
  ["q1", "q2", "q3", "q4"].forEach(function (q) {
    var n = q.toUpperCase();
    basketCols.push([q + "High", n + " HIGHEST", "n"], [q + "HighOdds", n + " HIGHEST ODDS", "o"],
      [q + "Low", n + " LOWEST", "n"], [q + "LowOdds", n + " LOWEST ODDS", "o"], [q + "Others", n + " OTHER LINES (line @ Over odds)", "l"]);
  });
  var footballCols = [
    ["sn", "S/N", "n"], ["date", "DATE", "t"], ["kickoff", "KICKOFF TIME", "t"],
    ["country", "COUNTRY", "w"], ["league", "LEAGUE", "w"], ["home", "HOME", "w"], ["away", "AWAY", "w"],
    ["h", "HOME (1)", "o"], ["d", "DRAW (X)", "o"], ["a", "AWAY (2)", "o"],
    ["dc1x", "1X", "o"], ["dc12", "12", "o"], ["dcx2", "X2", "o"],
    ["over25", "OVER 2.5", "o"], ["under25", "UNDER 2.5", "o"], ["gg", "GG", "o"], ["ng", "NG", "o"]
  ];
  var drawCols = [
    ["sn", "RANK", "n"], ["country", "COUNTRY", "w"], ["league", "LEAGUE", "w"], ["teams", "TEAMS PLAYING (X = draw odds)", "m"], ["matches", "MATCHES", "n"],
    ["avgDrawOdds", "AVG DRAW ODDS", "o"], ["lowestDrawOdds", "LOWEST DRAW ODDS", "o"],
    ["pastGames", "PAST GAMES", "n"], ["pastDraws", "PAST DRAWS", "n"], ["drawRate", "PAST DRAW RATE", "p"]
  ];

  function makeTab(cfg) {
    var p = cfg.id;
    var $ = function (x) { return document.getElementById(p + "-" + x); };
    var data = [], cols = cfg.cols, sort = { k: "sn", dir: 1 };
    $("date").value = tomorrow();
    $("to").value = tomorrow();
    // Keep the two dates in order: moving one past the other drags the other along.
    $("date").addEventListener("change", function () { if (!$("to").value || $("to").value < $("date").value) $("to").value = $("date").value; });
    $("to").addEventListener("change", function () { if (!$("date").value || $("to").value < $("date").value) $("date").value = $("to").value; });
    function dateParams() {
      var q = new URLSearchParams({ date: $("date").value });
      if ($("to").value && $("to").value !== $("date").value) q.set("to", $("to").value);
      return q;
    }

    function pickColumns() {
      cols = cfg.cols.filter(function (c) {
        return !cfg.hideEmpty || !cfg.hideEmpty.test(c[0]) || data.some(function (r) { return r[c[0]] != null && r[c[0]] !== ""; });
      });
      $("head").innerHTML = cols.map(function (c) {
        return '<th class="' + (c[2] === "n" || c[2] === "o" || c[2] === "p" ? "r" : "") + '" data-k="' + c[0] + '">' + c[1] + "</th>";
      }).join("");
    }
    $("head").addEventListener("click", function (ev) {
      var th = ev.target.closest("th");
      if (!th) return;
      var k = th.getAttribute("data-k");
      var col = cfg.cols.filter(function (c) { return c[0] === k; })[0];
      if (!col || col[2] === "l" || col[2] === "f" || col[2] === "m") return;
      sort = { k: k, dir: sort.k === k ? -sort.dir : (col[2] === "p" ? -1 : 1) };
      renderTable();
    });

    function renderTable() {
      var k = sort.k, d = sort.dir;
      var rows = data.slice().sort(function (a, b) {
        var x = a[k], y = b[k];
        if (x == null && y == null) return a.sn - b.sn;
        if (x == null) return 1;
        if (y == null) return -1;
        return x < y ? -d : x > y ? d : a.sn - b.sn;
      });
      $("rows").innerHTML = rows.map(function (r, i) {
        return "<tr>" + cols.map(function (c) {
          if (c[2] === "f") {
            var s = c[0].slice(0, 4), n = r[s + "Games"];
            if (!n) return '<td class="nw">&ndash;</td>';
            var ht = r[s + "HtTotal"];
            return '<td><div class="form"><b>Avg total ' + esc(r[s + "Total"]) + "</b>" + (ht == null ? "" : " &middot; HT " + esc(ht)) +
              "<br>Scored " + esc(r[s + "Scored"]) + " &middot; conceded " + esc(r[s + "Conceded"]) +
              qline("Quarter avg", [["Q1", r[s + "AvgQ1"]], ["Q2", r[s + "AvgQ2"]], ["Q3", r[s + "AvgQ3"]], ["Q4", r[s + "AvgQ4"]]]) +
              (r[s + "LsqLast"] ? "<br>Lowest qtr (LSQ): avg " + esc(r[s + "LsqAvg"]) + " &middot; min " + esc(r[s + "LsqMin"]) + "<br><span>last: " + esc(r[s + "LsqLast"]) + "</span>" : "") +
              qline("Lowest totals", [["FT", r[s + "LowFt"]], ["HT", r[s + "LowHt"]], ["Q1", r[s + "LowQ1"]], ["Q2", r[s + "LowQ2"]], ["Q3", r[s + "LowQ3"]], ["Q4", r[s + "LowQ4"]]]) +
              "<br><span>Last " + esc(n) + ": " + esc(r[s + "Scores"].split(" | ").join(", ")) + "</span></div></td>";
          }
          if (c[2] === "m") {
            var ms = r[c[0]] ? r[c[0]].split(" | ") : [];
            return '<td><div class="teams">' + ms.map(function (x) { return "<div>" + esc(x) + "</div>"; }).join("") + "</div></td>";
          }
          if (c[2] === "l") {
            var items = r[c[0]] ? r[c[0]].split(" | ") : [];
            return '<td><div class="lines">' + items.map(function (x) { return "<span>" + esc(x.replace("@", " @ ")) + "</span>"; }).join("") + "</div></td>";
          }
          var raw = r[c[0]];
          var v = c[0] === "sn" ? i + 1 : c[2] === "o" ? odds(raw) : c[2] === "p" ? (raw == null ? "" : raw + "%") : raw;
          return '<td class="' + cls(c[2]) + '">' + esc(v) + "</td>";
        }).join("") + "</tr>";
      }).join("");
    }

    // CSV built in the browser from the rows shown (football and draw tabs).
    function browserCsv() {
      var cell = function (v) { v = v == null ? "" : String(v); return /[",\\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
      var lines = [cfg.cols.map(function (c) { return cell(c[1]); }).join(",")];
      data.forEach(function (r) {
        lines.push(cfg.cols.map(function (c) { return cell(r[c[0]]); }).join(","));
      });
      return "﻿" + lines.join("\\n") + "\\n";
    }

    function setStatus(msg, isErr) { $("status").textContent = msg; $("status").className = "status" + (isErr ? " err" : ""); }

    async function load() {
      var q = dateParams();
      if ($("league").value.trim()) q.set("league", $("league").value.trim());
      $("go").disabled = true;
      setStatus("Fetching from SportyBet...");
      try {
        var res = await fetch(cfg.api + "?" + q.toString(), { headers: headers });
        var body = await res.json();
        if (!res.ok || body.success === false || body.error) {
          var e = body.error || {};
          throw new Error((e.message || "Request failed (" + res.status + ")") + (e.action ? " " + e.action : ""));
        }
        data = (cfg.rows ? body[cfg.rows] : body.fixtures) || [];
        if (cfg.rows) data.forEach(function (r, i) { r.sn = i + 1; });
        sort = { k: "sn", dir: 1 };
        pickColumns();
        renderTable();
        $("results").hidden = false;
        if (cfg.serverCsv) {
          var cq = dateParams();
          if ($("league").value.trim()) cq.set("league", $("league").value.trim());
          if (token) cq.set("token", token);
          $("csv").href = cfg.serverCsv + "?" + cq.toString();
        } else {
          $("csv").href = URL.createObjectURL(new Blob([browserCsv()], { type: "text/csv" }));
          $("csv").setAttribute("download", cfg.file + "_" + $("date").value + ($("to").value !== $("date").value ? "_" + $("to").value : "") + ".csv");
        }
        $("csv").setAttribute("aria-disabled", "false");
        $("note").textContent = body.note || "";
        setStatus(cfg.status(body) + (body.staleNote ? " WARNING: " + body.staleNote : ""));
      } catch (err) {
        $("results").hidden = true;
        $("csv").setAttribute("aria-disabled", "true");
        setStatus(err.message || String(err), true);
      } finally {
        $("go").disabled = false;
      }
    }
    $("go").addEventListener("click", load);
  }

  makeTab({
    id: "b", api: "/api/basketball", serverCsv: "/basketball.csv", cols: basketCols, hideEmpty: /^(q[1-4]|lsq)/,
    status: function (b) {
      var extra = b.fixturesWithoutHtLine ? " - " + b.fixturesWithoutHtLine + " without a first-half line" : "";
      if (b.historyNote) extra += ". " + b.historyNote.replace(/[.]$/, "");
      if (b.quarterNote) extra += ". " + b.quarterNote.replace(/[.]$/, "");
      return b.fixturesOnDate + " matches, " + span(b) + " (times in WAT)" + extra + ".";
    }
  });
  makeTab({
    id: "f", api: "/api/football", cols: footballCols, file: "football",
    status: function (b) { return b.matches + " football matches, " + span(b) + " (times in WAT)."; }
  });
  makeTab({
    id: "d", api: "/api/draws", rows: "leagues", cols: drawCols, file: "draw-leagues",
    status: function (b) {
      return b.leagues.length + " leagues across " + b.matches + " matches, " + span(b) + ". " + (b.historyNote || "");
    }
  });

  (function () {
    var $ = function (x) { return document.getElementById("c-" + x); };
    var code = "", picks = [], keep = {}, open = {}, h2h = {}, gone = 0, removed = [], busy = false, version = 0, run = 0;

    function setStatus(msg, isErr) { $("status").textContent = msg; $("status").className = "status" + (isErr ? " err" : ""); }
    async function api(url, init) {
      var res = await fetch(url, init || { headers: headers });
      var body = await res.json();
      if (!res.ok || body.error) {
        var e = body.error || {};
        throw new Error((e.message || (typeof e === "string" ? e : "Request failed (" + res.status + ")")) + (e.action ? " " + e.action : ""));
      }
      return body;
    }
    // Accept a bare code or a pasted share link.
    function typedCode() {
      return $("code").value.split(",").map(function (x) {
        var v = x.trim(), at = v.indexOf("shareCode=");
        return (at < 0 ? v : v.slice(at + 10).split("&")[0]).toUpperCase();
      }).filter(Boolean).join(",");
    }
    function kept() { return picks.filter(function (p) { return keep[p.key]; }); }
    function money(v) { return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
    function tile(cls, n, label) { return '<div class="tile ' + cls + '"><b>' + n + "</b>" + label + "</div>"; }

    function summary() {
      var k = kept();
      var count = function (f, v) { return k.filter(function (p) { return p[f] === v; }).length; };
      var total = k.reduce(function (t, p) { return t * (p.odds || 1); }, 1);
      var priced = k.every(function (p) { return p.odds != null; });
      var level = k.some(function (p) { return p.risk === "high"; }) ? "high" : k.some(function (p) { return p.risk === "moderate"; }) ? "moderate" : "low";
      var all = k.length && k.every(function (p) { return p.chance != null; }) ? k.reduce(function (t, p) { return t * p.chance; }, 1) : null;
      $("active").textContent = k.length + " active";
      var weak = count("verdict", "remove");
      $("weak").hidden = !weak;
      $("weak").textContent = "Remove weak picks (" + weak + ")";
      $("undo").hidden = k.length === picks.length;
      $("undo").textContent = "Undo remove";
      $("empty").hidden = k.length > 0;
      $("empty").textContent = picks.length ? "You removed every pick." : "No pick in this code is still available.";
      $("slip").innerHTML = '<div class="row"><b>This slip</b><span class="spacer"></span>' + (k.length ? '<span class="pill ' + level + '">' + level + " risk</span>" : "") + "</div>" +
        '<div class="tiles">' + tile("", k.length, "Picks") + tile("k", count("verdict", "keep"), "Keep") + tile("v", count("verdict", "review"), "Review") + tile("x", count("verdict", "remove"), "Remove") + "</div>" +
        '<div class="muted">' + count("risk", "low") + " safe - " + count("risk", "moderate") + " moderate - " + count("risk", "high") + " high</div>" +
        '<div style="margin-top:6px">' + (k.length && priced ? "Total odds " + money(total) : "") +
        '<div class="muted">' + k.filter(function (p) { return p.verified; }).length + " of " + k.length + " picks verified</div>" +
        (all != null ? '<div class="muted">Chance that all of them win: ' + (all < 0.001 ? "under 0.1" : (all * 100).toFixed(1)) + "%</div>" : "") + "</div>";
      var seen = {}, twice = 0;
      k.forEach(function (p) { seen[p.eventId] = (seen[p.eventId] || 0) + 1; if (seen[p.eventId] === 2) twice++; });
      if (twice) $("slip").innerHTML += '<div class="warn">' + twice + (twice === 1 ? " match has" : " matches have") + " more than one pick. SportyBet may not accept them together.</div>";
      $("new").disabled = busy || !k.length;
    }

    function bar(label, c, p) {
      if (!c) return "";
      return '<div class="muted">' + label + '</div><div class="probbar"><i style="width:' + c.home + '%"></i><i style="width:' + c.draw + '%"></i><i style="width:' + c.away + '%"></i></div>' +
        '<div class="probkey"><span>' + esc(p.home) + " " + c.home + "%</span><span>Draw " + c.draw + "%</span><span>" + esc(p.away) + " " + c.away + "%</span></div>";
    }
    function panel(p) {
      var tab = open[p.key] && open[p.key].tab || "prob";
      if (tab === "table") {
        if (!p.table.length) return '<div class="muted">No league table for this match.</div>';
        return '<div class="scroll"><table><tr><th>#</th><th>Team</th><th class="r">P</th><th class="r">GD</th><th class="r">Pts</th></tr>' + p.table.map(function (r) {
          return '<tr class="' + (r.mine ? "mine" : "") + '"><td>' + esc(r.position) + "</td><td>" + esc(r.team) + '</td><td class="r">' + esc(r.played) + '</td><td class="r">' + esc(r.goalDiff) + '</td><td class="r">' + esc(r.points) + "</td></tr>";
        }).join("") + "</table></div>";
      }
      if (tab === "h2h") {
        var h = h2h[p.key];
        if (!h) return '<div class="muted">Loading...</div>';
        if (!h.matches.length) return '<div class="muted">' + esc(h.note) + "</div>";
        return '<div class="scroll"><table>' + h.matches.map(function (m) {
          return '<tr><td class="nw">' + esc(m.date) + "</td><td>" + esc(m.home) + '</td><td class="nw"><b>' + esc(m.score) + "</b></td><td>" + esc(m.away) + "</td></tr>";
        }).join("") + "</table></div>";
      }
      return bar("Full time", p.fullTime, p) + bar("Half time", p.halfTime, p) || '<div class="muted">No win chances for this match.</div>';
    }

    function card(p, i) {
      var tab = open[p.key] && open[p.key].tab || "prob";
      var long = !!(open[p.key] && open[p.key].long);
      var why = long || p.why.length <= 160 ? p.why : p.why.slice(0, 160) + "...";
      return '<div class="card leg" data-key="' + esc(p.key) + '">' +
        '<div class="row"><span class="pill ' + p.verdict + '">' + p.verdict + '</span><span class="muted">Pick ' + (i + 1) + " of " + kept().length + "</span>" +
        '<span class="spacer"></span><b>' + (!p.open ? "" : p.chance == null ? "Not verified" : Math.round(p.chance * 100) + "%") + '</b><span class="muted">' + (p.open ? (p.verified ? "chance - " : "") + p.risk + " risk" : "closed") + "</span></div>" +
        '<div class="teamsline">' + (p.home ? esc(p.home) + " vs " + esc(p.away) : esc(p.eventId)) + "</div>" +
        '<div class="muted">' + esc([p.league, p.date + " " + p.kickoff].filter(function (x) { return x.trim(); }).join(" - ")) + "</div>" +
        '<div class="pickline">' + esc(p.market) + " - <b>" + esc(p.pick) + "</b> @ " + (odds(p.odds) || "-") + "</div>" +
        '<div class="why">' + esc(why) + (p.why.length > 160 ? ' <a href="#" data-act="more">' + (long ? "Show less" : "Show more") + "</a>" : "") + "</div>" +
        (p.open && p.checks.length ? '<div class="checks">' + p.checks.map(function (c) {
          return "<div><b>" + esc(c.name) + "</b>: " + esc(c.detail) + (c.chance == null ? "" : " (" + Math.round(c.chance * 100) + "%)") + "</div>";
        }).join("") + "</div>" : "") +
        (p.watch.length ? '<div class="watch"><b>Watch</b><br>' + p.watch.map(esc).join("<br>") + "</div>" : "") +
        (p.open ? '<div class="subtabs">' + [["prob", "Probability"], ["h2h", "H2H"], ["table", "Table"]].map(function (t) {
          return '<button data-act="tab" data-tab="' + t[0] + '" class="' + (tab === t[0] ? "on" : "") + '">' + t[1] + "</button>";
        }).join("") + "</div>" + panel(p) +
          '<div class="row" style="margin-top:8px"><span class="spacer"></span><button class="ghost" data-act="remove">Remove</button></div>' : "") +
        "</div>";
    }

    function ordered() {
      var how = $("sort").value;
      return kept().sort(function (a, b) {
        if (a.open !== b.open) return a.open ? -1 : 1;
        if (how === "time") return a.startTimeMs - b.startTimeMs;
        var rank = { keep: 0, review: 1, remove: 2 };
        var d = rank[a.verdict] - rank[b.verdict] || (b.chance || 0) - (a.chance || 0);
        return how === "risk" ? -d : d;
      });
    }
    // Called after picks leave or return: a code already shown is now out of date.
    function changed() { version++; $("out").hidden = true; setStatus(""); render(); }
    function render() { $("legs").innerHTML = ordered().map(card).join(""); summary(); }
    function redraw(p) {
      var list = ordered();
      var el = Array.prototype.filter.call($("legs").children, function (x) { return x.getAttribute("data-key") === p.key; })[0];
      if (el) el.outerHTML = card(p, list.indexOf(p));
    }

    function reset() {
      run++;
      version++;
      $("results").hidden = true;
      $("out").hidden = true;
      $("wait").hidden = true;
      $("form").hidden = false;
      $("go").disabled = false;
      setStatus("");
    }

    async function load() {
      var wanted = typedCode();
      if (!wanted) return setStatus("Type a booking code first.", true);
      reset();
      var mine = run;
      $("go").disabled = true;
      $("form").hidden = true;
      $("wait").hidden = false;
      $("waittext").textContent = "Reading the code...";
      try {
        var first = await api("/api/code?code=" + encodeURIComponent(wanted));
        if (mine !== run) return;
        $("waittext").textContent = "Checking form, table and price for " + first.picks.length + " games. A long slip can take a minute.";
        var body = await api("/api/code/analyse?code=" + encodeURIComponent(first.bookingCode));
        if (mine !== run) return;
        code = body.bookingCode;
        picks = body.picks.filter(function (p) { return p.open; });
        gone = body.picks.length - picks.length;
        keep = {}; open = {}; h2h = {}; removed = [];
        picks.forEach(function (p) { keep[p.key] = true; });
        $("tag").textContent = code;
        $("note").textContent = body.note + (gone ? " " + gone + (gone === 1 ? " unavailable pick is" : " unavailable picks are") + " not shown." : "");
        render();
        $("results").hidden = false;
      } catch (err) {
        if (mine === run) { $("form").hidden = false; setStatus(err.message || String(err), true); }
      } finally {
        if (mine === run) { $("wait").hidden = true; $("go").disabled = false; }
      }
    }

    async function rebook() {
      var asked = version;
      busy = true;
      summary();
      $("out").hidden = true;
      setStatus("Creating the new code...");
      try {
        var body = await api("/api/code/rebook", {
          method: "POST",
          headers: Object.assign({ "Content-Type": "application/json" }, headers),
          body: JSON.stringify({ code: code, keep: kept().map(function (p) { return p.key; }) })
        });
        if (asked !== version) return setStatus("Your picks changed while the code was being made. Press New code again.");
        $("out").innerHTML = '<div class="muted">Your new code</div><div class="row"><b>' + esc(body.bookingCode) + '</b><button class="ghost" id="c-copy">Copy</button> ' +
          (body.shareURL.indexOf("http") === 0 ? '<a class="btn ghost" target="_blank" rel="noopener" href="' + esc(body.shareURL) + '">Open on SportyBet</a>' : "") +
          '</div><div class="muted">' + esc(body.selectionCount) + " picks" + (body.totalOdds ? " - total odds " + money(body.totalOdds) : "") + "</div>" +
          body.warnings.map(function (w) { return '<p class="warn">' + esc(w) + "</p>"; }).join("");
        $("out").hidden = false;
        $("copy").addEventListener("click", function () {
          var btn = this;
          // The clipboard is only available on https or localhost.
          if (!navigator.clipboard) { btn.textContent = "Select the code to copy"; return; }
          navigator.clipboard.writeText(body.bookingCode).then(function () { btn.textContent = "Copied"; }, function () { btn.textContent = "Select the code to copy"; });
        });
        setStatus("New code ready.");
        $("out").scrollIntoView({ block: "nearest" });
      } catch (err) {
        setStatus(err.message || String(err), true);
      } finally {
        busy = false;
        summary();
      }
    }

    $("go").addEventListener("click", load);
    $("code").addEventListener("keydown", function (ev) { if (ev.key === "Enter" && !$("go").disabled) load(); });
    $("new").addEventListener("click", rebook);
    $("over").addEventListener("click", function () { reset(); $("code").value = ""; $("code").focus(); });
    $("sort").addEventListener("change", render);
    $("undo").addEventListener("click", function () {
      (removed.pop() || []).forEach(function (k) { keep[k] = true; });
      changed();
    });
    $("weak").addEventListener("click", function () {
      var weak = kept().filter(function (p) { return p.verdict === "remove"; }).map(function (p) { return p.key; });
      weak.forEach(function (k) { keep[k] = false; });
      removed.push(weak);
      changed();
    });
    $("legs").addEventListener("click", function (ev) {
      var el = ev.target.closest("[data-act]");
      if (!el) return;
      ev.preventDefault();
      var key = el.closest(".leg").getAttribute("data-key");
      var p = picks.filter(function (x) { return x.key === key; })[0];
      var act = el.getAttribute("data-act");
      var st = open[key] || (open[key] = { tab: "prob", long: false });
      if (act === "more") st.long = !st.long;
      if (act === "remove") {
        keep[key] = false;
        removed.push([key]);
        return changed();
      }
      if (act === "tab") {
        st.tab = el.getAttribute("data-tab");
        if (st.tab === "h2h" && !h2h[key]) {
          var mine = run, store = h2h;
          var one = p.homeStats ? p.homeStats.id : 0, two = p.awayStats ? p.awayStats.id : 0;
          api("/api/h2h?one=" + one + "&two=" + two).then(function (b) { store[key] = b; }, function (e) { store[key] = { matches: [], note: e.message }; })
            .then(function () { if (mine === run) redraw(p); });
        }
      }
      redraw(p);
    });
  })();

  (function () {
    var btn = document.getElementById("theme");
    function apply(light) {
      document.body.className = light ? "light" : "";
      btn.textContent = light ? "Dark mode" : "Light mode";
    }
    var light = false;
    try { light = localStorage.getItem("theme") === "light"; } catch (e) {}
    apply(light);
    btn.addEventListener("click", function () {
      light = !light;
      apply(light);
      try { localStorage.setItem("theme", light ? "light" : "dark"); } catch (e) {}
    });

    var canvas = document.getElementById("flakes"), ctx = canvas.getContext("2d");
    var snow = document.getElementById("snow"), flakes = [], frame = 0;
    function fall() {
      if (canvas.width !== innerWidth || canvas.height !== innerHeight) { canvas.width = innerWidth; canvas.height = innerHeight; }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = light ? "#8fb8de" : "#ffffff";
      flakes.forEach(function (f) {
        f.y = (f.y + f.r / 2400) % 1;
        var x = f.x * canvas.width + Math.sin(f.y * 12 + f.r) * 14;
        ctx.beginPath();
        ctx.arc(x, f.y * canvas.height, f.r, 0, 7);
        ctx.fill();
      });
      frame = requestAnimationFrame(fall);
    }
    snow.addEventListener("click", function () {
      var on = canvas.hidden;
      canvas.hidden = !on;
      snow.textContent = on ? "Stop the snow" : "Let it snow";
      snow.setAttribute("aria-pressed", String(on));
      cancelAnimationFrame(frame);
      if (!on) return;
      flakes = Array.from({ length: 140 }, function () { return { x: Math.random(), y: Math.random(), r: 1 + Math.random() * 2.5 }; });
      fall();
    });
  })();

  (function () {
    var go = document.getElementById("o-go"), status = document.getElementById("o-status"), out = document.getElementById("o-out");
    var start = document.getElementById("o-date"), end = document.getElementById("o-to");
    start.value = end.value = new Date(Date.now() + 3600000).toISOString().slice(0, 10);
    go.addEventListener("click", async function () {
      go.disabled = true;
      out.innerHTML = "";
      status.textContent = "Checking matches. This can take a minute.";
      try {
        var res = await fetch("/api/daily?from=" + start.value + "&to=" + end.value, { headers: headers });
        var body = await res.json();
        if (!res.ok || body.error) throw new Error(body.error && body.error.message || "Request failed (" + res.status + ")");
        status.textContent = body.note;
        if (!body.legs.length) return;
        out.innerHTML = '<div class="card newcode"><div>Total odds ' + body.totalOdds.toFixed(2) + ", estimated chance " + Math.round(body.chance * 100) + "%</div>" +
          (body.bookingCode ? '<div class="muted">Booking code</div><b>' + esc(body.bookingCode) + "</b>" : "") + "</div>" +
          body.legs.map(function (p) {
            return '<div class="card"><div class="teamsline">' + esc(p.home) + " vs " + esc(p.away) + '</div><div class="muted">' + esc(p.league + " - " + p.date + " " + p.kickoff) +
              '</div><div class="pickline">' + esc(p.market) + " - <b>" + esc(p.pick) + "</b> @ " + odds(p.odds) + " (" + Math.round(p.chance * 100) + '%)</div><div class="checks">' +
              p.checks.map(function (c) { return "<div>" + esc(c.name) + ": " + esc(c.detail) + "</div>"; }).join("") + "</div></div>";
          }).join("");
      } catch (err) {
        status.textContent = err.message || String(err);
      } finally {
        go.disabled = false;
      }
    });
  })();

  (function () {
    var $ = function (x) { return document.getElementById("g-" + x); };
    var boxes = Array.prototype.slice.call(document.getElementsByName("g-pick"));
    $("date").value = $("to").value = new Date(Date.now() + 3600000).toISOString().slice(0, 10);
    $("date").addEventListener("change", function () { if ($("to").value < $("date").value) $("to").value = $("date").value; });
    $("to").addEventListener("change", function () { if ($("to").value < $("date").value) $("date").value = $("to").value; });
    function chosen() { return boxes.filter(function (b) { return b.checked; }).map(function (b) { return b.value; }); }
    function save() { try { localStorage.setItem("builderPicks", chosen().join(",")); } catch (e) {} }
    try {
      var saved = localStorage.getItem("builderPicks");
      if (saved !== null) boxes.forEach(function (b) { b.checked = saved.split(",").indexOf(b.value) >= 0; });
    } catch (e) {}
    boxes.forEach(function (b) { b.addEventListener("change", save); });
    [["all", true], ["none", false]].forEach(function (x) {
      $(x[0]).addEventListener("click", function () { boxes.forEach(function (b) { b.checked = x[1]; }); save(); });
    });
    function status(msg, isErr) { $("status").textContent = msg; $("status").className = "status" + (isErr ? " err" : ""); }
    $("go").addEventListener("click", async function () {
      if (!chosen().length) return status("Select at least one pick type.", true);
      $("go").disabled = true;
      $("out").innerHTML = "";
      status("Building your slip. This can take a few minutes.");
      try {
        var q = new URLSearchParams({ odds: $("odds").value, from: $("date").value, to: $("to").value, picks: chosen().join(",") });
        var res = await fetch("/api/build?" + q, { headers: headers });
        var body = await res.json();
        if (!res.ok || body.error) throw new Error(body.error && (body.error.message || body.error) || "Request failed (" + res.status + ")");
        status(body.message);
        if (!body.success) return;
        $("out").innerHTML = '<div class="card newcode"><div>Total odds ' + body.totalOdds.toFixed(2) + ", estimated chance " + (body.chance * 100).toFixed(1) + "%</div>" +
          (body.bookingCode ? '<div class="muted">Booking code</div><b>' + esc(body.bookingCode) + "</b>" : "") + "</div>" +
          body.legs.map(function (p) {
            return '<div class="card"><div class="teamsline">' + esc(p.match) + '</div><div class="muted">' + esc(p.league + " - " + p.kickoff) +
              '</div><div class="pickline"><b>' + esc(p.pick) + "</b> @ " + odds(p.odds) + '</div><div class="checks">' +
              (p.statsChecked ? "Stats checked" : "No stats check") + (p.aiChecked ? ", AI checked" : "") + "</div></div>";
          }).join("");
      } catch (err) {
        status(err.message || String(err), true);
      } finally {
        $("go").disabled = false;
      }
    });
  })();

  var TABS = ["b", "f", "d", "c", "o", "g"];
  TABS.forEach(function (id) {
    document.getElementById("t-" + id).addEventListener("click", function () {
      TABS.forEach(function (o) {
        document.getElementById("p-" + o).hidden = o !== id;
        document.getElementById("t-" + o).className = o === id ? "on" : "";
      });
    });
  });
  if (location.pathname === "/builder") document.getElementById("t-g").click();
})();
</script>

</body>
</html>`;
