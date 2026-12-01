// GOTM score entry. Reads and writes a game repo's data/results.json through the
// GitHub API, and loads that repo's gotm.js for the month's scoring rules and entry form.

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const key = s => String(s).trim().toLowerCase();
const DATA_PATH = "data/results.json";
const MODULE_PATH = "gotm.js";

const cfg = {
  get token() { return localStorage.getItem("gotm.token") || ""; },
  get repo() { return localStorage.getItem("gotm.repo") || "cairogulati/got-five"; },
  get api() { return localStorage.getItem("gotm.api") || "https://api.github.com"; },
};

let data = null, sha = null, mod = null, view = "game";
let draft = { date: today(), players: [] };

/* ---------- GitHub API ---------- */

async function gh(path, opts = {}) {
  const res = await fetch(`${cfg.api}/repos/${cfg.repo}/contents/${path}`, {
    ...opts,
    cache: "no-store",
    headers: { Authorization: `Bearer ${cfg.token}`, Accept: "application/vnd.github+json", ...(opts.headers || {}) },
  });
  if (!res.ok) {
    const err = new Error(`${res.status} ${(await res.json().catch(() => ({}))).message || res.statusText}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}
const b64decode = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, "")), c => c.charCodeAt(0)));
function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function loadAll() {
  $("#sub").textContent = "Loading…";
  const [file, modFile] = await Promise.all([gh(`${DATA_PATH}?ref=main`), gh(`${MODULE_PATH}?ref=main`)]);
  data = JSON.parse(b64decode(file.content));
  data.players ??= []; data.games ??= []; data.achievements ??= [];
  sha = file.sha;
  const url = URL.createObjectURL(new Blob([b64decode(modFile.content)], { type: "text/javascript" }));
  mod = await import(url);
  $("#title").textContent = `${mod.meta.game} · Score entry`;
  $("#sub").textContent = `${cfg.repo} · ${data.games.length} games`;
}

async function reloadData() {
  const file = await gh(`${DATA_PATH}?ref=main`);
  data = JSON.parse(b64decode(file.content));
  data.players ??= []; data.games ??= []; data.achievements ??= [];
  sha = file.sha;
}

// Applies `change` to the latest data and saves. Retries once if the file changed meanwhile.
async function save(change, message) {
  for (let attempt = 0; attempt < 2; attempt++) {
    await reloadData();
    const result = change(data);
    data.updated = new Date().toISOString();
    try {
      const res = await gh(DATA_PATH, {
        method: "PUT",
        body: JSON.stringify({ message, content: b64encode(JSON.stringify(data, null, 2) + "\n"), sha, branch: "main" }),
      });
      sha = res.content.sha;
      $("#sub").textContent = `${cfg.repo} · ${data.games.length} games`;
      return result;
    } catch (e) {
      if ((e.status === 409 || e.status === 422) && attempt === 0) continue;
      throw e;
    }
  }
}

/* ---------- helpers ---------- */

function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const tidy = s => s.trim().replace(/\s+/g, " ").replace(/^./, c => c.toUpperCase());

function allPlayers() {
  const seen = new Map();
  for (const n of [...data.players, ...data.games.flatMap(g => g.players)]) if (!seen.has(key(n))) seen.set(key(n), n);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

function lev(a, b) {
  a = key(a); b = key(b);
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

// Resolves a typed name to an existing player, or confirms a genuinely new one. Returns the name or null.
function resolveName(typed) {
  const name = tidy(typed);
  if (!name) return null;
  const players = allPlayers();
  const same = players.find(p => key(p) === key(name));
  if (same) {
    if (same !== name) toast(`“${name}” already exists as ${same}, using ${same}.`);
    return same;
  }
  const close = players.filter(p => lev(p, name) <= 2 || (name.length >= 3 && (key(p).startsWith(key(name)) || key(name).startsWith(key(p)))));
  for (const c of close) if (confirm(`Did you mean ${c}?\n\nOK = use ${c}\nCancel = it's someone else`)) return c;
  if (close.length && !confirm(`Add “${name}” as a NEW player?`)) return null;
  return name;
}

function toast(msg, err = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "show" + (err ? " err" : "");
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.className = ""), err ? 6000 : 3500);
}

const counts = g => g.players.length >= mod.meta.minPlayers && g.players.length <= mod.meta.maxPlayers;

function streakOf(name) {
  let s = 0;
  for (const g of data.games.filter(counts)) {
    if (!g.players.some(n => key(n) === key(name))) continue;
    s = g.order[0] && key(g.order[0]) === key(name) ? s + 1 : 0;
  }
  return s;
}

