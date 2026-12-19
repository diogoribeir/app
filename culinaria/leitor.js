/* ============================================================
   Nossa Mesa — LEITOR DE PRINT / FOTO
   ------------------------------------------------------------
   Lê um print do app de delivery (página do prato, da loja ou o
   detalhe do pedido) e devolve restaurante, prato, preço, tempo de
   entrega, taxa, nota no app, descrição, porção e a FOTO do prato
   (recortada do topo do print). Foto comum (câmera) vira a foto
   da experiência e o texto que houver nela é aproveitado.

   O OCR roda no próprio celular: Tesseract.js (português), baixado
   do jsDelivr só quando usado — a 1ª vez baixa ~5 MB, depois fica
   guardado. Nada sai do aparelho.

   Preparo da imagem (o que faz a leitura dar certo):
   - acha a cor de fundo (moda da metade de baixo) — funciona com o
     app em modo claro ou escuro (escuro é invertido antes do OCR);
   - acha a FAIXA DA FOTO (linhas quase sem fundo no topo) e apaga
     ela para o OCR não ler "texto" na comida…
   - …menos as PÍLULAS: ilhas da cor de fundo sobre a foto (no iFood,
     o cartão com nome, nota, tempo e taxa), copiadas linha a linha;
   - recorta o miolo 4:3 da faixa (longe dos botões dos cantos) como
     foto do prato.
   ============================================================ */
