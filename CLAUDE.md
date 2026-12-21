# Guia dos Apps — Di & Tati (leia isto primeiro)

Este repositório hospeda **8 apps** do casal Di (Diogo) & Tati, publicados juntos no GitHub Pages.
(O App 2 — 📊 Roteiro Paris, o do Diogo, `roteiro-paris/` — foi **removido em ago/2026**; segue no
histórico do git. Não confundir com o App 3 — ✈️ Paris Trip Planner, o da Tati, `paris-planner/`.)
Este arquivo é o contexto completo para qualquer sessão nova do Claude: estrutura, Firebase,
como atualizar cada app e como publicar. **Responda sempre em português (BR).**

> 🧱 **APP NOVO — instrução para o Claude:** quando o Diogo pedir para criar um app novo (ou mexer no
> deploy/sincronização de um app), **LEIA o arquivo `RECEITA-APPS.md` (raiz) e siga a receita de lá** —
> não pergunte onde está a receita nem peça pra ele anexar nada; o arquivo já está no repositório.
> `RECEITA-APPS.md` = **arquivo único** com o catálogo de todos os apps + a receita completa (pasta →
> deploy no Pages → sincronização no Firebase, com código pronto e checklist). **Manter a tabela do
> catálogo atualizada ao criar/alterar apps.** (Não há mais `docs/NOVO-APP.md` — tudo ficou aqui.)

---

## Visão geral da infraestrutura

| Peça | O quê | Onde |
|---|---|---|
| **GitHub (código + site)** | Repositório `diogoribeir/app`, branch principal `master` | https://github.com/diogoribeir/app |
| **Site (GitHub Pages)** | Publicado pelo workflow do Actions | https://diogoribeir.github.io/app/ |
| **Firebase (Google)** | Projeto **`apps-4b887`** — banco de dados dos apps (Firestore + Realtime Database) | https://console.firebase.google.com/project/apps-4b887 |
| **Vercel** | ❌ **Não é mais usado** (ago/2026). O Lingo era o único app no Vercel; foi migrado para o GitHub Pages (site estático, sem servidor). O projeto `lingo` no Vercel pode ser removido — **todos** os apps ativos rodam agora no GitHub Pages | — |

### Como funciona o deploy
- O workflow `.github/workflows/deploy-pages.yml` roda **a cada push no `master`** (ou manualmente:
  aba **Actions → "Publicar apps no GitHub Pages" → Run workflow**).
- Ele monta o site assim: raiz → `home/` (página inicial com a lista de apps) · `/dias-sem-doenca/` →
  `dias-sem-doenca/` · `/paris-planner/` → `paris-planner/` · `/perfil-gamer/` → `perfil-gamer/` · `/poe2-builds/` → `poe2-builds/` ·
  `/culinaria/` → `culinaria/` · `/contas-mae/` → `contas-mae/` ·
  `/lingo/` → build estático de `lingo-src/` (Next.js exportado; o workflow roda `npm ci && npm run build`
  com `NEXT_PUBLIC_BASE_PATH=/app/lingo` e copia `lingo-src/out/`).
- Fluxo de trabalho do Claude: **branch → commit → push → PR → merge no `master`** (o Diogo autoriza o
  Claude a mergear via ferramentas do GitHub). Depois do merge, verificar que o run terminou `success`.
- O site atualiza ~1 min após o deploy. ⚠️ O GitHub Pages manda `Cache-Control: max-age=600`: um service worker
  "rede primeiro" com `fetch(e.request)` comum entrega a versão VELHA por até 10 min, e o app que o celular só retoma
  da memória nem recarrega (dez/2026, Nossa Mesa: *"não mudou absolutamente nada"* — reproduzido em teste). O App 9
  resolve com `fetch(url, {cache: "no-cache"})` + checagem de versão ao voltar pro app; copiar para os outros apps.

---

## App 1 — 🩺 Dias sem Doença (Di & Tati)
- **URL:** https://diogoribeir.github.io/app/dias-sem-doenca/
- **Pasta:** `dias-sem-doenca/` — HTML/CSS/JS puro, PWA (manifest + service worker `sw.js`).
- **O que faz:** conta dias sem doença de cada um + placar do casal; registrar doença zera o contador
  da pessoa e guarda no histórico; recuperação reinicia a contagem; backup exportar/importar no menu ⋯.
- **Sincronização:** Realtime Database via REST, nó **`planos/dias-sem-doenca-dt2026`** — **sem login**
  (mesma receita 1 dos outros). localStorage é a cópia offline; recarrega ao voltar se houver gravação nova.
- **Edição de registros:** histórico com ✏️ (corrigir nome/observação/datas) e link "corrigir" na doença
  atual (ajusta sem zerar contador).
- **Períodos saudáveis:** ao registrar uma doença que zera o contador, o tempo sem doença que acabou de
  encerrar (ex.: 32 dias) é guardado **automaticamente** em `people.<id>.wellRecords[]` (`{from,to,illness}`)
  e listado numa seção `#wellHistory` embaixo dos cards (por pessoa, ordenado do mais recente, com ✕ para
  excluir). **Back-fill:** `migrate()` reconstrói o período que faltou de quem está doente agora
  (`streakStart → illness.startedAt`) — assim doenças registradas antes desta lógica existir aparecem sem
  entrada manual; é idempotente (mesmo formato do registro automático, não duplica no reload).
  A seção fica sempre visível e ainda tem **➕ Adicionar** (modal `#wellAddModal`: pessoa + nº de dias +
  data fim + doença) para registrar períodos antigos manualmente — calcula `from = fim − dias`.
- **Desfazer:** as ações dos cards ("Ficou doente", "Sarou", "corrigir doença") guardam um snapshot do
  estado antes de mudar e mostram a barra flutuante `#undoBar` ("↩︎ Desfazer", some em 15s) — para o caso
  de clicar no botão errado. `pushUndo(label)`/`hideUndo()` no `app.js`; restaura o snapshot e sincroniza.
- **Migração jul/2026:** antes usava Firestore + login; os dados antigos seguem no Firestore
  (`casal/estado`) como backup. Authentication/Firestore podem ser desativados no console se quiser.
- **Edição:** direto nos arquivos da pasta. Ao mexer no `app.js`/`styles.css`/`index.html`, regenerar o
  arquivo único com `python3 dias-sem-doenca/build-standalone.py` e subir a versão de cache no `sw.js`
  (`CACHE = "dias-sem-doenca-vN"`).

## App 7 — 🏆 Placar do Casal (Di & Tati) — *gamificação*
- **URL:** https://diogoribeir.github.io/app/casal-pontos/
- **Pasta:** `casal-pontos/` — HTML/CSS/JS puro, PWA (manifest + `sw.js`). 3 abas via nav inferior:
  🏆 **Placar** · 🎁 **Loja** · 📊 **Stats**.
- **O que faz:** jogo de pontos do casal. Quando um **vacila**, o **parceiro ganha pontos**; os pontos
  são gastos na **loja** (resgatar recompensas: dia saudável, refeição saudável, cinema, Zara… editáveis)
  ou num **ataque** (⚔️ gastar seus pontos para descontar a mesma quantia do parceiro — os dois podem).
- **Combo / Double Damage:** vacilar seguidas vezes multiplica os pontos que o parceiro ganha —
  a partir de **3 seguidas** (padrão x2) e **5 seguidas** (padrão x3), configurável no menu ⋯ →
  “Regras de combo”. Banner de combo no topo do Placar e badge 🔥 no feed.
- **Fonte da verdade = LOG DE EVENTOS (append-only).** Os saldos de pontos são **sempre calculados**
  a partir dos eventos (`vacilo`/`resgate`/`ataque`), então gravações simultâneas dos dois **não brigam
  pelo mesmo número** — cada evento é uma chave própria (`PUT` idempotente). Recompensas, tipos de vacilo
  e config (nomes/combo) são chaves à parte.
- **Acesso por CÓDIGO SECRETO (não é o esquema de nó fixo dos outros apps):** ao abrir pela 1ª vez o app
  mostra um **portão** (`#gate`) pedindo um código que o casal combina. O nó do banco é **derivado do
  código** (`planos/casal-<hash cyrb53>`, `nodeFromCode()`/`setupSync()` no `app.js`) — sem o código não
  dá pra achar nem ler os dados. O código fica em `localStorage` (`casalpontos:code`) e o state/outbox são
  namespaced por nó. Trocar o código: menu ⋯ → "🔑 Trocar código secreto". Código normalizado (trim +
  minúsculas). ⚠️ **Depende da regra do Firebase que bloqueia ler `/planos` inteiro** (só nós filhos
  conhecidos são legíveis) — ver `FIREBASE-RULES.md`; sem ela, alguém que leia `/planos.json` ainda
  enxerga tudo (buraco que afeta todos os apps). Segurança real dependeria de login (não usado aqui).
- **Sincronização:** Realtime Database via REST (Receita 1), nó derivado do código (acima) — sem login.
  localStorage é a cópia offline + **outbox** (reenvia o que falhou offline). Recarrega ao voltar
  e faz **polling a cada 7s** (via `_at`) para refletir o que o outro registrou (acesso simultâneo).
- **Estatísticas:** cards (saldo de cada um, total de vacilos, maior combo) + gráficos SVG/CSS sem libs:
  vacilos por pessoa, vacilos por motivo, onde os pontos foram gastos e evolução dos pontos (linha).
- **Backup/opções:** menu ⋯ = editar nomes, regras de combo, compartilhar placar, exportar/importar `.json`,
  zerar placar (apaga só o histórico/pontos; mantém recompensas e tipos). Barra **↩︎ Desfazer** nas ações.
- **Edição:** direto nos arquivos da pasta. Ao mexer no `app.js`/`styles.css`/`index.html`, **subir a
  versão do cache** no `sw.js` (`CACHE = "casal-pontos-vN"`), senão o celular segura a versão antiga.
  Ícones em `casal-pontos/icons/` (troféu dourado + coração azul/rosa), gerados via Chromium headless.

## App 2 — 📊 Roteiro Paris (o do Diogo) — ❌ REMOVIDO (ago/2026)
- Estava em `roteiro-paris/` (arquivo único). O Diogo pediu para deletar. Código no histórico do git
  (`git log -- roteiro-paris/`). **Não confundir com o App 3 (o da Tati), que continua ativo.**

## App 3 — ✈️ Paris Trip Planner (o da Tati, React)
- **URL:** https://diogoribeir.github.io/app/paris-planner/
- **Pastas:** `paris-planner-src/` (fonte Vite + React + Tailwind + lucide-react) e
  `paris-planner/` (o build publicado — index.html + assets/).
- **Fonte da verdade (ago/2026 em diante):** o **repositório** é oficial. A Tati **não exporta mais**
  o artifact do claude.ai dela — as mudanças de conteúdo/funcionalidade agora são feitas **direto em
  `paris-planner-src/src/App.jsx`** e publicadas daqui (pode editar horários, textos, dados `default*`
  etc. quando o Diogo pedir). Histórico: o app nasceu do `paristripplanner.tsx` (~3700 linhas) que ela
  exportava; o fluxo de importação de um `.tsx` novo continua documentado abaixo só para o caso de um dia
  chegar outro arquivo, mas o **padrão passou a ser editar no repositório**.
- **Sincronização:** Realtime Database via REST, nó **`planos/paris-planner-dt2026`** — o app carrega os
  dados da nuvem ao abrir, salva ao mudar, e recarrega ao voltar se houver gravação mais nova. localStorage
  é a cópia offline. ⚠️ **A nuvem é a fonte da verdade dos dados em runtime:** os arrays `default*` no
  código são só o *seed* inicial — se o nó da nuvem já tiver dados salvos (itinerário, orçamento etc.),
  editar o `default*` **não muda o que aparece no celular**; nesse caso, ou a edição é feita no app (que
  grava na nuvem) ou é preciso apagar/atualizar a chave correspondente no nó da nuvem pra o novo seed valer.
