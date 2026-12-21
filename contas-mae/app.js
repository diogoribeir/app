/* Contas da Mãe — despesas da mãe divididas entre Diogo, Aline e Henrique.
   Telas: Mês (quem paga o quê neste mês + marcar pago) · Divisão (quanto cada um arca no ano e o acerto pra
   ficar igual, estilo Splitwise) · Contas (as contas fixas: valor, mensal/anual, responsável/rodízio, período).
   Sincronização: Realtime Database via REST (Receita 1), sem login — os três usam pelo mesmo link.
   Uma chave por conta (contas/<id>) e por conta em cada mês (meses/<aaaa-mm>/<id>), então duas pessoas
   marcando coisas diferentes ao mesmo tempo não apagam uma à outra. localStorage = cópia offline + fila. */
"use strict";

const SYNC_URL = "https://apps-4b887-default-rtdb.firebaseio.com/planos/contas-mae-k7q2x9";
const LS_STATE = "contasmae:state";
const LS_OUTBOX = "contasmae:outbox";
const LS_TEMA = "contasmae:tema";
const LS_TAB = "contasmae:tab";
const LS_EU = "contasmae:eu";
const POLL_MS = 10000;
const P = ["di", "li", "hen"];
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const MES3 = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/* Contas iniciais (dez/2026, passadas pelo Diogo). Ids fixos: semear duas vezes não duplica. */
const SEED = {
  "c-luz":      { nome: "Luz", emoji: "💡", valor: 140, freq: "mensal", resp: "di", ini: "2027-01", ordem: 1 },
  "c-internet": { nome: "Internet", emoji: "📶", valor: 100, freq: "mensal", resp: "di", ini: "2027-01", ordem: 2 },
  "c-alim":     { nome: "Alimentação", emoji: "🛒", valor: 967, freq: "mensal", resp: "di", ini: "2027-01", ordem: 3 },
  "c-hosp":     { nome: "Hospital", emoji: "🏥", valor: 5000.07, freq: "mensal", resp: "di", div: true, ini: "2027-01", fim: "2027-09", ordem: 4 },
  "c-prevent":  { nome: "Prevent Senior", emoji: "🩺", valor: 1666.48, freq: "mensal", resp: "rodizio", ciclo: ["di", "li", "hen"], ini: "2027-01", ordem: 5 },
  "c-pilates":  { nome: "Pilates", emoji: "🧘", valor: 74, freq: "mensal", resp: "li", ini: "2027-01", ordem: 6 },
  "c-cemit":    { nome: "Cemitério", emoji: "🕊️", valor: null, freq: "anual", mes: 1, resp: "li", ini: "2027-01", ordem: 7 }
};
const CONFIG_PADRAO = { nomes: { di: "Diogo", li: "Aline", hen: "Henrique" }, semeado: true };

let S = { contas: {}, meses: {}, config: null };
let lastAt = null, cloudOk = null, localRev = 0;
const hoje = new Date();
const YM_HOJE = ymDe(hoje.getFullYear(), hoje.getMonth() + 1);
const ui = { tab: "mes", ym: null, ano: null, ate: "ano" };
let eu = null; // quem usa este celular (di | li | hen): as contas dele/dela vêm primeiro
let sheet = null; // { t: "linha", ym, cid } | { t: "conta", cid|null }
let undoFn = null, undoTimer = null, toastTimer = null;

