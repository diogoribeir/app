/* ============================================================
   Nossa Mesa — restaurantes do Di & Tati
   Notas de 0 a 5 em 3 critérios (Sabor, Preço, Serviço) com pesos
   ajustáveis (padrão 5 · 3 · 2 = 50% · 30% · 20%). Cada VISITA guarda a
   experiência da vez, com as notas de cada um; a nota de um restaurante
   junta todas as visitas (média simples ou recentes pesando mais).
   Ranking do casal (média das notas dos dois) e individual.

   Sincronização: Firebase Realtime Database via REST (Receita 1), nó
   planos/culinaria-dt2026. Uma chave por restaurante e por visita; a
   edição de uma visita grava só os campos que mudaram (PATCH), então os
   dois podem dar nota na mesma visita ao mesmo tempo sem um apagar o do
   outro. localStorage = cópia offline + fila de envio (outbox).
   ============================================================ */
"use strict";

const SYNC_URL = "https://apps-4b887-default-rtdb.firebaseio.com/planos/culinaria-dt2026";
const LS_STATE = "culinaria:state";
const LS_OUTBOX = "culinaria:outbox";
const LS_TEMA = "culinaria:tema";
const LS_QUEM = "culinaria:quem";
const POLL_MS = 8000;

const PESSOAS = ["di", "tati"];
const CRITERIOS = [
  { k: "sabor", nome: "Sabor", dica: "A comida em si: tempero, ponto, ingredientes." },
  { k: "preco", nome: "Preço", dica: "5 = vale cada real · 0 = caro pelo que entrega." },
  { k: "servico", nome: "Serviço", dica: "Atendimento, espera e cuidado. Toque de novo para tirar (ex.: delivery)." },
];
const PESOS_PADRAO = { sabor: 5, preco: 3, servico: 2 };
const PESO_MAX = 10;
const DECAIMENTO = 0.7; // "recentes pesam mais": cada visita mais antiga vale 70% da seguinte
const COZINHAS = [
  "Brasileira", "Italiana", "Pizzaria", "Japonesa", "Hamburgueria", "Árabe", "Francesa", "Portuguesa",
  "Espanhola", "Mexicana", "Peruana", "Chinesa", "Tailandesa", "Coreana", "Indiana", "Churrascaria",
  "Frutos do mar", "Vegetariana", "Contemporânea", "Bistrô", "Cafeteria", "Padaria", "Doceria",
  "Sorveteria", "Bar", "Boteco", "Self-service",
];
const ORDENS = {
  nota: "Nota geral",
  sabor: "Sabor",
  preco: "Preço",
  servico: "Serviço",
  visitas: "Mais visitados",
  recente: "Visita mais recente",
};
const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/* ---------- estado ---------- */
let S = { restaurantes: {}, visitas: {}, config: null };
let lastAt = null;        // último _at visto ou gravado por este aparelho
let localRev = 0;         // muda a cada edição local (descarta download que chegou no meio)
let cloudOk = null;       // null = ainda não sabe
const ui = { tab: "ranking", quem: "casal", busca: "", cozinha: "", reserva: "", ordem: "nota", filtros: false };
let sheetCtx = null;      // painel aberto: {t:"rest",rid} | {t:"visita"} | {t:"restForm"}
let F = null;             // rascunho do formulário de visita
let R = null;             // rascunho do formulário de restaurante

/* ---------- utilidades ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
function ymd(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function fmtNota(n) {
  return typeof n === "number" && isFinite(n)
    ? n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    : "–";
}
function fmtReal(n) {
  const cent = Math.round(n * 100) % 100 !== 0;
  return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: cent ? 2 : 0, maximumFractionDigits: cent ? 2 : 0 });
}
function fmtData(s, comAno) {
  if (!s) return "";
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const ano = comAno || y !== new Date().getFullYear() ? " " + y : "";
  return DIAS[dt.getDay()] + ", " + d + " " + MESES[m - 1] + ano;
}
function parseReal(s) {
  if (s == null || s === "") return null;
  let t = String(s).replace(/[^\d.,-]/g, "");
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  const n = Number(t);
  return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}
function safeUrl(u) {
  if (!u) return null;
  let s = String(u).trim();
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  try {
    const x = new URL(s);
    return (x.protocol === "https:" || x.protocol === "http:") && x.hostname.includes(".") ? x.href : null;
  } catch (e) { return null; }
}
/* JSON com chaves ordenadas: compara objetos vindos da nuvem (ordem pode mudar) */
function canon(x) {
  if (Array.isArray(x)) return "[" + x.map(canon).join(",") + "]";
  if (x && typeof x === "object") return "{" + Object.keys(x).sort().map((k) => JSON.stringify(k) + ":" + canon(x[k])).join(",") + "}";
  return JSON.stringify(x === undefined ? null : x);
}
const igual = (a, b) => canon(a) === canon(b);
/* tira campos vazios (o Firebase não guarda null/"" mesmo) */
function limpa(o) {
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (v == null || v === "") continue;
    if (typeof v === "object" && !Array.isArray(v)) {
      const sub = limpa(v);
      if (Object.keys(sub).length) out[k] = sub;
    } else out[k] = v;
  }
  return out;
}
const notaOuSem = (n) => (typeof n === "number" && isFinite(n) ? fmtNota(n) : "sem nota");
const nomeDe = (p) => (S.config && S.config.nomes && S.config.nomes[p]) || (p === "di" ? "Di" : "Tati");
function tier(n) {
  if (typeof n !== "number") return "t0";
  return n >= 4.5 ? "t1" : n >= 3.5 ? "t2" : n >= 2.5 ? "t3" : "t4";
}

/* ============================================================
   Camada de rede (RTDB REST) + fila offline
   ============================================================ */
function url(path) { return SYNC_URL + (path ? "/" + path : "") + ".json"; }
async function api(method, path, body) {
  const opt = { method, cache: "no-store" };
  if (body !== undefined) opt.body = JSON.stringify(body);
  const r = await fetch(url(path), opt);
  if (!r.ok) throw new Error("HTTP " + r.status);
  return method === "GET" ? r.json() : true;
}
function getOutbox() { try { return JSON.parse(localStorage.getItem(LS_OUTBOX) || "[]"); } catch (e) { return []; } }
function setOutbox(q) { try { localStorage.setItem(LS_OUTBOX, JSON.stringify(q)); } catch (e) {} }
function saveLocal() {
  try { localStorage.setItem(LS_STATE, JSON.stringify({ S, lastAt })); } catch (e) {}
}
function loadLocal() {
  try {
    const raw = localStorage.getItem(LS_STATE);
    if (raw) { const o = JSON.parse(raw); if (o && o.S) { S = o.S; lastAt = o.lastAt ?? null; } }
  } catch (e) {}
}

/* aplica uma operação (PUT/PATCH/DELETE) numa árvore local igual à da nuvem */
function setPath(root, segs, val) {
  let o = root;
  for (let i = 0; i < segs.length - 1; i++) {
    if (!o[segs[i]] || typeof o[segs[i]] !== "object") o[segs[i]] = {};
    o = o[segs[i]];
  }
  const k = segs[segs.length - 1];
  if (val == null) delete o[k]; else o[k] = clone(val);
}
function applyOp(root, op) {
  const segs = op.p.split("/");
  if (op.m === "DELETE") setPath(root, segs, null);
  else if (op.m === "PUT") setPath(root, segs, op.b);
  else if (op.m === "PATCH") for (const [k, v] of Object.entries(op.b)) setPath(root, segs.concat(k.split("/")), v);
}

/* toda edição passa por aqui: muda local, guarda na fila e envia */
function mutate(ops) {
  if (!Array.isArray(ops)) ops = [ops];
  ops.forEach((op) => applyOp(S, op));
  normalize();
  localRev++;
  setOutbox(getOutbox().concat(ops));
  saveLocal();
  render();
  flush();
}

let flushing = false, flushAgain = false;
async function flush() {
  if (flushing) { flushAgain = true; return; }
  flushing = true;
  let enviados = 0;
  try {
    for (;;) {
      const q = getOutbox();
      if (!q.length) break;
      try { await api(q[0].m, q[0].p, q[0].b); }
      catch (e) { cloudOk = false; break; }
      const q2 = getOutbox(); q2.shift(); setOutbox(q2);
      enviados++;
    }
    if (enviados) {
      // carimbo _at: avisa o outro celular. Se já havia carimbo de outra pessoa
      // que este aparelho ainda não viu, baixa tudo depois de carimbar.
      let atual;
      try { atual = await api("GET", "_at"); } catch (e) {}
      const stamp = Date.now();
      try { await api("PUT", "_at", stamp); cloudOk = true; } catch (e) {}
      const precisaBaixar = atual !== undefined && atual !== lastAt;
      lastAt = stamp; saveLocal();
      if (precisaBaixar) pull();
    }
  } finally {
    flushing = false;
    syncTag();
    if (flushAgain) { flushAgain = false; flush(); }
  }
}

