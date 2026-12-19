/* ============================================================
   Nossa Mesa — pratos e lugares do Di & Tati (v2, dez/2026)
   ------------------------------------------------------------
   Conceito: tudo começa num PRINT (ou foto). O leitor (leitor.js)
   tira do print do app de delivery o restaurante, o prato, o preço,
   o tempo de entrega, a taxa e a foto do prato. Daí:
   - 🔖 Quero provar: o prato fica guardado com foto e preço;
   - 🍽 Pedimos/comemos: vira uma EXPERIÊNCIA (pedido ou visita),
     com os pratos e as notas de cada um.

   Régua (pedido do Diogo): cada pessoa dá 0 a 5 em Sabor, Preço e
   Serviço, com pesos ajustáveis (padrão 5 · 3 · 2 = 50/30/20%).
   Sabor é dado POR PRATO (o sabor da experiência = média dos pratos
   dela); Preço (custo-benefício) e Serviço/Entrega valem para a
   experiência inteira. A nota do lugar junta as experiências (média
   simples ou "recentes pesam mais"); a do prato junta o sabor dele.
   Rankings de Lugares e de Pratos, do casal (média dos dois) e de
   cada um.

   Sincronização: Firebase Realtime Database via REST (Receita 1),
   nó planos/culinaria-dt2026 — uma chave por restaurante, prato e
   experiência; a edição grava só o que mudou (PATCH multi-caminho;
   notas/di e notas/tati separados, então os dois dão nota ao mesmo
   tempo sem um apagar o do outro). Fotos num nó irmão
   (planos/culinaria-dt2026-fotos/<id>), baixadas só quando aparecem
   e guardadas no aparelho — o "puxa tudo" do sync não carrega fotos.
   localStorage = cópia offline + fila de envio (outbox).
   ============================================================ */
"use strict";

const SYNC_URL = "https://apps-4b887-default-rtdb.firebaseio.com/planos/culinaria-dt2026";
const FOTOS_URL = "https://apps-4b887-default-rtdb.firebaseio.com/planos/culinaria-dt2026-fotos";
const LS_STATE = "culinaria:state";
const LS_OUTBOX = "culinaria:outbox";
const LS_TEMA = "culinaria:tema";
const LS_QUEM = "culinaria:quem";
const LS_VISTA = "culinaria:vista";
const LS_EU = "culinaria:eu";
const LS_FOTOS_OUT = "culinaria:fotosOut";
const CACHE_FOTOS = "culinaria-fotos";
const CACHE_SHARE = "culinaria-share";
const POLL_MS = 8000;

const PESSOAS = ["di", "tati"];
const CRITERIOS = [
  { k: "sabor", nome: "Sabor", dica: "A comida em si: tempero, ponto, ingredientes." },
  { k: "preco", nome: "Preço", dica: "Custo-benefício: 5 = vale cada real · 0 = caro pelo que entrega." },
  { k: "servico", nome: "Serviço", nomeDel: "Entrega", dica: "Atendimento, espera e cuidado. Toque de novo para tirar.", dicaDel: "Tempo, embalagem e se chegou quente. Toque de novo para tirar." },
];
const PESOS_PADRAO = { sabor: 5, preco: 3, servico: 2 };
const PESO_MAX = 10;
const DECAIMENTO = 0.7; // "recentes pesam mais": cada experiência mais antiga vale 70% da seguinte
const RAPIDO_MIN = 30;  // filtro "até 30 min" (tempo máximo de entrega do app)
const COZINHAS = [
  "Brasileira", "Italiana", "Pizzaria", "Japonesa", "Hamburgueria", "Árabe", "Francesa", "Portuguesa",
  "Espanhola", "Mexicana", "Peruana", "Chinesa", "Tailandesa", "Coreana", "Indiana", "Churrascaria",
  "Frutos do mar", "Vegetariana", "Contemporânea", "Bistrô", "Cafeteria", "Padaria", "Doceria",
  "Sorveteria", "Bar", "Boteco", "Self-service", "Lanches", "Marmita", "Açaí",
];
/* emoji de reserva (sem foto): pelo nome do prato, cozinha ou restaurante */
const EMOJIS = [
  [/pizz/, "🍕"], [/sushi|japon|temak|sashimi|uramak|niguir|hossomak|poke|oriental|bento|obento/, "🍣"],
  [/hamb|burg|smash|cheese ?burg/, "🍔"], [/parmeg|frango|galinh|chicken/, "🍗"], [/lasanh|massa|espaguet|talharim|nhoque|ravioli|fettucc|penne|ital|trattoria|cantina/, "🍝"],
  [/risot/, "🍚"], [/arab|esfih|kebab|shawarm|kibe|liban|falafel/, "🥙"], [/mexic|taco|burrit|nacho/, "🌮"],
  [/chin|yakisob|dim sum/, "🥡"], [/thai|tail|vietn|ramen|lamen|pho\b|udon/, "🍜"], [/corea|bibimbap/, "🍲"],
  [/indian|curry|masala/, "🍛"], [/churras|picanh|carne|steak|bife|costel|grelh/, "🥩"],
  [/camar|peixe|salm|frutos do mar|ceviche|peru|bacalh/, "🐟"], [/salad|vegan|veget|bowl/, "🥗"],
  [/batata|frita/, "🍟"], [/cafe|café|cafeteria|capuc/, "☕"], [/padaria|pao|pão|croiss/, "🥐"],
  [/bolo|doce|torta|confeit|brigad|sobremesa|tiramis|pudim/, "🍰"], [/sorvet|gelat|milkshake|shake/, "🍨"], [/acai|açaí/, "🫐"],
  [/bar\b|boteco|chopp|cervej|petisc/, "🍺"], [/feijoad|brasil|caseir|marmit|nordest|mineir|self/, "🍛"],
  [/frances|bistr|crepe/, "🥖"], [/espanh|paell/, "🥘"], [/lanche|sandu|hot ?dog|cachorro/, "🌭"],
];
const ORDENS_L = { nota: "Nota geral", sabor: "Sabor", preco: "Preço", servico: "Serviço", vezes: "Mais vezes", recente: "Mais recente" };
const ORDENS_P = { nota: "Sabor", barato: "Mais barato", vezes: "Mais pedidos", recente: "Mais recente" };
const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/* ---------- estado ---------- */
let S = { restaurantes: {}, pratos: {}, visitas: {}, config: null };
let lastAt = null;        // último _at visto ou gravado por este aparelho
let localRev = 0;         // muda a cada edição local (descarta download que chegou no meio)
let cloudOk = null;       // null = ainda não sabe
const ui = { tab: "ranking", vista: "lugares", quem: "casal", busca: "", cozinha: "", reserva: "", ordem: "nota", filtros: false, canal: "", rapido: false };
let eu = "";              // de quem é este celular (só no aparelho): "di" | "tati" | ""
let sheetCtx = null;      // painel aberto
let F = null;             // rascunho da experiência
let R = null;             // rascunho do restaurante
let P = null;             // rascunho do prato
let L = null;             // leitura do print em andamento / conferência
let fotoAlvo = null;      // o que a próxima imagem escolhida faz: "ler" | "trocar"

/* ---------- utilidades ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function ymd(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
const num = (n) => typeof n === "number" && isFinite(n);
function fmtNota(n) {
  return num(n) ? n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "–";
}
function fmtReal(n) {
  const cent = Math.round(n * 100) % 100 !== 0;
  return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: cent ? 2 : 0, maximumFractionDigits: cent ? 2 : 0 });
}
const fmtInput = (n) => (num(n) ? n.toFixed(2).replace(".", ",") : "");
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
/* taxa: aceita 0 ("grátis") */
function parseTaxa(s) {
  if (s == null || String(s).trim() === "") return null;
  if (/gr[aá]tis/i.test(s)) return 0;
  const t = String(s).replace(/[^\d.,]/g, "");
  if (t === "") return null;
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}
function parseInt0(s) { const n = parseInt(String(s == null ? "" : s).replace(/\D/g, ""), 10); return isFinite(n) && n > 0 && n < 1000 ? n : null; }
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
const notaOuSem = (n) => (num(n) ? fmtNota(n) : "sem nota");
const nomeDe = (p) => (S.config && S.config.nomes && S.config.nomes[p]) || (p === "di" ? "Di" : "Tati");
function tier(n) {
  if (!num(n)) return "t0";
  return n >= 4.5 ? "t1" : n >= 3.5 ? "t2" : n >= 2.5 ? "t3" : "t4";
}
const icon = (id, cls) => `<svg class="ic${cls ? " " + cls : ""}" aria-hidden="true"><use href="#${id}"/></svg>`;
function emojiDe(...txts) {
  const t = norm(txts.filter(Boolean).join(" "));
  for (const [re, e] of EMOJIS) if (re.test(t)) return e;
  return "🍽️";
}
function fmtTempo(d) {
  if (!d || !num(d.tempoMin)) return "";
  return !num(d.tempoMax) || d.tempoMax === d.tempoMin ? d.tempoMin + " min" : d.tempoMin + "–" + d.tempoMax + " min";
}
const fmtTaxa = (t) => (t === 0 ? "entrega grátis" : num(t) ? "taxa " + fmtReal(t) : "");
const plural = (n, um, varios) => n + " " + (n === 1 ? um : varios);
function vazio(titulo, texto, botoes, emo) {
  return `<div class="empty">${emo ? `<div class="emo" aria-hidden="true">${emo}</div>` : ""}<p class="big">${titulo}</p><p>${texto}</p>${botoes ? `<div class="btnrow">${botoes}</div>` : ""}</div>`;
}
const btnLer = (txt) => `<button class="btn" type="button" data-ler>${icon("i-camera")}${txt || "Ler print ou foto"}</button>`;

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
      const novo = { restaurantes: data.restaurantes || {}, pratos: data.pratos || {}, visitas: data.visitas || {}, config: data.config || null };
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
  let txt, cls = "";
  if (pend && cloudOk === false) { txt = "offline · " + plural(pend, "alteração", "alterações") + " para enviar"; cls = "off"; }
  else if (pend) { txt = "enviando…"; cls = "wait"; }
  else if (cloudOk === false) { txt = "offline · usando a cópia do aparelho"; cls = "off"; }
  else if (cloudOk === null) { txt = "carregando…"; cls = "wait"; }
  else txt = nomeDe("di") + " & " + nomeDe("tati") + " · sincronizado";
  el.textContent = txt;
  el.classList.toggle("off", cls === "off");
  el.classList.toggle("wait", cls === "wait");
}

/* garante que nada quebre por dado faltando ou estranho */
function normalize() {
  if (!S || typeof S !== "object") S = {};
  for (const k of ["restaurantes", "pratos", "visitas"]) {
    if (!S[k] || typeof S[k] !== "object" || Array.isArray(S[k])) S[k] = {};
  }
  for (const [id, r] of Object.entries(S.restaurantes)) {
    if (!r || typeof r !== "object" || !r.nome) delete S.restaurantes[id]; else r.id = id;
  }
  for (const [id, p] of Object.entries(S.pratos)) {
    if (!p || typeof p !== "object" || !p.nome || !p.rid) delete S.pratos[id]; else p.id = id;
  }
  for (const [id, v] of Object.entries(S.visitas)) {
    if (!v || typeof v !== "object" || !v.rid) { delete S.visitas[id]; continue; }
    v.id = id;
    if (v.itens && (typeof v.itens !== "object" || Array.isArray(v.itens))) delete v.itens;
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
   Fotos: nó irmão no Firebase + cópia no aparelho (Cache API)
   ============================================================ */
const FOTOS = new Map();      // id → blob: URL (ou "x" enquanto carrega)
const FALHOU = new Map();     // id → quando falhou (não insiste a cada render)
const PEND = new Map();       // id → dataURL ainda não enviado (reserva se não houver Cache API)
function fotoReq(id) { return new Request(new URL("__foto/" + encodeURIComponent(id), location.href).href); }
function dataUrlParaBlob(d) {
  const [h, b64] = d.split(",");
  const mime = (h.match(/data:([^;]+);/) || [])[1] || "image/jpeg";
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([u8], { type: mime });
}
function blobParaDataUrl(b) {
  return new Promise((ok, falha) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = falha; fr.readAsDataURL(b); });
}
async function cacheFotos() { try { return await caches.open(CACHE_FOTOS); } catch (e) { return null; } }
function filaFotos() { try { return JSON.parse(localStorage.getItem(LS_FOTOS_OUT) || "[]"); } catch (e) { return []; } }
function setFilaFotos(q) { try { localStorage.setItem(LS_FOTOS_OUT, JSON.stringify(q)); } catch (e) {} }
function imgFoto(fid) {
  if (!fid) return "";
  const u = FOTOS.get(fid);
  return `<img data-foto="${esc(fid)}" alt=""${u && u !== "x" ? ` src="${u}"` : ""}>`;
}
async function carregarFoto(id) {
  FOTOS.set(id, "x");
  let blob = null;
  const c = await cacheFotos();
  try { const r = c && (await c.match(fotoReq(id))); if (r) blob = await r.blob(); } catch (e) {}
  if (!blob && PEND.has(id)) blob = dataUrlParaBlob(PEND.get(id));
  if (!blob) {
    try {
      const r = await fetch(FOTOS_URL + "/" + encodeURIComponent(id) + ".json", { cache: "no-store" });
      if (r.ok) {
        const j = await r.json();
        if (j && typeof j.d === "string" && /^data:image\//.test(j.d)) {
          blob = dataUrlParaBlob(j.d);
          try { if (c) await c.put(fotoReq(id), new Response(blob, { headers: { "content-type": blob.type } })); } catch (e) {}
        }
      }
    } catch (e) {}
  }
  if (!blob) { FOTOS.delete(id); FALHOU.set(id, Date.now()); return; }
  const u = URL.createObjectURL(blob);
  FOTOS.set(id, u);
  $$("img[data-foto]").forEach((img) => { if (img.dataset.foto === id) img.src = u; });
}
function hidratarFotos() {
  $$("img[data-foto]:not([src])").forEach((img) => {
    const id = img.dataset.foto, u = FOTOS.get(id);
    if (u && u !== "x") { img.src = u; return; }
    if (FOTOS.has(id) || Date.now() - (FALHOU.get(id) || 0) < 30000) return;
    carregarFoto(id);
  });
}
/* foto nova (do leitor ou trocada à mão): aparece na hora e sobe para a nuvem */
async function guardarFoto(id, dataUrl) {
  const blob = dataUrlParaBlob(dataUrl);
  FOTOS.set(id, URL.createObjectURL(blob));
  PEND.set(id, dataUrl);
  const c = await cacheFotos();
  try { if (c) await c.put(fotoReq(id), new Response(blob, { headers: { "content-type": blob.type } })); } catch (e) {}
  const q = filaFotos();
  if (!q.includes(id)) { q.push(id); setFilaFotos(q); }
  enviarFotos();
}
let enviandoFotos = false, enviarDeNovo = false;
async function enviarFotos() {
  if (enviandoFotos) { enviarDeNovo = true; return; }
  enviandoFotos = true;
  let falhou = false;
  try {
    const c = await cacheFotos();
    for (const id of filaFotos()) {
      let d = PEND.get(id) || null;
      if (!d && c) { try { const r = await c.match(fotoReq(id)); if (r) d = await blobParaDataUrl(await r.blob()); } catch (e) {} }
      if (d) {
        try {
          const r = await fetch(FOTOS_URL + "/" + encodeURIComponent(id) + ".json", { method: "PUT", cache: "no-store", body: JSON.stringify({ d, em: Date.now() }) });
          if (!r.ok) throw new Error("HTTP " + r.status);
        } catch (e) { falhou = true; break; } // sem internet: tenta depois
      }
      PEND.delete(id);
      setFilaFotos(filaFotos().filter((x) => x !== id));
    }
  } finally {
    enviandoFotos = false;
    if (enviarDeNovo) { enviarDeNovo = false; if (!falhou) enviarFotos(); }
  }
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
    if (num(v) && p > 0) { s += v * p; w += p; }
  }
  return w ? s / w : null;
}
const media = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const porDataDesc = (a, b) => (b.data || "").localeCompare(a.data || "") || (b.criado || 0) - (a.criado || 0);
const foi = (v, p) => !v.quem || v.quem[p] !== false;
const itensDe = (v) => (v.itens && typeof v.itens === "object" ? Object.entries(v.itens).map(([pid, it]) => Object.assign({ pid }, it)) : []);
/* sabor de uma experiência para a pessoa: média do sabor dos pratos; sem pratos, o sabor único (registros antigos) */
function saborDe(v, p) {
  const n = v.notas && v.notas[p];
  if (!n) return null;
  if (n.pratos && typeof n.pratos === "object") {
    const xs = Object.values(n.pratos).filter(num);
    if (xs.length) return media(xs);
  }
  return num(n.sabor) ? n.sabor : null;
}
function notasDe(v, p) {
  const n = (v.notas && v.notas[p]) || {};
  return { sabor: saborDe(v, p), preco: num(n.preco) ? n.preco : null, servico: num(n.servico) ? n.servico : null };
}
const temNota = (o) => !!o && CRITERIOS.some((c) => num(o[c.k]));
function visitasDo(rid) { return Object.values(S.visitas).filter((v) => v.rid === rid).sort(porDataDesc); }
function pratosDo(rid) { return Object.values(S.pratos).filter((p) => p.rid === rid); }
function visitasDoPrato(pid) { return Object.values(S.visitas).filter((v) => v.itens && v.itens[pid]).sort(porDataDesc); }

