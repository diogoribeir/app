/* Contas da Mãe — as contas da mãe entre Diogo, Aline e Henrique.
   v3 (dez/2026), refeito do zero a pedido: UMA tela, sem abas. O mês (‹ › ou deslizar o dedo) com os irmãos em
   COLUNAS; em cada coluna, só o que aquela pessoa paga no mês: o quê, quanto e um check (pago / transferido).
   A conta em rodízio aparece na coluna de quem é a vez ("↻ vez"). Um total só: o gasto da mãe no mês.
   Detalhe e ajuste de um mês ficam no painel de baixo; as contas fixas, nomes e tema, atrás da engrenagem.
   Sincronização: Realtime Database via REST, sem login — os três usam pelo mesmo link. Uma chave por conta
   (contas/<id>) e por conta em cada mês (meses/<aaaa-mm>/<id>); localStorage = cópia offline + fila de envio. */
"use strict";

const SYNC_URL = "https://apps-4b887-default-rtdb.firebaseio.com/planos/contas-mae-k7q2x9";
const LS_STATE = "contasmae:state";
const LS_OUTBOX = "contasmae:outbox";
const LS_TEMA = "contasmae:tema";
const POLL_MS = 10000;
const P = ["di", "li", "hen"];
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const MES3 = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/* Contas iniciais (dez/2026, passadas pelo Diogo). Ids fixos: semear duas vezes não duplica.
   Hospital: o boleto é 3 × 1.666,69 — o Diogo paga o boleto e a Aline e o Henrique transferem a parte deles. */
const SEED = {
  "c-luz":      { nome: "Luz", emoji: "💡", valor: 140, freq: "mensal", resp: "di", div: true, divIni: "2027-09", ini: "2027-01", ordem: 1 },
  "c-internet": { nome: "Internet", emoji: "📶", valor: 100, freq: "mensal", resp: "di", div: true, divIni: "2027-09", ini: "2027-01", ordem: 2 },
  "c-alim":     { nome: "Alimentação", emoji: "🛒", valor: 967, freq: "mensal", resp: "di", div: true, divIni: "2027-09", ini: "2027-01", ordem: 3 },
  "c-hosp":     { nome: "Hospital", emoji: "🏥", valor: 5000.07, freq: "mensal", resp: "di", div: true, ini: "2027-01", fim: "2027-09", ordem: 4 },
  "c-prevent":  { nome: "Prevent Senior", emoji: "🩺", valor: 1666.48, freq: "mensal", resp: "rodizio", ciclo: ["di", "li", "hen"], ini: "2027-01", ordem: 5 },
  "c-pilates":  { nome: "Pilates", emoji: "🧘", valor: 74, freq: "mensal", resp: "li", cada: true, ini: "2027-01", ordem: 6 },
  "c-cemit":    { nome: "Cemitério", emoji: "🕊️", valor: null, freq: "anual", mes: 1, resp: "li", ini: "2027-01", ordem: 7 }
};
const CONFIG_PADRAO = { migDiv3: true, migPilates: true, migPilatesCada: true, migDivSet27: true, nomes: { di: "Diogo", li: "Aline", hen: "Henrique" }, semeado: true };

let S = { contas: {}, meses: {}, config: null };
let lastAt = null, cloudOk = null, localRev = 0;
const hoje = new Date();
const YM_HOJE = ymDe(hoje.getFullYear(), hoje.getMonth() + 1);
const ui = { view: "mes", ym: null, anim: "" };
let sheet = null; // { t: "card", ym, k } | { t: "conta", cid|null }
let undoFn = null, undoTimer = null, toastTimer = null;