(function () {
  "use strict";
  const TESS = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  const FOTO_W = 560, FOTO_H = 420; // foto guardada (4:3, JPEG)

  /* ---------------- carregar a imagem ---------------- */
  function carregarImagem(blob) {
    return new Promise((ok, falha) => {
      const u = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { ok(img); setTimeout(() => URL.revokeObjectURL(u), 1000); };
      img.onerror = () => { URL.revokeObjectURL(u); falha(new Error("Não consegui abrir essa imagem.")); };
      img.src = u;
    });
  }
  function recortarJpeg(src, sx, sy, sw, sh) {
    const f = document.createElement("canvas");
    f.width = FOTO_W; f.height = FOTO_H;
    const fc = f.getContext("2d");
    fc.imageSmoothingQuality = "high";
    fc.drawImage(src, sx, sy, sw, sh, 0, 0, FOTO_W, FOTO_H);
    return f.toDataURL("image/jpeg", 0.72);
  }
  /* foto 4:3 a partir de uma imagem qualquer (câmera ou galeria) */
  function foto43(img) {
    const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    let cw = W, ch = W * 3 / 4;
    if (ch > H) { ch = H; cw = H * 4 / 3; }
    return recortarJpeg(img, (W - cw) / 2, (H - ch) / 2, cw, ch);
  }

  /* ---------------- preparo ---------------- */
  async function preparar(blob) {
    const img = await carregarImagem(blob);
    const W0 = img.naturalWidth, H0 = img.naturalHeight;
    if (!W0 || !H0) throw new Error("Imagem vazia.");
    const k = Math.min(1, 1080 / W0, 2400 / H0);
    const W = Math.max(1, Math.round(W0 * k)), H = Math.max(1, Math.round(H0 * k));
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    const d = ctx.getImageData(0, 0, W, H).data;
    const N = W * H, lum = new Uint8Array(N), sat = new Uint8Array(N);
    for (let i = 0, j = 0; i < N; i++, j += 4) {
      const r = d[j], g = d[j + 1], b = d[j + 2];
      lum[i] = (r * 299 + g * 587 + b * 114) / 1000;
      sat[i] = Math.max(r, g, b) - Math.min(r, g, b);
    }
    // cor de fundo: moda da luminância dos pixels sem cor, na metade de baixo
    const hist = new Uint32Array(64);
    for (let y = Math.floor(H * 0.5); y < H; y += 2) {
      for (let x = 0; x < W; x += 2) { const i = y * W + x; if (sat[i] < 25) hist[lum[i] >> 2]++; }
    }
    let mb = 0;
    for (let b = 1; b < 64; b++) if (hist[b] > hist[mb]) mb = b;
    const bgLum = mb * 4 + 2, escuro = bgLum < 110;
    const isBg = (i) => Math.abs(lum[i] - bgLum) <= 12 && sat[i] < 30;

    // por linha: fração de fundo e o trecho de fundo mais longo (tolera letras;
    // um bloco colorido sólido, como logo ou selo, quebra o trecho)
    const frac = new Float32Array(H), run = new Uint32Array(H), runX0 = new Uint32Array(H);
    const G = Math.round(W * 0.03), C = Math.round(W * 0.015);
    let uniformes = 0;
    for (let y = 0; y < H; y++) {
      let n = 0, best = 0, bx = 0, sx = -1, last = -1, cor = 0, quebrou = false;
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (isBg(i)) {
          n++;
          if (sx < 0 || x - last > G || quebrou) sx = x;
          last = x; cor = 0; quebrou = false;
          if (x - sx + 1 > best) { best = x - sx + 1; bx = sx; }
        } else if (sat[i] > 80) { if (++cor > C) quebrou = true; } else cor = 0;
      }
      frac[y] = n / W; run[y] = best; runX0[y] = bx;
      if (frac[y] >= 0.8) uniformes++;
    }
    const ehPrint = uniformes >= H * 0.3;

    let band = null;
    const pilulas = [];
    if (ehPrint) {
      // faixa da foto: maior sequência de linhas com pouco fundo nos 65% de cima
      let s = -1, gap = 0;
      const tol = Math.round(H * 0.01), lim = Math.floor(H * 0.65);
      const fecha = (e) => { if (s >= 0 && (!band || e - s > band.y1 - band.y0)) band = { y0: s, y1: e }; };
      for (let y = 0; y <= lim; y++) {
        if (frac[y] < 0.6) { if (s < 0) s = y; gap = 0; }
        else if (s >= 0 && ++gap > tol) { fecha(y - gap); s = -1; gap = 0; }
      }
      fecha(lim);
      if (band && band.y1 - band.y0 < H * 0.1) band = null;
      // pílulas: linhas da faixa com um trecho de fundo >= 30% da largura
      if (band) {
        let p = null;
        for (let y = band.y0; y < band.y1; y++) {
          if (run[y] < W * 0.3) continue;
          const x0 = runX0[y], x1 = runX0[y] + run[y];
          if (p && y - p.y1 <= 3) { p.y1 = y + 1; p.x0 = Math.min(p.x0, x0); p.x1 = Math.max(p.x1, x1); }
          else { if (p) pilulas.push(p); p = { y0: y, y1: y + 1, x0, x1 }; }
        }
        if (p) pilulas.push(p);
        for (let i = pilulas.length - 1; i >= 0; i--) if (pilulas[i].y1 - pilulas[i].y0 < H * 0.015) pilulas.splice(i, 1);
      }
    }

    // imagem do OCR: faixa da foto vira fundo (menos as pílulas); app escuro é invertido
    const o = document.createElement("canvas");
    o.width = W; o.height = H;
    const octx = o.getContext("2d");
    octx.drawImage(c, 0, 0);
    if (band) {
      octx.fillStyle = `rgb(${bgLum},${bgLum},${bgLum})`;
      octx.fillRect(0, band.y0, W, band.y1 - band.y0);
      pilulas.forEach((p) => {
        for (let y = p.y0; y < p.y1; y++) if (run[y] >= W * 0.1) octx.drawImage(c, runX0[y], y, run[y], 1, runX0[y], y, run[y], 1);
      });
    }
    if (escuro) {
      const id = octx.getImageData(0, 0, W, H), p = id.data;
      for (let j = 0; j < p.length; j += 4) { p[j] = 255 - p[j]; p[j + 1] = 255 - p[j + 1]; p[j + 2] = 255 - p[j + 2]; }
      octx.putImageData(id, 0, 0);
    }

    // foto: miolo 4:3 da faixa (acima da 1ª pílula), longe dos botões dos cantos; foto comum = ela toda
    let foto = null;
    if (band) {
      const y0 = band.y0 < H * 0.02 ? Math.round(H * 0.045) : band.y0;
      const y1 = pilulas.length ? pilulas[0].y0 - Math.round(H * 0.004) : band.y1;
      if (y1 - y0 >= H * 0.08) {
        const cw = Math.min(W * 0.64, (y1 - y0) * 4 / 3), ch = cw * 3 / 4;
        foto = recortarJpeg(c, (W - cw) / 2, y0 + (y1 - y0 - ch) / 2, cw, ch);
      }
    } else if (!ehPrint) foto = foto43(img);

    return { W, H, sat, lum, escuro, ehPrint, band, pilulas, ocr: o, foto };
  }

  /* ---------------- OCR (worker reaproveitado; fecha depois de 2 min parado) ---------------- */
  let carregando = null, workerP = null, idle = null, progCb = null;
  function carregarScript() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (!carregando) {
      carregando = new Promise((ok, falha) => {
        const s = document.createElement("script");
        s.src = TESS; s.crossOrigin = "anonymous";
        s.onload = () => (window.Tesseract ? ok(window.Tesseract) : falha(new Error("O leitor de texto não carregou.")));
        s.onerror = () => { carregando = null; s.remove(); falha(new Error("Sem internet para baixar o leitor de texto (só precisa na 1ª vez).")); };
        document.head.appendChild(s);
      });
    }
    return carregando;
  }
  function obterWorker() {
    if (!workerP) {
      workerP = (async () => {
        const T = await carregarScript();
        return T.createWorker("por", 1, {
          logger: (m) => {
            if (!progCb || !m) return;
            if (m.status === "recognizing text") progCb(0.4 + 0.58 * (m.progress || 0), "Lendo o texto…");
            else if (/language|traineddata/i.test(m.status || "")) progCb(0.08 + 0.3 * (m.progress || 0), "Baixando o leitor (só na 1ª vez)…");
            else if (/core|initializ/i.test(m.status || "")) progCb(0.06, "Preparando o leitor…");
          },
        });
      })();
      workerP.catch(() => { workerP = null; });
    }
    return workerP;
  }
  function soltarDepois() {
    clearTimeout(idle);
    idle = setTimeout(() => {
      const w = workerP;
      workerP = null;
      if (w) w.then((x) => x.terminate()).catch(() => {});
    }, 120000);
  }
  /* baixa o leitor antes (ao abrir a tela de adicionar), para a leitura começar na hora */
  function aquecer() { obterWorker().then(soltarDepois).catch(() => {}); }

  async function ocr(canvas) {
    const w = await obterWorker();
    clearTimeout(idle);
    try {
      const { data } = await w.recognize(canvas, {}, { text: true, blocks: true });
      const out = [];
      (data.blocks || []).forEach((b) => (b.paragraphs || []).forEach((p) => (p.lines || []).forEach((l) => {
        const t = String(l.text || "").replace(/\s+/g, " ").trim();
        if (!t) return;
        const bb = l.bbox;
        const ra = l.rowAttributes;
        out.push({
          t, c: l.confidence, x0: bb.x0, y0: bb.y0, x1: bb.x1, y1: bb.y1,
          rh: ra && ra.row_height ? ra.row_height : bb.y1 - bb.y0,
          words: (l.words || []).map((w2) => ({ t: w2.text, c: w2.confidence, x0: w2.bbox.x0, y0: w2.bbox.y0, x1: w2.bbox.x1, y1: w2.bbox.y1 })),
        });
      })));
      return out;
    } finally { soltarDepois(); }
  }

  /* ---------------- interpretar o texto ---------------- */
  const RE_RS = /(-\s*)?R\s?[$S5]\s?(\d{1,3}(?:\.\d{3})*,\d{2})(?!\d)/g;
  const RE_NOTA = /(?:^|[^\d,.])([0-5][,.]\d)\s*\(\s*(\d[\d.]*)\s*\)/;
  const RE_TEMPO = /(\d{1,3})\s*[-–a]\s*(\d{1,3})\s*min/i;
  const RE_TEMPO1 = /(?:^|\D)(\d{1,3})\s*min\b/i;
  const RE_KM = /(\d+(?:[,.]\d+)?)\s*km\b/i;
  const RE_GRATIS = /gr[aá]tis/i;
  const RE_ITEM = /^\s*(\d{1,2})\s*[xX×]\s*(.+)$/;
  const RE_CROME = /alguma observa|denunciar|ex:\s|^ex\b|adicionar|^\s*\d+\s*\/\s*\d+\s*$|ver sacola|sacola|cupons?\b|ajuda|acompanhar|avaliar|pedir de novo|detalhes do pedido|resumo de valores|forma de pagamento|pago pelo|^itens$|^\s*o\s*$/i;

  const real = (s) => Number(String(s).replace(/\./g, "").replace(",", "."));
  function precos(t) {
    const out = [];
    let m;
    RE_RS.lastIndex = 0;
    while ((m = RE_RS.exec(t))) out.push({ v: real(m[2]) * (m[1] ? -1 : 1), i: m.index, fim: m.index + m[0].length });
    return out;
  }
  const letras = (t) => (String(t).match(/[A-Za-zÀ-ÿ]/g) || []).length;
  const tiraPrecos = (t) => t.replace(RE_RS, " ").replace(/\s+/g, " ").trim();

  /* junta as linhas da mesma altura (blocos diferentes do OCR: nome à esquerda, preço à direita) */
  function juntarLinhas(ls) {
    const s = ls.slice().sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
    const out = [];
    for (const l of s) {
      const ant = out[out.length - 1];
      const sobre = ant ? Math.min(ant.y1, l.y1) - Math.max(ant.y0, l.y0) : 0;
      if (ant && sobre > 0.5 * Math.min(ant.y1 - ant.y0, l.y1 - l.y0) && l.x0 > ant.x1 - 4) {
        ant.t += " " + l.t; ant.x1 = Math.max(ant.x1, l.x1); ant.y0 = Math.min(ant.y0, l.y0); ant.y1 = Math.max(ant.y1, l.y1);
        ant.words = ant.words.concat(l.words); ant.c = Math.min(ant.c, l.c); ant.rh = Math.max(ant.rh, l.rh);
      } else out.push(Object.assign({}, l, { words: l.words.slice() }));
    }
    return out;
  }

  /* limpa o nome do restaurante: tira logo (palavra sobre fundo colorido), selos e restos do OCR */
  function limparNome(l, ctx) {
    let ws = l.words.filter((w) => w.t && w.t.trim());
    if (ctx && ctx.sat && ws.length > 1) {
      const fracCor = (w) => {
        let n = 0, cor = 0;
        for (let y = Math.max(0, Math.floor(w.y0)); y < Math.min(ctx.H, Math.ceil(w.y1)); y += 2) {
          for (let x = Math.max(0, Math.floor(w.x0)); x < Math.min(ctx.W, Math.ceil(w.x1)); x += 2) { n++; if (ctx.sat[y * ctx.W + x] > 90) cor++; }
        }
        return n ? cor / n : 0;
      };
      const hs = ws.map((w) => w.y1 - w.y0).sort((a, b) => a - b);
      const hMed = hs[Math.floor(hs.length / 2)];
      ws = ws.filter((w) => fracCor(w) < 0.2 && w.y1 - w.y0 >= hMed * 0.55);
    }
    let toks = ws.map((w) => w.t.trim());
    if (!toks.length) toks = l.t.split(" ");
    // tira restos nas pontas: 1 caractere que não é número nem letra de nome, símbolos soltos
    const lixo = (t) => !/[A-Za-zÀ-ÿ0-9]/.test(t) || (t.length === 1 && !/[0-9]/.test(t) && !/^[eE]$/.test(t)) || /^[©®™•·*]+$/.test(t);
    while (toks.length && lixo(toks[toks.length - 1])) toks.pop();
    while (toks.length && lixo(toks[0])) toks.shift();
    return toks.join(" ").replace(/^[^A-Za-zÀ-ÿ0-9]+|[^A-Za-zÀ-ÿ0-9!?.)'&]+$/g, "").replace(/\s+/g, " ").trim();
  }
  function limparTexto(t) {
    return String(t).replace(/["“”]/g, "").replace(/\s+([.,;:!?])/g, "$1")
      .replace(/(\d{2,4})9g\*/g, "$1g*")          // o OCR lê "200g*" como "2009g*"
      .replace(/(aprox\.?\s*)\/(\d{2,3})/gi, (m, a, n) => a + "7" + n)  // …e "750g" como "/50g"
      .replace(/\s+/g, " ").replace(/[!|]+$/, "").trim();
  }

  function infoEntrega(t) {
    const out = {};
    const n = t.match(RE_NOTA);
    if (n) { out.notaApp = Number(n[1].replace(",", ".")); out.avaliacoes = Number(n[2].replace(/\./g, "")); }
    const tm = t.match(RE_TEMPO);
    let fimTempo = -1;
    if (tm && Number(tm[1]) <= Number(tm[2]) && Number(tm[2]) <= 240) { out.tempoMin = Number(tm[1]); out.tempoMax = Number(tm[2]); fimTempo = tm.index + tm[0].length; }
    else {
      const t1 = t.match(RE_TEMPO1);
      if (t1 && Number(t1[1]) > 0 && Number(t1[1]) <= 240) { out.tempoMin = out.tempoMax = Number(t1[1]); fimTempo = t1.index + t1[0].length; }
    }
    const km = t.match(RE_KM);
    if (km) out.distancia = Number(km[1].replace(",", "."));
    if (fimTempo >= 0) {
      const resto = t.slice(fimTempo);
      const p = precos(resto);
      if (p.length) out.taxa = Math.abs(p[0].v);
      else if (RE_GRATIS.test(resto)) out.taxa = 0;
    }
    return out;
  }

  function interpretar(linhasOcr, ctx) {
    const L = juntarLinhas(linhasOcr).filter((l) => l.t && (l.c >= 45 || precos(l.t).length || RE_NOTA.test(l.t) || RE_TEMPO.test(l.t)));
    const campos = { tipo: "foto", itens: [], candidatos: [] };
    if (!L.length) return campos;
    const ehCrome = (l) => RE_CROME.test(l.t);

    // linha de entrega (nota/tempo/taxa) e restaurante logo acima
    let iInfo = L.findIndex((l) => RE_NOTA.test(l.t) || RE_TEMPO.test(l.t));
    if (iInfo >= 0) {
      Object.assign(campos, infoEntrega(L[iInfo].t));
      const ant = L[iInfo - 1];
      const alt = L[iInfo].y1 - L[iInfo].y0;
      if (ant && L[iInfo].y0 - ant.y1 < alt * 2.2 && letras(ant.t) >= 3 && !ehCrome(ant)) {
        const nome = limparNome(ant, ctx);
        if (letras(nome) >= 2) campos.restaurante = nome;
      }
    }
    // taxa escrita por extenso (detalhe do pedido) vale mais que a do cartão
    L.forEach((l) => {
      if (/taxa de entrega/i.test(l.t)) {
        const p = precos(l.t);
        if (p.length) campos.taxa = Math.abs(p[0].v); else if (RE_GRATIS.test(l.t)) campos.taxa = 0;
      }
    });

    // ---- detalhe do pedido: linhas "1x Nome ... R$ 00,00" ----
    const itens = [];
    L.forEach((l, i) => {
      const m = l.t.match(RE_ITEM);
      if (!m) return;
      let resto = m[2], ps = precos(resto);
      if (!ps.length && L[i + 1] && !RE_ITEM.test(L[i + 1].t)) {
        const p2 = precos(L[i + 1].t);
        if (p2.length && letras(tiraPrecos(L[i + 1].t)) < 3) ps = p2;
      }
      const nome = limparTexto(tiraPrecos(resto)).replace(/^[-–•*]\s*/, "");
      if (letras(nome) >= 3) itens.push({ qtd: Number(m[1]) || 1, nome, preco: ps.length ? Math.abs(ps[ps.length - 1].v) : null });
    });
    const temTotal = L.some((l) => /^\s*total\b/i.test(l.t) && precos(l.t).length);
    if (itens.length || (temTotal && L.some((l) => /subtotal|taxa de entrega/i.test(l.t)))) {
      campos.tipo = "pedido";
      campos.itens = itens;
      L.forEach((l) => {
        const p = precos(l.t);
        if (!p.length) return;
        if (/^\s*total\b/i.test(l.t)) campos.total = Math.abs(p[p.length - 1].v);
        else if (/cupom|desconto/i.test(l.t)) campos.desconto = Math.abs(p[p.length - 1].v);
      });
      const dt = L.map((l) => l.t.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/)).find(Boolean);
      if (dt) {
        const hoje = new Date();
        let y = dt[3] ? Number(dt[3].length === 2 ? "20" + dt[3] : dt[3]) : hoje.getFullYear();
        const mo = Number(dt[2]), dia = Number(dt[1]);
        if (mo >= 1 && mo <= 12 && dia >= 1 && dia <= 31) {
          if (!dt[3] && new Date(y, mo - 1, dia) > hoje) y--;
          campos.data = y + "-" + String(mo).padStart(2, "0") + "-" + String(dia).padStart(2, "0");
        }
      }
      if (!campos.restaurante) {
        const iPed = L.findIndex((l) => /pedido\s*n|conclu[ií]d|entregue|cancelad/i.test(l.t));
        const cand = iPed > 0 ? L[iPed - 1] : null;
        if (cand && letras(cand.t) >= 3 && !ehCrome(cand) && !precos(cand.t).length) campos.restaurante = limparNome(cand, ctx);
        else {
          const topo = L.filter((l) => ctx && l.y1 < ctx.H * 0.4 && letras(l.t) >= 3 && !ehCrome(l) && !precos(l.t).length && !RE_ITEM.test(l.t));
          if (topo.length) campos.restaurante = limparNome(topo[0], ctx);
        }
      }
      return campos;
    }

    // ---- página do prato: título (maior texto) entre a linha de entrega e o 1º preço ----
    const ini = iInfo >= 0 ? iInfo + 1 : 0;
    const iPreco = L.findIndex((l, i) => i >= ini && precos(l.t).length && !/taxa de entrega/i.test(l.t));
    const iAdd = L.findIndex((l) => /adicionar/i.test(l.t) && precos(l.t).length);
    if (iPreco > ini || (iPreco >= 0 && iAdd >= 0)) {
      const cand = [];
      for (let i = ini; i < iPreco; i++) { const l = L[i]; if (!ehCrome(l) && letras(l.t) >= 3 && l.c >= 50) cand.push(i); }
      if (cand.length) {
        const maxRh = Math.max(...cand.map((i) => L[i].rh));
        const tit = [];
        for (const i of cand) {
          if (L[i].rh >= maxRh * 0.85) {
            if (tit.length && i !== tit[tit.length - 1] + 1) break;
            tit.push(i);
          } else if (tit.length) break;
        }
        campos.prato = limparTexto(tit.map((i) => L[i].t).join(" "));
        const desc = [];
        for (let i = tit[tit.length - 1] + 1; i < iPreco; i++) if (!ehCrome(L[i])) desc.push(L[i].t);
        if (desc.length) campos.desc = limparTexto(desc.join(" ")).slice(0, 400);
        let preco = precos(L[iPreco].t)[0].v;
        if (iAdd >= 0) {
          const pa = precos(L[iAdd].t);
          const qtd1 = /(^|\D)1\s*[+]?\s*adicionar/i.test(L[iAdd].t) || !/\d\s*[+]/.test(L[iAdd].t);
          if (pa.length && qtd1) preco = pa[pa.length - 1].v;
        }
        campos.preco = Math.abs(preco);
        const tudo = (campos.desc || "") + " " + campos.prato;
        const por = tudo.match(/aprox\.?\s*([/7]?\d{2,4})\s*(kg|g|ml|l)\b/i) || tudo.match(/(\d{2,4})\s*(g|ml)\b(?!.*\d{2,4}\s*(g|ml)\b)/i);
        if (por) campos.porcao = por[1].replace(/^\//, "7") + " " + por[2].toLowerCase();
        const sv = tudo.match(/serve\s*(?:até\s*)?(\d{1,2})\s*pessoa/i);
        if (sv) campos.serve = Number(sv[1]);
        campos.tipo = "prato";
        return campos;
      }
    }

    // ---- página da loja ou lista: restaurante + pratos com preço (para escolher) ----
    const usados = new Set([iInfo]);
    L.forEach((l, i) => {
      if (usados.has(i) || /taxa|total|pedido m[ií]nimo|entrega/i.test(l.t)) return;
      const ps = precos(l.t);
      if (!ps.length) return;
      let nome = limparTexto(tiraPrecos(l.t));
      if (letras(nome) < 3) {
        for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
          if (usados.has(j) || precos(L[j].t).length || ehCrome(L[j]) || letras(L[j].t) < 3) continue;
          nome = limparTexto(L[j].t); usados.add(j); break;
        }
      }
      if (letras(nome) >= 3) campos.candidatos.push({ nome: nome.slice(0, 80), preco: Math.abs(ps[0].v) });
    });
    campos.tipo = iInfo >= 0 ? "loja" : campos.candidatos.length ? "lista" : "foto";
    return campos;
  }

  /* ---------------- tudo junto ---------------- */
  async function ler(blob, onProg) {
    progCb = onProg || null;
    const t0 = Date.now();
    try {
      if (progCb) progCb(0.03, "Preparando a imagem…");
      const P = await preparar(blob);
      const linhas = await ocr(P.ocr);
      if (progCb) progCb(1, "Pronto");
      const campos = interpretar(linhas, P);
      return { campos, foto: P.foto, linhas: linhas.map((l) => l.t), print: P.ehPrint, ms: Date.now() - t0 };
    } finally { progCb = null; }
  }

  window.Leitor = { ler, preparar, interpretar, aquecer, foto43, carregarImagem };
})();