/* ---------- utilidades ---------- */
const $ = (s) => document.querySelector(s);
const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
const fmtBRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
function brl(v) { return v == null || isNaN(v) ? "—" : fmtBRL.format(v); }
function brl0(v) { return fmtBRL.format(Math.round(v)).replace(/,00$/, ""); }
const cent = (v) => Math.round(v * 100) / 100;
function parseValor(s) {
  s = String(s == null ? "" : s).trim().replace(/[R$\s]/g, "");
  if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const v = parseFloat(s);
  return isNaN(v) || v < 0 ? NaN : cent(v);
}
function valorInput(v) { return v == null ? "" : String(v.toFixed(2)).replace(".", ","); }
function ymDe(a, m) { return a + "-" + String(m).padStart(2, "0"); }
function ymParts(ym) { const [a, m] = ym.split("-").map(Number); return { a, m }; }
function ymAdd(ym, n) { const { a, m } = ymParts(ym); const t = a * 12 + (m - 1) + n; return ymDe(Math.floor(t / 12), (t % 12) + 1); }
function ymDiff(a, b) { const x = ymParts(a), y = ymParts(b); return (y.a * 12 + y.m) - (x.a * 12 + x.m); }
function ymNome(ym) { const { a, m } = ymParts(ym); return MESES[m - 1].replace(/^./, (c) => c.toUpperCase()) + " " + a; }
function ymCurto(ym) { const { a, m } = ymParts(ym); return MES3[m - 1] + "/" + String(a).slice(2); }
function uid() { return "c-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function nome(p) { return (S.config && S.config.nomes && S.config.nomes[p]) || CONFIG_PADRAO.nomes[p]; }
function ini(p) { return nome(p).trim().charAt(0).toUpperCase() || "?"; }
function pill(p) { return `<span class="pill ${p}" aria-hidden="true">${esc(ini(p))}</span>`; }
function lista(ps) { const n = ps.map(nome); return n.length <= 1 ? n.join("") : n.slice(0, -1).join(", ") + " e " + n[n.length - 1]; }

/* ---------- regras das contas ---------- */
function contasOrdenadas() {
  return Object.entries(S.contas).map(([id, c]) => Object.assign({ id }, c))
    .sort((a, b) => (a.ordem || 99) - (b.ordem || 99) || a.nome.localeCompare(b.nome));
}
function ativaEm(c, ym) {
  if (!c.ini || ym < c.ini) return false;
  if (c.fim && ym > c.fim) return false;
  return c.freq === "anual" ? ymParts(ym).m === (c.mes || 1) : true;
}
function respPadrao(c, ym) {
  if (c.resp !== "rodizio") return c.resp;
  const ciclo = Array.isArray(c.ciclo) && c.ciclo.length ? c.ciclo : P;
  const passo = c.freq === "anual" ? ymParts(ym).a - ymParts(c.ini).a : ymDiff(c.ini, ym);
  return ciclo[((passo % ciclo.length) + ciclo.length) % ciclo.length];
}
function entrada(ym, cid) { return (S.meses[ym] && S.meses[ym][cid]) || {}; }
/* tudo o que vale para uma conta num mês, já com o que foi ajustado só nele */
function noMes(c, ym) {
  const e = entrada(ym, c.id);
  const resp = P.includes(e.resp) ? e.resp : respPadrao(c, ym);
  const valor = typeof e.valor === "number" ? e.valor : (typeof c.valor === "number" ? c.valor : null);
  const parcela = c.fim && c.freq !== "anual" ? { n: ymDiff(c.ini, ym) + 1, de: ymDiff(c.ini, c.fim) + 1 } : null;
  return { c, e, resp, valor, div: !!c.div, parcela, ajustado: P.includes(e.resp) || typeof e.valor === "number" };
}
/* linhas do mês por pessoa: conta própria, parte da dividida, ou repasse de dividida */
function linhasDoMes(ym) {
  const L = [];
  for (const c of contasOrdenadas()) {
    if (!ativaEm(c, ym)) continue;
    const x = noMes(c, ym);
    if (!x.div) {
      L.push({ k: c.id, x, p: x.resp, tipo: "conta", valor: x.valor, pago: !!x.e.pago });
    } else {
      const parte = x.valor == null ? null : cent(x.valor / 3);
      L.push({ k: c.id, x, p: x.resp, tipo: "parte", valor: parte, pago: !!x.e.pago });
      for (const p of P) if (p !== x.resp) {
        L.push({ k: c.id + ":" + p, x, p, tipo: "repasse", valor: parte, pago: !!(x.e.rep && x.e.rep[p]) });
      }
    }
  }
  return L;
}
/* quanto cada pessoa arca num conjunto de meses (contas sem valor ficam de fora e são avisadas) */
function arcaNosMeses(yms) {
  const r = { total: 0, por: { di: 0, li: 0, hen: 0 }, meses: [], semValor: new Set() };
  for (const ym of yms) {
    const m = { ym, total: 0, por: { di: 0, li: 0, hen: 0 } };
    for (const l of linhasDoMes(ym)) {
      if (l.valor == null) { r.semValor.add(l.x.c.nome); continue; }
      m.por[l.p] += l.valor; m.total += l.valor;
    }
    P.forEach((p) => { r.por[p] += m.por[p]; });
    r.total += m.total;
    r.meses.push(m);
  }
  return r;
}
/* acerto mínimo pra todo mundo ficar com 1/3 (quem arcou menos passa pra quem arcou mais) */
function acerto(por, total) {
  const cota = total / 3;
  const dev = [], cred = [];
  P.forEach((p) => { const d = cent(por[p] - cota); if (d < -0.5) dev.push({ p, v: -d }); else if (d > 0.5) cred.push({ p, v: d }); });
  dev.sort((a, b) => b.v - a.v); cred.sort((a, b) => b.v - a.v);
  const out = [];
  let i = 0, j = 0;
  while (i < dev.length && j < cred.length) {
    const v = Math.min(dev[i].v, cred[j].v);
    out.push({ de: dev[i].p, para: cred[j].p, v: cent(v) });
    dev[i].v -= v; cred[j].v -= v;
    if (dev[i].v < 0.5) i++;
    if (cred[j].v < 0.5) j++;
  }
  return out;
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
function saveLocal() { try { localStorage.setItem(LS_STATE, JSON.stringify({ S, lastAt })); } catch (e) {} }
function loadLocal() {
  try {
    const raw = localStorage.getItem(LS_STATE);
    if (raw) { const o = JSON.parse(raw); if (o && o.S) { S = o.S; lastAt = o.lastAt ?? null; return true; } }
  } catch (e) {}
  return false;
}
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
function normalize() {
  if (!S || typeof S !== "object") S = {};
  if (!S.contas || typeof S.contas !== "object") S.contas = {};
  if (!S.meses || typeof S.meses !== "object") S.meses = {};
  for (const [id, c] of Object.entries(S.contas)) {
    if (!c || typeof c !== "object" || !c.nome) { delete S.contas[id]; continue; }
    if (c.freq !== "anual") c.freq = "mensal";
    if (!P.includes(c.resp) && c.resp !== "rodizio") c.resp = "di";
    if (!/^\d{4}-\d{2}$/.test(c.ini || "")) c.ini = "2027-01";
    if (c.fim && !/^\d{4}-\d{2}$/.test(c.fim)) delete c.fim;
  }
}
function mutate(ops) {
  if (!Array.isArray(ops)) ops = [ops];
  if (!ops.length) return;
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
      try { await api(q[0].m, q[0].p, q[0].b); } catch (e) { cloudOk = false; break; }
      const q2 = getOutbox(); q2.shift(); setOutbox(q2);
      enviados++;
    }
    if (enviados) {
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
      try { data = await api("GET", ""); } catch (e) { cloudOk = false; syncTag(); return false; }
      if (rev !== localRev) continue;
      data = data && typeof data === "object" ? data : {};
      const novo = { contas: data.contas || {}, meses: data.meses || {}, config: data.config || null };
      getOutbox().forEach((op) => applyOp(novo, op));
      const semear = !novo.config;
      S = novo;
      normalize();
      lastAt = data._at ?? null;
      cloudOk = true;
      saveLocal();
      if (semear) semearNuvem(); else render();
      return true;
    }
    return false;
  })();
  return pulling.finally(() => { pulling = null; syncTag(); });
}
/* 1ª vez (nuvem vazia): grava as contas iniciais e os nomes */
function semearNuvem() {
  const ops = [];
  for (const [id, c] of Object.entries(SEED)) if (!S.contas[id]) ops.push({ m: "PUT", p: "contas/" + id, b: c });
  ops.push({ m: "PUT", p: "config", b: clone(CONFIG_PADRAO) });
  mutate(ops);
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
  let txt, cls = "";
  if (pend && cloudOk === false) { txt = "offline · a enviar"; cls = "off"; }
  else if (pend) { txt = "enviando…"; cls = "wait"; }
  else if (cloudOk === false) { txt = "offline"; cls = "off"; }
  else if (cloudOk === null) { txt = "carregando…"; cls = "wait"; }
  else txt = "sincronizado ✓";
  el.textContent = txt;
  el.className = "sync " + cls;
}