/* ---------- utilidades ---------- */
const $ = (s) => document.querySelector(s);
const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
const cent = (v) => Math.round(v * 100) / 100;
const fmtBRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const fmtN2 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtN0 = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
function brl(v) { return v == null || isNaN(v) ? "—" : fmtBRL.format(v); }
/* valor no cartão: sem "R$" e sem ",00" (o cartão é estreito; o total do topo diz que é real) */
function num(v) { if (v == null || isNaN(v)) return "—"; return Number.isInteger(cent(v)) ? fmtN0.format(v) : fmtN2.format(v); }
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
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function ymNome(ym) { const { a, m } = ymParts(ym); return cap(MESES[m - 1]) + " " + a; }
function ymCurto(ym) { const { a, m } = ymParts(ym); return MES3[m - 1] + "/" + String(a).slice(2); }
function uid() { return "c-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function nome(p) { return (S.config && S.config.nomes && S.config.nomes[p]) || CONFIG_PADRAO.nomes[p]; }
function ini(p) { return nome(p).trim().charAt(0).toUpperCase() || "?"; }
function av(p, sm) { return `<span class="av ${p}${sm ? " sm" : ""}" aria-hidden="true">${esc(ini(p))}</span>`; }
function icon(id, cls) { return `<svg class="ic${cls ? " " + cls : ""}" aria-hidden="true"><use href="#${id}"/></svg>`; }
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
function cicloDe(c) { return Array.isArray(c.ciclo) && c.ciclo.length ? c.ciclo : P; }
function respPadrao(c, ym) {
  if (c.resp !== "rodizio") return c.resp;
  const ciclo = cicloDe(c);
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
  /* divIni: a divisão ÷ 3 só vale a partir desse mês; antes, quem paga paga sozinho */
  const div = !!c.div && c.resp !== "rodizio" && !(c.divIni && ym < c.divIni), cada = !div && !!c.cada && c.resp !== "rodizio";
  return { c, e, resp, valor, div, cada, parcela };
}
/* O que cada pessoa paga no mês. Contas divididas (÷ 3) ficam AGRUPADAS por quem paga os boletos: quem paga vê um
   cartão "Contas ÷ 3" com a parte dele (todos pagam o mesmo); cada um dos outros vê "Para <quem paga>" com a soma das
   partes a transferir. Os cartões de cada conta dividida (boleto/repasse) ficam em `soltos`, para o painel de cada
   uma. O total é o gasto da mãe (as transferências entre irmãos não entram). */
function cardsDoMes(ym) {
  const por = { di: [], li: [], hen: [] }, soltos = [], grupos = {};
  let total = 0;
  for (const c of contasOrdenadas()) {
    if (!ativaEm(c, ym)) continue;
    const x = noMes(c, ym);
    const vez = c.resp === "rodizio";
    if (x.cada) {
      /* "os outros pagam o valor" (Pilates): os outros dois transferem o valor INTEIRO, cada um, para quem recebe — sem ÷ 3 */
      if (x.valor != null) total += x.valor * 2;
      for (const p of P) if (p !== x.resp) {
        soltos.push({ k: c.id + ":" + p, x, p, tipo: "repasse", valor: x.valor, para: x.resp, pago: !!(x.e.rep && x.e.rep[p]) });
      }
      (grupos[x.resp] = grupos[x.resp] || []).push({ x, parte: x.valor, cada: true });
      continue;
    }
    if (x.valor != null) total += x.valor;
    if (!x.div) {
      por[x.resp].push({ k: c.id, x, p: x.resp, tipo: "conta", valor: x.valor, pago: !!x.e.pago, vez });
    } else {
      const parte = x.valor == null ? null : cent(x.valor / 3);
      soltos.push({ k: c.id, x, p: x.resp, tipo: "boleto", valor: x.valor, parte, pago: !!x.e.pago, vez });
      for (const p of P) if (p !== x.resp) {
        soltos.push({ k: c.id + ":" + p, x, p, tipo: "repasse", valor: parte, para: x.resp, pago: !!(x.e.rep && x.e.rep[p]) });
      }
      (grupos[x.resp] = grupos[x.resp] || []).push({ x, parte });
    }
  }
  for (const r of Object.keys(grupos).reverse()) {
    const its = grupos[r], soma = (l) => l.some((i) => i.parte != null) ? cent(l.reduce((t, i) => t + (i.parte || 0), 0)) : null;
    const dele = its.filter((i) => !i.cada); // quem recebe o valor cheio não paga nada por essa conta
    if (dele.length) por[r].unshift({ k: "g:" + r, tipo: "grupo", p: r, its: dele, valor: soma(dele), pago: dele.every((i) => i.x.e.pago) });
    for (const p of P) if (p !== r) {
      por[p].unshift({ k: "g:" + r + ":" + p, tipo: "grupoRep", p, para: r, its, valor: soma(its), pago: its.every((i) => i.x.e.rep && i.x.e.rep[p]) });
    }
  }
  for (const p of P) por[p].sort((a, b) => (b.vez ? 1 : 0) - (a.vez ? 1 : 0)); // a conta da vez no topo da coluna
  return { por, soltos, total: cent(total) };
}
function acharCard(ym, k) {
  const { por, soltos } = cardsDoMes(ym);
  for (const p of P) for (const cd of por[p]) if (cd.k === k) return cd;
  for (const cd of soltos) if (cd.k === k) return cd;
  return null;
}
function temContas(ym) { return contasOrdenadas().some((c) => ativaEm(c, ym)); }
/* mês mais perto com alguma conta (pra frente primeiro) */
function mesComContas(ym) {
  for (let i = 1; i <= 36; i++) if (temContas(ymAdd(ym, i))) return ymAdd(ym, i);
  for (let i = 1; i <= 36; i++) if (temContas(ymAdd(ym, -i))) return ymAdd(ym, -i);
  return null;
}
function mesInicial() {
  if (temContas(YM_HOJE)) return YM_HOJE;
  for (let i = 1; i <= 24; i++) if (temContas(ymAdd(YM_HOJE, i))) return ymAdd(YM_HOJE, i);
  return YM_HOJE;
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
      if (semear) semearNuvem(); else { migrarDiv3(); migrarPilates(); migrarPilatesCada(); migrarDivSet27(); render(); }
      return true;
    }
    return false;
  })();
  return pulling.finally(() => { pulling = null; syncTag(); });
}
/* migração única (dez/2026): Luz, Internet e Alimentação são o total e se dividem por 3 (pedido do Diogo) */
function migrarDiv3() {
  if (S.config && S.config.migDiv3) return;
  const ops = [];
  for (const id of ["c-luz", "c-internet", "c-alim"]) if (S.contas[id] && !S.contas[id].div) ops.push({ m: "PUT", p: `contas/${id}/div`, b: true });
  ops.push({ m: "PUT", p: "config/migDiv3", b: true });
  mutate(ops);
}
/* migração única: Pilates (Aline paga) também ÷ 3 — Diogo e Henrique transferem a parte para a Aline */
function migrarPilates() {
  if (!S.config || S.config.migPilates) return;
  const ops = [];
  if (S.contas["c-pilates"] && !S.contas["c-pilates"].div) ops.push({ m: "PUT", p: "contas/c-pilates/div", b: true });
  ops.push({ m: "PUT", p: "config/migPilates", b: true });
  mutate(ops);
}
/* migração única (dez/2026): o Pilates NÃO se divide — Diogo e Henrique transferem, cada um, os R$ 74 inteiros para
   a Aline ("pagar integralmente 74 reais pra Aline, eu e Henrique"). Sai o ÷ 3, entra `cada`. */
function migrarPilatesCada() {
  if (!S.config || S.config.migPilatesCada) return;
  const ops = [], c = S.contas["c-pilates"];
  if (c) {
    if (c.div) ops.push({ m: "DELETE", p: "contas/c-pilates/div" });
    if (!c.cada) ops.push({ m: "PUT", p: "contas/c-pilates/cada", b: true });
    if (c.valor !== 74) ops.push({ m: "PUT", p: "contas/c-pilates/valor", b: 74 });
  }
  ops.push({ m: "PUT", p: "config/migPilatesCada", b: true });
  mutate(ops);
}
/* migração única (dez/2026): Luz, Internet e Alimentação só passam a ser ÷ 3 em set/2027 — até ago/27 o Diogo paga
   sozinho ("ajuste que luz, internet e alimentação passa a contar pra eles em set 27") */