/* ---------- views ---------- */

const views = {
  game() {
    const recent = [];
    for (const g of [...data.games].reverse()) for (const p of g.players) if (!recent.some(r => key(r) === key(p)) && recent.length < 12) recent.push(p);
    const max = mod.meta.maxPlayers;
    $("#view").innerHTML = `
      <div class="card">
        <h2>➕ New game</h2>
        <label>Date</label><input type="date" id="date" value="${draft.date}">
        <label>Players (${mod.meta.minPlayers}–${max})</label>
        <div class="chips" id="sel"></div>
        <input id="pin" placeholder="Type a name…" autocomplete="off" autocapitalize="words" style="margin-top:8px">
        <div class="sugg" id="sugg"></div>
        ${recent.length ? `<label>Recent players</label><div class="chips" id="recent"></div>` : ""}
      </div>
      <div class="card" id="resultCard" style="display:none">
        <h2>🎯 Result</h2>
        <div id="entry"></div>
        <button class="primary" id="saveGame">Save game</button>
      </div>`;

    $("#date").onchange = e => (draft.date = e.target.value);
    const pin = $("#pin");
    let form = null;

    const add = name => {
      if (!name) return;
      if (draft.players.some(p => key(p) === key(name))) return toast(`${name} is already in this game`);
      if (draft.players.length >= max) return toast(`Max ${max} players`);
      draft.players.push(name);
      pin.value = "";
      drawSel();
    };

    const drawSel = () => {
      $("#sel").innerHTML = draft.players.length ? "" : `<span class="muted">Nobody yet</span>`;
      for (const p of draft.players) {
        const c = document.createElement("button");
        c.className = "chip sel";
        c.textContent = p + " ✕";
        c.onclick = () => { draft.players = draft.players.filter(x => x !== p); drawSel(); };
        $("#sel").appendChild(c);
      }
      if ($("#recent")) {
        $("#recent").innerHTML = "";
        for (const p of recent.filter(r => !draft.players.some(d => key(d) === key(r)))) {
          const c = document.createElement("button");
          c.className = "chip"; c.textContent = p;
          c.onclick = () => add(p);
          $("#recent").appendChild(c);
        }
      }
      drawSugg();
      if (draft.players.length >= 2) {
        $("#resultCard").style.display = "";
        form = mod.renderEntry($("#entry"), draft.players);
      } else {
        $("#resultCard").style.display = "none";
        form = null;
      }
    };

    const drawSugg = () => {
      const q = pin.value.trim();
      const box = $("#sugg");
      box.innerHTML = "";
      if (!q) return;
      const matches = allPlayers().filter(p => key(p).includes(key(q)) && !draft.players.some(d => key(d) === key(p))).slice(0, 6);
      for (const m of matches) {
        const b = document.createElement("button");
        b.textContent = m; b.onclick = () => add(m);
        box.appendChild(b);
      }
      if (!allPlayers().some(p => key(p) === key(q))) {
        const b = document.createElement("button");
        b.className = "new"; b.textContent = `＋ Add “${tidy(q)}” as new player`;
        b.onclick = () => add(resolveName(q));
        box.appendChild(b);
      }
    };
    pin.oninput = drawSugg;
    pin.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); add(resolveName(pin.value)); } };

    $("#saveGame").onclick = async () => {
      let result;
      try { result = form.get(); } catch (m) { return toast(String(m), true); }
      const game = { id: uid("g"), date: draft.date, players: [...draft.players], ...result };
      if (!counts(game) && !confirm(`Only ${mod.meta.minPlayers}–${mod.meta.maxPlayers} player games count for the leaderboard.\nSave this as a practice game anyway?`)) return;
      const btn = $("#saveGame");
      btn.disabled = true; btn.textContent = "Saving…";
      try {
        const awarded = await save(d => {
          const offers = mod.detect(d, game);
          const accepted = offers.filter(a => confirm(`🏆 Achievement unlocked!\n\n${a.emoji} ${a.name} for ${a.player} (+${a.points})\n${a.reason}\n\nAward it?`));
          d.games.push(game);
          for (const p of game.players) if (!d.players.some(x => key(x) === key(p))) d.players.push(p);
          for (const a of accepted) d.achievements.push({ id: uid("a"), game: game.id, date: game.date, player: a.player, key: a.key, name: a.name, emoji: a.emoji, points: a.points });
          return accepted;
        }, `Game ${game.date}: ${mod.describe(game)}`);
        toast(`✅ Saved: ${mod.describe(game)}` + (awarded.length ? `\n\n📣 Announce: ${awarded.map(a => `${a.emoji} ${a.name}: ${a.player}`).join(", ")}` : ""));
        draft.players = [];
        views.game();
      } catch (e) {
        toast(`Couldn't save: ${e.message}`, true);
        btn.disabled = false; btn.textContent = "Save game";
      }
    };
    drawSel();
  },

  games() {
    const items = [...data.games].reverse().map(g => {
      const ach = data.achievements.filter(a => a.game === g.id);
      return `<div class="item"><div><b>${esc(g.date)}</b> · ${g.players.length} players
        <small>${esc(mod.describe(g))}</small>
        ${ach.map(a => `<small>${a.emoji} ${esc(a.name)}: ${esc(a.player)} +${a.points}</small>`).join("")}</div>
        <button class="danger" data-del="${g.id}">Delete</button></div>`;
    }).join("");
    const ps = allPlayers();
    $("#view").innerHTML = `
      <div class="card"><h2>📋 Games (${data.games.length})</h2>
        <p class="hint">Entered something wrong? Delete the game and enter it again.</p>
        <div class="list">${items || `<span class="muted">No games yet</span>`}</div></div>
      <div class="card"><h2>🏅 Add an achievement by hand</h2>
        <p class="hint">For anything the site doesn't detect. The points are added to that game's score.</p>
        <label>Game</label><select id="ag">${[...data.games].reverse().map(g => `<option value="${g.id}">${esc(g.date)} · ${esc(g.players.join(", "))}</option>`).join("")}</select>
        <label>Player</label><select id="ap">${ps.map(p => `<option>${esc(p)}</option>`).join("")}</select>
        <div class="row"><div><label>Emoji</label><input id="ae" value="🏅"></div><div><label>Points</label><input id="apt" type="number" value="2"></div></div>
        <label>Name</label><input id="an" placeholder="e.g. Giant Killer">
        <button class="primary" id="addAch">Add achievement</button></div>`;

    document.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
      const g = data.games.find(x => x.id === b.dataset.del);
      if (!confirm(`Delete this game?\n\n${g.date}: ${mod.describe(g)}\n\nIts achievements are removed too.`)) return;
      b.disabled = true;
      try {
        await save(d => { d.games = d.games.filter(x => x.id !== g.id); d.achievements = d.achievements.filter(a => a.game !== g.id); }, `Delete game ${g.date}`);
        toast("🗑️ Game deleted"); views.games();
      } catch (e) { toast(`Couldn't delete: ${e.message}`, true); b.disabled = false; }
    });

    $("#addAch").onclick = async () => {
      const g = data.games.find(x => x.id === $("#ag").value);
      const a = { id: uid("a"), game: g?.id, date: g?.date, player: $("#ap").value, key: "custom-" + key($("#an").value).replace(/\W+/g, "-"),
        name: $("#an").value.trim(), emoji: $("#ae").value.trim() || "🏅", points: Number($("#apt").value) || 0 };
      if (!g || !a.name) return toast("Pick a game and give it a name", true);
      if (!g.players.some(p => key(p) === key(a.player)) && !confirm(`${a.player} didn't play in that game. Add anyway?`)) return;
      try {
        await save(d => { d.achievements.push(a); }, `Achievement: ${a.name} for ${a.player}`);
        toast(`${a.emoji} ${a.name} added for ${a.player}`); views.games();
      } catch (e) { toast(`Couldn't save: ${e.message}`, true); }
    };
  },

  standings() {
    const rows = mod.compute(data);
    $("#view").innerHTML = `<div class="card"><h2>🏆 Standings</h2>
      <p class="hint">Who's #1 right now, and current winning streaks (🔥 = 1st places in a row).</p>
      <table><thead><tr><th>#</th><th>Player</th><th>Games</th><th>1st</th><th>✗</th><th>🔥</th><th>Pts</th></tr></thead>
      <tbody>${rows.map(r => `<tr class="${r.rank === 1 ? "top1" : ""}"><td>${r.rank}</td><td>${esc(r.name)} ${r.tags.map(t => t.emoji).join("")}</td>
        <td>${r.games}</td><td>${r.firsts}</td><td>${r.wrongs}</td><td class="streak">${streakOf(r.name) || ""}</td><td><b>${r.total}</b></td></tr>`).join("")
        || `<tr><td colspan="7" class="muted">No games yet</td></tr>`}</tbody></table></div>`;
  },

  players() {
    const ps = allPlayers();
    const n = p => data.games.filter(g => g.players.some(x => key(x) === key(p))).length;
    $("#view").innerHTML = `<div class="card"><h2>👥 Players (${ps.length})</h2>
      <label>Add a player</label><div class="row"><input id="np" placeholder="First name" autocapitalize="words"><button id="addP" style="flex:0 0 auto">Add</button></div>
      <div class="list" style="margin-top:12px">${ps.map(p => `<div class="item"><div><b>${esc(p)}</b><small>${n(p)} games</small></div>
        <button class="ghost" data-ren="${esc(p)}">Rename</button></div>`).join("") || `<span class="muted">No players yet</span>`}</div></div>`;

    $("#addP").onclick = async () => {
      const name = resolveName($("#np").value);
      if (!name) return;
      if (ps.some(p => key(p) === key(name))) return toast(`${name} is already on the list`);
      try { await save(d => { d.players.push(name); }, `Add player ${name}`); toast(`👤 ${name} added`); views.players(); }
      catch (e) { toast(`Couldn't save: ${e.message}`, true); }
    };

    document.querySelectorAll("[data-ren]").forEach(b => b.onclick = async () => {
      const old = b.dataset.ren;
      const typed = prompt(`Rename ${old} to:`, old);
      if (!typed) return;
      const name = tidy(typed);
      const clash = allPlayers().find(p => key(p) === key(name) && key(p) !== key(old));
      if (clash && !confirm(`${clash} already exists. Merge ${old} into ${clash}?`)) return;
      const to = clash || name;
      const swap = x => (key(x) === key(old) ? to : x);
      try {
        await save(d => {
          d.players = [...new Set(d.players.map(swap))];
          for (const g of d.games) { g.players = g.players.map(swap); g.order = g.order.map(swap); g.wrong = (g.wrong || []).map(swap); }
          for (const a of d.achievements) a.player = swap(a.player);
        }, `Rename ${old} to ${to}`);
        toast(`✏️ ${old} is now ${to}`); views.players();
      } catch (e) { toast(`Couldn't save: ${e.message}`, true); }
    });
  },

  settings() {
    const pages = `https://${cfg.repo.split("/")[0]}.github.io/${cfg.repo.split("/")[1]}/`;
    $("#view").innerHTML = `<div class="card"><h2>⚙️ Setup</h2>
      <label>Game repo (owner/name)</label><input id="repo" value="${esc(cfg.repo)}">
      <label>GitHub token</label><input id="tok" type="password" placeholder="${cfg.token ? "Saved on this phone (enter a new one to replace)" : "github_pat_…"}">
      <p class="hint">A fine-grained token with <b>Contents: Read and write</b> on your game repos. It is stored only in this browser.</p>
      <button class="primary" id="saveCfg">Save & connect</button>
      ${cfg.token ? `<button class="danger" id="forget" style="width:100%;margin-top:10px">Forget token on this phone</button>` : ""}
      <p class="hint" style="margin-top:16px">Leaderboard: <a href="${pages}" target="_blank" style="color:#b9a8ff">${pages}</a></p></div>`;
    $("#saveCfg").onclick = async () => {
      localStorage.setItem("gotm.repo", $("#repo").value.trim());
      if ($("#tok").value.trim()) localStorage.setItem("gotm.token", $("#tok").value.trim());
      await start("game");
    };
    if ($("#forget")) $("#forget").onclick = () => { localStorage.removeItem("gotm.token"); toast("Token removed"); views.settings(); };
  },
};

function show(v) {
  view = v;
  document.querySelectorAll("nav button").forEach(b => b.classList.toggle("on", b.dataset.v === v));
  if (!data && v !== "settings") return views.settings();
  views[v]();
}

async function start(v = view) {
  if (!cfg.token) { $("#sub").textContent = "Add your token to connect"; return show("settings"); }
  try {
    await loadAll();
    show(v);
  } catch (e) {
    data = null;
    $("#sub").textContent = "Not connected";
    toast(e.status === 401 ? "Token rejected. Check it in Setup." : e.status === 404 ? `Can't find ${cfg.repo} or its files. Check the repo name and the token's access.` : `Couldn't load: ${e.message}`, true);
    show("settings");
  }
}

document.querySelectorAll("nav button").forEach(b => (b.onclick = () => show(b.dataset.v)));
$("#refresh").onclick = () => start();
start();