/* ============================================================
   Telas
   ============================================================ */
function render() {
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === ui.tab));
  const v = $("#view");
  v.innerHTML = ui.tab === "divisao" ? viewDivisao() : ui.tab === "contas" ? viewContas() : viewMes();
  if (sheet) renderSheet();
  syncTag();
}

/* ---------- Mês ---------- */
/* Grade estilo planilha/Tricount: as contas são as linhas e os irmãos as colunas. Na célula de quem paga vai o
   valor e o check (pago / transferido); célula vazia = a pessoa não tem nada naquela conta. Sem total por irmão:
   com o rodízio ele muda todo mês e não diz nada (pedido do Diogo, dez/2026) — a divisão justa é a do ano. */
function viewMes() {
  const ym = ui.ym;
  const L = linhasDoMes(ym);
  const total = L.reduce((s, l) => s + (l.valor || 0), 0);
  const pago = L.reduce((s, l) => s + (l.pago ? l.valor || 0 : 0), 0);
  const nPend = L.filter((l) => !l.pago).length;
  let h = `<div class="per">
    <button class="iconbtn" type="button" data-ym="-1" aria-label="Mês anterior">‹</button>
    <h2>${esc(ymNome(ym))}${ym === YM_HOJE ? "<small>este mês</small>" : ""}</h2>
    <button class="iconbtn" type="button" data-ym="1" aria-label="Próximo mês">›</button>
  </div>`;
  if (!L.length) {
    return h + `<div class="card empty"><p class="et">Nenhuma conta neste mês</p>
      <p class="sub">As contas começam em ${esc(primeiroMes() ? ymNome(primeiroMes()).toLowerCase() : "—")}.</p>
      <div class="btnrow" style="margin-top:14px">${primeiroMes() ? `<button class="btn" type="button" data-irym="${primeiroMes()}">Ir para ${esc(ymCurto(primeiroMes()))}</button>` : ""}<button class="btn ghost" type="button" data-nova>＋ Nova conta</button></div></div>`;
  }
  const pct = total ? Math.round((pago / total) * 100) : 0;
  h += `<div class="card sum">
    <div class="sum-r"><div><p class="lbl">Total do mês</p><p class="big num">${brl(total)}</p></div>
      <div class="sum-3"><p class="lbl">Cada um ÷ 3</p><p class="mid num">${brl(total / 3)}</p></div></div>
    <div class="bar" role="img" aria-label="${pct}% pago"><i style="width:${pct}%"></i></div>
    <div class="row2"><span class="num"><b>${brl(pago)}</b> pago</span><span class="muted">${nPend ? nPend + " a pagar" : "tudo pago ✓"}</span></div>
  </div>`;
  if (!eu) h += `<div class="card ask"><p class="et">Qual é você?</p><p class="sub" style="margin:0 0 10px">Sua coluna fica destacada.</p>${segP("eu", null)}</div>`;
  // uma linha por conta, com a célula de cada irmão
  const rows = [];
  const porConta = {};
  for (const l of L) {
    let r = porConta[l.x.c.id];
    if (!r) { r = porConta[l.x.c.id] = { x: l.x, cel: {} }; rows.push(r); }
    r.cel[l.p] = l;
  }
  const meCls = (p) => (p === eu ? " me " + p : "");
  h += `<div class="grade" role="table" aria-label="Contas de ${esc(ymNome(ym))}">
    <div class="gh" role="row"><span class="gc0" role="columnheader"><span class="sr">Conta</span></span>${P.map((p) =>
      `<span class="gc${meCls(p)}" role="columnheader" aria-label="${esc(nome(p))}${p === eu ? " (você)" : ""}">${pill(p)}<span class="gn" aria-hidden="true">${p === eu ? "Você" : esc(nome(p))}</span></span>`).join("")}</div>
    ${rows.map((r) => linhaGrade(r, meCls)).join("")}
  </div>`;
  return h;
}
function linhaGrade(r, meCls) {
  const { x } = r, c = x.c;
  const meta = [];
  if (x.div) meta.push("÷ 3");
  if (x.parcela) meta.push("parcela\u00a0" + x.parcela.n + "/" + x.parcela.de);
  if (c.resp === "rodizio") meta.push("rodízio");
  if (c.freq === "anual") meta.push("anual");
  if (x.ajustado) meta.push("ajustado");
  if (x.e.obs) meta.push(x.e.obs);
  return `<div class="gr" role="row">
    <button type="button" class="gc0" role="rowheader" data-linha="${esc(c.id)}" aria-label="${esc(c.nome)}: detalhes">
      <span class="gnm">${esc(c.nome)}</span>${meta.length ? `<span class="meta">${esc(meta.join(" · "))}</span>` : ""}</button>
    ${P.map((p) => `<span class="gc${meCls(p)}" role="cell">${celula(r.cel[p], p)}</span>`).join("")}
  </div>`;
}
function celula(l, p) {
  if (!l) return "";
  const c = l.x.c;
  const rot = l.tipo === "repasse" ? "transferido para " + nome(l.x.resp) : l.tipo === "parte" ? "boleto pago" : "pago";
  if (l.valor == null) {
    return `<button type="button" class="cel sem" data-linha="${esc(c.id)}" aria-label="${esc(c.nome)}: definir valor"><span class="v">definir</span><span class="v2">valor</span></button>`;
  }
  return `<button type="button" class="cel${l.pago ? " on" : ""}" data-chk="${esc(l.k)}" aria-pressed="${l.pago}" aria-label="${esc(c.nome)}, ${esc(nome(p))}, ${esc(brl(l.valor))}: ${esc(rot)}">
    <span class="v num">${esc(brl(l.valor).replace(/^R\$\s?/, ""))}</span><i class="ck" aria-hidden="true"></i></button>`;
}
function primeiroMes() {
  const cs = contasOrdenadas();
  return cs.length ? cs.map((c) => c.ini).sort()[0] : null;
}