function migrarDivSet27() {
  if (!S.config || S.config.migDivSet27) return;
  const ops = [];
  for (const id of ["c-luz", "c-internet", "c-alim"]) if (S.contas[id] && S.contas[id].div && !S.contas[id].divIni) ops.push({ m: "PUT", p: `contas/${id}/divIni`, b: "2027-09" });
  ops.push({ m: "PUT", p: "config/migDivSet27", b: true });
  mutate(ops);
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
  $("#app").innerHTML = ui.view === "ajustes" ? viewAjustes() : viewMes();
  if (ui.anim) { const b = $("#board"); if (b) b.classList.add(ui.anim === "l" ? "de-l" : "de-r"); ui.anim = ""; }
  // painel aberto: redesenha com o dado novo, mas nunca no meio da digitação (e sem perder o que foi digitado)
  if (sheet && !digitandoNoPainel()) { lerFormAtual(); renderSheet(); }
  syncTag();
}

/* ---------- a tela: o mês ---------- */
function viewMes() {
  const ym = ui.ym, { a, m } = ymParts(ym);
  const { por, total } = cardsDoMes(ym);
  const vazio = P.every((p) => !por[p].length);
  let h = `<header class="hd">
    <div class="hd-top"><span class="marca">Contas da Mãe</span>
      <button type="button" class="ibtn" data-ajustes aria-label="Contas e ajustes">${icon("i-gear")}</button></div>
    <div class="hd-mes"><h1>${esc(cap(MESES[m - 1]))} <span class="ano">${a}</span></h1>
      <div class="setas"><button type="button" class="ibtn" data-ym="-1" aria-label="Mês anterior">${icon("i-prev")}</button><button type="button" class="ibtn" data-ym="1" aria-label="Próximo mês">${icon("i-next")}</button></div></div>
    ${vazio ? "" : `<p class="hd-tot"><b class="num">${brl(total)}</b> no mês</p>`}
  </header>`;
  if (vazio) {
    const ir = mesComContas(ym);
    h += `<div class="vazio" id="board"><p>Nada pra pagar em ${esc(MESES[m - 1])}</p>${ir
      ? `<button type="button" class="btn" data-irym="${ir}">Ir para ${esc(ymNome(ir).toLowerCase())}</button>`
      : `<button type="button" class="btn" data-nova>Adicionar conta</button>`}</div>`;
  } else {
    h += `<section class="board" id="board" aria-label="Quem paga o quê em ${esc(ymNome(ym).toLowerCase())}">${P.map((p) => lane(p, por[p])).join("")}</section>`;
  }
  h += `<p class="foot"><span id="syncTag" class="sync"></span></p>`;
  return h;
}
function lane(p, cards) {
  return `<div class="lane lane-${p}" role="group" aria-label="${esc(nome(p))}">
    <div class="lane-h">${av(p)}<span class="lane-nm">${esc(nome(p))}</span></div>
    ${cards.length ? cards.map(card).join("") : `<p class="lane-0">Nada este mês</p>`}
  </div>`;
}
function card(cd) {
  if (cd.its) return cardGrupo(cd);
  const c = cd.x.c;
  let meta = "", cls = "";
  if (cd.tipo === "repasse") meta = "→ " + nome(cd.para);
  else if (cd.vez) { meta = "↻ vez"; cls = " vez"; }
  else if (cd.tipo === "boleto") meta = cd.x.parcela ? "boleto " + cd.x.parcela.n + "/" + cd.x.parcela.de : "boleto";
  else if (c.freq === "anual") meta = "anual";
  if (cd.valor == null) { meta = "sem valor"; cls += " semv"; }
  const feito = cd.tipo === "repasse" ? "transferido" : "pago";
  return `<article class="cd${cd.pago ? " ok" : ""}${cls}">
    <button type="button" class="cd-b" data-abrir="${esc(cd.k)}"><span class="cd-nm">${esc(c.nome)}</span><span class="cd-v num">${num(cd.valor)}</span><span class="cd-meta">${esc(meta)}</span></button>
    <button type="button" class="cd-chk" data-chk="${esc(cd.k)}" aria-pressed="${cd.pago}" aria-label="${esc(c.nome + ", " + nome(cd.p) + ": " + (cd.pago ? "desmarcar " : "marcar como ") + feito)}"><i></i></button>
  </article>`;
}

/* cartão das contas divididas, agrupadas: a parte de quem paga, ou o quanto cada um transfere pra ele */
function cardGrupo(cd) {
  const um = cd.its.length === 1, base = um ? cd.its[0].x.c.nome : cd.its.length + " contas";
  const nm = cd.tipo === "grupoRep" ? "Para " + nome(cd.para) : base + " ÷ 3";
  const meta = cd.tipo === "grupoRep" ? base : "cada um";
  const feito = cd.tipo === "grupoRep" ? "transferido" : "pago";
  return `<article class="cd${cd.pago ? " ok" : ""}${cd.tipo === "grupoRep" ? " para-" + cd.para : ""}">
    <button type="button" class="cd-b" data-abrir="${esc(cd.k)}"><span class="cd-nm">${esc(nm)}</span><span class="cd-v num">${num(cd.valor)}</span><span class="cd-meta">${esc(meta)}</span></button>
    <button type="button" class="cd-chk" data-chk="${esc(cd.k)}" aria-pressed="${cd.pago}" aria-label="${esc(nm + ", " + nome(cd.p) + ": " + (cd.pago ? "desmarcar " : "marcar como ") + feito)}"><i></i></button>
  </article>`;
}