- ☀️ **Cronograma x nascer do sol:** os passeios ao ar livre de manhã cedo (ex.: Rue de Camoëns e Louvre
  externo, 07:30) já estão calibrados pro nascer do sol de Paris em setembro (~07:20-07:30, calculado via
  NOAA) — chegando 07:30 já há luz de verdade, nenhum passeio começa no escuro. Ao mexer em horários de
  manhã, conferir o nascer do sol da data antes de marcar passeio ao ar livre.

### 🔁 FLUXO DE IMPORTAÇÃO do App 3 (histórico — só se um dia chegar um `.tsx` novo da Tati)
1. Copiar o conteúdo do `.tsx` novo para `paris-planner-src/src/App.jsx`.
2. **Trocar o bloco de storage**: localizar `async function loadKey` / `saveKey` (que usam
   `window.storage`) e substituir pelo bloco com `SYNC_URL` (copiar do `App.jsx` atual do repositório
   antes de sobrescrever, ou do histórico do git). `SYNC_URL = "https://apps-4b887-default-rtdb.firebaseio.com/planos/paris-planner-dt2026"`.
   Conferir que não sobrou `window.storage` no arquivo.
3. Compilar: `cd paris-planner-src && npm install && npm run build`
4. Publicar o build: `rm -rf ../paris-planner/assets ../paris-planner/index.html && cp -r dist/. ../paris-planner/`
5. Testar antes (ver "Convenções" abaixo), commit, push, PR, merge → Pages republica.
- ⚠️ `paris-planner-src/vite.config.js` tem `base: "/app/paris-planner/"` — se o
  repositório for renomeado um dia, **atualizar essa base** e recompilar.

## App 4 — 🎮 Perfil (o do Diogo) — *era "Perfil Gamer" até set/2026*
- **URL:** https://diogoribeir.github.io/app/perfil-gamer/
- **Pastas:** `perfil-gamer/` (app publicado: `index.html` + `dados.js` gerado) e
  `perfil-gamer-src/` (dados mestres: `biblioteca_jogos.xlsx` + geradores + docs).
- **O que faz:** biblioteca de jogos PS4/PS5 com veredictos estilo ACG (Masterpiece → Muito Ruim),
  3 abas: 🎮 Jogos (busca sempre visível + painel de filtros **recolhível** `⚙ Filtros` — recolhido por
  padrão p/ dar espaço à lista no celular; quando recolhido mostra a ordenação atual e os filtros ativos
  como chips; veredicto/status/**ano de lançamento**/ordenação dentro do painel; **ordem padrão = 🏆 Veredicto,
  e dentro de cada veredicto mais horas primeiro** — `ordem = "veredicto"`, nov/2026; **MMO (FFXIV) vai pro fim do
  seu veredicto**, `ehMMO(g)` = "MMO" no gênero/nome — as 1.500h dele não se comparam) ·
  📊 Estatísticas (distribuição, tempo total jogado, top horas com filtro por veredicto, por gênero,
  motivos de drop) · 🗓 Plano (a aba se chamava "Plano 2026" até nov/2026; o plano vai até dez/2027) ·
  ⚔️ **PoE 2** (dez/2026: personagens do Path of Exile 2 por liga — ver abaixo).
- **PWA:** instalável (manifest + `sw.js` network-first) e abre offline; ícones `icon-192/512.png`
  gerados por canvas. Menu **⋯** no cabeçalho = backup exportar/importar (`.json` com jogos + plano — desde
  nov/2026 o plano vai inteiro: itens, semanas ajustadas, legado por mês e a rotina em fases; antes só os itens).
