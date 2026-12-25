"use strict";
// 株AI v4: GitHub の private リポジトリ（data/）を API で読み、登録・保存は GitHub Actions に頼む（サーバーは無い）。
// 端末に保存するのは設定（リポジトリ名・トークン・手数料・表示）と、チェックリスト・注文の状態・送信待ちだけ。

// ───────────── 小さな道具 ─────────────
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const HIDE = () => P().hide;
const MASK = "•••";
const yen = n => HIDE() ? MASK : n == null || !isFinite(n) ? "—" : Math.round(n).toLocaleString("ja-JP");
const px = v => v == null || !isFinite(v) ? "—" : (Math.abs(v) < 1000 && v !== Math.floor(v) ? (+v).toFixed(1) : Math.round(v).toLocaleString("ja-JP"));
const num = n => n == null || !isFinite(n) ? "—" : Math.round(n).toLocaleString("ja-JP");   // 株数など（隠さない）
const sgn = v => v > 0 ? "+" : "";
const pm = v => HIDE() ? MASK : `${sgn(v)}${yen(v)}`;
const pct = (v, d = 1) => v == null || !isFinite(v) ? "—" : `${sgn(v)}${v.toFixed(d)}%`;
const cls = v => v > 0 ? "up" : v < 0 ? "down" : "";
const man = v => HIDE() ? MASK : v >= 1e4 ? `${(v / 1e4).toLocaleString("ja-JP", {maximumFractionDigits: 1})}万` : yen(v);
const todayJ = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);   // 日本の日付
const nowJ = () => new Date(Date.now() + 9 * 3600e3);
const hmJ = () => nowJ().toISOString().slice(11, 16);
const days = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
const code = tk => String(tk || "").split(".")[0];
const normTk = c => { c = String(c || "").trim().toUpperCase(); return /^\d{4}$|^\d{3}[A-Z]$/.test(c) ? c + ".T" : c; };
const cfg = () => ({repo: localStorage.getItem("repo") || "", token: localStorage.getItem("token") || ""});
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
const uniq = a => [...new Set(a)];
const LSJ = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const LSS = (k, v) => localStorage.setItem(k, JSON.stringify(v));

// 設定（端末ごと）。既定は野村のオンライン専用支店のオンライン注文
const PREF0 = {feePlan: "online", feeRate: 1.1, feeMin: 550, nisaFree: false, taxRate: 20.315, nisaFirst: true,
               nisaUsedOutside: 0, nisaLifeOutside: 0, nearPct: 2, capital: 3000000, hide: false, size: "m", compact: false,
               tokenExp: "", onboarded: false, riskPct: 1};
const P = () => ({...PREF0, ...LSJ("prefs", {})});
const setP = o => { LSS("prefs", {...P(), ...o}); applyLook(); };
const ACC = {tokutei: "特定", nisa: "NISA", ippan: "一般"};
const accOf = l => l.account || "tokutei";
const NISA_YEAR = 2400000, NISA_LIFE = 12000000;   // 成長投資枠: 年240万・生涯1,200万（簿価）
const U = () => D.U || {};   // サーバーに保存した自分のデータ（data/user/app.json）

// 業種（30銘柄は TOPIX-17 の区分。ほかは「その他」。アプリで上書きできる）
const SECTOR = {"8306.T": "銀行", "8750.T": "金融（銀行以外）", "9101.T": "運輸・物流", "7267.T": "自動車", "6758.T": "電機・精密",
  "6723.T": "電機・精密", "7013.T": "機械", "8001.T": "商社・卸売", "9434.T": "情報通信", "4502.T": "医薬品", "7203.T": "自動車",
  "8035.T": "電機・精密", "6501.T": "電機・精密", "5803.T": "鉄鋼・非鉄", "9984.T": "情報通信", "7974.T": "情報通信",
  "9983.T": "小売", "4063.T": "素材・化学", "8801.T": "不動産", "2914.T": "食品",
  // 2026-12-14 追加（1株5,000円以下のルールで入れ替え・30銘柄へ拡大）。上の行の 5,000円超えの銘柄は以前の対象（保有の表示用に残す）
  "7011.T": "機械", "9107.T": "運輸・物流", "4503.T": "医薬品", "6963.T": "電機・精密", "9432.T": "情報通信",
  "4755.T": "小売", "3382.T": "小売", "5401.T": "鉄鋼・非鉄", "2502.T": "食品", "5020.T": "エネルギー資源",
  "8604.T": "金融（銀行以外）", "9501.T": "電力・ガス", "9201.T": "運輸・物流", "6178.T": "金融（銀行以外）",
  "4689.T": "情報通信", "4005.T": "素材・化学", "4661.T": "情報通信", "3402.T": "素材・化学"};
const sectorOf = tk => U().sectors?.[tk] || SECTOR[tk] || "その他";

// ───────────── 手数料・税 ─────────────
// 野村證券 オンライン専用支店（野村ネット＆コール・ほっとダイレクト）のオンライン注文、現物、税込（1注文の約定代金ごと）。
const ONLINE_TIERS = [[1e5, 152], [3e5, 330], [5e5, 524], [1e6, 1048], [2e6, 2095], [3e6, 3143]];
function fee(amount, account) {
  const p = P();
  if (!(amount > 0)) return 0;
  if (account === "nisa" && p.nisaFree) return 0;
  if (p.feePlan === "custom") return Math.max(Math.round(amount * p.feeRate / 100), +p.feeMin || 0);
  for (const [cap, f] of ONLINE_TIERS) if (amount <= cap) return f;
  return Math.round(amount * 0.10476 / 100);
}
const taxOn = (gain, account) => account === "nisa" || gain <= 0 ? 0 : gain * P().taxRate / 100;
function econ({shares, buy, sell, account = "tokutei", buyFee, sellFee}) {
  const bf = buyFee ?? fee(buy * shares, account), sf = sellFee ?? fee(sell * shares, account);
  const gross = (sell - buy) * shares, pre = gross - bf - sf, tax = taxOn(pre, account);
  return {gross, bf, sf, fees: bf + sf, pre, tax, net: pre - tax, pct: pre / (buy * shares + bf) * 100, estBuy: buyFee == null, estSell: sellFee == null};
}
function breakEven(buy, shares, account, buyFee) {   // 手数料（往復）を払って損しない売値
  const bf = buyFee ?? fee(buy * shares, account);
  let be = buy + bf / shares;
  for (let i = 0; i < 3; i++) be = buy + (bf + fee(be * shares, account)) / shares;
  return be;
}
const roundLot = n => n >= 100 ? Math.floor(n / 100) * 100 : Math.max(0, Math.floor(n));   // 単元（100株）。100株未満は S株

// ───────────── NISA 成長投資枠 ─────────────
function nisa() {
  const p = P(), y = todayJ().slice(0, 4), lots = [...(D.open || []), ...(D.closed || [])].filter(l => accOf(l) === "nisa");
  const usedYear = sum(lots.filter(l => String(l.buy_date).startsWith(y)), l => l.shares * l.buy_price) + (+p.nisaUsedOutside || 0);
  const life = sum((D.open || []).filter(l => accOf(l) === "nisa"), l => l.shares * l.buy_price)
             + sum((D.closed || []).filter(l => accOf(l) === "nisa" && String(l.sell_date).startsWith(y)), l => l.shares * l.buy_price)
             + (+p.nisaLifeOutside || 0);
  const left = Math.max(0, Math.min(NISA_YEAR - usedYear, NISA_LIFE - life));
  return {usedYear, life, left, yearLeft: Math.max(0, NISA_YEAR - usedYear), year: y};
}
const divYield = tk => { const q = D.prices?.prices?.[tk]; return q?.div_annual && q.price ? q.div_annual / q.price * 100 : null; };
// 買い注文をどの口座で買うかの提案。高配当・長く持つなら NISA、短期の回転は特定（NISA の年の枠は売っても戻らない）
function nisaAdvice(cost, price, o) {
  const n = nisa(), p = P();
  if (!p.nisaFirst) return null;
  if (n.left <= 0) return {acc: "tokutei", text: "今年の NISA 成長投資枠は使い切りました。特定口座で買います。"};
  const y = o ? divYield(o.ticker) : null, tpPct = o?.take_profit && price ? (o.take_profit / price - 1) * 100 : null;
  const short = tpPct != null && tpPct < 8 && !(y >= 3) && !o?.exit;   // exit のある注文は1〜2か月持つ前提
  if (short) return {acc: "tokutei", text: `利確まで ${pct(tpPct)} の短期の売買です。NISA の年の枠（残り ${man(n.left)}円）は売っても今年は戻らないので、特定口座がおすすめ。長く持つ・配当狙いの株に枠を残しましょう。`};
  const why = y >= 3 ? `配当利回り約 ${y.toFixed(1)}% で、長く持つなら配当も非課税。` : "利益が出ても税金がかかりません。";
  if (n.left >= cost) return {acc: "nisa", text: `NISA 枠で買えます（残り ${man(n.left)}円 → 買った後 ${man(n.left - cost)}円）。${why}`};
  const can = roundLot(n.left / price);
  return {acc: can > 0 ? "nisa" : "tokutei", text: can > 0 ? `NISA 枠の残り ${man(n.left)}円 では ${can}株 まで。残りは特定口座で。` : `NISA 枠の残り ${man(n.left)}円 では1株も買えません。特定口座で。`};
}

// ───────────── GitHub API ─────────────
let tab = "orders", sub = null, D = {open: [], closed: []};   // D: 取得したデータ
const LZ = {};   // 画面を開いたときに読むデータ（検証・改善ログ・質問・通知・実行状況）
function status(msg, err) { const s = $("#status"); s.textContent = msg || ""; s.className = err ? "err" : ""; }
let toastT;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), 2400); }

async function api(path, opt = {}) {
  const {repo, token} = cfg();
  if (!repo) throw new Error("設定の「リポジトリ」が空です。owner/name の形で入力して保存してください");
  if (!token) throw new Error("設定の「トークン」が空です。入力して保存してください");
  const r = await fetch(path.startsWith("https://") ? path : `https://api.github.com/repos/${repo}${path ? "/" + path : ""}`, {
    ...opt,
    headers: {Authorization: `Bearer ${token}`, Accept: opt.raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
              "X-GitHub-Api-Version": "2022-11-28", ...(opt.body ? {"Content-Type": "application/json"} : {})},
    cache: "no-store",
  });
  const exp = r.headers.get("github-authentication-token-expiration");   // 読めればトークンの期限を覚える
  if (exp) { const d = exp.slice(0, 10); if (d !== P().tokenExp && /^\d{4}-\d{2}-\d{2}$/.test(d)) setP({tokenExp: d, tokenExpAuto: true}); }
  if (!r.ok) {
    const body = (await r.text()).slice(0, 160);
    const hint = {401: "トークンが無効か期限切れです。作り直して設定に貼ってください", 403: "権限が足りません（Contents: 読み取り / Actions: 読み書き が付いているか確認）",
                  404: "見つかりません"}[r.status] || body;
    const e = new Error(`GitHub ${r.status}: ${hint}`); e.status = r.status; e.detail = body; throw e;
  }
  return r;
}
const file = async p => (await api(`contents/${p}`, {raw: true})).text();
const json = async p => JSON.parse(await file(p));
const ls = async p => (await (await api(`contents/${p}`)).json()).map(x => x.name).sort();
async function latest(base) {   // 年→月→日 と辿って最後のファイル
  const y = (await ls(base)).filter(n => /^\d{4}$/.test(n)).pop(); if (!y) return null;
  const m = (await ls(`${base}/${y}`)).filter(n => /^\d{2}$/.test(n)).pop();
  const d = (await ls(`${base}/${y}/${m}`)).filter(n => n.endsWith(".json")).pop();
  return json(`${base}/${y}/${m}/${d}`);
}
const safe = async (f, dflt) => { try { return await f(); } catch (e) { if (e.status === 404) return dflt; throw e; } };
const jsonl = async p => (await file(p)).trim().split("\n").filter(Boolean).map(JSON.parse);

let loading = false;
async function load() {
  if (loading) return; loading = true;
  $("#reload").classList.add("spin"); status("読み込み中…");
  try {
    try { await api(""); } catch (e) {
      if (e.status === 404) throw new Error(`リポジトリ「${cfg().repo}」にアクセスできません（GitHub の返事: ${(e.detail || "").replace(/\s+/g, " ").slice(0, 100)}）。①名前の綴り ②トークンの対象がこのリポジトリか ③トークンの期限、を GitHub の Settings → Developer settings → Fine-grained tokens で確認してください`);
      throw e;
    }
    const [open, closed, morning, midday, calls, prices, perf, notes, lessons, u, act, bookM, bookC, chal, pushed] = await Promise.all([
      safe(() => json("data/positions/open.json"), []),
      safe(() => json("data/positions/closed.json"), []),
      safe(() => latest("data/trade/main/forecasts"), null),
      safe(() => latest("data/trade/main/midday"), null),
      safe(() => json("data/trade/calls.json"), null),   // AI の買い・売りの判断すべての結果（src/trade/calls.py）
      safe(() => json("prices.json?ref=prices"), null),   // 現在値（watch.yml などが専用ブランチ prices に置く）
      safe(() => json("data/trade/performance.json"), null),
      safe(() => json("data/trade/notes.json"), {}),
      safe(() => json("data/trade/lessons.json"), null),
      safe(() => json("data/user/app.json"), {}),
      safe(() => jsonl("data/portfolio/actual.jsonl"), []),
      safe(async () => (await json("data/trade/main/book.json")).equity, []),
      safe(async () => (await json("data/trade/challenger/book.json")).equity, []),
      safe(() => json("data/trade/challenger.json"), null),
      safe(() => json("data/user/push.json"), null),
    ]);
    D = {open, closed, morning, midday, calls, prices, perf, notes, lessons, U: u, act, bookM, bookC, chal,
      push: pushed?.key ? {key: pushed.key, ids: (pushed.subs || []).map(s => s.id)} : null, at: new Date()};
    try { localStorage.setItem("cache", JSON.stringify(D)); } catch {}
    status(`更新 ${D.at.toLocaleTimeString("ja-JP", {hour: "2-digit", minute: "2-digit"})}`);
    for (const k in LZ) delete LZ[k];
    flushQueue();
  } catch (e) {
    const c = localStorage.getItem("cache");
    if (c) { D = JSON.parse(c); status(`${e.message}（前回の表示を出しています）`, true); } else status(e.message, true);
  }
  loading = false; $("#reload").classList.remove("spin");
  render(); readPush().catch(() => {});
}
// 画面を開いたときに読むデータ。読み終わったら描き直す
function lazy(key, fn) {
  if (key in LZ) return LZ[key];
  LZ[key] = undefined;
  const at = `${tab}/${sub}`;
  fn().then(v => { LZ[key] = v ?? null; }).catch(e => { LZ[key] = {error: e.message, status: e.status}; })
    .finally(() => { if (`${tab}/${sub}` === at) render(); });
  return undefined;
}
const loadingBox = '<div class="skeleton"></div>';

// ───────────── GitHub Actions に頼む（電波が無ければ予約） ─────────────
const WF_LABEL = {"position.yml": "売買の登録", "prices.yml": "現在値の更新", "appdata.yml": "データの保存", "import.yml": "CSV の取り込み", "ask.yml": "AI への質問"};
async function post(wf, inputs) {
  const repo = await (await api("")).json();
  await api(`actions/workflows/${wf}/dispatches`, {method: "POST", body: JSON.stringify({ref: repo.default_branch, ...(inputs ? {inputs} : {})})});
}
const isNet = e => e instanceof TypeError || !navigator.onLine;
function enqueue(wf, inputs, label) {
  const q = LSJ("queue", []); q.push({wf, inputs, label, at: new Date().toISOString()}); LSS("queue", q);
  updateQueueBadge();
}
let flushing = false;
async function flushQueue() {
  const q = LSJ("queue", []);
  if (!q.length || flushing || !navigator.onLine) return;
  flushing = true;
  let sent = 0;
  while (LSJ("queue", []).length) {
    const [it, ...rest] = LSJ("queue", []);
    try { await post(it.wf, it.inputs); sent++; LSS("queue", rest); } catch (e) { if (isNet(e)) break; LSS("queue", rest); toast(`送れませんでした: ${it.label}（${e.message}）`); }
    await new Promise(r => setTimeout(r, 1500));
  }
  flushing = false; updateQueueBadge();
  if (sent) { toast(`予約していた ${sent}件 を送りました。1分ほどで反映します`); setTimeout(load, 60000); }
}
function updateQueueBadge() { const n = LSJ("queue", []).length, b = $("#qbadge"); if (b) { b.hidden = !n; b.textContent = `送信待ち ${n}`; } }
addEventListener("online", flushQueue);

// 起動して、終わるまで見守る（終わったら読み直す）。戻り値 true=成功 / "queued"=予約 / false=失敗
async function dispatch(wf, inputs, box, doneMsg) {
  const show = (h, done) => { const el = typeof box === "string" ? $(box) : box; if (el) el.innerHTML = done ? h : `<div class="step"><span class="dotp"></span>${h}</div>`; };
  const t0 = Date.now();
  try { await post(wf, inputs); } catch (e) {
    if (isNet(e) && wf !== "prices.yml") {
      enqueue(wf, inputs, doneMsg);
      show('<div class="alert info">📡 電波が無いため予約しました。つながったら自動で送ります。</div>', true);
      return "queued";
    }
    throw e;
  }
  show("GitHub に送信しました。処理を待っています…");
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, i < 3 ? 4000 : 6000));
    let run;
    try { run = (await (await api(`actions/workflows/${wf}/runs?per_page=5&event=workflow_dispatch`)).json()).workflow_runs
      .find(r => new Date(r.created_at) >= t0 - 30000); } catch { continue; }
    if (!run) continue;
    if (run.status !== "completed") { show(`${run.status === "queued" ? "順番待ち" : "実行中"}…（${Math.round((Date.now() - t0) / 1000)}秒）`); continue; }
    if (run.conclusion === "success") { show(`<div class="alert ok">✅ ${esc(doneMsg)}</div>`, true); toast(doneMsg); await load(); return true; }
    show(`<div class="alert bad">❌ 失敗しました（${esc(run.conclusion)}）。<a href="${esc(run.html_url)}" target="_blank" rel="noopener">GitHub で理由を見る</a></div>`, true);
    return false;
  }
  show('<div class="alert">⏳ 時間がかかっています。少し後に ↻ で読み直してください。</div>', true);
  return false;
}
// 自分のデータ（data/user/app.json）を保存する
function saveU(op, key, {id = "", value, box = "#umsg", msg = "保存しました"} = {}) {
  return dispatch("appdata.yml", {op, key, id, value: value === undefined ? "" : JSON.stringify(value)}, box, msg)
    .catch(e => { const el = $(box); if (el) el.innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; return false; });
}

// ───────────── iPhone への通知（Web Push） ─────────────
// 宛先を appdata.yml で data/user/push.json に渡し、Actions（src/push.py）が Apple の窓口へ直接送る。
let pushSub = {on: false, id: "", read: false}, pushBusy = false;   // この端末の今の宛先
const b64url = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const pushIdOf = async s => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s.endpoint)))].slice(0, 6).map(b => b.toString(16).padStart(2, "0")).join("");
async function readPush() {
  if (!canPush()) return;
  const s = await (await navigator.serviceWorker.ready).pushManager.getSubscription(), old = pushSub;
  const same = s && (!D.push || b64url(s.options.applicationServerKey) === D.push.key);
  pushSub = {on: !!same, id: s ? await pushIdOf(s) : "", read: true};
  if (!old.read || old.on !== pushSub.on || old.id !== pushSub.id) { drawPush(); if (tab === "orders") render(); }
}
function pushState() {   // [状態, 説明, 押せる操作]
  if (!canPush()) return ["使えません", "Safari の共有ボタンから「ホーム画面に追加」し、そのアイコンから開くと使えます。", ""];
  if (Notification.permission === "denied") return ["止められています", "iPhone の 設定 → 通知 → 株AI で「通知を許可」をオンにしてください。", ""];
  if (!D.push) return ["準備待ち", "鍵の設置（scripts/setup_push.py）が済むと、ここで始められます。", ""];
  if (pushSub.on && D.push.ids.includes(pushSub.id)) return ["届きます", "下で選んだ種類の通知が、この iPhone に直接届きます。", "off"];
  if (pushSub.on && LSJ("queue", []).some(q => q.inputs?.key === "push")) return ["送信待ち", "電波がつながると登録します。", ""];
  return [LSJ("push", false) ? "切れています" : "オフ", LSJ("push", false) ? "もう一度オンにしてください（オンにした直後なら、登録に数分かかることがあります。↻ で読み直してください）。" : "朝・昼の注文や損切り・利確を、この iPhone に直接知らせます（ほかのアプリは要りません）。", "on"];
}
const pushLost = () => LSJ("push", false) && D.push && pushSub.read && !pushBusy && canPush() && pushState()[0] === "切れています";
function pushBox() {
  const [st, note, act] = pushState();
  return `<div class="row"><span>この iPhone への通知</span><b>${pushBusy ? "処理中" : st}</b></div><div class="note">${pushBusy ? "1分ほどかかります。このままお待ちください。" : note}</div>
    ${act ? `<button class="btn ${act === "on" ? "pri" : ""}" id="pushbtn" style="width:100%;margin-top:10px" ${pushBusy ? "disabled" : ""}>${act === "on" ? "通知を受け取る" : "この iPhone への通知を止める"}</button>` : ""}`;
}
function drawPush() {   // 入力中の設定を消さないよう、この欄だけ描き直す
  const el = $("#pushbox"); if (!el) return;
  el.innerHTML = pushBox();
  const b = $("#pushbtn"); if (b) b.onclick = () => pushTurn(pushState()[2]);
}
async function pushTurn(to) {
  if (pushBusy) return;
  pushBusy = true; drawPush();
  let bad = "";
  try {
    const ask = to === "on" ? await Notification.requestPermission() : "granted";   // 押した直後に聞く（iPhone の決まり）
    const pm = (await navigator.serviceWorker.ready).pushManager, old = await pm.getSubscription();
    if (ask !== "granted") bad = "通知が許可されませんでした";
    else if (to === "on") {
      await old?.unsubscribe();   // 切れた宛先や、前の鍵の宛先を使い回さない
      const s = await pm.subscribe({userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(D.push.key.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0))});
      LSS("push", true); await readPush();
      await saveU("add", "push", {value: [s.endpoint, b64url(s.getKey("p256dh")), b64url(s.getKey("auth"))], box: "#pushmsg", msg: "通知をオンにしました"});
    } else {
      const id = old && await pushIdOf(old);
      await old?.unsubscribe(); LSS("push", false); await readPush();
      if (id) await saveU("remove", "push", {id, box: "#pushmsg", msg: "通知を止めました"});
    }
  } catch (e) { bad = `通知の設定を変えられませんでした（${e.name || "エラー"}）`; }
  pushBusy = false; drawPush();
  if (bad) { toast(bad); const m = $("#pushmsg"); if (m) m.innerHTML = `<div class="alert bad">${esc(bad)}</div>`; }
}

// ───────────── データの見方 ─────────────
const isNewer = (a, b) => a && (!b || a.date >= b.date);
// 現在値: prices ブランチの値 → 無ければ予想ファイルの値（昼の前場終値か、朝の前日終値）
function quoteOf(tk) {
  const q = D.prices?.prices?.[tk];
  if (q?.price) return {price: q.price, prev: q.prev_close, at: q.at, hist: q.history, ohlc: q.ohlc, day: q.day};
  const m = D.midday?.stocks?.find(s => s.ticker === tk), f = D.morning?.stocks?.find(s => s.ticker === tk);
  if (m?.am_close && isNewer(D.midday, D.morning)) return {price: m.am_close, prev: m.ref_close, at: `${D.midday.date} 前場終値`};
  if (f?.ref_close) return {price: f.ref_close, at: "前日終値（朝の予想時点）"};
  return null;
}
function levelsOf(tk) {   // 損切り・利確（昼の変更 → 朝の変更 → 今日の買い注文）
  let lv = {};
  for (const doc of [D.morning, D.midday].filter(Boolean)) {
    if (doc.levels?.[tk]) lv = {stop: doc.levels[tk].stop ?? undefined, take_profit: doc.levels[tk].take_profit ?? undefined};
    for (const o of doc.orders || []) if (o.ticker === tk && o.side === "buy") lv = {stop: o.stop ?? lv.stop, take_profit: o.take_profit ?? lv.take_profit};
    for (const u of doc.updates || []) if (u.ticker === tk) lv = {stop: u.stop ?? lv.stop, take_profit: u.take_profit ?? (u.clear_tp ? undefined : lv.take_profit)};
  }
  return lv;
}
const nameOf = tk => (D.morning?.stocks || []).find(s => s.ticker === tk)?.name || (D.open || []).find(l => l.ticker === tk)?.name
  || (U().watch || []).find(w => w.ticker === tk)?.name || (D.closed || []).find(l => l.ticker === tk)?.name || code(tk);
function aiOf(tk) {   // 今の AI の判断（昼が新しければ昼）
  const m = isNewer(D.midday, D.morning) ? D.midday?.stocks?.find(s => s.ticker === tk) : null;
  const f = D.morning?.stocks?.find(s => s.ticker === tk);
  return m ? {...f, ...m, when: "昼"} : f ? {...f, when: "朝"} : null;
}
const ACT = {buy: ["買い", "b-buy"], sell: ["売り", "b-sell"], hold: ["持つ", "b-hold"], none: ["見送り", ""]};
const actBadge = a => { const [t, c] = ACT[a] || [a || "—", ""]; return `<span class="badge ${c}">${esc(t)}</span>`; };
const CONF = {high: "自信 高", mid: "自信 中", low: "自信 低"};
const accBadge = a => `<span class="badge ${a === "nisa" ? "b-nisa" : ""}">${ACC[a]}</span>`;