/* ---------- contas e ajustes (atrás da engrenagem) ---------- */
/* resumo de uma conta na lista: quem paga e só o que foge do "todo mês, sem fim" */
function resumoConta(c) {
  const t = [c.resp === "rodizio" ? "Revezando " + cicloDe(c).map(ini).join(" → ") : (c.cada ? P.filter((p) => p !== c.resp).map(nome).join(" e ") + " pagam para " + nome(c.resp) : nome(c.resp) + (c.div ? " paga · ÷ 3" + (c.divIni ? " a partir de " + ymCurto(c.divIni) : "") : ""))];
  if (c.freq === "anual") t.push("todo " + MESES[(c.mes || 1) - 1]);
  if (c.fim) t.push((c.fim < YM_HOJE ? "acabou em " : "até ") + ymCurto(c.fim));
  return t.join(" · ");
}
function viewAjustes() {
  const cs = contasOrdenadas(), tema = temaSalvo();
  return `<header class="hd2"><button type="button" class="ibtn" data-voltar aria-label="Voltar">${icon("i-prev")}</button><h1>Contas e ajustes</h1></header>
    <h2 class="sec-t">Contas</h2>
    <div class="lst">${cs.map((c) => `<button type="button" class="row" data-conta="${esc(c.id)}">
        <span class="row-tx"><span class="row-nm">${esc(c.nome)}</span><span class="row-sub">${esc(resumoConta(c))}</span></span>
        ${typeof c.valor === "number" ? `<span class="row-v num">${num(c.valor)}</span>` : `<span class="row-v semv">definir valor</span>`}${icon("i-next")}</button>`).join("")}
      <button type="button" class="row add" data-nova>${icon("i-plus")}Nova conta</button></div>
    <h2 class="sec-t">Nomes</h2>
    <div class="lst">${P.map((p) => `<label class="nmrow">${av(p)}<input type="text" data-nome="${p}" value="${esc(nome(p))}" maxlength="24" autocomplete="off" aria-label="Nome" /></label>`).join("")}</div>
    <h2 class="sec-t">Aparência</h2>
    <div class="seg" role="group" aria-label="Tema">${[["auto", "Automático"], ["claro", "Claro"], ["escuro", "Escuro"]].map(([k, t]) =>
      `<button type="button" class="${tema === k ? "on" : ""}" data-tema="${k}">${t}</button>`).join("")}</div>
    <h2 class="sec-t">Backup</h2>
    <div class="btnrow"><button type="button" class="btn sec" data-exportar>Exportar</button><button type="button" class="btn sec" data-importar>Importar</button></div>
    <p class="foot"><span id="syncTag" class="sync"></span><br>Diogo, Aline e Henrique usam o mesmo link: tudo sincroniza sozinho.</p>`;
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
  document.documentElement.classList.add("com-painel"); // sem "puxar pra atualizar" da página enquanto arrasta o painel
  $("#sheet").scrollTop = 0;
}
function fecharSheet(viaHistorico) {
  if (!sheet && $("#sheet").hidden) return;
  sheet = null;
  $("#sheet").hidden = true; $("#sheetBg").hidden = true; $("#sheet").innerHTML = "";
  document.documentElement.classList.remove("com-painel");
  if (!viaHistorico) try { if (history.state && history.state.sheet) history.back(); } catch (e) {}
  recarregarSePuder();
}
/* arrastar o painel pra baixo fecha. Só começa com o painel no topo e fora de um campo; no editor de conta, só pelo
   alto do painel (puxador/título), para um gesto sem querer não jogar fora o que foi digitado. */
function arrastarPainel() {
  const el = $("#sheet");
  let arr = null;
  el.addEventListener("touchstart", (e) => {
    arr = null;
    if (!sheet || e.touches.length !== 1 || el.scrollTop > 0) return;
    if (e.target.closest("input, select, textarea")) return;
    const y = e.touches[0].clientY;
    if (sheet.t === "conta" && y - el.getBoundingClientRect().top > 72) return;
    arr = { y, dy: 0 };
  }, { passive: true });
  el.addEventListener("touchmove", (e) => {
    if (!arr) return;
    arr.dy = Math.max(0, e.touches[0].clientY - arr.y);
    el.style.animation = "none"; el.style.transition = "none";
    el.style.transform = arr.dy ? `translateY(${arr.dy}px)` : "";
  }, { passive: true });
  const fim = () => {
    if (!arr) return;
    const fecha = arr.dy > 80;
    arr = null;
    el.style.transform = ""; el.style.transition = ""; el.style.animation = "";
    if (fecha) fecharSheet();
  };
  el.addEventListener("touchend", fim);
  el.addEventListener("touchcancel", fim);
}
function digitandoNoPainel() {
  const a = document.activeElement;
  return !!(a && $("#sheet").contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName));
}
function renderSheet() {
  const html = sheet.t === "conta" ? sheetConta() : sheetCard();
  if (!sheet) { fecharSheet(); return; } // a conta sumiu (outra pessoa excluiu)
  $("#sheet").innerHTML = html;
}
function segP(attr, atual, extra) {
  return `<div class="seg" role="group">${P.map((p) => `<button type="button" class="${atual === p ? "on" : ""}" data-${attr}="${p}">${esc(nome(p))}</button>`).join("")}${extra || ""}</div>`;
}