/* ---------- Divisão ---------- */
function viewDivisao() {
  const ano = ui.ano;
  const anoHoje = hoje.getFullYear();
  let yms = Array.from({ length: 12 }, (_, i) => ymDe(ano, i + 1));
  const temAte = ano === anoHoje;
  if (temAte && ui.ate === "ate") yms = yms.filter((ym) => ym <= YM_HOJE);
  const r = arcaNosMeses(yms);
  const cota = r.total / 3;
  let h = `<div class="per">
    <button class="iconbtn" type="button" data-ano="-1" aria-label="Ano anterior">‹</button>
    <h2>${ano}</h2>
    <button class="iconbtn" type="button" data-ano="1" aria-label="Próximo ano">›</button>
  </div>`;
  if (temAte) h += `<div class="seg wide" role="group" aria-label="Período">
    <button type="button" class="${ui.ate !== "ate" ? "on" : ""}" data-ate="ano">Ano todo</button>
    <button type="button" class="${ui.ate === "ate" ? "on" : ""}" data-ate="ate">Até ${esc(MES3[hoje.getMonth()])}</button></div>`;
  if (!r.total) return h + `<div class="card empty"><p class="et">Nenhum gasto em ${ano}</p><p class="sub">Nenhuma conta com valor neste período.</p></div>`;
  h += `<div class="card sum">
    <div class="sum-r"><div><p class="lbl">Gasto com a mãe${temAte && ui.ate === "ate" ? " até agora" : " no ano"}</p><p class="big num">${brl(r.total)}</p></div>
      <div class="sum-3"><p class="lbl">Cada um ÷ 3</p><p class="mid num">${brl(cota)}</p></div></div>
    <p class="sub num">média de ${brl(r.total / yms.length)} por mês</p>
    ${r.semValor.size ? `<p class="note">Sem valor, fora da conta: ${esc([...r.semValor].join(", "))}</p>` : ""}
  </div>`;
  // quanto cada um arca: os irmãos em colunas, com o quanto falta/sobra para a cota (estilo Splitwise)
  h += `<div class="card"><p class="lbl">Quanto cada um arca</p><div class="cols3">` + P.map((p) => {
    const d = cent(r.por[p] - cota);
    const cls = Math.abs(d) < 0.5 ? "zero" : d > 0 ? "mais" : "menos";
    const txt = cls === "zero" ? "na cota ✓" : d > 0 ? "recebe " + brl0(d) : "passa " + brl0(-d);
    return `<div class="pcol${p === eu ? " me" : ""}">${pill(p)}<span class="gn">${esc(nome(p))}</span>
      <span class="v num">${brl0(r.por[p])}</span><span class="d ${cls} num">${txt}</span></div>`;
  }).join("") + `</div></div>`;
  const tr = acerto(r.por, r.total);
  h += `<div class="card"><p class="lbl">Para ficar igual</p>` + (tr.length ? tr.map((t) =>
    `<div class="tr"><span class="who"><span><b>${esc(nome(t.de))}</b> <span class="arrow" aria-label="passa para">→</span> <b>${esc(nome(t.para))}</b></span><small class="num">≈ ${brl0(t.v / yms.length)} por mês</small></span>
      <span class="v num">${brl(t.v)}</span></div>`).join("")
    : `<p class="sub" style="margin:4px 0 0">Está dividido igual entre os três ✓</p>`) +
    (tr.length ? `<p class="hint">Ou troque o responsável de alguma conta (aba Contas) até a diferença sumir.</p>` : "") + `</div>`;
  const mx = Math.max(...r.meses.map((q) => q.total)) || 1;
  h += `<div class="card"><p class="lbl">Mês a mês</p>` + r.meses.map((m) =>
    `<div class="mm"><button type="button" class="link" data-irym="${m.ym}" aria-label="Abrir ${esc(ymNome(m.ym))}">${esc(MES3[ymParts(m.ym).m - 1])}</button>
      <div class="bar${m.total ? "" : " vazio"}">${P.filter((p) => m.por[p] > 0).map((p) => `<i class="${p}" style="width:${(m.por[p] / mx) * 100}%"></i>`).join("")}</div>
      <span class="t num">${m.total ? brl0(m.total) : "—"}</span></div>`).join("") +
    `<div class="legend">${P.map((p) => `<span class="${p}">${esc(nome(p))}</span>`).join("")}</div></div>`;
  return h;
}