function lotView(l) {
  const q = quoteOf(l.ticker), acc = accOf(l);
  if (!q) return {l, acc, q: null};
  const e = econ({shares: l.shares, buy: l.buy_price, sell: q.price, account: acc, buyFee: l.buy_fee});
  const base = q.prev && l.buy_date < todayJ() ? q.prev : l.buy_price;
  return {l, acc, q, e, day: (q.price - base) * l.shares, value: q.price * l.shares, cost: l.buy_price * l.shares};
}
function portfolio() {
  const vs = (D.open || []).map(lotView), ok = vs.filter(v => v.q);
  const s = k => sum(ok, v => typeof k === "function" ? k(v) : v[k]);
  return {vs, priced: ok.length, value: s("value"), cost: s("cost"), gross: s(v => v.e.gross), pre: s(v => v.e.pre), net: s(v => v.e.net), day: s("day"),
          byAcc: Object.keys(ACC).map(a => ({a, value: sum(ok.filter(v => v.acc === a), v => v.value), pre: sum(ok.filter(v => v.acc === a), v => v.e.pre)})).filter(x => x.value)};
}
function closedView(c) {
  const e = econ({shares: c.shares, buy: c.buy_price, sell: c.sell_price, account: accOf(c), buyFee: c.buy_fee, sellFee: c.sell_fee});
  return {...c, e, acc: accOf(c), held: days(c.buy_date, c.sell_date)};
}
function allOrders() {   // 今日の注文（朝・昼）
  const out = [];
  for (const [when, doc] of [["朝", D.morning], ["昼", D.midday]]) {
    if (!doc || doc.date !== todayJ()) continue;
    for (const o of doc.orders || []) out.push({...o, when, date: doc.date, key: `${when}-${o.side}-${o.ticker}`});
  }
  return out.sort((a, b) => (a.side !== "sell") - (b.side !== "sell"));
}
// 約定したはずか（今日の5分足の高値・安値から。約20分遅れ）。"yes" / "maybe"（指値ちょうど）/ null
function fillOf(o) {
  const day = D.prices?.prices?.[o.ticker]?.day;
  if (!day || !String(D.prices?.updated_at).startsWith(todayJ())) return null;
  if (o.type === "market") return "yes";
  const hit = (lim, hl) => !hl || lim == null ? null : o.side === "buy" ? (hl.low < lim ? "yes" : hl.low === lim ? "maybe" : null) : (hl.high > lim ? "yes" : hl.high === lim ? "maybe" : null);
  const md = D.midday?.date === todayJ() ? D.midday : {};
  if (o.when === "昼") return hit(o.limit, day.pm);
  let r = hit(o.limit, day.am);
  if (!r && !(md.cancels || []).some(c => c.ticker === o.ticker && c.side === o.side))
    r = hit((md.changes || []).find(c => c.ticker === o.ticker && c.side === o.side)?.limit ?? o.limit, day.pm);
  return r;
}
const isRegistered = o => o.side === "buy" ? [...(D.open || []), ...(D.closed || [])].some(x => x.ticker === o.ticker && x.buy_date === o.date)
  : (D.closed || []).some(x => x.ticker === o.ticker && x.sell_date === o.date);
// 注文の状態（端末に保存）: todo 未判断 / filled 約定 / skip 自分の判断で見送り / none 不成立（指値に届かず）
const OST = {todo: "未判断", filled: "約定", skip: "見送り", none: "不成立"};
const ostOf = o => { if (isRegistered(o)) return "filled"; const v = LSJ(`ost:${todayJ()}`, {})[o.key]; return v === "skip" || v === "none" ? v : "todo"; };
const dropped = o => ["skip", "none"].includes(ostOf(o));
const setOst = (k, v) => { const m = LSJ(`ost:${todayJ()}`, {}); m[k] = v; LSS(`ost:${todayJ()}`, m); };
// 見送りをサーバーにも渡す（引け後の「約定したはず」の通知から外すため）。毎回、今日の見送りを丸ごと送る
async function sendSkips() {
  const m = LSJ(`ost:${todayJ()}`, {}), keys = Object.keys(m).filter(k => m[k] === "skip" || m[k] === "none");
  const inputs = {op: "set", key: "skips", id: "", value: JSON.stringify({date: todayJ(), keys})};
  try { await post("appdata.yml", inputs); } catch (e) {
    if (isNet(e)) enqueue("appdata.yml", inputs, "見送りの保存"); else toast(`見送りを通知に反映できませんでした（${e.message}）`);
  }
}

// 現金の推定（登録した「ある日の現金」から売買・配当・入出金を足し引き。src/userdata.cash_on と同じ）
function cashOn(day) {
  const c = U().cash; if (!c?.date) return null;
  const flows = [];
  for (const x of [...(D.open || []), ...(D.closed || [])]) { const a = x.shares * x.buy_price; flows.push([x.buy_date, -(a + (x.buy_fee ?? fee(a, accOf(x))))]); }
  for (const x of D.closed || []) {
    const a = x.shares * x.sell_price, sf = x.sell_fee ?? fee(a, accOf(x)), bf = x.buy_fee ?? fee(x.shares * x.buy_price, accOf(x));
    const g = a - sf - x.shares * x.buy_price - bf; flows.push([x.sell_date, a - sf - (g > 0 && accOf(x) !== "nisa" ? g * P().taxRate / 100 : 0)]);
  }
  for (const x of U().dividends || []) flows.push([x.date, +x.amount]);
  for (const x of U().flows || []) flows.push([x.date, +x.amount]);
  let cash = +c.amount;
  for (const [dt, v] of flows) { if (c.date < dt && dt <= day) cash += v; else if (day < dt && dt <= c.date) cash -= v; }
  return cash;
}
function money() {
  const pf = portfolio(), cash = cashOn(todayJ());
  const pend = sum(allOrders().filter(o => o.side === "buy" && !isRegistered(o) && !dropped(o)), o => { const p = o.type === "market" ? (quoteOf(o.ticker)?.price || 0) : o.limit; return p * o.shares + fee(p * o.shares, "tokutei"); });
  const total = cash == null ? null : cash + pf.value;
  const bySt = {}; pf.vs.filter(v => v.q).forEach(v => { bySt[v.l.ticker] = (bySt[v.l.ticker] || 0) + v.value; });
  const top = Object.entries(bySt).sort((a, b) => b[1] - a[1])[0];
  return {pf, cash, pend, power: cash == null ? null : cash - pend, total, top: top ? {tk: top[0], v: top[1], pct: top[1] / (total || pf.value) * 100} : null};
}
function monthLoss() {   // 今月の実現損益と、損失の上限
  const m = todayJ().slice(0, 7), v = sum((D.closed || []).filter(c => String(c.sell_date).startsWith(m)).map(closedView), c => c.e.pre);
  const lim = +U().loss_limit || 0;
  return {v, lim, over: lim > 0 && v <= -lim, near: lim > 0 && v <= -lim * 0.7};
}

// ───────────── 用語の説明 ─────────────
const TERMS = {
  pre: ["手数料込みの損益", "値上がり・値下がりの損益から、買いと売りの手数料（野村の表で見積り）を引いたもの。税金は引く前。"],
  be: ["損益分岐", "手数料（往復）を払っても損しない売値。これより上で売れば利益。"],
  pf: ["プロフィットファクター", "勝ちの合計 ÷ 負けの合計。1 より大きければ全体で儲かっている。1.5 以上なら良好。"],
  rr: ["リスクリワード", "損切りまでの幅に対する、利確までの幅の比。2 なら「負けると1、勝つと2」。"],
  win: ["勝率", "利益で終わった取引の割合。リスクリワードが大きければ勝率が低くても儲かる。"],
  dir: ["方向の的中", "AI が上がる・下がるを当てた割合。50% が当てずっぽう。"],
  cover: ["範囲に入った率", "AI の「50%の確率で入る範囲」に、実際の終値が入った割合。50% 前後が正しい幅。"],
  skill: ["基準より良い", "素朴な予想（前日終値のまま）と比べて、予想の誤差がどれだけ小さいか。プラスなら AI に意味がある。"],
  nisa: ["NISA 成長投資枠", "年240万円・生涯1,200万円（簿価）まで、売却益と配当が非課税。売ると生涯枠は翌年に戻るが、年の枠は戻らない。損失は他の利益と相殺できない。"],
  dd: ["最大下落", "資産が一番高かったときから、一番下がったときまでの下落率。"],
  stop: ["損切り（逆指値）", "この値以下になったら自動で売る注文。損を小さく抑える。野村では「逆指値」で入れる。"],
  tp: ["利確", "この値になったら売って利益を確定する指値。「なし」のときは入れない（上がった分は損切りを引き上げて守る）。"],
  harvest: ["損出し", "含み損の株を年内に売って損を確定し、その年の利益にかかる税金を減らすこと（特定口座どうし）。"],
  power: ["買付余力", "登録した現金から、今日まだ約定していない買い注文の代金を引いたもの（目安）。"],
  sector: ["業種の偏り", "同じ業種の株は一緒に動きやすい。1つの業種に偏ると、悪いニュースで全部下がる。"],
  fill: ["約定したはず", "今日の高値・安値（約20分遅れの5分足）が指値に届いたかで判定。指値ちょうどは順番待ちで約定しないこともある。"],
  equity: ["口座の資産", "保有の時価 + 現金（登録した現金から売買・配当・入出金を足し引きした推定）。"],
  chal: ["挑戦者", "改良中の予想の手順。本番と並べて紙上で売買し、10営業日以上で良ければ本番に採用される。"],
  maxe: ["寄付の上限", "成行の買いで、寄付（最初の値段）がこれを超えると、損切りまでの幅が広がって1回の損失の上限を超える。超えたら株数を減らす。"],
  alloc: ["資産の内訳", "銘柄ごとの評価額と現金の割合。現金は、登録した残高があればそれ、なければ設定の運用資金から計算した目安。"],
  assetv: ["評価額と取得額", "取得額は今持っている株を買った代金、評価額は今の値段での価値。差が含み損益（手数料を引く前）。"],
  realized: ["確定損益", "売って確定した損益の累計。売るとその分は取得額・評価額から外れ、確定損益に移る。合計（含み＋確定）が実際の増減。"],
  call: ["当たり・外れの決め方", "AI が「買い」「売り」と言った日の寄付（昼の判断は前場の終値）から、その日を1日目とした5営業日目の終値までの値動きで決める。買いは上がれば当たり、売りは下がれば当たり。あなたが実際に売買したかどうかは関係なく、全部数える。"],
  base5: ["全銘柄の平均", "同じ日に AI が予想した全銘柄を、同じ期間持った場合の平均。買いはこれより高く、売りはこれより低ければ、AI の選び方に意味がある（相場全体が上がっただけ、と区別するため）。"],
  sim: ["注文どおりに買っていたら", "AI の買い注文を全部入れ、損切り・利確・期限（12/28 からの注文は40営業日、それより前は5営業日）のうち早いもので売った場合の損益（手数料込みの見積り）。指値に届かなかったものは入らない。"],
  diropen: ["寄付から見た方向", "予想した終値が、その日の寄付より上か下かを当てた割合。朝の時点で分かる夜間の値動きを除くので、実際の売買で取れる分に近い。50% が当てずっぽう。"],
  origin: ["AI どおり / 自分の判断", "登録のときに選ぶ。どちらの判断が儲かったかを分析で比べられる。"],
};
const qm = k => `<button class="q" data-term="${k}" aria-label="${esc(TERMS[k]?.[0] || k)}の説明">?</button>`;
function sheet(html) {
  const s = $("#sheet"); s.innerHTML = `<div class="sheet-bg"></div><div class="sheet-body">${html}<button class="primary" id="shclose">閉じる</button></div>`;
  s.hidden = false; s.querySelector(".sheet-bg").onclick = closeSheet; $("#shclose").onclick = closeSheet;
}
function closeSheet() { $("#sheet").hidden = true; }
document.addEventListener("click", ev => {
  const b = ev.target.closest("[data-term]"); if (!b) return;
  ev.stopPropagation(); ev.preventDefault();
  const [t, d] = TERMS[b.dataset.term] || ["", ""]; sheet(`<h3 style="margin-top:0">${esc(t)}</h3><p>${esc(d)}</p>`);
}, true);

// ───────────── グラフ ─────────────
// 折れ線（複数の系列）。series: [{name, color, vals(数の配列・null 可), bold}]。指でなぞると値
let chartN = 0;
const CH = {};
function lineChart(dates, series, {unit = "%", height = 190, range = null, label = null, zero = false} = {}) {
  const id = `ch${++chartN}`;
  if (dates.length < 2) return '<div class="empty">データがまだありません（2日分たまると表示）</div>';
  const W = 340, H = height, L = 40, R = 8, T = 10, B = 20;
  const all = series.flatMap(s => s.vals).filter(v => v != null && isFinite(v));
  const lo = Math.min(...all, unit === "%" || zero ? 0 : Infinity), hi = Math.max(...all, unit === "%" || zero ? 0 : -Infinity), span = (hi - lo) || 1;
  const X = i => L + (W - L - R) * i / (dates.length - 1), Y = v => T + (H - T - B) * (1 - (v - lo) / span);
  const fmt = v => unit === "%" ? `${v.toFixed(1)}%` : HIDE() ? "" : Math.abs(v) >= 1e4 ? `${(v / 1e4).toFixed(0)}万` : Math.round(v);
  const ticks = [lo, unit === "%" || zero ? 0 : null, hi].filter(v => v != null).filter((v, i, a) => a.findIndex(w => Math.abs(Y(w) - Y(v)) < 12) === i);
  const grid = ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)" ${v === 0 ? "" : 'stroke-dasharray="3 3"'}/><text x="${L - 4}" y="${Y(v) + 4}" text-anchor="end" font-size="10" fill="var(--sub)">${fmt(v)}</text>`).join("");
  const lines = series.map(s => { const pts = s.vals.map((v, i) => v == null || !isFinite(v) ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).filter(Boolean);
    return pts.length > 1 ? `<polyline fill="none" stroke="var(${s.color})" stroke-width="${s.bold ? 2.6 : 1.8}" stroke-linejoin="round" points="${pts.join(" ")}"/>` : ""; }).join("");
  const last = s => [...s.vals].reverse().find(v => v != null);
  const f2 = label || (v => v == null ? "—" : unit === "%" ? pct(v) : `${pm(v)}円`);
  CH[id] = {dates, series, X, W, L, R, f2};
  return `${range ? `<div class="seg sm" data-range="${range.key}">${range.opts.map(([k, t]) => `<button data-r="${k}" class="${range.cur === k ? "on" : ""}">${t}</button>`).join("")}</div>` : ""}
    <svg class="chart" data-chart="${id}" viewBox="0 0 ${W} ${H}" role="img" aria-label="推移のグラフ">${grid}${lines}
    <line class="cur" y1="${T}" y2="${H - B}" stroke="var(--fg)" stroke-width="1" opacity="0"/>
    <text x="${L}" y="${H - 4}" font-size="10" fill="var(--sub)">${dates[0].slice(5)}</text><text x="${W - R}" y="${H - 4}" text-anchor="end" font-size="10" fill="var(--sub)">${dates.at(-1).slice(5)}</text></svg>
    <div class="legend">${series.map(s => `<span><i style="background:var(${s.color})"></i>${esc(s.name)} <b class="${cls(last(s))}">${f2(last(s))}</b></span>`).join("")}</div>
    <div class="note" data-tip="${id}">グラフを指でなぞると、その日の値が見られます。</div>`;
}
function bindCharts() {
  $$("[data-range]").forEach(g => g.querySelectorAll("button").forEach(b => b.onclick = () => { RANGES[g.dataset.range] = b.dataset.r; render(); }));
  $$("svg[data-chart]").forEach(svg => {
    const c = CH[svg.dataset.chart]; if (!c) return;
    const move = ev => {
      const rc = svg.getBoundingClientRect(), x = ((ev.touches?.[0] || ev).clientX - rc.left) / rc.width * c.W;
      const i = Math.max(0, Math.min(c.dates.length - 1, Math.round((x - c.L) / (c.W - c.L - c.R) * (c.dates.length - 1))));
      const cur = svg.querySelector(".cur"); cur.setAttribute("x1", c.X(i)); cur.setAttribute("x2", c.X(i)); cur.setAttribute("opacity", ".5");
      const tip = $(`[data-tip="${svg.dataset.chart}"]`);
      if (tip) tip.innerHTML = `<b>${esc(c.dates[i])}</b>　` + c.series.map(s => `${esc(s.name)} <b class="${cls(s.vals[i])}">${c.f2(s.vals[i])}</b>`).join("　");
      if (svg.dataset.candle) candleTip(svg, i);
    };
    svg.addEventListener("touchstart", move, {passive: true}); svg.addEventListener("touchmove", move, {passive: true}); svg.addEventListener("mousemove", move);
  });
}
const RANGES = {eq: "all", cc: "all", cd: "3m", as: "all"};
const cut = (arr, r) => r === "all" ? arr : arr.slice(-{"1m": 21, "3m": 63, "6m": 126}[r]);
const RANGE_OPTS = [["1m", "1か月"], ["3m", "3か月"], ["all", "全期間"]];