/* detalhe de um cartão: o quê, quanto, quem; a sequência do rodízio; quem já transferiu; ajuste só deste mês */
function sheetCard() {
  const cd = acharCard(sheet.ym, sheet.k);
  if (!cd) { sheet = null; return ""; }
  if (cd.its) return sheetGrupo(cd);
  const x = cd.x, c = x.c, ym = sheet.ym;
  const d = sheet.d || (sheet.d = { valor: typeof x.e.valor === "number" ? x.e.valor : null, resp: P.includes(x.e.resp) ? x.e.resp : null, obs: x.e.obs || "" });
  let quem;
  if (cd.tipo === "repasse") quem = `${esc(nome(cd.p))} transfere para ${esc(nome(cd.para))}`;
  else if (cd.tipo === "boleto") quem = `${esc(nome(cd.p))} paga o boleto · cada um ${esc(brl(cd.parte))}`;
  else if (cd.vez) quem = `É a vez de ${esc(nome(cd.p))}`;
  else quem = `${esc(nome(cd.p))} paga ${c.freq === "anual" ? "todo " + MESES[(c.mes || 1) - 1] : "todo mês"}`;
  let h = `<div class="grab"></div>
    <p class="sh-k">${esc(ymNome(ym))}${x.parcela ? " · parcela " + x.parcela.n + " de " + x.parcela.de : ""}</p>
    <h2 id="shT">${esc(c.nome)}</h2>
    <p class="sh-v num">${cd.valor == null ? "Sem valor ainda" : brl(cd.tipo === "boleto" ? cd.parte : cd.valor)}</p>
    <p class="sh-who">${av(cd.p, true)}<span>${quem}</span></p>
    ${x.e.obs ? `<p class="sh-obs">${esc(x.e.obs)}</p>` : ""}`;
  if (cd.vez) h += blocoRodizio(c, ym);
  if (cd.tipo === "boleto") {
    const outros = P.filter((p) => p !== cd.p);
    h += `<div class="blk"><p>Boleto de <b class="num">${brl(cd.valor)}</b> ÷ 3</p>
      <ul class="lin">${outros.map((p) => { const ok = !!(x.e.rep && x.e.rep[p]); return `<li>${av(p, true)}<span>${esc(nome(p))}</span><span class="st${ok ? " ok" : ""}">${ok ? "✓ transferiu" : "ainda não transferiu"}</span></li>`; }).join("")}</ul></div>`;
  }
  if (cd.tipo === "repasse") {
    h += x.cada ? `<div class="blk"><p>Valor inteiro: <b class="num">${brl(x.valor)}</b> por mês, de cada um.</p></div>`
      : `<div class="blk"><p>Boleto de <b class="num">${brl(x.valor)}</b> ÷ 3</p></div>`;
  }
  const rot = cd.tipo === "repasse" ? ["Marcar como transferido", "✓ Transferido · desmarcar"]
    : cd.tipo === "boleto" ? ["Marcar boleto como pago", "✓ Boleto pago · desmarcar"] : ["Marcar como pago", "✓ Pago · desmarcar"];
  h += `<div class="acoes"><button type="button" class="btn full${cd.pago ? " feito" : ""}" data-chk="${esc(cd.k)}">${rot[cd.pago ? 1 : 0]}</button>
    ${cd.valor == null ? `<button type="button" class="btn full sec" data-conta="${esc(c.id)}">Definir o valor</button>` : ""}</div>`;
  if (cd.tipo !== "repasse") {
    const padrao = respPadrao(c, ym), respAgora = d.resp || padrao;
    h += `<details class="aj"${sheet.ajOpen ? " open" : ""}><summary>Ajustar só este mês${icon("i-next")}</summary>
      <div class="fld"><label for="lValor">Valor ${cd.tipo === "boleto" ? "do boleto " : ""}neste mês</label>
        <input id="lValor" type="text" inputmode="decimal" placeholder="${esc(typeof c.valor === "number" ? valorInput(c.valor) : "0,00")}" value="${esc(d.valorTxt !== undefined ? d.valorTxt : valorInput(d.valor))}" autocomplete="off" />
        ${typeof c.valor === "number" ? `<p class="help">Vazio = ${esc(brl(c.valor))}, o de sempre.</p>` : ""}</div>
      <div class="fld"><span class="fl">Quem paga neste mês</span>${segP("lresp", respAgora)}
        ${respAgora !== padrao ? `<p class="help">Normalmente é ${esc(nome(padrao))}.</p>` : ""}</div>
      <div class="fld"><label for="lObs">Observação</label><input id="lObs" type="text" value="${esc(d.obs)}" maxlength="80" placeholder="opcional" autocomplete="off" /></div>
      <button type="button" class="btn full sec" data-lsalvar>Salvar ajuste</button>
    </details>`;
  }
  h += `<div class="acoes-2"><button type="button" class="link" data-conta="${esc(c.id)}">Editar a conta</button><button type="button" class="link" data-fechar>Fechar</button></div>`;
  return h;
}
/* painel do grupo: cada conta dividida com total ÷ 3; toque numa conta = painel dela (ajustar o valor do mês) */
function sheetGrupo(cd) {
  const ym = sheet.ym, rep = cd.tipo === "grupoRep", r = rep ? cd.para : cd.p;
  const outros = P.filter((p) => p !== r);
  const um = cd.its.length === 1, n = cd.its.length;
  const tit = rep ? "Para " + nome(r) : (um ? cd.its[0].x.c.nome : n + " contas") + " ÷ 3";
  const quem = rep ? `${esc(nome(cd.p))} transfere para ${esc(nome(r))}` : `${esc(nome(r))} paga ${um ? "a conta" : "as " + n + " contas"}`;
  let h = `<div class="grab"></div><p class="sh-k">${esc(ymNome(ym))}</p><h2 id="shT">${esc(tit)}</h2>
    <p class="sh-v num">${cd.valor == null ? "Sem valor ainda" : brl(cd.valor)}${rep ? "" : ` <span class="sh-u">por pessoa</span>`}</p>
    <p class="sh-who">${av(cd.p, true)}<span>${quem}</span></p>
    <div class="blk"><p class="blk-t">${cd.its.every((i) => i.cada) ? "Valor inteiro, todo mês" : "Conta por conta"}</p><ul class="lin lg">${cd.its.map((i) => {
      const c = i.x.c, par = i.x.parcela ? ` · ${i.x.parcela.n}/${i.x.parcela.de}` : "";
      const sub = i.x.valor == null ? "sem valor" : i.cada ? "valor inteiro" : num(i.x.valor) + " ÷ 3";
      return `<li><button type="button" class="lin-b" data-abrir="${esc(i.cada ? c.id + ":" + cd.p : c.id)}"><span class="lin-nm">${esc(c.nome)}<small>${esc(sub)}${esc(par)}</small></span><b class="num">${esc(num(i.parte))}</b>${icon("i-next")}</button></li>`;
    }).join("")}</ul></div>`;
  if (!rep) {
    h += `<div class="blk"><p class="blk-t">Transferências para ${esc(nome(r))}</p><ul class="lin">${outros.map((p) => {
      const ok = cd.its.every((i) => i.x.e.rep && i.x.e.rep[p]);
      return `<li>${av(p, true)}<span>${esc(nome(p))}</span><span class="st${ok ? " ok" : ""}">${ok ? "✓ transferiu" : "ainda não transferiu"}</span></li>`;
    }).join("")}</ul></div>`;
  }
  const rot = rep ? ["Marcar como transferido", "✓ Transferido · desmarcar"] : (um ? ["Marcar como pago", "✓ Pago · desmarcar"] : ["Marcar as " + n + " contas como pagas", "✓ Contas pagas · desmarcar"]);
  h += `<div class="acoes"><button type="button" class="btn full${cd.pago ? " feito" : ""}" data-chk="${esc(cd.k)}">${rot[cd.pago ? 1 : 0]}</button></div>
    ${rep ? "" : `<p class="help" style="margin:10px 0 0">Uma conta veio com outro valor? Toque nela e use “Ajustar só este mês”.</p>`}
    <div class="acoes-2"><span></span><button type="button" class="link" data-fechar>Fechar</button></div>`;
  return h;
}
function blocoRodizio(c, ym) {
  const passo = c.freq === "anual" ? 12 : 1, rows = [];
  for (let i = -1; i <= 4; i++) {
    const m = ymAdd(ym, i * passo);
    if (!ativaEm(c, m)) continue;
    const x = noMes(c, m);
    const rotM = c.freq === "anual" ? String(ymParts(m).a) : MES3[ymParts(m).m - 1];
    rows.push(`<li class="${i === 0 ? "cur" : ""}"><span class="m">${esc(rotM)}</span>${av(x.resp, true)}<span>${esc(nome(x.resp))}</span><span class="st${x.e.pago ? " ok" : ""}">${x.e.pago ? "✓ pago" : ""}</span></li>`);
  }
  return `<div class="blk"><p class="blk-t">Vez de pagar</p><ul class="lin">${rows.join("")}</ul></div>`;
}