/* ---------- Contas ---------- */
function descResp(c) {
  if (c.resp === "rodizio") return "rodízio " + (c.ciclo || P).map(ini).join("→");
  return nome(c.resp) + (c.div ? " paga · dividida ÷3" : "");
}
function linhaConta(c) {
  const per = [];
  if (c.freq === "anual") per.push("todo " + MESES[(c.mes || 1) - 1]);
  if (c.ini > YM_HOJE) per.push("desde " + ymCurto(c.ini));
  if (c.fim) per.push("até " + ymCurto(c.fim));
  const val = typeof c.valor === "number" ? `<span class="val num">${brl(c.valor)}</span>` : `<span class="val sem">definir valor</span>`;
  const encerrada = c.fim && c.fim < YM_HOJE;
  return `<div class="it"><button type="button" class="tap" data-conta="${esc(c.id)}">
    <span class="emo" aria-hidden="true">${esc(c.emoji || "•")}</span>
    <span class="tx"><span class="nm">${esc(c.nome)}${encerrada ? " (encerrada)" : ""}</span><span class="meta">${esc([descResp(c)].concat(per).join(" · "))}</span></span>${val}<span class="chev" aria-hidden="true">›</span></button></div>`;
}
function viewContas() {
  const cs = contasOrdenadas();
  const men = cs.filter((c) => c.freq !== "anual"), anu = cs.filter((c) => c.freq === "anual");
  const tema = temaSalvo();
  let h = `<div class="sect"><h3>Mensais<small>${men.length}</small></h3><button class="btn ghost sm" type="button" data-nova>＋ Nova conta</button></div>`;
  h += men.length ? `<div class="card list">${men.map(linhaConta).join("")}</div>` : `<div class="card"><p class="sub" style="margin:0">Nenhuma conta mensal.</p></div>`;
  h += `<div class="sect"><h3>Anuais<small>${anu.length}</small></h3></div>`;
  h += anu.length ? `<div class="card list">${anu.map(linhaConta).join("")}</div>` : `<div class="card"><p class="sub" style="margin:0">Nenhuma conta anual.</p></div>`;
  h += `<div class="sect"><h3>Ajustes</h3></div><div class="card">
    <div class="fld"><span class="fl">Nomes</span><div style="display:grid;gap:8px">${P.map((p) =>
      `<input type="text" data-nome="${p}" value="${esc(nome(p))}" aria-label="Nome (${p})" maxlength="24" autocomplete="off" />`).join("")}</div></div>
    <div class="fld"><span class="fl">Este celular é de</span>${segP("eu", eu)}</div>
    <div class="fld"><span class="fl">Tema</span><div class="seg" role="group" aria-label="Tema">
      ${[["auto", "Automático"], ["claro", "Claro"], ["escuro", "Escuro"]].map(([k, t]) => `<button type="button" class="${tema === k ? "on" : ""}" data-tema="${k}">${t}</button>`).join("")}</div></div>
    <div class="fld" style="margin-bottom:0"><span class="fl">Backup</span><div class="btnrow">
      <button class="btn ghost sm" type="button" data-exportar>Exportar</button>
      <button class="btn ghost sm" type="button" data-importar>Importar</button></div>
      <p class="help">Os três usam pelo mesmo link e tudo sincroniza sozinho.</p></div>
  </div>`;
  return h;
}

/* ============================================================
   Painel de baixo
   ============================================================ */