// ローソク足（日足）。取得単価・損切り・利確・予想の範囲を重ねる
function candles(ohlc, {buy, stop, tp, band} = {}) {
  if (!ohlc || ohlc.length < 2) return '<div class="empty">日足のデータがまだありません（次の現在値の更新で入ります）</div>';
  const id = `ch${++chartN}`, rows = ohlc, W = 340, H = 210, L = 44, R = 30, T = 8, B = 18, n = rows.length;
  const ext = [...rows.flatMap(r => [r[2], r[3]]), buy, stop, tp, band?.lo, band?.hi].filter(v => v != null && isFinite(v));
  const lo = Math.min(...ext) * 0.995, hi = Math.max(...ext) * 1.005, sp = hi - lo;
  const cw = (W - L - R) / n, X = i => L + cw * (i + 0.5), Y = v => T + (H - T - B) * (1 - (v - lo) / sp);
  const body = rows.map((r, i) => { const [, o, h, l, c] = r, up = c >= o, col = up ? "--up" : "--down";
    return `<line x1="${X(i)}" x2="${X(i)}" y1="${Y(h)}" y2="${Y(l)}" stroke="var(${col})" stroke-width="1"/><rect x="${X(i) - cw * 0.35}" y="${Y(Math.max(o, c))}" width="${Math.max(1, cw * 0.7)}" height="${Math.max(1, Math.abs(Y(o) - Y(c)))}" fill="var(${col})" rx="1"/>`; }).join("");
  const hl = (v, c, t, d) => v == null ? "" : `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(${c})" stroke-dasharray="${d}" stroke-width="1.2"/><text x="${W - R + 2}" y="${Y(v) + 3}" font-size="9" fill="var(${c})">${t}</text>`;
  const bandSvg = band?.lo && band?.hi ? `<rect x="${W - R - cw * 3}" y="${Y(band.hi)}" width="${cw * 3}" height="${Y(band.lo) - Y(band.hi)}" fill="var(--acc)" opacity=".18"/>` : "";
  const yl = [lo, (lo + hi) / 2, hi].map(v => `<text x="${L - 4}" y="${Y(v) + 3}" text-anchor="end" font-size="10" fill="var(--sub)">${px(v)}</text>`).join("");
  CH[id] = {dates: rows.map(r => r[0]), series: [], X, W, L: L + cw / 2, R: R + cw / 2, f2: v => v, ohlc: rows};
  return `<svg class="chart" data-chart="${id}" data-candle="1" viewBox="0 0 ${W} ${H}" role="img" aria-label="ローソク足">${yl}${bandSvg}${body}
    ${hl(buy, "--sub", "取得", "4 3")}${hl(stop, "--down", "損切", "3 3")}${hl(tp, "--up", "利確", "3 3")}
    <line class="cur" y1="${T}" y2="${H - B}" stroke="var(--fg)" stroke-width="1" opacity="0"/>
    <text x="${L}" y="${H - 4}" font-size="10" fill="var(--sub)">${rows[0][0].slice(5)}</text><text x="${W - R}" y="${H - 4}" text-anchor="end" font-size="10" fill="var(--sub)">${rows.at(-1)[0].slice(5)}</text></svg>
    <div class="note" data-tip="${id}">指でなぞると、その日の始値・高値・安値・終値。${band ? "右端の青い帯は今日の終値の予想範囲（50%）。" : ""}</div>`;
}
function candleTip(svg, i) {
  const c = CH[svg.dataset.chart], r = c.ohlc[i], tip = $(`[data-tip="${svg.dataset.chart}"]`);
  const prev = c.ohlc[i - 1]?.[4];
  if (tip) tip.innerHTML = `<b>${esc(r[0])}</b>　始 ${px(r[1])}　高 ${px(r[2])}　安 ${px(r[3])}　終 <b>${px(r[4])}</b>${prev ? ` <span class="${cls(r[4] - prev)}">${pct((r[4] / prev - 1) * 100)}</span>` : ""}`;
}
function spark(hist, buy, stop, tp) {
  if (!hist || hist.length < 2) return "";
  const W = 300, H = 46, v = hist.map(h => h[1]), ext = [...v, buy, stop, tp].filter(x => x != null && isFinite(x));
  const lo = Math.min(...ext), hi = Math.max(...ext), sp = (hi - lo) || 1, X = i => i / (v.length - 1) * W, Y = x => 3 + (H - 6) * (1 - (x - lo) / sp);
  const hl = (y, c, d) => y == null ? "" : `<line x1="0" x2="${W}" y1="${Y(y)}" y2="${Y(y)}" stroke="var(${c})" stroke-dasharray="${d}" stroke-width="1"/>`;
  const up = v.at(-1) >= (buy ?? v[0]);
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${hl(buy, "--sub", "4 3")}${hl(stop, "--down", "2 3")}${hl(tp, "--up", "2 3")}
    <polyline fill="none" stroke="var(${up ? "--up" : "--down"})" stroke-width="2" vector-effect="non-scaling-stroke" points="${v.map((x, i) => `${X(i).toFixed(1)},${Y(x).toFixed(1)}`).join(" ")}"/></svg>`;
}
function bars(items, fmt = yen) {   // [{label, v}] の横棒
  if (!items.length) return '<div class="empty">まだありません</div>';
  const m = Math.max(...items.map(x => Math.abs(x.v)), 1);
  return items.map(x => `<div class="row"><span style="flex:0 0 80px" class="sub">${esc(x.label)}</span>
    <span style="flex:1;display:flex;align-items:center"><span class="hbar" style="background:var(${x.v >= 0 ? "--up" : "--down"});width:${Math.max(2, Math.abs(x.v) / m * 100)}%"></span></span>
    <b class="${cls(x.v)} num" style="flex:0 0 auto">${x.v >= 0 && !HIDE() ? "+" : ""}${fmt(x.v)}</b></div>`).join("");
}
function donut(items, center = "") {   // [{label, v, color?}] の円グラフ（銘柄・業種など）。中央に合計
  const tot = sum(items, x => x.v); if (!(tot > 0)) return '<div class="empty">まだありません</div>';
  const C = ["--c1", "--c2", "--c4", "--nisa", "--warn", "--down", "--up", "--c3"];
  const col = (x, i) => x.color || C[i % C.length];
  let a = 0;
  const arcs = items.map((x, i) => { const f = x.v / tot, a0 = a, a1 = a + f * 2 * Math.PI; a = a1;
    const p = t => [60 + 50 * Math.sin(t), 60 - 50 * Math.cos(t)], [x0, y0] = p(a0), [x1, y1] = p(Math.min(a1, a0 + 2 * Math.PI - 1e-4));
    return `<path d="M${x0.toFixed(2)} ${y0.toFixed(2)} A50 50 0 ${f > 0.5 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}" fill="none" stroke="var(${col(x, i)})" stroke-width="18"/>`; }).join("");
  return `<div class="donut"><svg viewBox="0 0 120 120">${arcs}${center ? `<text x="60" y="56" text-anchor="middle" font-size="9" fill="var(--sub)">${esc(center)}</text><text x="60" y="72" text-anchor="middle" font-size="15" font-weight="700" fill="var(--fg)">${HIDE() ? MASK : man(tot)}</text>` : ""}</svg>
    <div>${items.map((x, i) => `<div class="row"><span><i class="dot" style="background:var(${col(x, i)})"></i>${esc(x.label)}</span><span class="num"><b>${(x.v / tot * 100).toFixed(0)}%</b> <span class="sub xs">${man(x.v)}円</span></span></div>`).join("")}</div></div>`;
}
function levelBar(price, stop, tp, buy) {
  if (stop != null && tp == null && price) return `<div class="barlbl"><span>損切り ${px(stop)}（${pct((stop / price - 1) * 100)}）</span><span>利確 なし（損切りを引き上げて守る）</span></div>`;
  if (stop == null || tp == null || !(tp > stop)) return "";
  const at = v => Math.max(0, Math.min(100, (v - stop) / (tp - stop) * 100));
  return `<div class="bar"><u style="left:${at(buy)}%"></u><i style="left:${at(price)}%"></i></div>
    <div class="barlbl"><span>損切り ${px(stop)}（${pct((stop / price - 1) * 100)}）</span><span>利確 ${px(tp)}（${pct((tp / price - 1) * 100)}）</span></div>`;
}
function rangeViz(r, ref, label, actual) {
  if (!r?.lo || !r?.hi || !ref) return "";
  const lo = Math.min(r.lo, ref, actual ?? ref) * 0.995, hi = Math.max(r.hi, ref, actual ?? ref) * 1.005, at = v => (v - lo) / (hi - lo) * 100;
  return `<div class="row" style="display:block"><div class="otitle"><span class="sub">${label}</span><span class="num"><b>${px(r.pred)}</b> <span class="${cls(r.pred - ref)} sub">${pct((r.pred / ref - 1) * 100)}</span></span></div>
    <div class="range"><div class="track"></div><div class="band" style="left:${at(r.lo)}%;width:${at(r.hi) - at(r.lo)}%"></div><div class="ref" style="left:${at(ref)}%"></div><div class="dot" style="left:${at(r.pred)}%"></div>${actual != null ? `<div class="act" style="left:${at(actual)}%"></div>` : ""}</div>
    <div class="barlbl"><span>${px(r.lo)}</span><span>50%の確率でこの範囲</span><span>${px(r.hi)}</span></div></div>`;
}

// ───────────── 今日やること・お知らせ（注文タブの先頭） ─────────────
const isWeekday = () => { const w = nowJ().getUTCDay(); return w >= 1 && w <= 5; };
function todos() {   // 今日やること（自動で済みになるものと、手でチェックするもの）
  const t = todayJ(), hm = hmJ(), os = allOrders(), out = [];
  if (!isWeekday()) {
    out.push({k: "week", t: "今週の振り返り（改善ログ・答え合わせ・成績）", go: "improve"});
    out.push({k: "cash", t: "現金の残高を確かめる（ずれていたら登録し直す）", go: "cash"});
    return out;
  }
  if (D.morning?.date === t) {
    out.push(os.some(o => o.when === "朝") ? {k: "am", t: `朝の注文 ${os.filter(o => o.when === "朝").length}件 を確認（9:00 まで）`,
      auto: os.filter(o => o.when === "朝").every(o => ostOf(o) !== "todo" || fillOf(o))} : {k: "am", t: "朝の指示を確認（今日は注文なし）", auto: true});
  } else out.push({k: "am", t: "朝の指示を待つ（7:30 ごろ届く）", auto: false});
  if (hm >= "11:40") out.push(D.midday?.date === t ? {k: "pm", t: "昼の指示を確認（12:25 まで）",
    auto: !((D.midday.orders || []).length + (D.midday.cancels || []).length + (D.midday.changes || []).length) || os.filter(o => o.when === "昼").every(o => ostOf(o) !== "todo")} : {k: "pm", t: "昼の指示を待つ（11:40 ごろ）"});
  if (os.length && hm >= "09:00") {
    const un = os.filter(o => fillOf(o) && !isRegistered(o) && !dropped(o));
    out.push({k: "fill", t: un.length ? `約定したはずの ${un.length}件 を登録` : "約定を確認して登録", auto: !un.length && os.every(o => isRegistered(o) || dropped(o) || (hm >= "15:40" && !fillOf(o)))});
  }
  if ((D.open || []).length && [D.morning, D.midday].some(d => d?.date === t && (d.updates || []).length))
    out.push({k: "lv", t: "保有株の逆指値・利確を、最新の値に直す（下の「保有株の逆指値・利確」）"});
  if (hm >= "16:40") out.push({k: "ver", t: "今日の答え合わせを見る", go: "verify"});
  return out;
}
function todoCard() {
  const items = todos(), chk = LSJ(`chk:${todayJ()}`, {});
  const done = items.filter(i => i.auto || chk[i.k]).length;
  return `<div class="card"><h2><span>今日やること</span><span class="sub xs">${done}/${items.length}</span></h2>
    <div class="gauge thin"><i style="width:${items.length ? done / items.length * 100 : 0}%;background:var(--up)"></i></div>
    ${items.map(i => { const d = i.auto || chk[i.k]; return `<div class="todo ${d ? "done" : ""}"><button class="ck" data-chk="${i.k}" ${i.auto ? "disabled" : ""} aria-label="済み">${d ? "✓" : ""}</button>
      <span class="${i.go ? "tap" : ""}" ${i.go ? `data-go="${i.go}"` : ""}>${esc(i.t)}${i.go ? ' <span class="chev">›</span>' : ""}</span></div>`; }).join("")}</div>`;
}
function alerts() {   // 注文タブの先頭に出すお知らせ（注文ごとの状態は注文カードに、保有株の分は保有タブに出す）
  const out = [], t = todayJ(), hr = nowJ().getUTCHours(), qn = LSJ("queue", []).length;
  if (qn) out.push(`<div class="alert info tap" data-flush="1"><b>📡 送信待ち ${qn}件</b><span>電波が戻ったら自動で送ります（タップで今すぐ）</span></div>`);
  if (isWeekday() && D.morning && D.morning.date < t && (hr > 8 || (hr === 8 && nowJ().getUTCMinutes() > 15)))
    out.push(`<div class="alert tap" data-go="status"><b>⏳ 今朝の予想がまだ</b><span>最新は ${esc(D.morning.date)}。実行状況を確認 →</span></div>`);
  const ha = holdAlerts();
  if (ha.length) out.push(`<div class="alert ${ha.some(a => a.bad) ? "bad" : ""} tap" data-go="holdings"><b>💼 保有株のお知らせ ${ha.length}件</b><span>${uniq(ha.map(a => a.t)).join("・")} → 保有タブで確認</span></div>`);
  const ml = monthLoss();
  if (ml.over) out.push(`<div class="alert bad"><b>🛑 今月の損失が上限を超えました</b><span>今月 ${pm(ml.v)}円（上限 ${yen(ml.lim)}円）。今月は新しい買いを休みましょう。</span></div>`);
  else if (ml.near) out.push(`<div class="alert"><b>⚠️ 今月の損失が上限に近い</b><span>今月 ${pm(ml.v)}円（上限 ${yen(ml.lim)}円）</span></div>`);
  if (pushLost()) out.push('<div class="alert tap" data-go="settings"><b>🔕 通知が切れています</b><span>設定で「通知を受け取る」をもう一度押してください →</span></div>');
  const ex = P().tokenExp;
  if (ex && days(t, ex) <= 14) out.push(`<div class="alert ${days(t, ex) <= 3 ? "bad" : ""} tap" data-go="settings"><b>🔑 トークンの期限が近い</b><span>${esc(ex)} に切れます（あと ${Math.max(0, days(t, ex))}日）。GitHub で作り直して設定に貼ってください。</span></div>`);
  return out.join("");
}
function holdAlerts() {   // 保有株の損切り・利確への接近、AI の売り判断、決算 → [{t, bad, html}]
  const out = [], t = todayJ(), near = +P().nearPct || 2, seen = new Set();
  const add = (cl, ttl, icon, body, attr = "") => out.push({t: ttl, bad: cl === "bad", html: `<div class="alert ${cl} ${attr ? "tap" : ""}" ${attr}><b>${icon} ${ttl}</b><span>${body}</span></div>`});
  for (const v of portfolio().vs) {
    if (!v.q || seen.has(v.l.ticker)) continue;   // 同じ銘柄を何回かに分けて買っていても1回だけ
    seen.add(v.l.ticker);
    const lv = levelsOf(v.l.ticker), p = v.q.price, nm = esc(v.l.name), ai = aiOf(v.l.ticker);
    if (lv.stop && p <= lv.stop) add("bad", "損切りライン割れ", "🛑", `${nm} ${px(p)}（損切り ${px(lv.stop)}）。逆指値が入っているか確認。`);
    else if (lv.stop && p <= lv.stop * (1 + near / 100)) add("", "損切りに接近", "⚠️", `${nm} ${px(p)}（損切り ${px(lv.stop)} まで ${pct((lv.stop / p - 1) * 100)}）`);
    if (lv.take_profit && p >= lv.take_profit) add("ok", "利確ライン到達", "🎯", `${nm} ${px(p)}（利確 ${px(lv.take_profit)}）`);
    else if (lv.take_profit && p >= lv.take_profit * (1 - near / 100)) add("ok", "利確に接近", "📈", `${nm} ${px(p)}（利確 ${px(lv.take_profit)} まで ${pct((lv.take_profit / p - 1) * 100)}）`);
    if (ai?.action === "sell") add("bad", "AI は売り判断", "🔻", `${nm}（${ai.when}）→ 詳細`, `data-stock="${esc(v.l.ticker)}"`);
  }
  const held = new Set((D.open || []).map(l => l.ticker));
  for (const e of (D.prices?.events || []).filter(e => e.kind === "earnings" && held.has(e.ticker) && days(t, e.date) >= 0 && days(t, e.date) <= 5))
    add("", "保有株の決算が近い", "📅", `${esc(e.name)}（${esc(e.date.slice(5))}）。決算をまたぐと大きく動くことがあります。`, 'data-go="events"');
  return out;
}
function nisaCard(full) {
  const n = nisa(), r = n.usedYear / NISA_YEAR * 100, mo = +todayJ().slice(5, 7);
  return `<div class="card"><h2><span>NISA 成長投資枠（${n.year}年）${qm("nisa")}</span><span class="badge b-nisa">非課税</span></h2>
    <div class="otitle"><span class="mid">残り ${man(n.yearLeft)}円</span><span class="sub">${man(n.usedYear)} / 240万円</span></div>
    <div class="gauge"><i style="width:${Math.min(100, r)}%"></i></div>
    <div class="sub">生涯枠 ${man(n.life)} / 1,200万円（簿価）${n.left < n.yearLeft ? ` ・今年使えるのは ${man(n.left)}円` : ""}</div>
    ${mo === 12 && n.yearLeft > 0 ? `<div class="alert info" style="margin-bottom:0"><b>💡 年内で枠が終わります</b><span>今年の残り ${man(n.yearLeft)}円 は来年に繰り越せません。長く持つ株・高配当の株の買いは NISA を優先しましょう。</span></div>` : ""}
    ${full ? `<div class="note">・成長投資枠は年240万円・生涯1,200万円（簿価）。売ると、その簿価分の生涯枠は翌年に戻ります（年の枠は戻りません）。<br>・短期の売買に使うと枠を早く消費します。NISA の損失は他の口座の利益と相殺できません。<br>・アプリ外で使った枠は設定で入れられます。</div>` : ""}</div>`;
}
function vsCard() {   // 実際の口座と TOPIX・AI 口座（紙上）の比較（%）。現金の登録が要る
  const rows = cut(D.act || [], RANGES.eq), r0 = rows[0], wrap = h => `<div class="card"><h2><span>TOPIX・AI 口座との比較 ${qm("equity")}</span></h2>${h}</div>`;
  if (rows.length < 2 && RANGES.eq === "all") return wrap('<div class="empty">毎夕の検証のあとに、実際の口座の記録が1日ずつ増えます。</div>');
  if (rows.some(r => r.equity == null) || !(r0?.equity > 0)) return wrap(U().cash?.date ? '<div class="empty">次の夕方の検証のあとに出ます。</div>' : '<div class="sub tap" data-go="cash">現金の残高を一度登録すると、あなたの口座の増減を TOPIX や AI の口座と%で比べられます ›</div>');
  const dates = rows.map(r => r.date), ret = rows.map(r => ((r.equity - r.flows) - (r0.equity - r0.flows)) / r0.equity * 100);
  const tpx = rows.map(r => r.topix && r0.topix ? (r.topix / r0.topix - 1) * 100 : null);
  const bm = Object.fromEntries((D.bookM || []).map(x => [x.date, x.equity])), b0 = bm[dates.find(d => bm[d])];
  const ai = dates.map(d => bm[d] && b0 ? (bm[d] / b0 - 1) * 100 : null);
  return wrap(lineChart(dates, [{name: "口座", color: "--c1", vals: ret, bold: true}, {name: "TOPIX", color: "--c3", vals: tpx}, ...(ai.some(v => v != null) ? [{name: "AI 口座（紙上）", color: "--c2", vals: ai}] : [])],
    {range: {key: "eq", cur: RANGES.eq, opts: RANGE_OPTS}}));
}
function eventsCard() {
  const t = todayJ(), ev = (D.prices?.events || []).filter(e => days(t, e.date) >= 0 && days(t, e.date) <= 10).slice(0, 5);
  if (!ev.length) return "";
  return `<div class="card tap" data-go="events"><h2><span>近い予定</span><span class="chev">›</span></h2>${ev.map(evRow).join("")}</div>`;
}
const WD = "日月火水木金土";
const evRow = e => { const d = new Date(e.date + "T00:00:00Z"), n = days(todayJ(), e.date);
  return `<div class="row"><span class="sub num" style="flex:0 0 78px">${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WD[d.getUTCDay()]}）</span><span style="flex:1;text-align:left">${e.kind === "earnings" ? "📊 " : e.kind === "dividend" ? "💴 " : ""}${esc(e.name)}</span><span class="sub xs">${n === 0 ? "今日" : n === 1 ? "明日" : `${n}日後`}</span></div>`; };
function viewCard() {
  const mv = isNewer(D.midday, D.morning) ? D.midday : D.morning;
  return mv?.market_view ? `<div class="card"><h2><span>AI の相場観（${mv === D.midday ? "昼" : "朝"} ${esc(mv.date)}）</span></h2><div style="font-size:14px">${esc(mv.market_view)}</div></div>` : "";
}

// ───────────── 注文 ─────────────
// 寄付が上限を超えたときの株数（損失の上限 risk_cap_yen を守る）
function adjShares(o, open) {
  if (!(open > 0) || !o.stop || !(open > o.stop)) return null;
  const cap = o.risk_cap_yen ?? (o.max_entry ? (o.max_entry - o.stop) * o.shares : null);
  if (!cap) return null;
  return Math.min(o.shares, roundLot(cap / (open - o.stop)));
}
function orderCard(o, i) {
  const nm = esc(nameOf(o.ticker)), price = o.type === "market" ? (o.ref || quoteOf(o.ticker)?.price) : o.limit;
  const cost = price * o.shares, how = o.type === "market" ? "成行" : `指値 ${px(o.limit)}`;
  const ai = aiOf(o.ticker), rp = o.replay?.mc, st = ostOf(o), fl = fillOf(o), reg = isRegistered(o);
  let body = "";
  if (o.side === "buy") {
    const adv = nisaAdvice(cost + fee(cost, "tokutei"), price, o), acc = adv?.acc || "tokutei";
    const f = fee(cost, acc), be = breakEven(price, o.shares, acc);
    const tp = o.take_profit ? econ({shares: o.shares, buy: price, sell: o.take_profit, account: acc}) : null;
    const sl = o.stop ? econ({shares: o.shares, buy: price, sell: o.stop, account: acc}) : null;
    const m = money(), ml = monthLoss();
    const op = D.prices?.prices?.[o.ticker]?.day?.open;
    body = `<div class="grid2">
      <div><span>約定代金</span><b class="num">${yen(cost)}円</b></div><div><span>手数料（見積）</span><b class="num">${yen(f)}円</b></div>
      <div><span>必要な資金</span><b class="num">${yen(cost + f)}円</b></div><div><span>損益分岐 ${qm("be")}</span><b class="num">${px(be)}</b></div>
      ${tp ? `<div><span>利確 ${px(o.take_profit)} で</span><b class="up num">${pm(tp.net)}円</b></div>` : ""}
      ${sl ? `<div><span>損切り ${px(o.stop)} で</span><b class="down num">${pm(sl.net)}円</b></div>` : ""}
      ${o.replay?.rr ? `<div><span>リスクリワード ${qm("rr")}</span><b>${o.replay.rr}</b></div>` : ""}
      ${rp ? `<div><span>利確が先の確率</span><b>${(rp.p_tp * 100).toFixed(0)}%</b></div>` : ""}
    </div>
    ${m.power != null && m.power + (reg ? 0 : cost + f) < cost + f ? `<div class="alert bad" style="margin-bottom:0"><b>💸 買付余力が足りない</b><span>余力 ${yen(m.power + cost + f)}円 に対して ${yen(cost + f)}円 必要</span></div>` : ""}
    ${ml.over ? `<div class="alert bad" style="margin-bottom:0"><b>🛑 今月の損失上限を超えています</b><span>この買いは見送りを検討してください。</span></div>` : ""}
    ${adv ? `<div class="alert ${adv.acc === "nisa" ? "info" : ""}" style="margin-bottom:0"><b>${adv.acc === "nisa" ? "💜 NISA で" : "🏦 特定口座で"}</b><span>${esc(adv.text)}</span></div>` : ""}
    ${o.max_entry ? `<div class="adj"><div class="sub">寄付が <b>${px(o.max_entry)}</b> を超えたら株数を減らす ${qm("maxe")}</div>
      <div class="inrow" style="margin-top:6px"><input inputmode="decimal" data-open="${i}" placeholder="寄付の値段" value="${esc(op != null ? Math.round(op * 10) / 10 : "")}"><div class="adjout" id="adj${i}"></div></div></div>` : ""}
    ${o.replay?.verdict ? `<div class="note">過去の値動きでの検証: ${esc(o.replay.verdict)}</div>` : ""}`;
  } else {
    const lots = (D.open || []).filter(l => l.ticker === o.ticker);
    let left = o.shares; const e = {pre: 0, net: 0};
    for (const l of lots) { if (left <= 0) break; const t = Math.min(l.shares, left); const x = econ({shares: t, buy: l.buy_price, sell: price, account: accOf(l), buyFee: l.buy_fee != null ? l.buy_fee * t / l.shares : undefined}); e.pre += x.pre; e.net += x.net; left -= t; }
    body = `<div class="grid2"><div><span>約定代金</span><b class="num">${yen(cost)}円</b></div><div><span>手数料（見積）</span><b class="num">${yen(fee(cost, accOf(lots[0] || {})))}円</b></div>
      ${lots.length ? `<div><span>確定する損益</span><b class="${cls(e.pre)} num">${pm(e.pre)}円</b></div><div><span>税引後</span><b class="${cls(e.net)} num">${pm(e.net)}円</b></div>` : ""}</div>`;
  }
  const after = [o.stop ? `逆指値 ${px(o.stop)} 以下で売り（損切り）` : "", o.take_profit ? `利確の指値 ${px(o.take_profit)}` : ""].filter(Boolean).join(" ／ ");
  return `<div class="card order ${o.side} ${st === "none" ? "dim" : ""}">
    <div class="otitle"><span><span class="badge ${o.side === "buy" ? "b-buy" : "b-sell"}">${o.side === "buy" ? "買い" : "売り"}</span> <b class="tap" data-stock="${esc(o.ticker)}">${nm}</b> <span class="sub">${esc(code(o.ticker))}</span></span><span class="badge">${esc(o.when)}</span></div>
    <div style="display:flex;align-items:baseline;gap:10px;margin-top:6px"><span class="big">${num(o.shares)}株</span><span class="mid">${how}</span><span class="sub">今日限り</span></div>
    ${after ? `<div class="sub">${esc(after)}</div>` : ""}${ai?.confidence ? `<div class="sub">AI: ${esc(CONF[ai.confidence] || ai.confidence)}</div>` : ""}
    ${reg ? `<div class="alert ok" style="margin-bottom:0"><b>✅ 登録済み</b><span>保有に入っています。</span></div>`
      : fl ? `<div class="alert bad" style="margin-bottom:0"><b>✅ 約定したはず ${qm("fill")}</b><span>${fl === "maybe" ? "指値ちょうどまで動きました（約定していないことも）。" : "値動きが指値に届きました。"}約定していたら登録を。</span></div>` : ""}
    ${body}
        <div class="btns"><button class="btn pri" data-fill="${i}" ${reg ? "disabled" : ""}>✅ 約定した（登録）</button><button class="btn" data-skip="${esc(o.key)}" ${reg ? "disabled" : ""}>${st === "skip" ? "↩︎ 見送りを戻す" : "🙅 自分の判断で見送り"}</button></div></div>`;
}
function orders() {
  const os = allOrders(), parts = [], t = todayJ();
  parts.push(todoCard(), alerts());
  if (!D.morning) return parts.join("") + '<div class="empty">まだ指示がありません</div>';
  parts.push(`<div class="card tight"><div class="otitle"><span><b>${esc(t.slice(5).replace("-", "/"))}</b> の注文</span><span class="sub">朝 ${esc(D.morning?.date || "—")}${D.midday ? ` ／ 昼 ${esc(D.midday.date)}` : ""}</span></div>
    <div class="note" style="margin-top:4px">注文ごとに「約定した（登録）」か「自分の判断で見送り」を押してください。指値に届かず約定しなかったときは、見送りを押さなくても大丈夫です。見送りにした注文は、引け後の「約定したはず」の通知に出ません。</div></div>`);
  parts.push(os.length ? os.map(orderCard).join("") : `<div class="card empty">${D.morning.date === t ? "🧘 今日の注文はありません（何もしない）" : isWeekday() ? "今日の指示はまだ届いていません（朝 7:30 ごろ）" : "今日はお休みです（注文なし）"}</div>`);
  const md = D.midday?.date === t ? D.midday : null;
  const ch = [...(md?.cancels || []).map(c => `<div class="row"><span>${esc(nameOf(c.ticker))}</span><span class="badge b-warn">朝の${c.side === "buy" ? "買い" : "売り"}を取り消し</span></div>`),
              ...(md?.changes || []).map(c => `<div class="row"><span>${esc(nameOf(c.ticker))}</span><span>朝の${c.side === "buy" ? "買い" : "売り"}の指値を <b>${px(c.limit)}</b> に変更</span></div>`)].join("");
  if (ch) parts.push(`<div class="card"><h2>昼の取り消し・変更</h2>${ch}</div>`);
  const ups = uniq((D.open || []).map(l => l.ticker)).map(tk => {
    const lv = levelsOf(tk); return lv.stop || lv.take_profit ? `<div class="row"><span>${esc(nameOf(tk))}</span><span class="num">損切り <b class="down">${px(lv.stop)}</b> ／ 利確 ${lv.take_profit ? `<b class="up">${px(lv.take_profit)}</b>` : "なし"}</span></div>` : "";
  }).join("");
  if (ups) parts.push(`<div class="card"><h2>保有株の逆指値・利確（最新）${qm("stop")}</h2>${ups}<div class="note">入れている逆指値・指値と違えば、直しておきましょう。利確が「なし」の株は、利確の指値を入れません（入れてあれば取り消す）。上がった分は、損切りを毎朝引き上げて守ります。</div></div>`);
  const notes = [...(D.morning?.date === t ? D.morning.notes || [] : []), ...(md?.notes || [])];
  if (notes.length) parts.push(`<div class="card"><h2>メモ</h2>${notes.map(n => `<div class="row sub"><span>${esc(n)}</span></div>`).join("")}</div>`);
  parts.push(viewCard(), eventsCard());
  return parts.join("");
}
function bindOrders() {
  const os = allOrders();
  $$("[data-skip]").forEach(b => b.onclick = () => { const k = b.dataset.skip; setOst(k, ostOf(os.find(o => o.key === k)) === "skip" ? "todo" : "skip"); render(); sendSkips(); });
  $$("[data-open]").forEach(inp => {
    const o = os[+inp.dataset.open], out = $(`#adj${inp.dataset.open}`);
    const upd = () => { const v = +inp.value, n = adjShares(o, v);
      out.innerHTML = !v ? "" : v <= o.max_entry ? `<b class="up">${o.shares}株 のまま</b>` : n ? `<b class="down">${n}株 に減らす</b>` : '<b class="down">見送り</b>'; };
    inp.oninput = upd; upd();
  });
  $$("[data-fill]").forEach(b => b.onclick = () => {
    const o = os[+b.dataset.fill], price = o.type === "market" ? "" : o.limit;
    const adv = o.side === "buy" ? nisaAdvice(price * o.shares, price, o) : null;
    const lot = (D.open || []).find(l => l.ticker === o.ticker);
    const op = +$(`[data-open="${b.dataset.fill}"]`)?.value, n = o.max_entry && op > o.max_entry ? adjShares(o, op) : null;
    reg = {side: o.side, ticker: o.ticker, name: nameOf(o.ticker), shares: n || o.shares, price: price || (op || ""), account: o.side === "buy" ? (adv?.acc || "tokutei") : (lot ? accOf(lot) : ""),
           date: todayJ(), origin: "ai", okey: o.key};
    go("register");
  });
}