/* editor de uma conta (vale para todos os meses) */
function sheetConta() {
  const atual = sheet.cid ? S.contas[sheet.cid] : null;
  if (sheet.cid && !atual) { sheet = null; return ""; }
  const d = sheet.d || (sheet.d = atual ? Object.assign({ valorTxt: valorInput(atual.valor) }, clone(atual))
    : { nome: "", valorTxt: "", freq: "mensal", mes: ymParts(ui.ym || YM_HOJE).m, resp: "di", div: false, ini: ui.ym || YM_HOJE, fim: "" });
  const v = parseValor(d.valorTxt), rod = d.resp === "rodizio", ciclo = cicloDe(d);
  return `<div class="grab"></div><h2 id="shT">${atual ? "Editar conta" : "Nova conta"}</h2>
    <p class="help" style="margin:2px 0 16px">Vale para todos os meses.</p>
    <div class="fld"><label for="cNome">Nome</label><input id="cNome" type="text" value="${esc(d.nome)}" maxlength="40" placeholder="Ex.: Farmácia" autocomplete="off" /></div>
    <div class="fld"><label for="cValor">Valor${d.div ? " do boleto inteiro" : ""}</label>
      <input id="cValor" type="text" inputmode="decimal" value="${esc(d.valorTxt)}" placeholder="0,00" autocomplete="off" />
      <p class="help" id="cValorHelp">${esc(ajudaValor(v, d))}</p></div>
    <div class="fld"><span class="fl">Quem paga</span>${segP("cresp", d.resp, `<button type="button" class="${rod ? "on" : ""}" data-cresp="rodizio">Revezando</button>`)}
      ${rod ? `<p class="help">${esc(ciclo.map(nome).join(" → "))}, ${d.freq === "anual" ? "um ano" : "um mês"} cada, a partir de ${esc(ymCurto(d.ini || YM_HOJE))}.</p>
        <div class="fld" style="margin:10px 0 0"><span class="fl">Começa com</span>${segP("cciclo", ciclo[0])}</div>` : ""}</div>
    ${!rod ? `<div class="fld"><span class="fl">E os outros dois?</span><div class="seg" role="group">
      <button type="button" class="${!d.div && !d.cada ? "on" : ""}" data-cdiv="0">Nada</button>
      <button type="button" class="${d.div ? "on" : ""}" data-cdiv="1">÷ 3</button>
      <button type="button" class="${d.cada ? "on" : ""}" data-cdiv="2">Valor inteiro</button></div>
      ${d.div ? `<p class="help">${esc(nome(d.resp))} paga o boleto e os outros dois transferem 1/3 cada.</p>
        <div class="fld" style="margin:10px 0 0"><label for="cDivIni">Dividir a partir de</label><input id="cDivIni" type="month" value="${esc(d.divIni || "")}" />
        <p class="help">Vazio = desde o começo. Antes desse mês, ${esc(nome(d.resp))} paga sozinho.</p></div>`
        : d.cada ? `<p class="help">${esc(P.filter((p) => p !== d.resp).map(nome).join(" e "))} transferem, cada um, o valor inteiro para ${esc(nome(d.resp))}.</p>` : ""}</div>` : ""}
    <div class="fld"><span class="fl">Repete</span><div class="seg" role="group">
      <button type="button" class="${d.freq !== "anual" ? "on" : ""}" data-cfreq="mensal">Todo mês</button>
      <button type="button" class="${d.freq === "anual" ? "on" : ""}" data-cfreq="anual">Todo ano</button></div></div>
    ${d.freq === "anual" ? `<div class="fld"><label for="cMes">Mês de pagar</label><select id="cMes">${MESES.map((m, i) => `<option value="${i + 1}"${(d.mes || 1) === i + 1 ? " selected" : ""}>${cap(m)}</option>`).join("")}</select></div>` : ""}
    <div class="two">
      <div class="fld"><label for="cIni">Começa em</label><input id="cIni" type="month" value="${esc(d.ini || "")}" /></div>
      <div class="fld"><label for="cFim">Termina em</label><input id="cFim" type="month" value="${esc(d.fim || "")}" /></div>
    </div>
    <p class="help" style="margin:-6px 0 16px">Sem término = continua.</p>
    <div class="acoes"><button type="button" class="btn full" data-csalvar>${atual ? "Salvar" : "Adicionar conta"}</button>
      ${atual ? `<button type="button" class="btn full danger" data-cexcluir>Excluir conta</button>` : ""}
      <button type="button" class="btn full sec" data-fechar>Cancelar</button></div>`;
}
function ajudaValor(v, d) {
  if (Number.isNaN(v)) return "Valor inválido.";
  if (v == null) return "Vazio = ainda não sabe; fica fora do total até preencher.";
  return d.div ? brl(v / 3) + " para cada um." : d.cada ? brl(v) + " de cada um." : brl(v);
}
function lerFormConta() {
  const d = sheet.d; if (!d) return;
  const g = (id) => { const e = document.getElementById(id); return e ? e.value : undefined; };
  if (g("cNome") !== undefined) d.nome = g("cNome");
  if (g("cValor") !== undefined) d.valorTxt = g("cValor");
  if (g("cMes") !== undefined) d.mes = Number(g("cMes"));
  if (g("cIni") !== undefined) d.ini = g("cIni");
  if (g("cFim") !== undefined) d.fim = g("cFim");
  if (g("cDivIni") !== undefined) d.divIni = g("cDivIni");
}
function lerFormCard() {
  const d = sheet.d; if (!d) return;
  const v = document.getElementById("lValor"), o = document.getElementById("lObs");
  if (v) d.valorTxt = v.value;
  if (o) d.obs = o.value;
}
function lerFormAtual() { if (sheet) (sheet.t === "conta" ? lerFormConta : lerFormCard)(); }