function abrirSheet(s) {
  const novo = !sheet;
  sheet = s;
  if (novo) try { history.pushState({ sheet: 1 }, ""); } catch (e) {}
  renderSheet();
  $("#sheet").hidden = false; $("#sheetBg").hidden = false;
  const f = $("#sheet input:not([type=hidden])");
  if (f && s.t === "conta" && !s.cid) setTimeout(() => f.focus(), 50);
}
function fecharSheet(viaHistorico) {
  if (!sheet) return;
  sheet = null;
  $("#sheet").hidden = true; $("#sheetBg").hidden = true; $("#sheet").innerHTML = "";
  if (!viaHistorico) try { if (history.state && history.state.sheet) history.back(); } catch (e) {}
}
function segP(attr, atual, extra) {
  return `<div class="seg" role="group">${P.map((p) => `<button type="button" class="${atual === p ? "on" : ""}" data-${attr}="${p}">${esc(nome(p))}</button>`).join("")}${extra || ""}</div>`;
}
function renderSheet() {
  const el = $("#sheet");
  if (sheet.t === "linha") el.innerHTML = sheetLinha();
  else if (sheet.t === "conta") el.innerHTML = sheetConta();
}
function sheetLinha() {
  const c = Object.assign({ id: sheet.cid }, S.contas[sheet.cid]);
  if (!S.contas[sheet.cid]) { sheet = null; return ""; }
  const ym = sheet.ym, x = noMes(c, ym);
  const d = sheet.d || (sheet.d = { valor: typeof x.e.valor === "number" ? x.e.valor : null, resp: P.includes(x.e.resp) ? x.e.resp : null, obs: x.e.obs || "" });
  const respAgora = d.resp || respPadrao(c, ym);
  const outros = P.filter((p) => p !== respAgora);
  let h = `<div class="grab"></div><h2>${esc((c.emoji ? c.emoji + " " : "") + c.nome)}</h2>
    <p class="shsub">${esc(ymNome(ym))}${x.parcela ? " · parcela " + x.parcela.n + " de " + x.parcela.de : ""}</p>`;
  const chkRow = (p, titulo, sub, val, chave, on, rot) => `<div class="it">${pill(p)}<span class="tx"><b>${esc(titulo)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>
      ${val == null ? "" : `<span class="val num">${brl(val)}</span>`}
      <button type="button" class="chk${on ? " on" : ""}" data-chk="${esc(chave)}" aria-pressed="${on}" aria-label="${esc(rot)}"><i></i></button></div>`;
  if (x.div) {
    const v = x.valor, parte = v == null ? null : cent(v / 3);
    h += `<div class="boleto"><div><p class="lbl">Boleto</p><b class="num">${brl(v)}</b></div><div><p class="lbl">Cada um ÷ 3</p><b class="num">${brl(parte)}</b></div></div>
      <p class="hint" style="margin:0 0 14px">${esc(nome(respAgora))} paga o boleto; ${esc(lista(outros))} transferem a parte deles para ${esc(nome(respAgora))}.</p>`;
    h += `<div class="fld"><span class="fl">Situação</span><div class="stl">
      ${chkRow(respAgora, nome(respAgora), x.e.pago ? "boleto pago" : "paga o boleto", parte, c.id, !!x.e.pago, "Boleto pago por " + nome(respAgora))}
      ${outros.map((p) => { const on = !!(x.e.rep && x.e.rep[p]); return chkRow(p, nome(p), on ? "transferiu" : "transfere p/ " + nome(respAgora), parte, c.id + ":" + p, on, nome(p) + " transferiu"); }).join("")}
    </div></div>`;
  } else {
    h += `<div class="fld"><span class="fl">Situação</span><div class="stl">
      ${chkRow(respAgora, nome(respAgora), x.e.pago ? "pago" : "a pagar", x.valor, c.id, !!x.e.pago, "Pago por " + nome(respAgora))}
    </div></div>`;
  }
  h += `<div class="fld"><label for="lValor">Valor ${x.div ? "do boleto " : ""}neste mês</label>
      <input id="lValor" type="text" inputmode="decimal" placeholder="${esc(typeof c.valor === "number" ? valorInput(c.valor) : "0,00")}" value="${esc(valorInput(d.valor))}" autocomplete="off" />
      <p class="help">${typeof c.valor === "number" ? "Vazio = o valor de sempre (" + brl(c.valor) + "). " : ""}Use quando a conta vier diferente (ex.: luz).</p></div>
    <div class="fld"><span class="fl">${x.div ? "Quem paga o boleto" : "Quem paga"} neste mês</span>${segP("lresp", respAgora)}
      ${d.resp && d.resp !== respPadrao(c, ym) ? `<p class="help">Normalmente é ${esc(nome(respPadrao(c, ym)))}. <button type="button" class="link" data-lrespreset>Voltar ao normal</button></p>` : ""}</div>
    <div class="fld"><label for="lObs">Observação</label><input id="lObs" type="text" value="${esc(d.obs)}" maxlength="80" placeholder="opcional" autocomplete="off" /></div>
    <div class="actions"><button class="btn full" type="button" data-lsalvar>Salvar</button>
      <button class="link" type="button" data-conta="${esc(c.id)}">Editar a conta (todos os meses)</button>
      <button class="btn ghost full" type="button" data-fechar>Fechar</button></div>`;
  return h;
}
function sheetConta() {
  const atual = sheet.cid ? S.contas[sheet.cid] : null;
  if (sheet.cid && !atual) { sheet = null; return ""; }
  const d = sheet.d || (sheet.d = atual ? Object.assign({ valorTxt: valorInput(atual.valor) }, clone(atual))
    : { nome: "", emoji: "", valorTxt: "", freq: "mensal", mes: hoje.getMonth() + 1, resp: "di", div: false, ini: ui.ym || YM_HOJE, fim: "" });
  const v = parseValor(d.valorTxt);
  const rod = d.resp === "rodizio";
  const ciclo = Array.isArray(d.ciclo) && d.ciclo.length ? d.ciclo : P;
  let h = `<div class="grab"></div><h2>${atual ? "Editar conta" : "Nova conta"}</h2><p class="shsub">Vale para todos os meses; um mês diferente se ajusta na aba Mês.</p>
    <div class="two" style="grid-template-columns:1fr 84px">
      <div class="fld"><label for="cNome">Nome</label><input id="cNome" type="text" value="${esc(d.nome)}" maxlength="40" placeholder="Ex.: Farmácia" autocomplete="off" /></div>
      <div class="fld"><label for="cEmoji">Ícone</label><input id="cEmoji" type="text" value="${esc(d.emoji || "")}" maxlength="4" placeholder="💊" autocomplete="off" style="text-align:center" /></div>
    </div>
    <div class="fld"><label for="cValor">Valor${d.div ? " total (o boleto inteiro)" : ""}</label>
      <input id="cValor" type="text" inputmode="decimal" value="${esc(d.valorTxt)}" placeholder="0,00" autocomplete="off" />
      <p class="help" id="cValorHelp">${isNaN(v) ? "Valor inválido." : v == null ? "Sem valor ainda: fica fora das contas até você preencher." : d.div ? "Cada um: " + brl(v / 3) : brl(v)}</p></div>
    <div class="fld"><span class="fl">Frequência</span><div class="seg" role="group">
      <button type="button" class="${d.freq !== "anual" ? "on" : ""}" data-cfreq="mensal">Mensal</button>
      <button type="button" class="${d.freq === "anual" ? "on" : ""}" data-cfreq="anual">Anual</button></div></div>
    ${d.freq === "anual" ? `<div class="fld"><label for="cMes">Mês de pagar</label><select id="cMes">${MESES.map((m, i) => `<option value="${i + 1}"${(d.mes || 1) === i + 1 ? " selected" : ""}>${m}</option>`).join("")}</select></div>` : ""}
    <div class="fld"><span class="fl">Quem paga</span>${segP("cresp", d.resp, `<button type="button" class="${rod ? "on" : ""}" data-cresp="rodizio">Rodízio</button>`)}
      ${rod ? `<p class="help">${esc(ciclo.map(nome).join(" → "))}, ${d.freq === "anual" ? "um ano cada" : "um mês cada"}, começando em ${esc(ymCurto(d.ini || YM_HOJE))}.</p>
        <div class="fld" style="margin:8px 0 0"><span class="fl">Começa com</span>${segP("cciclo", ciclo[0])}</div>` : ""}</div>
    ${!rod ? `<div class="fld"><span class="fl">Dividir entre os três?</span><div class="seg" role="group">
      <button type="button" class="${!d.div ? "on" : ""}" data-cdiv="0">Não, só ${esc(nome(d.resp))}</button>
      <button type="button" class="${d.div ? "on" : ""}" data-cdiv="1">Sim, ÷ 3</button></div>
      ${d.div ? `<p class="help">${esc(nome(d.resp))} paga o boleto e os outros dois repassam a parte deles todo mês.</p>` : ""}</div>` : ""}
    <div class="two">
      <div class="fld"><label for="cIni">Começa em</label><input id="cIni" type="month" value="${esc(d.ini || "")}" /></div>
      <div class="fld"><label for="cFim">Termina em</label><input id="cFim" type="month" value="${esc(d.fim || "")}" /></div>
    </div>
    <p class="help" style="margin:-6px 0 14px">Sem data de término = continua para sempre.</p>
    <div class="actions"><button class="btn full" type="button" data-csalvar>${atual ? "Salvar" : "Adicionar conta"}</button>
      ${atual ? `<button class="btn danger full" type="button" data-cexcluir>Excluir conta</button>` : ""}
      <button class="btn ghost full" type="button" data-fechar>Cancelar</button></div>`;
  return h;
}
function lerFormConta() {
  const d = sheet.d;
  const g = (id) => { const e = document.getElementById(id); return e ? e.value : undefined; };
  if (g("cNome") !== undefined) d.nome = g("cNome");
  if (g("cEmoji") !== undefined) d.emoji = g("cEmoji");
  if (g("cValor") !== undefined) d.valorTxt = g("cValor");
  if (g("cMes") !== undefined) d.mes = Number(g("cMes"));
  if (g("cIni") !== undefined) d.ini = g("cIni");
  if (g("cFim") !== undefined) d.fim = g("cFim");
}
function lerFormLinha() {
  const d = sheet.d;
  const v = document.getElementById("lValor"), o = document.getElementById("lObs");
  if (v) d.valorTxt = v.value;
  if (o) d.obs = o.value;
}