let pulling = null;
function pull() {
  if (pulling) return pulling;
  pulling = (async () => {
    for (let tent = 0; tent < 3; tent++) {
      const rev = localRev;
      let data;
      try { data = await api("GET", ""); }
      catch (e) { cloudOk = false; syncTag(); return false; }
      if (rev !== localRev) continue; // editaram enquanto baixava: baixa de novo
      data = data && typeof data === "object" ? data : {};
      const novo = { restaurantes: data.restaurantes || {}, visitas: data.visitas || {}, config: data.config || null };
      getOutbox().forEach((op) => applyOp(novo, op)); // o que ainda não subiu continua valendo
      const semConfig = !data.config && !getOutbox().some((op) => op.p.startsWith("config"));
      S = novo;
      normalize();
      lastAt = data._at ?? null;
      cloudOk = true;
      saveLocal();
      render();
      if (semConfig) mutate({ m: "PUT", p: "config", b: S.config }); // 1ª vez: grava a régua padrão
      return true;
    }
    return false;
  })();
  return pulling.finally(() => { pulling = null; syncTag(); });
}

async function syncCheck() {
  if (flushing || pulling) return;
  if (getOutbox().length) await flush();
  try {
    const at = await api("GET", "_at");
    cloudOk = true;
    if (at !== lastAt) await pull();
  } catch (e) { cloudOk = false; }
  syncTag();
}

function syncTag() {
  const el = $("#syncTag");
  if (!el) return;
  const pend = getOutbox().length;
  let txt, off = false;
  if (pend && cloudOk === false) { txt = "offline · " + pend + (pend === 1 ? " alteração" : " alterações") + " para enviar"; off = true; }
  else if (pend) txt = "enviando…";
  else if (cloudOk === false) { txt = "offline · usando a cópia do aparelho"; off = true; }
  else if (cloudOk === null) txt = "carregando…";
  else txt = nomeDe("di") + " & " + nomeDe("tati") + " · sincronizado";
  el.textContent = txt;
  el.classList.toggle("off", off);
}

/* garante que nada quebre por dado faltando ou estranho */
function normalize() {
  if (!S || typeof S !== "object") S = {};
  if (!S.restaurantes || typeof S.restaurantes !== "object") S.restaurantes = {};
  if (!S.visitas || typeof S.visitas !== "object") S.visitas = {};
  for (const [id, r] of Object.entries(S.restaurantes)) {
    if (!r || typeof r !== "object" || !r.nome) delete S.restaurantes[id]; else r.id = id;
  }
  for (const [id, v] of Object.entries(S.visitas)) {
    if (!v || typeof v !== "object" || !v.rid) delete S.visitas[id]; else v.id = id;
  }
  const c = S.config && typeof S.config === "object" ? S.config : {};
  const p = Object.assign({}, PESOS_PADRAO, c.pesos || {});
  let soma = 0;
  for (const cr of CRITERIOS) {
    let v = Math.round(Number(p[cr.k]));
    if (!isFinite(v) || v < 0) v = PESOS_PADRAO[cr.k];
    p[cr.k] = Math.min(PESO_MAX, v);
    soma += p[cr.k];
  }
  c.pesos = soma > 0 ? p : Object.assign({}, PESOS_PADRAO);
  c.nomes = Object.assign({ di: "Di", tati: "Tati" }, c.nomes || {});
  c.recentes = !!c.recentes;
  S.config = c;
}

/* ============================================================
   Contas (régua)
   ============================================================ */
function pesoTotal() { return CRITERIOS.reduce((a, c) => a + S.config.pesos[c.k], 0); }
function pct(k) { const t = pesoTotal(); return t ? Math.round((S.config.pesos[k] / t) * 100) : 0; }
/* nota ponderada de um conjunto {sabor, preco, servico}; critério sem nota fica fora da conta */
function notaPonderada(o) {
  if (!o) return null;
  let s = 0, w = 0;
  for (const c of CRITERIOS) {
    const v = o[c.k], p = S.config.pesos[c.k];
    if (typeof v === "number" && p > 0) { s += v * p; w += p; }
  }
  return w ? s / w : null;
}
const temNota = (o) => !!o && CRITERIOS.some((c) => typeof o[c.k] === "number");
const porDataDesc = (a, b) => (b.data || "").localeCompare(a.data || "") || (b.criado || 0) - (a.criado || 0);
function visitasDo(rid) { return Object.values(S.visitas).filter((v) => v.rid === rid).sort(porDataDesc); }
const foi = (v, p) => !v.quem || v.quem[p] !== false;

function resumoPessoa(p, vs) {
  const minhas = vs.filter((v) => foi(v, p) && v.notas && temNota(v.notas[p]));
  if (!minhas.length) return null;
  const crit = {};
  for (const c of CRITERIOS) {
    let s = 0, w = 0;
    minhas.forEach((v, i) => {
      const x = v.notas[p][c.k];
      if (typeof x !== "number") return;
      const peso = S.config.recentes ? Math.pow(DECAIMENTO, i) : 1;
      s += x * peso; w += peso;
    });
    crit[c.k] = w ? s / w : null;
  }
  return { n: minhas.length, crit, nota: notaPonderada(crit) };
}
/* casal = média das notas dos dois (se só um deu nota, vale a dele/dela, com aviso) */
function resumoCasal(vs) {
  const por = {};
  PESSOAS.forEach((p) => { por[p] = resumoPessoa(p, vs); });
  const ps = PESSOAS.filter((p) => por[p] && por[p].nota != null);
  if (!ps.length) return null;
  const crit = {};
  for (const c of CRITERIOS) {
    const xs = ps.map((p) => por[p].crit[c.k]).filter((x) => x != null);
    crit[c.k] = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  }
  const n = vs.filter((v) => v.notas && PESSOAS.some((p) => temNota(v.notas[p]))).length;
  return { n, crit, nota: ps.reduce((a, p) => a + por[p].nota, 0) / ps.length, so: ps.length === 1 ? ps[0] : null, por };
}
function resumo(quem, vs) { return quem === "casal" ? resumoCasal(vs) : resumoPessoa(quem, vs); }
/* nota de uma visita: por pessoa e do casal */
function notaVisita(v, p) { return foi(v, p) && v.notas ? notaPonderada(v.notas[p]) : null; }
function notaVisitaCasal(v) {
  const xs = PESSOAS.map((p) => notaVisita(v, p)).filter((x) => x != null);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}
/* outros lugares em que a pessoa deu a mesma nota nesse critério (calibra a régua) */
function mesmaNota(p, k, val, excetoRid) {
  const vistos = new Set(), out = [];
  Object.values(S.visitas).sort(porDataDesc).forEach((v) => {
    if (v.rid === excetoRid || vistos.has(v.rid) || !v.notas || !v.notas[p] || v.notas[p][k] !== val) return;
    const r = S.restaurantes[v.rid];
    if (r) { vistos.add(v.rid); out.push(r.nome); }
  });
  return out;
}

/* ============================================================
   Render
   ============================================================ */
function render() {
  syncTag();
  if (ui.tab === "ranking") renderRanking();
  else if (ui.tab === "diario") renderDiario();
  else if (ui.tab === "quero") renderQuero();
  else if (ui.tab === "ajustes") renderAjustes();
  renderCozList();
  if (sheetCtx && sheetCtx.t === "rest") renderDetalhe(); // detalhe acompanha a nuvem; formulários não
}

const icon = (id, cls) => `<svg class="ic${cls ? " " + cls : ""}" aria-hidden="true"><use href="#${id}"/></svg>`;
function metaRest(r) { return [r.cozinha, r.bairro].filter(Boolean).join(" · "); }
function vazio(titulo, texto, botoes) {
  return `<div class="empty"><p class="big">${titulo}</p><p>${texto}</p>${botoes || ""}</div>`;
}