// ───────────── 資産の内訳・推移 ─────────────
// 円グラフ: 銘柄ごとの評価額と現金。現金は登録があればそれ、なければ「運用資金 + 確定損益 − 保有の取得額」
function alloc() {
  const pf = portfolio(), m = money(), cap = +P().capital || 0, byTk = {};
  pf.vs.forEach(v => { byTk[v.l.ticker] = (byTk[v.l.ticker] || 0) + (v.q ? v.value : v.cost); });
  const rz = sum((D.closed || []).map(closedView), c => c.e.pre);
  const openCost = sum(D.open || [], l => l.shares * l.buy_price + (l.buy_fee ?? fee(l.shares * l.buy_price, accOf(l))));
  const cash = m.cash != null ? m.cash : cap + rz - openCost;
  let items = Object.entries(byTk).sort((a, b) => b[1] - a[1]).map(([tk, v]) => ({label: nameOf(tk).slice(0, 9), v}));
  if (items.length > 7) items = [...items.slice(0, 7), {label: "その他", v: sum(items.slice(7), x => x.v)}];
  const hold = sum(items, x => x.v);
  if (cash > 0) items.push({label: "現金", v: cash, color: "--line"});
  return {items, hold, cash, total: hold + Math.max(cash, 0), real: m.cash != null, cap};
}
function allocCard() {
  const a = alloc(), m = money();
  if (!a.items.length) return "";
  return `<div class="card"><h2><span>資産の内訳 ${qm("alloc")}</span><span class="sub xs tap" data-go="cash">現金・入出金 ›</span></h2>${donut(a.items, a.real ? "総資産" : "運用資金")}
    <div class="kpis" style="margin-top:8px"><div class="kpi"><span>株（評価額）</span><b>${yen(a.hold)}円</b></div><div class="kpi"><span>現金${a.real ? "（登録から推定）" : "（運用資金から計算）"}</span><b class="${a.cash < 0 ? "down" : ""}">${yen(a.cash)}円</b></div>
      ${m.cash != null ? `<div class="kpi"><span>買付余力 ${qm("power")}</span><b class="${m.power < 0 ? "down" : ""}">${yen(m.power)}円</b></div>` : ""}
      ${m.top ? `<div class="kpi"><span>一番多い銘柄</span><b class="${m.top.v / a.total > 0.4 ? "warn" : ""}">${esc(nameOf(m.top.tk).slice(0, 6))} ${(m.top.v / a.total * 100).toFixed(0)}%</b></div>` : ""}</div>
    ${m.top && m.top.v / a.total > 0.4 ? '<div class="note warn">1銘柄に資産の4割以上が集中しています。</div>' : ""}
    ${a.cash < 0 ? '<div class="note warn">運用資金より多く投資している計算です。設定の「運用資金」か、現金の登録を確かめてください。</div>' : ""}
    ${a.real ? "" : `<div class="note">運用資金 ${man(a.cap)}円（設定で変えられます）から、買った分・売って確定した損益を足し引きした目安です。<span class="tap" data-go="cash" style="color:var(--acc)">現金を登録する ›</span> と、実際の残高と買付余力が出ます。</div>`}</div>`;
}
// 推移の計算: 日ごとに、そのとき持っていた分の 取得額・評価額・含み損益 と、売って確定した損益の累計
// 値段は prices ブランチの日足（約60日）。tk があればその銘柄だけ
function timeline(tk = null) {
  const lots = [...(D.open || []).map(l => ({...l, sell_date: null})), ...(D.closed || [])].filter(l => !tk || l.ticker === tk);
  if (!lots.length) return null;
  const tks = uniq(lots.map(l => l.ticker)), H = Object.fromEntries(tks.map(t => [t, D.prices?.prices?.[t]?.history || []])), start = lots.map(l => l.buy_date).sort()[0];
  const dates = uniq(tks.flatMap(t => H[t].map(h => h[0]))).filter(d => d >= start).sort(), idx = {}, last = {};
  const rows = dates.map(d => {
    for (const t of tks) { const h = H[t]; let i = idx[t] ?? -1; while (i + 1 < h.length && h[i + 1][0] <= d) i++; idx[t] = i; last[t] = i >= 0 ? h[i][1] : null; }
    let value = 0, cost = 0, unreal = 0, realized = 0;
    for (const l of lots) {
      if (l.buy_date > d) continue;
      const acc = accOf(l);
      if (l.sell_date && l.sell_date <= d) { realized += econ({shares: l.shares, buy: l.buy_price, sell: l.sell_price, account: acc, buyFee: l.buy_fee, sellFee: l.sell_fee}).pre; continue; }
      const p = last[l.ticker] ?? l.buy_price;
      value += l.shares * p; cost += l.shares * l.buy_price; unreal += econ({shares: l.shares, buy: l.buy_price, sell: p, account: acc, buyFee: l.buy_fee}).pre;
    }
    return {d, value, cost, unreal, realized, total: unreal + realized};
  });
  return {dates, rows};
}
const yenU = v => `${yen(v)}円`;
function assetsView(tk) {
  const all = [...(D.open || []), ...(D.closed || [])], tks = uniq(all.map(l => l.ticker)), tl = timeline(tk);
  const chips = `<div class="chips scroll"><button class="chip ${!tk ? "on" : ""}" data-go="assets">全体</button>${tks.map(t => `<button class="chip ${t === tk ? "on" : ""}" data-trend="${esc(t)}">${esc(nameOf(t).slice(0, 7))}</button>`).join("")}</div>`;
  if (!tl || tl.rows.length < 2) return chips + (tk ? "" : allocCard() + vsCard()) + '<div class="card empty">推移を出すには値段の履歴が要ります。「保有」で ↻ 現在値を更新 を押すと入ります。</div>';
  const rows = cut(tl.rows, RANGES.as), r = rows.at(-1), ds = rows.map(x => x.d), cap = +P().capital || 0, tot = tk ? null : money().total;
  const closed = (D.closed || []).filter(c => !tk || c.ticker === tk).map(closedView).reverse();
  const head = tk ? `<div class="card hero"><h2>${esc(nameOf(tk))} の損益（手数料込み・税引前）</h2>` : `<div class="card hero"><h2>投資の損益（手数料込み・税引前）</h2>`;
  return chips + `${head}<div class="big ${cls(r.total)}">${pm(r.total)}<span style="font-size:16px"> 円</span></div>
    <div class="sub">含み ${pm(r.unreal)}円 ＋ 確定 ${pm(r.realized)}円</div>
    <div class="kpis" style="margin-top:12px"><div class="kpi"><span>取得額（持っている分）</span><b>${yenU(r.cost)}</b></div><div class="kpi"><span>評価額</span><b>${yenU(r.value)}</b></div>
      <div class="kpi"><span>含み損益</span><b class="${cls(r.unreal)}">${pm(r.unreal)}円${r.cost ? `（${pct(r.unreal / r.cost * 100)}）` : ""}</b></div><div class="kpi"><span>確定損益（売却済み）</span><b class="${cls(r.realized)}">${pm(r.realized)}円</b></div>
      ${tk ? "" : `<div class="kpi"><span>総資産${tot == null ? "の目安" : "（保有 + 現金）"}</span><b>${yenU(tot ?? cap + r.total)}</b></div><div class="kpi"><span>運用資金</span><b>${yenU(cap)}</b></div>`}</div></div>
  ${tk ? "" : allocCard() + vsCard()}
  <div class="card"><h2><span>評価額 と 取得額</span>${qm("assetv")}</h2>${lineChart(ds, [{name: "評価額", color: "--c1", vals: rows.map(x => x.value), bold: true}, {name: "取得額", color: "--c3", vals: rows.map(x => x.cost)}],
      {unit: "円", label: v => v == null ? "—" : yenU(v), range: {key: "as", cur: RANGES.as, opts: RANGE_OPTS}})}
    <div class="note">評価額が取得額より上なら含み益。売った分は、売った日から両方の線から外れます。</div></div>
  <div class="card"><h2><span>損益の内訳（含み・確定）</span>${qm("realized")}</h2>${lineChart(ds, [{name: "含み損益", color: "--c4", vals: rows.map(x => x.unreal)}, {name: "確定損益の累計", color: "--c2", vals: rows.map(x => x.realized)},
      {name: "合計", color: "--c1", vals: rows.map(x => x.total), bold: true}], {unit: "円", zero: true, range: {key: "as", cur: RANGES.as, opts: RANGE_OPTS}})}
    <div class="note"><b>確定損益</b>は売って確定した損益の累計で、売った日にグラフが段になって増減します。売ったあとは値動きの影響を受けません。<b>合計</b>＝含み＋確定が、実際にいくら増えた・減ったかです。</div></div>
  <div class="card"><h2>売って確定した取引${closed.length ? `（${closed.length}件）` : ""}</h2>${closed.map(c => `<div class="row tap" data-trend="${esc(c.ticker)}"><span>${esc(c.name)} ${accBadge(c.acc)}<br><span class="sub">${esc(c.buy_date.slice(5))}→${esc(c.sell_date.slice(5))}（${c.held}日） ${num(c.shares)}株 ${px(c.buy_price)}→${px(c.sell_price)}</span></span>
      <span><b class="${cls(c.e.pre)} num">${pm(c.e.pre)}円</b><br><span class="${cls(c.e.pre)} sub">${pct(c.e.pct, 2)}</span></span></div>`).join("") || '<div class="empty">まだ売却はありません</div>'}</div>
  ${tk ? `<div class="card tap" data-stock="${esc(tk)}"><h2><span>この銘柄の詳細（ローソク足・AI の予想）</span><span class="chev">›</span></h2></div>` : ""}
  <div class="note" style="padding:0 6px">値段は日足の終値（約60日分）から計算した目安です。売りの手数料は見積り、税は引く前。</div>`;
}
// 「資産・分析」タブ: 上の切り替えで 資産 / 自分の売買 / AI の予想 を行き来する
const assetSeg = on => `<div class="seg" style="margin-bottom:12px">${[["assets", "資産"], ["analysis", "自分の売買"], ["ai", "AI の予想"]].map(([k, t]) => `<button class="${on === k ? "on" : ""}" data-go="${k}">${t}</button>`).join("")}</div>`;
const assets = () => assetSeg("assets") + assetsView(null), trend = () => assetsView(sub);

// 保有の一覧: 銘柄ごとに「今いくら持っていて、損益はいくらか」
function holdSummary() {
  const pf = portfolio(), g = {};
  pf.vs.forEach(v => { const x = (g[v.l.ticker] ||= {tk: v.l.ticker, shares: 0, cost: 0, value: 0, pre: 0, priced: true, accs: new Set(), q: v.q});
    x.shares += v.l.shares; x.cost += v.cost ?? v.l.shares * v.l.buy_price; x.accs.add(v.acc); if (v.q) { x.value += v.value; x.pre += v.e.pre; } else x.priced = false; });
  const list = Object.values(g).sort((a, b) => b.value - a.value);
  if (!list.length) return "";
  const T = {value: sum(list, x => x.value), cost: sum(list, x => x.cost), pre: sum(list, x => x.pre)};
  return `<div class="card"><h2><span>保有一覧（銘柄ごと）</span><span class="sub xs tap" data-go="assets">推移 ›</span></h2>
    ${list.map(x => `<div class="row tap" data-trend="${esc(x.tk)}"><span><b>${esc(nameOf(x.tk))}</b> ${[...x.accs].map(accBadge).join("")}<br><span class="sub">${num(x.shares)}株 ・ 取得 ${px(x.cost / x.shares)} → ${x.q ? px(x.q.price) : "—"}</span></span>
      <span class="num"><b>${x.priced ? yen(x.value) : "—"}円</b><br><span class="${cls(x.pre)} sub"><b>${pm(x.pre)}円</b>（${pct(x.cost ? x.pre / x.cost * 100 : 0, 1)}）</span></span></div>`).join("")}
    <div class="row total"><span><b>合計</b><br><span class="sub">取得 ${yen(T.cost)}円</span></span><span class="num"><b>${yen(T.value)}円</b><br><span class="${cls(T.pre)} sub"><b>${pm(T.pre)}円</b>（${pct(T.cost ? T.pre / T.cost * 100 : 0, 1)}）</span></span></div>
    <div class="note">評価額は今の値段、損益は手数料込み・税引前。タップで銘柄ごとの推移。</div></div>`;
}

// ───────────── 保有 ─────────────
// 含み益が出たら、損切りを建値（手数料込みの損益分岐）まで上げる提案
function protectTip(v, lv) {
  if (!v.q || !(v.e.pre > 0)) return "";
  if (D.morning?.levels) return "";   // 損切りの引き上げは毎朝 Python が決める（近づけすぎると、伸びる前に切られる）
  const be = breakEven(v.l.buy_price, v.l.shares, v.acc, v.l.buy_fee), p = v.q.price;
  const r = lv.stop ? v.l.buy_price - lv.stop : v.l.buy_price * 0.03;   // 1R（損切りまでの幅）
  if (p - v.l.buy_price < r || (lv.stop && lv.stop >= be)) return "";
  const half = Math.floor((be + (p - be) / 2) * 10) / 10;
  return `<div class="alert ok" style="margin-bottom:0"><b>🛡 利益を守る</b><span>含み益が損切り幅以上になりました。逆指値を損益分岐 <b>${px(Math.ceil(be))}</b>（負けない値）か、利益の半分を守る <b>${px(half)}</b> に上げると安心です${lv.stop ? `（今の損切り ${px(lv.stop)}）` : ""}。</span></div>`;
}
function holdings() {
  const pf = portfolio();
  const lots = pf.vs.map(v => {
    const l = v.l, lv = levelsOf(l.ticker), ai = aiOf(l.ticker);
    const head = `<div class="lothead"><span><b class="tap" data-stock="${esc(l.ticker)}">${esc(l.name)}</b> ${accBadge(v.acc)}${ai ? " " + actBadge(ai.action) : ""}${l.origin ? ` <span class="badge">${l.origin === "ai" ? "AI どおり" : "自分の判断"}</span>` : ""}<br>
      <span class="sub">${esc(code(l.ticker))} ・ ${esc(l.buy_date)} から ${days(l.buy_date, todayJ())}日 ・ ${esc(sectorOf(l.ticker))}</span></span>
      <span style="text-align:right" class="num">${num(l.shares)}株<br><span class="sub">@${px(l.buy_price)}</span></span></div>`;
    const btns = `<div class="btns"><button class="btn" data-sell="${esc(l.id)}">売却を登録</button><button class="btn" data-edit="${esc(l.id)}">修正</button></div>`;
    if (!v.q) return `<div class="lot">${head}<div class="sub" style="margin-top:6px">現在値がまだありません（下の「現在値を更新」）</div>${btns}</div>`;
    const e = v.e, dy = divYield(l.ticker);
    return `<div class="lot">${head}
      <div class="pl"><span><span class="mid">${px(v.q.price)}</span> ${v.q.prev ? `<span class="${cls(v.q.price - v.q.prev)} sub">${pct((v.q.price / v.q.prev - 1) * 100)}</span>` : ""}<br><span class="sub xs">${esc(v.q.at)}</span></span>
        <span style="text-align:right"><b class="${cls(e.pre)} mid">${pm(e.pre)}円</b><br><span class="${cls(e.pre)} sub">${pct(e.pct, 2)}・手数料込み</span></span></div>
      ${levelBar(v.q.price, lv.stop, lv.take_profit, l.buy_price)}
      ${protectTip(v, lv)}
      <details><summary>内訳を見る</summary><div class="grid2">
        <div><span>評価額</span><b class="num">${yen(v.value)}円</b></div><div><span>取得額</span><b class="num">${yen(v.cost)}円</b></div>
        <div><span>値幅の損益</span><b class="${cls(e.gross)} num">${pm(e.gross)}円</b></div><div><span>今日</span><b class="${cls(v.day)} num">${pm(v.day)}円</b></div>
        <div><span>買い手数料${e.estBuy ? "（見積）" : ""}</span><b class="num">${yen(e.bf)}円</b></div><div><span>売り手数料（見積）</span><b class="num">${yen(e.sf)}円</b></div>
        <div><span>税（${v.acc === "nisa" ? "非課税" : P().taxRate + "%"}）</span><b class="num">${yen(e.tax)}円</b></div><div><span>税引後</span><b class="${cls(e.net)} num">${pm(e.net)}円</b></div>
        <div><span>損益分岐 ${qm("be")}</span><b class="num">${px(breakEven(l.buy_price, l.shares, v.acc, l.buy_fee))}</b></div>
        <div><span>配当（年・見込み）</span><b class="num">${dy ? `${yen(D.prices.prices[l.ticker].div_annual * l.shares)}円（${dy.toFixed(1)}%）` : "—"}</b></div>
      </div>${l.note ? `<div class="note">メモ: ${esc(l.note)}</div>` : ""}</details>
      ${btns}</div>`;
  }).join("");
  const accRows = pf.byAcc.map(x => `<div class="row"><span>${accBadge(x.a)}</span><span class="num">${yen(x.value)}円　<b class="${cls(x.pre)}">${pm(x.pre)}円</b></span></div>`).join("");
  const bySec = {}; pf.vs.filter(v => v.q).forEach(v => { const s = sectorOf(v.l.ticker); bySec[s] = (bySec[s] || 0) + v.value; });
  const secs = Object.entries(bySec).sort((a, b) => b[1] - a[1]).map(([label, v]) => ({label, v}));
  const topSec = secs[0] && pf.value ? secs[0].v / pf.value * 100 : 0;
  const divEst = sum(pf.vs.filter(v => v.q), v => (D.prices?.prices?.[v.l.ticker]?.div_annual || 0) * v.l.shares);
  const closed = [...(D.closed || [])].reverse().slice(0, 30).map(closedView).map(c => `<div class="row tap" data-stock="${esc(c.ticker)}"><span>${esc(c.name)} ${accBadge(c.acc)}<br><span class="sub">${esc(c.buy_date)}→${esc(c.sell_date)}（${c.held}日）${num(c.shares)}株 ${px(c.buy_price)}→${px(c.sell_price)}</span></span>
    <span><b class="${cls(c.e.pre)} num">${pm(c.e.pre)}円</b><br><span class="${cls(c.e.pre)} sub">${pct(c.e.pct, 2)}</span></span></div>`).join("");
  return `<div class="card hero"><h2>保有中の評価損益（手数料込み）</h2>
    <div class="big ${cls(pf.pre)}">${pm(pf.pre)}<span style="font-size:16px"> 円</span> <span style="font-size:18px">${pct(pf.cost ? pf.pre / pf.cost * 100 : 0, 2)}</span></div>
    <div class="kpis" style="margin-top:10px"><div class="kpi"><span>評価額</span><b>${yen(pf.value)}円</b></div><div class="kpi"><span>今日</span><b class="${cls(pf.day)}">${pm(pf.day)}円</b></div>
      <div class="kpi"><span>税引後</span><b class="${cls(pf.net)}">${pm(pf.net)}円</b></div>${divEst ? `<div class="kpi"><span>配当（年・見込み）</span><b>${yen(divEst)}円</b></div>` : ""}</div>
    <div class="note" style="color:rgba(255,255,255,.75)">値の時点 ${esc(D.prices?.updated_at || "予想ファイルの値")}。場中は30分ごと（約20分遅れ）に自動更新。${pf.priced < (D.open || []).length ? `${(D.open || []).length - pf.priced}件は値なし。` : ""}</div></div>
  ${holdAlerts().map(a => a.html).join("")}
  ${holdSummary()}
  ${accRows ? `<div class="card tight"><h2>口座別</h2>${accRows}</div>` : ""}
  <div class="card"><h2><span>ロットごとの詳細</span><span class="sub xs">帯: 赤=損切り 緑=利確 ●=今の値</span></h2>${lots || '<div class="empty">保有はありません</div>'}
    ${(D.open || []).length ? '<button class="primary" id="rq">↻ 現在値を更新</button><div id="rqmsg"></div>' : ""}</div>
  ${secs.length ? `<div class="card"><h2><span>業種の偏り ${qm("sector")}</span><span class="sub xs tap" data-go="sectors">業種を直す ›</span></h2>${donut(secs)}
    ${topSec > 50 ? `<div class="alert" style="margin-bottom:0"><b>⚠️ ${esc(secs[0].label)} に ${topSec.toFixed(0)}%</b><span>同じ業種は一緒に動きやすいです。新しい買いは別の業種を優先しましょう。</span></div>` : ""}</div>` : ""}
  <div class="card"><h2><span>売却履歴</span><span class="sub xs">手数料込み・税引前</span></h2>${closed || '<div class="empty">まだありません</div>'}</div>
  <div class="card tight"><button class="btn" id="undo" style="width:100%">↶ 直前の登録を取り消す</button><div id="undomsg"></div>
    <div class="note">間違えて登録したときに、最後の登録（買い・売り・修正・CSV 取り込み）を1回分だけ戻します。</div></div>`;
}
function bindHoldings() {
  const b = $("#rq");
  if (b) b.onclick = async () => { b.disabled = true; try { await dispatch("prices.yml", null, "#rqmsg", "現在値を更新しました"); } catch (e) { $("#rqmsg").innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; } b.disabled = false; };
  $$("[data-sell]").forEach(x => x.onclick = () => {
    const l = D.open.find(l => l.id === x.dataset.sell);
    reg = {side: "sell", ticker: l.ticker, name: l.name, shares: l.shares, price: quoteOf(l.ticker)?.price ?? "", account: accOf(l), date: todayJ()};
    go("register");
  });
  $$("[data-edit]").forEach(x => x.onclick = () => { reg = {side: "edit", lot: x.dataset.edit}; go("register"); });
  $("#undo").onclick = async () => {
    if (!confirm("直前の登録を取り消します。よろしいですか？\n（取り消せるのは、アプリ・CSV・/position で行った最後の登録の1回分です）")) return;
    try { await dispatch("position.yml", {action: "undo", ticker: "-"}, "#undomsg", "直前の登録を取り消しました"); } catch (e) { $("#undomsg").innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; }
  };
}