function resumoPessoa(p, vs) {
  const minhas = vs.filter((v) => foi(v, p) && temNota(notasDe(v, p)));
  if (!minhas.length) return null;
  const crit = {};
  for (const c of CRITERIOS) {
    let s = 0, w = 0, i = 0;
    for (const v of minhas) {
      const x = notasDe(v, p)[c.k];
      const peso = S.config.recentes ? Math.pow(DECAIMENTO, i) : 1;
      i++;
      if (!num(x)) continue;
      s += x * peso; w += peso;
    }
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
  for (const c of CRITERIOS) crit[c.k] = media(ps.map((p) => por[p].crit[c.k]).filter((x) => x != null));
  const n = vs.filter((v) => PESSOAS.some((p) => foi(v, p) && temNota(notasDe(v, p)))).length;
  return { n, crit, nota: media(ps.map((p) => por[p].nota)), so: ps.length === 1 ? ps[0] : null, por };
}
function resumo(quem, vs) { return quem === "casal" ? resumoCasal(vs) : resumoPessoa(quem, vs); }
function notaVisita(v, p) { return foi(v, p) ? notaPonderada(notasDe(v, p)) : null; }
function notaVisitaCasal(v) { return media(PESSOAS.map((p) => notaVisita(v, p)).filter((x) => x != null)); }

/* sabor de um prato: as notas que a pessoa deu a ele em cada experiência */
function saborPrato(pid, p) {
  const xs = [];
  visitasDoPrato(pid).forEach((v) => {
    const n = v.notas && v.notas[p] && v.notas[p].pratos;
    if (foi(v, p) && n && num(n[pid])) xs.push(n[pid]);
  });
  if (!xs.length) return null;
  let s = 0, w = 0;
  xs.forEach((x, i) => { const peso = S.config.recentes ? Math.pow(DECAIMENTO, i) : 1; s += x * peso; w += peso; });
  return { n: xs.length, nota: s / w };
}
function resumoPrato(quem, pid) {
  if (quem !== "casal") return saborPrato(pid, quem);
  const por = { di: saborPrato(pid, "di"), tati: saborPrato(pid, "tati") };
  const ps = PESSOAS.filter((p) => por[p]);
  if (!ps.length) return null;
  return { nota: media(ps.map((p) => por[p].nota)), so: ps.length === 1 ? ps[0] : null, por, n: Math.max(...ps.map((p) => por[p].n)) };
}
/* calibrar: outros lugares (preço/serviço) ou outros pratos (sabor) em que a pessoa deu a mesma nota */
function mesmaNota(p, k, val, excetoRid) {
  const vistos = new Set(), out = [];
  Object.values(S.visitas).sort(porDataDesc).forEach((v) => {
    if (v.rid === excetoRid || vistos.has(v.rid) || !v.notas || !v.notas[p] || v.notas[p][k] !== val) return;
    const r = S.restaurantes[v.rid];
    if (r) { vistos.add(v.rid); out.push(r.nome); }
  });
  return out;
}
function mesmaNotaPrato(p, val, excetoPid) {
  const vistos = new Set(), out = [];
  Object.values(S.visitas).sort(porDataDesc).forEach((v) => {
    const n = v.notas && v.notas[p] && v.notas[p].pratos;
    if (!n) return;
    for (const [pid, x] of Object.entries(n)) {
      if (x !== val || pid === excetoPid || vistos.has(pid)) continue;
      const it = (v.itens && v.itens[pid]) || S.pratos[pid];
      if (it) { vistos.add(pid); out.push(it.nome); }
    }
  });
  return out;
}
/* foto de um lugar: a capa dele, senão a do prato mais bem avaliado (ou o mais recente) */
function fotoDoRest(r) {
  if (r.fotoId) return r.fotoId;
  const ps = pratosDo(r.id).filter((p) => p.fotoId);
  if (!ps.length) return null;
  ps.sort((a, b) => ((resumoPrato("casal", b.id) || {}).nota || 0) - ((resumoPrato("casal", a.id) || {}).nota || 0) || (b.criado || 0) - (a.criado || 0));
  return ps[0].fotoId;
}
function canaisDo(r) {
  const vs = visitasDo(r.id);
  return {
    delivery: !!(r.delivery && (num(r.delivery.tempoMin) || num(r.delivery.taxa))) || vs.some((v) => v.tipo === "delivery"),
    local: !!r.reserva || vs.some((v) => v.tipo === "local"),
  };
}
const rapido = (r) => !!(r.delivery && num(r.delivery.tempoMax || r.delivery.tempoMin) && (r.delivery.tempoMax || r.delivery.tempoMin) <= RAPIDO_MIN);
function linhaEntrega(r) {
  const d = r && r.delivery;
  if (!d) return "";
  const partes = [];
  const t = fmtTempo(d);
  if (t) partes.push(`<span class="nw">${icon("i-bolt")}${esc(t)}</span>`);
  const tx = fmtTaxa(d.taxa);
  if (tx) partes.push(`<span class="nw">${esc(tx)}</span>`);
  return partes.join(" · ");
}
function metaRest(r) { return [r.cozinha, r.bairro].filter(Boolean).join(" · "); }
function thumb(fid, emo, cls) {
  return `<span class="th ph${cls ? " " + cls : ""}"><span aria-hidden="true">${emo}</span>${imgFoto(fid)}</span>`;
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
  // páginas acompanham a nuvem; formulários não (não perdem o que está sendo digitado)
  if (sheetCtx && (sheetCtx.t === "rest" || sheetCtx.t === "prato")) renderSheet();
  hidratarFotos();
}

/* ---------- ranking ---------- */
function renderTopo() {
  $("#tipoTabs").innerHTML = [["lugares", "Lugares"], ["pratos", "Pratos"]].map(([k, n]) =>
    `<button type="button" role="tab" data-vista="${k}" aria-selected="${ui.vista === k}">${n}</button>`).join("");
  const opts = [["casal", "Casal"], ["di", nomeDe("di")], ["tati", nomeDe("tati")]];
  $("#quemSeg").innerHTML = opts.map(([k, n]) =>
    `<button type="button" role="tab" data-quemrank="${k}" aria-selected="${ui.quem === k}">${esc(n)}</button>`).join("");
}
function filtrosAtivos() {
  return (ui.cozinha ? 1 : 0) + (ui.reserva && ui.vista === "lugares" ? 1 : 0) + (ui.ordem !== "nota" ? 1 : 0) + (ui.canal ? 1 : 0) + (ui.rapido ? 1 : 0);
}
function passaRest(r, extra) {
  if (ui.cozinha && norm(r.cozinha) !== ui.cozinha) return false;
  if (ui.vista === "lugares" && ui.reserva === "sim" && !r.reserva) return false;
  if (ui.vista === "lugares" && ui.reserva === "nao" && r.reserva) return false;
  if (ui.canal) { const c = canaisDo(r); if (!c[ui.canal]) return false; }
  if (ui.rapido && !rapido(r)) return false;
  if (ui.busca) {
    const q = norm(ui.busca);
    if (![r.nome, r.cozinha, r.bairro, extra].some((x) => norm(x).includes(q))) return false;
  }
  return true;
}
function renderTools(qtd) {
  const box = $("#rankTools");
  const mostrar = qtd >= 4 || ui.busca || filtrosAtivos();
  box.hidden = !mostrar;
  if (!mostrar) return;
  $("#busca").placeholder = ui.vista === "pratos" ? "Buscar prato ou lugar" : "Buscar lugar";
  if ($("#busca").value !== ui.busca) $("#busca").value = ui.busca;
  const n = filtrosAtivos();
  $("#fCount").hidden = !n;
  $("#fCount").textContent = n;
  $("#fBtn").setAttribute("aria-expanded", String(ui.filtros));
  const panel = $("#fPanel");
  panel.hidden = !ui.filtros;
  if (ui.filtros) {
    const coz = new Map();
    Object.values(S.restaurantes).forEach((r) => { if (r.cozinha) coz.set(norm(r.cozinha), r.cozinha.trim()); });
    const ordens = ui.vista === "pratos" ? ORDENS_P : ORDENS_L;
    const chip = (k, v, txt, ic) => `<button class="chip" type="button" data-chip="${k}:${v}" aria-pressed="${k === "canal" ? ui.canal === v : !!ui[k]}">${icon(ic)}${txt}</button>`;
    const html =
      `<div class="chips" role="group" aria-label="Como pedir">${chip("canal", "delivery", "Delivery", "i-moto")}${chip("canal", "local", "No local", "i-plate")}${chip("rapido", "1", "Até " + RAPIDO_MIN + " min", "i-bolt")}</div>` +
      `<label>Cozinha<select id="fCoz" class="inp"><option value="">Todas</option>${[...coz.entries()].sort((a, b) => a[1].localeCompare(b[1], "pt-BR")).map(([k, v]) => `<option value="${esc(k)}"${ui.cozinha === k ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label>` +
      (ui.vista === "lugares" ? `<label>Reserva<select id="fRes" class="inp"><option value="">Tanto faz</option><option value="sim"${ui.reserva === "sim" ? " selected" : ""}>Precisa reservar</option><option value="nao"${ui.reserva === "nao" ? " selected" : ""}>Sem reserva</option></select></label>` : "") +
      `<label>Ordenar por<select id="fOrd" class="inp">${Object.entries(ordens).map(([k, v]) => `<option value="${k}"${ui.ordem === k ? " selected" : ""}>${v}</option>`).join("")}</select></label>`;
    if (panel.dataset.h !== html) { panel.innerHTML = html; panel.dataset.h = html; }
  }
}
function ordenar(lista, val, nota) {
  lista.sort((a, b) => {
    const va = val(a), vb = val(b);
    if (va == null && vb != null) return 1;
    if (vb == null && va != null) return -1;
    if (va !== vb) return typeof va === "string" ? vb.localeCompare(va) : (ui.ordem === "barato" ? va - vb : vb - va);
    return (nota(b) || 0) - (nota(a) || 0);
  });
  // posição com empate (mesmo valor arredondado = mesma posição)
  let prevKey = null, prevPos = 0;
  return lista.map((x, i) => {
    const v = val(x);
    const key = typeof v === "number" ? v.toFixed(1) : v;
    const pos = key === prevKey ? prevPos : i + 1;
    prevKey = key; prevPos = pos;
    return [x, pos];
  });
}
function rowRest(x, pos) {
  const { r, res, vs } = x;
  const meta = metaRest(r);
  const foot = [];
  // aviso curto primeiro: a nota foi feita sem algum critério
  const tem = CRITERIOS.filter((c) => res.crit[c.k] != null);
  if (tem.length === 1) foot.push(`só ${tem[0].nome.toLowerCase()}`);
  else if (tem.length < CRITERIOS.length) foot.push(`sem ${CRITERIOS.filter((c) => res.crit[c.k] == null).map((c) => c.nome.toLowerCase()).join(" e ")}`);
  if (ui.quem === "casal") {
    foot.push(res.so ? `só ${esc(nomeDe(res.so))} deu nota`
      : `${esc(nomeDe("di"))} ${fmtNota(res.por.di.nota)} · ${esc(nomeDe("tati"))} ${fmtNota(res.por.tati.nota)}`);
  }
  if (vs.length >= 2) foot.push(plural(vs.length, "vez", "vezes"));
  return `<li><button class="rrow" type="button" data-rest="${esc(r.id)}">` +
    (pos ? `<span class="pos${pos <= 3 ? " p" + pos : ""}">${pos}</span>` : "") +
    thumb(fotoDoRest(r), emojiDe(r.cozinha, r.nome)) +
    `<span class="rmain"><span class="rname">${esc(r.nome)}</span>` +
    (meta ? `<span class="rmeta">${esc(meta)}</span>` : "") +
    (foot.length ? `<span class="rfoot num">${foot.join(" · ")}</span>` : "") + `</span>` +
    `<span class="score ${tier(res.nota)}" aria-label="nota ${fmtNota(res.nota)}">${fmtNota(res.nota)}</span></button></li>`;
}
function rowPrato(x, pos, semLugar) {
  const { p, r, res } = x;
  const meta = [num(p.preco) ? fmtReal(p.preco) : "", semLugar ? "" : r.nome].filter(Boolean);
  const foot = res && ui.quem === "casal"
    ? (res.so ? `só ${esc(nomeDe(res.so))} deu nota` : `${esc(nomeDe("di"))} ${fmtNota(res.por.di.nota)} · ${esc(nomeDe("tati"))} ${fmtNota(res.por.tati.nota)}`) : "";
  return `<li><button class="rrow" type="button" data-prato="${esc(p.id)}">` +
    (pos ? `<span class="pos${pos <= 3 ? " p" + pos : ""}">${pos}</span>` : "") +
    thumb(p.fotoId, emojiDe(p.nome, r.cozinha)) +
    `<span class="rmain"><span class="rname">${esc(p.nome)}</span>${meta.length ? `<span class="rmeta num">${esc(meta.join(" · "))}</span>` : ""}` +
    (foot ? `<span class="rfoot num">${foot}</span>` : "") + `</span>` +
    (res ? `<span class="score ${tier(res.nota)}" aria-label="sabor ${fmtNota(res.nota)}">${fmtNota(res.nota)}</span>` : (p.quero ? `<span class="tag">${icon("i-bookmark")}quero</span>` : "")) +
    `</button></li>`;
}
function renderRanking() {
  renderTopo();
  if (ui.vista === "pratos") return renderRankPratos();
  const linhas = [];
  for (const r of Object.values(S.restaurantes)) {
    const vs = visitasDo(r.id);
    if (!vs.length) continue;
    const res = resumo(ui.quem, vs);
    linhas.push({ r, vs, res: res && res.nota != null ? res : null });
  }
  const comNota = linhas.filter((x) => x.res);
  renderTools(comNota.length);
  const lista = comNota.filter((x) => passaRest(x.r));
  const val = (x) => (ui.ordem === "vezes" ? x.vs.length : ui.ordem === "recente" ? x.vs[0].data || "" : ui.ordem === "nota" ? x.res.nota : x.res.crit[ui.ordem]);
  $("#rankList").innerHTML = ordenar(lista, val, (x) => x.res.nota).map(([x, pos]) => rowRest(x, pos)).join("");

  let extra = "";
  if (!comNota.length) {
    if (!linhas.length) {
      extra = vazio("A mesa está posta",
        "Mande o print de um pedido (iFood ou outro app) ou registre uma visita. Cada um dá nota de 0 a 5 para sabor, preço e serviço.",
        btnLer() + `<button class="btn ghost" type="button" data-nova>${icon("i-pen")}Registrar à mão</button>`, "🍽️");
    } else if (ui.quem === "casal") {
      extra = vazio("Nenhuma nota ainda", "O ranking aparece quando alguém der nota a um pedido ou visita.", "");
    } else {
      extra = vazio(`Nenhuma nota de ${esc(nomeDe(ui.quem))}`, `Quando ${esc(nomeDe(ui.quem))} der nota, o ranking aparece aqui.`, "");
    }
  } else if (!lista.length) {
    extra = vazio("Nada com esses filtros", "Mude a busca ou os filtros.", `<button class="btn ghost" type="button" data-limpar>Limpar filtros</button>`);
  }
  const semNota = linhas.filter((x) => !x.res && passaRest(x.r));
  if (semNota.length) {
    extra += `<h3 class="sec">Sem nota${ui.quem === "casal" ? "" : " de " + esc(nomeDe(ui.quem))}</h3><ul class="plain-list">` +
      semNota.map((x) => `<li><button class="rrow" type="button" data-rest="${esc(x.r.id)}">${thumb(fotoDoRest(x.r), emojiDe(x.r.cozinha, x.r.nome), "sm")}<span class="rmain"><span class="rname">${esc(x.r.nome)}</span><span class="rmeta">${plural(x.vs.length, "vez", "vezes")} · última ${fmtData(x.vs[0].data)}</span></span>${icon("i-chev")}</button></li>`).join("") +
      `</ul>`;
  }
  $("#rankExtra").innerHTML = extra;
}
function renderRankPratos() {
  const linhas = [];
  for (const p of Object.values(S.pratos)) {
    const r = S.restaurantes[p.rid];
    if (!r) continue;
    const res = resumoPrato(ui.quem, p.id);
    linhas.push({ p, r, res: res && res.nota != null ? res : null });
  }
  const comNota = linhas.filter((x) => x.res);
  renderTools(comNota.length);
  const passa = (x) => passaRest(x.r, x.p.nome);
  const lista = comNota.filter(passa);
  const ultima = (x) => { const vs = visitasDoPrato(x.p.id); return vs.length ? vs[0].data : ""; };
  const val = (x) => (ui.ordem === "barato" ? (num(x.p.preco) ? x.p.preco : null) : ui.ordem === "vezes" ? visitasDoPrato(x.p.id).length : ui.ordem === "recente" ? ultima(x) : x.res.nota);
  $("#rankList").innerHTML = ordenar(lista, val, (x) => x.res.nota).map(([x, pos]) => rowPrato(x, pos)).join("");
  let extra = "";
  if (!linhas.length) {
    extra = vazio("Nenhum prato ainda", "Os pratos aparecem quando vocês registram o que pediram — mande o print do prato ou do pedido.", btnLer(), "🍝");
  } else if (!comNota.length) {
    extra = vazio(ui.quem === "casal" ? "Nenhum prato com nota" : `Nenhuma nota de ${esc(nomeDe(ui.quem))}`, "O sabor de cada prato entra quando vocês dão nota a ele num pedido ou visita.", "");
  } else if (!lista.length) {
    extra = vazio("Nada com esses filtros", "Mude a busca ou os filtros.", `<button class="btn ghost" type="button" data-limpar>Limpar filtros</button>`);
  }
  const sem = linhas.filter((x) => !x.res && passa(x)).sort((a, b) => (b.p.criado || 0) - (a.p.criado || 0));
  if (sem.length) extra += `<h3 class="sec">Sem nota${ui.quem === "casal" ? "" : " de " + esc(nomeDe(ui.quem))}<small>${sem.length}</small></h3><ul class="plain-list">${sem.map((x) => rowPrato(x, 0)).join("")}</ul>`;
  $("#rankExtra").innerHTML = extra;
}

/* ---------- quero provar ---------- */
function renderQuero() {
  const comVisita = new Set(Object.values(S.visitas).map((v) => v.rid));
  const pratos = Object.values(S.pratos).filter((p) => p.quero && S.restaurantes[p.rid])
    .sort((a, b) => (b.atualizado || b.criado || 0) - (a.atualizado || a.criado || 0));
  const comPratoQuero = new Set(pratos.map((p) => p.rid));
  const lugares = Object.values(S.restaurantes).filter((r) => !comVisita.has(r.id) && !comPratoQuero.has(r.id))
    .sort((a, b) => (b.criado || 0) - (a.criado || 0));
  if (!pratos.length && !lugares.length) {
    $("#queroList").innerHTML = vazio("Nada para provar ainda",
      "Viu um prato que deu vontade no iFood? Tire um print e mande pra cá: a foto, o preço e o tempo de entrega vêm junto.",
      btnLer() + `<button class="btn ghost" type="button" data-novarest>${icon("i-pin")}Anotar um lugar</button>`, "🔖");
    return;
  }
  const card = (p) => {
    const r = S.restaurantes[p.rid];
    const linha = [num(p.preco) ? fmtReal(p.preco) : "", fmtTempo(r.delivery)].filter(Boolean).join(" · ");
    return `<button class="gcard" type="button" data-prato="${esc(p.id)}"><span class="gimg ph"><span aria-hidden="true">${emojiDe(p.nome, r.cozinha)}</span>${imgFoto(p.fotoId)}</span>` +
      `<span class="gtxt"><span class="gname">${esc(p.nome)}</span><span class="gsub">${esc(r.nome)}</span>${linha ? `<span class="gprice num">${esc(linha)}</span>` : ""}</span></button>`;
  };
  const row = (r) => {
    const meta = [metaRest(r) ? esc(metaRest(r)) : "", linhaEntrega(r)].filter(Boolean).join(" · ");
    return `<li><button class="rrow" type="button" data-rest="${esc(r.id)}">${thumb(fotoDoRest(r), emojiDe(r.cozinha, r.nome), "sm")}` +
      `<span class="rmain"><span class="rname">${esc(r.nome)}</span>${meta ? `<span class="rmeta">${meta}</span>` : ""}` +
      (r.reserva ? `<span class="tag">${icon("i-cal")}Reserva</span>` : "") + `</span>${icon("i-chev")}</button></li>`;
  };
  let h = "";
  if (pratos.length) h += `<h3 class="sec">Pratos<small>${pratos.length}</small></h3><div class="grid">${pratos.map(card).join("")}</div>`;
  if (lugares.length) h += `<h3 class="sec">Lugares<small>${lugares.length}</small></h3><ul class="plain-list">${lugares.map(row).join("")}</ul>`;
  $("#queroList").innerHTML = h;
}

/* ---------- diário ---------- */
function linhaQuem(v) {
  const partes = [], faltam = [];
  PESSOAS.forEach((p) => {
    if (!foi(v, p)) return;
    const n = notaVisita(v, p);
    if (n == null) faltam.push(nomeDe(p)); else partes.push(`${esc(nomeDe(p))} ${fmtNota(n)}`);
  });
  let h = partes.join(" · ");
  if (faltam.length) h += `${partes.length ? " · " : ""}falta nota de ${esc(faltam.join(" e "))}`;
  return h;
}
function gastoDe(v) {
  if (num(v.gasto)) return v.gasto;
  const its = itensDe(v);
  const soma = its.reduce((a, it) => a + (num(it.preco) ? it.preco * (it.qtd || 1) : 0), 0);
  return soma > 0 ? soma + (v.tipo === "delivery" && num(v.taxa) ? v.taxa : 0) : null;
}
function rowVisita(v, comLugar) {
  const r = S.restaurantes[v.rid];
  const its = itensDe(v);
  const nc = notaVisitaCasal(v);
  const g = gastoDe(v);
  const fid = (its.map((it) => S.pratos[it.pid] && S.pratos[it.pid].fotoId).find(Boolean)) || (r && fotoDoRest(r));
  const pratosTxt = its.length ? its.map((it) => (it.qtd > 1 ? it.qtd + "× " : "") + it.nome).join(", ") : v.pedidos || "";
  const meta = [fmtData(v.data), v.tipo === "delivery" ? "delivery" : v.tipo === "local" ? "no local" : "", num(g) ? fmtReal(g) : ""].filter(Boolean).join(" · ");
  return `<button class="rrow" type="button" data-visita="${esc(v.id)}">` +
    thumb(fid, emojiDe(its[0] && its[0].nome, r && r.cozinha, r && r.nome), "sm") +
    `<span class="rmain">${comLugar ? `<span class="rname">${esc(r.nome)}</span>` : ""}` +
    `<span class="rmeta num">${esc(meta)}</span>` +
    (pratosTxt ? `<span class="rmeta">${esc(pratosTxt)}</span>` : "") +
    `<span class="rfoot num">${linhaQuem(v)}</span></span>` +
    `<span class="score sm ${tier(nc)}">${notaOuSem(nc)}</span></button>`;
}
function renderDiario() {
  const vs = Object.values(S.visitas).filter((v) => S.restaurantes[v.rid]).sort(porDataDesc);
  if (!vs.length) {
    $("#diario").innerHTML = vazio("Nada registrado ainda", "Cada pedido ou ida a um restaurante vira uma página aqui, com os pratos e as notas da vez.",
      btnLer() + `<button class="btn ghost" type="button" data-nova>${icon("i-pen")}Registrar à mão</button>`, "📖");
    return;
  }
  const lugares = new Set(vs.map((v) => v.rid)).size;
  const gastos = vs.map(gastoDe).filter(num);
  const total = gastos.reduce((a, b) => a + b, 0);
  const porMes = new Map();
  vs.forEach((v) => { const m = (v.data || "").slice(0, 7); if (!porMes.has(m)) porMes.set(m, []); porMes.get(m).push(v); });
  // total geral numa linha (só com mais de um mês: com um mês só, o cabeçalho do mês já diz o mesmo)
  let h = porMes.size > 1 ? `<p class="dline num">${[plural(vs.length, "vez", "vezes"), plural(lugares, "lugar", "lugares"), gastos.length ? fmtReal(Math.round(total)) + " no total" : ""].filter(Boolean).join(" · ")}</p>` : "";
  for (const [m, lista] of porMes) {
    const [y, mm] = m.split("-").map(Number);
    const gm = lista.map(gastoDe).filter(num).reduce((a, b) => a + b, 0);
    h += `<div class="month">${mm ? MESES_LONGOS[mm - 1] + (y !== new Date().getFullYear() ? " de " + y : "") : "sem data"}<small class="num">${plural(lista.length, "vez", "vezes")}${gm ? " · " + fmtReal(Math.round(gm)) : ""}</small></div>`;
    h += `<div class="vlist">${lista.map((v) => rowVisita(v, true)).join("")}</div>`;
  }
  $("#diario").innerHTML = h;
}

/* ---------- ajustes ---------- */
function renderAjustes() {
  const Pp = S.config.pesos;
  const total = pesoTotal();
  const linhas = CRITERIOS.map((c) => {
    const v = Pp[c.k];
    const podeTirar = v > 0 && total - 1 > 0;
    return `<div class="wrow"><span class="wn">${c.nome}</span>` +
      `<span class="stepper"><button type="button" data-peso="${c.k}" data-d="-1" aria-label="Diminuir peso de ${c.nome}"${podeTirar ? "" : " disabled"}>−</button>` +
      `<b>${pct(c.k)}%</b><button type="button" data-peso="${c.k}" data-d="1" aria-label="Aumentar peso de ${c.nome}"${v < PESO_MAX ? "" : " disabled"}>+</button></span></div>`;
  }).join("");
  const ex = { sabor: 5, preco: 3, servico: 4 };
  const padrao = igual(Pp, PESOS_PADRAO);
  const tema = temaSalvo();
  const temas = [["auto", "Automático"], ["light", "Claro"], ["dark", "Escuro"]];
  const pend = getOutbox().length;
  const status = pend ? `${plural(pend, "alteração esperando", "alterações esperando")} internet.`
    : cloudOk ? "Tudo sincronizado com a nuvem — o que um grava, o outro vê."
    : "Sem conexão agora: usando a cópia do aparelho.";
  const euAtual = euSalvo();
  const euOpts = [["di", nomeDe("di")], ["tati", nomeDe("tati")], ["ambos", "Os dois"]];

  $("#ajustes").innerHTML =
    `<div class="card"><h2>Régua da nota</h2><p class="sub">O sabor é dado prato a prato.</p>${linhas}` +
    `<div class="example">Exemplo: sabor 5 · preço 3 · serviço 4 → nota <b>${fmtNota(notaPonderada(ex))}</b></div>` +
    (padrao ? "" : `<button class="linkbtn" type="button" data-pesopadrao>Voltar ao padrão (sabor 50% · preço 30% · serviço 20%)</button>`) +
    `</div>` +
    `<div class="card"><h2>Notas ao longo do tempo</h2>` +
    `<label class="switchrow"><span><span class="st">Recentes pesam mais</span><br><span class="sd">Cada vez mais antiga vale 70% da seguinte.</span></span>` +
    `<input type="checkbox" class="sw" id="cfgRecentes"${S.config.recentes ? " checked" : ""}></label></div>` +
    `<div class="card"><h2>Este celular é de</h2><p class="sub">Abre primeiro as notas dessa pessoa.</p>` +
    `<div class="seg" role="group" aria-label="Este celular é de">${euOpts.map(([k, n]) => `<button type="button" data-eu="${k}" aria-pressed="${euAtual === k}">${esc(n)}</button>`).join("")}</div></div>` +
    `<div class="card"><h2>Nomes</h2><div class="two">` +
    PESSOAS.map((p) => `<label class="field"><span>${p === "di" ? "Pessoa 1" : "Pessoa 2"}</span><input class="inp" id="nome-${p}" maxlength="20" value="${esc(nomeDe(p))}"></label>`).join("") +
    `</div></div>` +
    `<div class="card"><h2>Aparência</h2>` +
    `<div class="seg" role="group" aria-label="Tema">${temas.map(([k, n]) => `<button type="button" data-tema="${k}" aria-pressed="${tema === k}">${n}</button>`).join("")}</div></div>` +
    `<div class="card"><h2>Leitor de prints</h2><p class="sub">Lê no celular, sem enviar nada. Baixa ~5 MB na 1ª vez.<br>No Android: Compartilhar → Nossa Mesa.</p>` +
    `<button class="btn ghost" type="button" data-aquecer>Baixar o leitor agora</button></div>` +
    `<div class="card"><h2>Dados</h2><p class="sub">${status}</p><div class="btnrow">` +
    `<button class="btn ghost" type="button" data-exportar>Exportar</button><button class="btn ghost" type="button" data-importar>Importar</button></div></div>`;
}

/* datalists: cozinhas e restaurantes (sugestões ao digitar) */
let dlHtml = "";
function renderCozList() {
  const set = new Map(COZINHAS.map((c) => [norm(c), c]));
  Object.values(S.restaurantes).forEach((r) => { if (r.cozinha && !set.has(norm(r.cozinha))) set.set(norm(r.cozinha), r.cozinha.trim()); });
  const coz = [...set.values()].sort((a, b) => a.localeCompare(b, "pt-BR")).map((c) => `<option value="${esc(c)}"></option>`).join("");
  const rest = Object.values(S.restaurantes).map((r) => r.nome).sort((a, b) => a.localeCompare(b, "pt-BR")).map((n) => `<option value="${esc(n)}"></option>`).join("");
  const html = coz + "|" + rest;
  if (html === dlHtml) return;
  dlHtml = html;
  let a = $("#cozList"), b = $("#restList");
  if (!a) { a = document.createElement("datalist"); a.id = "cozList"; document.body.appendChild(a); }
  if (!b) { b = document.createElement("datalist"); b.id = "restList"; document.body.appendChild(b); }
  a.innerHTML = coz; b.innerHTML = rest;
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
  reposAvisos();
  $("#shBody").scrollTop = 0;
  if (!estavaAberto) { try { history.pushState({ sheet: 1 }, ""); } catch (e) {} }
}
function closeSheet(doHistorico) {
  const wrap = $("#sheet");
  if (wrap.hidden) return;
  wrap.hidden = true;
  if (L && L.img) { try { URL.revokeObjectURL(L.img); } catch (e) {} }
  sheetCtx = null; F = null; R = null; P = null; L = null;
  document.body.style.overflow = "";
  reposAvisos();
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
/* fecha o formulário: volta para a página de onde veio, ou fecha */
function voltarOuFechar() {
  const volta = sheetCtx && sheetCtx.volta;
  if (volta && ((volta.t === "rest" && S.restaurantes[volta.rid]) || (volta.t === "prato" && S.pratos[volta.pid]))) { F = R = P = null; openSheet(volta); }
  else closeSheet();
}
function renderSheet() {
  if (!sheetCtx) return;
  const t = sheetCtx.t;
  $(".sheet").classList.toggle("page", t === "rest" || t === "prato");
  if (t === "rest") renderRest();
  else if (t === "prato") renderPrato();
  else if (t === "visita") renderVisitaForm();
  else if (t === "restForm") renderRestForm();
  else if (t === "pratoForm") renderPratoForm();
  else if (t === "add") renderAdd();
  else if (t === "ler") renderLer();
  hidratarFotos();
}
function setSheet(title, sub, acts, body, foot) {
  $("#shTitle").textContent = title;
  $("#shSub").textContent = sub || "";
  $("#shSub").hidden = !sub;
  $("#shActs").innerHTML = acts || "";
  const b = $("#shBody");
  const y = b.scrollTop;
  b.innerHTML = body;
  b.scrollTop = y;
  $("#shFoot").innerHTML = foot || "";
}
function hero(fid, emo) {
  const tem = !!fid;
  return `<div class="hero${tem ? "" : " semfoto"}"><div class="himg ph"><span aria-hidden="true">${emo}</span>${imgFoto(fid)}</div></div>`;
}

/* ---------- página do restaurante ---------- */
function renderRest() {
  const r = S.restaurantes[sheetCtx.rid];
  if (!r) { closeSheet(); return; }
  const vs = visitasDo(r.id);
  const d = r.delivery || {};
  let b = hero(fotoDoRest(r), emojiDe(r.cozinha, r.nome));
  const linha2 = [metaRest(r), linhaEntrega(r)].filter(Boolean);
  const app = num(d.notaApp) ? `${icon("i-star")}${fmtNota(d.notaApp)} no app${num(d.avaliacoes) ? " (" + d.avaliacoes.toLocaleString("pt-BR") + ")" : ""}` : "";
  b += `<div class="pill loja"><span class="pt"><b>${esc(r.nome)}</b>` +
    (linha2.length ? `<small>${linha2.map((m, i) => (i ? m : esc(m))).join(" · ")}</small>` : "") +
    (app ? `<small>${app}</small>` : "") + `</span></div>`;

  if (vs.length) {
    const casal = resumoCasal(vs);
    const por = casal ? casal.por : { di: resumoPessoa("di", vs), tati: resumoPessoa("tati", vs) };
    const q = ui.quem;
    const hr = q === "casal" ? casal : por[q];
    let sub = hr ? plural(hr.n, "vez com nota", "vezes com nota") : q === "casal" ? "ninguém deu nota ainda" : `${nomeDe(q)} ainda não deu nota`;
    if (hr && q === "casal" && casal.so) sub += ` · só ${nomeDe(casal.so)} deu nota`;
    b += `<div class="det-hero"><span class="score xl ${tier(hr && hr.nota)}">${fmtNota(hr && hr.nota)}</span>` +
      `<span><b>${esc(q === "casal" ? "Nota do casal" : "Nota de " + nomeDe(q))}</b><small>${esc(sub)}</small></span></div>`;
    const soDelivery = vs.every((v) => v.tipo === "delivery");
    const cel = (res, k) => `<div class="c">${fmtNota(res && res.crit[k])}</div>`;
    const tot = (res) => `<div class="c tot">${fmtNota(res && res.nota)}</div>`;
    b += `<div class="ctable"><div>Critério</div><div class="c">${esc(nomeDe("di"))}</div><div class="c">${esc(nomeDe("tati"))}</div><div class="c">Casal</div>` +
      CRITERIOS.map((c) => `<div class="k">${c.k === "servico" && soDelivery ? "Entrega" : c.nome}<small>peso ${pct(c.k)}%</small></div>${cel(por.di, c.k)}${cel(por.tati, c.k)}${cel(casal, c.k)}`).join("") +
      `<div class="k tot">Nota</div>${tot(por.di)}${tot(por.tati)}${tot(casal)}</div>`;
    const gastos = vs.map(gastoDe).filter(num);
    let linha = `Última vez ${fmtData(vs[0].data)}`;
    if (gastos.length) linha += ` · gasto médio ${fmtReal(Math.round(gastos.reduce((a, x) => a + x, 0) / gastos.length))}`;
    b += `<p class="det-line">${linha}</p>`;
  }
  const link = safeUrl(r.link);
  const tags = [];
  if (r.reserva) tags.push(`<span class="tag">${icon("i-cal")}Precisa de reserva</span>`);
  if (link) tags.push(`<a class="chip" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${icon("i-ext")}Abrir link</a>`);
  if (tags.length) b += `<div class="det-tags">${tags.join("")}</div>`;
  if (r.reserva && r.comoReservar) b += `<p class="det-line">Como reservar: ${esc(r.comoReservar)}</p>`;
  if (r.obs) b += `<div class="det-obs">${esc(r.obs)}</div>`;

  const ps = pratosDo(r.id).map((p) => ({ p, r, res: resumoPrato(ui.quem, p.id) }));
  ps.sort((a, b2) => ((b2.res && b2.res.nota) || -1) - ((a.res && a.res.nota) || -1) || (b2.p.criado || 0) - (a.p.criado || 0));
  if (ps.length) b += `<h3 class="sec">Pratos<small>${ps.length}</small></h3><ul class="plain-list">${ps.map((x) => rowPrato(x, 0, true)).join("")}</ul>`;
  if (vs.length) b += `<h3 class="sec">Histórico<small>${vs.length}</small></h3><div class="vlist">${vs.map((v) => rowVisita(v, false)).join("")}</div>`;
  else b += `<p class="det-line" style="margin-top:16px">Vocês ainda não foram — está em Salvos.</p>`;

  const acts = `<button class="icon-btn" type="button" data-editrest="${esc(r.id)}" aria-label="Editar restaurante">${icon("i-edit")}</button>`;
  const foot = `<button class="btn block" type="button" data-nova="${esc(r.id)}">${icon("i-plus")}${vs.length ? "Registrar pedido ou visita" : "Fomos! Registrar"}</button>`;
  setSheet(r.nome, "", acts, b, foot);
}

/* ---------- página do prato ---------- */
function renderPrato() {
  const p = S.pratos[sheetCtx.pid];
  const r = p && S.restaurantes[p.rid];
  if (!p || !r) { closeSheet(); return; }
  let b = hero(p.fotoId, emojiDe(p.nome, r.cozinha));
  const linha = [metaRest(r), linhaEntrega(r)].filter(Boolean);
  b += `<button class="pill" type="button" data-rest="${esc(r.id)}"><span class="pt"><b>${esc(r.nome)}</b>` +
    (linha.length ? `<small>${linha.map((m, i) => (i ? m : esc(m))).join(" · ")}</small>` : "") + `</span>${icon("i-chev", "chev")}</button>`;
  b += `<h2 class="ptitle">${esc(p.nome)}</h2>`;
  if (p.desc) b += `<p class="pdesc">${esc(p.desc)}</p>`;
  const extras = [p.porcao, num(p.serve) ? "serve " + p.serve : ""].filter(Boolean).join(" · ");
  if (num(p.preco) || extras) b += `<p class="pprice">${num(p.preco) ? fmtReal(p.preco) : ""}${extras ? `<small>${esc(extras)}</small>` : ""}</p>`;
  const vs = visitasDoPrato(p.id);
  const casal = resumoPrato("casal", p.id);
  const q = ui.quem;
  const hr = q === "casal" ? casal : saborPrato(p.id, q);
  if (vs.length) {
    let sub = hr ? (q === "casal" ? (casal.so ? `só ${nomeDe(casal.so)} deu nota` : `${nomeDe("di")} ${fmtNota(casal.por.di.nota)} · ${nomeDe("tati")} ${fmtNota(casal.por.tati.nota)}`) : plural(hr.n, "nota", "notas"))
      : q === "casal" ? "ninguém deu nota ao sabor ainda" : `${nomeDe(q)} ainda não deu nota`;
    b += `<div class="det-hero"><span class="score xl ${tier(hr && hr.nota)}">${fmtNota(hr && hr.nota)}</span>` +
      `<span><b>${esc(q === "casal" ? "Sabor para o casal" : "Sabor para " + nomeDe(q))}</b><small>${esc(sub)}</small></span></div>`;
    b += `<h3 class="sec">Quando pediram<small>${vs.length}×</small></h3><div class="vlist">` + vs.map((v) => {
      const it = v.itens[p.id];
      const notas = PESSOAS.filter((x) => foi(v, x)).map((x) => {
        const n = v.notas && v.notas[x] && v.notas[x].pratos && v.notas[x].pratos[p.id];
        return `${esc(nomeDe(x))} ${num(n) ? n : "–"}`;
      }).join(" · ");
      return `<button class="rrow" type="button" data-visita="${esc(v.id)}"><span class="rmain"><span class="rname">${fmtData(v.data)}</span>` +
        `<span class="rmeta num">${[num(it.preco) ? fmtReal(it.preco) + (it.qtd > 1 ? " × " + it.qtd : "") : "", v.tipo === "delivery" ? "delivery" : v.tipo === "local" ? "no local" : ""].filter(Boolean).join(" · ")}</span>` +
        `<span class="rfoot num">sabor: ${notas}</span></span>${icon("i-chev")}</button>`;
    }).join("") + `</div>`;
  }
  b += `<label class="switchrow" style="margin-top:16px"><span><span class="st">Quero provar</span><br><span class="sd">${vs.length ? "Pedir de novo: fica em Salvos" : "Fica em Salvos até vocês pedirem"}</span></span>` +
    `<input type="checkbox" class="sw" id="pQuero" data-pid="${esc(p.id)}"${p.quero ? " checked" : ""}></label>`;
  const acts = `<button class="icon-btn" type="button" data-editprato="${esc(p.id)}" aria-label="Editar prato">${icon("i-edit")}</button>`;
  const foot = `<button class="btn block" type="button" data-pedimos="${esc(p.id)}">${icon("i-plus")}${vs.length ? "Pedimos de novo" : "Pedimos! Registrar"}</button>`;
  setSheet(p.nome, "", acts, b, foot);
}

/* ---------- adicionar ---------- */
function renderAdd() {
  const body = `<div class="addopts">` +
    `<button class="addopt main" type="button" data-ler><span class="ai">${icon("i-camera")}</span><span><b>Ler print ou foto</b><small>Do iFood ou de qualquer app: restaurante, prato, preço, tempo e foto saem sozinhos</small></span></button>` +
    `<button class="addopt" type="button" data-nova><span class="ai">${icon("i-pen")}</span><span><b>Registrar à mão</b><small>Um pedido ou uma visita, com as notas da vez</small></span></button>` +
    `<button class="addopt" type="button" data-novarest><span class="ai">${icon("i-pin")}</span><span><b>Anotar um lugar</b><small>Vai para Salvos</small></span></button>` +
    `</div>`;
  setSheet("Adicionar", "", "", body, "");
}

/* ---------- leitura do print ---------- */
function escolherImagem(alvo) {
  fotoAlvo = alvo;
  const inp = $("#fotoFile");
  inp.value = "";
  inp.click();
}
async function iniciarLeitura(file) {
  if (L && L.img) { try { URL.revokeObjectURL(L.img); } catch (e) {} }
  L = { estado: "lendo", prog: 0.02, msg: "Preparando a imagem…", img: URL.createObjectURL(file), file };
  const meu = L;
  openSheet({ t: "ler" });
  try {
    const res = await Leitor.ler(file, (p, m) => {
      if (L !== meu) return;
      L.prog = Math.max(L.prog, p); L.msg = m;
      const bar = $("#lerBar"), msg = $("#lerMsg");
      if (bar) bar.style.width = Math.round(L.prog * 100) + "%";
      if (msg) msg.textContent = m;
    });
    if (L !== meu) return;
    montarConfere(res);
  } catch (e) {
    if (L !== meu) return;
    L.estado = "erro";
    L.msg = (e && e.message) || "Não consegui ler essa imagem.";
  }
  if (sheetCtx && sheetCtx.t === "ler" && L === meu) renderSheet();
}
function montarConfere(res) {
  const c = res.campos;
  Object.assign(L, {
    estado: "ok", tipo: c.tipo, linhas: res.linhas, print: res.print,
    foto: res.foto || null,
    rest: c.restaurante || "", cozinha: "",
    prato: c.prato || "", preco: fmtInput(c.preco), desc: c.desc || "", porcao: c.porcao || "", serve: num(c.serve) ? c.serve : null,
    tempoMin: num(c.tempoMin) ? String(c.tempoMin) : "", tempoMax: num(c.tempoMax) ? String(c.tempoMax) : "",
    taxa: num(c.taxa) ? (c.taxa === 0 ? "0" : fmtInput(c.taxa)) : "",
    notaApp: num(c.notaApp) ? c.notaApp : null, avaliacoes: num(c.avaliacoes) ? c.avaliacoes : null,
    itens: (c.itens || []).map((it) => ({ on: true, qtd: it.qtd || 1, nome: it.nome, preco: fmtInput(it.preco) })),
    total: fmtInput(c.total), data: c.data || ymd(new Date()),
    cands: (c.candidatos || []).map((x) => ({ on: false, nome: x.nome, preco: fmtInput(x.preco) })),
  });
}
function renderLer() {
  if (!L) { closeSheet(); return; }
  if (L.estado === "lendo") {
    setSheet("Lendo o print…", "", "", `<div class="lendo"><img src="${L.img}" alt="">` +
      `<div class="bar"><i id="lerBar" style="width:${Math.round(L.prog * 100)}%"></i></div><p id="lerMsg">${esc(L.msg)}</p></div>`, "");
    return;
  }
  if (L.estado === "erro") {
    setSheet("Não deu para ler", "", "", `<div class="lendo"><img src="${L.img}" alt=""><p>${esc(L.msg)}</p></div>`,
      `<div class="btn2"><button class="btn ghost" type="button" data-ler>Tentar outra</button><button class="btn" type="button" data-lermao>Preencher à mão</button></div>`);
    return;
  }
  renderConfere();
}
function htmlFotoBox(dataUrl, temTrocar) {
  if (!dataUrl) {
    return `<div class="fotobox vazia"><span>Sem foto</span><div class="fbtns"><button type="button" data-trocarfoto>${icon("i-image")}Pôr foto</button></div></div>`;
  }
  return `<div class="fotobox"><img src="${dataUrl}" alt="Foto do prato"><div class="fbtns">` +
    (temTrocar ? `<button type="button" data-trocarfoto>${icon("i-image")}Trocar</button>` : "") +
    `<button type="button" data-tirarfoto>${icon("i-x")}Tirar</button></div></div>`;
}
/* distância de edição (o leitor às vezes troca uma letra: "Tratoria" × "Trattoria") */
function lev(a, b) {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
function restParecido(nome) {
  const n = norm(nome);
  if (n.length < 4) return null;
  let melhor = null, md = Infinity;
  for (const r of Object.values(S.restaurantes)) {
    const m = norm(r.nome);
    const d = lev(n, m);
    if (d && d <= Math.max(1, Math.floor(Math.max(n.length, m.length) * 0.15)) && d < md) { md = d; melhor = r; }
  }
  return melhor;
}
function htmlMatchRest(nome) {
  const r = acharRest(nome);
  if (!nome.trim()) return "";
  if (r) return `<p class="match" id="lerMatch">${icon("i-check")}Já está no app — vai junto com o que vocês já têm de ${esc(r.nome)}</p>`;
  const pa = restParecido(nome);
  if (pa) return `<div class="match parecido" id="lerMatch"><span>Parecido com <b>${esc(pa.nome)}</b>, que já está no app</span><button class="btn line" type="button" data-usarrest="${esc(pa.id)}">Usar</button></div>`;
  return `<p class="match" id="lerMatch">Restaurante novo</p>`;
}
function renderConfere() {
  const t = L.tipo;
  let b = "";
  const aviso = (txt) => `<p class="aviso">${txt}</p>`;
  const ehLoja = t === "loja" || t === "lista";
  if (t === "foto" && !L.linhas.length) b += aviso("Não achei texto nessa imagem — a foto fica, e o resto vocês preenchem.");
  else if (t === "foto") b += aviso("Não reconheci o tipo de tela. Confira e complete.");
  else b += `<p class="hint" style="margin:0 0 12px">Li isto do print — confira e corrija o que precisar.</p>`;

  if (t !== "pedido" && !(t === "lista" && !L.foto)) b += htmlFotoBox(L.foto, true);
  b += `<label class="field"><span>Restaurante</span><input id="lRest" class="inp" list="restList" autocomplete="off" autocapitalize="words" maxlength="80" value="${esc(L.rest)}" placeholder="Nome do restaurante"></label>` +
    `<div id="lMatchBox">${htmlMatchRest(L.rest)}</div>`;
  if (!acharRest(L.rest)) b += `<label class="field"><span>Cozinha</span><input id="lCoz" class="inp" list="cozList" maxlength="40" value="${esc(L.cozinha)}" placeholder="opcional — ex.: Italiana"></label>`;

  if (t === "pedido") {
    b += `<div class="flabel" style="margin-bottom:6px">Pratos do pedido</div><div class="cands">` + L.itens.map((it, i) =>
      `<label class="cand"><input type="checkbox" data-litem="${i}"${it.on ? " checked" : ""}><span>${it.qtd > 1 ? it.qtd + "× " : ""}${esc(it.nome)}</span><b>${it.preco ? "R$ " + esc(it.preco) : ""}</b></label>`).join("") + `</div>`;
    b += `<div class="two"><label class="field"><span>Data</span><input id="lData" type="date" class="inp" value="${esc(L.data)}" max="${ymd(new Date())}"></label>` +
      `<label class="field"><span>Total pago (R$)</span><input id="lTotal" class="inp" inputmode="decimal" value="${esc(L.total)}"></label></div>` +
      `<label class="field"><span>Taxa de entrega (R$)</span><input id="lTaxa" class="inp" inputmode="decimal" value="${esc(L.taxa)}" placeholder="0 = grátis"></label>`;
  } else if (ehLoja) {
    if (t === "loja" || L.tempoMin || L.taxa) b += htmlEntregaCampos();
    if (L.cands.length) b += `<div class="flabel" style="margin-bottom:6px">Pratos que apareceram — marque os que querem provar</div><div class="cands">` + L.cands.map((x, i) =>
      `<label class="cand"><input type="checkbox" data-lcand="${i}"${x.on ? " checked" : ""}><span>${esc(x.nome)}</span><b>R$ ${esc(x.preco)}</b></label>`).join("") + `</div>`;
  } else {
    b += `<label class="field"><span>Prato</span><textarea id="lPrato" class="inp" rows="2" maxlength="120" placeholder="Nome do prato">${esc(L.prato)}</textarea></label>` +
      `<div class="two"><label class="field"><span>Preço (R$)</span><input id="lPreco" class="inp" inputmode="decimal" value="${esc(L.preco)}" placeholder="0,00"></label>` +
      `<label class="field"><span>Porção</span><input id="lPorcao" class="inp" maxlength="30" value="${esc(L.porcao)}" placeholder="ex.: 750 g"></label></div>` +
      htmlEntregaCampos() +
      `<label class="field"><span>Descrição</span><textarea id="lDesc" class="inp" rows="3" maxlength="400">${esc(L.desc)}</textarea></label>`;
    if (L.cands.length) b += `<div class="flabel" style="margin-bottom:6px">Outros preços que apareceram</div><div class="cands">` + L.cands.map((x, i) =>
      `<label class="cand"><input type="checkbox" data-lcand="${i}"${x.on ? " checked" : ""}><span>${esc(x.nome)}</span><b>R$ ${esc(x.preco)}</b></label>`).join("") + `</div>`;
  }
  if (L.linhas && L.linhas.length) b += `<details class="lido"><summary>Ver o texto que o leitor achou</summary><pre>${esc(L.linhas.join("\n"))}</pre></details>`;

  let foot;
  if (t === "pedido") foot = `<button class="btn block" type="button" data-lsalvar="pedido">Continuar para as notas</button>`;
  else if (ehLoja) foot = `<button class="btn block" type="button" data-lsalvar="loja">${icon("i-bookmark")}Salvar para provar</button>`;
  else foot = `<div class="btn2"><button class="btn ghost" type="button" data-lsalvar="quero">${icon("i-bookmark")}Quero provar</button><button class="btn" type="button" data-lsalvar="pedimos">Pedimos!</button></div>`;
  const titulo = t === "pedido" ? "Pedido lido" : t === "loja" ? "Restaurante lido" : t === "lista" ? "Pratos lidos" : t === "prato" ? "Prato lido" : "Confira";
  setSheet(titulo, "", "", b, foot);
}
function htmlEntregaCampos() {
  const app = num(L.notaApp) ? `<p class="hint" style="margin:-8px 0 14px">${icon("i-star")} ${fmtNota(L.notaApp)} no app${num(L.avaliacoes) ? " · " + L.avaliacoes.toLocaleString("pt-BR") + " avaliações" : ""}</p>` : "";
  return `<div class="flabel" style="margin-bottom:6px">Entrega pelo app</div>` +
    `<div class="two" style="grid-template-columns:1fr 1fr 1.2fr"><label class="field"><span class="sub" style="margin:0">de (min)</span><input id="lTMin" class="inp" inputmode="numeric" value="${esc(L.tempoMin)}"></label>` +
    `<label class="field"><span class="sub" style="margin:0">até (min)</span><input id="lTMax" class="inp" inputmode="numeric" value="${esc(L.tempoMax)}"></label>` +
    `<label class="field"><span class="sub" style="margin:0">taxa (R$)</span><input id="lTaxa" class="inp" inputmode="decimal" value="${esc(L.taxa)}" placeholder="0 = grátis"></label></div>` + app;
}
function acharRest(nome) {
  const n = norm(nome);
  return n ? Object.values(S.restaurantes).find((r) => norm(r.nome) === n) || null : null;
}
function acharPrato(rid, nome) {
  const n = norm(nome);
  return n ? Object.values(S.pratos).find((p) => p.rid === rid && norm(p.nome) === n) || null : null;
}
/* grava restaurante (novo ou existente, com os dados de entrega do print) e devolve {rid, ops} */
function opsRest(nome, cozinha, comEntrega) {
  const agora = Date.now();
  const ops = [];
  const r = acharRest(nome);
  const del = comEntrega ? limpa({ tempoMin: parseInt0(L.tempoMin), tempoMax: parseInt0(L.tempoMax), taxa: parseTaxa(L.taxa), notaApp: L.notaApp, avaliacoes: L.avaliacoes, em: agora }) : {};
  const temDel = num(del.tempoMin) || num(del.taxa) || num(del.notaApp);
  if (del.taxa === 0) del.taxa = 0;
  if (r) {
    if (temDel) ops.push({ m: "PATCH", p: "restaurantes/" + r.id, b: { delivery: Object.assign({}, r.delivery || {}, del), atualizado: agora } });
    return { rid: r.id, ops, novo: false };
  }
  const rid = uid("r");
  const novo = limpa({ id: rid, nome: nome.trim(), cozinha: (cozinha || "").trim(), criado: agora, atualizado: agora });
  novo.reserva = false;
  if (temDel) novo.delivery = del;
  ops.push({ m: "PUT", p: "restaurantes/" + rid, b: novo });
  return { rid, ops, novo: true };
}
/* a leitura acabou (seguiu para a página ou para o formulário): solta a imagem */
function soltarLeitura() {
  if (L && L.img) { try { URL.revokeObjectURL(L.img); } catch (e) {} }
  L = null;
}
function salvarLeitura(modo) {
  const nome = (L.rest || "").trim();
  if (!nome) { toast("Qual é o restaurante?"); const i = $("#lRest"); if (i) i.focus(); return; }
  const agora = Date.now();
  if (modo === "quero" || modo === "pedimos") {
    const nomeP = (L.prato || "").trim().replace(/\s+/g, " ");
    if (!nomeP) { toast("Qual é o prato?"); const i = $("#lPrato"); if (i) i.focus(); return; }
    const { rid, ops } = opsRest(nome, L.cozinha, true);
    const existe = acharPrato(rid, nomeP);
    const pid = existe ? existe.id : uid("p");
    let fotoId = null;
    if (L.foto && !(existe && existe.fotoId)) { fotoId = uid("f"); guardarFoto(fotoId, L.foto); }
    const campos = limpa({ preco: parseReal(L.preco), desc: L.desc.trim(), porcao: L.porcao.trim(), serve: L.serve });
    if (!existe) ops.push({ m: "PUT", p: "pratos/" + pid, b: limpa(Object.assign({ id: pid, rid, nome: nomeP }, campos, { fotoId, quero: modo === "quero" ? true : null, criado: agora, atualizado: agora })) });
    else {
      const patch = Object.assign({}, campos, { atualizado: agora });
      if (fotoId) patch.fotoId = fotoId;
      if (modo === "quero") patch.quero = true;
      ops.push({ m: "PATCH", p: "pratos/" + pid, b: patch });
    }
    const taxa = parseTaxa(L.taxa);
    const ehDel = num(parseInt0(L.tempoMin)) || num(taxa) || num(L.notaApp);
    mutate(ops);
    soltarLeitura();
    if (modo === "quero") { openSheet({ t: "prato", pid }); toast("Salvo para provar"); return; }
    novaVisita(rid, null, { tipo: ehDel ? "delivery" : "", taxa, itens: [{ pid, nome: nomeP, preco: parseReal(L.preco), qtd: 1 }] });
    return;
  }
  if (modo === "pedido") {
    const sel = L.itens.filter((it) => it.on && it.nome.trim());
    const { rid, ops } = opsRest(nome, L.cozinha, false);
    const itens = sel.map((it) => {
      const nm = it.nome.trim();
      const ex = acharPrato(rid, nm);
      const pid = ex ? ex.id : uid("p");
      const preco = parseReal(it.preco);
      const unit = preco && it.qtd > 1 ? Math.round((preco / it.qtd) * 100) / 100 : preco; // no pedido o preço é da linha (qtd × unitário)
      if (!ex) ops.push({ m: "PUT", p: "pratos/" + pid, b: limpa({ id: pid, rid, nome: nm, preco: unit, criado: agora, atualizado: agora }) });
      else if (unit) ops.push({ m: "PATCH", p: "pratos/" + pid, b: { preco: unit, atualizado: agora } });
      return { pid, nome: nm, preco: unit, qtd: it.qtd || 1 };
    });
    const pre = { tipo: "delivery", taxa: parseTaxa(L.taxa), gasto: parseReal(L.total), data: /^\d{4}-\d{2}-\d{2}$/.test(L.data) ? L.data : null, itens };
    mutate(ops);
    soltarLeitura();
    novaVisita(rid, null, pre);
    return;
  }
  if (modo === "loja") {
    const { rid, ops, novo } = opsRest(nome, L.cozinha, true);
    if (L.foto && novo) { const fid = uid("f"); guardarFoto(fid, L.foto); ops[ops.length - 1].b.fotoId = fid; }
    L.cands.filter((x) => x.on).forEach((x) => {
      const ex = acharPrato(rid, x.nome);
      if (ex) ops.push({ m: "PATCH", p: "pratos/" + ex.id, b: { quero: true, atualizado: agora } });
      else { const pid = uid("p"); ops.push({ m: "PUT", p: "pratos/" + pid, b: limpa({ id: pid, rid, nome: x.nome.trim(), preco: parseReal(x.preco), quero: true, criado: agora, atualizado: agora }) }); }
    });
    mutate(ops);
    soltarLeitura();
    openSheet({ t: "rest", rid });
    toast("Salvo para provar");
  }
}

/* ---------- formulário da experiência (pedido ou visita) ---------- */
function novaVisita(rid, volta, pre) {
  pre = pre || {};
  const r = rid && S.restaurantes[rid];
  let tipo = pre.tipo || "";
  if (!tipo && r) { const ult = visitasDo(r.id)[0]; tipo = ult && ult.tipo ? ult.tipo : r.delivery ? "delivery" : ""; }
  F = {
    id: null, rid: r ? rid : null, nome: "", novo: { cozinha: "", bairro: "", reserva: false },
    tipo, data: pre.data || ymd(new Date()), quem: { di: true, tati: true },
    itens: (pre.itens || []).map((it) => ({ pid: it.pid, nome: it.nome, preco: fmtInput(it.preco), qtd: it.qtd || 1 })),
    notas: { di: { pratos: {} }, tati: { pratos: {} } },
    taxa: num(pre.taxa) ? (pre.taxa === 0 ? "0" : fmtInput(pre.taxa)) : "", tempo: "", gasto: num(pre.gasto) ? fmtInput(pre.gasto) : "",
    pedidos: "", obs: "", addNome: "", addPreco: "", orig: null, abertos: abertosPadrao(),
    resumoAberto: !(r && pre.itens && pre.itens.length),
  };
  preencherTaxa();
  openSheet({ t: "visita", volta });
}
/* delivery sem taxa digitada: usa a taxa que o app mostrou para o lugar (do print) */
function preencherTaxa() {
  if (!F || F.tipo !== "delivery" || F.taxa) return;
  const r = F.rid && S.restaurantes[F.rid];
  if (r && r.delivery && num(r.delivery.taxa)) F.taxa = r.delivery.taxa === 0 ? "0" : fmtInput(r.delivery.taxa);
}
function abertosPadrao() {
  if (!eu) return { di: true, tati: true };
  const outro = eu === "di" ? "tati" : "di";
  return { [eu]: true, [outro]: false };
}
function editarVisita(vid, volta) {
  const v = S.visitas[vid];
  if (!v) return;
  const n = v.notas || {};
  const cp = (o) => { const x = Object.assign({}, o || {}); x.pratos = Object.assign({}, (o && o.pratos) || {}); return x; };
  F = {
    id: v.id, rid: v.rid, nome: "", novo: { cozinha: "", bairro: "", reserva: false },
    tipo: v.tipo || "", data: v.data || ymd(new Date()), quem: { di: foi(v, "di"), tati: foi(v, "tati") },
    itens: itensDe(v).map((it) => ({ pid: it.pid, nome: it.nome, preco: fmtInput(it.preco), qtd: it.qtd || 1 })),
    notas: { di: cp(n.di), tati: cp(n.tati) },
    taxa: num(v.taxa) ? (v.taxa === 0 ? "0" : fmtInput(v.taxa)) : "", tempo: num(v.tempo) ? String(v.tempo) : "",
    gasto: num(v.gasto) ? fmtInput(v.gasto) : "", pedidos: v.pedidos || "", obs: v.obs || "", addNome: "", addPreco: "",
    orig: clone(v), abertos: abertosPadrao(),
    resumoAberto: !(S.restaurantes[v.rid] && itensDe(v).length),
  };
  openSheet({ t: "visita", volta });
}
function htmlPicker() {
  const r = F.rid && S.restaurantes[F.rid];
  if (r) {
    const meta = metaRest(r);
    return `<div class="flabel" style="margin-bottom:6px">Restaurante</div><div class="picked"><span><b>${esc(r.nome)}</b>${meta ? `<br><span class="sub">${esc(meta)}</span>` : ""}</span>` +
      `<button class="btn" type="button" data-trocar>Trocar</button></div>`;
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
  lista = lista.slice(0, q ? 6 : 4);
  if (!lista.length) return "";
  return (q ? "" : `<span class="hint">Recentes:</span>`) + lista.map((r) =>
    `<button class="sug" type="button" data-pick="${esc(r.id)}"><b>${esc(r.nome)}</b>${r.cozinha ? `<span> · ${esc(r.cozinha)}</span>` : ""}</button>`).join("");
}
function htmlNovo() {
  const nome = F.nome.trim();
  if (!nome || acharRest(nome)) return "";
  return `<div class="newrest"><p class="hint" style="margin:0 0 8px">Restaurante novo — complete se quiser:</p>` +
    `<div class="two"><label class="field"><span>Cozinha</span><input id="nCoz" class="inp" list="cozList" maxlength="40" value="${esc(F.novo.cozinha)}"></label>` +
    `<label class="field"><span>Bairro</span><input id="nBai" class="inp" maxlength="60" value="${esc(F.novo.bairro)}"></label></div>` +
    `<label class="switchrow" style="margin-bottom:0;background:var(--card)"><span class="st">Precisa de reserva</span><input type="checkbox" class="sw" id="nRes"${F.novo.reserva ? " checked" : ""}></label></div>`;
}
function htmlItens() {
  const ridSel = F.rid;
  const r = ridSel && S.restaurantes[ridSel];
  let h = `<div class="items">` + F.itens.map((it, i) => {
    const p = S.pratos[it.pid];
    return `<div class="item">${thumb(p && p.fotoId, emojiDe(it.nome, r && r.cozinha))}` +
      `<div class="in"><b>${esc(it.nome)}</b><div class="row"><input class="inp" inputmode="decimal" data-ipreco="${i}" value="${esc(it.preco)}" placeholder="R$" aria-label="Preço de ${esc(it.nome)}">` +
      `<span class="qty"><button type="button" data-iqtd="${i}:-1" aria-label="Menos">−</button><b>${it.qtd}</b><button type="button" data-iqtd="${i}:1" aria-label="Mais">+</button></span></div></div>` +
      `<button class="del" type="button" data-idel="${i}" aria-label="Tirar ${esc(it.nome)}">${icon("i-x")}</button></div>`;
  }).join("") + `</div>`;
  // adicionar prato: os do cardápio deles nesse lugar (que ainda não estão) ou um novo
  const ja = new Set(F.itens.map((it) => it.pid));
  const q = norm(F.addNome);
  let sugs = ridSel ? pratosDo(ridSel).filter((p) => !ja.has(p.id) && (!q || norm(p.nome).includes(q))) : [];
  sugs = sugs.slice(0, 5);
  h += `<div class="addprato"><div class="two" style="grid-template-columns:1fr 104px"><input id="vAddNome" class="inp" maxlength="120" autocomplete="off" placeholder="${F.itens.length ? "Mais um prato" : "Nome do prato"}" value="${esc(F.addNome)}" aria-label="Nome do prato">` +
    `<input id="vAddPreco" class="inp" inputmode="decimal" placeholder="R$" value="${esc(F.addPreco)}" aria-label="Preço do prato"></div>` +
    `<div class="sugs" id="vAddSugs">${sugs.map((p) => `<button class="sug" type="button" data-addp="${esc(p.id)}"><b>${esc(p.nome)}</b>${num(p.preco) ? `<span> · ${fmtReal(p.preco)}</span>` : ""}</button>`).join("")}</div>` +
    `<button class="btn ghost" type="button" data-addnovo${F.addNome.trim() ? "" : " disabled"}>${icon("i-plus")}Adicionar prato</button></div>`;
  return h;
}
function somaItens() {
  return F.itens.reduce((a, it) => { const p = parseReal(it.preco); return a + (p ? p * (it.qtd || 1) : 0); }, 0);
}
function htmlCalc() {
  const s = somaItens();
  if (!s) return "";
  const tx = F.tipo === "delivery" ? parseTaxa(F.taxa) : null;
  const tot = s + (num(tx) ? tx : 0);
  return `Pratos ${fmtReal(s)}${num(tx) ? (tx ? " + taxa " + fmtReal(tx) : " + entrega grátis") : ""} = <b>${fmtReal(tot)}</b>${F.gasto.trim() ? " · vale o que vocês digitaram" : ""}`;
}
/* sem nota: o que o critério mede · com nota: outros lugares/pratos com a mesma nota (calibra a régua) */
function hintTexto(p, crit, v, primeiro) {
  if (!num(v)) return primeiro ? crit.dica : "";
  const outros = crit.pid ? mesmaNotaPrato(p, v, crit.pid) : mesmaNota(p, crit.k, v, F.rid);
  if (!outros.length) return "";
  return `Também ${v}: ${outros.slice(0, 3).join(", ")}${outros.length > 3 ? ` e mais ${outros.length - 3}` : ""}`;
}
function critsDoForm() {
  const del = F.tipo === "delivery";
  const out = [];
  if (F.itens.length) {
    F.itens.forEach((it) => out.push({ k: "sabor", pid: it.pid, nome: F.itens.length > 1 ? "Sabor · " + it.nome : "Sabor", dica: CRITERIOS[0].dica }));
  } else out.push({ k: "sabor", nome: "Sabor", dica: CRITERIOS[0].dica });
  out.push({ k: "preco", nome: "Preço", dica: CRITERIOS[1].dica });
  out.push({ k: "servico", nome: del ? "Entrega" : "Serviço", dica: del ? CRITERIOS[2].dicaDel : CRITERIOS[2].dica });
  return out;
}
const valorCrit = (p, c) => (c.pid ? F.notas[p].pratos[c.pid] : F.notas[p][c.k]);
function rateRow(p, c, primeiro) {
  const v = valorCrit(p, c);
  const key = p + "|" + (c.pid ? "prato:" + c.pid : c.k);
  const btns = [0, 1, 2, 3, 4, 5].map((i) =>
    `<button type="button" data-rate="${esc(key)}|${i}" aria-pressed="${v === i}" aria-label="${esc(c.nome)} ${i}">${i}</button>`).join("");
  return `<div class="rate"><div class="rl"><b>${esc(c.nome)}</b></div>` +
    `<div class="steps" role="group" aria-label="${esc(c.nome)} — ${esc(nomeDe(p))}">${btns}</div>` +
    `<div class="rh" data-hint="${esc(key)}">${esc(hintTexto(p, c, v, primeiro))}</div></div>`;
}
function notasRascunho(p) {
  const n = F.notas[p];
  const xs = F.itens.length ? F.itens.map((it) => n.pratos[it.pid]).filter(num) : [];
  const sabor = xs.length ? media(xs) : (!F.itens.length && num(n.sabor) ? n.sabor : null);
  return { sabor, preco: num(n.preco) ? n.preco : null, servico: num(n.servico) ? n.servico : null };
}
function blocoPessoa(p, primeiro) {
  const nt = notaPonderada(notasRascunho(p));
  const aberto = F.abertos[p] !== false;
  let last = "";
  if (aberto && F.rid) {
    const prev = visitasDo(F.rid).find((v) => v.id !== F.id && foi(v, p) && temNota(notasDe(v, p)));
    if (prev) { const o = notasDe(prev, p); last = `<p class="plast">Última vez aqui (${fmtData(prev.data)}): ${CRITERIOS.map((c) => `${c.nome.toLowerCase()} ${num(o[c.k]) ? fmtNota(o[c.k]) : "–"}`).join(" · ")}</p>`; }
  }
  return `<div class="pblock${aberto ? " aberto" : ""}" data-p="${p}"><div class="phead"><button class="fold" type="button" data-fold="${p}" aria-expanded="${aberto}">${icon("i-chev", "chev")}<h3>Notas de ${esc(nomeDe(p))}</h3></button>` +
    `<span class="score sm ${tier(nt)}" data-pnota="${p}">${notaOuSem(nt)}</span></div>` +
    (aberto ? last + critsDoForm().map((c, i) => rateRow(p, c, primeiro && i === 0)).join("") : "") + `</div>`;
}
function htmlBlocos() {
  let h = "";
  if (euSalvo() === null) h += `<div class="eu"><p>Quem está dando nota neste celular?</p><div class="who">${PESSOAS.map((p) => `<button type="button" data-seteu="${p}">${esc(nomeDe(p))}</button>`).join("")}<button type="button" data-seteu="ambos">Os dois</button></div></div>`;
  const ordem = eu ? [eu, eu === "di" ? "tati" : "di"] : PESSOAS;
  const quem = ordem.filter((p) => F.quem[p]);
  return h + quem.map((p, i) => blocoPessoa(p, i === 0)).join("");
}
function notaRascunho() {
  return media(PESSOAS.filter((p) => F.quem[p]).map((p) => notaPonderada(notasRascunho(p))).filter((x) => x != null));
}
function atualizaTotais() {
  PESSOAS.forEach((p) => {
    const el = $(`[data-pnota="${p}"]`);
    if (!el) return;
    const n = notaPonderada(notasRascunho(p));
    el.textContent = notaOuSem(n);
    el.className = "score sm " + tier(n);
  });
  const t = $("#vTotal");
  if (t) { const n = notaRascunho(); t.textContent = notaOuSem(n); t.className = "score sm " + tier(n); }
  const lbl = $("#vTotalLbl");
  if (lbl) lbl.textContent = "Nota da vez" + (F.quem.di && F.quem.tati ? " (casal)" : "");
}
/* linha do bloco recolhível: restaurante · data · pratos · total */
function resumoForm() {
  const r = F.rid && S.restaurantes[F.rid];
  const nq = F.itens.reduce((a, it) => a + (it.qtd || 1), 0);
  const s = somaItens();
  const tx = F.tipo === "delivery" ? parseTaxa(F.taxa) : null;
  const g = parseReal(F.gasto);
  const tot = num(g) ? g : s ? s + (num(tx) ? tx : 0) : null;
  const partes = [fmtData(F.data), nq ? plural(nq, "prato", "pratos") : "sem pratos", num(tot) ? fmtReal(tot) : ""].filter(Boolean);
  return `<b>${esc(r ? r.nome : F.nome.trim() || "Restaurante")}</b><small class="num">${esc(partes.join(" · "))}</small>`;
}
function atualizaResumo() { const el = $("#vResumoSum"); if (el) el.innerHTML = resumoForm(); }
function abrirResumo() { F.resumoAberto = true; const d = $("#vResumo"); if (d) d.open = true; }
function renderVisitaForm() {
  const tipos = [["delivery", "Delivery", "i-moto"], ["local", "No local", "i-plate"]];
  const quem = PESSOAS.map((p) => `<button type="button" data-quem="${p}" aria-pressed="${!!F.quem[p]}">${esc(nomeDe(p))}</button>`).join("");
  const del = F.tipo === "delivery";
  const campos =
    `<div id="vRest">${htmlPicker()}</div>` +
    `<div class="two"><label class="field"><span>Data</span><input id="vData" type="date" class="inp" value="${esc(F.data)}" max="${ymd(new Date())}"></label>` +
    `<div class="field"><span>${del ? "Quem pediu" : "Quem foi"}</span><div class="who check" style="margin:0">${quem}</div></div></div>` +
    `<div class="flabel" style="margin-bottom:6px">Pratos</div><div id="vItens">${htmlItens()}</div>` +
    (del ? `<div class="two"><label class="field"><span>Taxa de entrega (R$)</span><input id="vTaxa" class="inp" inputmode="decimal" placeholder="0 = grátis" value="${esc(F.taxa)}"></label>` +
      `<label class="field"><span>Chegou em (min)</span><input id="vTempo" class="inp" inputmode="numeric" placeholder="opcional" value="${esc(F.tempo)}"></label></div>` : "") +
    `<label class="field"><span>Gasto total (R$)</span><input id="vGasto" class="inp" inputmode="decimal" placeholder="${somaItens() ? "calculado pelos pratos" : "opcional"}" value="${esc(F.gasto)}"></label>` +
    `<p class="calc" id="vCalc">${htmlCalc()}</p>`;
  const body =
    `<div class="seg tipo" role="group" aria-label="Tipo">${tipos.map(([k, n, ic]) => `<button type="button" data-tipo="${k}" aria-pressed="${F.tipo === k}">${icon(ic)}${n}</button>`).join("")}</div>` +
    `<details class="resumo" id="vResumo"${F.resumoAberto ? " open" : ""}><summary><span class="rs" id="vResumoSum">${resumoForm()}</span>${icon("i-chev", "chev")}</summary>` +
    `<div class="rbody">${campos}</div></details>` +
    `<div id="pblocks">${htmlBlocos()}</div>` +
    (F.pedidos ? `<label class="field"><span>O que pediram (anotação antiga)</span><textarea id="vPed" class="inp" rows="2" maxlength="500">${esc(F.pedidos)}</textarea></label>` : "") +
    `<label class="field"><span>Como foi</span><textarea id="vObs" class="inp" rows="3" maxlength="1000" placeholder="O que marcou? Pediriam de novo?">${esc(F.obs)}</textarea></label>` +
    (F.id ? `<button class="btn danger block" type="button" data-delvisita="${esc(F.id)}">${del ? "Excluir pedido" : F.tipo === "local" ? "Excluir visita" : "Excluir registro"}</button>` : "");
  const nt = notaRascunho();
  const foot = `<div class="total"><span id="vTotalLbl">Nota da vez${F.quem.di && F.quem.tati ? " (casal)" : ""}</span><span id="vTotal" class="score sm ${tier(nt)}">${notaOuSem(nt)}</span></div>` +
    `<button class="btn block" type="button" data-salvarvisita>Salvar</button>`;
  const titulo = F.id ? (del ? "Editar pedido" : F.tipo === "local" ? "Editar visita" : "Editar registro")
    : del ? "Novo pedido" : F.tipo === "local" ? "Nova visita" : "Registrar";
  setSheet(titulo, "", "", body, foot);
}
function refazItens() {
  atualizaResumo();
  const box = $("#vItens");
  if (box) box.innerHTML = htmlItens();
  const pb = $("#pblocks");
  if (pb) pb.innerHTML = htmlBlocos();
  const c = $("#vCalc");
  if (c) c.innerHTML = htmlCalc();
  const g = $("#vGasto");
  if (g) g.placeholder = somaItens() ? "calculado pelos pratos" : "opcional";
  atualizaTotais();
  hidratarFotos();
}
function soNotas(o, itensPids) {
  const out = {};
  if (!o) return null;
  if (num(o.preco)) out.preco = o.preco;
  if (num(o.servico)) out.servico = o.servico;
  if (itensPids.length) {
    const pr = {};
    itensPids.forEach((pid) => { if (o.pratos && num(o.pratos[pid])) pr[pid] = o.pratos[pid]; });
    if (Object.keys(pr).length) out.pratos = pr;
  } else if (num(o.sabor)) out.sabor = o.sabor;
  return Object.keys(out).length ? out : null;
}
function salvarVisita() {
  let rid = F.rid && S.restaurantes[F.rid] ? F.rid : null;
  const ops = [];
  const agora = Date.now();
  if (!rid) {
    const nome = F.nome.trim();
    if (!nome) { toast("Escolha ou digite o restaurante"); abrirResumo(); const i = $("#vNome"); if (i) i.focus(); return; }
    const existe = acharRest(nome);
    if (existe) rid = existe.id;
    else {
      const r = limpa({ id: uid("r"), nome, cozinha: F.novo.cozinha.trim(), bairro: F.novo.bairro.trim(), criado: agora, atualizado: agora });
      r.reserva = !!F.novo.reserva;
      ops.push({ m: "PUT", p: "restaurantes/" + r.id, b: r });
      rid = r.id;
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(F.data)) { toast("Escolha a data"); abrirResumo(); return; }
  // pratos: os novos entram no cardápio do lugar; quem foi pedido sai do "quero provar"
  if (F.addNome.trim()) adicionarItemNovo();
  const itens = {};
  F.itens.forEach((it) => {
    let pid = it.pid;
    const preco = parseReal(it.preco);
    const cat = S.pratos[pid];
    if (!cat || cat.rid !== rid) {
      const ex = acharPrato(rid, it.nome);
      if (ex) pid = ex.id;
      else {
        if (!pid || S.pratos[pid]) pid = uid("p");
        ops.push({ m: "PUT", p: "pratos/" + pid, b: limpa({ id: pid, rid, nome: it.nome, preco, criado: agora, atualizado: agora }) });
      }
      // a nota do prato acompanha o novo id
      PESSOAS.forEach((p) => { const pr = F.notas[p].pratos; if (pr && it.pid !== pid && num(pr[it.pid])) { pr[pid] = pr[it.pid]; delete pr[it.pid]; } });
      it.pid = pid;
    }
    const c2 = S.pratos[pid];
    if (c2 && !F.id) {
      const patch = {};
      if (c2.quero) patch.quero = null;
      if (preco && preco !== c2.preco) patch.preco = preco;
      if (Object.keys(patch).length) { patch.atualizado = agora; ops.push({ m: "PATCH", p: "pratos/" + pid, b: patch }); }
    }
    itens[pid] = limpa({ nome: it.nome, preco, qtd: it.qtd > 1 ? it.qtd : null });
    if (!itens[pid].qtd) itens[pid].qtd = 1;
  });
  const pids = Object.keys(itens);
  const notas = {};
  PESSOAS.forEach((p) => { const n = F.quem[p] ? soNotas(F.notas[p], pids) : null; if (n) notas[p] = n; });
  const soma = somaItens();
  const taxa = F.tipo === "delivery" ? parseTaxa(F.taxa) : null;
  let gasto = parseReal(F.gasto);
  if (!gasto && soma) gasto = Math.round((soma + (num(taxa) ? taxa : 0)) * 100) / 100;
  const base = {
    rid, data: F.data, tipo: F.tipo || null, quem: { di: !!F.quem.di, tati: !!F.quem.tati },
    itens: pids.length ? itens : null, gasto, taxa: num(taxa) ? taxa : null,
    tempo: F.tipo === "delivery" ? parseInt0(F.tempo) : null,
    pedidos: F.pedidos.trim() || null, obs: F.obs.trim() || null,
  };
  if (!F.id) {
    const v = limpa(Object.assign({ id: uid("v") }, base, { notas, criado: agora, atualizado: agora }));
    v.quem = base.quem; // limpa() não pode tirar o "false" de quem não foi
    if (base.taxa === 0) v.taxa = 0;
    ops.push({ m: "PUT", p: "visitas/" + v.id, b: v });
  } else {
    const o = F.orig;
    const patch = {};
    for (const k of ["rid", "data", "tipo", "gasto", "taxa", "tempo", "pedidos", "obs"]) {
      if (!igual(o[k] ?? null, base[k])) patch[k] = base[k];
    }
    if (!igual(o.itens || null, base.itens)) patch.itens = base.itens;
    if (!igual({ di: foi(o, "di"), tati: foi(o, "tati") }, base.quem)) patch.quem = base.quem;
    PESSOAS.forEach((p) => {
      const antes = o.notas && o.notas[p] ? o.notas[p] : null;
      const depois = notas[p] || null;
      if (!igual(antes, depois)) patch["notas/" + p] = depois; // só a pessoa que mudou
    });
    if (Object.keys(patch).length) {
      patch.atualizado = agora;
      ops.push({ m: "PATCH", p: "visitas/" + F.id, b: patch });
    }
  }
  const eraNova = !F.id;
  const semNota = !Object.keys(notas).length;
  const voltaPara = sheetCtx.volta || (eraNova ? { t: "rest", rid } : null);
  if (ops.length) mutate(ops);
  F = null;
  if (voltaPara && ((voltaPara.t === "rest" && S.restaurantes[voltaPara.rid]) || (voltaPara.t === "prato" && S.pratos[voltaPara.pid]))) openSheet(voltaPara);
  else closeSheet();
  toast(eraNova ? (semNota ? "Salvo — dá pra pôr as notas depois" : "Salvo") : "Atualizado");
}
/* experiência antiga (sabor único) que ganhou o 1º prato: o sabor vira o sabor desse prato */
function migrarSaborUnico() {
  if (F.itens.length !== 1) return;
  PESSOAS.forEach((p) => {
    const n = F.notas[p];
    if (num(n.sabor) && !Object.values(n.pratos).some(num)) n.pratos[F.itens[0].pid] = n.sabor;
  });
}
function adicionarItemNovo() {
  const nome = F.addNome.trim().replace(/\s+/g, " ");
  if (!nome) return;
  const ex = F.rid ? acharPrato(F.rid, nome) : null;
  if (ex && F.itens.some((it) => it.pid === ex.id)) { F.addNome = ""; F.addPreco = ""; return; }
  F.itens.push({ pid: ex ? ex.id : uid("p"), nome: ex ? ex.nome : nome, preco: F.addPreco.trim() || (ex && num(ex.preco) ? fmtInput(ex.preco) : ""), qtd: 1 });
  F.addNome = ""; F.addPreco = "";
  migrarSaborUnico();
}
function excluirVisita(vid) {
  const v = S.visitas[vid];
  if (!v) return;
  const snap = clone(v);
  voltarOuFechar();
  mutate({ m: "DELETE", p: "visitas/" + vid });
  showUndo(v.tipo === "delivery" ? "Pedido excluído" : v.tipo === "local" ? "Visita excluída" : "Registro excluído", () => mutate({ m: "PUT", p: "visitas/" + vid, b: snap }));
}

/* ---------- formulário do restaurante ---------- */
function abrirRestForm(rid, volta) {
  const r = rid && S.restaurantes[rid];
  const d = (r && r.delivery) || {};
  R = r ? Object.assign({ cozinha: "", bairro: "", reserva: false, comoReservar: "", link: "", obs: "" }, clone(r))
    : { id: null, nome: "", cozinha: "", bairro: "", reserva: false, comoReservar: "", link: "", obs: "" };
  R.tMin = num(d.tempoMin) ? String(d.tempoMin) : "";
  R.tMax = num(d.tempoMax) ? String(d.tempoMax) : "";
  R.taxa = num(d.taxa) ? (d.taxa === 0 ? "0" : fmtInput(d.taxa)) : "";
  R._orig = r ? clone(r) : null;
  openSheet({ t: "restForm", volta });
}
function renderRestForm() {
  const ed = !!R._orig;
  const body =
    `<label class="field"><span>Nome</span><input id="rNome" class="inp" maxlength="80" autocapitalize="words" value="${esc(R.nome)}" placeholder="Nome do restaurante"></label>` +
    `<div class="two"><label class="field"><span>Cozinha</span><input id="rCoz" class="inp" list="cozList" maxlength="40" value="${esc(R.cozinha)}" placeholder="Ex.: Italiana"></label>` +
    `<label class="field"><span>Bairro / cidade</span><input id="rBai" class="inp" maxlength="60" value="${esc(R.bairro)}"></label></div>` +
    `<label class="switchrow"><span><span class="st">Precisa de reserva</span><br><span class="sd">Aparece na página e dá pra filtrar no ranking</span></span><input type="checkbox" class="sw" id="rRes"${R.reserva ? " checked" : ""}></label>` +
    `<label class="field" id="rComoBox"${R.reserva ? "" : " hidden"}><span>Como reservar</span><input id="rComo" class="inp" maxlength="120" value="${esc(R.comoReservar)}" placeholder="Ex.: pelo app, 1 semana antes"></label>` +
    `<div class="flabel" style="margin-bottom:6px">Delivery (do app)</div>` +
    `<div class="two" style="grid-template-columns:1fr 1fr 1.2fr"><label class="field"><span class="sub" style="margin:0">de (min)</span><input id="rTMin" class="inp" inputmode="numeric" value="${esc(R.tMin)}"></label>` +
    `<label class="field"><span class="sub" style="margin:0">até (min)</span><input id="rTMax" class="inp" inputmode="numeric" value="${esc(R.tMax)}"></label>` +
    `<label class="field"><span class="sub" style="margin:0">taxa (R$)</span><input id="rTaxa" class="inp" inputmode="decimal" value="${esc(R.taxa)}" placeholder="0 = grátis"></label></div>` +
    `<label class="field"><span>Link</span><input id="rLink" class="inp" type="url" inputmode="url" autocapitalize="off" maxlength="300" value="${esc(R.link)}" placeholder="Instagram, Google Maps ou site"></label>` +
    `<label class="field"><span>Observações</span><textarea id="rObs" class="inp" rows="3" maxlength="1000" placeholder="Prato famoso, quem indicou…">${esc(R.obs)}</textarea></label>` +
    (ed ? `<button class="btn danger block" type="button" data-delrest="${esc(R.id)}">${icon("i-trash")}Excluir restaurante</button>` : "");
  const foot = `<button class="btn block" type="button" data-salvarrest>${ed ? "Salvar" : "Adicionar"}</button>`;
  setSheet(ed ? "Editar restaurante" : "Anotar um lugar", ed ? "" : "Vai para Salvos até a 1ª vez", "", body, foot);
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
  const agora = Date.now();
  const antes = (R._orig && R._orig.delivery) || {};
  const del = limpa(Object.assign({}, antes, { tempoMin: parseInt0(R.tMin), tempoMax: parseInt0(R.tMax), taxa: parseTaxa(R.taxa) }));
  if (parseTaxa(R.taxa) === 0) del.taxa = 0;
  ["tempoMin", "tempoMax", "taxa"].forEach((k) => { if ((k === "taxa" ? parseTaxa(R.taxa) : parseInt0(k === "tempoMin" ? R.tMin : R.tMax)) == null) delete del[k]; });
  const campos = {
    nome, cozinha: R.cozinha.trim() || null, bairro: R.bairro.trim() || null, reserva: !!R.reserva,
    comoReservar: R.reserva ? R.comoReservar.trim() || null : null, link, obs: R.obs.trim() || null,
    delivery: num(del.tempoMin) || num(del.taxa) || num(del.notaApp) ? del : null,
  };
  if (!R._orig) {
    const r = limpa(Object.assign({ id: uid("r") }, campos, { criado: agora, atualizado: agora }));
    r.reserva = campos.reserva;
    if (campos.delivery && campos.delivery.taxa === 0) r.delivery.taxa = 0;
    mutate({ m: "PUT", p: "restaurantes/" + r.id, b: r });
    closeSheet();
    toast("Anotado em Salvos");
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
  const vs = visitasDo(rid), ps = pratosDo(rid);
  const nd = vs.filter((v) => v.tipo === "delivery").length, nl = vs.length - nd;
  const partes = [nd ? plural(nd, "pedido", "pedidos") : "", nl ? plural(nl, "visita", "visitas") : "", ps.length ? plural(ps.length, "prato", "pratos") : ""].filter(Boolean);
  if (!confirm(`Excluir "${r.nome}"${partes.length ? " com " + (partes.length > 1 ? partes.slice(0, -1).join(", ") + " e " + partes[partes.length - 1] : partes[0]) : ""}?`)) return;
  const snapR = clone(r), snapV = vs.map(clone), snapP = ps.map(clone);
  closeSheet();
  mutate(vs.map((v) => ({ m: "DELETE", p: "visitas/" + v.id })).concat(ps.map((p) => ({ m: "DELETE", p: "pratos/" + p.id }))).concat([{ m: "DELETE", p: "restaurantes/" + rid }]));
  showUndo("Restaurante excluído", () =>
    mutate([{ m: "PUT", p: "restaurantes/" + rid, b: snapR }].concat(snapP.map((p) => ({ m: "PUT", p: "pratos/" + p.id, b: p }))).concat(snapV.map((v) => ({ m: "PUT", p: "visitas/" + v.id, b: v })))));
}

/* ---------- formulário do prato ---------- */
function abrirPratoForm(pid, volta) {
  const p = S.pratos[pid];
  if (!p) return;
  P = { id: p.id, nome: p.nome, preco: fmtInput(p.preco), porcao: p.porcao || "", desc: p.desc || "", fotoId: p.fotoId || null, fotoNova: null, tirarFoto: false, _orig: clone(p) };
  openSheet({ t: "pratoForm", volta });
}
function renderPratoForm() {
  const url0 = P.fotoNova || (!P.tirarFoto && P.fotoId ? FOTOS.get(P.fotoId) : null);
  const foto = url0 && url0 !== "x" ? htmlFotoBox(url0, true) : (!P.tirarFoto && P.fotoId ? `<div class="fotobox"><span>…</span>${imgFoto(P.fotoId)}<div class="fbtns"><button type="button" data-trocarfoto>${icon("i-image")}Trocar</button><button type="button" data-tirarfoto>${icon("i-x")}Tirar</button></div></div>` : htmlFotoBox(null, true));
  const body = foto +
    `<label class="field"><span>Prato</span><textarea id="ppNome" class="inp" rows="2" maxlength="120">${esc(P.nome)}</textarea></label>` +
    `<div class="two"><label class="field"><span>Preço (R$)</span><input id="ppPreco" class="inp" inputmode="decimal" value="${esc(P.preco)}" placeholder="0,00"></label>` +
    `<label class="field"><span>Porção</span><input id="ppPorcao" class="inp" maxlength="30" value="${esc(P.porcao)}" placeholder="ex.: 750 g"></label></div>` +
    `<label class="field"><span>Descrição</span><textarea id="ppDesc" class="inp" rows="3" maxlength="400">${esc(P.desc)}</textarea></label>` +
    `<button class="btn danger block" type="button" data-delprato="${esc(P.id)}">${icon("i-trash")}Excluir prato</button>`;
  setSheet("Editar prato", "", "", body, `<button class="btn block" type="button" data-salvarprato>Salvar</button>`);
}
function salvarPrato() {
  const nome = P.nome.trim().replace(/\s+/g, " ");
  if (!nome) { toast("Dê um nome ao prato"); return; }
  const o = P._orig, agora = Date.now();
  const patch = {};
  const campos = { nome, preco: parseReal(P.preco), porcao: P.porcao.trim() || null, desc: P.desc.trim() || null };
  for (const k of Object.keys(campos)) if (!igual(o[k] ?? null, campos[k])) patch[k] = campos[k];
  if (P.fotoNova) { const fid = uid("f"); guardarFoto(fid, P.fotoNova); patch.fotoId = fid; }
  else if (P.tirarFoto && o.fotoId) patch.fotoId = null;
  if (Object.keys(patch).length) { patch.atualizado = agora; mutate({ m: "PATCH", p: "pratos/" + o.id, b: patch }); }
  voltarOuFechar();
  toast("Prato salvo");
}
function excluirPrato(pid) {
  const p = S.pratos[pid];
  if (!p) return;
  const vz = visitasDoPrato(pid).length;
  if (!confirm(`Excluir "${p.nome}"?${vz ? `\nEle continua no Diário (${plural(vz, "vez", "vezes")}).` : ""}`)) return;
  const snap = clone(p);
  const rid = p.rid;
  F = R = P = null;
  if (S.restaurantes[rid]) openSheet({ t: "rest", rid }); else closeSheet();
  mutate({ m: "DELETE", p: "pratos/" + pid });
  showUndo("Prato excluído", () => mutate({ m: "PUT", p: "pratos/" + pid, b: snap }));
}
/* foto escolhida à mão (trocar): recorta 4:3 sem ler texto */
async function fotoEscolhida(file) {
  try {
    const img = await Leitor.carregarImagem(file);
    const d = Leitor.foto43(img);
    if (sheetCtx && sheetCtx.t === "ler" && L) { L.foto = d; renderSheet(); }
    else if (sheetCtx && sheetCtx.t === "pratoForm" && P) { P.fotoNova = d; P.tirarFoto = false; renderSheet(); }
  } catch (e) { toast("Não consegui abrir essa imagem"); }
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
  if (meta) meta.setAttribute("content", dark ? "#100E0D" : "#FFFFFF");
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
/* de quem é este celular: "di" | "tati" | "ambos" (celular dos dois: as duas notas abertas) · null = ninguém escolheu ainda */
function euSalvo() {
  try { const x = localStorage.getItem(LS_EU); return x === null ? null : PESSOAS.includes(x) ? x : "ambos"; } catch (e) { return null; }
}
function setEu(p) {
  eu = PESSOAS.includes(p) ? p : "";
  try { localStorage.setItem(LS_EU, eu || "ambos"); } catch (e) {}
}
function exportar() {
  const dados = { app: "nossa-mesa", versao: 2, exportado: new Date().toISOString(), restaurantes: S.restaurantes, pratos: S.pratos, visitas: S.visitas, config: S.config };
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
    const nr = Object.keys(d.restaurantes || {}).length, np = Object.keys(d.pratos || {}).length, nv = Object.keys(d.visitas || {}).length;
    if (!confirm(`Substituir TODOS os dados (nos dois celulares) pelos do arquivo?\n${nr} restaurantes · ${np} pratos · ${nv} pedidos e visitas`)) return;
    mutate([
      { m: "PUT", p: "restaurantes", b: d.restaurantes || {} },
      { m: "PUT", p: "pratos", b: d.pratos || {} },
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
function reposAvisos() { [$("#undo"), $("#toast")].forEach((el) => { if (el && !el.hidden) posAviso(el); }); }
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
  $$(".tab[data-tab]").forEach((b) => {
    const on = b.dataset.tab === tab;
    b.classList.toggle("on", on);
    if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  window.scrollTo(0, 0);
  render();
}
function limparFiltros() { ui.cozinha = ""; ui.reserva = ""; ui.ordem = "nota"; ui.busca = ""; ui.canal = ""; ui.rapido = false; }

function onClick(e) {
  const t = e.target.closest("button, a, [data-close], label.cand");
  if (e.target.id === "sheet") { closeSheet(); return; }
  if (!t || t.disabled) return;
  const d = t.dataset;
  if (d.close !== undefined) closeSheet();
  else if (d.tab) irPara(d.tab);
  else if (d.goto) irPara(d.goto);
  else if (d.vista) { ui.vista = d.vista; ui.ordem = "nota"; try { localStorage.setItem(LS_VISTA, ui.vista); } catch (er) {} ui.filtros = false; renderRanking(); hidratarFotos(); }
  else if (d.quemrank) { ui.quem = d.quemrank; try { localStorage.setItem(LS_QUEM, ui.quem); } catch (er) {} renderRanking(); hidratarFotos(); }
  else if (d.chip) {
    const [k, v] = d.chip.split(":");
    if (k === "canal") ui.canal = ui.canal === v ? "" : v; else ui.rapido = !ui.rapido;
    renderRanking(); hidratarFotos();
  }
  else if (d.limpar !== undefined) { limparFiltros(); renderRanking(); hidratarFotos(); }
  else if (d.rest) openSheet({ t: "rest", rid: d.rest });
  else if (d.prato) openSheet({ t: "prato", pid: d.prato });
  else if (d.visita) editarVisita(d.visita, sheetCtx && (sheetCtx.t === "rest" || sheetCtx.t === "prato") ? sheetCtx : null);
  else if (d.nova !== undefined) novaVisita(d.nova || null, sheetCtx && sheetCtx.t === "rest" ? sheetCtx : null);
  else if (d.pedimos) {
    const p = S.pratos[d.pedimos];
    if (p) novaVisita(p.rid, sheetCtx && sheetCtx.t === "prato" ? sheetCtx : null, { itens: [{ pid: p.id, nome: p.nome, preco: p.preco, qtd: 1 }] });
  }
  else if (d.novarest !== undefined) abrirRestForm(null, null);
  else if (d.editrest) abrirRestForm(d.editrest, sheetCtx && sheetCtx.t === "rest" ? sheetCtx : null);
  else if (d.editprato) abrirPratoForm(d.editprato, sheetCtx && sheetCtx.t === "prato" ? sheetCtx : null);
  else if (d.delrest) excluirRest(d.delrest);
  else if (d.delprato) excluirPrato(d.delprato);
  else if (d.delvisita) excluirVisita(d.delvisita);
  else if (d.salvarvisita !== undefined) salvarVisita();
  else if (d.salvarrest !== undefined) salvarRest();
  else if (d.salvarprato !== undefined) salvarPrato();
  else if (d.ler !== undefined) { if (window.Leitor) Leitor.aquecer(); escolherImagem("ler"); }
  else if (d.lermao !== undefined) { const r = L && L.rest ? acharRest(L.rest) : null; soltarLeitura(); novaVisita(r ? r.id : null, null); }
  else if (d.trocarfoto !== undefined) escolherImagem("trocar");
  else if (d.tirarfoto !== undefined) {
    if (sheetCtx && sheetCtx.t === "ler" && L) { L.foto = null; renderSheet(); }
    else if (P) { P.fotoNova = null; P.tirarFoto = true; renderSheet(); }
  }
  else if (d.lsalvar) salvarLeitura(d.lsalvar);
  else if (d.usarrest) { const r = S.restaurantes[d.usarrest]; if (r && L) { L.rest = r.nome; renderSheet(); } }
  else if (d.aquecer !== undefined) { if (window.Leitor) { Leitor.aquecer(); toast("Baixando o leitor…"); } }
  else if (d.rate) {
    const [p, crit, i] = d.rate.split("|");
    const v = Number(i);
    if (!F || !F.notas[p]) return;
    if (crit.startsWith("prato:")) {
      const pid = crit.slice(6);
      if (F.notas[p].pratos[pid] === v) delete F.notas[p].pratos[pid]; else F.notas[p].pratos[pid] = v;
    } else if (F.notas[p][crit] === v) delete F.notas[p][crit]; else F.notas[p][crit] = v;
    const cur = crit.startsWith("prato:") ? F.notas[p].pratos[crit.slice(6)] : F.notas[p][crit];
    const key = p + "|" + crit;
    $$("[data-rate]").forEach((b) => { if (b.dataset.rate.startsWith(key + "|")) b.setAttribute("aria-pressed", String(Number(b.dataset.rate.split("|")[2]) === cur)); });
    const h = $$("[data-hint]").find((x) => x.dataset.hint === key);
    if (h) {
      const c = critsDoForm().find((x) => (x.pid ? "prato:" + x.pid : x.k) === crit);
      if (c) h.textContent = hintTexto(p, c, cur, false);
    }
    atualizaTotais();
  }
  else if (d.fold) { F.abertos[d.fold] = !(F.abertos[d.fold] !== false); $("#pblocks").innerHTML = htmlBlocos(); atualizaTotais(); }
  else if (d.seteu) { setEu(d.seteu); F.abertos = abertosPadrao(); $("#pblocks").innerHTML = htmlBlocos(); atualizaTotais(); }
  else if (d.eu !== undefined) { setEu(d.eu); renderAjustes(); }
  else if (d.tipo) { if (F.tipo === d.tipo) return; F.tipo = d.tipo; preencherTaxa(); renderSheet(); }
  else if (d.quem) {
    const p = d.quem;
    if (F.quem[p] && !PESSOAS.some((x) => x !== p && F.quem[x])) { toast("Pelo menos uma pessoa"); return; }
    F.quem[p] = !F.quem[p];
    t.setAttribute("aria-pressed", String(F.quem[p]));
    $("#pblocks").innerHTML = htmlBlocos();
    atualizaTotais();
  }
  else if (d.pick) { F.rid = d.pick; F.nome = ""; if (!F.tipo) { const r = S.restaurantes[F.rid]; if (r && r.delivery) F.tipo = "delivery"; } preencherTaxa(); renderSheet(); }
  else if (d.trocar !== undefined) { F.rid = null; F.resumoAberto = true; renderSheet(); const i = $("#vNome"); if (i) i.focus(); }
  else if (d.iqtd) { const [i, dd] = d.iqtd.split(":").map(Number); const it = F.itens[i]; if (it) { it.qtd = Math.max(1, Math.min(20, it.qtd + dd)); refazItens(); } }
  else if (d.idel !== undefined) { const it = F.itens[Number(d.idel)]; if (it) { F.itens.splice(Number(d.idel), 1); PESSOAS.forEach((p) => { delete F.notas[p].pratos[it.pid]; }); refazItens(); } }
  else if (d.addp) {
    const p = S.pratos[d.addp];
    if (p && !F.itens.some((it) => it.pid === p.id)) F.itens.push({ pid: p.id, nome: p.nome, preco: F.addPreco.trim() || fmtInput(p.preco), qtd: 1 });
    F.addNome = ""; F.addPreco = "";
    migrarSaborUnico();
    refazItens();
  }
  else if (d.addnovo !== undefined) { adicionarItemNovo(); refazItens(); const i = $("#vAddNome"); if (i) i.focus(); }
  else if (d.peso) mudaPeso(d.peso, Number(d.d));
  else if (d.pesopadrao !== undefined) mutate({ m: "PUT", p: "config/pesos", b: Object.assign({}, PESOS_PADRAO) });
  else if (d.tema) setTema(d.tema);
  else if (d.exportar !== undefined) exportar();
  else if (d.importar !== undefined) $("#importFile").click();
  else if (t.id === "addBtn") openSheet({ t: "add" });
  else if (t.id === "themeBtn") setTema(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
  else if (t.id === "fBtn") { ui.filtros = !ui.filtros; renderRanking(); hidratarFotos(); }
  else if (t.id === "undoBtn") { const fn = undoFn; hideUndo(); if (fn) fn(); }
}
function onInput(e) {
  const el = e.target, id = el.id;
  if (id === "busca") { ui.busca = el.value; renderRanking(); hidratarFotos(); return; }
  if (L && sheetCtx && sheetCtx.t === "ler") {
    if (id === "lRest") {
      const tinha = !!acharRest(L.rest);
      L.rest = el.value;
      $("#lMatchBox").innerHTML = htmlMatchRest(L.rest);
      if (tinha !== !!acharRest(L.rest)) { renderSheet(); const i = $("#lRest"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
    }
    else if (id === "lCoz") L.cozinha = el.value;
    else if (id === "lPrato") L.prato = el.value;
    else if (id === "lPreco") L.preco = el.value;
    else if (id === "lPorcao") L.porcao = el.value;
    else if (id === "lDesc") L.desc = el.value;
    else if (id === "lTMin") L.tempoMin = el.value;
    else if (id === "lTMax") L.tempoMax = el.value;
    else if (id === "lTaxa") L.taxa = el.value;
    else if (id === "lTotal") L.total = el.value;
    else if (id === "lData") L.data = el.value;
    else if (el.dataset.litem !== undefined) L.itens[Number(el.dataset.litem)].on = el.checked;
    else if (el.dataset.lcand !== undefined) L.cands[Number(el.dataset.lcand)].on = el.checked;
    return;
  }
  if (F) {
    if (id === "vNome") { F.nome = el.value; $("#vSugs").innerHTML = htmlSugs(); $("#vNovo").innerHTML = htmlNovo(); atualizaResumo(); return; }
    if (id === "vData") { F.data = el.value; atualizaResumo(); }
    else if (id === "vGasto") { F.gasto = el.value; const c = $("#vCalc"); if (c) c.innerHTML = htmlCalc(); atualizaResumo(); }
    else if (id === "vTaxa") { F.taxa = el.value; const c = $("#vCalc"); if (c) c.innerHTML = htmlCalc(); atualizaResumo(); }
    else if (id === "vTempo") F.tempo = el.value;
    else if (id === "vPed") F.pedidos = el.value;
    else if (id === "vObs") F.obs = el.value;
    else if (id === "nCoz") F.novo.cozinha = el.value;
    else if (id === "nBai") F.novo.bairro = el.value;
    else if (id === "nRes") F.novo.reserva = el.checked;
    else if (id === "vAddNome") {
      F.addNome = el.value;
      const ja = new Set(F.itens.map((it) => it.pid)), q = norm(F.addNome);
      const sugs = F.rid ? pratosDo(F.rid).filter((p) => !ja.has(p.id) && (!q || norm(p.nome).includes(q))).slice(0, 5) : [];
      $("#vAddSugs").innerHTML = sugs.map((p) => `<button class="sug" type="button" data-addp="${esc(p.id)}"><b>${esc(p.nome)}</b>${num(p.preco) ? `<span> · ${fmtReal(p.preco)}</span>` : ""}</button>`).join("");
      const b = $("[data-addnovo]"); if (b) b.disabled = !F.addNome.trim();
    }
    else if (id === "vAddPreco") F.addPreco = el.value;
    else if (el.dataset.ipreco !== undefined) { const it = F.itens[Number(el.dataset.ipreco)]; if (it) { it.preco = el.value; const c = $("#vCalc"); if (c) c.innerHTML = htmlCalc(); const g = $("#vGasto"); if (g) g.placeholder = somaItens() ? "calculado pelos pratos" : "opcional"; atualizaResumo(); } }
  }
  if (R) {
    if (id === "rNome") R.nome = el.value;
    else if (id === "rCoz") R.cozinha = el.value;
    else if (id === "rBai") R.bairro = el.value;
    else if (id === "rComo") R.comoReservar = el.value;
    else if (id === "rLink") R.link = el.value;
    else if (id === "rObs") R.obs = el.value;
    else if (id === "rTMin") R.tMin = el.value;
    else if (id === "rTMax") R.tMax = el.value;
    else if (id === "rTaxa") R.taxa = el.value;
    else if (id === "rRes") { R.reserva = el.checked; $("#rComoBox").hidden = !el.checked; }
  }
  if (P) {
    if (id === "ppNome") P.nome = el.value;
    else if (id === "ppPreco") P.preco = el.value;
    else if (id === "ppPorcao") P.porcao = el.value;
    else if (id === "ppDesc") P.desc = el.value;
  }
}
function onChange(e) {
  const el = e.target, id = el.id;
  if (id === "fCoz") { ui.cozinha = el.value; renderRanking(); hidratarFotos(); }
  else if (id === "fRes") { ui.reserva = el.value; renderRanking(); hidratarFotos(); }
  else if (id === "fOrd") { ui.ordem = el.value; renderRanking(); hidratarFotos(); }
  else if (id === "cfgRecentes") mutate({ m: "PUT", p: "config/recentes", b: el.checked });
  else if (id === "pQuero") { const p = S.pratos[el.dataset.pid]; if (p) mutate({ m: "PATCH", p: "pratos/" + p.id, b: { quero: el.checked ? true : null, atualizado: Date.now() } }); }
  else if (id === "nome-di" || id === "nome-tati") {
    const p = id.slice(5);
    const v = el.value.trim().slice(0, 20) || (p === "di" ? "Di" : "Tati");
    if (v !== nomeDe(p)) mutate({ m: "PUT", p: "config/nomes/" + p, b: v });
  }
  else if (id === "importFile") { if (el.files && el.files[0]) importar(el.files[0]); el.value = ""; }
  else if (id === "fotoFile") {
    const f = el.files && el.files[0];
    el.value = "";
    if (!f) return;
    if (fotoAlvo === "trocar") fotoEscolhida(f); else iniciarLeitura(f);
  }
  else if (id === "nRes" || id === "rRes" || el.dataset.litem !== undefined || el.dataset.lcand !== undefined) onInput(e);
}
function onKey(e) {
  if (e.key === "Escape") closeSheet();
  else if (e.key === "Enter" && e.target.id === "vAddNome") { e.preventDefault(); adicionarItemNovo(); refazItens(); const i = $("#vAddNome"); if (i) i.focus(); }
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

/* ---------- print compartilhado (Android: "Compartilhar → Nossa Mesa") ----------
   O service worker recebe o arquivo (POST em ./compartilhar), guarda num cache e abre ./?compartilhado=1 */
async function lerCompartilhado() {
  if (!/[?&]compartilhado=1/.test(location.search)) return;
  try { history.replaceState(history.state, "", location.pathname); } catch (e) {}
  try {
    const c = await caches.open(CACHE_SHARE);
    const r = await c.match("compartilhado");
    if (!r) return;
    const blob = await r.blob();
    await c.delete("compartilhado");
    if (blob && blob.size) iniciarLeitura(blob);
  } catch (e) {}
}

/* ============================================================
   Boot
   ============================================================ */
function boot() {
  try { const q = localStorage.getItem(LS_QUEM); if (q === "casal" || PESSOAS.includes(q)) ui.quem = q; } catch (e) {}
  try { const v = localStorage.getItem(LS_VISTA); if (v === "lugares" || v === "pratos") ui.vista = v; } catch (e) {}
  try { const x = localStorage.getItem(LS_EU); if (PESSOAS.includes(x)) eu = x; } catch (e) {}
  aplicarTema();
  if (mqEscuro) {
    const f = () => { if (temaSalvo() === "auto") aplicarTema(); };
    if (mqEscuro.addEventListener) mqEscuro.addEventListener("change", f); else if (mqEscuro.addListener) mqEscuro.addListener(f);
  }
  document.addEventListener("click", onClick);
  document.addEventListener("input", onInput);
  document.addEventListener("change", onChange);
  document.addEventListener("keydown", onKey);
  // "toggle" não sobe pela árvore: escuta na captura para lembrar se o bloco do pedido está aberto
  document.addEventListener("toggle", (e) => { if (F && e.target && e.target.id === "vResumo") F.resumoAberto = e.target.open; }, true);
  window.addEventListener("popstate", onPop);

  loadLocal();
  normalize();
  render();                       // pinta na hora com a cópia do aparelho
  pull().then(() => flush());     // depois busca a nuvem e envia o que ficou pendente
  enviarFotos();

  document.addEventListener("visibilitychange", () => { if (!document.hidden) { flush(); pull(); enviarFotos(); } });
  window.addEventListener("online", () => { flush().then(syncCheck); enviarFotos(); });
  window.addEventListener("offline", () => { cloudOk = false; syncTag(); });
  setInterval(() => { if (!document.hidden) syncCheck(); }, POLL_MS);

  registrarSW();
  lerCompartilhado();
}
boot();