/* ---------- ranking ---------- */
function renderQuemSeg() {
  const opts = [["casal", "Casal"], ["di", nomeDe("di")], ["tati", nomeDe("tati")]];
  $("#quemSeg").innerHTML = opts.map(([k, n]) =>
    `<button type="button" role="tab" data-quemrank="${k}" aria-selected="${ui.quem === k}">${esc(n)}</button>`).join("");
}
function filtrosAtivos() { return (ui.cozinha ? 1 : 0) + (ui.reserva ? 1 : 0) + (ui.ordem !== "nota" ? 1 : 0); }
function passaFiltro(r) {
  if (ui.cozinha && norm(r.cozinha) !== ui.cozinha) return false;
  if (ui.reserva === "sim" && !r.reserva) return false;
  if (ui.reserva === "nao" && r.reserva) return false;
  if (ui.busca) {
    const q = norm(ui.busca);
    if (![r.nome, r.cozinha, r.bairro].some((x) => norm(x).includes(q))) return false;
  }
  return true;
}
function valorOrdem(x) {
  if (ui.ordem === "visitas") return x.res.n;
  if (ui.ordem === "recente") return x.vs[0].data || "";
  if (ui.ordem === "nota") return x.res.nota;
  return x.res.crit[ui.ordem];
}
function renderRankTools(qtd) {
  const box = $("#rankTools");
  const mostrar = qtd >= 4 || ui.busca || filtrosAtivos();
  box.hidden = !mostrar;
  if (!mostrar) return;
  // opções de cozinha (só as que existem)
  const coz = new Map();
  Object.values(S.restaurantes).forEach((r) => { if (r.cozinha) coz.set(norm(r.cozinha), r.cozinha.trim()); });
  const opts = [`<option value="">Todas</option>`].concat(
    [...coz.entries()].sort((a, b) => a[1].localeCompare(b[1], "pt-BR"))
      .map(([k, n]) => `<option value="${esc(k)}"${ui.cozinha === k ? " selected" : ""}>${esc(n)}</option>`));
  const sel = $("#fCoz");
  const html = opts.join("");
  if (sel.dataset.h !== html) { sel.innerHTML = html; sel.dataset.h = html; }
  sel.value = ui.cozinha;
  $("#fRes").value = ui.reserva;
  $("#fOrd").value = ui.ordem;
  $("#fPanel").hidden = !ui.filtros;
  $("#fBtn").setAttribute("aria-expanded", String(ui.filtros));
  const n = filtrosAtivos();
  $("#fCount").hidden = !n;
  $("#fCount").textContent = n;
  // filtros ativos como chips (painel fechado)
  const chips = [];
  if (!ui.filtros) {
    if (ui.cozinha) chips.push(`<button class="chip" type="button" data-limpar="cozinha">${esc(coz.get(ui.cozinha) || ui.cozinha)} ${icon("i-x")}</button>`);
    if (ui.reserva) chips.push(`<button class="chip" type="button" data-limpar="reserva">${ui.reserva === "sim" ? "Precisa reservar" : "Sem reserva"} ${icon("i-x")}</button>`);
    if (ui.ordem !== "nota") chips.push(`<button class="chip" type="button" data-limpar="ordem">Ordem: ${ORDENS[ui.ordem]} ${icon("i-x")}</button>`);
  }
  $("#fChips").innerHTML = chips.join("");
  $("#fChips").hidden = !chips.length;
}
function cardRanking(x, pos) {
  const { r, res } = x;
  // reserva é atributo do lugar: vai na linha de meta; o ícone separa (sem "·" sobrando se a linha quebrar)
  const meta = [esc(metaRest(r)), r.reserva ? `<span class="nw">${icon("i-cal")}Reserva</span>` : ""].filter(Boolean).join("\u2002");
  // critérios só com números: o terracota fica reservado para ação e a nota é o bloco de cor do card
  const crits = CRITERIOS.map((c) => `<span class="crit"><span class="cl">${c.nome}<b>${fmtNota(res.crit[c.k])}</b></span></span>`).join("");
  const falta = CRITERIOS.filter((c) => res.crit[c.k] == null).map((c) => c.nome.toLowerCase());
  const foot = [`${res.n} ${res.n === 1 ? "visita" : "visitas"}`];
  if (ui.quem === "casal") {
    foot.push(res.so ? `só ${esc(nomeDe(res.so))} deu nota`
      : `${esc(nomeDe("di"))} ${fmtNota(res.por.di.nota)} · ${esc(nomeDe("tati"))} ${fmtNota(res.por.tati.nota)}`);
  }
  return `<li><button class="rcard" type="button" data-rest="${esc(r.id)}">` +
    `<span class="pos${pos <= 3 ? " p" + pos : ""}">${pos}</span>` +
    `<span class="rmain"><span class="rname">${esc(r.nome)}</span>${meta ? `<span class="rmeta">${meta}</span>` : ""}` +
    `<span class="crits">${crits}</span>` +
    (falta.length ? `<span class="tag warn">sem ${falta.join(" e ")}</span>` : "") +
    `<span class="rfoot num">${foot.join(" · ")}</span></span>` +
    `<span class="score ${tier(res.nota)}" aria-label="nota ${fmtNota(res.nota)}">${fmtNota(res.nota)}</span></button></li>`;
}
function renderRanking() {
  renderQuemSeg();
  const linhas = [];
  for (const r of Object.values(S.restaurantes)) {
    const vs = visitasDo(r.id);
    if (!vs.length) continue;
    const res = resumo(ui.quem, vs);
    linhas.push({ r, vs, res: res && res.nota != null ? res : null });
  }
  const comNota = linhas.filter((x) => x.res);
  renderRankTools(comNota.length);
  const lista = comNota.filter((x) => passaFiltro(x.r));
  lista.sort((a, b) => {
    const va = valorOrdem(a), vb = valorOrdem(b);
    if (va == null && vb != null) return 1;
    if (vb == null && va != null) return -1;
    if (va !== vb) return typeof va === "string" ? vb.localeCompare(va) : vb - va;
    return b.res.nota - a.res.nota || a.r.nome.localeCompare(b.r.nome, "pt-BR");
  });
  // posição com empate (mesma nota arredondada = mesma posição)
  let prevKey = null, prevPos = 0;
  const html = lista.map((x, i) => {
    const v = valorOrdem(x);
    const key = typeof v === "number" ? v.toFixed(1) : v;
    const pos = key === prevKey ? prevPos : i + 1;
    prevKey = key; prevPos = pos;
    return cardRanking(x, pos);
  });
  $("#rankList").innerHTML = html.join("");

  let extra = "";
  const total = Object.keys(S.restaurantes).length;
  if (!comNota.length) {
    if (!total) {
      extra = vazio("A mesa está posta",
        "Registre a primeira visita: cada um dá nota de 0 a 5 para sabor, preço e serviço.",
        `<button class="btn" type="button" data-nova>${icon("i-plus")}Registrar visita</button>`);
    } else if (ui.quem === "casal") {
      extra = vazio("Nenhuma nota ainda", "O ranking aparece quando uma visita tiver nota.",
        `<button class="btn" type="button" data-nova>${icon("i-plus")}Registrar visita</button>`);
    } else {
      extra = vazio(`Nenhuma nota de ${esc(nomeDe(ui.quem))}`,
        `Quando ${esc(nomeDe(ui.quem))} der nota numa visita, o ranking aparece aqui.`, "");
    }
  } else if (!lista.length) {
    extra = vazio("Nada com esses filtros", "Mude a busca ou os filtros.",
      `<button class="btn ghost" type="button" data-limpar="tudo">Limpar filtros</button>`);
  }
  const semNota = linhas.filter((x) => !x.res && passaFiltro(x.r));
  if (semNota.length) {
    extra += `<h3 class="sec">Sem nota${ui.quem === "casal" ? "" : " de " + esc(nomeDe(ui.quem))}</h3><ul class="plain-list">` +
      semNota.map((x) => `<li><button class="prow" type="button" data-rest="${esc(x.r.id)}"><span><span class="pn">${esc(x.r.nome)}</span><br><span class="ps">${x.vs.length} ${x.vs.length === 1 ? "visita" : "visitas"} · última ${fmtData(x.vs[0].data)}</span></span>${icon("i-chev")}</button></li>`).join("") +
      `</ul>`;
  }
  if (comNota.length) {
    const regua = CRITERIOS.map((c) => `${c.nome} ${pct(c.k)}%`).join(" · ");
    extra += `<p class="foot-note">${comNota.length} ${comNota.length === 1 ? "restaurante" : "restaurantes"} com nota · régua: ${regua} · ${S.config.recentes ? "recentes pesam mais" : "média de todas as visitas"}. <button type="button" data-goto="ajustes">Ajustar</button></p>`;
  }
  $("#rankExtra").innerHTML = extra;
}