/* ============================================================
   Ações
   ============================================================ */
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2400);
}
function pushUndo(label, fn) {
  undoFn = fn;
  $("#undoTxt").textContent = label; $("#undo").hidden = false;
  clearTimeout(undoTimer); undoTimer = setTimeout(hideUndo, 15000);
}
function hideUndo() { $("#undo").hidden = true; undoFn = null; recarregarSePuder(); }

function marcar(chave, ym) {
  if (chave.startsWith("g:")) { // grupo: marca/desmarca todas as contas divididas de uma vez
    const cd = acharCard(ym, chave); if (!cd) return;
    const novo = cd.pago ? null : true, ops = [];
    for (const i of cd.its) ops.push({ m: "PUT", p: `meses/${ym}/${i.x.c.id}/` + (cd.tipo === "grupoRep" ? "rep/" + cd.p : "pago"), b: novo });
    try { if (navigator.vibrate) navigator.vibrate(8); } catch (er) {}
    mutate(ops);
    return;
  }
  const [cid, p] = chave.split(":");
  const e = entrada(ym, cid);
  try { if (navigator.vibrate) navigator.vibrate(8); } catch (er) {}
  if (p) mutate({ m: "PUT", p: `meses/${ym}/${cid}/rep/${p}`, b: (e.rep && e.rep[p]) ? null : true });
  else mutate({ m: "PUT", p: `meses/${ym}/${cid}/pago`, b: e.pago ? null : true });
}
function mudarMes(n) {
  ui.ym = ymAdd(ui.ym, n);
  ui.anim = n > 0 ? "l" : "r";
  render();
}
function salvarAjuste() {
  lerFormCard();
  const { ym, d } = sheet;
  const cd = acharCard(ym, sheet.k); if (!cd) { fecharSheet(); return; }
  const c = cd.x.c;
  let valor = d.valorTxt === undefined ? d.valor : parseValor(d.valorTxt);
  if (Number.isNaN(valor)) { toast("Valor inválido"); return; }
  if (valor === c.valor) valor = null;
  const padrao = respPadrao(c, ym);
  const resp = d.resp && d.resp !== padrao ? d.resp : null;
  const obs = (d.obs || "").trim() || null;
  fecharSheet();
  mutate({ m: "PATCH", p: `meses/${ym}/${c.id}`, b: { valor, resp, obs } });
  toast("Ajuste salvo para " + MESES[ymParts(ym).m - 1]);
}
function salvarConta() {
  lerFormConta();
  const d = sheet.d;
  const nomeC = (d.nome || "").trim();
  if (!nomeC) { toast("Dê um nome à conta"); const f = document.getElementById("cNome"); if (f) f.focus(); return; }
  const valor = parseValor(d.valorTxt);
  if (Number.isNaN(valor)) { toast("Valor inválido"); return; }
  if (!/^\d{4}-\d{2}$/.test(d.ini || "")) { toast("Escolha o mês em que começa"); return; }
  if (d.fim && d.fim < d.ini) { toast("O término vem antes do começo"); return; }
  const id = sheet.cid || uid();
  const prev = S.contas[id];
  const c = { nome: nomeC, valor, freq: d.freq === "anual" ? "anual" : "mensal", resp: d.resp, ini: d.ini,
    ordem: prev ? prev.ordem : Math.max(0, ...Object.values(S.contas).map((x) => x.ordem || 0)) + 1 };
  if (prev && prev.emoji) c.emoji = prev.emoji;
  if (c.freq === "anual") c.mes = d.mes || 1;
  if (d.fim) c.fim = d.fim;
  if (c.resp === "rodizio") c.ciclo = cicloDe(d).slice();
  else if (d.div) { c.div = true; if (/^\d{4}-\d{2}$/.test(d.divIni || "") && d.divIni > d.ini) c.divIni = d.divIni; }
  else if (d.cada) c.cada = true;
  fecharSheet();
  mutate({ m: "PUT", p: "contas/" + id, b: c });
  toast(prev ? "Conta salva" : "Conta adicionada");
}
function excluirConta() {
  const id = sheet.cid, c = clone(S.contas[id]);
  fecharSheet();
  mutate({ m: "DELETE", p: "contas/" + id });
  pushUndo(`"${c.nome}" excluída`, () => mutate({ m: "PUT", p: "contas/" + id, b: c }));
}
function abrirAjustes() {
  ui.view = "ajustes";
  try { history.pushState({ v: "ajustes" }, ""); } catch (e) {}
  render(); window.scrollTo(0, 0);
}
function voltarAoMes() {
  if (history.state && history.state.v === "ajustes") { history.back(); return; } // o popstate volta pra tela do mês
  ui.view = "mes"; render(); window.scrollTo(0, 0);
}