- **Jogatinas (playthroughs):** cada jogo pode ter mais de uma jogatina (rejogar/NG+) — guarda-se as
  **horas**, o **ano jogado** e o **status** de cada uma: a 1ª é o campo `horas`/`anoJog`/`enc` base e as
  demais ficam em `g.runs[]` (`{horas, anoJog, enc}`). **O veredicto é único por jogo; o status é por
  jogatina** (set/2026) — dá pra ter dropado o W1 e estar jogando o W2 (ex.: Kingdom Come 2) sem que um
  apague o outro. Botão "🔁 Nova jogatina" no card e no Editar (pede horas + ano + status); o card mostra
  "🔁 W1 ❌16h · W2 🔄12h". Horas totais e estatísticas somam todas as jogatinas.
  Helpers: `runHoras/totalHoras/runsResumo` · **status:** `runStatus(g)` (lista `[W1, W2, …]`, `enc`
  ausente numa run = `"S"`), `temStatus(g,e)` (alguma jogatina nesse status) e `statusJogo(g)`
  (status principal, prioridade **jogando > zerado > dropado**).
  Onde cada um vale: **`temStatus`** → seção "Jogando agora" (qualquer jogatina em andamento destaca o
  jogo), chips Zerados/Jogando/Pausados do filtro, campo "Motivo do drop" do editor, "faltam Xh" do Plano ·
  **`statusJogo`** → o texto do card, os contadores de zerados/dropados, o **❌ do "Horas por jogo"**, a
  **seção Drops** e o chip **Dropados** do filtro. ⚠️ **Regra do Diogo (nov/2026): dropado só conta se o jogo
  NUNCA foi zerado** — quem largou uma jogatina e zerou outra (AC Shadows, Dragon's Dogma 2) conta como zerado
  em todo resultado final; o ❌ fica só na jogatina, no card (nov/2026: o Crimson Desert zerado ganhava ❌ só porque a DLC,
  jogatina W3, foi dropada — o ❌ é por jogo, não por tentativa). O ▶️ "estou jogando" do Plano **abre uma jogatina nova** (`{horas:0, enc:"#"}`) em vez
  de sobrescrever `g.enc`. (Não há campo Observação.)
  - 🧩 **DLC (nov/2026):** uma entrada de `g.runs` com **`r.dlc: true`** é a DLC do jogo — **mesmo card, horas
    separadas** (somam no total do jogo), editor com botões **➕ Jogatina / ➕ DLC** (o rótulo da linha, W2/W3/DLC, é um
    botão que liga/desliga a DLC). O card mostra a DLC à parte: `🔁 W1 ✅136h · W2 ✅93h` + `🧩 DLC ❌15h`
    (`runsInfo`/`nBase`/`runsResumo` só do jogo base/`dlcResumo`/`resumoJogatinas`; `runLabels` numera W só no base).
    No `runStatus` a DLC só pesa **em aberto** (jogando/pausada → "Jogando agora"); terminada ou largada vira **`"D"`
    (neutra)** → **DLC largada não é drop**: fica fora do % de drop/zerados, da seção Drops, do ❌ e do filtro
    Dropado (o Diogo achou injusto contar como drop). Comentário da DLC = o mesmo campo `motivo` (rótulo "Comentário
    da DLC" quando o jogo base não tem drop). Dados: Crimson Desert (DLC 15h ❌) e Dragon's Dogma 2 (W3 ✅16h + DLC 5h ❌).
  ⚠️ O select **"Status W1"** do editor só muda a 1ª jogatina: se uma W2+ segue `"#"`/`"P"`, o jogo continua
  em "Jogando agora". O editor mostra o aviso `runHint(g)` (`.runhint`) e destaca o rótulo da jogatina aberta
  (`.grunrow.aberta`) — o Diogo marcou o DD2 como dropado no W1 e o W2 seguia jogando (out/2026).
  - ⏸️ **Pausado (`"P"`, out/2026):** 4º status de jogatina. `statusJogo` = jogando > **pausado** > zerado >
    dropado; `emAberto(g)` = jogando **ou** pausado (ainda tem horas no Plano: `pfaltaH`, `pitemPendente`,
    `pjogadasAtual`, `jogadoEmAndamento`). Pausado **não** aparece em "Jogando agora". Mandar um item do
    Plano pro **📥 backlog pausa** a jogatina "jogando" do jogo (`pausarJogo(pjogoDoItem(p))` — liga por jid
    ou nome, mesmo sem ▶️); o **▶️ retoma** a jogatina pausada em vez de abrir outra. Migração única
    `migBacklogPausa` pausou o que já estava no backlog (ex.: FF Resonance).
- 🧙 **Path of Exile 2 — personagens por liga (dez/2026), na ABA PRÓPRIA ⚔️ PoE 2** (`viewPoe2`; *"deixe numa aba
  separada pq tem muita informação"*): topo com o jogo (horas totais · personagens · quantos no endgame) e **uma seção
  por liga** (a mais nova em cima): retrato, **Classe · Ascendência**, skill principal, selo de até onde chegou
  (Endgame dourado · Campanha completa verde · Ato N) e horas (`charRow`); a liga em andamento tem borda verde e
  **"+1h nesta liga"** (`data-runmais="gid:run"`, soma na jogatina). No card da aba Jogos sobra só a **faixa de
  retratos** ("8 personagens · jogando Shadow ›", `viewChars`) que leva pra aba (`data-poe2tab`).
  **Liga = jogatina:** `g.liga` = liga da W1 (**Early Access**, as 245h antigas) e `g.runs[i].liga` (W2 = **Conquerors
  of Wraeclast**, a liga do **1.0**, lançado em 11/dez/2026). `g.chars = [{run, classe, asc, skill, ate, h?}]` (`run` =
  índice da jogatina, 0 = W1); sem `h`, personagem sozinho na liga usa as horas da jogatina (`horasChar` — o Shadow sobe
  com o +1h). ⚠️ **As horas têm que conversar com o Plano** (dez/2026: *"se eu colocar 4 horas vai aparecer no plano?"*):
  o Plano, a semana e a aba Jogos leem as horas da **jogatina**. No modal, o campo "Horas no total" de um personagem
  **sozinho na liga** grava na jogatina (`setRunHoras`, sem `h` próprio); com mais de um na liga, cada um tem `h` e, se a
  liga está em andamento, a diferença entra também no total da liga; liga antiga (Early Access) = só detalhe. Migração
  única **`migPoe2Horas`**: o Shadow tinha 3h só no personagem (liga com 2h) → a liga ficou com 3h. Tocar num personagem abre o modal `#cmodal` (`openChar`: jogatina + nome da liga, classe, ascendência,
  skill, até onde, horas; Excluir); "＋ Personagem" (`data-charadd`). ⚠️ **Nomes SEMPRE os oficiais, em inglês**
  (pedido dele): classe "Sorceress" (não "Sorcerer"), skills como no PoB2/jogo. Classes/ascendências em `POE2_CLASSES`
  (1.0: Shadow = Assassin/Infiltrator; Duelist = Master at Arms/Knight — nomes como no `data.json` da GGG, sem hífen).
  Retratos = os da GGG do Exile Compass (`../poe2-builds/img/asc/<slug>.webp`, `POE2_RETRATOS`); os do 1.0 (shadow,
  assassin, infiltrator, duelist, master-at-arms, knight) foram gerados da exportação "1.0.0 preview" da GGG (11/dez/2026)
  com o mesmo corte do `gerar_assets.py` — que já os gera sozinho na próxima atualização; sem retrato mostra a inicial. Apagar uma
  jogatina remaneja o `run` dos personagens. Migração única **`migPoe2Chars`**: liga da W1 = Early Access; a W2 aberta
  pelo ▶️ do Plano (0h, sem liga) virou Conquerors of Wraeclast com 2h; 8 personagens: Shadow (1.0, Ato 1) · Monk
  Invoker Falling Thunder 46h · Monk Invoker Falling Thunder · Sorceress Ball Lightning · Sorceress Ice Nova + Frost
  Bomb · Druid Maul/Rampage (Bear) · Ranger Ice Shot (campanha completa) · Witch Lich (Ato 1) — os do Early Access no
  Endgame. Skills que ele descreveu sem nome ("raio de longe" = Falling Thunder, "tempestade que avança pro alvo" = Ball
  Lightning, "urso" = Maul/Rampage) foram deduzidas dos dados do PoB2 e ele confirma/corrige no card.
- **Ano jogado (`g.anoJog` / `run.anoJog`):** ano em que cada jogatina foi jogada — **diferente do ano de
  lançamento** (`g.ano`), pois dá pra rejogar o mesmo jogo em anos distintos (ex.: Death Stranding 2 —
  W1 num ano, W2 em 2026). Editável no card (campo "🎮 Joguei em (ano)" p/ o W1 + input de ano em cada
  jogatina W2+) e no "➕ Registrar jogo". A aba 🎮 **Jogos** tem o filtro **"🎮 Joguei no ano"** no painel
  `⚙ Filtros` (`fAnoJog`, chips por ano via `anosJogadosDisp()`): um jogo entra se **qualquer** jogatina
  bater o ano (helper `anosDoJogo(g)`). Só ano de jogatina, não confundir com o filtro "📅 Ano de
  lançamento" (`fAno`).
- **Filosofia (respeitar):** veredicto categórico, NUNCA notas numéricas na interface;
  componentes H/G/D/FF discretos como "análise interna". Detalhes em `perfil-gamer-src/README.md`.
- **EDITÁVEL no app** (igual aos outros): botão "➕ Registrar jogo" (modal). **Editar é inline no card**:
  tocar no jogo expande o card já como editor (nome, ano, horas W1, status, veredicto, gêneros,
  motivo, jogatinas W2+, análise interna, Excluir) — salva ao sair de cada campo, sem abrir janela.
  A aba 🗓 **Plano** é editável: cada jogo planejado tem **nome + estimativa de horas + data (lançamento / dá pra
  jogar a partir de) + ano**; a fila fica na **ordem de jogar** (a ordem da lista `P`, mexida com ⬆️/⬇️).
  - 🗓 **Plano por SEMANAS + agenda (nov/2026) — 4ª versão da TELA (respeitar):** o Diogo achou o controle de horas por
    mês "horrível" e pediu: *"eu estimo 7 horas por semana; algumas semanas, como as últimas de dezembro, são menos horas
    e tem semanas com mais; tenho que ter ideia de quanto tempo coloco no jogo e ver o tempo que falta, pra saber em
    que semana eu terminaria e começaria o próximo — organizado, simples de editar e de ver"*. A 3ª versão (cartão
    "Jogando agora" grande, fila com linha de datas, "Semana a semana" com − / + e "↺ voltar ao padrão" em TODA semana)
    ele chamou de **"horrorosa"**: *"não dá pra ver mais horas totais; o jogando ficou gigante com muita informação; o
    por semana tá muito poluído"* — e mandou **copiar apps de referência**. A 4ª versão copia padrões conhecidos:
    **totais no topo** (apps de orçamento tipo YNAB) · **"tocando agora" pequeno** (players de música) · **fila como
    linha do tempo** (roadmaps tipo Notion/Linear) · **horas como grade de semanas** (calendário/hábitos) · **todo
    detalhe/edição num painel de baixo** (`sheet`, bottom sheet). ⚠️ Manter a tela ENXUTA: nada de texto explicativo
    por linha, nada de botão repetido em cada semana; detalhe vai pro painel. Ordem da tela: **totais** → **🎮 Fila · N
    jogos** (`＋ Jogo`) → **⏱ Horas por semana** → 📥 backlog. ⚠️ **Sem "Jogando agora" no Plano** (nov/2026:
    *"não precisa deixar jogo jogando nessa tela, tá redundante com a página principal"* — a aba Jogos já tem).
    - **Horas = PADRÃO por semana (UM número) + semanas com número próprio.** Toda semana vale o padrão
      (`padraoDaSemana(key)`), a não ser que tenha número em `HS` (`horasDaSemana(key)`). `setHorasSemana(key, v)` grava
      e, se `v` = padrão, **apaga** o ajuste. O padrão se muda com − / + na própria grade (`data-pad`/`data-padstep` →
      `setPadrao(v)`, que grava `ROT = [{ate:null, h:v}]` no nó `rotina` e **não mexe nas semanas** — uma versão que
      "limpava" semanas iguais ao padrão novo apagava as de 8h num simples + seguido de −). ⚠️ **Não existe mais "mudar o
      padrão a partir de uma data"**: a tela "Padrão de horas" com mudanças por data foi tirada a pedido (*"pode tirar
      essa tela, é muito confusa"*); mudança longa = números nas semanas. Migração única **`migFasesSemanas`**: as
      semanas que seguiam uma mudança (9h abr/27, 6h set–nov/27, 5h dez/27) ganharam o número como horas próprias e o
      padrão virou só 7h — a grade mostra os mesmos números e nenhuma conta mudou. A semana segue a fase da SEGUNDA-FEIRA
      (só importa pra dados antigos com várias fases). Dias fortes (`fortes`) não contam. `padraoSemana`/`HM` seguem
      no `plano2026` só p/ derivar a rotina de quem nunca editou (`rotinaDoLegado()`).
    - **Semana em curso = planejado − jogado** (sem regra de "dias que faltam"): `cap = max(horasDaSemana − jogadoSemana(), 0)`.
      Jogou mais que o planejado → zera e mostra **"+Xh além do planejado"** (verde). ⚠️ Pedido explícito dele (nov/2026:
      *"estimo 10h; se apliquei 5h, só tenho mais 5h; se joguei 12h, são 2h a mais"*). Sempre mostrar "restam Xh até
      domingo" na semana em curso (set/2026 ele leu um rótulo sem isso como "está contando dia que passou").
    - **AGENDA = `agendaPlano()`** (substitui o `simularPlano()`): joga a fila **em ordem, um jogo por vez**. Dia a dia
      (horas da semana ÷ dias que ainda contam), as horas vão pro **1º item da fila já disponível** (`pdisp`: em
      andamento/data vencida = já; data futura = na data; sem data = 1º/jan do `anoFila`) que ainda tem horas; acabou
      no meio do dia, o resto vai pro seguinte. Jogo que ainda não saiu **dá a vez** pros de baixo até sair; aí volta a
      ter prioridade (o de baixo pausa — ex.: subir o Fable acima do PoE2 faz o PoE2 parar em fev e voltar em mar).
      Devolve `semanas[]` (`{key, aj, orc, cap, atual, dentro, livre, segs:[{x, h, depois}]}`), `its[]` por item
      (`iniWk`/`fimWk` = semana em que começa/termina, `restPlano`), `pendFim` (o que sobra em `PLANO_FIM`),
      `livrePlano`, `fimFila`. Continua depois do horizonte (até `AGENDA_MAX` = 2030) só pra dizer quando o resto
      terminaria. **Veredito:** cabe se `pendFim` < 0,5 ("✓ Cabe tudo até dez/2027 · a fila acaba na semana de X ·
      sobram Yh"); "no limite" se sobra < `FOLGA_MIN` (10h); senão "✕ Não cabe · faltam Xh: <jogos> passam de dez/2027".
    - **Ordem da fila = ordem de `P`.** Migração única **`migPlanoOrdem`** (marcador na nuvem) arrumou `P` uma vez do
      jeito que a tela mostrava: em andamento primeiro, depois pela data, sem data no fim. Depois disso: **⬆️ Subir /
      ⬇️ Descer** na linha aberta (`data-pmove="i:±1"`, troca com o vizinho entre os que estão na fila);
      **▶️ Estou jogando leva o item pro topo** (e fica no Plano — antes pulava pra aba Jogos); **jogo novo** entra pela
      data (antes do 1º não começado com data depois da dele; sem data → fim); **editar não muda a posição**.
    - **Totais** (`.ptot`, 4 números): **jogos** (quantos na fila — pedido dele: *"coloque qtde jogos"*) · **na fila**
      (Σ `pfaltaH`) · **tenho até dez/27** (Σ `cap` das semanas do plano, a semana em curso já descontada) ·
      **sobra/falta** (= tenho − fila), barra fila/tenho e o veredito da agenda.
    - **Fila** (`.fqcard`, título "🎮 Fila · N jogos"): **só o nome e as horas estimadas** (`.fq`), na ordem de `P`; em
      andamento = nome azul, "15/90h" e barrinha. ⚠️ A **linha do tempo** (barras nos meses + "até <data>" em cada jogo)
      foi **tirada a pedido** (nov/2026: *"remove a linha do tempo, deixa só jogo e horas estimadas, simplifica pra ficar
      mais bonito e relevante"*) — não voltar com ela. Quando cada jogo começa/termina continua no painel do jogo (toque).
    - **Horas por semana** (`details.wgbox`, **recolhível** — pedido dele: *"mantenha essa mas com opção de recolher"*;
      `wgOpen` lembrado em `localStorage` `perfil-gamer:wgOpen`, começa aberta; recolhida mostra "padrão 7h · esta semana
      0/10h"): linha **"Padrão por semana − 7 +"**, linha **"Esta semana: joguei Xh de Yh · restam/+Zh ›"** e a
      **grade**: uma linha por mês (mês da quinta-feira), um botão por semana com só o número (`.wgk`; azul = número
      diferente do padrão, contorno = semana em curso) e o total do mês.
    - **Painel de baixo** (`#psheet`, estado `sheet`, `viewSheet()`; redesenhado a cada `render()`, fecha ao tocar no
      fundo/Fechar): **semana** (`{t:"sem",k}`: ‹ › entre semanas, − [h] + (`data-wk`/`data-wkstep`), "↺ Voltar ao padrão",
      o que joga nela com "depois faltam Xh" e, na semana em curso, o **Joguei nesta semana** por jogo — `data-semjog`/
      `data-semmais`) · **jogo** (`{t:"jogo",i}`: posição, estimativa, Horas jogadas + +1h, começa/termina na semana de…, "sai…",
      aviso "suba ele", **"Semanas · de onde vêm as horas"** (`.shsem`: cada semana em que o jogo entra e quantas horas dela
      vão pra ele; azul = semana com horas próprias; toque abre a semana) e ▶️ / ⬆️ / ⬇️ / ✏️ / 🎮 / 📥 / 🗑).
      ⚠️ Esse "de onde vêm as horas" existe porque o Diogo viu o Exodus (33h) cabendo em 2 semanas e achou a conta
      sem sentido — eram semanas de abr/27 com 20h e 30h gravadas numa versão antiga. Conta da agenda tem que ficar
      **à vista**, nunca só o resultado.
    - **Migração única `migAbril27`** (nov/2026): apagou as horas próprias das semanas de 5/abr/27 (20h) e 12/abr/27
      (30h) — *"não tem essas horas disponíveis nesse curto período"* — só se ainda estivessem com 20/30.
    - Os campos do Plano salvam com `savePlano(true)` (quieto) + `renderManterFoco()` (redesenha no tick seguinte e
      devolve o foco ao campo equivalente).
    - `ymd(d)` formata a data **local** (antes usava `toISOString()`: num fuso à frente do UTC a chave da semana
      saía um dia antes — ficou uma chave `2026-09-20`, um domingo, em `horasSemana` da viagem a Paris; inofensiva).
    - **Marco da semana por jogo** (`SB` em `plano2026.semBase` = `{wk, base, tot:{"g<id>": horas}, ab:{"g<id>":1},
      ex}`; `ensureSemBase()`, `jogadoSemanaPorJogo()`, `jogadoSemana()`): no começo da semana o marco fotografa as
      horas totais de CADA jogo (`tot`) e vai marcando quem esteve em jogo nela (`ab`). Jogado na semana de um jogo =
      horas de agora − horas do marco, só pra quem está em `ab` (ou em aberto agora); jogo criado depois do marco parte
      do zero. Zerar/dropar no meio da semana não apaga o que foi jogado; reabrir jogo antigo não conta as horas
      velhas. As chaves são `"g<id>"` porque chave só numérica o Firebase devolve como lista. `ensureSemBase()` roda no
      fim do `boot()` e no começo de cada `render()` (só com `bootOk` e `cloudOK`). ⚠️ **O marco de um jogo nunca fica
      acima das horas dele** (`marcoSegueCorrecao()`, a cada `saveJogos`/`saveJogosQuiet`) — senão uma correção pra
      baixo virava "dívida" que engolia as próximas horas (nov/2026, Phantom Blade 37h → 36h).
  - **Ano de cada item (sem chips de ano desde nov/2026):** `anoDoItem(p)` = pela `data`; sem data, pelo campo `p.ano`;
    senão `ANO_HOJE`. ⚠️ **Jogo sem data de lançamento** ainda precisa de um **ano**: o modal tem o campo **Ano**
    (`#pAno`) e o `#pSave` grava `p.ano` — é o que diz a partir de quando ele entra na agenda (1º/jan do ano).
    **Rollover (`anoFila(p)`):** item de ano que já passou e que não terminou (`pitemPendente`) conta no ano atual.
    Migração única **`migPlanoAno`** carimbou `p.ano` nos itens antigos.
  Cada item tem **▶️ "Estou jogando"** (dentro da linha aberta), que marca o jogo como *jogando agora*: ele vai
  pro topo da fila, vira o card do topo da aba Jogos e entra na biblioteca; a fila desconta as horas já jogadas desse
  jogo (estimativa − horas da jogatina atual). Na aba 📊
  **Estatísticas**, a seção **"⏱ Horas por jogo"** (id `top`) lista **todos** os jogos do filtro (não só top 10),
  ordenados por horas, com **❌** nos dropados. Dois filtros: **veredicto** (chips `data-statver`, estado `statVer`)
  e **status** (chips `data-statstatus`, estado `statStatus`: `""` geral · `"S"` zerados · `"N"` dropados, via
  `statusJogo(g)`). No topo um strip mostra **jogos · média/jogo · total** — a **média** conta só jogos com
  `totalHoras>0` (jogo não jogado não abaixa a média), e o filtro de status evita que zerado/dropado sujem a média.
  A antiga seção **"Por gênero"** foi **removida** (set/2026 — os `genres` do xlsx estão inconsistentes e
  distorciam; uma tentativa de "Conclusão por veredicto" no lugar foi descartada por ser óbvia — melhor veredicto
  termina mais). As Estatísticas hoje são: **Distribuição** · **Horas por jogo** · **Drops**.
- **Nome (set/2026):** o app se chama **"Perfil"** (era "Perfil Gamer") — `<title>`, `<h1>`, `manifest.json`
  (`name`/`short_name`), `apple-mobile-web-app-title` e o card da `home/index.html`. ⚠️ **A pasta, a URL
  (`/app/perfil-gamer/`) e o nó do Firebase (`planos/perfil-gamer-dt2026`) continuam com o nome antigo** —
  renomear quebraria o link salvo no celular e a sincronização; só mexer nisso se o Diogo pedir.
- **Backlog do Plano (`p.backlog`):** com a linha aberta, **📥 Backlog** manda o item pro backlog e **↩️ Voltar pra
  fila** traz de volta — sem confirmação, e o item continua guardado com data/estimativa. Item no backlog **não
  entra na agenda** (some da fila e do veredito) e aparece na seção recolhível `details.bkbox`
  ("📥 Backlog · N jogos · fora da conta", estado `bkOpen`), sem o ▶️. A flag é `delete`ada ao voltar (não fica
  `false` sujando a nuvem). Na tela é uma lista simples (nome + horas); tocar abre o painel do jogo. ⚠️ `bkOpen` começa **aberto**: com ele fechado o Diogo achou que um jogo tinha
  sumido do plano (na época o 📥 ficava ao lado do ✏️ e era fácil tocar sem querer — hoje as ações ficam no painel do jogo). ⚠️ O `#pSave` remonta o item do zero — **tem que copiar o `backlog` do `prev`**, senão editar um
  jogo do backlog o devolve pra fila sozinho (era um bug).
- **Migração única `migPlanoAdd2027`:** 6 jogos que o Diogo pediu pra somar ao Plano (set/2026) — Fable
  23/02/27 50h · Exodus 07/04/27 30h · Final Fantasy VII Revelations 08/04/27 80h · Lord of the Fallen 2,
  Kena 2 e Tides of Annihilation sem data (35h/15h/40h). Entrou como migração porque **a nuvem é a fonte
  da verdade**: mexer no `window.PLANO` do `dados.js` não muda o que aparece no celular. Compara por nome
  normalizado antes de inserir, então não duplica o que o Diogo já tiver posto à mão, e grava o marcador
  `migPlanoAdd2027=true`. 👉 **Receita pra quando ele pedir mais jogos no plano:** copiar esse bloco do
  `boot()` com um marcador novo — não adianta editar o seed.
- **Migração única `migPadrao7`:** o padrão semanal caiu de 10h → 7h (set/2026), mas a nuvem guardava
  `padraoSemana: 10` — mudar só a constante não adiantaria. O `boot()` troca **uma vez** 10 → `HORAS_SEMANA`
  e grava o marcador `migPadrao7=true` na nuvem; se o Diogo já tiver escolhido outro valor, não mexe.
- **Sincronização:** Realtime Database via REST, nó **`planos/perfil-gamer-dt2026`** — a nuvem é a
  fonte da verdade; `perfil-gamer/dados.js` é só a carga inicial (seed). localStorage = cópia offline;
  recarrega ao voltar se houver gravação mais nova (mesma receita 1 do paris-planner).
  **Gravação pendente (nov/2026):** toda gravação passa por `gravarNuvem(chave, valor)` (`jogos`/`plano`/`rotina`),
  que marca a chave em `localStorage` `perfil-gamer:pendente` e só desmarca quando o PUT dá certo (`r.ok`). No
  `boot()`, chave pendente **sobe a cópia do aparelho** em vez de baixar a da nuvem; `conferirNuvem()` (ao voltar
  pro app e no evento `online`) reenvia o que ficou pendente. Se a nuvem mudou em outro aparelho depois da última
  vez que este a viu (`_at` > `perfil-gamer:at` + 1,5s), o app **pergunta** qual versão vale. Antes não havia
  marca: editar sem internet e reabrir o app fazia a cópia da nuvem passar por cima e a edição sumia. A etiqueta
  do cabeçalho mostra "sincronizado ✓" · "enviando…" · "offline · a enviar" · "offline". O **Plano**
  sincroniza no mesmo nó: chave `plano2026` (`{itens, horasSemana, horasMes, padraoSemana, semBase}` — jogos
  planejados, semanas ajustadas, o legado por mês/padrão e o marco da semana) e chave **`rotina`** (as fases da
  rotina, nov/2026); `window.PLANO` do `dados.js` é só o seed inicial.
- **Ano de lançamento (`g.ano`):** cada jogo tem o ano oficial de lançamento (pesquisado na web, ago/2026)
  — usado no filtro/ordenação "📅 Lançamento" e exibido no card. Fica na coluna **Ano** do xlsx; o
  `dados.js` traz o campo no seed. Como a nuvem é a fonte da verdade,
  o `boot()` faz **backfill**: preenche `g.ano` faltante casando com o seed por id (fallback: nome
  normalizado) e regrava — idempotente. Editável no card (campo Ano) e no "➕ Registrar jogo".
- **Chips de ano (lançamento e "joguei no ano"):** anos **≥ `LEGADO_ANO` (2020)** viram chip individual;
  tudo **antes de 2020** agrupa num único chip **"Legado <2020"** (token `"lt"`) — helper `chipsAno()`,
  matcher `anoCasa()`, rótulo ativo `labelAno()`. Evita a fileira enorme de anos antigos (era PS4).
- **Migração única `migAnoJog`:** ao abrir, o `boot()` preenche `anoJog = g.ano` nos jogos de 1 jogatina
  (Avowed = 2026), pula multi-jogatina, não sobrescreve o que já tem, e grava o marcador `migAnoJog=true`
  na nuvem p/ rodar só uma vez.
- **Atualização em massa/histórico:** `perfil-gamer-src/biblioteca_jogos.xlsx` + `gerar_doc.py` +
  `gerar_dados.py` (regenera o seed). ⚠️ O seed NÃO sobrescreve a nuvem — para repor a nuvem a partir
  do xlsx é preciso apagar o nó `planos/perfil-gamer-dt2026/jogos` (o app então sobe o seed de novo).
- **Agente de apoio:** `.claude/agents/perfil-gamer.md` (psicólogo comportamental + estatístico +
  especialista em jogos) — usar para registrar jogos, propor veredictos e análises.

## App 6 — 🚗 Comparador HR-V — ❌ REMOVIDO (set/2026)
- Removido a pedido do Diogo. Código no histórico do git. Não recriar sem o Diogo pedir.
- O nó Firebase `planos/hrv-comparador-dt2026` pode ser apagado no console Firebase.

## App 5 — 🇫🇷 Lingo (curso de francês, Next.js no Vercel)
- **URL:** https://diogoribeir.github.io/app/lingo/ — hospedado no **GitHub Pages** como **site
  estático** (migrado do Vercel em ago/2026). Como o Pages não tem servidor, a rota `/api/tutor` e o
  `middleware` de senha foram **removidos**: o Tutor roda 100% no navegador via `lib/tutorCliente.ts`,
  **sempre em modo demonstração** (sem chave de API — o navegador não pode guardar segredo). Para ter
  IA de verdade no Tutor de novo seria preciso voltar a um servidor (Vercel/etc.).
- **Pasta:** `lingo-src/` (fonte Next.js 15 + React 19 + Tailwind 4; cópia da branch `claude/lingo`,
  que veio de outra sessão do Claude Code). Config de export: `next.config.mjs` tem `output: "export"`
  e usa `NEXT_PUBLIC_BASE_PATH` (o workflow passa `/app/lingo`; vazio no dev local).
- **O que faz:** curso de francês PT-BR ("gramática-ponte"), 8 capítulos/26 lições, exercícios,
  áudio pela voz do navegador, prática de fala 🎤, revisão espaçada (SRS), phrasebook, e o módulo
  **Tutor** (chat de dúvidas com Claude).
- **Regra de ouro do app:** nada de francês inventado por IA — conteúdo verificado em `data/*.json`;
  a IA só atua no Tutor, com guarda gerador→avaliador (`lib/pipeline.ts`, `lib/guardrails.ts`).
- **Variáveis de ambiente:** só `NEXT_PUBLIC_BASE_PATH` (definida pelo workflow como `/app/lingo`).
  Não há mais `ANTHROPIC_API_KEY`/`ACCESS_PASSWORD` — o Tutor é sempre demonstração e não há senha
  (site público, igual aos outros apps).
- **Sincronização (ago/2026):** Realtime Database via REST (Receita 1), nó **`planos/lingo-dt2026`**
  (`lib/nuvem.ts`). Todo o progresso (perfil, pontos/sequência, lições, cenas, SRS — as chaves
  `lingo:*` do localStorage) sobe num **pacote único** (`dados` + carimbo `_at`): carrega da nuvem ao
  abrir, reenvia a cada mudança (debounce) e recarrega ao voltar se houver gravação mais nova.
  localStorage = cópia offline. Antes disso o progresso era **só local** (sumia ao trocar de aparelho/
  domínio); agora sincroniza entre aparelhos, como os outros apps.
- **Atualização:** editar `lingo-src/` → commit/push → PR → merge no `master`; o workflow do Pages
  recompila e republica em `/app/lingo/`. O card na `home/index.html` aponta para `./lingo/`.

---

## App 8 — 🧭 Exile Compass (o do Diogo) — *diagnóstico de builds de Path of Exile 2*
- **URL:** https://diogoribeir.github.io/app/poe2-builds/
- **Pastas:** `poe2-builds/` (app publicado, HTML/CSS/JS puro, PWA) e `poe2-builds-src/` (geradores:
  `gerar_kb.py` + `lualit.py` = dados do PoB2; `gerar_assets.py` = árvore/artes/ícones/runas; `gerar_ref.py` =
  referências do poe.ninja; `README.md`).
- **O QUE O APP É (out/2026, depois de 3 tentativas — respeitar):** um **diagnóstico** que resolve problemas.
  O Diogo joga no **PS5** e disse: *"quero algo que indique o que estou fazendo errado no meu build, onde melhorar, o que
  está faltando, onde focar considerando a etapa em que estou — fazer build no PoE é resolução de problemas"* e que as
  sugestões sejam **baseadas em builds que existem (poe.ninja, Mobalytics…) e em conhecimento do app, SEM INVENTAR**.
  Fluxo: **(1) Onde você está?** (Ato 1–4, Interlúdios, Mapas T1–5/6–10/11–15, Chefes) + nível → **(2) O que está
  acontecendo?** (morro muito, morro de um golpe, chefe demora, limpo devagar, sem mana, atordoado, ailments) →
  **(3) Prints do PS5** (Skills, Personagem/defesas, Equipamento) com conferência/edição manual → **resultado**:
  **"Sua maior fraqueza"** (número + porquê com a conta + "Como resolver agora" em passos + a base/fonte), "Depois
  disso" (próximos 4), "Faltam dados", "O que já está bom" e **"Quem joga <skill> — <etapa>"** (referência real).
  As versões anteriores (montador "Exile Forge" e o "Exile Compass" de árvore + caminho) foram rejeitadas; a árvore
  com caminho calculado continua como aba secundária.
  Não há integração com o PS5 (a API da GGG não aceita apps novos) → a build entra por **prints** (OCR no celular).
  O jogo dele está em **inglês** (o OCR casa com os nomes em inglês).
- **Identidade visual = ferramentas de PoE2** (NÃO seguir os apps do casal): sempre escuro, títulos em **Cinzel**
  (OFL em `fonts/`), dourado das molduras, cores do PoB2; ícones de interface em SVG (`<symbol>` no `index.html`),
  sem emojis. Interface **simples**, uma recomendação principal por vez (ele trava com listas longas).
- **Nome:** **Exile Compass** (antes "Exile Forge"/"Forja PoE2"). ⚠️ Pasta/URL (`poe2-builds/`), nó do Firebase
  (`planos/poe2-builds-dt2026`) e chaves do localStorage (`forja:builds`, `forja:outbox`) **ficaram com o nome antigo**.
- **Telas (rotas por hash):** `#/` início ("Diagnosticar minha build", "Montar uma build do zero", código PoB; cards das
  builds mostram a maior fraqueza) · `#/diag[/<id>]` fluxo do diagnóstico (estado em `rascunho` até "Ver diagnóstico";
  `concluirDiag` grava `b.etapa`, `b.sintomas`, `b.ascPts`, `grupos[].nv` = nível da gema, `b.stats`) · `#/nova…`
  montar do zero (ascendência/skill/sorteio) · `#/b/<id>/<aba>` build com abas **Diagnóstico** (padrão) · **Árvore** ·
  **Gemas**. Painel inferior único `#folha` (`abrirFolha`), seletor com busca (`seletor()`), etapa/sintomas
  (`folhaEtapa`/`folhaSintomas`).
- **Motor do diagnóstico (`diagnostico.js`, `window.Diag`):** `diagnosticar(b)` → `{etapa, problemas[{id, area, sev,
  tit, num, pq, passos, fonte, lista?}], bons, faltam, ref}`; ordena por **gravidade** (`sev` 0–100 × fator da etapa ×
  fator dos sintomas). Checagens, todas com base em dado:
  - **Resistências** (fogo/gelo/raio): falta até 75% e "você toma N× o dano" = (100−res)/25; passos = mods de item,
    **runa** do nível certo (`kb/runas.js`), nó de resistência **a ≤ 8 pontos** do que ele tem (`nosPerto`, BFS na
    árvore oficial), charm (`Topaz/Ruby/Sapphire`) se morre, e o aviso de −10% ao matar o chefe do ato. Caos só no endgame.
  - **Vida + ES** contra os quartis de quem joga a mesma skill na etapa (`KB_REF…st.pool/vida`); passos = mods,
    Body Rune, nó de vida perto.
  - **Nível da gema** (`grupos[].nv`) contra o máximo que o nível de personagem permite (`KB_JOGO.skills[].lv` =
    `[nível exigido, índice de dano]` por nível de gema, do PoB2) e o **ganho de dano-base** até lá; passo = Uncut
    Skill Gem do nível (o nível da gema não lapidada vem do nível da área).
  - **Suportes** contra os mais ligados à skill naquela etapa (poe.ninja `linkedgems`), por **família** (tier I/II/III);
    incompatíveis (motor), tier abaixo do que a maioria usa, menos de 5 suportes (Jeweller's Orbs).
  - **Buffs de espírito** que ≥40% usam; **ascendência** (`b.ascPts` contra o esperado na etapa: 2 no Ato 2 —
    Trial of the Sekhemas, 4 no Ato 3 — Trial of Chaos, 8 no endgame); **DPS** informado contra os quartis.
  - **Sintomas:** mana (suportes que encarecem, suportes/buffs de mana que a referência usa, nó perto), stun (nós de
    Stun Threshold/Recovery + Stone Charm), ailments (charms Thawing/Grounding/Antidote/Dousing/Staunching com nível).
  - Achados `erro`/`alerta` do `motor.js` entram com gravidade 62/38.
  Fatos do jogo usados (confirmados em out/2026): teto 75%; −10% de resistência por chefe de ato, interlúdios −40/−50%
  por nível de área, −60% no endgame (o painel do jogo já mostra o valor com penalidade); 2 pontos de ascendência por
  provação. Etapas (área, dados do RePoE `world_areas`): Ato 1 = 1–15, Ato 2 = 16–31, Ato 3 = 33–45, Ato 4 = 46–53,
  interlúdios 54–64, mapas 65+ (tier 1–16 = 65–80).
- **Referências reais (`kb/ref.js` = `KB_REF`, gerado por `gerar_ref.py`):** o poe.ninja guarda "fotos" da liga em
  vários momentos (3 h, 6 h, 12 h, 18 h, 1/2/3/5 dias, 1/2/4 semanas, agora) — cada foto mostra os personagens do
  topo naquele momento (3 h ≈ níveis 1–45, 6 h ≈ 20–73…). Para as ~60 skills principais mais jogadas, o gerador
  junta por **etapa**: suportes ligados (`sup`), buffs de espírito (`esp`), ascendências (`asc`), nós de ascendência/
  keystones (`nos`), únicos (`uni`), armas, e quartis de **vida/ES/pool/EHP/DPS** (`st`) dos personagens na faixa de
  nível da etapa. API usada: `poe.ninja/poe2/api/builds/<versão>/search?overview=…&type=exp&skills=…&timemachine=…`
  (protobuf; decodificado sem schema) + `…/builds/dictionary/<hash>` (formato "NDIC": cabeçalho de 44 bytes, (K−1)
  pares u32, N comprimentos u8, strings). Baixa com **curl** (o Python-urllib leva 403), 1 pedido/s — ~1 h para 60
  skills. Skill sem referência → o diagnóstico usa só as regras do jogo (e avisa).
- **Combinações reais (`kb/combos.js` = `KB_COMBOS`, `gerar_ref.py --so-combos`, ~2 min):** para cada ascendência,
  quantos jogadores usam cada **modo de arma** (`"Bow / Quiver"`, `"Mace / Shield"`… — 45 modos no poe.ninja) e cada
  **skill principal**. Levantamento de out/2026 (Forbidden Rites, 124 mil personagens): arma × ascendência = 1.035
  possíveis → 699 com ≥1 jogador → **179 viáveis** (≥20 jogadores e ≥1% da ascendência); skill principal × ascendência =
  4.623 possíveis → 3.302 com ≥1 → **538 viáveis** (≥20 e ≥2%). Usado em: "Montar do zero" (skills/ascendências
  ordenadas pelo uso real, com "N jogadores"/"X% usam") e no diagnóstico (alerta de **combinação rara**: <20
  jogadores e <1% da ascendência; `Diag.uso()`, `Diag.modoArma()` converte `b.arma`/`b.offhand` para o nome do ninja).
- **Ranking/nota das skills (`#/ranking`, nov/2026):** nota **objetiva** pela posição no uso real (`KB_COMBOS.pop`):
  **endgame** = % dos personagens do topo da liga com a skill como principal (dim `skills`, foto atual); **campanha** =
  % dos personagens com 3 h de liga (níveis ~1–45) que têm a gema equipada (dim `allskills` — no começo muita gente
  ainda não tem skill principal calculada). Cortes: **S** 1º–8º · **A** 9º–25º · **B** 26º–60º · **C** 61º–110º · **D** resto
  (`Diag.ranking(modo)`, `Diag.tierDe(skill, modo)`, `Diag.CORTES`). A tela explica que é popularidade entre quem está
  indo bem (não opinião, mas não mede tudo). O selo `metaSelo()` (listas de skill do "Montar do zero" e seletores) mostra
  "S · #2" com esse dado; sem dado cai no meta curado (`meta.js`). O detalhe de uma skill (`folhaRank`) mostra notas,
  DPS típico (se houver em `ref.js`) e as ascendências que mais usam a skill.
- **Árvore passiva (`arvore.js`, canvas):** dados e artes da **exportação OFICIAL da GGG**
  (`github.com/grindinggear/poe2-skilltree-export`: posições, ligações retas/arcos, sprites `skills*.webp`/`frame.webp`,
  retratos `background-<classe>.webp`). Um dedo arrasta, pinça dá zoom, duplo toque aproxima, toque abre o nó.
  Modos **Árvore** e **Ascendência** (arte da ascendência ao fundo). Estados: dourado cheio = pontos até o nível
  atual; dourado claro = próximos; ciano = fixado ("quero"); vermelho = evitar. Números = ordem dos marcos
  (notável/keystone/joia). Nomes dos notáveis aparecem com zoom.
- **Caminho sugerido (`caminho.js`, a "matemática"):** (1) **perfil** da build → peso por categoria de stat
  (elemento/tipo da skill, ataque/feitiço/minion, arma, crítico, defesa da classe e o controle **Dano ↔ Defesa** =
  `b.prioridade`); (2) **valor de cada nó** = Σ linhas: peso × relevância dos qualificadores ("with Bows", "Spell",
  "Fire"… — elementos são *case-sensitive* para "fire" verbo não virar Fogo) × magnitude ÷ **mediana da categoria na
  árvore** (medido nos dados); condicional ×0,7, contra tipo de monstro ×0,15, "more" ×2,5, "reduced/less" negativo;
  keystones só por regra explícita (`KEYSTONE`); (3) **Steiner com prêmios e orçamento**: guloso por ganho/custo^0,85
  com Dijkstra multi-origem + troca de galhos fracos enquanto o total melhora; a **ordem de subir de nível** é refeita
  com ganho/custo^1,15 (o que rende mais por ponto primeiro). Pontos: `pontosNoNivel` = (nível−1) + quests (24 até o
  nível 65, proporcional antes). Ascendência: mesmo cálculo no subgrafo (8 pontos; 2 por provação ≈ níveis 20/40/55/70).
  `b.planoFixos`/`planoEvitar`/`ascFixos`/`ascEvitar` (tocar no nó → "Quero este"/"Evitar") e `b.nosAtuais`
  (árvore vinda do código PoB; só conta o que está ligado ao início da classe). O plano fica em `b.plano`
  (`{h, ordem, passos:[{a,de,ate}], pontos, atuais, asc:{ordem,passos}, ascIds}`) e só recalcula quando o hash das
  entradas muda (`hashPlano`, `VERSAO_CAMINHO` no `app.js` — subir se mudar a lógica). Abyssal Lich = desenho da
  Lich com nós trocados (`asc.ov`). Oracle tem nós extras na árvore principal (`n.u = "Druid1"`).
- **Ler da foto (`foto.js`):** OCR **no celular** com Tesseract.js 5.1.1 (jsDelivr, carregado só quando usado; a CSP
  libera `cdn.jsdelivr.net` + `wasm-unsafe-eval` + `worker-src blob:`). Preparação da imagem: cinza → **subtrai o fundo
  local** (média numa janela de ~1,5% da largura, imagem integral) → texto preto no branco; sem isso o degradê do
  fundo do jogo apaga o texto. Casamento por semelhança (Levenshtein, por palavra-inicial) com skills, suportes,
  classes, ascendências e únicos; números da tela de personagem por regex (vida, ES, mana, espírito, armadura,
  evasão, resistências, bloqueio). Suportes lidos vão para a última skill lida; **"Level N"** vira nível da gema
  (até 21, perto de uma skill) ou do personagem (junto da classe/ascendência). O OCR troca o "I" dos tiers de suporte por
  `] | ! 1 l` — `variantes()` testa versões corrigidas da linha e fica com a que casa mais nomes. Testado com print sintético nítido e
  borrado/torto/JPEG: leu tudo (só confunde às vezes "II" com "I"). Funciona com o jogo em **inglês**.
- **Gemas:** ícones de todas as gemas em `img/gem/*.webp` (RePoE, 64px) + `kb/gemas.js` (`KB_GEMAS[nome] =
  [arquivo, [suportes recomendados pelo PRÓPRIO JOGO]]` — o `rankSup` do motor dá +1,5 a eles; selo "jogo" na UI).
- **Exportar para o jogo — Build Planner do PoE2** (`buildplanner.js`, menu ⋯ → "Levar para o jogo"): `.build` (JSON)
  do formato oficial da GGG (v1 experimental), igual ao exportador do PoB2: `ascendancy` = id interno (`Ranger1`,
  `Witch3b`…), `passives` = `stringId` de **todos os nós do plano** (`b.nosIds` → `kb/nos.js`, carregado só na
  exportação), `skills`/`support_skills` = `gameId` (`gid`), `inventory_slots` com `unique_name`. Markup `<gold>{…}`.
  O usuário envia/assina no **pathofexile2.com**. ⚠️ Funcionamento no PS5 ainda não confirmado pelo Diogo.
- **Importar código do PoB2 (`pob.js`):** base64url → zlib (`DecompressionStream`) → XML `<PathOfBuilding2>` → build;
  a árvore do código vira `b.nosAtuais` (o caminho continua dali) e os nós de ascendência viram `ascFixos`.
- **APIs pesquisadas (out/2026):** GGG `api.pathofexile.com` exige OAuth e **não aceita apps novos**; poe.ninja tem
  JSON; RePoE PoE2 (`repoe-fork.github.io/poe2/`: JSON + imagens convertidas em `Art/…webp`); poe2db (HTML);
  **poe2wiki recusa servidores na nuvem** (403; no celular abre — o app só linka). O antigo leitor `wiki.js` foi
  removido (nunca foi ligado; está no histórico do git). Rede do ambiente do Claude em **Full** desde out/2026.
- **Motor de análise (`motor.js`, sem interface):** mesmas regras da versão anterior — compatibilidade de suportes
  portada do PoB2 (`compativel()` em RPN como `calcLib.doesTypeExpressionMatch`), `analisar(b)` →
  `{achados, notas, rotulos, vetores, arquetipo, geral}`, `recomendarSuportes`, `rankAscPorSkill`,
  `rankSkillsPorAsc`, `aleatoria`, `montar`… Os achados `erro`/`alerta` entram no diagnóstico (a antiga aba
  **Análise** foi removida — o diagnóstico substitui). Os nomes de
  keystones/notáveis/nós de ascendência que o motor usa saem do plano (`Caminho.nomesDoPlano`).
- **Biblioteca (`poe2-builds/kb/`)** — ⚠️ não confundir:
  - **GERADA** (não editar à mão): `jogo.js`, `arvore.js`, `unicos.js`, `nos.js` (do **Path of Building 2**, via
    `gerar_kb.py` — nada do PoB2 é executado) e `tree.js` (`KB_TREE`: nós `{i,x,y,t,n,s,f,g,a,u,p…}`, ligações
    `lig` `[a,b]`/`[a,b,cx,cy]`, quadros dos sprites `q`/`qo`/`mold`, classes/ascendências com centro/raio) +
    `gemas.js` + `runas.js` (`KB_RUNAS`: runas/soul cores de resistência e vida com nível; charms e contra o que
    ativam) (via `gerar_assets.py`, da exportação da GGG + RePoE) + `ref.js` (`KB_REF`, poe.ninja, via `gerar_ref.py`).
    Imagens geradas: `img/tree/`, `img/asc/`, `img/gem/`.
  - **CURADA** (editar à mão, PT-BR): `conceitos.js` (resumo/afinidades das ascendências, vetores, camadas…) e
    `meta.js` (retrato do meta com tier/fontes; dá o selo "Meta S/A").
- **🔄 Atualizar a cada patch (~4 meses; próximo: 1.0 em 11/12/2026 com o Duelist):** (1) PoB2:
  `git clone --depth 1 https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2.git <scratch>/pob2` →
  `python3 -I poe2-builds-src/gerar_kb.py <scratch>/pob2`; (2) árvore/artes/ícones:
  `GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1 https://github.com/grindinggear/poe2-skilltree-export <scratch>/ggg` →
  `python3 -I poe2-builds-src/gerar_assets.py <scratch>/ggg <scratch>/repoe-cache` (baixa os ícones do RePoE, ~3 min);
  (3) **referências** `python3 -I poe2-builds-src/gerar_ref.py --skills 60` (~1 h; pega a liga de desafio mais nova
  do poe.ninja — **rodar de novo uns dias depois de cada liga começar**, quando as fotos de 3 h/6 h/1 dia já existem);
  (4) revisar `conceitos.js`/`meta.js`; (5) conferir o diagnóstico de 3–4 builds e se a classe nova (Duelist) aparece;
  (6) **subir `CACHE` no `sw.js`** (e `IMG` se alguma imagem mudou). Detalhes em `poe2-builds-src/README.md`. Agente:
  `.claude/agents/poe2-builds.md`. ⚠️ Rodar o Lua do PoB2 é bloqueado no ambiente do Claude (por isso o parser próprio).
- **Sincronização:** Realtime Database via REST (Receita 1), nó **`planos/poe2-builds-dt2026`**: **uma chave por
  build** (`builds/<id>`, inclui `plano`) + lápides `apagadas/<id>` + `_at`. Ao abrir: puxa e mescla por `atualizado`;
  offline vai pro outbox (`forja:outbox`). localStorage = `forja:builds`.
- **Edição/teste:** ao mexer em QUALQUER arquivo do app ou da `kb/`, **subir `CACHE` no `sw.js`** (`"poe2-builds-vN"`;
  v4 = Exile Compass, v5 = diagnóstico, v6 = ranking). O SW pré-carrega app + kb + sprites da árvore; retratos e ícones de gema (`img/asc`,
  `img/gem`) vão para o cache `IMG` (`poe2-builds-img-vN`, hoje v2) na 1ª vez que aparecem — **ao trocar uma imagem, subir `IMG`**,
  senão o celular segue com a antiga. ⚠️ A exportação da GGG repete a arte do **Warrior** no lugar da **Warbringer**:
  `gerar_assets.py --pob2 <pob2>` detecta retrato igual ao da classe base e refaz a partir da textura
  `ascendancy-background_1500_1500_BC7.dds.zst` do PoB2 (texture array BC7 + zstd; índice do `ddsCoords` começa em 1;
  precisa do módulo Python `zstandard`). Testes com Playwright **bloqueando o
  Firebase** (`route(/firebaseio/, abort)`) para não sujar os dados reais; OCR testado com print sintético gerado no
  Chromium (o navegador de teste precisa do proxy do ambiente para baixar o Tesseract).

## App 9 — 🍽️ Nossa Mesa (Di & Tati) — *pratos e lugares do casal*
- **URL:** https://diogoribeir.github.io/app/culinaria/
- **Pasta:** `culinaria/` — HTML/CSS/JS puro, PWA (manifest + `sw.js` rede-primeiro). `leitor.js` = leitor de prints
  (OCR, sem interface) · `app.js` = telas + sincronização.
- **v2 (dez/2026) — 2º conceito, respeitar:** o Diogo pediu *"refazer, mudar todo o conceito, deixar mais moderno e
  organizado, pode copiar de algum que funcione muito bem"* e *"tirar foto ou enviar anexo com todas as informações do
  restaurante, valor do prato, o prato, tempo aproximado — tudo mapeado"*. O app agora gira em torno do **PRINT**: manda o
  print do iFood (ou de qualquer app, ou uma foto) e ele anota restaurante, prato, preço, porção, descrição, tempo de
  entrega, taxa, nota do app e recorta a foto do prato. Padrões copiados: página do prato/loja do **iFood** (foto grande +
  cartão por cima), ranking numerado do **Beli**, botão central **＋** (Instagram/Vivino), **Salvos** (Instagram/Google
  Maps), painel de baixo para todo detalhe/edição. A v1 (só restaurantes, terracota, "Quero ir") está no histórico do git.
- **Abas:** 🏆 **Ranking** (abas sublinhadas **Lugares · Pratos**, sem contagem, + segmentado **Casal · Di · Tati**,
  lembrados no aparelho; com ≥ 4 itens aparecem busca e **Filtros** — dentro do painel ficam os atalhos **Delivery · No
  local · Até 30 min** (`tempoMax` ≤ 30), cozinha, reserva e ordem; o contador do botão conta todos; empate = mesma
  posição; "Sem nota" embaixo; cada linha = nome · cozinha/bairro · aviso curto ("só sabor"/"sem preço") · Di x · Tati y ·
  "N vezes" só a partir de 2) · 🔖 **Salvos** (seção **Pratos** = grade com foto dos marcados "Quero provar"; seção
  **Lugares** = lista dos lugares anotados sem nenhum registro, com etiqueta Reserva) · **＋** (Adicionar: 📷 **Ler print
  ou foto** · Registrar à mão · Anotar um lugar) · 📖 **Diário** (pedidos e visitas por mês, gasto; a linha de total geral
  só aparece com mais de um mês) · ⚙ **Ajustes**.
- **Vocabulário na tela:** **pedido** (delivery) · **visita** (no local) · **registro** (sem tipo, v1) — títulos "Novo
  pedido / Nova visita / Registrar", "Editar pedido…", "Excluir pedido", toast "Pedido excluído", seção **Histórico** na
  página do lugar. "Experiência" ficou só no código e nos dados (`visitas`) — o crítico visual apontou a palavra como
  jargão (dez/2026).
- **Leitor (`leitor.js`, `window.Leitor`):** OCR **no celular** com Tesseract.js 5.1.1 (jsDelivr, modelo `por`; ~5 MB só na
  1ª leitura, depois fica no cache; nada sai do aparelho — CSP libera `cdn.jsdelivr.net`, `wasm-unsafe-eval`,
  `worker-src blob:`). Baixa só quando a pessoa toca em "Ler print" (não ao abrir o ＋). Preparo (`preparar`): reconhece
  print × foto e fundo claro/escuro, acha a **faixa da foto** e as **"pílulas"** de texto sobre ela, **apaga a foto antes do
  OCR** (senão vira lixo), inverte print escuro e recorta a foto 4:3 (560×420 JPEG ~40 KB). Interpretação (`interpretar`):
  linha de info (★ nota (avaliações) · tempo · taxa/Grátis) → **restaurante = linha acima** (palavras de logo saem pela
  saturação e altura); tipos **prato** (título = linhas maiores, preço, descrição, porção "aprox. 750 g", "serve N"),
  **pedido** (itens "2x Nome R$", taxa, desconto, total, data; preço da linha ÷ qtd = unitário), **loja/lista** (pratos com
  preço → marcar para Salvos) e **foto** (sem texto: fica a foto, o resto à mão). Corrige vícios do OCR (`2009g*`→`200g*`,
  `aprox./50g`→`750g`). Testado no print real que ele mandou (Parmegiana e Trattoria Parmê: tudo certo) e em prints
  sintéticos escuro/pedido. A tela **"Prato lido / Pedido lido"** sempre deixa conferir e corrigir e mostra o texto lido;
  dali: **🔖 Quero provar** (vai pra Salvos e abre a página do prato) ou **Pedimos!** (abre o registro já preenchido).
- **Formulário do pedido/visita:** tipo **Delivery · No local** em segmentado (escolhe, não desmarca); restaurante, data,
  quem foi, pratos, taxa e gasto ficam num **bloco recolhível** (`details#vResumo`, resumo "restaurante · data · N pratos ·
  R$ total" que acompanha o que é digitado) — **fechado** quando o print/prato já trouxe restaurante e pratos (e ao editar
  registro com pratos), aberto no "Registrar à mão"; validação abre o bloco (`abrirResumo`); o estado fica em
  `F.resumoAberto` (evento `toggle` escutado na captura). Depois vêm as notas, "Como foi" e, ao editar, **Excluir** no fim
  (não é ícone no topo).
- **Compartilhar (Android):** com o app instalado, "Compartilhar → Nossa Mesa" no iFood/galeria abre o app já lendo
  (`share_target` no manifesto → POST `./compartilhar` → o SW guarda a imagem no cache `culinaria-share` e abre
  `./?compartilhado=1` → `lerCompartilhado()`). Só Chrome/Android com o app instalado; no iPhone é o botão "Ler print".
- **Régua (pedido dele, dez/2026):** cada pessoa dá **0 a 5** em **Sabor — por prato**, **Preço** (custo-benefício: 5 = vale
  cada real) e **Serviço** (no delivery o rótulo vira **"Entrega"**) da experiência; pesos padrão **5 · 3 · 2** (50 · 30 ·
  20%: *"o sabor vale mais, preço, serviço"*), ajustáveis em Ajustes (− / +, a tela mostra só o %). Sabor da experiência =
  média dos pratos dela; nota do **lugar** = média ponderada (`notaPonderada`) juntando as experiências (`resumoPessoa`:
  média simples ou **"Recentes pesam mais"** = cada experiência mais antiga vale 70%, `DECAIMENTO`); nota do **prato** = o
  sabor dele (`saborPrato`). **Casal = média dos dois** (só um deu nota → vale a dele/dela, com aviso). Critério sem nota fica
  fora e os pesos se renormalizam; o card avisa "sem serviço"/"sem preço". Calibrar: ao escolher uma nota aparece
  *"Também 4: X, Y"* (lugares — ou pratos, no sabor — em que a mesma pessoa deu a mesma nota) e *"Última vez aqui: …"*.
  "Este celular é de" (Ajustes, `culinaria:eu` = `di` | `tati` | `ambos`): o bloco de notas de quem usa o celular vem
  aberto e o do outro fechado; **"Os dois"** (`ambos`) abre os dois. A pergunta "Quem está dando nota neste celular?" no
  formulário (Di · Tati · Os dois) só aparece enquanto ninguém escolheu (`euSalvo() === null`).
- **Dados** (nó `planos/culinaria-dt2026`, **compatível com a v1** — nada foi migrado na nuvem):
  `restaurantes/<id>` (nome, cozinha, bairro, `reserva` + `comoReservar`, `link` só http/https, obs,
  **`delivery{tempoMin, tempoMax, taxa (0 = grátis), notaApp, avaliacoes, em}`**, `fotoId`) · **`pratos/<id>`** (rid, nome,
  preco, desc, porcao, serve, fotoId, `quero`; mesmo nome no mesmo lugar = mesmo prato) · `visitas/<id>` = **experiência**
  (rid, data, **`tipo` delivery|local** (ausente = v1), `quem{di,tati}`, **`itens/<pid>{nome, preco, qtd}`**, taxa, tempo, gasto
  (sem gasto digitado = Σ pratos + taxa, a conta aparece no formulário), obs, `notas/<pessoa>{preco, servico,
  pratos{<pid>: 0–5}}`) · `config` (pesos, nomes, recentes). **`notas/<p>.sabor` = sabor único da v1** (experiência sem
  prato): continua valendo; ao pôr o 1º prato nessa experiência o sabor passa para o prato (`migrarSaborUnico`). Prato
  pedido sai do "quero".
- **Fotos:** nó **irmão `planos/culinaria-dt2026-fotos/<id>` = `{d: dataURL, em}`** — fora do nó principal de propósito: o
  sync baixa o nó inteiro a cada mudança e as fotos pesariam. Baixadas só quando aparecem (`<img data-foto>` sobre o emoji
  da cozinha, `hidratarFotos`), guardadas no Cache API **`culinaria-fotos`** (abre offline) com fila de envio
  `culinaria:fotosOut`. Foto trocada vira id novo (a velha fica órfã na nuvem — inofensivo). Exportar não leva fotos.
- **Sincronização:** Realtime Database via REST (Receita 1) — sem login, a Tati usa pelo mesmo link. **Uma chave por
  restaurante, prato e experiência**; editar grava só o que mudou com **PATCH multi-caminho** (`notas/di` separado de
  `notas/tati`), então os dois dão nota na mesma experiência ao mesmo tempo sem um apagar o do outro (testado). Toda edição
  passa por `mutate(ops)` → aplica local + **outbox** (`culinaria:outbox`, ordem preservada) + `flush()`; `pull()` baixa o
  nó e reaplica o que ainda está na fila; carimbo `_at` (compara com `!==`, não `>`); polling a cada 8 s + ao voltar pro app
  + evento `online`. Desfazer (15 s) ao excluir pedido/visita, prato ou restaurante. Backup exportar/importar `.json` em Ajustes.
- **Visual (v2):** fundo branco/pedra neutra, **foto do prato em destaque**, preto = ação principal, **tomate `#D9431E` só no
  botão ＋** (e `--brand-text` em links), notas coloridas por faixa como única informação em cor (`t1` sólido ≥ 4,5).
  Cards: claro = sombra, escuro = borda. **Preto só no Salvar e nas notas escolhidas** ("quem foi" marcado = contorno +
  ✓). Cantos só **12 e 16px** (painel 24). Avisos/Desfazer 28px acima da barra (o ＋ sobe 16px sobre ela). Textos de
  leitura em 16px. Tema Automático · Claro · Escuro (Ajustes + botão no topo, `culinaria:tema`,
  resolvido no `<head>` antes de pintar). **Contraste medido**: todo texto ≥ 4,5:1 nos dois temas, alvos ≥ 44px, sem rolagem
  lateral em 390/360px (o teste audita os elementos renderizados — manter ao mexer em cor). Ícones em `culinaria/icons/`
  (prato + garfo e faca brancos no tomate), gerados via Chromium headless.
- **Edição:** direto nos arquivos da pasta. **Subir `CACHE` no `sw.js`** (`"culinaria-vN"`; v4 = v2 do app) ao mexer em
  qualquer arquivo — é o sinal de versão nova pro app aberto no celular. O `activate` apaga caches velhos **menos**
  `culinaria-fotos` e `culinaria-share` (lista `FICAM`). O SW não intercepta `.json` (dados nunca vêm do cache).
  **Atualização:** o SW busca tudo com `cache: "no-cache"` (o Pages manda `max-age=600`) e o `install` com `cache:
  "reload"`; ao voltar pro app (`visibilitychange`) o app chama `reg.update()` e, quando o SW novo assume
  (`controllerchange`), recarrega — na hora se nada estiver aberto, senão quando o painel fechar e o "Desfazer" sumir
  (`versaoNova`/`recarregarSePuder`). A troca de SW que o navegador faz ao ABRIR o app não recarrega (`procurando`).
- **Testes (dez/2026):** Firebase **simulado em memória** (`route(/firebaseio/)` com GET/PUT/PATCH/DELETE, inclusive o nó de
  fotos), dois contextos (Di e Tati) ao mesmo tempo, os dados reais do casal como legado, OCR com o print real (o Chromium
  precisa do proxy do ambiente para baixar o Tesseract: `proxy:{server, bypass:'localhost,127.0.0.1'}`), auditoria de
  contraste/alvos/rolagem em todas as telas nos dois temas. SW/compartilhar/offline/versão nova: servidor com `max-age=600`
  e **sem `route()`** (o route desliga o cache HTTP e atrapalha o SW) — o Firebase falso fica na mesma origem, trocando
  `SYNC_URL` **e `FOTOS_URL`** só na cópia servida. ⚠️ `page.waitForFunction(async () => …)` **não espera a promessa**
  (a promessa já conta como "verdadeira") — para esperar o SW/caches, repetir `page.evaluate(async …)` num laço.
- **Agentes de design:** `.claude/agents/design-mobile.md` (desenha e implementa: layout e experiência no celular,
  claro/escuro legíveis, checklist com screenshots) e `.claude/agents/critico-visual.md` (só critica, não edita:
  cores e layout pelas lentes bonito · eficiente · intuitivo · moderno, com o porquê e a correção exata de cada
  item) — usar ao criar/redesenhar telas deste e dos outros apps.

## App 10 — 🧾 Contas da Mãe (Diogo, Aline e Henrique) — *despesas da mãe*
- **URL:** https://diogoribeir.github.io/app/contas-mae/
- **Pasta:** `contas-mae/` — HTML/CSS/JS puro, PWA (manifest + `sw.js` rede-primeiro com `cache: "no-cache"`).
  **App independente** (não tem nada a ver com o Nossa Mesa — só reaproveita o padrão de sync/outbox). Usado pelos
  três irmãos (Diogo = `di`, Aline = `li`, Henrique = `hen`) pelo mesmo link, sem login.
- **O que o app é (v3, dez/2026 — 3ª tentativa, respeitar):** UMA tela que responde **"de quem é a vez de pagar, o quê e
  quanto"** no mês. A v1 (um card por irmão empilhado, com total por irmão) foi *"terrível… os irmãos podiam ser colunas!!
  o total mês por irmão não faz sentido, tire o total"*; a v2 (grade contas × irmãos + abas Mês/Divisão/Contas + divisão do
  ano e acerto) foi *"terrível!! Tudo!! O propósito, as abas, muita informação, muito total desnecessário!! Refazer tudo do
  zero… eu preciso que os irmãos e eu acompanhe no mesmo [lugar] de quem é a vez de pagar!!! E o que pagar, quanto… as
  coisas mensais têm que mostrar de forma mais eficiente… está tudo horroroso, complexo"*. ⚠️ **Não voltar com:** abas,
  total por irmão, divisão do ano/acerto ("quem deve a quem"), barra de progresso, "cada um ÷ 3", "este celular é de".
- **Tela do mês (a única):** cabeçalho = rótulo "CONTAS DA MÃE" + engrenagem (→ "Contas e ajustes"), **mês ‹ ›** (deslizar
  o dedo no quadro também troca) e **UM total**, "R$ X no mês" (*"tem que ter quanto estamos gastando"*; o boleto dividido
  conta uma vez). Abaixo, **quadro estilo kanban com 3 colunas fixas Diogo · Aline · Henrique** (mesma ordem em todo
  celular): cada conta é um **cartão na coluna de quem paga** = nome · valor (sem "R$") · linha curta · **círculo de check**
  (toque no círculo = pago/transferido; toque no cartão = painel). Linha curta: **"↻ vez"** no **rodízio** (o Prevent
  cai na coluna de quem é a vez, **sempre como 1º cartão da coluna** — a resposta "de quem é a vez" não muda de lugar
  de mês pra mês — com borda e texto **na cor da pessoa**, `--vc` por coluna `.lane-<p>`), **"boleto 1/9"** no boleto
  dividido, **"→ Diogo"** no repasse, "anual", **"sem valor"** (valor `null`, mostra "—", em cinza). **Estados do
  cartão:** a pagar = branco com sombra (cartão "elevado", sem borda); **pago = apagado** (sem fundo, contorno, texto
  cinza, ✓ verde — padrão dos apps de tarefa: o que falta salta mais que o feito); vez = contorno na cor da pessoa. Verde
  só no ✓. Coluna vazia = "Nada este mês"; mês sem conta = "Nada pra pagar em <mês>" + atalho pro próximo mês com conta.
  Abre no mês atual se tiver conta, senão no próximo que tiver (`mesInicial` — em dez/2026 abre em jan/2027). Sem emoji
  no quadro (o nome tem de caber em 360px); nome em peso normal e **o valor é o número dominante**. Sem selo "este mês"
  (o título já diz o mês). `cardsDoMes(ym)` monta `{por: {di, li, hen}, total}`; cada cartão tem chave própria de check
  (`c-hosp`, `c-hosp:li`…).
- **Contas divididas AGRUPADAS (dez/2026, pedido do Diogo):** *"o Hospital 5.000 não coloque, eu pago o mesmo que meus
  irmãos; como eu pago, pode deixar tudo agregado para mim"* e *"luz, alimentação, internet deveriam ser total e dividir
  por 3"*. Luz 140, Internet 100, Alimentação 967 e Hospital 5.000,07 são **o total** e têm `div: true` (migração única
  `migrarDiv3`, marcador `config/migDiv3`). No quadro, quem paga os boletos vê **um cartão "Contas ÷ 3"** com a parte dele
  (soma das partes, ex.: 2.069,02 em jan/27) e cada um dos outros vê **"Para Diogo"** com o mesmo valor a transferir —
  **ninguém vê 5.000** no quadro. Chaves: `g:<quem paga>` e `g:<quem paga>:<p>`; o check marca/desmarca todas as contas do
  grupo (`pago` ou `rep/<p>` de cada uma). Painel do grupo (`sheetGrupo`): cada conta com "total ÷ 3 = parte" (toque abre a
  conta para "Ajustar só este mês", ex.: luz que veio diferente) e quem já transferiu. Os cartões por conta (boleto/repasse)
  ficam em `soltos` (só para o painel de cada conta). **A divisão de Luz, Internet e Alimentação só começa em set/2027**
  (dez/2026: *"luz, internet e alimentação passa a contar pra eles em set 27"*): campo **`divIni: "2027-09"`** — antes desse
  mês a conta não é dividida e aparece como cartão normal na coluna do Diogo (jan–ago/27: Diogo vê Luz 140, Internet 100,
  Alimentação 967 e "Hospital ÷ 3"; Aline e Henrique veem "Para Diogo · 1.666,69 · Hospital"; set/27 = "4 contas ÷ 3").
  Migração única `migrarDivSet27` (marcador `config/migDivSet27`); no editor, "Dividir a partir de" (mês) aparece com ÷ 3.
  O total do mês = gasto da mãe + o Pilates dos dois (8.021,55 em jan/27).
  **Pilates — VALOR INTEIRO, SEM DIVIDIR** (dez/2026, depois de 2 erros meus — 74 ÷ 3 = 24,67 e depois 225 ÷ 3 = 75 —
  o Diogo: *"falei mil vezes que tenho que pagar integralmente 74 reais pra Aline, eu e Henrique; por que continua
  dividindo?"*): **Diogo e Henrique transferem, CADA UM, R$ 74 inteiros para a Aline** todo mês. Conta com **`cada:
  true`** (não `div`): `valor` = o que cada um dos outros dois transfere a quem recebe (`resp`); quem recebe **não tem
  cartão** dessa conta; os outros veem **"Para Aline · 74 · Pilates"**; no total entra `valor × 2`. No editor de conta,
  "E os outros dois?" = **Nada · ÷ 3 · Valor inteiro**. Migração única `migrarPilatesCada` (tira `div`, põe `cada`,
  valor 74; marcador `config/migPilatesCada`). ⚠️ Nunca mostrar "÷ 3" no Pilates. Os grupos aparecem na ordem dos pagadores
  (Diogo antes de Aline). Grupo de uma conta só usa o nome da conta.
- **Painel do cartão (`sheetCard`, painel de baixo; o voltar do celular fecha):** mês (+ "parcela n de N"), nome, valor
  grande, quem paga ("É a vez de X" / "X paga o boleto" / "X transfere para Y" / "X paga todo mês"), **"Vez de pagar"**
  (rodízio: mês anterior + 4 próximos, com "✓ pago"), a conta do boleto em uma linha ("R$ 1.666,69 para cada um ·
  5.000,07 ÷ 3" + quem "ainda não transferiu"; no repasse, "Boleto de R$ 5.000,07 ÷ 3"), **um botão principal** (Marcar
  como pago / boleto como pago / como transferido ↔ desmarcar), **"Ajustar só este mês"** recolhível (valor, quem paga,
  observação) e os links "Editar a conta" / "Fechar". **Arrastar o painel pra baixo fecha** (`arrastarPainel`: > 80px;
  só com o painel no topo e fora de campo de texto; no **editor de conta só pelo alto** do painel — 72px —, para um gesto
  sem querer não jogar fora o que foi digitado). Com painel aberto, `html.com-painel` tira o "puxar pra atualizar".
- **Contas e ajustes (engrenagem, `viewAjustes`):** lista das contas (toque = editor `sheetConta`: nome, valor, quem paga —
  Diogo/Aline/Henrique/Revezando + "Começa com" —, dividir por 3, repete todo mês/todo ano + mês, começa/termina; Excluir
  com Desfazer) + **Nova conta**, nomes, aparência (Automático · Claro · Escuro) e backup exportar/importar.
- **Cores:** neutros, preto = ação principal, verde só para o ✓ de "pago", verde-água (`--acc`) só para links, **Diogo
  azul · Aline magenta · Henrique laranja** (avatares e a "vez"). Revisão do `critico-visual` (dez/2026) aplicada: a
  "vez" em verde-água se confundia com o verde do pago, e o âmbar do "sem valor" era quase o laranja do Henrique. ⚠️ O seletor do tema escuro é **`html[data-tema="escuro"]`** — com
  `[data-tema="escuro"]` solto, o botão "Escuro" dos Ajustes (que tem `data-tema="escuro"`) pegava as cores do tema escuro.
- **Modelo:** conta = `{nome, emoji, valor (null = "sem valor", fica fora do total), freq mensal|anual, mes (anual),
  resp di|li|hen|rodizio, ciclo (rodízio, a partir de ini, 1 mês ou 1 ano cada), div (÷3), divIni (mês em que a divisão começa), cada (os outros dois pagam o valor inteiro a quem recebe), ini, fim}`.
  **Conta dividida (`div`)**: `resp` paga o boleto inteiro e os outros dois repassam 1/3 — no quadro, o boleto inteiro
  fica na coluna de quem paga e cada um dos outros ganha um cartão de repasse ("→ Diogo"), cada um com seu check
  (`meses/<ym>/<id>/pago` e `.../rep/<p>`). Ajuste de um mês só (painel do cartão): `valor`, `resp`, `obs`.
- **Dados iniciais (dez/2026, do Diogo):** Diogo: Luz 140, Internet 100, Alimentação 967; **Hospital** = boleto
  5.000,07 (3 × 1.666,69 — "o valor já é a parcela que cada um paga; eles transferem pra mim que pago o total"),
  dividida, jan/27–set/27; **Prevent Senior** 1.666,48 em rodízio Di→Li→Hen a partir de jan/27; Aline recebe o Pilates (74 inteiros de Diogo e de Henrique) e paga o
  **Cemitério** anual (sem valor e mês = janeiro, a confirmar). Tudo começa em jan/2027.
- **Sincronização:** RTDB REST, nó **`planos/contas-mae-k7q2x9`**; uma chave por conta e por conta-mês, toda edição
  por `mutate(ops)` → local + outbox (`contasmae:outbox`) + `flush()`; `_at` + polling 10s + ao voltar. Nuvem vazia →
  semeia `SEED` + `config` (`semearNuvem`).
- **Acabamento v8 (dez/2026, crítica do `critico-visual` aplicada):** o **total do mês é o número grande** do topo (o mês
  ficou pequeno); cabeçalho das colunas com avatar ao lado do nome; valor do cartão maior que o anel do check; cartões de
  transferência com o **"Para <nome>" na cor de quem recebe** (`.cd.para-<p>`), para não parecerem conta; o cartão de quem
  paga as divididas diz **"4 contas ÷ 3 · cada um"** (mesmo "4 contas" do "Para Diogo"); painel do grupo: "por pessoa",
  "Diogo paga as 4 contas", bloco "Conta por conta"; pago com contorno visível.
- **Edição:** subir `CACHE` no `sw.js` (`"contas-mae-vN"`; v9 = divisão de luz/internet/alimentação a partir de set/27) ao mexer em qualquer arquivo.

## Firebase — projeto `apps-4b887` (tudo num projeto só)
- **Console:** https://console.firebase.google.com/project/apps-4b887
- **Config web** (pública por design — a segurança vem das regras/login):
  ```js
  apiKey: "AIzaSyBrnrJI6vY97YOiNBnWAs7_t1Okylk5EOY",
  authDomain: "apps-4b887.firebaseapp.com",
  databaseURL: "https://apps-4b887-default-rtdb.firebaseio.com",
  projectId: "apps-4b887",
  storageBucket: "apps-4b887.firebasestorage.app",
  messagingSenderId: "293435823400",
  appId: "1:293435823400:web:4c08cad7f5342c8b4a6c1d"
  ```
- **Firestore** (App 1): regras exigem login. **Authentication**: e-mail/senha ativado, 1 usuário do casal.
  Domínio autorizado: `diogoribeir.github.io`.
- **Realtime Database** (Apps 2 e 3): regras publicadas =
  `{ "rules": { "planos": { ".read": true, ".write": true }, ".read": false, ".write": false } }`
  (nó `planos` aberto — o código do plano funciona como senha; não guardar dados sensíveis).
- **Teste rápido do RTDB:** abrir https://apps-4b887-default-rtdb.firebaseio.com/planos/teste.json →
  `null` = funcionando · `Permission denied` = regras não publicadas.

---

## Convenções de trabalho (para o Claude)
- **Mobile first sempre**: os apps são usados no celular (≈390px). Nada de tabela larga (usar cards),
  nada de scroll horizontal, testar também **modo escuro**.
- **Testar antes de publicar**: rodar o app com servidor local + Playwright/Chromium headless
  (pré-instalado), checar erros de console e o fluxo principal; para o App 3, testar com a rede do
  Firebase bloqueada também (deve abrir com fallback local).
- **Publicação**: o Diogo prefere que o Claude **faça o merge e acompanhe o deploy** sozinho, avisando
  quando estiver no ar. Confirmar `conclusion: success` no workflow antes de dizer que subiu.
- **Paris:** só resta o `paris-planner` (o da Tati, React, conteúdo vem do artifact dela). O antigo
  `roteiro-paris` (o do Diogo) foi removido — não recriar sem o Diogo pedir.
- **Design de tela nova:** seguir o agente `.claude/agents/design-mobile.md` (padrões conhecidos, tela enxuta,
  contraste ≥ 4,5:1 medido em claro e escuro, alvos ≥ 44px, screenshots a 390px antes de entregar) e, antes de
  publicar uma mudança visual grande, pedir a crítica do `.claude/agents/critico-visual.md` (dez/2026: o Diogo pediu
  um agente pra *"criticar cores e layout pra deixar mais bonito, eficiente de usar, intuitivo, moderno"*). O crítico
  não edita: conferir cada item dele antes de aplicar (não aplicar no automático). Agente novo em `.claude/agents/`
  pode demorar a aparecer como tipo de subagente (dez/2026: o `critico-visual` apareceu minutos depois de criado, na mesma
  sessão); enquanto não aparece, rodar um agente genérico mandando seguir o arquivo.
- Commits em inglês; interface e conversa em **português (BR)**.