/* ---------- diário ---------- */
function linhaQuem(v) {
  const partes = [], faltam = [];
  PESSOAS.forEach((p) => {
    if (!foi(v, p)) return;
    const n = notaVisita(v, p);
    if (n == null) faltam.push(nomeDe(p)); else partes.push(`${esc(nomeDe(p))} ${fmtNota(n)}`);
  });
  let h = partes.length ? `<span class="num">${partes.join(" · ")}</span>` : "";
  if (faltam.length) h += `${partes.length ? " " : ""}<span class="tag warn">falta nota: ${esc(faltam.join(", "))}</span>`;
  return h;
}
function renderDiario() {
  const vs = Object.values(S.visitas).filter((v) => S.restaurantes[v.rid]).sort(porDataDesc);
  if (!vs.length) {
    $("#diario").innerHTML = vazio("Nenhuma visita ainda", "Cada ida a um restaurante vira uma página aqui, com as notas da vez.",
        `<button class="btn" type="button" data-nova>${icon("i-plus")}Registrar visita</button>`);
    return;
  }
  const lugares = new Set(vs.map((v) => v.rid)).size;
  const gastos = vs.map((v) => v.gasto).filter((g) => typeof g === "number");
  const total = gastos.reduce((a, b) => a + b, 0);
  let h = `<div class="dsum"><div><b>${vs.length}</b><span>${vs.length === 1 ? "visita" : "visitas"}</span></div>` +
    `<div><b>${lugares}</b><span>${lugares === 1 ? "lugar" : "lugares"}</span></div>` +
    (gastos.length ? `<div><b>${fmtReal(Math.round(total))}</b><span>gasto</span></div>` : "") + `</div>`;
  let mes = "";
  for (const v of vs) {
    const m = (v.data || "").slice(0, 7);
    if (m !== mes) {
      mes = m;
      const [y, mm] = m.split("-").map(Number);
      h += `<div class="month">${mm ? MESES_LONGOS[mm - 1] + " de " + y : "sem data"}</div>`;
    }
    const r = S.restaurantes[v.rid];
    const nc = notaVisitaCasal(v);
    const txt = [v.pedidos, v.obs].filter(Boolean).join(" — ");
    h += `<button class="vcard" type="button" data-visita="${esc(v.id)}"><span class="vm">` +
      `<span class="vdate">${fmtData(v.data)}${typeof v.gasto === "number" ? " · " + fmtReal(v.gasto) : ""}</span>` +
      `<span class="vname">${esc(r.nome)}</span><span class="vwho">${linhaQuem(v)}</span>` +
      (txt ? `<span class="vtxt">${esc(txt)}</span>` : "") +
      `</span><span class="score sm ${tier(nc)}">${notaOuSem(nc)}</span></button>`;
  }
  $("#diario").innerHTML = h;
}

/* ---------- quero ir ---------- */
function renderQuero() {
  const comVisita = new Set(Object.values(S.visitas).map((v) => v.rid));
  const lista = Object.values(S.restaurantes).filter((r) => !comVisita.has(r.id))
    .sort((a, b) => (b.criado || 0) - (a.criado || 0));
  if (!lista.length) {
    $("#queroList").innerHTML = vazio("Lista vazia",
      "Anote aqui os restaurantes que vocês querem conhecer.",
      `<button class="btn" type="button" data-novarest>${icon("i-plus")}Adicionar lugar</button>`);
    return;
  }
  $("#queroList").innerHTML = lista.map((r) => {
    const meta = metaRest(r);
    const tags = r.reserva ? `<span class="tag res">${icon("i-cal")}Precisa de reserva</span>` : "";
    return `<div class="qcard"><button class="qtop" type="button" data-rest="${esc(r.id)}"><span>` +
      `<span class="rname">${esc(r.nome)}</span>${meta ? `<span class="rmeta">${esc(meta)}</span>` : ""}` +
      (r.obs ? `<span class="vtxt">${esc(r.obs)}</span>` : "") +
      (tags ? `<span class="rfoot">${tags}</span>` : "") +
      `</span>${icon("i-chev")}</button></div>`;
  }).join("");
}

/* ---------- ajustes ---------- */
function renderAjustes() {
  const P = S.config.pesos;
  const total = pesoTotal();
  const linhas = CRITERIOS.map((c) => {
    const v = P[c.k];
    const podeTirar = v > 0 && total - 1 > 0;
    return `<div class="wrow"><span class="wn">${c.nome}</span>` +
      `<span class="stepper"><button type="button" data-peso="${c.k}" data-d="-1" aria-label="Diminuir peso de ${c.nome}"${podeTirar ? "" : " disabled"}>−</button>` +
      `<b>${pct(c.k)}%</b><button type="button" data-peso="${c.k}" data-d="1" aria-label="Aumentar peso de ${c.nome}"${v < PESO_MAX ? "" : " disabled"}>+</button></span></div>`;
  }).join("");
  const stack = CRITERIOS.map((c) => `<i style="width:${(P[c.k] / total) * 100}%"></i>`).join("");
  const legend = CRITERIOS.map((c, i) => `<span><i style="background:var(${["--bar", "--t3f", "--t1f"][i]})"></i>${c.nome}</span>`).join("");
  const ex = { sabor: 5, preco: 3, servico: 4 };
  const padrao = igual(P, PESOS_PADRAO);
  const tema = temaSalvo();
  const temas = [["auto", "Automático"], ["light", "Claro"], ["dark", "Escuro"]];
  const pend = getOutbox().length;
  const status = pend ? `${pend} ${pend === 1 ? "alteração esperando" : "alterações esperando"} internet.`
    : cloudOk ? "Tudo sincronizado com a nuvem — o que um grava, o outro vê."
    : "Sem conexão agora: usando a cópia do aparelho.";

  $("#ajustes").innerHTML =
    `<div class="card"><h2>Régua da nota</h2><p class="sub">Quanto cada critério pesa na nota final. Vale para os dois.</p>${linhas}` +
    `<div class="stack" aria-hidden="true">${stack}</div><div class="legend">${legend}</div>` +
    `<div class="example">Exemplo: sabor 5 · preço 3 · serviço 4 → nota <b>${fmtNota(notaPonderada(ex))}</b></div>` +
    (padrao ? "" : `<button class="linkbtn" type="button" data-pesopadrao>Voltar ao padrão (sabor 50% · preço 30% · serviço 20%)</button>`) +
    `</div>` +
    `<div class="card"><h2>Visitas</h2><p class="sub">Cada visita guarda a experiência da vez; a nota do restaurante junta todas.</p>` +
    `<label class="switchrow"><span><span class="st">Recentes pesam mais</span><br><span class="sd">Ligado: cada visita mais antiga vale 70% da seguinte, e o ranking acompanha se o lugar melhorou ou piorou. Desligado: média simples.</span></span>` +
    `<input type="checkbox" class="sw" id="cfgRecentes"${S.config.recentes ? " checked" : ""}></label></div>` +
    `<div class="card"><h2>Nomes</h2><p class="sub">Aparecem no ranking e nas notas.</p><div class="two">` +
    PESSOAS.map((p) => `<label class="field"><span>${p === "di" ? "Pessoa 1" : "Pessoa 2"}</span><input class="inp" id="nome-${p}" maxlength="20" value="${esc(nomeDe(p))}"></label>`).join("") +
    `</div></div>` +
    `<div class="card"><h2>Aparência</h2><p class="sub">Automático segue o modo do celular. Fica guardado só neste aparelho.</p>` +
    `<div class="seg" role="group" aria-label="Tema">${temas.map(([k, n]) => `<button type="button" data-tema="${k}" aria-pressed="${tema === k}">${n}</button>`).join("")}</div></div>` +
    `<div class="card"><h2>Dados</h2><p class="sub">${status}</p><div class="btnrow">` +
    `<button class="btn ghost" type="button" data-exportar>Exportar</button><button class="btn ghost" type="button" data-importar>Importar</button></div></div>`;
}

/* datalist de cozinhas (sugestões ao digitar) */
let cozHtml = "";
function renderCozList() {
  let dl = $("#cozList");
  if (!dl) { dl = document.createElement("datalist"); dl.id = "cozList"; document.body.appendChild(dl); }
  const set = new Map(COZINHAS.map((c) => [norm(c), c]));
  Object.values(S.restaurantes).forEach((r) => { if (r.cozinha && !set.has(norm(r.cozinha))) set.set(norm(r.cozinha), r.cozinha.trim()); });
  const html = [...set.values()].sort((a, b) => a.localeCompare(b, "pt-BR")).map((c) => `<option value="${esc(c)}"></option>`).join("");
  if (html !== cozHtml) { dl.innerHTML = html; cozHtml = html; }
}

/* ============================================================
   Painel de baixo
   ============================================================ */
function openSheet(ctx) {
  const wrap = $("#sheet");
  const estavaAberto = !wrap.hidden;
  sheetCtx = ctx;
  renderSheet();
  wrap.hidden = false;
  document.body.style.overflow = "hidden";
  $("#shBody").scrollTop = 0;
  if (!estavaAberto) { try { history.pushState({ sheet: 1 }, ""); } catch (e) {} }
}
function closeSheet(doHistorico) {
  const wrap = $("#sheet");
  if (wrap.hidden) return;
  wrap.hidden = true;
  sheetCtx = null; F = null; R = null;
  document.body.style.overflow = "";
  if (!doHistorico && history.state && history.state.sheet) { try { popsMeus++; history.back(); } catch (e) {} }
  if (versaoNova) setTimeout(recarregarSePuder, 400);
}
/* "voltar" do celular fecha o painel. O history.back() que o próprio app pede ao fechar
   chega depois (assíncrono): se um painel novo abriu nesse meio-tempo, ele não fecha. */