/* ============================================================
   Ações
   ============================================================ */
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}
function pushUndo(label, fn) {
  undoFn = fn;
  $("#undoTxt").textContent = label; $("#undo").hidden = false;
  clearTimeout(undoTimer); undoTimer = setTimeout(hideUndo, 15000);
}
function hideUndo() { $("#undo").hidden = true; undoFn = null; recarregarSePuder(); }

function marcar(chave, ym) {
  const [cid, p] = chave.split(":");
  const e = entrada(ym, cid);
  if (p) mutate({ m: "PUT", p: `meses/${ym}/${cid}/rep/${p}`, b: (e.rep && e.rep[p]) ? null : true });
  else mutate({ m: "PUT", p: `meses/${ym}/${cid}/pago`, b: e.pago ? null : true });
}
function salvarLinha() {
  lerFormLinha();
  const { ym, cid, d } = sheet;
  const c = S.contas[cid];
  let valor = d.valorTxt === undefined ? d.valor : parseValor(d.valorTxt);
  if (Number.isNaN(valor)) { toast("Valor inválido"); return; }
  if (valor === c.valor) valor = null;
  const padrao = respPadrao(Object.assign({ id: cid }, c), ym);
  const resp = d.resp && d.resp !== padrao ? d.resp : null;
  const obs = (d.obs || "").trim() || null;
  mutate({ m: "PATCH", p: `meses/${ym}/${cid}`, b: { valor, resp, obs } });
  fecharSheet();
  toast("Salvo");
}
function salvarConta() {
  lerFormConta();
  const d = sheet.d;
  const nomeC = (d.nome || "").trim();
  if (!nomeC) { toast("Dê um nome à conta"); document.getElementById("cNome").focus(); return; }
  const valor = parseValor(d.valorTxt);
  if (Number.isNaN(valor)) { toast("Valor inválido"); return; }
  if (!/^\d{4}-\d{2}$/.test(d.ini || "")) { toast("Escolha o mês de início"); return; }
  if (d.fim && d.fim < d.ini) { toast("O término vem antes do início"); return; }
  const id = sheet.cid || uid();
  const prev = S.contas[id];
  const c = { nome: nomeC, emoji: (d.emoji || "").trim() || null, valor, freq: d.freq === "anual" ? "anual" : "mensal", resp: d.resp, ini: d.ini,
    ordem: prev ? prev.ordem : Math.max(0, ...Object.values(S.contas).map((x) => x.ordem || 0)) + 1 };
  if (c.freq === "anual") c.mes = d.mes || 1;
  if (d.fim) c.fim = d.fim;
  if (c.resp === "rodizio") c.ciclo = Array.isArray(d.ciclo) && d.ciclo.length ? d.ciclo : P.slice();
  else if (d.div) c.div = true;
  if (!c.emoji) delete c.emoji;
  mutate({ m: "PUT", p: "contas/" + id, b: c });
  fecharSheet();
  toast(prev ? "Conta salva" : "Conta adicionada");
}
function excluirConta() {
  const id = sheet.cid, c = clone(S.contas[id]);
  fecharSheet();
  mutate({ m: "DELETE", p: "contas/" + id });
  pushUndo(`"${c.nome}" excluída`, () => mutate({ m: "PUT", p: "contas/" + id, b: c }));
}