function onClick(e) {
  if (e.target.id === "sheetBg") { fecharSheet(); return; }
  const t = e.target.closest("button");
  if (!t) return;
  const ds = t.dataset;
  if (ds.chk) {
    const doPainel = !!t.closest("#sheet"), ym = doPainel && sheet ? sheet.ym : ui.ym;
    if (doPainel) fecharSheet();
    marcar(ds.chk, ym);
    return;
  }
  if (ds.abrir) { abrirSheet({ t: "card", ym: ui.ym, k: ds.abrir }); return; }
  if (ds.ym) { mudarMes(Number(ds.ym)); return; }
  if (ds.irym) { const n = ymDiff(ui.ym, ds.irym); ui.ym = ds.irym; ui.anim = n > 0 ? "l" : "r"; render(); return; }
  if (ds.ajustes !== undefined) { abrirAjustes(); return; }
  if (ds.voltar !== undefined) { voltarAoMes(); return; }
  if (ds.conta) { const s = { t: "conta", cid: ds.conta }; if (sheet) { sheet = s; renderSheet(); $("#sheet").scrollTop = 0; } else abrirSheet(s); return; }
  if (ds.nova !== undefined) { if (sheet) { sheet = { t: "conta", cid: null }; renderSheet(); } else abrirSheet({ t: "conta", cid: null }); return; }
  if (ds.fechar !== undefined) { fecharSheet(); return; }
  if (t.id === "undoBtn") { const f = undoFn; hideUndo(); if (f) f(); return; }
  if (ds.tema) { try { localStorage.setItem(LS_TEMA, ds.tema); } catch (er) {} aplicarTema(); render(); return; }
  if (ds.exportar !== undefined) { exportar(); return; }
  if (ds.importar !== undefined) { importar(); return; }
  if (!sheet) return;
  // painel do cartão: ajuste só deste mês
  if (ds.lresp) { lerFormCard(); sheet.d.resp = ds.lresp; renderSheet(); return; }
  if (ds.lsalvar !== undefined) { salvarAjuste(); return; }
  // editor da conta
  if (ds.cfreq) { lerFormConta(); sheet.d.freq = ds.cfreq; renderSheet(); return; }
  if (ds.cresp) { lerFormConta(); sheet.d.resp = ds.cresp; if (ds.cresp === "rodizio") sheet.d.div = false; renderSheet(); return; }
  if (ds.cciclo) { lerFormConta(); const i = P.indexOf(ds.cciclo); sheet.d.ciclo = P.slice(i).concat(P.slice(0, i)); renderSheet(); return; }
  if (ds.cdiv) { lerFormConta(); sheet.d.div = ds.cdiv === "1"; sheet.d.cada = ds.cdiv === "2"; renderSheet(); return; }
  if (ds.csalvar !== undefined) { salvarConta(); return; }
  if (ds.cexcluir !== undefined) { excluirConta(); return; }
}
function onInput(e) {
  if (e.target.id === "cValor" && sheet && sheet.d) {
    const h = document.getElementById("cValorHelp");
    if (h) h.textContent = ajudaValor(parseValor(e.target.value), sheet.d);
  }
}
function onChange(e) {
  const n = e.target.dataset && e.target.dataset.nome;
  if (n) {
    const v = e.target.value.trim();
    if (!v) { e.target.value = nome(n); return; }
    if (v !== nome(n)) mutate({ m: "PUT", p: "config/nomes/" + n, b: v });
  }
}
/* deslizar o dedo no quadro troca de mês (como num calendário) */
let toque = null;
function onTouchStart(e) {
  if (sheet || ui.view !== "mes" || !e.target.closest("#board, .hd")) { toque = null; return; }
  const t = e.touches[0]; toque = { x: t.clientX, y: t.clientY };
}
function onTouchEnd(e) {
  if (!toque) return;
  const t = e.changedTouches[0], dx = t.clientX - toque.x, dy = t.clientY - toque.y;
  toque = null;
  if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) mudarMes(dx < 0 ? 1 : -1);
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
  const escuro = t === "escuro" || (t === "auto" && mqEscuro && mqEscuro.matches);
  document.documentElement.dataset.tema = escuro ? "escuro" : "claro";
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.content = escuro ? "#0E1014" : "#F4F5F7";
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
  aplicarTema();
  if (mqEscuro) {
    const f = () => { if (temaSalvo() === "auto") aplicarTema(); };
    if (mqEscuro.addEventListener) mqEscuro.addEventListener("change", f); else if (mqEscuro.addListener) mqEscuro.addListener(f);
  }
  if (!loadLocal()) S = { contas: clone(SEED), meses: {}, config: clone(CONFIG_PADRAO) }; // 1ª abertura: já mostra as contas
  normalize();
  ui.ym = mesInicial(); // o mês de hoje; se as contas ainda não começaram, o 1º mês delas
  document.addEventListener("click", onClick);
  document.addEventListener("input", onInput);
  document.addEventListener("change", onChange);
  document.addEventListener("touchstart", onTouchStart, { passive: true });
  document.addEventListener("touchend", onTouchEnd, { passive: true });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") fecharSheet(); });
  arrastarPainel();
  document.addEventListener("toggle", (e) => { if (sheet && e.target && e.target.classList && e.target.classList.contains("aj")) sheet.ajOpen = e.target.open; }, true);
  // voltar do celular: fecha o painel; sem painel, a tela segue o histórico (ajustes ↔ mês)
  if (history.state) try { history.replaceState(null, ""); } catch (e) {}
  window.addEventListener("popstate", () => {
    if (sheet || !$("#sheet").hidden) { fecharSheet(true); return; }
    const v = history.state && history.state.v === "ajustes" ? "ajustes" : "mes";
    if (v !== ui.view) { ui.view = v; render(); window.scrollTo(0, 0); }
  });
  render();
  pull().then(() => flush());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { flush(); syncCheck(); } });
  window.addEventListener("online", () => { flush().then(syncCheck); });
  window.addEventListener("offline", () => { cloudOk = false; syncTag(); });
  setInterval(() => { if (!document.hidden) syncCheck(); }, POLL_MS);
  registrarSW();
}
boot();