let popsMeus = 0;
function onPop() {
  if (popsMeus > 0) {
    popsMeus--;
    if (!$("#sheet").hidden && !(history.state && history.state.sheet)) { try { history.pushState({ sheet: 1 }, ""); } catch (e) {} }
    return;
  }
  closeSheet(true);
}
/* fecha o formulário: volta pro detalhe de onde veio, ou fecha */
function voltarOuFechar() {
  const volta = sheetCtx && sheetCtx.volta;
  if (volta && (volta.t !== "rest" || S.restaurantes[volta.rid])) openSheet(volta); else closeSheet();
}
function renderSheet() {
  if (!sheetCtx) return;
  if (sheetCtx.t === "rest") renderDetalhe();
  else if (sheetCtx.t === "visita") renderVisitaForm();
  else if (sheetCtx.t === "restForm") renderRestForm();
}
function setSheet(title, sub, acts, body, foot) {
  $("#shTitle").textContent = title;
  $("#shSub").textContent = sub || "";
  $("#shSub").hidden = !sub;
  $("#shActs").innerHTML = acts || "";
  $("#shBody").innerHTML = body;
  $("#shFoot").innerHTML = foot || "";
}

/* ---------- detalhe do restaurante ---------- */
function renderDetalhe() {
  const r = S.restaurantes[sheetCtx.rid];
  if (!r) { closeSheet(); return; }
  const vs = visitasDo(r.id);
  const link = safeUrl(r.link);
  let tags = r.reserva ? `<span class="tag res">${icon("i-cal")}Precisa de reserva</span>` : `<span class="tag">Sem reserva</span>`;
  if (link) tags += `<a class="tag" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${icon("i-ext")}Abrir link</a>`;
  let b = `<div class="det-tags">${tags}</div>`;
  if (r.reserva && r.comoReservar) b += `<p class="det-note">Como reservar: ${esc(r.comoReservar)}</p>`;

  if (!vs.length) {
    b += r.obs ? `<div class="det-obs">${esc(r.obs)}</div>` : "";
    b += `<p class="det-line" style="margin-top:12px">Vocês ainda não foram — está na lista Quero ir.</p>`;
  } else {
    const casal = resumoCasal(vs);
    const por = casal ? casal.por : { di: resumoPessoa("di", vs), tati: resumoPessoa("tati", vs) };
    // nota principal = a do ranking de onde a pessoa veio (Casal · Di · Tati); a tabela mostra a conta inteira
    const q = ui.quem;
    const hr = q === "casal" ? casal : por[q];
    let sub = hr ? `${hr.n} ${hr.n === 1 ? "visita" : "visitas"}`
      : q === "casal" ? "ninguém deu nota ainda" : `${nomeDe(q)} ainda não deu nota`;
    if (hr && q === "casal" && casal.so) sub += ` · só ${nomeDe(casal.so)} deu nota`;
    b += `<div class="det-hero"><span class="score xl ${tier(hr && hr.nota)}">${fmtNota(hr && hr.nota)}</span>` +
      `<span><b>${esc(q === "casal" ? "Nota do casal" : "Nota de " + nomeDe(q))}</b><small>${esc(sub)}</small></span></div>`;
    const cel = (res, k) => `<div class="c">${fmtNota(res && res.crit[k])}</div>`;
    const tot = (res) => `<div class="c tot">${fmtNota(res && res.nota)}</div>`;
    b += `<div class="ctable"><div>Critério</div><div class="c">${esc(nomeDe("di"))}</div><div class="c">${esc(nomeDe("tati"))}</div><div class="c">Casal</div>` +
      CRITERIOS.map((c) => `<div class="k">${c.nome}<small>peso ${pct(c.k)}%</small></div>${cel(por.di, c.k)}${cel(por.tati, c.k)}${cel(casal, c.k)}`).join("") +
      `<div class="k tot">Nota</div>${tot(por.di)}${tot(por.tati)}${tot(casal)}</div>`;
    const gastos = vs.map((v) => v.gasto).filter((g) => typeof g === "number");
    let linha = `Última visita ${fmtData(vs[0].data)}`;
    if (gastos.length) linha += ` · gasto médio ${fmtReal(Math.round(gastos.reduce((a, x) => a + x, 0) / gastos.length))}`;
    b += `<p class="det-line">${linha}</p>`;
    if (r.obs) b += `<div class="det-obs">${esc(r.obs)}</div>`;
    b += `<h3 class="sec">Visitas</h3>` + vs.map((v) => {
      const nc = notaVisitaCasal(v);
      const txt = [v.pedidos, v.obs].filter(Boolean).join(" — ");
      return `<button class="vrow" type="button" data-visita="${esc(v.id)}"><span class="vm"><span class="vdate">${fmtData(v.data)}${typeof v.gasto === "number" ? " · " + fmtReal(v.gasto) : ""}</span>` +
        `<span class="vwho">${linhaQuem(v)}</span>${txt ? `<span class="vtxt">${esc(txt)}</span>` : ""}</span>` +
        `<span class="score sm ${tier(nc)}">${notaOuSem(nc)}</span></button>`;
    }).join("");
  }
  const acts = `<button class="icon-btn" type="button" data-editrest="${esc(r.id)}" aria-label="Editar restaurante">${icon("i-edit")}</button>`;
  const foot = `<button class="btn block" type="button" data-nova="${esc(r.id)}" data-davolta="1">${icon("i-plus")}${vs.length ? "Registrar visita aqui" : "Fomos! Registrar visita"}</button>`;
  setSheet(r.nome, metaRest(r), acts, b, foot);
}

/* ---------- formulário de visita ---------- */
function novaVisita(rid, volta) {
  F = {
    id: null, rid: rid && S.restaurantes[rid] ? rid : null, nome: "",
    novo: { cozinha: "", bairro: "", reserva: false },
    data: ymd(new Date()), quem: { di: true, tati: true }, notas: { di: {}, tati: {} },
    gasto: "", pedidos: "", obs: "", orig: null,
  };
  openSheet({ t: "visita", volta });
}
function editarVisita(vid, volta) {
  const v = S.visitas[vid];
  if (!v) return;
  const n = v.notas || {};
  F = {
    id: v.id, rid: v.rid, nome: "", novo: { cozinha: "", bairro: "", reserva: false },
    data: v.data || ymd(new Date()), quem: { di: foi(v, "di"), tati: foi(v, "tati") },
    notas: { di: Object.assign({}, n.di || {}), tati: Object.assign({}, n.tati || {}) },
    gasto: typeof v.gasto === "number" ? String(v.gasto).replace(".", ",") : "",
    pedidos: v.pedidos || "", obs: v.obs || "", orig: clone(v),
  };
  openSheet({ t: "visita", volta });
}
function htmlPicker() {
  const r = F.rid && S.restaurantes[F.rid];
  if (r) {
    const meta = metaRest(r);
    return `<div class="flabel" style="margin-bottom:6px">Restaurante</div><div class="picked"><span><b>${esc(r.nome)}</b>${meta ? `<br><span class="sub">${esc(meta)}</span>` : ""}</span>` +
      `<button class="btn ghost" type="button" data-trocar>Trocar</button></div>`;
  }
  return `<label class="field"><span>Restaurante</span><input id="vNome" class="inp" autocomplete="off" autocapitalize="words" maxlength="80" placeholder="Digite o nome" value="${esc(F.nome)}"></label>` +
    `<div id="vSugs" class="sugs">${htmlSugs()}</div><div id="vNovo">${htmlNovo()}</div>`;
}
function ultimaAtividade(r) {
  const vs = visitasDo(r.id);
  return vs.length ? vs[0].data : ymd(new Date(r.criado || 0));
}
function htmlSugs() {
  const q = norm(F.nome);
  let lista = Object.values(S.restaurantes);
  if (q) lista = lista.filter((r) => norm(r.nome).includes(q)).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  else lista = lista.sort((a, b) => ultimaAtividade(b).localeCompare(ultimaAtividade(a)));
  lista = lista.slice(0, q ? 6 : 5);
  if (!lista.length) return "";
  return (q ? "" : `<span class="hint">Recentes:</span>`) + lista.map((r) =>
    `<button class="sug" type="button" data-pick="${esc(r.id)}"><b>${esc(r.nome)}</b>${r.cozinha ? `<span> · ${esc(r.cozinha)}</span>` : ""}</button>`).join("");
}
function htmlNovo() {
  const nome = F.nome.trim();
  if (!nome || Object.values(S.restaurantes).some((r) => norm(r.nome) === norm(nome))) return "";
  return `<div class="newrest"><p class="hint" style="margin:0 0 8px">Restaurante novo — complete se quiser:</p>` +
    `<div class="two"><label class="field"><span>Cozinha</span><input id="nCoz" class="inp" list="cozList" maxlength="40" value="${esc(F.novo.cozinha)}"></label>` +
    `<label class="field"><span>Bairro</span><input id="nBai" class="inp" maxlength="60" value="${esc(F.novo.bairro)}"></label></div>` +
    `<label class="switchrow" style="margin-bottom:0"><span class="st">Precisa de reserva</span><input type="checkbox" class="sw" id="nRes"${F.novo.reserva ? " checked" : ""}></label></div>`;
}
/* sem nota: o que o critério mede · com nota: outros lugares com a mesma nota (calibra a régua) */
function hintTexto(p, c, v) {
  if (typeof v !== "number") return p === PESSOAS.find((x) => F.quem[x]) ? c.dica : ""; // dica só no 1º bloco
  const outros = mesmaNota(p, c.k, v, F.rid);
  if (!outros.length) return "";
  return `Também ${v}: ${outros.slice(0, 3).join(", ")}${outros.length > 3 ? ` e mais ${outros.length - 3}` : ""}`;
}
function rateRow(p, c) {
  const v = F.notas[p][c.k];
  const btns = [0, 1, 2, 3, 4, 5].map((i) =>
    `<button type="button" data-rate="${p}:${c.k}:${i}" aria-pressed="${v === i}" aria-label="${c.nome} ${i}">${i}</button>`).join("");
  return `<div class="rate"><div class="rl"><b>${c.nome}</b><span>peso ${pct(c.k)}%</span></div>` +
    `<div class="steps" role="group" aria-label="${c.nome} — ${esc(nomeDe(p))}">${btns}</div>` +
    `<div class="rh" data-hint="${p}:${c.k}">${esc(hintTexto(p, c, v))}</div></div>`;
}
function blocoPessoa(p) {
  const nt = notaPonderada(F.notas[p]);
  let last = "";
  if (F.rid) {
    const prev = visitasDo(F.rid).find((v) => v.id !== F.id && v.notas && temNota(v.notas[p]));
    if (prev) last = `<p class="plast">Última vez aqui (${fmtData(prev.data)}): ${CRITERIOS.map((c) => `${c.nome.toLowerCase()} ${prev.notas[p][c.k] ?? "–"}`).join(" · ")}</p>`;
  }
  return `<div class="pblock" data-p="${p}"><div class="phead"><h3>Notas de ${esc(nomeDe(p))}</h3>` +
    `<span class="score sm ${tier(nt)}" data-pnota="${p}">${notaOuSem(nt)}</span></div>${last}` +
    CRITERIOS.map((c) => rateRow(p, c)).join("") + `</div>`;
}
function notaRascunho() {
  const xs = PESSOAS.filter((p) => F.quem[p]).map((p) => notaPonderada(F.notas[p])).filter((x) => x != null);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}