// ───────────── 分析①: 自分の売買（実際に登録したもの） ─────────────
let period = "year";
const PERIODS = [["month", "今月"], ["last", "先月"], ["year", "今年"], ["all", "全期間"]];
function inPeriod(d) {
  const t = todayJ(), m = t.slice(0, 7), lm = new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 2, 1)).toISOString().slice(0, 7);
  return period === "all" || (period === "year" && String(d).startsWith(t.slice(0, 4))) || (period === "month" && String(d).startsWith(m)) || (period === "last" && String(d).startsWith(lm));
}
function statsOf(cs) {
  const wins = cs.filter(c => c.e.pre > 0), loss = cs.filter(c => c.e.pre <= 0), gw = sum(wins, c => c.e.pre), gl = -sum(loss, c => c.e.pre);
  return {n: cs.length, wins, loss, gw, gl, tot: gw - gl, rate: cs.length ? wins.length / cs.length * 100 : null, pf: gl ? gw / gl : null, held: cs.length ? sum(cs, c => c.held) / cs.length : null};
}
const periodSeg = () => `<div class="seg" id="per">${PERIODS.map(([k, t]) => `<button data-p="${k}" class="${period === k ? "on" : ""}">${t}</button>`).join("")}</div>`;
function analysis() {
  const all = (D.closed || []).map(closedView), cs = all.filter(c => inPeriod(c.sell_date)), y = todayJ().slice(0, 4), cy = all.filter(c => String(c.sell_date).startsWith(y));
  const st = statsOf(cs);
  const taxable = sum(cy.filter(c => c.acc !== "nisa"), c => c.e.pre), nisaGain = sum(cy.filter(c => c.acc === "nisa"), c => c.e.pre);
  const feesPaid = sum(cs, c => c.e.fees);
  const byMonth = {}; cs.forEach(c => { const k = String(c.sell_date).slice(0, 7); byMonth[k] = (byMonth[k] || 0) + c.e.pre; });
  const byStock = {}; cs.forEach(c => { const k = c.name || c.ticker; (byStock[k] ||= {n: 0, v: 0, w: 0}); byStock[k].n++; byStock[k].v += c.e.pre; if (c.e.pre > 0) byStock[k].w++; });
  const best = [...cs].sort((a, b) => b.e.pre - a.e.pre)[0], worst = [...cs].sort((a, b) => a.e.pre - b.e.pre)[0];
  const pf = portfolio(), cand = pf.vs.filter(v => v.q && v.acc !== "nisa" && v.e.pre < 0), dl = lastSettleDay(+y);
  const unrTok = sum(pf.vs.filter(v => v.q && v.acc !== "nisa"), v => v.e.pre);
  const divs = (U().dividends || []).filter(d => d.date.startsWith(y));
  const tr = P().taxRate / 100;
  // AI どおり / 自分の判断（登録のときに選んだもの）
  const og = ["ai", "own"].map(k => ({k, s: statsOf(cs.filter(c => (c.origin || "") === k))}));
  const pl = PERIODS.find(p => p[0] === period)[1];
  return `${assetSeg("analysis")}${periodSeg()}
  <div class="card hero"><h2>自分の売買: ${pl}の実現損益（手数料込み・税引前）</h2>
    <div class="big">${pm(st.tot)}<span style="font-size:16px"> 円</span></div>
    <div class="kpis" style="margin-top:10px">
      <div class="kpi"><span>取引</span><b>${st.n}回</b></div><div class="kpi"><span>勝率 ${qm("win")}</span><b>${st.rate != null ? st.rate.toFixed(0) + "%" : "—"}</b></div>
      <div class="kpi"><span>PF ${qm("pf")}</span><b>${st.pf != null ? st.pf.toFixed(2) : "—"}</b></div><div class="kpi"><span>払った手数料</span><b>${yen(feesPaid)}円</b></div>
    </div></div>
  <div class="card"><h2>売買の成績（${pl}）</h2>${st.n ? `<div class="kpis">
      <div class="kpi"><span>平均の勝ち</span><b class="up">${st.wins.length ? pm(st.gw / st.wins.length) : "—"}円</b></div>
      <div class="kpi"><span>平均の負け</span><b class="down">${st.loss.length ? pm(-st.gl / st.loss.length) : "—"}円</b></div>
      <div class="kpi"><span>平均保有</span><b>${st.held.toFixed(1)}日</b></div>
    </div>
    ${best ? `<div class="row"><span>🏆 最大の勝ち</span><span>${esc(best.name)} <b class="up">${pm(best.e.pre)}円</b></span></div>` : ""}
    ${worst && worst.e.pre < 0 ? `<div class="row"><span>💧 最大の負け</span><span>${esc(worst.name)} <b class="down">${pm(worst.e.pre)}円</b></span></div>` : ""}` : '<div class="empty">この期間の売却はありません</div>'}</div>
  <div class="card"><h2>AI どおり と 自分の判断 ${qm("origin")}</h2>
    <table class="tbl"><tr><th></th><th>回数</th><th>勝率</th><th>損益</th></tr>${og.map(({k, s}) => `<tr><td>${k === "ai" ? "🤖 AI どおり" : "🙋 自分の判断"}</td><td>${s.n}</td><td>${s.rate != null ? s.rate.toFixed(0) + "%" : "—"}</td><td class="${cls(s.tot)}">${pm(s.tot)}</td></tr>`).join("")}</table>
    <div class="note">登録のときに選んだ区分で集計します。未選択の取引（${cs.filter(c => !c.origin).length}回）は入りません。どちらが儲かるかで、AI をどこまで信じるかを決めましょう。</div></div>
  <div class="card tap" data-go="pnlcal"><h2><span>損益カレンダー</span><span class="chev">›</span></h2><div class="sub">日ごとの損益を色で見る</div></div>
  <div class="card"><h2>月別の実現損益</h2>${bars(Object.entries(byMonth).sort().map(([k, v]) => ({label: k, v})))}</div>
  <div class="card"><h2>銘柄別の実現損益</h2>${Object.keys(byStock).length ? `<table class="tbl"><tr><th>銘柄</th><th>回数</th><th>勝ち</th><th>損益</th></tr>${Object.entries(byStock).sort((a, b) => b[1].v - a[1].v).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v.n}</td><td>${v.w}</td><td class="${cls(v.v)}">${pm(v.v)}</td></tr>`).join("")}</table>` : '<div class="empty">まだありません</div>'}</div>
  <h3>税と NISA（${y}年）</h3>
  <div class="card"><h2>税の見通し</h2><div class="kpis">
      <div class="kpi"><span>課税対象（特定）</span><b class="${cls(taxable)}">${pm(taxable)}円</b></div>
      <div class="kpi"><span>税の目安 ${P().taxRate}%</span><b>${yen(Math.max(0, taxable) * tr)}円</b></div>
      <div class="kpi"><span>NISA で非課税</span><b class="${cls(nisaGain)}">${pm(nisaGain)}円</b></div>
      <div class="kpi"><span>NISA で浮いた税</span><b>${yen(Math.max(0, nisaGain) * tr + sum(divs.filter(d => d.account === "nisa"), d => d.amount) * tr)}円</b></div>
    </div>
    <div class="row"><span>今の含み損益（特定）をすべて年内に確定したら</span><span>課税対象 <b class="${cls(taxable + unrTok)}">${pm(taxable + unrTok)}円</b> → 税 <b>${yen(Math.max(0, taxable + unrTok) * tr)}円</b></span></div>
    <div class="note">特定口座（源泉徴収あり）なら、売るたびに税は引かれていて確定申告は不要です。損出しの差は下のカードで。書き出しは「データ」から。</div></div>
  <div class="card"><h2>年末の損出し ${qm("harvest")}</h2>${taxable > 0 && cand.length ? `<div class="sub">特定口座の実現益 ${pm(taxable)}円 に対して、含み損を年内に確定すると税金が減ります。年内の受渡しに間に合う約定日は <b>${dl}</b> まで。</div>
      ${cand.map(v => `<div class="row"><span>${esc(v.l.name)}</span><span>含み損 <b class="down">${pm(v.e.pre)}円</b> → 税 約${yen(Math.min(-v.e.pre, taxable) * tr)}円 減</span></div>`).join("")}
      <div class="note">売ってすぐ買い直しても損は確定します（取得単価は変わります）。往復の手数料と比べて判断を。NISA の損は対象外です。</div>`
    : `<div class="sub">${taxable > 0 ? "特定口座に含み損の保有はありません。" : "特定口座の実現損益がプラスではないので、損出しで減る税金はありません。"}</div>`}</div>
  ${nisaCard(true)}`;
}

// ───────────── 分析②: AI の予想（買い・売りの判断すべて。自分が売買したかは関係ない） ─────────────
// 結果は毎夕の検証のあとに src/trade/calls.py が data/trade/calls.json に書く
let callSide = "all", callMore = false;
const rate = (a, n) => n ? `${((a || 0) / n * 100).toFixed(0)}%` : "—";
const avg = (a, f) => a.length ? sum(a, f) / a.length : null;
const SIM = {tp: "利確", stop: "損切り", time: "期限で売却", open: "保有中"};
function callStats(cs) {
  const j = cs.filter(c => c.r5 != null), b = j.filter(c => c.base5 != null);
  return {n: cs.length, j: j.length, hit: j.filter(c => c.hit).length, r5: avg(j, c => c.r5), base: avg(b, c => c.base5)};
}
function callRow(c) {
  const fin = c.r5 != null, r = fin ? c.r5 : c.rn, s = c.sim, mine = isRegistered({side: c.a, ticker: c.tk, date: c.d});
  const simText = !s ? "" : s.st === "noorder" ? "注文: 安全柵（損失の上限など）で出さなかった" : s.st === "nofill" ? `注文: 約定せず（${s.why}）`
    : `注文どおりなら: ${px(s.fill)} で ${num(s.shares)}株 → ${SIM[s.st]} ${px(s.exit)}（${s.exd.slice(5)}） `;
  return `<div class="vrow"><div class="otitle"><span>${actBadge(c.a)} <b class="tap" data-stock="${esc(c.tk)}">${esc(c.nm)}</b>${mine ? ' <span class="badge b-hold">自分も売買</span>' : ""}</span>
      <span class="num"><b class="${cls(r)}">${pct(r)}</b> ${fin ? `<span class="badge ${c.hit ? "b-buy" : "b-sell"}">${c.hit ? "当たり" : "外れ"}</span>` : '<span class="badge">判定待ち</span>'}</span></div>
    <div class="sub">${esc(c.d.slice(5).replace("-", "/"))} ${esc(c.w)}${c.conf ? `・${esc(CONF[c.conf] || "")}` : ""}${c.entry ? `・${px(c.entry)} → ${px(c.now)}（${fin ? "5営業日目" : esc((c.nowd || "").slice(5))}）` : ""}</div>
    ${c.why || simText ? `<details><summary>理由と注文の結果</summary>${c.why ? `<div class="note">AI の理由: ${esc(c.why)}</div>` : ""}${simText ? `<div class="note">${esc(simText)}${s.yen != null ? `<b class="${cls(s.yen)}">${pm(s.yen)}円（${pct(s.ret)}）</b>` : ""}</div>` : ""}</details>` : ""}</div>`;
}
function ai() {
  const doc = D.calls, pl = PERIODS.find(p => p[0] === period)[1], top = assetSeg("ai") + periodSeg();
  if (!doc) return top + '<div class="card empty">まだ集計がありません（毎夕の検証のあとに作られます）</div>';
  const cs = doc.calls.filter(c => inPeriod(c.d)), all = callStats(cs), by = {buy: callStats(cs.filter(c => c.a === "buy")), sell: callStats(cs.filter(c => c.a === "sell"))};
  const cf = ["high", "mid", "low"].map(k => [k, callStats(cs.filter(c => c.conf === k))]).filter(([, x]) => x.n);
  const buys = cs.filter(c => c.sim), fin = buys.filter(c => ["tp", "stop", "time"].includes(c.sim.st)), cnt = k => buys.filter(c => c.sim.st === k).length;
  const tot = sum(fin, c => c.sim.yen);
  const T = {}; cs.forEach(c => (T[c.tk] ||= []).push(c));
  const tk = Object.entries(T).map(([k, x]) => ({k, nm: x[0].nm, b: callStats(x.filter(c => c.a === "buy")), s: callStats(x.filter(c => c.a === "sell")), x: callStats(x)})).sort((a, b) => b.x.n - a.x.n || b.x.hit - a.x.hit);
  const list = cs.filter(c => callSide === "all" || c.a === callSide).reverse(), shown = callMore ? list : list.slice(0, 20);
  // 全銘柄の値段の予想（日ごとの件数を、選んだ期間で足す）
  const F = {h1: {}, h5: {}}, act = {};
  (doc.forecast?.days || []).filter(d => inPeriod(d.d)).forEach(d => ["h1", "h5"].forEach(h => { for (const [k, v] of Object.entries(d[h] || {})) if (k === "act") for (const [a, [n, t]] of Object.entries(v)) { const x = (act[a] ||= [0, 0]); x[0] += n; x[1] += t; } else F[h][k] = (F[h][k] || 0) + v; }));
  const tick = Object.entries(doc.forecast?.by_ticker || {}).filter(([k, v]) => v.h1?.on >= 5 && nameOf(k) !== code(k)).map(([k, v]) => ({label: nameOf(k).slice(0, 6), v: v.h1.o / v.h1.on * 100 - 50})).sort((a, b) => b.v - a.v);
  const bk = D.perf?.main?.book, ch = D.perf?.challenger?.book;
  const line = (label, x) => `<tr><td>${label}</td><td>${x.n}</td><td>${x.j ? `${x.hit}/${x.j}（${rate(x.hit, x.j)}）` : "—"}</td><td class="${cls(x.r5)}">${pct(x.r5)}</td><td>${pct(x.base)}</td></tr>`;
  const vs = (label, x, up, down) => { const g = x.j && x.base != null ? x.r5 - x.base : null;
    return g == null ? "" : `${label}の銘柄は全銘柄の平均${Math.abs(g) < 0.5 ? "とほぼ同じ" : `より ${Math.abs(g).toFixed(1)}pt ${g > 0 ? up : down}`}でした`; };
  const good = [vs("買い", by.buy, "高い結果（良い）", "低い結果（悪い）"), vs("売り", by.sell, "高い結果（売らないほうが良かった）", "低い結果（売って良かった）")].filter(Boolean);
  return `${top}
  <div class="card hero"><h2><span>AI の予想: ${pl}の買い・売りの当たり</span>${qm("call")}</h2>
    <div class="big">${rate(all.hit, all.j)}<span style="font-size:16px"> ${all.j}回中 ${all.hit}回</span></div>
    <div class="kpis" style="margin-top:10px">
      <div class="kpi"><span>買いの当たり</span><b>${rate(by.buy.hit, by.buy.j)}</b></div><div class="kpi"><span>売りの当たり</span><b>${rate(by.sell.hit, by.sell.j)}</b></div>
      <div class="kpi"><span>AI が言った回数</span><b>${all.n}回</b></div><div class="kpi"><span>判定待ち（5日未満など）</span><b>${all.n - all.j}回</b></div>
    </div>
    <div class="note" style="color:rgba(255,255,255,.75)">あなたが売買したかどうかに関係なく、AI の「買い」「売り」を全部数えています。${esc(doc.as_of)} の終値まで。</div></div>
  <div class="card"><h2>買いと売りの成績（${pl}）</h2>
    <table class="tbl"><tr><th></th><th>回数</th><th>当たり</th><th>5日後</th><th>全銘柄${qm("base5")}</th></tr>${line("買い", by.buy)}${line("売り", by.sell)}${cf.map(([k, x]) => line(CONF[k], x)).join("")}</table>
    <div class="note">${good.length ? good.join("。") + "。" : ""}「5日後」は判断のあと5営業日目までの値動きの平均（売りはマイナスのほうが良い）。${all.j < 30 ? "まだ回数が少ないので、目安として見てください。" : ""}</div></div>
  ${buys.length ? `<div class="card"><h2><span>AI の注文どおりに全部買っていたら ${qm("sim")}</span></h2><div class="kpis">
      <div class="kpi"><span>損益の合計</span><b class="${cls(tot)}">${pm(tot)}円</b></div><div class="kpi"><span>1回の平均</span><b class="${cls(avg(fin, c => c.sim.ret))}">${pct(avg(fin, c => c.sim.ret), 2)}</b></div>
      <div class="kpi"><span>勝ち</span><b>${fin.filter(c => c.sim.yen > 0).length} / ${fin.length}回</b></div></div>
    <div class="row"><span>終わり方</span><span class="sub">利確 ${cnt("tp")}・損切り ${cnt("stop")}・期限 ${cnt("time")}・保有中 ${cnt("open")}</span></div>
    <div class="row"><span>買えなかった</span><span class="sub">約定せず ${cnt("nofill")}・安全柵で注文なし ${cnt("noorder")}</span></div><div class="note">注文ごとに株数が違うので、1回の平均（%）と合計（円）の向きが合わないことがあります。</div></div>` : ""}
  ${tk.length ? `<div class="card"><h2>銘柄ごとの買い・売りの当たり</h2><table class="tbl"><tr><th>銘柄</th><th>買い</th><th>売り</th><th>当たり</th></tr>${tk.map(t => `<tr class="tap" data-stock="${esc(t.k)}"><td>${esc(t.nm.slice(0, 10))}</td>${[t.b, t.s].map(x => `<td>${x.n ? `${x.hit}/${x.j}` : "—"}</td>`).join("")}<td>${rate(t.x.hit, t.x.j)}</td></tr>`).join("")}</table>
    <div class="note">当たり / 判定した回数。0/0 は判定待ちです。</div></div>` : ""}
  <div class="card"><h2><span>すべての判断（新しい順）</span><span class="sub xs">${list.length}件</span></h2>
    <div class="seg sm" id="cside">${[["all", "すべて"], ["buy", "買い"], ["sell", "売り"]].map(([k, t]) => `<button data-v="${k}" class="${callSide === k ? "on" : ""}">${t}</button>`).join("")}</div>
    ${shown.map(callRow).join("") || '<div class="empty">この期間の買い・売りの判断はありません</div>'}
    ${list.length > shown.length ? `<button class="btn" id="cmore" style="width:100%;margin-top:10px">残り ${list.length - shown.length}件 を見る</button>` : ""}</div>
  <h3>全銘柄の値段の予想</h3>
  <div class="card"><h2>売買しない銘柄も含めた予想（${pl}）</h2>${F.h1.n ? `<div class="kpis">
      <div class="kpi"><span>方向の的中（当日）${qm("dir")}</span><b>${rate(F.h1.d, F.h1.dn)}</b></div><div class="kpi"><span>寄付から見た方向 ${qm("diropen")}</span><b>${rate(F.h1.o, F.h1.on)}</b></div>
      <div class="kpi"><span>方向の的中（5日後）</span><b>${rate(F.h5.d, F.h5.dn)}</b></div><div class="kpi"><span>範囲に入った率 ${qm("cover")}</span><b>${rate(F.h1.r, F.h1.rn)}</b></div></div>
    ${Object.keys(act).length ? `<table class="tbl" style="margin-top:12px"><tr><th>AI の判断</th><th>回数</th><th>5日後の平均</th></tr>${["buy", "hold", "none", "sell"].filter(a => act[a]).map(a => `<tr><td>${ACT[a][0]}</td><td>${act[a][0]}</td><td class="${cls(act[a][1])}">${pct(act[a][1] / act[a][0])}</td></tr>`).join("")}</table>` : ""}
    <div class="note">採点 ${F.h1.n}件（当日）。${Object.keys(act).length ? "表は前日の終値から5営業日目の終値まで（11/25 からの分）。「買い」が「見送り」より上なら、選び方が良いということです。" : ""}</div>` : '<div class="empty">この期間の採点はありません</div>'}</div>
  ${tick.length ? `<div class="card"><h2>銘柄別の方向の的中（寄付から・全期間）</h2><div class="row"><span>よく当たる</span><b>${tick.slice(0, 3).map(x => esc(x.label)).join("・")}</b></div><div class="row"><span>外れやすい</span><b>${tick.slice(-3).reverse().map(x => esc(x.label)).join("・")}</b></div>
    <details><summary>全銘柄を見る</summary>${bars(tick, v => v.toFixed(0) + "pt")}<div class="note">50%（当てずっぽう）との差。5回以上予想した銘柄だけ。</div></details></div>` : ""}
  ${bk ? `<div class="card"><h2>本番 と 挑戦者（紙上の口座）${qm("chal")}</h2>
    ${ccChart()}
    <table class="tbl" style="margin-top:8px"><tr><th></th><th>損益</th><th>利回り</th><th>最大下落</th><th>勝率</th></tr>
      <tr><td>本番</td><td class="${cls(bk.pnl)}">${pm(bk.pnl)}</td><td>${pct(bk.ret_pct, 2)}</td><td>${pct(bk.max_dd_pct, 2)}</td><td>${bk.win_rate != null ? (bk.win_rate * 100).toFixed(0) + "%" : "—"}</td></tr>
      ${ch ? `<tr><td>挑戦者</td><td class="${cls(ch.pnl)}">${pm(ch.pnl)}</td><td>${pct(ch.ret_pct, 2)}</td><td>${pct(ch.max_dd_pct, 2)}</td><td>${ch.win_rate != null ? (ch.win_rate * 100).toFixed(0) + "%" : "—"}</td></tr>` : ""}</table>
    ${D.chal?.summary ? `<div class="note">挑戦中の変更（${esc(D.chal.start || "")}〜）: ${esc(D.chal.summary)}</div>` : ""}</div>` : ""}
  <div class="menu2">
    <button class="tile" data-go="verify">🎯<b>答え合わせ</b><span>昨日の予想と結果</span></button>
    <button class="tile" data-go="lessons">📚<b>教訓</b><span>AI が覚えたこと</span></button>
    <button class="tile" data-go="improve">🛠<b>改善ログ</b><span>週次で変えたこと</span></button>
    <button class="tile" data-go="ask">💬<b>AI に質問</b><span>数分で答えます</span></button>
  </div>`;
}
function bindAi() {
  bindAnalysis(); bindCharts();
  $$("#cside button").forEach(b => b.onclick = () => { callSide = b.dataset.v; callMore = false; render(); });
  const m = $("#cmore"); if (m) m.onclick = () => { callMore = true; render(); };
}
function ccChart() {
  const ds = cut(uniq([...(D.bookM || []), ...(D.bookC || [])].map(x => x.date)).sort(), RANGES.cc);
  const mm = Object.fromEntries((D.bookM || []).map(x => [x.date, x.equity])), cc = Object.fromEntries((D.bookC || []).map(x => [x.date, x.equity]));
  const f = m => { const d0 = ds.find(d => m[d]); return ds.map(d => m[d] && m[d0] ? (m[d] / m[d0] - 1) * 100 : null); };
  return lineChart(ds, [{name: "本番", color: "--c1", vals: f(mm), bold: true}, {name: "挑戦者（挑戦の開始から）", color: "--c2", vals: f(cc)}], {range: {key: "cc", cur: RANGES.cc, opts: RANGE_OPTS}});
}
function bindAnalysis() { $$("#per button").forEach(b => b.onclick = () => { period = b.dataset.p; render(); }); }
function lastSettleDay(y) {   // 年内に受渡しが済む最後の約定日（大納会 12/30 の2営業日前。祝日は見ない目安）
  const d = new Date(Date.UTC(y, 11, 30)), back = x => { do x.setUTCDate(x.getUTCDate() - 1); while ([0, 6].includes(x.getUTCDay())); };
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() - 1);
  back(d); back(d); return d.toISOString().slice(0, 10);
}

// 損益カレンダー（実際の口座の記録の、日ごとの増減。手数料込み・税引前）
let calMonth = null;
function pnlcal() {
  const rows = D.act || [], m = calMonth || todayJ().slice(0, 7);
  const dpl = {}; rows.forEach((r, i) => { if (i) dpl[r.date] = (r.realized + r.unreal) - (rows[i - 1].realized + rows[i - 1].unreal); });
  const [yy, mm] = m.split("-").map(Number), first = new Date(Date.UTC(yy, mm - 1, 1)), nd = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const vals = Object.entries(dpl).filter(([d]) => d.startsWith(m)).map(([, v]) => v), mx = Math.max(1, ...vals.map(Math.abs));
  const cells = [...Array(first.getUTCDay()).fill('<div class="cal-c"></div>'), ...Array.from({length: nd}, (_, i) => {
    const d = `${m}-${String(i + 1).padStart(2, "0")}`, v = dpl[d];
    const bg = v == null ? "" : `background:color-mix(in srgb,var(${v >= 0 ? "--up" : "--down"}) ${Math.round(15 + 55 * Math.abs(v) / mx)}%,var(--card))`;
    return `<div class="cal-c" style="${bg}"><span class="xs">${i + 1}</span>${v != null ? `<b class="xs num">${HIDE() ? "•" : (v >= 0 ? "+" : "") + (Math.abs(v) >= 1e4 ? (v / 1e4).toFixed(1) + "万" : Math.round(v))}</b>` : ""}</div>`; })];
  const tot = sum(vals, v => v), win = vals.filter(v => v > 0).length;
  const prev = new Date(Date.UTC(yy, mm - 2, 1)).toISOString().slice(0, 7), next = new Date(Date.UTC(yy, mm, 1)).toISOString().slice(0, 7);
  return `<div class="card"><div class="otitle"><button class="btn sm" data-cal="${prev}">‹</button><b>${yy}年${mm}月</b><button class="btn sm" data-cal="${next}">›</button></div>
    <div class="cal">${"日月火水木金土".split("").map(w => `<div class="cal-h">${w}</div>`).join("")}${cells.join("")}</div>
    <div class="kpis" style="margin-top:10px"><div class="kpi"><span>この月の損益</span><b class="${cls(tot)}">${pm(tot)}円</b></div><div class="kpi"><span>プラスの日</span><b>${win} / ${vals.length}日</b></div></div>
    <div class="note">保有の値動き（含み損益）と売却の損益を合わせた、日ごとの増減（手数料込み・税引前）。記録は毎夕の検証のあとに増えます。</div></div>`;
}
function bindPnlcal() { $$("[data-cal]").forEach(b => b.onclick = () => { calMonth = b.dataset.cal; render(); }); }

// 答え合わせ（最新の検証: 当日の予想の範囲と実際の終値）
function verify() {
  const v = lazy("verify", () => latest("data/trade/verify"));
  if (v === undefined) return loadingBox;
  if (!v || v.error) return `<div class="empty">${esc(v?.error || "まだ検証がありません")}</div>`;
  const m = v.variants?.main || {}, rows = (m.rows || []).filter(r => r.h === 1), an = Object.fromEntries((v.analysis?.stocks || []).map(s => [s.ticker, s.analysis]));
  const hit = rows.filter(r => r.in_range).length, dir = rows.filter(r => r.dir_hit).length, win = rows.filter(r => r.is < r.is_naive).length;
  return `<div class="card hero"><h2>${esc(v.date)} の答え合わせ</h2><div class="kpis">
      <div class="kpi"><span>範囲に入った</span><b>${hit} / ${rows.length}</b></div><div class="kpi"><span>方向が当たった</span><b>${dir} / ${rows.length}</b></div>
      <div class="kpi"><span>素朴な予想に勝った</span><b>${win} / ${rows.length}</b></div><div class="kpi"><span>AI 口座（紙上）の今日</span><b class="${cls(m.day_pnl)}">${pm(m.day_pnl)}円</b></div></div></div>
  ${v.analysis?.summary ? `<div class="card"><h2>AI の振り返り</h2><div style="font-size:14px">${esc(v.analysis.summary)}</div></div>` : ""}
  <div class="card"><h2><span>銘柄ごと</span><span class="sub xs">青=予想の範囲 ●=予想 ◆=実際</span></h2>${rows.map(r => {
    const ref = r.actual / (1 + r.actual_pct / 100);
    return `<div class="vrow"><div class="otitle"><b class="tap" data-stock="${esc(r.ticker)}">${esc(v.names?.[r.ticker] || nameOf(r.ticker))}</b>
      <span>${r.in_range ? '<span class="badge b-buy">範囲内</span>' : '<span class="badge b-sell">範囲外</span>'} ${r.dir_hit ? '<span class="badge b-hold">方向○</span>' : '<span class="badge">方向×</span>'}</span></div>
      ${rangeViz({lo: r.lo, hi: r.hi, pred: r.pred}, ref, `予想 ${pct(r.pred_pct)} → 実際 <b class="${cls(r.actual_pct)}">${pct(r.actual_pct)}</b>（${px(r.actual)}）`, r.actual)}
      ${an[r.ticker] ? `<details><summary>外れ方の分析</summary><div class="note">${esc(an[r.ticker])}</div></details>` : ""}</div>`; }).join("")}</div>`;
}
// 教訓の一覧と検索
let lessonQ = "";
function lessons() {
  const items = D.lessons?.items || [], used = {};
  (D.morning?.stocks || []).forEach(s => (s.lessons_used || []).forEach(id => { (used[id] ||= []).push(s.name); }));
  const f = items.filter(x => !lessonQ || (x.id + x.text + (x.why || "")).toLowerCase().includes(lessonQ.toLowerCase()))
    .sort((a, b) => (a.status === "retired") - (b.status === "retired") || (b.uses || 0) - (a.uses || 0));
  return `<input id="lq" type="search" placeholder="🔍 教訓を探す（例 半導体・金利）" value="${esc(lessonQ)}">
  <div class="sub" style="margin:8px 4px">全 ${items.length}件・使用中 ${items.filter(x => x.status !== "retired").length}件。毎夕の検証で AI が足し・直し・やめます。</div>
  ${f.map(x => `<div class="card ${x.status === "retired" ? "dim" : ""}"><div class="otitle"><b>${esc(x.id)}</b><span>${x.status === "retired" ? '<span class="badge">やめた</span>' : '<span class="badge b-buy">使用中</span>'}
      <span class="sub xs">使用 ${x.uses || 0}回・当たり ${x.good || 0}</span></span></div>
    <div style="font-size:14px;margin-top:6px">${esc(x.text)}</div>
    ${used[x.id] ? `<div class="note">今朝の予想で使用: ${used[x.id].map(esc).join("・")}</div>` : ""}
    ${x.why ? `<div class="note">やめた理由: ${esc(x.why)}</div>` : ""}<div class="note xs">追加 ${esc(x.added || "")}${x.revised ? `・改訂 ${esc(x.revised)}` : ""}</div></div>`).join("") || '<div class="empty">見つかりません</div>'}`;
}
function bindLessons() { const i = $("#lq"); i.oninput = () => { lessonQ = i.value; const p = i.selectionStart; render(); const j = $("#lq"); j.focus(); j.setSelectionRange(p, p); }; }
// 改善ログ（data/trade/改善ログ.md を簡単な Markdown として出す）
function md(text) {
  return text.split("\n").map(l => l.startsWith("## ") ? `<h3>${esc(l.slice(3))}</h3>` : l.startsWith("# ") ? "" : /^\s*[-*] /.test(l) ? `<li>${esc(l.replace(/^\s*[-*] /, "")).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")}</li>` : l.trim() ? `<p>${esc(l).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")}</p>` : "").join("").replace(/(<li>.*?<\/li>)+/g, m => `<ul class="reasons">${m}</ul>`);
}
function improve() {
  const t = lazy("improve", () => file(encodeURI("data/trade/改善ログ.md")));
  if (t === undefined) return loadingBox;
  if (!t || t.error) return `<div class="empty">${esc(t?.error || "まだありません")}</div>`;
  return `<div class="card mdv">${md(t.split("\n").slice(0, 400).join("\n"))}</div>`;
}

// ───────────── 銘柄・ウォッチ・アラート ─────────────
let stockQ = "";
function stocks() {
  const held = new Set((D.open || []).map(l => l.ticker)), wl = U().watch || [];
  const ss = (D.morning?.stocks || []).map(s => ({...s, ai: aiOf(s.ticker), held: held.has(s.ticker)}));
  const order = {sell: 0, buy: 1, hold: 2, none: 3};
  ss.sort((a, b) => (b.held - a.held) || ((order[a.ai?.action] ?? 9) - (order[b.ai?.action] ?? 9)));
  const m = x => !stockQ || (x.name + code(x.ticker)).toLowerCase().includes(stockQ.toLowerCase());
  const extra = wl.filter(w => !ss.some(s => s.ticker === w.ticker));
  const qq = /^\d{4}$|^\d{3}[A-Za-z]$/.test(stockQ.trim()) && ![...ss, ...extra].some(s => code(s.ticker) === stockQ.trim().toUpperCase());
  const row = (tk, nm, right, subl) => `<div class="item tap" data-stock="${esc(tk)}"><div class="main"><div class="nm">${held.has(tk) ? "💼 " : ""}${wl.some(w => w.ticker === tk) ? "⭐ " : ""}${esc(nm)}</div>
    <div class="sub">${subl}</div></div><div style="text-align:right">${right}</div><span class="chev">›</span></div>`;
  return `<input id="sq" type="search" placeholder="🔍 銘柄名・証券コードで探す" value="${esc(stockQ)}" autocomplete="off">
  ${qq ? `<div class="card tight"><div class="otitle"><span>コード <b>${esc(stockQ.trim().toUpperCase())}</b></span><button class="btn sm" data-addwatch="${esc(normTk(stockQ))}">⭐ ウォッチに追加</button></div><div id="umsg"></div></div>` : ""}
  ${extra.filter(m).length ? `<div class="card list"><h2><span>ウォッチ（AI の対象外）</span><span class="sub xs tap" data-go="watch">アラート ›</span></h2>${extra.filter(m).map(w => {
    const q = quoteOf(w.ticker); return row(w.ticker, w.name || code(w.ticker), q ? `<b class="num">${px(q.price)}</b><div class="sub xs ${cls(q.price - q.prev)}">${q.prev ? pct((q.price / q.prev - 1) * 100) : ""}</div>` : '<span class="sub xs">値は次の更新で</span>', esc(code(w.ticker)));
  }).join("")}</div>` : ""}
  ${ss.length ? `<div class="card tight"><div class="sub">朝の予想 ${esc(D.morning.date)}${isNewer(D.midday, D.morning) ? `・昼 ${esc(D.midday.date)} で更新` : ""}。タップで理由・予想の範囲・ローソク足。</div></div>
    <div class="card list">${ss.filter(m).map(s => {
      const d5 = s.day5?.pred && s.ref_close ? (s.day5.pred / s.ref_close - 1) * 100 : null, q = quoteOf(s.ticker);
      return row(s.ticker, s.name, `${actBadge(s.ai?.action)}<div class="sub xs">${esc(CONF[s.ai?.confidence] || "")}</div>`,
        `${esc(code(s.ticker))} ・ ${px(q?.price ?? s.ref_close)}${q?.prev ? ` <span class="${cls(q.price - q.prev)}">${pct((q.price / q.prev - 1) * 100)}</span>` : ""} ・ 5日後 <span class="${cls(d5)}">${pct(d5)}</span>`);
    }).join("") || '<div class="empty">見つかりません</div>'}</div>` : '<div class="empty">まだ予想がありません</div>'}
  <div class="card tap" data-go="watch"><h2><span>ウォッチと価格アラート</span><span class="chev">›</span></h2><div class="sub">⭐ ${wl.length}銘柄 ・ 🔔 ${(U().alerts || []).length}件。場中に約20分遅れで見張り、越えたら通知します。</div></div>`;
}
function bindStocks() {
  const i = $("#sq"); i.oninput = () => { stockQ = i.value; const p = i.selectionStart; render(); const j = $("#sq"); j.focus(); j.setSelectionRange(p, p); };
  bindWatchBtns();
}
function bindWatchBtns() {
  $$("[data-addwatch]").forEach(b => b.onclick = async () => {
    const tk = b.dataset.addwatch, nm = prompt("銘柄名（表示用）", nameOf(tk) === code(tk) ? "" : nameOf(tk));
    if (nm === null) return;
    b.disabled = true; await saveU("add", "watch", {value: {ticker: tk, name: nm || code(tk)}, msg: "ウォッチに追加しました"}); b.disabled = false;
  });
  $$("[data-delwatch]").forEach(b => b.onclick = async () => { if (!confirm("ウォッチから外しますか？")) return; b.disabled = true; await saveU("remove", "watch", {id: b.dataset.delwatch, msg: "ウォッチから外しました"}); });
}
function stock() {
  const tk = sub, s = D.morning?.stocks?.find(x => x.ticker === tk), ai = aiOf(tk), q = quoteOf(tk);
  const lots = (D.open || []).filter(l => l.ticker === tk).map(lotView), lv = levelsOf(tk);
  const acc = D.calls?.forecast?.by_ticker?.[tk]?.h1, myCalls = (D.calls?.calls || []).filter(c => c.tk === tk).reverse(), notes = (D.notes?.[tk] || []).slice(-5).reverse();
  const L = Object.fromEntries((D.lessons?.items || []).map(x => [x.id, x.text]));
  const inWatch = (U().watch || []).some(w => w.ticker === tk), al = (U().alerts || []).filter(a => a.ticker === tk);
  const ev = (D.prices?.events || []).filter(e => e.ticker === tk), dy = divYield(tk);
  const head = `<div class="card"><div class="otitle"><span class="mid">${esc(s?.name || nameOf(tk))}</span><span>${s ? actBadge(ai?.action) : ""}</span></div>
    <div class="sub">${esc(code(tk))} ・ ${esc(sectorOf(tk))}${q ? ` ・ 現在 <b>${px(q.price)}</b>${q.prev ? ` <span class="${cls(q.price - q.prev)}">${pct((q.price / q.prev - 1) * 100)}</span>` : ""}` : ""}${dy ? ` ・ 配当利回り ${dy.toFixed(1)}%` : ""}</div>
    ${s ? `<div class="sub">基準 ${px(s.ref_close)}（${esc(D.morning.ref_date || "")} 終値）・${esc(CONF[ai?.confidence] || "")}${ai?.when === "昼" ? "（昼に見直し）" : ""}</div>` : ""}
    ${ev.map(e => `<div class="note">📅 ${esc(e.date)} ${esc(e.name)}</div>`).join("")}
    <div class="seg sm" data-range="cd" style="margin-top:10px">${[["1m", "1か月"], ["3m", "3か月"]].map(([k, t]) => `<button data-r="${k}" class="${RANGES.cd === k ? "on" : ""}">${t}</button>`).join("")}</div>
    ${candles(RANGES.cd === "1m" ? q?.ohlc?.slice(-21) : q?.ohlc, {buy: lots[0]?.l.buy_price, stop: lv.stop, tp: lv.take_profit, band: s?.day1})}
    <div class="btns">${inWatch ? `<button class="btn" data-delwatch="${esc(tk)}">⭐ ウォッチから外す</button>` : `<button class="btn" data-addwatch="${esc(tk)}">☆ ウォッチに追加</button>`}
      <button class="btn" id="addal">🔔 価格アラート</button><button class="btn pri" id="buyit">＋ 買いを登録</button></div><div id="umsg"></div>
    ${al.length ? `<div class="note">アラート: ${al.map(a => `${a.op === "<=" ? "↓" : "↑"}${px(a.price)}`).join("・")}</div>` : ""}</div>`;
  if (!s) return head + (lots.length ? holdBox(lots) : "") + '<div class="card empty">この銘柄は AI の予想の対象外です（30銘柄のみ）</div>';
  return head + `<div class="card"><h2>AI の予想</h2>
    ${rangeViz(s.day1, s.ref_close, `当日（${esc(D.morning.dates?.[0] || "")}）の終値`)}${rangeViz(s.day5, s.ref_close, `5営業日後（${esc(D.morning.dates?.[4] || "")}）の終値`)}
    ${s.stop || s.take_profit ? `<div class="row"><span>損切り / 利確</span><span class="num"><b class="down">${s.stop ? px(s.stop) : "—"}</b> / <b class="up">${s.take_profit ? px(s.take_profit) : "なし"}</b></span></div>` : ""}</div>
  ${ai?.vs_morning ? `<div class="card"><h2>昼の見直し</h2><div style="font-size:14px">${esc(ai.vs_morning)}</div></div>` : ""}
  <div class="card"><h2>AI の理由</h2><ul class="reasons">${(s.reasons || []).map(r => `<li>${esc(r)}</li>`).join("")}</ul>
    ${s.risk ? `<div class="alert" style="margin-bottom:0"><b>⚠️ リスク</b><span>${esc(ai?.risk || s.risk)}</span></div>` : ""}
    ${(s.lessons_used || []).length ? `<details><summary>使った教訓 ${s.lessons_used.map(esc).join("・")}</summary>${s.lessons_used.map(id => `<div class="note"><b>${esc(id)}</b> ${esc(L[id] || "")}</div>`).join("")}</details>` : ""}
    ${(s.sources || []).length ? `<details><summary>情報源（${s.sources.length}）</summary>${s.sources.map(x => `<div class="note">${esc(x)}</div>`).join("")}</details>` : ""}</div>
  ${lots.length ? holdBox(lots) : ""}
  ${lots.length || (D.closed || []).some(c => c.ticker === tk) ? `<div class="card tap" data-trend="${esc(tk)}"><h2><span>この銘柄の損益の推移（取得・評価・確定）</span><span class="chev">›</span></h2></div>` : ""}
  ${acc ? `<div class="card"><h2>この銘柄での AI の成績（これまで全部）</h2><div class="kpis"><div class="kpi"><span>方向の的中（当日）${qm("dir")}</span><b>${rate(acc.d, acc.dn)}</b></div><div class="kpi"><span>寄付から見た方向 ${qm("diropen")}</span><b>${rate(acc.o, acc.on)}</b></div><div class="kpi"><span>範囲に入った率</span><b>${rate(acc.r, acc.rn)}</b></div><div class="kpi"><span>予想した回数</span><b>${acc.n}回</b></div></div>
    ${myCalls.length ? `<h2 style="margin:16px 0 0">買い・売りの判断（${myCalls.length}回）${qm("call")}</h2>${myCalls.slice(0, 10).map(callRow).join("")}` : ""}</div>` : ""}
  ${notes.length ? `<div class="card"><h2>AI の銘柄メモ（最近）</h2>${notes.map(n => `<div class="row" style="display:block"><span class="sub">${esc(n.date)}</span><div style="font-size:14px">${esc(n.text)}</div></div>`).join("")}</div>` : ""}`;
}
const holdBox = lots => `<div class="card"><h2>この銘柄の保有</h2>${lots.map(v => `<div class="row"><span>${num(v.l.shares)}株 @${px(v.l.buy_price)} ${accBadge(v.acc)}</span><b class="${cls(v.e?.pre)}">${v.e ? pm(v.e.pre) + "円" : "—"}</b></div>`).join("")}</div>`;
function bindStock() {
  bindWatchBtns();
  $("#addal").onclick = () => { alertDraft = {ticker: sub, name: nameOf(sub)}; go("watch"); };
  $("#buyit").onclick = () => { reg = {side: "buy", ticker: sub, name: nameOf(sub), price: quoteOf(sub)?.price ?? "", origin: "own", date: todayJ()}; go("register"); };
}
// ウォッチと価格アラート
let alertDraft = null;
function watch() {
  const wl = U().watch || [], al = U().alerts || [], d = alertDraft || {};
  const opts = uniq([...(D.morning?.stocks || []).map(s => s.ticker), ...wl.map(w => w.ticker), ...(D.open || []).map(l => l.ticker)]);
  return `<div class="card"><h2>価格アラートを追加</h2>
    <label>銘柄</label><select id="at">${opts.map(tk => `<option value="${esc(tk)}" ${tk === d.ticker ? "selected" : ""}>${esc(nameOf(tk))}（${esc(code(tk))}）</option>`).join("")}</select>
    <div class="inrow"><div><label>条件</label><div class="seg" id="aop"><button data-v="<=" class="${d.op !== ">=" ? "on" : ""}">↓ 割ったら</button><button data-v=">=" class="${d.op === ">=" ? "on" : ""}">↑ 超えたら</button></div></div>
      <div><label>値段（円）</label><input id="ap" inputmode="decimal" placeholder="${esc(px(quoteOf(d.ticker || opts[0])?.price))}"></div></div>
    <label>メモ（任意）</label><input id="an" placeholder="例 押し目で買い増し">
    <button class="primary" id="asave">🔔 アラートを保存</button><div id="umsg"></div>
    <div class="note">場中（9:00〜15:30）に30分ごと、約20分遅れの値で見張り、新しく越えたときに通知します（通知の設定で「自分のアラート」をオンに）。</div></div>
  <div class="card"><h2>アラート（${al.length}）</h2>${al.map(a => { const qq = quoteOf(a.ticker);
    return `<div class="row"><span>${esc(a.name || nameOf(a.ticker))} <b>${a.op === "<=" ? "↓" : "↑"} ${px(a.price)}</b>${a.note ? `<br><span class="sub">${esc(a.note)}</span>` : ""}</span>
      <span>${qq ? `<span class="sub">今 ${px(qq.price)}（${pct((a.price / qq.price - 1) * 100)}）</span>` : ""} <button class="btn sm" data-delal="${esc(a.id)}">削除</button></span></div>`; }).join("") || '<div class="empty">まだありません</div>'}</div>
  <div class="card"><h2>ウォッチ（${wl.length}）</h2>${wl.map(w => `<div class="row"><span class="tap" data-stock="${esc(w.ticker)}">⭐ ${esc(w.name || code(w.ticker))} <span class="sub">${esc(code(w.ticker))}</span></span><button class="btn sm" data-delwatch="${esc(w.ticker)}">外す</button></div>`).join("") || '<div class="empty">銘柄タブの検索でコードを入れると追加できます</div>'}</div>`;
}
function bindWatch() {
  bindWatchBtns();
  let op = alertDraft?.op || "<=";
  $$("#aop button").forEach(b => b.onclick = () => { op = b.dataset.v; $$("#aop button").forEach(x => x.classList.toggle("on", x === b)); });
  $("#at").onchange = () => { alertDraft = {ticker: $("#at").value, op}; render(); };
  $("#asave").onclick = async () => {
    const tk = $("#at").value, p = +$("#ap").value;
    if (!(p > 0)) return ($("#umsg").innerHTML = '<div class="alert bad">値段を入れてください</div>');
    $("#asave").disabled = true;
    if (await saveU("add", "alerts", {value: {ticker: tk, name: nameOf(tk), op, price: p, note: $("#an").value}, msg: "アラートを保存しました"})) alertDraft = null;
    const b = $("#asave"); if (b) b.disabled = false;
  };
  $$("[data-delal]").forEach(b => b.onclick = async () => { b.disabled = true; await saveU("remove", "alerts", {id: b.dataset.delal, msg: "アラートを削除しました"}); });
}
// 予定（保有・ウォッチ銘柄の決算・配当落ちと、SQ・日銀などの相場の予定）
function events() {
  const t = todayJ(), ev = (D.prices?.events || []).filter(e => e.date >= t), held = new Set((D.open || []).map(l => l.ticker));
  if (!ev.length) return '<div class="empty">予定はまだありません（次の現在値の更新で入ります）</div>';
  const by = {}; ev.forEach(e => { (by[e.date.slice(0, 7)] ||= []).push(e); });
  return `<div class="card tight"><div class="note" style="margin:0">📊 決算 ・ 💴 配当落ち ・ その他は相場全体の予定。決算日は会社の予定（yfinance）で、変わることがあります。</div></div>`
    + Object.entries(by).map(([m, es]) => `<div class="card"><h2>${esc(m.replace("-", "年"))}月</h2>${es.map(e => evRow(e) + (e.kind === "earnings" && held.has(e.ticker) ? '<div class="note warn" style="margin:0 0 6px">保有中。決算をまたぐか、前に利確・損切りを決めておきましょう。</div>' : "")).join("")}</div>`).join("");
}

// ───────────── 登録 ─────────────
let reg = {side: "buy"};
const defBuyAcc = () => P().nisaFirst && nisa().left > 0 ? "nisa" : "tokutei";
function register() {
  const r = reg, side = r.side || "buy";
  const seg = `<div class="seg">${[["buy", "買った"], ["sell", "売った"], ["edit", "修正"]].map(([k, t]) => `<button data-side="${k}" class="${side === k ? "on" : ""}">${t}</button>`).join("")}</div>`;
  const orig = cur => `<label>判断 ${qm("origin")}</label><div class="seg" id="ro">${[["ai", "🤖 AI どおり"], ["own", "🙋 自分の判断"]].map(([k, t]) => `<button data-o="${k}" class="${cur === k ? "on" : ""}">${t}</button>`).join("")}</div>`;
  if (side === "edit") {
    const lots = D.open || [], l = lots.find(x => x.id === r.lot) || lots[0];
    if (!l) return `<div class="card">${seg}<div class="empty">保有がありません</div></div>`;
    return `<div class="card">${seg}
      <label>直すロット</label><select id="el">${lots.map(x => `<option value="${esc(x.id)}" ${x.id === l.id ? "selected" : ""}>${esc(x.name)} ${x.shares}株 @${px(x.buy_price)}（${esc(x.buy_date)}）</option>`).join("")}</select>
      <label>口座</label><div class="seg" id="ea">${Object.entries(ACC).map(([k, t]) => `<button data-a="${k}" class="${accOf(l) === k ? "on" : ""}">${t}</button>`).join("")}</div>
      ${orig(l.origin || "")}
      <label>買いの手数料（円・税込）</label><input id="ef" inputmode="numeric" value="${esc(l.buy_fee ?? "")}" placeholder="見積 ${yen(fee(l.shares * l.buy_price, accOf(l)))}円（空なら変えない）">
      <div class="inrow"><div><label>株数</label><input id="es" inputmode="numeric" placeholder="${l.shares}"></div><div><label>取得単価</label><input id="ep" inputmode="decimal" placeholder="${l.buy_price}"></div></div>
      <label>約定日</label><input id="ed" type="date">
      <label>メモ</label><input id="en" placeholder="${esc(l.note || "（空なら変えない）")}">
      <div class="note">空欄の項目は変えません。取引報告書の手数料を入れると、損益が正確になります。</div>
      <button class="primary" id="go">この内容で修正</button><div id="regmsg"></div></div>`;
  }
  const opts = (D.morning?.stocks || []).map(s => [code(s.ticker), s.name]);
  [...(D.open || []), ...(U().watch || [])].forEach(l => { if (!opts.some(o => o[0] === code(l.ticker))) opts.push([code(l.ticker), l.name || code(l.ticker)]); });
  const sel = code(r.ticker || ""), held = side === "sell" ? (D.open || []).filter(l => code(l.ticker) === sel) : [];
  const accs = uniq(held.map(accOf)), n = nisa(), q = sel ? quoteOf(normTk(sel)) : null;
  const shareChips = side === "sell" ? [...uniq(held.map(l => l.shares)), sum(held, l => l.shares)].filter((v, i, a) => v && a.indexOf(v) === i).map(v => [v, v === sum(held, l => l.shares) ? `全部 ${v}` : `${v}`])
    : [[100, "100"], [200, "200"], [300, "300"], [500, "500"]];
  const priceChips = [q?.price ? [q.price, `現在値 ${px(q.price)}`] : null, ...allOrders().filter(o => code(o.ticker) === sel && o.limit).map(o => [o.limit, `指値 ${px(o.limit)}`])].filter(Boolean);
  return `<div class="card">${seg}
    <label>銘柄</label><select id="rt">${opts.map(([c, nm]) => `<option value="${esc(c)}" data-name="${esc(nm)}" ${c === sel ? "selected" : ""}>${esc(nm)}（${esc(c)}）</option>`).join("")}<option value="" ${sel && !opts.some(o => o[0] === sel) ? "selected" : ""}>その他（証券コードを入力）</option></select>
    <input id="rc" placeholder="証券コード（例 7203）" style="margin-top:8px;display:none" value="${esc(sel && !opts.some(o => o[0] === sel) ? sel : "")}">
    ${side === "sell" && held.length ? `<div class="note">保有 ${held.map(l => `${ACC[accOf(l)]} ${l.shares}株`).join("・")}</div>` : ""}
    <label>口座</label><div class="seg" id="ra">${(side === "sell" ? (accs.length > 1 ? ["", ...accs] : accs.length ? accs : Object.keys(ACC)) : Object.keys(ACC)).map(k => `<button data-a="${k}" class="${(r.account ?? (side === "sell" ? accs[0] ?? "" : defBuyAcc())) === k ? "on" : ""}">${k ? ACC[k] : "古い順"}</button>`).join("")}</div>
    ${side === "buy" ? `<div class="note">NISA 成長投資枠の残り ${man(n.left)}円</div>` : ""}
    <div class="inrow"><div><label>株数</label><input id="rs" inputmode="numeric" value="${esc(r.shares ?? "")}" placeholder="100"></div>
      <div><label>約定単価（円）</label><input id="rp" inputmode="decimal" value="${esc(r.price ?? "")}" placeholder="1800"></div></div>
    <div class="chips"><span class="sub xs">株数</span>${shareChips.map(([v, t]) => `<button class="chip" data-sh="${v}">${t}</button>`).join("")}${priceChips.length ? `<span class="sub xs">単価</span>${priceChips.map(([v, t]) => `<button class="chip" data-pr="${v}">${t}</button>`).join("")}` : ""}</div>
    <div class="inrow"><div><label>約定日</label><input id="rd" type="date" value="${esc(r.date || todayJ())}"></div>
      <div><label>手数料（円・税込）</label><input id="rf" inputmode="numeric" value="${esc(r.fee ?? "")}" placeholder="空なら見積"></div></div>
    ${side === "buy" ? `${orig(r.origin || "own")}<label>メモ・買った理由（任意）</label><input id="rn" value="${esc(r.note || "")}">` : ""}
    <div class="preview" id="pv"></div>
    <button class="primary" id="go">${side === "buy" ? "買いを登録" : "売りを登録"}</button><div id="regmsg"></div></div>
    <div class="note" style="padding:0 6px">登録は GitHub Actions が行い、30秒〜1分で「保有」に反映されます。電波が無いときは予約して、つながったら送ります。</div>`;
}
function bindRegister() {
  $$("[data-side]").forEach(b => b.onclick = () => { reg = {side: b.dataset.side, lot: reg.lot}; render(); });
  let origin = $("#ro button.on")?.dataset.o || "";
  $$("#ro button").forEach(b => b.onclick = () => { origin = b.dataset.o; $$("#ro button").forEach(x => x.classList.toggle("on", x === b)); });
  if (reg.side === "edit") {
    let acc = null;
    const cur = () => D.open.find(x => x.id === $("#el").value);
    $("#el").onchange = () => { reg = {side: "edit", lot: $("#el").value}; render(); };
    $$("#ea button").forEach(b => b.onclick = () => { acc = b.dataset.a; $$("#ea button").forEach(x => x.classList.toggle("on", x === b)); });
    $("#go").onclick = async () => {
      const l = cur(), inputs = {action: "edit", ticker: l.id, name: "", shares: $("#es").value.trim(), price: $("#ep").value.trim(), date: $("#ed").value,
                                 note: $("#en").value.trim(), account: acc && acc !== accOf(l) ? acc : "", fee: $("#ef").value.trim() !== String(l.buy_fee ?? "") ? $("#ef").value.trim() : "",
                                 origin: origin && origin !== (l.origin || "") ? origin : ""};
      const ch = [inputs.account && `口座 → ${ACC[inputs.account]}`, inputs.fee && `手数料 → ${inputs.fee}円`, inputs.shares && `株数 → ${inputs.shares}`, inputs.price && `単価 → ${inputs.price}`,
                  inputs.date && `約定日 → ${inputs.date}`, inputs.note && `メモ → ${inputs.note}`, inputs.origin && `判断 → ${inputs.origin === "ai" ? "AI どおり" : "自分の判断"}`].filter(Boolean);
      if (!ch.length) return ($("#regmsg").innerHTML = '<div class="alert">変更する項目がありません</div>');
      if (!confirm(`${l.name} のロットを修正します。\n${ch.join("\n")}`)) return;
      send(inputs, "修正しました");
    };
    return;
  }
  const sel = $("#rt"), rc = $("#rc");
  let acc = $("#ra button.on")?.dataset.a ?? (reg.side === "sell" ? "" : defBuyAcc());
  const syncCode = () => { rc.style.display = sel.value ? "none" : "block"; };
  const keep = () => ({shares: $("#rs").value, price: $("#rp").value, date: $("#rd").value, fee: $("#rf").value, note: $("#rn")?.value, origin});
  sel.onchange = () => { syncCode(); if (sel.value) { reg = {...reg, ...keep(), ticker: sel.value, account: reg.side === "sell" ? undefined : reg.account, price: ""}; render(); } };
  syncCode();
  $$("#ra button").forEach(b => b.onclick = () => { acc = b.dataset.a; reg.account = acc; $$("#ra button").forEach(x => x.classList.toggle("on", x === b)); pv(); });
  $$("[data-sh]").forEach(b => b.onclick = () => { $("#rs").value = b.dataset.sh; pv(); });
  $$("[data-pr]").forEach(b => b.onclick = () => { $("#rp").value = b.dataset.pr; pv(); });
  const val = () => ({ticker: (sel.value || rc.value).trim(), name: sel.selectedOptions[0]?.dataset.name || (sel.value || rc.value).trim(),
                      shares: +$("#rs").value, price: +$("#rp").value, date: $("#rd").value, fee: $("#rf").value.trim()});
  function pv() {
    const v = val(), amt = v.shares * v.price, a = acc || "tokutei";
    if (!(amt > 0)) { $("#pv").innerHTML = '<span class="sub">株数と単価を入れると、手数料と損益を計算します</span>'; return; }
    const f = v.fee !== "" ? +v.fee : fee(amt, a);
    if (reg.side === "buy") {
      const n = nisa(), over = a === "nisa" && amt > n.left, m = money();
      $("#pv").innerHTML = `<div class="row"><span>約定代金</span><b>${yen(amt)}円</b></div><div class="row"><span>手数料${v.fee === "" ? "（見積）" : ""}</span><b>${yen(f)}円</b></div>
        <div class="row"><span>受渡金額</span><b>${yen(amt + f)}円</b></div><div class="row"><span>損益分岐</span><b>${px(breakEven(v.price, v.shares, a, f))}</b></div>
        ${over ? `<div class="alert bad" style="margin-bottom:0"><b>NISA 枠不足</b><span>残り ${man(n.left)}円 です</span></div>` : ""}
        ${m.cash != null && m.cash < amt + f ? `<div class="alert bad" style="margin-bottom:0"><b>現金不足？</b><span>登録した現金の推定 ${yen(m.cash)}円</span></div>` : ""}`;
    } else {
      const lots = (D.open || []).filter(l => code(l.ticker) === code(v.ticker) && (!acc || accOf(l) === acc)).sort((x, y) => String(x.buy_date).localeCompare(y.buy_date));
      let left = v.shares, pre = 0, net = 0;
      for (const l of lots) { if (left <= 0) break; const t = Math.min(l.shares, left); const e = econ({shares: t, buy: l.buy_price, sell: v.price, account: accOf(l), buyFee: l.buy_fee != null ? l.buy_fee * t / l.shares : undefined, sellFee: f * t / v.shares}); pre += e.pre; net += e.net; left -= t; }
      $("#pv").innerHTML = `<div class="row"><span>約定代金</span><b>${yen(amt)}円</b></div><div class="row"><span>手数料${v.fee === "" ? "（見積）" : ""}</span><b>${yen(f)}円</b></div>
        ${lots.length ? `<div class="row"><span>確定する損益（手数料込み）</span><b class="${cls(pre)}">${pm(pre)}円</b></div><div class="row"><span>税引後</span><b class="${cls(net)}">${pm(net)}円</b></div>` : ""}
        ${left > 0 && lots.length ? `<div class="alert bad" style="margin-bottom:0"><b>保有不足</b><span>保有より ${left}株 多いです</span></div>` : ""}`;
    }
  }
  ["#rs", "#rp", "#rf"].forEach(s => $(s).oninput = pv); pv();
  $("#go").onclick = async () => {
    const v = val();
    if (!v.ticker || !(v.shares > 0) || !(v.price > 0)) return ($("#regmsg").innerHTML = '<div class="alert bad">銘柄・株数・単価を入れてください</div>');
    const f = v.fee !== "" ? v.fee : String(fee(v.shares * v.price, acc || "tokutei"));
    if (!confirm(`${v.name}（${v.ticker}）\n${reg.side === "buy" ? "買い" : "売り"} ${v.shares}株 @${v.price}　${v.date}\n口座: ${acc ? ACC[acc] : "古い順"}　手数料: ${f}円${v.fee === "" ? "（見積）" : ""}${reg.side === "buy" ? `\n判断: ${origin === "ai" ? "AI どおり" : "自分の判断"}` : ""}\nこの内容で登録しますか？`)) return;
    if (reg.okey) setOst(reg.okey, "filled");
    send({action: reg.side, ticker: v.ticker, name: v.name, shares: String(v.shares), price: String(v.price), date: v.date, note: $("#rn")?.value || "", account: acc || "", fee: v.fee,
          origin: reg.side === "buy" ? origin : ""}, "登録しました");
  };
}
async function send(inputs, msg) {
  $("#go").disabled = true;
  try {
    const r = await dispatch("position.yml", inputs, "#regmsg", msg);
    if (r === true) { reg = {side: inputs.action === "edit" ? "edit" : "buy"}; setTimeout(() => go("holdings"), 1200); }
  } catch (e) { $("#regmsg").innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; }
  const g = $("#go"); if (g) g.disabled = false;
}

// ───────────── 現金・入出金 ─────────────
function cash() {
  const m = money(), c = U().cash, fl = [...(U().flows || [])].reverse();
  return `${m.cash != null ? `<div class="card hero"><h2>現金（推定）</h2><div class="big">${yen(m.cash)}<span style="font-size:16px"> 円</span></div><div class="kpis" style="margin-top:10px">
      <div class="kpi"><span>買付余力 ${qm("power")}</span><b>${yen(m.power)}円</b></div><div class="kpi"><span>未約定の買い</span><b>${yen(m.pend)}円</b></div>
      <div class="kpi"><span>総資産</span><b>${yen(m.total)}円</b></div><div class="kpi"><span>株の割合</span><b>${m.total ? (m.pf.value / m.total * 100).toFixed(0) : 0}%</b></div></div>
      <div class="note" style="color:rgba(255,255,255,.75)">${esc(c.date)} の残高 ${yen(c.amount)}円 から、その後の売買（手数料・税込み）・配当・入出金を足し引きした推定です。野村の買付余力とずれたら登録し直してください。</div></div>` : ""}
  <div class="card"><h2>現金の残高を登録</h2>
    <div class="inrow"><div><label>残高（円）</label><input id="ca" inputmode="numeric" value="${esc(c?.amount ?? "")}" placeholder="野村の「買付余力」や預り金"></div><div><label>いつの残高</label><input id="cd" type="date" value="${esc(todayJ())}"></div></div>
    <div class="note">その日の売買が済んだ後の残高を入れてください（受渡し前の買付余力で OK）。</div>
    <button class="primary" id="csave">保存</button><div id="umsg"></div></div>
  <div class="card"><h2>入金・出金</h2>
    <div class="inrow"><div><label>金額（入金は +、出金は -）</label><input id="fa" inputmode="numeric" placeholder="100000"></div><div><label>日付</label><input id="fd" type="date" value="${esc(todayJ())}"></div></div>
    <label>メモ</label><input id="fn" placeholder="例 ボーナスから入金">
    <button class="btn" id="fsave" style="margin-top:10px;width:100%">入出金を追加</button>
    ${fl.map(f => `<div class="row"><span>${esc(f.date)} ${esc(f.note || "")}</span><span><b class="${cls(f.amount)}">${pm(f.amount)}円</b> <button class="btn sm" data-delflow="${esc(f.id)}">削除</button></span></div>`).join("")}
    <div class="note">入出金は損益に入れません（資産の推移で、運用の成績だけを見るため）。</div></div>`;
}
function bindCash() {
  $("#csave").onclick = async () => { const a = +$("#ca").value; if (!isFinite(a) || $("#ca").value === "") return ($("#umsg").innerHTML = '<div class="alert bad">残高を入れてください</div>');
    $("#csave").disabled = true; await saveU("set", "cash", {value: {amount: a, date: $("#cd").value}, msg: "現金を保存しました"}); };
  $("#fsave").onclick = async () => { const a = +$("#fa").value; if (!a) return ($("#umsg").innerHTML = '<div class="alert bad">金額を入れてください</div>');
    $("#fsave").disabled = true; await saveU("add", "flows", {value: {amount: a, date: $("#fd").value, note: $("#fn").value}, msg: "入出金を追加しました"}); };
  $$("[data-delflow]").forEach(b => b.onclick = async () => { if (confirm("削除しますか？")) { b.disabled = true; await saveU("remove", "flows", {id: b.dataset.delflow, msg: "削除しました"}); } });
}

// ───────────── 配当 ─────────────
function dividends() {
  const ds = [...(U().dividends || [])].sort((a, b) => b.date.localeCompare(a.date)), y = todayJ().slice(0, 4), tr = P().taxRate / 100;
  const yr = ds.filter(d => d.date.startsWith(y)), byY = {}; ds.forEach(d => { byY[d.date.slice(0, 4)] = (byY[d.date.slice(0, 4)] || 0) + d.amount; });
  const pf = portfolio(), est = pf.vs.filter(v => v.q && D.prices?.prices?.[v.l.ticker]?.div_annual).map(v => ({v, a: D.prices.prices[v.l.ticker].div_annual * v.l.shares}));
  const estTot = sum(est, x => x.a), cost = sum(est, x => x.v.cost);
  const opts = uniq([...(D.open || []), ...(D.closed || [])].map(l => l.ticker));
  return `<div class="card hero"><h2>${y}年に受け取った配当（手取り）</h2><div class="big">${yen(sum(yr, d => d.amount))}<span style="font-size:16px"> 円</span></div>
    <div class="kpis" style="margin-top:10px"><div class="kpi"><span>うち NISA（非課税）</span><b>${yen(sum(yr.filter(d => d.account === "nisa"), d => d.amount))}円</b></div>
      <div class="kpi"><span>NISA で浮いた税</span><b>${yen(sum(yr.filter(d => d.account === "nisa"), d => d.amount) * tr)}円</b></div>
      <div class="kpi"><span>保有の年間配当（見込み・税引前）</span><b>${yen(estTot)}円</b></div><div class="kpi"><span>取得額に対する利回り</span><b>${cost ? (estTot / cost * 100).toFixed(2) : "—"}%</b></div></div></div>
  <div class="card"><h2>配当を登録</h2>
    <label>銘柄</label><select id="dt">${opts.map(tk => `<option value="${esc(tk)}">${esc(nameOf(tk))}（${esc(code(tk))}）</option>`).join("")}</select>
    <div class="inrow"><div><label>受け取った額（円・手取り）</label><input id="da" inputmode="numeric"></div><div><label>日付</label><input id="dd" type="date" value="${esc(todayJ())}"></div></div>
    <label>口座</label><div class="seg" id="dacc">${Object.entries(ACC).map(([k, t], i) => `<button data-a="${k}" class="${i === 0 ? "on" : ""}">${t}</button>`).join("")}</div>
    <button class="primary" id="dsave">💴 保存</button><div id="umsg"></div>
    <div class="note">NISA で受け取るには、野村で「株式数比例配分方式」を選んでおく必要があります（銀行振込などだと課税されます）。</div></div>
  ${est.length ? `<div class="card"><h2>保有株の配当の見込み（直近1年の実績から）</h2>${est.map(x => `<div class="row"><span>${esc(x.v.l.name)} ${accBadge(x.v.acc)}</span><span class="num">${yen(x.a)}円 <span class="sub">${divYield(x.v.l.ticker).toFixed(1)}%</span></span></div>`).join("")}</div>` : ""}
  <div class="card"><h2>年ごと</h2>${bars(Object.entries(byY).sort().map(([k, v]) => ({label: k, v})))}</div>
  <div class="card"><h2>履歴</h2>${ds.map(d => `<div class="row"><span>${esc(d.date)} ${esc(d.name || nameOf(d.ticker))} ${accBadge(d.account)}</span><span><b>${yen(d.amount)}円</b> <button class="btn sm" data-deldiv="${esc(d.id)}">削除</button></span></div>`).join("") || '<div class="empty">まだありません</div>'}</div>`;
}
function bindDividends() {
  let acc = "tokutei";
  $$("#dacc button").forEach(b => b.onclick = () => { acc = b.dataset.a; $$("#dacc button").forEach(x => x.classList.toggle("on", x === b)); });
  $("#dsave").onclick = async () => { const a = +$("#da").value, tk = $("#dt").value; if (!(a > 0) || !tk) return ($("#umsg").innerHTML = '<div class="alert bad">銘柄と額を入れてください</div>');
    $("#dsave").disabled = true; await saveU("add", "dividends", {value: {ticker: tk, name: nameOf(tk), amount: a, date: $("#dd").value, account: acc}, msg: "配当を保存しました"}); };
  $$("[data-deldiv]").forEach(b => b.onclick = async () => { if (confirm("削除しますか？")) { b.disabled = true; await saveU("remove", "dividends", {id: b.dataset.deldiv, msg: "削除しました"}); } });
}

// ───────────── 計算機（株数・損益分岐・寄付の調整） ─────────────
function tools() {
  const m = money(), cap = m.total ?? m.pf.value, p = P();
  return `<div class="card"><h2>買ってよい株数 ${qm("stop")}</h2>
    <div class="note" style="margin-top:0">損切りに引っかかったときの損を、資金の一定の割合に抑える株数です（手数料込み）。</div>
    <div class="inrow"><div><label>資金（円）</label><input id="tc" inputmode="numeric" value="${esc(Math.round(cap) || "")}"></div><div><label>1回の損の上限（資金の%）</label><input id="tr" inputmode="decimal" value="${esc(p.riskPct)}"></div></div>
    <div class="inrow"><div><label>買値</label><input id="te" inputmode="decimal"></div><div><label>損切り</label><input id="ts" inputmode="decimal"></div></div>
    <label>利確（任意）</label><input id="tt" inputmode="decimal">
    <div class="preview" id="tout"><span class="sub">買値と損切りを入れてください</span></div></div>
  <div class="card"><h2>損益分岐 ${qm("be")}</h2>
    <div class="inrow"><div><label>買値</label><input id="be1" inputmode="decimal"></div><div><label>株数</label><input id="be2" inputmode="numeric" value="100"></div></div>
    <div class="preview" id="beout"><span class="sub">買値を入れてください</span></div></div>`;
}
function bindTools() {
  const calc = () => {
    const c = +$("#tc").value, r = +$("#tr").value, e = +$("#te").value, s = +$("#ts").value, t = +$("#tt").value;
    if (!(e > 0 && s > 0 && e > s && c > 0 && r > 0)) { $("#tout").innerHTML = '<span class="sub">買値 > 損切り で入れてください</span>'; return; }
    setP({riskPct: r});
    const lim = c * r / 100; let n = roundLot(lim / (e - s));
    while (n > 0 && (e - s) * n + fee(e * n, "tokutei") + fee(s * n, "tokutei") > lim) n = n > 100 ? n - 100 : n - 1;
    const loss = econ({shares: n, buy: e, sell: s}), win = t > e ? econ({shares: n, buy: e, sell: t}) : null;
    $("#tout").innerHTML = `<div class="row"><span>買ってよい株数</span><b class="mid">${num(n)}株</b></div><div class="row"><span>必要な資金</span><b>${yen(e * n + fee(e * n))}円</b></div>
      <div class="row"><span>損切りでの損（手数料込み）</span><b class="down">${pm(loss.pre)}円</b></div>${win ? `<div class="row"><span>利確での益（手数料込み）</span><b class="up">${pm(win.pre)}円</b></div><div class="row"><span>リスクリワード</span><b>${((t - e) / (e - s)).toFixed(2)}</b></div>` : ""}
      ${n === 0 ? '<div class="alert bad" style="margin-bottom:0"><b>0株</b><span>損切りの幅が広すぎるか、上限が小さすぎます</span></div>' : ""}`;
  };
  ["#tc", "#tr", "#te", "#ts", "#tt"].forEach(s => $(s).oninput = calc);
  const be = () => { const p = +$("#be1").value, n = +$("#be2").value; if (!(p > 0 && n > 0)) return;
    $("#beout").innerHTML = Object.keys(ACC).map(a => `<div class="row"><span>${ACC[a]}</span><b>${px(breakEven(p, n, a))}（${pct((breakEven(p, n, a) / p - 1) * 100, 2)}）</b></div>`).join(""); };
  ["#be1", "#be2"].forEach(s => $(s).oninput = be);
}

// ───────────── データ（CSV の取り込み・書き出し） ─────────────
let csvText = null;
function parseCsvLine(line) { const out = []; let cur = "", q = false; for (const ch of line) { if (ch === '"') q = !q; else if (ch === "," && !q) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out.map(s => s.trim()); }
function csvPreview(text) {   // src/positions/import_csv.py と同じ見出しを探す（件数の確認用）
  const C = {date: ["約定日", "約定日付", "国内約定日", "取引日"], code: ["銘柄コード", "コード", "銘柄CD"], side: ["売買区分", "売買", "取引", "取引区分"],
             qty: ["約定数量", "数量", "株数", "数量［株］", "数量[株]"], price: ["約定単価", "単価", "約定価格", "単価［円］", "単価[円]"]};
  const rows = text.split(/\r?\n/).map(parseCsvLine);
  const hi = rows.findIndex(r => Object.values(C).every(c => c.some(x => r.includes(x))));
  if (hi < 0) return {error: "見出しの行（約定日・銘柄コード・売買区分・数量・単価）が見つかりません"};
  const idx = Object.fromEntries(Object.entries(C).map(([k, c]) => [k, rows[hi].findIndex(x => c.includes(x))]));
  const tr = rows.slice(hi + 1).filter(r => r.length > idx.price && /\d/.test(r[idx.date] || "") && /[買売]/.test(r[idx.side] || ""))
    .map(r => ({date: (r[idx.date].match(/(\d{4})[/\-年.](\d{1,2})[/\-月.](\d{1,2})/) || []).slice(1).map((x, i) => i ? x.padStart(2, "0") : x).join("-"), code: r[idx.code].replace(/\D/g, "").slice(0, 4),
                side: r[idx.side].includes("買") ? "buy" : "sell", shares: +r[idx.qty].replace(/[,株]/g, ""), price: +r[idx.price].replace(/[,円]/g, "")}));
  const lines = text.split(/\r?\n/);
  return {header: lines.slice(0, hi + 1), rows: rows.slice(hi + 1), lines: lines.slice(hi + 1), tr,
          dup: tr.filter(t => t.side === "buy" ? [...(D.open || []), ...(D.closed || [])].some(x => code(x.ticker) === t.code && x.buy_date === t.date && +x.buy_price === t.price)
                                              : (D.closed || []).some(x => code(x.ticker) === t.code && x.sell_date === t.date && +x.sell_price === t.price)).length};
}
function data() {
  const pv = csvText ? csvPreview(csvText) : null;
  return `<div class="card"><h2>野村の約定履歴 CSV を取り込む</h2>
    <div class="note" style="margin-top:0">野村のサイトの「取引履歴」などから CSV を保存し、ここで選びます。登録済みの約定は二重に入りません。手数料・預り区分（NISA・特定）の列があれば使います。</div>
    <input type="file" id="cf" accept=".csv,text/csv,text/plain" style="margin-top:10px">
    ${pv?.error ? `<div class="alert bad">${esc(pv.error)}</div>` : pv ? `<div class="preview"><div class="row"><span>約定</span><b>${pv.tr.length}件</b></div><div class="row"><span>うち登録済み（飛ばす）</span><b>${pv.dup}件</b></div>
      <div class="row"><span>新しく登録</span><b class="up">${pv.tr.length - pv.dup}件</b></div>
      <label>この日以降だけ取り込む（任意）</label><input type="date" id="cfrom">
      ${pv.tr.slice(0, 8).map(t => `<div class="sub xs">${esc(t.date)} ${t.side === "buy" ? "買" : "売"} ${esc(t.code)} ${t.shares}株 @${px(t.price)}</div>`).join("")}${pv.tr.length > 8 ? '<div class="sub xs">…</div>' : ""}</div>
      <button class="primary" id="cgo" ${pv.tr.length - pv.dup ? "" : "disabled"}>取り込む</button>` : ""}<div id="cmsg"></div></div>
  <div class="card"><h2>書き出し（CSV）</h2>
    <div class="note" style="margin-top:0">Excel・Numbers で開けます（確定申告の確認や、控えとして）。</div>
    <div class="btns"><button class="btn" data-exp="closed">売買の履歴</button><button class="btn" data-exp="open">保有</button><button class="btn" data-exp="div">配当</button><button class="btn" data-exp="act">資産の推移</button></div></div>`;
}
function bindData() {
  $("#cf").onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    const buf = await f.arrayBuffer();
    try { csvText = new TextDecoder("utf-8", {fatal: true}).decode(buf).replace(/^﻿/, ""); } catch { csvText = new TextDecoder("shift_jis").decode(buf); }
    render();
  };
  const g = $("#cgo");
  if (g) g.onclick = async () => {
    const pv = csvPreview(csvText), from = $("#cfrom").value;
    const keep = pv.lines.filter(l => { const m = l.match(/(\d{4})[/\-年.](\d{1,2})[/\-月.](\d{1,2})/); return m && (!from || `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` >= from); });
    const body = [...pv.header.slice(-1), ...keep].join("\n");
    if (body.length > 60000) return ($("#cmsg").innerHTML = '<div class="alert bad">CSV が大きすぎます。「この日以降だけ」で期間を絞ってください。</div>');
    if (!confirm(`${keep.length}行を取り込みます（登録済みは飛ばします）。よろしいですか？`)) return;
    g.disabled = true;
    try { if (await dispatch("import.yml", {csv: body}, "#cmsg", "CSV を取り込みました") === true) csvText = null; } catch (e) { $("#cmsg").innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; }
    g.disabled = false;
  };
  $$("[data-exp]").forEach(b => b.onclick = () => exportCsv(b.dataset.exp));
}
async function exportCsv(kind) {
  const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  let head, rows;
  if (kind === "closed") {
    head = ["売却日", "買付日", "コード", "銘柄", "口座", "株数", "取得単価", "売却単価", "買い手数料", "売り手数料", "損益（手数料込み）", "税の目安", "判断"];
    rows = (D.closed || []).map(closedView).map(c => [c.sell_date, c.buy_date, code(c.ticker), c.name, ACC[c.acc], c.shares, c.buy_price, c.sell_price, Math.round(c.e.bf), Math.round(c.e.sf), Math.round(c.e.pre), Math.round(c.e.tax), c.origin === "ai" ? "AI どおり" : c.origin === "own" ? "自分の判断" : ""]);
  } else if (kind === "open") {
    head = ["買付日", "コード", "銘柄", "口座", "株数", "取得単価", "買い手数料", "現在値", "評価額", "含み損益（手数料込み）", "id"];
    rows = portfolio().vs.map(v => [v.l.buy_date, code(v.l.ticker), v.l.name, ACC[v.acc], v.l.shares, v.l.buy_price, v.l.buy_fee ?? "", v.q?.price ?? "", v.q ? Math.round(v.value) : "", v.q ? Math.round(v.e.pre) : "", v.l.id]);
  } else if (kind === "div") {
    head = ["日付", "コード", "銘柄", "口座", "受取額"]; rows = (U().dividends || []).map(d => [d.date, code(d.ticker), d.name, ACC[d.account], d.amount]);
  } else {
    head = ["日付", "保有の時価", "取得額", "現金（推定）", "総資産", "実現損益累計", "含み損益", "入出金累計", "TOPIX(1306)"];
    rows = (D.act || []).map(r => [r.date, r.value, r.cost, r.cash ?? "", r.equity ?? "", r.realized, r.unreal, r.flows, r.topix ?? ""]);
  }
  const text = "﻿" + [head, ...rows].map(r => r.map(q).join(",")).join("\r\n");
  const name = `kabu-${kind}-${todayJ()}.csv`, blob = new Blob([text], {type: "text/csv"});
  const f = new File([blob], name, {type: "text/csv"});
  if (navigator.canShare?.({files: [f]})) { try { await navigator.share({files: [f], title: name}); return; } catch (e) { if (e.name === "AbortError") return; } }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ───────────── AI に質問 ─────────────
function ask() {
  const list = lazy("qa", async () => {
    const names = (await safe(() => ls("data/qa"), [])).filter(n => n.endsWith(".json")).slice(-15).reverse();
    return Promise.all(names.map(n => json(`data/qa/${n}`).catch(() => null)));
  });
  const pend = LSJ("asking", null);
  return `<div class="card"><h2>AI に質問</h2><textarea id="aq" rows="4" placeholder="例 伊藤忠はいつ売るのがいい？ ／ 今週の AI の外れ方の傾向は？ ／ NISA に入れるならどの銘柄？"></textarea>
    <button class="primary" id="ago">💬 送る</button><div id="amsg"></div>
    <div class="note">GitHub 上の Claude（今のサブスクの範囲）が、保有・予想・検証・教訓を読んで答えます。答えまで2〜5分。投資の判断はご自身で。</div></div>
  ${pend ? `<div class="alert info"><b>⏳ 回答待ち</b><span>${esc(pend.q.slice(0, 60))}（${esc(pend.at)}）</span></div>` : ""}
  ${list === undefined ? loadingBox : (list || []).filter(Boolean).map(x => `<div class="card"><div class="sub">${esc(x.answered_at || "")}</div><div class="qa-q">Q. ${esc(x.question)}</div>
    ${x.answer ? `<div class="mdv">${md(x.answer)}</div>` : `<div class="alert bad">${esc(x.error || "答えがありません")}</div>`}</div>`).join("") || (list === undefined ? "" : '<div class="empty">まだ質問はありません</div>')}`;
}
function bindAsk() {
  $("#ago").onclick = async () => {
    const q = $("#aq").value.trim(); if (!q) return;
    const id = `q${Date.now()}`;
    $("#ago").disabled = true; LSS("asking", {q, at: hmJ()});
    try { const r = await dispatch("ask.yml", {id, question: q.slice(0, 2000)}, "#amsg", "答えが届きました"); if (r === true) { localStorage.removeItem("asking"); delete LZ.qa; render(); } }
    catch (e) { $("#amsg").innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; localStorage.removeItem("asking"); }
    const b = $("#ago"); if (b) b.disabled = false;
  };
}

// ───────────── 通知の履歴（通知用 Issue のコメント） ─────────────
function notifs() {
  const cs = lazy("notifs", async () => (await (await api("issues/comments?sort=created&direction=desc&per_page=50")).json())
    .filter(c => c.user?.login === "github-actions[bot]"));
  if (cs === undefined) return loadingBox;
  if (cs?.error) return `<div class="alert bad"><b>読めませんでした</b><span>${cs.status === 403 ? "トークンに「Issues: 読み取り」の権限を足してください（GitHub → Settings → Developer settings → Fine-grained tokens → このトークン → Permissions）。" : esc(cs.error)}</span></div>`;
  const clean = s => String(s || "").replace(/^@\S+\s*/, "").replace(/\n?📄 レポート全文:.*$/m, "").replace(/\n?🔧 実行ログ:.*$/m, "").trim();
  return `<div class="card tight"><div class="note" style="margin:0">朝・昼・夕の指示と、場中の見張り・約定の確認のお知らせ（新しい順・最大50件）。iPhone への通知と同じ内容が GitHub にも残ります。</div></div>`
    + (cs || []).map(c => `<div class="card"><div class="sub">${esc(new Date(c.created_at).toLocaleString("ja-JP", {month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit"}))}</div><div class="pre">${esc(clean(c.body))}</div></div>`).join("") || '<div class="empty">まだありません</div>';
}

// ───────────── 仕組みの稼働状況 ─────────────
const WF_NAMES = {"forecast.yml": "朝の予想", "midday.yml": "昼の予想", "verify.yml": "夕方の検証", "watch.yml": "場中の見張り", "improve.yml": "週次の改善",
                  "position.yml": "売買の登録", "prices.yml": "現在値の更新", "appdata.yml": "データの保存", "ask.yml": "AI への質問", "import.yml": "CSV 取り込み", "tests.yml": "テスト", "publish-pwa.yml": "アプリの公開"};
function status_() {
  const r = lazy("runs", async () => {
    const m0 = todayJ().slice(0, 7) + "-01", runs = [];
    for (let p = 1; p <= 5; p++) {
      const j = await (await api(`actions/runs?per_page=100&page=${p}&created=>=${m0}`)).json();
      runs.push(...j.workflow_runs); if (j.workflow_runs.length < 100) break;
    }
    const recent = runs.length ? runs : (await (await api("actions/runs?per_page=50")).json()).workflow_runs;
    return {runs: recent, month: runs};
  });
  if (r === undefined) return loadingBox;
  if (r?.error) return `<div class="alert bad">${esc(r.error)}</div>`;
  const last = {}; r.runs.forEach(x => { const k = x.path.split("/").pop(); if (!last[k]) last[k] = x; });
  const mins = sum(r.month.filter(x => x.run_started_at && x.status === "completed"), x => Math.ceil(Math.max(0, new Date(x.updated_at) - new Date(x.run_started_at)) / 60000));
  const st = x => x.status !== "completed" ? '<span class="badge b-hold">実行中</span>' : x.conclusion === "success" ? '<span class="badge b-buy">成功</span>' : x.conclusion === "skipped" || x.conclusion === "cancelled" ? `<span class="badge">${esc(x.conclusion === "skipped" ? "スキップ" : "取消")}</span>` : '<span class="badge b-sell">失敗</span>';
  const order = Object.keys(WF_NAMES);
  return `<div class="card hero"><h2>今月の GitHub Actions の利用（目安）</h2><div class="big">${mins.toLocaleString()}<span style="font-size:16px"> 分</span></div>
    <div class="gauge"><i style="width:${Math.min(100, mins / 2000 * 100)}%;background:${mins > 1600 ? "#fca5a5" : "#a7f3d0"}"></i></div>
    <div class="note" style="color:rgba(255,255,255,.8)">無料枠は月2,000分（private リポジトリ）。各実行の開始〜終了の時間を1分単位で切り上げた合計で、正確な値は GitHub の Billing で。${r.month.length}回の実行。</div></div>
  <div class="card"><h2>仕組みごとの最後の実行</h2>${Object.entries(last).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([k, x]) => `<a class="row" href="${esc(x.html_url)}" target="_blank" rel="noopener"><span>${esc(WF_NAMES[k] || x.name)}<br><span class="sub xs">${esc(new Date(x.created_at).toLocaleString("ja-JP", {month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit"}))}</span></span>${st(x)}</a>`).join("")}</div>
  <div class="card"><h2>データの新しさ</h2>
    <div class="row"><span>朝の予想</span><b>${esc(D.morning?.date || "—")}</b></div><div class="row"><span>昼の予想</span><b>${esc(D.midday?.date || "—")}</b></div>
    <div class="row"><span>現在値</span><b>${esc(D.prices?.updated_at || "—")}</b></div><div class="row"><span>AI 口座の検証</span><b>${esc(D.perf?.main?.as_of || "—")}</b></div>
    <div class="row"><span>口座の記録</span><b>${esc((D.act || []).at(-1)?.date || "—")}</b></div>
    <div class="row"><span>トークンの期限</span><b class="${P().tokenExp && days(todayJ(), P().tokenExp) <= 14 ? "down" : ""}">${esc(P().tokenExp || "未設定")}</b></div></div>`;
}

// ───────────── 業種の上書き ─────────────
function sectors() {
  const tks = uniq([...(D.open || []).map(l => l.ticker), ...(U().watch || []).map(w => w.ticker), ...(D.morning?.stocks || []).map(s => s.ticker)]);
  const names = uniq([...Object.values(SECTOR), ...Object.values(U().sectors || {})]);
  return `<div class="card"><h2>業種（グラフの分け方）</h2><datalist id="secl">${names.map(n => `<option value="${esc(n)}">`).join("")}</datalist>
    ${tks.map(tk => `<div class="row"><span>${esc(nameOf(tk))}</span><input class="sm" list="secl" data-sec="${esc(tk)}" value="${esc(sectorOf(tk))}" style="max-width:160px"></div>`).join("")}
    <button class="primary" id="secsave">変えたものを保存</button><div id="umsg"></div></div>`;
}
function bindSectors() {
  $("#secsave").onclick = async () => {
    const ch = $$("[data-sec]").filter(i => i.value.trim() && i.value.trim() !== sectorOf(i.dataset.sec));
    if (!ch.length) return toast("変更はありません");
    $("#secsave").disabled = true;
    for (const i of ch) if (await saveU("put", "sectors", {id: i.dataset.sec, value: i.value.trim(), msg: `${nameOf(i.dataset.sec)} を保存`}) !== true) break;
  };
}
// ───────────── メニュー ─────────────
function menu() {
  const T = (g, i, t, s) => `<button class="tile" data-go="${g}">${i}<b>${t}</b><span>${s}</span></button>`;
  return `<h3>お金</h3><div class="menu2">${T("assets", "📈", "資産の推移", "取得・評価・確定損益")}${T("analysis", "📊", "自分の売買の分析", "勝率・損益・税")}${T("cash", "💰", "現金・入出金", "買付余力・総資産")}${T("dividends", "💴", "配当", "受け取り・見込み")}${T("tools", "🧮", "計算機", "株数・損益分岐")}${T("pnlcal", "📆", "損益カレンダー", "日ごとの損益")}</div>
  <h3>銘柄と予定</h3><div class="menu2">${T("watch", "🔔", "ウォッチ・アラート", "指定の値で通知")}${T("events", "📅", "予定", "決算・SQ・日銀")}${T("stocks", "🔍", "銘柄を探す", "30銘柄・ウォッチ")}${T("sectors", "🧩", "業種", "偏りの分け方")}</div>
  <h3>AI</h3><div class="menu2">${T("ai", "🤖", "AI の予想の分析", "買い・売りの当たり外れ")}${T("verify", "🎯", "答え合わせ", "予想と結果")}${T("lessons", "📚", "教訓", "AI が覚えたこと")}${T("improve", "🛠", "改善ログ", "週次で変えたこと")}${T("ask", "💬", "AI に質問", "数分で答えます")}</div>
  <h3>記録と仕組み</h3><div class="menu2">${T("data", "📥", "データ", "CSV 取り込み・書き出し")}${T("notifs", "📬", "通知の履歴", "過去のお知らせ")}${T("status", "🩺", "稼働状況", "実行・無料枠")}${T("glossary", "📖", "用語集", "言葉の意味")}</div>
  <div class="menu2" style="margin-top:12px">${T("settings", "⚙️", "設定", "手数料・通知・表示")}${T("guide", "👋", "使い方", "はじめの案内")}</div>`;
}
const glossary = () => `<div class="card">${Object.values(TERMS).map(([t, d]) => `<div class="row" style="display:block"><b>${esc(t)}</b><div class="sub">${esc(d)}</div></div>`).join("")}</div>`;

// ───────────── 設定 ─────────────
function settings() {
  const c = cfg(), p = P(), n = U().notify || {}, NT = [["orders", "朝・昼の注文"], ["near", "損切り・利確への接近"], ["move", "急な値動き"], ["alerts", "自分の価格アラート"], ["fills", "約定の確認（引け後）"], ["verify", "夕方の検証"]];
  return `<div class="card"><h2>GitHub</h2><label>リポジトリ（owner/name）</label><input id="sr" value="${esc(c.repo)}" placeholder="（未入力）owner/リポジトリ名 の形で入力" autocapitalize="off" autocorrect="off">
  <label>トークン（Fine-grained PAT）</label><input id="st" type="password" value="${esc(c.token)}" autocomplete="off" placeholder="（未入力）github_pat_… を貼り付け">
  <label>トークンの有効期限</label><input id="sx" type="date" value="${esc(p.tokenExp)}">
  <div class="note">トークンはこの端末の中にだけ保存され、GitHub 以外には送られません。権限は「このリポジトリのみ」＋ Contents: 読み取り ＋ Actions: 読み書き（通知の履歴を見るなら Issues: 読み取り も）。期限の2週間前から注文タブで知らせます。</div></div>
  <div class="card"><h2>手数料（野村證券）</h2>
    <div class="seg" id="fp"><button data-p="online" class="${p.feePlan === "online" ? "on" : ""}">オンライン専用支店</button><button data-p="custom" class="${p.feePlan === "custom" ? "on" : ""}">料率を指定</button></div>
    <div id="fpo" ${p.feePlan === "online" ? "" : "hidden"} class="note">野村ネット＆コール・ほっとダイレクトのオンライン注文（税込）: 10万円まで152円 ／ 30万円まで330円 ／ 50万円まで524円 ／ 100万円まで1,048円 ／ 200万円まで2,095円 ／ 300万円まで3,143円 ／ それ以上は約0.105%。<br>表が違う場合は「料率を指定」に。取引報告書の実際の手数料を登録時に入れると、そちらを優先します。</div>
    <div id="fpc" ${p.feePlan === "custom" ? "" : "hidden"}><div class="inrow"><div><label>料率（%・税込）</label><input id="frate" inputmode="decimal" value="${esc(p.feeRate)}"></div><div><label>最低手数料（円）</label><input id="fmin" inputmode="numeric" value="${esc(p.feeMin)}"></div></div></div>
    <label class="chk"><input type="checkbox" id="nfree" ${p.nisaFree ? "checked" : ""}>NISA 口座の売買手数料は無料として計算</label>
    <div class="note">野村の NISA の国内株の手数料は、契約内容で変わります。分からなければ外したまま（手数料あり）が安全です。</div></div>
  <div class="card"><h2>運用資金・税・NISA</h2>
    <label>運用資金（円）</label><input id="cap" inputmode="numeric" value="${esc(p.capital)}"><div class="note" style="margin-top:4px">円グラフ（資産の内訳）と総資産の目安に使います。現金を登録すれば、グラフは実際の残高になります。</div>
    <label>税率（%）</label><input id="tax" inputmode="decimal" value="${esc(p.taxRate)}">
    <label class="chk"><input type="checkbox" id="nfirst" ${p.nisaFirst ? "checked" : ""}>買い注文で口座（NISA・特定）を提案する</label>
    <div class="inrow"><div><label>今年アプリ外で使った成長投資枠（円）</label><input id="nout" inputmode="numeric" value="${esc(p.nisaUsedOutside)}"></div>
      <div><label>アプリ外の NISA 保有の簿価（円）</label><input id="nlife" inputmode="numeric" value="${esc(p.nisaLifeOutside)}"></div></div></div>
  <div class="card"><h2>表示</h2>
    <label>文字の大きさ</label><div class="seg" id="fs">${[["s", "小"], ["m", "標準"], ["l", "大"]].map(([k, t]) => `<button data-v="${k}" class="${p.size === k ? "on" : ""}">${t}</button>`).join("")}</div>
    <label class="chk"><input type="checkbox" id="cmp" ${p.compact ? "checked" : ""}>コンパクト表示（一覧に多く出す）</label>
    <label class="chk"><input type="checkbox" id="hid" ${p.hide ? "checked" : ""}>金額を隠す（右上の 👁 でも切り替え）</label>
    <label>損切り・利確に「接近」とみなす幅（%）</label><input id="near" inputmode="decimal" value="${esc(p.nearPct)}"></div>
  <button class="primary" id="sv">保存</button>
  <h3>サーバーに保存する設定</h3>
  <div class="card"><h2>通知</h2><div id="pushbox">${pushBox()}</div><div id="pushmsg"></div></div>
  <div class="card"><h2>通知の種類と静かな時間帯</h2>
    ${NT.map(([k, t]) => `<label class="chk"><input type="checkbox" data-nt="${k}" ${n[k] !== false ? "checked" : ""}>${t}</label>`).join("")}
    <div class="inrow"><div><label>静かな時間帯（から）</label><input id="qf" type="time" value="${esc(n.quiet_from || "")}"></div><div><label>（まで）</label><input id="qt" type="time" value="${esc(n.quiet_to || "")}"></div></div>
    <div class="note">静かな時間帯は音を出さずに届きます。失敗のお知らせはいつも届きます。通知をタップすると、このアプリの該当画面が開きます。</div>
    <button class="btn" id="nsave" style="width:100%;margin-top:10px">通知の設定を保存</button></div>
  <div class="card"><h2>月の損失の上限</h2><label>今月の実現損失がこの額を超えたら、新しい買いを休むよう警告（円・0 で無し）</label>
    <input id="ll" inputmode="numeric" value="${esc(U().loss_limit || "")}" placeholder="例 30000"><button class="btn" id="llsave" style="width:100%;margin-top:10px">保存</button></div>
  <div class="card"><h2>その他</h2><button class="btn" id="clr">表示用のキャッシュを消す</button><div class="note">アプリの版: v4.9（2026-12）</div></div>`;
}
function bindSettings() {
  drawPush(); readPush().catch(() => {});
  let plan = P().feePlan, size = P().size;
  $$("#fp button").forEach(b => b.onclick = () => { plan = b.dataset.p; $$("#fp button").forEach(x => x.classList.toggle("on", x === b)); $("#fpo").hidden = plan !== "online"; $("#fpc").hidden = plan !== "custom"; });
  $$("#fs button").forEach(b => b.onclick = () => { size = b.dataset.v; $$("#fs button").forEach(x => x.classList.toggle("on", x === b)); });
  $("#clr").onclick = () => { localStorage.removeItem("cache"); toast("消しました"); };
  $("#sv").onclick = () => {
    const repo = $("#sr").value.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, ""), token = $("#st").value.trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return status("リポジトリは owner/name の形で入力してください（例 yoshikidon/○○○）", true);
    if (!token) return status("トークンを入力してください", true);
    const nm = (id, d) => { const v = parseFloat($(id).value); return isFinite(v) && v >= 0 ? v : d; };
    setP({feePlan: plan, feeRate: nm("#frate", 1.1), feeMin: nm("#fmin", 550), nisaFree: $("#nfree").checked, taxRate: nm("#tax", 20.315),
      nisaFirst: $("#nfirst").checked, nisaUsedOutside: nm("#nout", 0), nisaLifeOutside: nm("#nlife", 0), nearPct: nm("#near", 2), capital: nm("#cap", 3000000),
      size, compact: $("#cmp").checked, hide: $("#hid").checked, tokenExp: $("#sx").value});
    const changed = repo !== cfg().repo || token !== cfg().token;
    localStorage.setItem("repo", repo); localStorage.setItem("token", token); toast("保存しました");
    go("orders"); if (changed || !D.at) load();
  };
  $("#nsave").onclick = () => saveU("set", "notify", {value: {...Object.fromEntries($$("[data-nt]").map(c => [c.dataset.nt, c.checked])), quiet_from: $("#qf").value, quiet_to: $("#qt").value}, msg: "通知の設定を保存しました"});
  $("#llsave").onclick = () => saveU("set", "loss_limit", {value: +$("#ll").value || 0, msg: "損失の上限を保存しました"});
}

// ───────────── はじめの案内 ─────────────
const GUIDE = [["👋", "株AI へようこそ", "毎朝 AI が30銘柄を調べて「買う・売る・何もしない」を決めます。あなたは注文を入れて、約定したらここに登録（買わなかったら「見送り」）するだけ。"],
  ["📋", "注文タブ", "開くと最初に出る画面。今日やること・お知らせ・注文が並びます。朝 7:30・昼 11:40 に注文が届きます（設定で通知をオンに）。注文ごとに「約定した（登録）」か「自分の判断で見送り」を押します。"],
  ["✅", "約定したら登録", "引け後、値動きから「約定したはず」を自動で判定して知らせます。登録が無いと、翌朝の AI が間違った保有を前提にしてしまいます。"],
  ["💼", "保有・資産・分析", "手数料（野村の表）込みの損益、NISA 枠、税、業種の偏りが見られます。分析は2つ: 実際に売買した「自分の売買」と、AI の買い・売りを全部数えた「AI の予想」。"],
  ["☰", "メニュー", "右上の ☰ から、現金・配当・ウォッチとアラート・答え合わせ・AI に質問・CSV 取り込み・稼働状況など。「?」をタップすると言葉の説明。"]];
let gi = 0;
function guide() {
  const [i, t, d] = GUIDE[gi];
  return `<div class="card guide"><div class="gicon">${i}</div><h3>${esc(t)}</h3><p>${esc(d)}</p>
    <div class="dots">${GUIDE.map((_, k) => `<i class="${k === gi ? "on" : ""}"></i>`).join("")}</div>
    <div class="btns">${gi ? '<button class="btn" id="gprev">戻る</button>' : ""}<button class="btn pri" id="gnext">${gi < GUIDE.length - 1 ? "次へ" : "はじめる"}</button></div></div>`;
}
function bindGuide() {
  $("#gnext").onclick = () => { if (gi < GUIDE.length - 1) { gi++; render(); } else { gi = 0; setP({onboarded: true}); go(cfg().token ? "orders" : "settings"); } };
  const pv = $("#gprev"); if (pv) pv.onclick = () => { gi--; render(); };
}

// ───────────── 画面の切り替え ─────────────
const TITLES = {orders: "注文", holdings: "保有", analysis: "資産・分析", ai: "資産・分析", stocks: "銘柄", stock: "銘柄", register: "売買の登録", settings: "設定", menu: "メニュー",
  cash: "現金・入出金", dividends: "配当", tools: "計算機", pnlcal: "損益カレンダー", watch: "ウォッチ・アラート", events: "予定", sectors: "業種", verify: "答え合わせ",
  lessons: "教訓", improve: "改善ログ", ask: "AI に質問", data: "データ", notifs: "通知の履歴", status: "稼働状況", glossary: "用語集", guide: "使い方", assets: "資産・分析", trend: "銘柄の推移"};
const VIEWS = {orders, holdings, analysis, ai, stocks, stock, register, settings, menu, cash, dividends, tools, pnlcal, watch, events, sectors, verify, lessons, improve, ask, data,
  notifs, status: status_, glossary, guide, assets, trend};
const BIND = {assets: bindCharts, trend: bindCharts, ai: bindAi, orders: bindOrders, holdings: bindHoldings, analysis: () => { bindAnalysis(); bindCharts(); }, stocks: bindStocks, stock: () => { bindStock(); bindCharts(); },
  register: bindRegister, settings: bindSettings, cash: bindCash, dividends: bindDividends, tools: bindTools, pnlcal: bindPnlcal, watch: bindWatch, lessons: bindLessons, ask: bindAsk,
  data: bindData, sectors: bindSectors, guide: bindGuide};
const ROOT = ["orders", "holdings", "assets", "analysis", "ai", "stocks"];
let stack = [];
function go(t, s, {replace = false} = {}) {
  if (!VIEWS[t]) t = "orders";
  if (ROOT.includes(t)) stack = [];
  else if (!replace && !(tab === t && sub === (s ?? null))) stack.push([tab, sub]);
  tab = t; sub = s ?? null; render(); window.scrollTo(0, 0);
  const h = `#${t}${sub ? "/" + encodeURIComponent(sub) : ""}`;
  if (location.hash !== h) history.replaceState(null, "", h);
}
function back() { const [t, s] = stack.pop() || ["orders", null]; tab = t; sub = s; render(); window.scrollTo(0, 0); history.replaceState(null, "", `#${t}${s ? "/" + encodeURIComponent(s) : ""}`); }
function render() {
  chartN = 0; for (const k in CH) delete CH[k];
  $("#title").textContent = tab === "stock" ? (nameOf(sub) || "銘柄") : tab === "trend" ? `${nameOf(sub)} の推移` : TITLES[tab];
  $("#back").hidden = ROOT.includes(tab);
  $("#fab").hidden = !["orders", "holdings"].includes(tab);
  const rootOf = (t => ["analysis", "ai"].includes(t) ? "assets" : t)(ROOT.includes(tab) ? tab : (stack.find(([t]) => ROOT.includes(t)) || [""])[0]);
  $$("nav button").forEach(b => b.classList.toggle("on", b.dataset.tab === rootOf));
  const os = allOrders().filter(o => ostOf(o) !== "filled" && !dropped(o)), bd = $("#badge"); bd.hidden = !os.length; bd.textContent = os.length;
  $("#eye").classList.toggle("on", P().hide);
  const bad = $("#status").className === "err" ? `<div class="alert bad">${esc($("#status").textContent)}</div>` : "";
  try { $("#view").innerHTML = (["settings", "guide"].includes(tab) ? "" : bad) + VIEWS[tab](); }
  catch (e) { console.error(e); $("#view").innerHTML = `<div class="alert bad">表示でエラー: ${esc(e.message)}</div>`; }
  try { BIND[tab]?.(); } catch (e) { console.error(e); }
  $$("[data-stock]").forEach(x => x.onclick = ev => { ev.stopPropagation(); go("stock", x.dataset.stock); });
  $$("[data-go]").forEach(x => x.onclick = ev => { ev.stopPropagation(); go(x.dataset.go); });
  $$("[data-trend]").forEach(x => x.onclick = ev => { ev.stopPropagation(); go("trend", x.dataset.trend); });
  $$("[data-chk]").forEach(b => b.onclick = ev => { ev.stopPropagation(); const k = `chk:${todayJ()}`, m = LSJ(k, {}); m[b.dataset.chk] = !m[b.dataset.chk]; LSS(k, m); render(); });
  $$("[data-flush]").forEach(b => b.onclick = () => flushQueue());
  updateQueueBadge();
}
function applyLook() {
  const p = P(); document.body.classList.toggle("compact", !!p.compact);
  document.body.classList.remove("fs-s", "fs-m", "fs-l"); document.body.classList.add(`fs-${p.size}`);
}
function routeFromHash() {
  const [t, s] = location.hash.slice(1).split("/");
  if (t && VIEWS[t]) { go(t, s ? decodeURIComponent(s) : null, {replace: true}); return true; }
  return false;
}

$$("nav button").forEach(b => b.onclick = () => go(b.dataset.tab));
$("#reload").onclick = load;
$("#menu").onclick = () => go("menu");
$("#back").onclick = back;
$("#eye").onclick = () => { setP({hide: !P().hide}); render(); };
$("#fab").onclick = () => { reg = {side: "buy", origin: "own"}; go("register"); };
addEventListener("hashchange", routeFromHash);
document.addEventListener("visibilitychange", () => { if (!document.hidden && cfg().token && (!D.at || Date.now() - new Date(D.at) > 120000)) load(); });
// 引っぱって更新・左右のスワイプでタブ移動・左端からのスワイプで戻る
let t0 = null;
addEventListener("touchstart", e => { const p = e.touches[0]; t0 = {x: p.clientX, y: p.clientY, top: scrollY <= 0, el: e.target}; }, {passive: true});
addEventListener("touchmove", e => {
  if (!t0?.top) return; const d = e.touches[0].clientY - t0.y;
  if (Math.abs(e.touches[0].clientX - t0.x) > Math.abs(d)) return;
  $("#ptr").style.height = d > 10 ? `${Math.min(40, d / 3)}px` : 0; $("#ptr").textContent = d > 110 ? "↻ 離して更新" : "↓ 引っぱって更新";
}, {passive: true});
addEventListener("touchend", e => {
  if (!t0) return;
  const p = e.changedTouches[0], dx = p.clientX - t0.x, dy = p.clientY - t0.y, el = t0.el, start = t0; t0 = null;
  $("#ptr").style.height = 0;
  if (start.top && dy > 110 && Math.abs(dx) < 60 && !el.closest?.("svg.chart")) { load(); return; }
  if (Math.abs(dx) < 80 || Math.abs(dy) > 50 || el.closest?.("svg.chart,input,textarea,select,.seg,.chips,.cal,#sheet")) return;
  if (!ROOT.includes(tab)) { if (dx > 0 && start.x < 40) back(); return; }
  const i = ROOT.indexOf(tab) + (dx < 0 ? 1 : -1);
  if (i >= 0 && i < ROOT.length) go(ROOT[i]);
});
// アプリの新しい版: 開き直したとき（前面に戻ったとき）に確かめ、入れ替わったら自動で読み直す
if ("serviceWorker" in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register("sw.js", {updateViaCache: "none"}).then(r => {
    document.addEventListener("visibilitychange", () => { if (!document.hidden) r.update().catch(() => {}); });
  }).catch(() => {});
  navigator.serviceWorker.addEventListener("message", e => { if (/^#[\w/-]+$/.test(e.data?.go || "")) { location.hash = e.data.go; if (cfg().token) load(); } });   // 通知を押した
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (had && !reloaded) { reloaded = true; toast("新しい版にしました"); setTimeout(() => location.reload(), 600); } });
}
applyLook();
if (!P().onboarded) { tab = "guide"; render(); }
else if (!cfg().token || !cfg().repo) { tab = "settings"; render(); status("はじめに設定でリポジトリ名とトークンを入れてください"); }
else {
  try { D = JSON.parse(localStorage.getItem("cache")) || {}; D.open ||= []; D.closed ||= []; } catch {}
  if (!routeFromHash()) { if (D.at) render(); else $("#view").innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>'; }
  load();
}

// 拡大禁止（ピンチ・ダブルタップ）
["gesturestart","gesturechange","gestureend"].forEach(t => document.addEventListener(t, e => e.preventDefault()));
let _lt = 0; document.addEventListener("touchend", e => { const n = Date.now(); if (n - _lt < 350) e.preventDefault(); _lt = n; }, {passive: false});
