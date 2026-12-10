"use strict";
// 株AI: GitHub の private リポジトリ（data/）を API で読み、保有の登録は GitHub Actions（position.yml）に頼む。
// サーバーは無い。設定（リポジトリ名・トークン）は、この端末の localStorage にだけ保存する。

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const yen = n => n == null ? "—" : Math.round(n).toLocaleString("ja-JP");
const px = v => v == null ? "—" : (v < 1000 && v !== Math.floor(v) ? v.toFixed(1) : Math.round(v).toLocaleString("ja-JP"));
const cfg = () => ({repo: localStorage.getItem("repo") || "", token: localStorage.getItem("token") || ""});
const TITLES = {home: "ホーム", orders: "注文", holdings: "保有", register: "登録", settings: "設定"};
let tab = "home", D = {open: [], closed: [], eq: []};   // D: 取得したデータ

function status(msg, err) { const s = $("#status"); s.textContent = msg || ""; s.className = err ? "err" : ""; }

async function api(path, opt = {}) {
  const {repo, token} = cfg();
  if (!repo) throw new Error("設定タブの「リポジトリ」が空です。owner/name の形で入力して保存してください");
  if (!token) throw new Error("設定タブの「トークン」が空です。入力して保存してください");
  const r = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    ...opt,
    headers: {Authorization: `Bearer ${token}`, Accept: opt.raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
              "X-GitHub-Api-Version": "2022-11-28", ...(opt.body ? {"Content-Type": "application/json"} : {})},
    cache: "no-store",
  });
  if (!r.ok) {
    const hint = {401: "トークンが無効か期限切れです。作り直して設定タブに貼ってください", 403: "権限が足りません（Contents: 読み取り / Actions: 読み書き が付いているか確認）",
                  404: "見つかりません"}[r.status] || (await r.text()).slice(0, 120);
    const e = new Error(`GitHub ${r.status}: ${hint}`); e.status = r.status; throw e;
  }
  return r;
}
const file = async p => (await api(`contents/${p}`, {raw: true})).text();
const json = async p => JSON.parse(await file(p));
const ls = async p => (await (await api(`contents/${p}`)).json()).map(x => x.name).sort();

// 最新の予想（朝・昼）: 年→月→日 と辿って最後のファイルを取る
async function latest(base) {
  const y = (await ls(base)).filter(n => /^\d{4}$/.test(n)).pop(); if (!y) return null;
  const m = (await ls(`${base}/${y}`)).filter(n => /^\d{2}$/.test(n)).pop();
  const d = (await ls(`${base}/${y}/${m}`)).filter(n => n.endsWith(".json")).pop();
  return json(`${base}/${y}/${m}/${d}`);
}
const safe = async (f, dflt) => { try { return await f(); } catch (e) { if (e.status === 404) return dflt; throw e; } };

async function load() {
  status("読み込み中…");
  try {
    // 先にリポジトリへ届くか確かめる。名前違い・トークンの対象外はどちらも 404 になり、空の画面に見えてしまうため
    try { await api(""); } catch (e) {
      if (e.status === 404) throw new Error(`リポジトリ「${cfg().repo}」にアクセスできません。①名前（owner/name）の綴り ②トークンの対象が、このリポジトリになっているか を確認してください`);
      throw e;
    }
    const [open, closed, eq, morning, midday, summary] = await Promise.all([
      safe(() => json("data/positions/open.json"), []),
      safe(() => json("data/positions/closed.json"), []),
      safe(async () => (await file("data/portfolio/equity.jsonl")).trim().split("\n").filter(Boolean).map(JSON.parse), []),
      safe(() => latest("data/trade/main/forecasts"), null),
      safe(() => latest("data/trade/main/midday"), null),
      safe(() => json("data/performance/forecast_summary.json"), null),
    ]);
    D = {open, closed, eq, morning, midday, summary, at: new Date()};
    localStorage.setItem("cache", JSON.stringify(D));
    status(`更新 ${D.at.toLocaleTimeString("ja-JP", {hour: "2-digit", minute: "2-digit"})}`);
  } catch (e) {
    const c = localStorage.getItem("cache");
    if (c) { D = JSON.parse(c); status(`${e.message}（前回の表示を出しています）`, true); } else status(e.message, true);
  }
  render();
}