function atualizaTotais() {
  PESSOAS.forEach((p) => {
    const el = $(`[data-pnota="${p}"]`);
    if (!el) return;
    const n = notaPonderada(F.notas[p]);
    el.textContent = notaOuSem(n);
    el.className = "score sm " + tier(n);
  });
  const t = $("#vTotal");
  if (t) { const n = notaRascunho(); t.textContent = notaOuSem(n); t.className = "score sm " + tier(n); }
}
function renderVisitaForm() {
  const quem = PESSOAS.map((p) =>
    `<button type="button" data-quem="${p}" aria-pressed="${!!F.quem[p]}">${esc(nomeDe(p))}</button>`).join("");
  const body =
    `<div id="vRest">${htmlPicker()}</div>` +
    `<div class="two"><label class="field"><span>Data</span><input id="vData" type="date" class="inp" value="${esc(F.data)}" max="${ymd(new Date())}"></label>` +
    `<label class="field"><span>Gasto (R$)</span><input id="vGasto" class="inp" inputmode="decimal" placeholder="opcional" value="${esc(F.gasto)}"></label></div>` +
    `<div class="flabel" style="margin-bottom:6px">Quem foi</div><div class="who">${quem}</div>` +
    `<div id="pblocks">${PESSOAS.filter((p) => F.quem[p]).map(blocoPessoa).join("")}</div>` +
    `<label class="field"><span>O que pediram</span><textarea id="vPed" class="inp" rows="2" maxlength="500" placeholder="Ex.: risoto de cogumelos, tiramisù">${esc(F.pedidos)}</textarea></label>` +
    `<label class="field"><span>Como foi</span><textarea id="vObs" class="inp" rows="3" maxlength="1000" placeholder="O que marcou? Voltariam?">${esc(F.obs)}</textarea></label>`;
  const nt = notaRascunho();
  const foot = `<div class="total"><span>Nota da visita${F.quem.di && F.quem.tati ? " (casal)" : ""}</span><span id="vTotal" class="score sm ${tier(nt)}">${notaOuSem(nt)}</span></div>` +
    `<button class="btn block" type="button" data-salvarvisita>Salvar visita</button>`;
  const acts = F.id ? `<button class="icon-btn" type="button" data-delvisita="${esc(F.id)}" aria-label="Excluir visita">${icon("i-trash")}</button>` : "";
  setSheet(F.id ? "Editar visita" : "Nova visita", F.id ? "" : "A experiência da vez", acts, body, foot);
}
const soNotas = (o) => {
  const out = {};
  CRITERIOS.forEach((c) => { if (o && typeof o[c.k] === "number") out[c.k] = o[c.k]; });
  return Object.keys(out).length ? out : null;
};
function salvarVisita() {
  let rid = F.rid && S.restaurantes[F.rid] ? F.rid : null;
  const ops = [];
  if (!rid) {
    const nome = F.nome.trim();
    if (!nome) { toast("Escolha ou digite o restaurante"); const i = $("#vNome"); if (i) i.focus(); return; }
    const existe = Object.values(S.restaurantes).find((r) => norm(r.nome) === norm(nome));
    if (existe) rid = existe.id;
    else {
      const agora = Date.now();
      const r = limpa({ id: uid("r"), nome, cozinha: F.novo.cozinha.trim(), bairro: F.novo.bairro.trim(), reserva: !!F.novo.reserva, criado: agora, atualizado: agora });
      if (!r.reserva) r.reserva = false;
      ops.push({ m: "PUT", p: "restaurantes/" + r.id, b: r });
      rid = r.id;
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(F.data)) { toast("Escolha a data da visita"); return; }
  const notas = {};
  PESSOAS.forEach((p) => { const n = F.quem[p] ? soNotas(F.notas[p]) : null; if (n) notas[p] = n; });
  const base = {
    rid, data: F.data, quem: { di: !!F.quem.di, tati: !!F.quem.tati },
    gasto: parseReal(F.gasto), pedidos: F.pedidos.trim() || null, obs: F.obs.trim() || null,
  };
  if (!F.id) {
    const agora = Date.now();
    const v = limpa(Object.assign({ id: uid("v") }, base, { notas, criado: agora, atualizado: agora }));
    v.quem = base.quem; // limpa() não pode tirar o "false" de quem não foi
    ops.push({ m: "PUT", p: "visitas/" + v.id, b: v });
  } else {
    const o = F.orig;
    const patch = {};
    for (const k of ["rid", "data", "gasto", "pedidos", "obs"]) {
      if (!igual(o[k] ?? null, base[k])) patch[k] = base[k];
    }
    if (!igual({ di: foi(o, "di"), tati: foi(o, "tati") }, base.quem)) patch.quem = base.quem;
    PESSOAS.forEach((p) => {
      const antes = o.notas ? soNotas(o.notas[p]) : null;
      const depois = notas[p] || null;
      if (!igual(antes, depois)) patch["notas/" + p] = depois; // só a pessoa que mudou
    });
    if (Object.keys(patch).length) {
      patch.atualizado = Date.now();
      ops.push({ m: "PATCH", p: "visitas/" + F.id, b: patch });
    }
  }
  const eraNova = !F.id;
  const semNota = !Object.keys(notas).length;
  const voltaPara = sheetCtx.volta || (eraNova ? { t: "rest", rid } : null);
  if (ops.length) mutate(ops);
  if (voltaPara && S.restaurantes[voltaPara.rid]) openSheet(voltaPara); else closeSheet();
  toast(eraNova ? (semNota ? "Visita salva — dá pra pôr as notas depois" : "Visita salva") : "Visita atualizada");
}
function excluirVisita(vid) {
  const v = S.visitas[vid];
  if (!v) return;
  const snap = clone(v);
  voltarOuFechar();
  mutate({ m: "DELETE", p: "visitas/" + vid });
  showUndo("Visita excluída", () => mutate({ m: "PUT", p: "visitas/" + vid, b: snap }));
}

/* ---------- formulário de restaurante ---------- */
function abrirRestForm(rid, volta) {
  const r = rid && S.restaurantes[rid];
  R = r ? Object.assign({ cozinha: "", bairro: "", reserva: false, comoReservar: "", link: "", obs: "" }, clone(r))
    : { id: null, nome: "", cozinha: "", bairro: "", reserva: false, comoReservar: "", link: "", obs: "" };
  R._orig = r ? clone(r) : null;
  openSheet({ t: "restForm", volta });
}
function renderRestForm() {
  const ed = !!R._orig;
  const body =
    `<label class="field"><span>Nome</span><input id="rNome" class="inp" maxlength="80" autocapitalize="words" value="${esc(R.nome)}" placeholder="Nome do restaurante"></label>` +
    `<div class="two"><label class="field"><span>Cozinha</span><input id="rCoz" class="inp" list="cozList" maxlength="40" value="${esc(R.cozinha)}" placeholder="Ex.: Italiana"></label>` +
    `<label class="field"><span>Bairro / cidade</span><input id="rBai" class="inp" maxlength="60" value="${esc(R.bairro)}"></label></div>` +
    `<label class="switchrow"><span><span class="st">Precisa de reserva</span><br><span class="sd">Aparece no card e dá pra filtrar no ranking</span></span><input type="checkbox" class="sw" id="rRes"${R.reserva ? " checked" : ""}></label>` +
    `<label class="field" id="rComoBox"${R.reserva ? "" : " hidden"}><span>Como reservar</span><input id="rComo" class="inp" maxlength="120" value="${esc(R.comoReservar)}" placeholder="Ex.: pelo app, 1 semana antes"></label>` +
    `<label class="field"><span>Link</span><input id="rLink" class="inp" type="url" inputmode="url" autocapitalize="off" maxlength="300" value="${esc(R.link)}" placeholder="Instagram, Google Maps ou site"></label>` +
    `<label class="field"><span>Observações</span><textarea id="rObs" class="inp" rows="3" maxlength="1000" placeholder="Prato famoso, quem indicou…">${esc(R.obs)}</textarea></label>` +
    (ed ? `<button class="btn danger block" type="button" data-delrest="${esc(R.id)}">${icon("i-trash")}Excluir restaurante</button>` : "");
  const foot = `<button class="btn block" type="button" data-salvarrest>${ed ? "Salvar" : "Adicionar"}</button>`;
  setSheet(ed ? "Editar restaurante" : "Novo lugar", ed ? "" : "Vai para a lista Quero ir até a 1ª visita", "", body, foot);
}
function salvarRest() {
  const nome = R.nome.trim();
  if (!nome) { toast("Dê um nome ao restaurante"); $("#rNome").focus(); return; }
  const dup = Object.values(S.restaurantes).find((r) => r.id !== R.id && norm(r.nome) === norm(nome));
  if (dup) { toast(`Já existe "${dup.nome}"`); return; }
  let link = null;
  if (R.link.trim()) {
    link = safeUrl(R.link);
    if (!link) { toast("Esse link não parece válido"); $("#rLink").focus(); return; }
  }
  const campos = {
    nome, cozinha: R.cozinha.trim() || null, bairro: R.bairro.trim() || null, reserva: !!R.reserva,
    comoReservar: R.reserva ? R.comoReservar.trim() || null : null, link, obs: R.obs.trim() || null,
  };
  const agora = Date.now();
  if (!R._orig) {
    const r = limpa(Object.assign({ id: uid("r") }, campos, { criado: agora, atualizado: agora }));
    r.reserva = campos.reserva;
    mutate({ m: "PUT", p: "restaurantes/" + r.id, b: r });
    closeSheet();
    toast("Adicionado em Quero ir");
    return;
  }
  const o = R._orig, patch = {};
  for (const k of Object.keys(campos)) if (!igual(o[k] ?? (k === "reserva" ? false : null), campos[k])) patch[k] = campos[k];
  if (Object.keys(patch).length) { patch.atualizado = agora; mutate({ m: "PATCH", p: "restaurantes/" + o.id, b: patch }); }
  voltarOuFechar();
  toast("Restaurante salvo");
}
function excluirRest(rid) {
  const r = S.restaurantes[rid];
  if (!r) return;
  const vs = visitasDo(rid);
  const msg = vs.length ? `Excluir "${r.nome}" e ${vs.length === 1 ? "a visita" : "as " + vs.length + " visitas"}?` : `Excluir "${r.nome}"?`;
  if (!confirm(msg)) return;
  const snapR = clone(r), snapV = vs.map(clone);
  closeSheet();
  mutate(vs.map((v) => ({ m: "DELETE", p: "visitas/" + v.id })).concat([{ m: "DELETE", p: "restaurantes/" + rid }]));
  showUndo("Restaurante excluído", () =>
    mutate([{ m: "PUT", p: "restaurantes/" + rid, b: snapR }].concat(snapV.map((v) => ({ m: "PUT", p: "visitas/" + v.id, b: v })))));
}

/* ============================================================
   Ajustes: pesos, nomes, tema, backup
   ============================================================ */
function mudaPeso(k, d) {
  const atual = S.config.pesos[k];
  const novo = Math.max(0, Math.min(PESO_MAX, atual + d));
  if (novo === atual || pesoTotal() - atual + novo <= 0) return;
  mutate({ m: "PUT", p: "config/pesos/" + k, b: novo });
}
function temaSalvo() { try { return localStorage.getItem(LS_TEMA) || "auto"; } catch (e) { return "auto"; } }
const mqEscuro = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;
function aplicarTema() {
  const t = temaSalvo();
  const dark = t === "dark" || (t === "auto" && mqEscuro && mqEscuro.matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", dark ? "#14110F" : "#FAF6F1");
  const btn = $("#themeBtn");
  if (btn) {
    btn.innerHTML = icon(dark ? "i-sun" : "i-moon");
    btn.setAttribute("aria-label", dark ? "Usar tema claro" : "Usar tema escuro");
  }
}
function setTema(t) {
  try { localStorage.setItem(LS_TEMA, t); } catch (e) {}
  aplicarTema();
  if (ui.tab === "ajustes") renderAjustes();
}
function exportar() {
  const dados = { app: "nossa-mesa", exportado: new Date().toISOString(), restaurantes: S.restaurantes, visitas: S.visitas, config: S.config };
  const blob = new Blob([JSON.stringify(dados, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "nossa-mesa-" + ymd(new Date()) + ".json";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function importar(file) {
  const fr = new FileReader();
  fr.onload = () => {
    let d;
    try { d = JSON.parse(fr.result); } catch (e) { toast("Arquivo inválido"); return; }
    if (!d || typeof d !== "object" || typeof d.restaurantes !== "object") { toast("Esse arquivo não é um backup do Nossa Mesa"); return; }
    const nr = Object.keys(d.restaurantes || {}).length, nv = Object.keys(d.visitas || {}).length;
    if (!confirm(`Substituir TODOS os dados (nos dois celulares) pelos do arquivo?\n${nr} restaurantes · ${nv} visitas`)) return;
    mutate([
      { m: "PUT", p: "restaurantes", b: d.restaurantes || {} },
      { m: "PUT", p: "visitas", b: d.visitas || {} },
      { m: "PUT", p: "config", b: d.config || S.config },
    ]);
    toast("Backup importado");
  };
  fr.readAsText(file);
}

/* ---------- avisos ---------- */
let undoFn = null, undoTimer = null;
function posAviso(el) { el.classList.toggle("top", !$("#sheet").hidden); }
function showUndo(msg, fn) {
  undoFn = fn;
  posAviso($("#undo"));
  $("#undoMsg").textContent = msg;
  $("#undo").hidden = false;
  $("#toast").hidden = true;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(hideUndo, 15000);
}
function hideUndo() { $("#undo").hidden = true; undoFn = null; if (versaoNova) setTimeout(recarregarSePuder, 400); }
let toastTimer = null;
function toast(msg) {
  if (!$("#undo").hidden) return; // não cobre o "Desfazer"
  const t = $("#toast");
  posAviso(t);
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

/* ============================================================
   Navegação e eventos
   ============================================================ */
function irPara(tab) {
  ui.tab = tab;
  $$(".view").forEach((v) => { v.hidden = v.dataset.view !== tab; });
  $$(".tab").forEach((b) => {
    const on = b.dataset.tab === tab;
    b.classList.toggle("on", on);
    if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  // botão flutuante = ação principal da aba: no Quero ir é anotar um lugar
  $("#fab").hidden = tab === "ajustes";
  $("#fab").innerHTML = icon("i-plus") + (tab === "quero" ? "Lugar" : "Visita");
  $("#fab").setAttribute("aria-label", tab === "quero" ? "Adicionar lugar" : "Registrar visita");
  window.scrollTo(0, 0);
  render();
}

function onClick(e) {
  const t = e.target.closest("button, a, [data-close]");
  if (e.target.id === "sheet") { closeSheet(); return; }
  if (!t) return;
  const d = t.dataset;
  if (d.close !== undefined) closeSheet();
  else if (d.tab) irPara(d.tab);
  else if (d.goto) irPara(d.goto);
  else if (d.quemrank) { ui.quem = d.quemrank; try { localStorage.setItem(LS_QUEM, ui.quem); } catch (er) {} renderRanking(); }
  else if (d.rest) openSheet({ t: "rest", rid: d.rest });
  else if (d.visita) editarVisita(d.visita, sheetCtx && sheetCtx.t === "rest" ? sheetCtx : null);
  else if (d.nova !== undefined) novaVisita(d.nova || null, d.davolta && sheetCtx && sheetCtx.t === "rest" ? sheetCtx : null);
  else if (d.novarest !== undefined) abrirRestForm(null, null);
  else if (d.editrest) abrirRestForm(d.editrest, sheetCtx && sheetCtx.t === "rest" ? sheetCtx : null);
  else if (d.delrest) excluirRest(d.delrest);
  else if (d.delvisita) excluirVisita(d.delvisita);
  else if (d.salvarvisita !== undefined) salvarVisita();
  else if (d.salvarrest !== undefined) salvarRest();
  else if (d.rate) {
    const [p, k, i] = d.rate.split(":");
    const v = Number(i);
    if (F.notas[p][k] === v) delete F.notas[p][k]; else F.notas[p][k] = v;
    const cur = F.notas[p][k];
    $$(`[data-rate^="${p}:${k}:"]`).forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.rate.split(":")[2]) === cur)));
    const h = $(`[data-hint="${p}:${k}"]`);
    if (h) h.textContent = hintTexto(p, CRITERIOS.find((c) => c.k === k), cur);
    atualizaTotais();
  }
  else if (d.quem) {
    const p = d.quem;
    if (F.quem[p] && !PESSOAS.some((x) => x !== p && F.quem[x])) { toast("Pelo menos uma pessoa foi"); return; }
    F.quem[p] = !F.quem[p];
    t.setAttribute("aria-pressed", String(F.quem[p]));
    $("#pblocks").innerHTML = PESSOAS.filter((x) => F.quem[x]).map(blocoPessoa).join("");
    renderVisitaFoot();
  }
  else if (d.pick) { F.rid = d.pick; F.nome = ""; $("#vRest").innerHTML = htmlPicker(); $("#pblocks").innerHTML = PESSOAS.filter((x) => F.quem[x]).map(blocoPessoa).join(""); }
  else if (d.trocar !== undefined) { F.rid = null; $("#vRest").innerHTML = htmlPicker(); const i = $("#vNome"); if (i) i.focus(); }
  else if (d.limpar) {
    if (d.limpar === "tudo") { ui.cozinha = ""; ui.reserva = ""; ui.ordem = "nota"; ui.busca = ""; $("#busca").value = ""; }
    else if (d.limpar === "ordem") ui.ordem = "nota";
    else ui[d.limpar] = "";
    renderRanking();
  }
  else if (d.peso) mudaPeso(d.peso, Number(d.d));
  else if (d.pesopadrao !== undefined) mutate({ m: "PUT", p: "config/pesos", b: Object.assign({}, PESOS_PADRAO) });
  else if (d.tema) setTema(d.tema);
  else if (d.exportar !== undefined) exportar();
  else if (d.importar !== undefined) $("#importFile").click();
  else if (t.id === "fab") { if (ui.tab === "quero") abrirRestForm(null, null); else novaVisita(null, null); }
  else if (t.id === "themeBtn") setTema(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
  else if (t.id === "fBtn") { ui.filtros = !ui.filtros; renderRanking(); }
  else if (t.id === "undoBtn") { const fn = undoFn; hideUndo(); if (fn) fn(); }
}
function renderVisitaFoot() {
  const lbl = $("#shFoot .total span");
  if (lbl) lbl.textContent = "Nota da visita" + (F.quem.di && F.quem.tati ? " (casal)" : "");
  atualizaTotais();
}
function onInput(e) {
  const el = e.target, id = el.id;
  if (id === "busca") { ui.busca = el.value; renderRanking(); return; }
  if (F) {
    if (id === "vNome") { F.nome = el.value; $("#vSugs").innerHTML = htmlSugs(); $("#vNovo").innerHTML = htmlNovo(); return; }
    if (id === "vData") F.data = el.value;
    else if (id === "vGasto") F.gasto = el.value;
    else if (id === "vPed") F.pedidos = el.value;
    else if (id === "vObs") F.obs = el.value;
    else if (id === "nCoz") F.novo.cozinha = el.value;
    else if (id === "nBai") F.novo.bairro = el.value;
    else if (id === "nRes") F.novo.reserva = el.checked;
  }
  if (R) {
    if (id === "rNome") R.nome = el.value;
    else if (id === "rCoz") R.cozinha = el.value;
    else if (id === "rBai") R.bairro = el.value;
    else if (id === "rComo") R.comoReservar = el.value;
    else if (id === "rLink") R.link = el.value;
    else if (id === "rObs") R.obs = el.value;
    else if (id === "rRes") { R.reserva = el.checked; $("#rComoBox").hidden = !el.checked; }
  }
}
function onChange(e) {
  const el = e.target, id = el.id;
  if (id === "fCoz") { ui.cozinha = el.value; renderRanking(); }
  else if (id === "fRes") { ui.reserva = el.value; renderRanking(); }
  else if (id === "fOrd") { ui.ordem = el.value; renderRanking(); }
  else if (id === "cfgRecentes") mutate({ m: "PUT", p: "config/recentes", b: el.checked });
  else if (id === "nome-di" || id === "nome-tati") {
    const p = id.slice(5);
    const v = el.value.trim().slice(0, 20) || (p === "di" ? "Di" : "Tati");
    if (v !== nomeDe(p)) mutate({ m: "PUT", p: "config/nomes/" + p, b: v });
  }
  else if (id === "importFile") { if (el.files && el.files[0]) importar(el.files[0]); el.value = ""; }
  else if (id === "nRes" || id === "rRes") onInput(e);
}

/* ---------- versão nova do app ----------
   O celular costuma só RETOMAR o app da memória (não recarrega), e o GitHub Pages manda guardar os arquivos
   por 10 min — dez/2026 o Diogo abriu depois de publicado e "não mudou absolutamente nada". Agora: ao voltar
   pro app, pergunta se há service worker novo (toda publicação sobe o CACHE do sw.js); quando o novo assume,
   recarrega — na hora se nada estiver aberto; senão assim que o painel fechar e o "Desfazer" sumir
   (não perde formulário pela metade nem a chance de desfazer). */
let versaoNova = false;
function recarregarSePuder() {
  if (versaoNova && $("#sheet").hidden && $("#undo").hidden) location.reload();
}
function registrarSW() {
  if (!("serviceWorker" in navigator)) return;
  const tinhaSW = !!navigator.serviceWorker.controller; // 1ª instalação não é "versão nova"
  // Só recarrega se a troca de SW veio da checagem ao VOLTAR pro app (aí a página aberta é velha). A troca que
  // o próprio navegador faz ao abrir o app chega com a página já nova (o SW busca a rede) — recarregar seria à toa.
  let procurando = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!tinhaSW || !procurando || versaoNova) return;
    versaoNova = true;
    recarregarSePuder();
  });
  navigator.serviceWorker.register("sw.js").then((reg) => {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      procurando = true;
      reg.update().catch(() => {});
    });
  }).catch(() => {});
}

/* ============================================================
   Boot
   ============================================================ */
function boot() {
  try { const q = localStorage.getItem(LS_QUEM); if (q === "casal" || PESSOAS.includes(q)) ui.quem = q; } catch (e) {}
  $("#fOrd").innerHTML = Object.entries(ORDENS).map(([k, n]) => `<option value="${k}">${n}</option>`).join("");
  aplicarTema();
  if (mqEscuro) {
    const f = () => { if (temaSalvo() === "auto") aplicarTema(); };
    if (mqEscuro.addEventListener) mqEscuro.addEventListener("change", f); else if (mqEscuro.addListener) mqEscuro.addListener(f);
  }
  document.addEventListener("click", onClick);
  document.addEventListener("input", onInput);
  document.addEventListener("change", onChange);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });
  window.addEventListener("popstate", onPop);

  loadLocal();
  normalize();
  render();                       // pinta na hora com a cópia do aparelho
  pull().then(() => flush());     // depois busca a nuvem e envia o que ficou pendente

  document.addEventListener("visibilitychange", () => { if (!document.hidden) { flush(); pull(); } });
  window.addEventListener("online", () => { flush().then(syncCheck); });
  window.addEventListener("offline", () => { cloudOk = false; syncTag(); });
  setInterval(() => { if (!document.hidden) syncCheck(); }, POLL_MS);

  registrarSW();
}
boot();