function onClick(e) {
  const t = e.target.closest("button, [data-linha]");
  if (e.target.id === "sheetBg") { fecharSheet(); return; }
  if (!t) return;
  const ds = t.dataset;
  if (ds.tab) { ui.tab = ds.tab; try { localStorage.setItem(LS_TAB, ui.tab); } catch (er) {} render(); window.scrollTo(0, 0); return; }
  if (ds.ym) { ui.ym = ymAdd(ui.ym, Number(ds.ym)); render(); return; }
  if (ds.irym) { ui.ym = ds.irym; ui.tab = "mes"; render(); window.scrollTo(0, 0); return; }
  if (ds.ano) { ui.ano += Number(ds.ano); render(); return; }
  if (ds.ate) { ui.ate = ds.ate; render(); return; }
  if (ds.chk) { marcar(ds.chk, sheet && sheet.t === "linha" ? sheet.ym : ui.ym); return; }
  if (ds.linha) { abrirSheet({ t: "linha", ym: ui.ym, cid: ds.linha }); return; }
  if (ds.conta !== undefined && ds.conta) { const s = { t: "conta", cid: ds.conta }; if (sheet) { sheet = s; renderSheet(); } else abrirSheet(s); return; }
  if (ds.nova !== undefined) { abrirSheet({ t: "conta", cid: null }); return; }
  if (ds.fechar !== undefined) { fecharSheet(); return; }
  if (t.id === "undoBtn") { const f = undoFn; hideUndo(); if (f) f(); return; }
  if (ds.eu) { eu = ds.eu; try { localStorage.setItem(LS_EU, eu); } catch (er) {} render(); return; }
  if (ds.tema) { try { localStorage.setItem(LS_TEMA, ds.tema); } catch (er) {} aplicarTema(); render(); return; }
  if (ds.exportar !== undefined) { exportar(); return; }
  if (ds.importar !== undefined) { importar(); return; }
  if (!sheet) return;
  // painel da linha (mês)
  if (ds.lresp) { lerFormLinha(); sheet.d.resp = ds.lresp; renderSheet(); return; }
  if (ds.lrespreset !== undefined) { lerFormLinha(); sheet.d.resp = null; renderSheet(); return; }
  if (ds.lsalvar !== undefined) { salvarLinha(); return; }
  // painel da conta
  if (ds.cfreq) { lerFormConta(); sheet.d.freq = ds.cfreq; renderSheet(); return; }
  if (ds.cresp) { lerFormConta(); sheet.d.resp = ds.cresp; if (ds.cresp === "rodizio") sheet.d.div = false; renderSheet(); return; }
  if (ds.cciclo) { lerFormConta(); const i = P.indexOf(ds.cciclo); sheet.d.ciclo = P.slice(i).concat(P.slice(0, i)); renderSheet(); return; }
  if (ds.cdiv) { lerFormConta(); sheet.d.div = ds.cdiv === "1"; renderSheet(); return; }
  if (ds.csalvar !== undefined) { salvarConta(); return; }
  if (ds.cexcluir !== undefined) { excluirConta(); return; }
}
function onInput(e) {
  if (e.target.id === "cValor" && sheet && sheet.d) {
    const v = parseValor(e.target.value), h = document.getElementById("cValorHelp");
    if (h) h.textContent = isNaN(v) ? "Valor inválido." : v == null ? "Sem valor ainda: fica fora das contas até você preencher." : sheet.d.div ? "Cada um: " + brl(v / 3) : brl(v);
  }
}
function onChange(e) {
  const n = e.target.dataset && e.target.dataset.nome;
  if (n) {
    const v = e.target.value.trim();
    if (!v) { e.target.value = nome(n); return; }
    mutate({ m: "PUT", p: "config/nomes/" + n, b: v });
  }
}

/* ---------- backup ---------- */
function exportar() {
  const blob = new Blob([JSON.stringify({ app: "contas-mae", em: new Date().toISOString(), contas: S.contas, meses: S.meses, config: S.config }, null, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "contas-mae-" + new Date().toISOString().slice(0, 10) + ".json";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function importar() {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "application/json,.json";
  inp.onchange = async () => {
    try {
      const o = JSON.parse(await inp.files[0].text());
      if (!o || o.app !== "contas-mae" || typeof o.contas !== "object") throw new Error();
      if (!confirm("Substituir as contas e os meses pelos do arquivo? Isso vale para os três.")) return;
      mutate([{ m: "PUT", p: "contas", b: o.contas || {} }, { m: "PUT", p: "meses", b: o.meses || {} }, { m: "PUT", p: "config", b: o.config || clone(CONFIG_PADRAO) }]);
      toast("Backup importado");
    } catch (er) { toast("Arquivo inválido"); }
  };
  inp.click();
}

/* ---------- tema ---------- */
const mqEscuro = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;
function temaSalvo() { try { return localStorage.getItem(LS_TEMA) || "auto"; } catch (e) { return "auto"; } }
function aplicarTema() {
  const t = temaSalvo();
  const esc2 = t === "escuro" || (t === "auto" && mqEscuro && mqEscuro.matches);
  document.documentElement.dataset.tema = esc2 ? "escuro" : "claro";
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.content = esc2 ? "#101216" : "#F5F6F8";
}

/* ---------- versão nova do app: ao voltar pro app, procura SW novo e recarrega ---------- */
let versaoNova = false;
function recarregarSePuder() { if (versaoNova && !sheet && $("#undo").hidden) location.reload(); }
function registrarSW() {
  if (!("serviceWorker" in navigator)) return;
  const tinhaSW = !!navigator.serviceWorker.controller;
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
  try { const x = localStorage.getItem(LS_EU); if (P.includes(x)) eu = x; } catch (e) {}
  try { const t = localStorage.getItem(LS_TAB); if (["mes", "divisao", "contas"].includes(t)) ui.tab = t; } catch (e) {}
  aplicarTema();
  if (mqEscuro) {
    const f = () => { if (temaSalvo() === "auto") { aplicarTema(); } };
    if (mqEscuro.addEventListener) mqEscuro.addEventListener("change", f); else if (mqEscuro.addListener) mqEscuro.addListener(f);
  }
  if (!loadLocal()) { S = { contas: clone(SEED), meses: {}, config: clone(CONFIG_PADRAO) }; } // 1ª abertura: mostra as contas iniciais já
  normalize();
  // abre no mês atual; se as contas ainda não começaram, no 1º mês delas
  const pm = primeiroMes();
  ui.ym = pm && YM_HOJE < pm ? pm : YM_HOJE;
  ui.ano = ymParts(ui.ym).a;
  document.addEventListener("click", onClick);
  document.addEventListener("input", onInput);
  document.addEventListener("change", onChange);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") fecharSheet(); });
  window.addEventListener("popstate", () => { if (sheet) fecharSheet(true); });
  render();
  pull().then(() => flush());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { flush(); syncCheck(); } });
  window.addEventListener("online", () => { flush().then(syncCheck); });
  window.addEventListener("offline", () => { cloudOk = false; syncTag(); });
  setInterval(() => { if (!document.hidden) syncCheck(); }, POLL_MS);
  registrarSW();
}
boot();