// ── グラフ（SVG の折れ線。開始日を 0% にそろえた増減率） ──
const SERIES = [["actual", "口座", "--c1"], ["strategy", "AI戦略（紙上）", "--c2"], ["topix", "TOPIX", "--c3"], ["ew_bh", "20銘柄 均等保有", "--c4"]];
function chart(rows) {
  if (rows.length < 2) return '<p class="sub">データがまだありません</p>';
  const W = 340, H = 180, P = 28, pct = (r, k) => (r[k] / rows[0][k] - 1) * 100;
  const all = rows.flatMap(r => SERIES.map(([k]) => pct(r, k)));
  const lo = Math.min(...all, 0), hi = Math.max(...all, 0), span = (hi - lo) || 1;
  const X = i => P + (W - P - 6) * i / (rows.length - 1), Y = v => 8 + (H - 8 - 18) * (1 - (v - lo) / span);
  const grid = [lo, 0, hi].map(v => `<line x1="${P}" x2="${W - 6}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${P - 4}" y="${Y(v) + 4}" text-anchor="end" font-size="10" fill="var(--sub)">${v.toFixed(0)}%</text>`).join("");
  const lines = SERIES.map(([k, , c]) => `<polyline fill="none" stroke="var(${c})" stroke-width="2" points="${rows.map((r, i) => `${X(i).toFixed(1)},${Y(pct(r, k)).toFixed(1)}`).join(" ")}"/>`).join("");
  const d0 = rows[0].date.slice(5), d1 = rows.at(-1).date.slice(5);
  const legend = SERIES.map(([k, n, c]) => `<span><i style="background:var(${c})"></i>${n} ${pct(rows.at(-1), k) >= 0 ? "+" : ""}${pct(rows.at(-1), k).toFixed(1)}%</span>`).join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="資産の推移">${grid}${lines}<text x="${P}" y="${H - 3}" font-size="10" fill="var(--sub)">${d0}</text><text x="${W - 6}" y="${H - 3}" text-anchor="end" font-size="10" fill="var(--sub)">${d1}</text></svg><div class="legend">${legend}</div>`;
}

// ── 画面 ──
function home() {
  const eq = D.eq || [], last = eq.at(-1), s = D.summary?.overall?.h1;
  const pcs = r => r ? r.toFixed(1) : "—";
  return `<div class="card"><h2>資産の推移（${eq.length ? eq[0].date : "—"}〜）</h2>
    ${last ? `<div class="big">${yen(last.actual)} 円</div><div class="sub">口座（実際の売買）。AI戦略（紙上）は ${yen(last.strategy)} 円</div>` : ""}${chart(eq)}</div>
  <div class="card"><h2>予想の成績（直近の検証）</h2>
    ${s ? `<div class="row"><span>方向の的中率（当日）</span><b>${(s.direction_rate * 100).toFixed(0)}%</b></div>
    <div class="row"><span>基準に対する改善</span><b class="${s.skill_vs_base > 0 ? "up" : "down"}">${s.skill_vs_base > 0 ? "+" : ""}${(s.skill_vs_base * 100).toFixed(1)}%</b></div>
    <div class="row"><span>採点した件数</span><b>${s.n}</b></div>` : '<p class="sub">まだありません</p>'}</div>
  <div class="card"><h2>今の保有</h2><div class="big">${D.open.length} ロット</div><div class="sub">詳細は「保有」タブ</div></div>`;
}

function orderCard(o, names) {
  const nm = esc(names[o.ticker] || o.ticker), code = esc(o.ticker.split(".")[0]);
  const how = o.type === "market" ? "成行" : `指値 ${px(o.limit)}`;
  const after = [o.stop ? `逆指値 ${px(o.stop)} 以下で売り（損切り）` : "", o.take_profit ? `利確 ${px(o.take_profit)}` : ""].filter(Boolean).join(" ／ ");
  return `<div class="card ${o.side}"><b>${o.side === "buy" ? "🟢 買い" : "🔴 売り"} ${nm}</b> <span class="sub">${code}</span>
    <div class="big">${yen(o.shares)}株</div><div>${how}（今日限り）</div>${after ? `<div class="sub">${esc(after)}</div>` : ""}
    ${o.max_entry ? `<div class="sub">※寄付が ${px(o.max_entry)} を超えたら株数を減らす</div>` : ""}</div>`;
}
function orders() {
  const parts = [];
  for (const [label, doc] of [["朝の注文", D.morning], ["昼（後場寄り）の注文", D.midday]]) {
    if (!doc) continue;
    const names = Object.fromEntries((doc.stocks || []).map(s => [s.ticker, s.name]));
    const os = [...(doc.orders || [])].sort((a, b) => (a.side !== "sell") - (b.side !== "sell"));
    const ups = (doc.updates || []).map(u => `<div class="row"><span>${esc(names[u.ticker] || u.ticker)}</span><span>損切り ${px(u.stop)} ／ 利確 ${px(u.take_profit)}</span></div>`).join("");
    parts.push(`<h2 style="margin-top:16px">${label}（${esc(doc.date)}）</h2>` +
      (os.length ? os.map(o => orderCard(o, names)).join("") : '<div class="card sub">注文なし（何もしない）</div>') +
      (ups ? `<div class="card"><h2>保有株の注文の変更</h2>${ups}</div>` : ""));
  }
  return parts.join("") || '<p class="sub">まだ指示がありません</p>';
}

function holdings() {
  const stops = Object.fromEntries(((D.midday?.updates?.length ? D.midday : D.morning)?.updates || []).map(u => [u.ticker, u]));
  const open = D.open.map(l => { const u = stops[l.ticker] || {}; return `<div class="row"><span><b>${esc(l.name)}</b><br><span class="sub">${esc(l.ticker)} ・ ${esc(l.buy_date)}</span></span>
    <span style="text-align:right">${yen(l.shares)}株 @${px(l.buy_price)}<br><span class="sub">損切り ${px(u.stop)} ／ 利確 ${px(u.take_profit)}</span></span></div>`; }).join("");
  const closed = [...D.closed].reverse().slice(0, 20).map(c => `<div class="row"><span>${esc(c.name)}<br><span class="sub">${esc(c.buy_date)}→${esc(c.sell_date)}</span></span>
    <span style="text-align:right">${yen(c.shares)}株<br><b class="${c.realized_pct >= 0 ? "up" : "down"}">${c.realized_pct >= 0 ? "+" : ""}${c.realized_pct}%</b></span></div>`).join("");
  return `<div class="card"><h2>保有中</h2>${open || '<p class="sub">保有はありません</p>'}</div><div class="card"><h2>売却履歴（直近20件）</h2>${closed || '<p class="sub">まだありません</p>'}</div>`;
}

let regSide = "buy";
function register() {
  const stocks = (D.morning?.stocks || []).map(s => `<option value="${esc(s.ticker.split(".")[0])}" data-name="${esc(s.name)}">${esc(s.name)}（${esc(s.ticker.split(".")[0])}）</option>`).join("");
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);   // 日本の日付
  return `<div class="card"><div class="seg"><button id="sb" class="${regSide === "buy" ? "on" : ""}">買った</button><button id="ss" class="${regSide === "sell" ? "on" : ""}">売った</button></div>
  <label>銘柄</label><select id="rt">${stocks}<option value="">その他（証券コードを入力）</option></select>
  <input id="rc" placeholder="証券コード 例 6920" inputmode="text" style="margin-top:8px;display:none">
  <label>株数</label><input id="rs" type="number" inputmode="numeric" min="1">
  <label>約定単価（円）</label><input id="rp" type="number" inputmode="decimal" step="any" min="0">
  <label>約定日</label><input id="rd" type="date" value="${today}">
  <label ${regSide === "sell" ? 'style="display:none"' : ""}>メモ（任意）</label><input id="rn" ${regSide === "sell" ? 'style="display:none"' : ""}>
  <button class="primary" id="go">${regSide === "buy" ? "買いを登録" : "売りを登録"}</button>
  <div class="note">送信するとGitHub Actionsが検証して保存します（約1分）。単価が直近終値から大きくずれていると、桁の入力ミスとして弾かれます。</div></div><div id="regmsg"></div>`;
}
function bindRegister() {
  $("#sb").onclick = () => { regSide = "buy"; render(); };
  $("#ss").onclick = () => { regSide = "sell"; render(); };
  const sel = $("#rt"), rc = $("#rc");
  const sync = () => { rc.style.display = sel.value ? "none" : "block"; }; sel.onchange = sync; sync();
  $("#go").onclick = async () => {
    const ticker = (sel.value || rc.value).trim(), name = sel.selectedOptions[0]?.dataset.name || ticker;
    const shares = $("#rs").value, price = $("#rp").value, date = $("#rd").value;
    if (!ticker || !(shares > 0) || !(price > 0)) return ($("#regmsg").innerHTML = '<div class="card down">銘柄・株数・単価を入れてください</div>');
    if (!confirm(`${name}（${ticker}）\n${regSide === "buy" ? "買い" : "売り"} ${shares}株 @${price} ${date}\nこの内容で登録しますか？`)) return;
    $("#go").disabled = true;
    try {
      const repo = await (await api("")).json();
      await api("actions/workflows/position.yml/dispatches", {method: "POST", body: JSON.stringify({ref: repo.default_branch,
        inputs: {action: regSide, ticker, name, shares: String(shares), price: String(price), date, note: $("#rn")?.value || ""}})});
      $("#regmsg").innerHTML = '<div class="card up">送信しました。約1分後に右上の ↻ を押すと「保有」に反映されます。失敗したときはGitHubのActionsタブに理由が出ます。</div>';
    } catch (e) { $("#regmsg").innerHTML = `<div class="card down">${esc(e.message)}</div>`; }
    $("#go").disabled = false;
  };
}

function settings() {
  const c = cfg();
  return `<div class="card"><label>リポジトリ（owner/name）</label><input id="sr" value="${esc(c.repo)}" placeholder="（未入力）owner/リポジトリ名 の形で入力" autocapitalize="off" autocorrect="off">
  <label>トークン（Fine-grained PAT）</label><input id="st" type="password" value="${esc(c.token)}" autocomplete="off" placeholder="（未入力）github_pat_… を貼り付け">
  <button class="primary" id="sv">保存して読み込む</button>
  <div class="note">トークンはこの端末の中にだけ保存され、GitHub以外には送られません。権限は「このリポジトリのみ」＋ Contents: 読み取り ＋ Actions: 読み書き。有効期限も付けてください。失くしたら GitHub の設定から失効できます。</div></div>`;
}

function render() {
  $("#title").textContent = TITLES[tab];
  document.querySelectorAll("nav button").forEach(b => b.classList.toggle("on", b.dataset.tab === tab));
  const bad = $("#status").className === "err" ? `<div class="card down">${esc($("#status").textContent)}</div>` : "";
  $("#view").innerHTML = (tab === "settings" ? "" : bad) + ({home, orders, holdings, register, settings}[tab])();
  if (tab === "register") bindRegister();
  if (tab === "settings") $("#sv").onclick = () => {
    const repo = $("#sr").value.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, ""), token = $("#st").value.trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return status("リポジトリは owner/name の形で入力してください（例 yoshikidon/○○○）", true);
    if (!token) return status("トークンを入力してください", true);
    localStorage.setItem("repo", repo); localStorage.setItem("token", token); tab = "home"; load();
  };
}

document.querySelectorAll("nav button").forEach(b => b.onclick = () => { tab = b.dataset.tab; render(); });
$("#reload").onclick = load;
document.addEventListener("visibilitychange", () => { if (!document.hidden && cfg().token && (!D.at || Date.now() - new Date(D.at) > 120000)) load(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
if (!cfg().token || !cfg().repo) { tab = "settings"; render(); status("はじめに設定タブでリポジトリ名とトークンを入れてください"); } else { try { D = JSON.parse(localStorage.getItem("cache")) || {}; D.open ||= []; D.closed ||= []; render(); } catch {} load(); }
