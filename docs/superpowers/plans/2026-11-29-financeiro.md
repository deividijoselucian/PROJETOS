# Financeiro (contas a pagar e a receber) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sistema novo "Financeiro" no Painel Deconto: contas lançadas (a pagar e a receber, com parcelas, pagar/receber/cancelar, anexo), as que entram sozinhas do Controle, do DECONTO e do Estoque, contas vencendo (topo e cartão do Painel), fluxo de caixa do mês por empresa e Excel.

**Architecture:** Igual ao Estoque: nada é copiado. `painel/servidor/financeiro.js` (funções puras) junta as contas lançadas (`financeiro.contas`) com as automáticas calculadas na hora a partir de `operacao.km`, `operacao.manutencoes`, `frota.manutencoes`, `frota.abastecimentos` (só posto) e `estoque.movimentos` (compras), e monta o fluxo do mês. A rota `GET /financeiro/api/contas` devolve tudo; `POST /financeiro/api/receber/:id` grava `pago` na operação do Controle. Quando um desses sistemas grava, o servidor manda `{ "tipo": "financeiro" }` aos ouvintes do Financeiro e a página busca de novo.

**Tech Stack:** Node 18 sem pacotes (`painel/servidor`), HTML único (`financeiro/financeiro.html`, forma do `estoque/estoque.html`), `node:test`, Playwright (`PW_CANAL=chrome`).

**Spec:** `docs/superpowers/specs/2026-11-29-financeiro-design.md`

## Global Constraints
- Sistema: `{ id: 'financeiro', numero: 4, nome: 'Financeiro', pronto: true, pagina: 'financeiro.html', arquivos: true, extras: [], cor: '#8A5300', cols: ['contas'] }` (anexo PDF/foto = `arquivos: true`; o backup genérico já cobre).
- Conta lançada (registro em `contas`): `tipo` (`'pagar'|'receber'`), `descricao`, `empresa`, `categoria`, `pessoa` (fornecedor/cliente), `valor`, `vencimento`, `situacao` (`'aberta'|'paga'|'cancelada'`; "paga" vale para recebida), `pagoEm`, `valorPago`, `forma`, `obs`, `arquivo`, `grupo`, `parcela`, `parcelas`, `criadoEm`, `alteradoEm`.
- Categorias (lista, texto livre aceito): `Combustível, Manutenção, Peças, Salários, Impostos, Aluguel, Serviços, Outros`. Formas: `Pix, Boleto, Dinheiro, Cartão`.
- Empresa vazia = `'Sem empresa'`. Automáticas: empresa do caminhão (ou semirreboque) do DECONTO, campo `empresa`; Controle acha pelo mesmo id e, se não achar, pela placa.
- Automáticas (só leitura, link para a origem), id `auto:<sistema>:<col>:<id>`:
  - Controle `km` com `valor > 0` → **a receber**, vencimento = `data`; `pago === true` → paga em `recebidoEm` (ou `data`), senão aberta. Link `/operacao/#operacao`.
  - Controle e DECONTO `manutencoes` → **a pagar já paga** na `data`, valor = `valor` − peças `origem: 'estoque'` (qtd × preço): o dinheiro dessas peças saiu na compra do Estoque. Links `/operacao/#manutencao`, `/frota/#manutencao`.
  - DECONTO `abastecimentos` **sem** `tanqueId` → a pagar já paga (o tanque é pago na compra). Link `/frota/#abastecer`.
  - Estoque `movimentos` `tipo: 'entrada'` com `qtd × valorUnit > 0` → a pagar já paga, `'Sem empresa'`; categoria `Combustível` → `Combustível`, `EPI`/`Outros` → `Outros`, o resto → `Peças`. Link `/estoque/`.
- "A prazo": registro em `contas` com o **mesmo id** da automática (`auto:…`) e `origem: '<sistema>:<col>:<id>'`, `vencimento`, `situacao`, `pagoEm`, `valorPago`, `forma`. Só para as despesas; o valor continua vindo da origem. Origem apagada = registro ignorado.
- Prazo (só abertas): `vencida` (< hoje), `hoje`, `semana` (até hoje + 7), senão `''`. Hoje = data de Xanxerê.
- Fluxo do mês: paga conta em `pagoEm` com `valorPago` (realizado); aberta em `vencimento` com `valor` (previsto); cancelada não entra. Saldo acumulado do mês começa em 0 e soma realizado + previsto.
- Parcelas: N contas com o mesmo `grupo`; valor total ÷ N em centavos, o resto na 1ª; vencimento + 1 mês a cada uma, dia 31 cai no último dia do mês.
- Portas: `financeiro-servidor.test.js` usa `PORTA_TESTE_SRV + 4`; `financeiro-telas.test.js` usa `PORTA_TESTE + 4`.
- Arquivos que outros agentes mexem (`servidor.js`, `paginas.js`, `sistemas.js`, pacote, CI, `servidor.test.js`, `telas.test.js`): só blocos próprios e o mínimo. `frota.html` e `munck.html` não mudam.

## Review Focus
1. Manutenção com peças do estoque: no caixa entra só serviço + peças compradas, senão conta duas vezes com a compra do Estoque (Task 1).
2. "A prazo" cujo registro de origem foi apagado: some, sem erro nem linha órfã (Task 1).
3. Corrigiu o valor na origem: o Financeiro acompanha, inclusive na conta "a prazo" (Task 1).
4. Dado torto vindo das páginas (valor em texto, data vazia, lista que não é lista, registro `null`): ignorado sem derrubar a rota (Task 1).
5. Desfazer o recebimento (`pago: false`) tira o `recebidoEm` e a conta volta a aberta; operação sem valor não é "recebida" (Task 2).

---

### Task 1: Cálculo (`financeiro.js`)

**Files:**
- Create: `painel/servidor/financeiro.js`
- Test: `painel/testes/financeiro-servidor.test.js` (parte "cálculo", sem servidor)

**Interfaces:**
- Produces:
  - `calcularFinanceiro({ financeiro, frota, operacao, estoque }, hoje) -> { hoje, contas, empresas }`. Entrada: `banco.todos()` de cada sistema (podem faltar). `contas[]`: os campos da conta lançada (ver Global Constraints) + `id`, `prazo`, `origem` (`null` ou `{ sistema, col, id, link }`), `aPrazo` (bool). Valores a 2 casas. `empresas`: nomes em ordem (os das contas + os `empresa` dos caminhões/semirreboques).
  - `fluxoDoMes(contas, mes, empresa) -> { mes, empresa, dias: [{ data, entradas, saidas, entradasPrev, saidasPrev, saldo }], totais: { entradas, saidas, entradasPrev, saidasPrev, saldo } }` (`empresa` `''` = todas; só dias com movimento).
  - `avisoPainel(contas) -> string` — `'2 contas vencidas · 1 vence hoje · 3 nos próximos 7 dias'` (só as partes com n > 0; `''` sem nada).
  - `mexeNoFinanceiro(sisId, msg) -> bool` — `frota`: `abastecimentos, manutencoes, caminhoes, semirreboques`; `operacao`: `km, manutencoes, caminhoes`; `estoque`: `movimentos, materiais`; aceita `{ tipo: 'lote', ops }`.
  - `operacaoRecebida(reg, corpo, hoje) -> { obj } | { status, erro }`.

- [ ] **Step 1: Escrever os testes que falham** (`hoje = '2026-11-20'`):
  - `conta a pagar e a receber lançadas, com parcelas; empresa vazia vira "Sem empresa"` → duas lançadas e três parcelas (`grupo: 'g1'`, `parcela` 1..3) → 5 contas, a de empresa `''` com `'Sem empresa'`, `parcela`/`parcelas` mantidos.
  - `vencidas, vencendo hoje e em 7 dias; paga e cancelada não avisam` → abertas com vencimento 19/11, 20/11, 27/11, 28/11 → `prazo` `vencida`, `hoje`, `semana`, `''`; paga e cancelada de 10/11 → `''`; `avisoPainel` = `'1 conta vencida · 1 vence hoje · 1 nos próximos 7 dias'`.
  - `automáticos do Controle, DECONTO e Estoque, uma vez cada, com empresa e link` → caminhão `cam-1` empresa `Deconto Transportes`, semirreboque `sr-1` empresa `Munck Sul`; operação `op-1` (1500, não paga), `op-2` (900, pago, `recebidoEm` 18/11), `op-0` (sem valor); manutenção frota 260 com peça do estoque 2 × 40 → valor 180; manutenção do semirreboque → `Munck Sul`; manutenção do Controle de caminhão com id diferente mas mesma placa → `Deconto Transportes`; abastecimento posto 800; abastecimento em tanque (não entra); compra Estoque 10 × 40 = 400 (`Sem empresa`, categoria `Peças`); manutenção só com peças do estoque (não entra). Confere ids `auto:…`, `tipo`, `situacao`, `pagoEm`, `origem.link` e que não há id repetido.
  - `"a prazo" vira conta a pagar aberta, sem duplicar; segue o valor da origem; origem apagada some` → registro `contas` `auto:frota:manutencoes:man-1` com `origem`, vencimento 30/11 → uma conta só com esse id, `situacao: 'aberta'`, `aPrazo: true`, valor = o da manutenção; mudar o valor da manutenção muda a conta; override de `frota:abastecimentos:nao-existe` não aparece; override com origem `operacao:km:…` é ignorado.
  - `fluxo do mês por empresa bate com a conta feita à mão` → o caso: Deconto Transportes em nov/2026: abastecimento posto 800 em 03/11; frete recebido 4.900 em 12/11 (valor 5.000, `valorPago` 4.900); manutenção 260 com 80 do estoque em 12/11; operação 2.000 a receber em 15/11; aluguel 1.500 aberto vencendo 25/11; cancelada 999; paga em outubro; Munck Sul imposto 300 aberto em 05/11; compra do Estoque 400 em 03/11. Esperado para `Deconto Transportes`: dias `03 (saidas 800, saldo -800)`, `12 (entradas 4900, saidas 180, saldo 3920)`, `15 (entradasPrev 2000, saldo 5920)`, `25 (saidasPrev 1500, saldo 4420)`; `totais = { entradas: 4900, saidas: 980, entradasPrev: 2000, saidasPrev: 1500, saldo: 4420 }`. Todas as empresas: `saidas: 1380`, `saidasPrev: 1800`, `saldo: 3720`.
  - `dado torto não derruba a conta` → `valor: 'abc'`, `data: null`, `pecas: 'x'`, registros `null`, conta sem `tipo` → sem erro; o que não tem valor ou data válida fica de fora.
  - `mexeNoFinanceiro: o que muda o Financeiro` → `frota` `abastecimentos` sim, `dias` não, lote com `km` sim, `rh` não.
  - `operacaoRecebida: recebe, desfaz e recusa` → `{ pago: true }` sem data usa `hoje` e grava `recebidoEm`; `{ pago: false }` tira `recebidoEm`; `null` → 404; sem valor → 400; data `'31/11'` → 400; `pago` que não é booleano → 400.
- [ ] **Step 2: Rodar e ver falhar** — `node --test painel/testes/financeiro-servidor.test.js` → FAIL (`Cannot find module '../servidor/financeiro'`).
- [ ] **Step 3: Implementar** `painel/servidor/financeiro.js` (CommonJS, sem pacotes; `numero`/`lista`/`dataOk` como no `estoque.js`; dinheiro somado em centavos).
- [ ] **Step 4: Rodar e ver passar.**
- [ ] **Step 5: Commit** — `Financeiro: cálculo das contas, automáticas e fluxo do mês`.

### Task 2: Financeiro no servidor (rotas, aviso ao vivo, Painel, pacote)

**Files:**
- Modify: `painel/servidor/sistemas.js` (a linha do `financeiro` vira o sistema pronto)
- Modify: `painel/servidor/servidor.js` (require; uma linha em `avisar`; a rota `/` passa o aviso; bloco das duas rotas antes do 404 final)
- Modify: `painel/servidor/paginas.js` (`paginaInicial(u, sistemas, avisos = {})`: cartão pronto mostra `<span class="aviso">` quando `avisos[s.id]`; uma linha de CSS)
- Modify: `painel/servidor/montar-pacote.sh`, `painel/servidor/instalar-no-servidor.sh`, `.github/workflows/painel-deconto.yml` (blocos próprios; o teste novo numa linha própria)
- Modify: `painel/testes/servidor.test.js` (o 404 de "em desenvolvimento" usa `/cargas/`), `painel/testes/telas.test.js` (cartões em desenvolvimento: `Cargas`, `Monitoramento de Frota`)
- Create: `financeiro/financeiro.html` mínimo (título "Financeiro"), a página de verdade é a Task 3
- Test: `painel/testes/financeiro-servidor.test.js` (parte "servidor", sobe o servidor como o `estoque-servidor.test.js`)

**Interfaces:**
- Consumes: Task 1.
- Produces: `GET /financeiro/api/contas?mes=AAAA-MM&empresa=…` → `calcularFinanceiro(...)` + `fluxo: fluxoDoMes(contas, mes || mês de hoje, empresa || '')`; `POST /financeiro/api/receber/:id` com `{ pago, data }` → grava `operacao.km`, `avisar('operacao', op)`, `{ ok: true }`; ouvintes do Financeiro recebem `{ "tipo": "financeiro" }` quando `mexeNoFinanceiro`.

- [ ] **Step 1: Escrever os testes que falham:**
  - `sem login: página, contas, receber e backup do Financeiro não abrem` → `/financeiro/` 302 para `/entrar`; `/financeiro/api/contas` 401; `POST /financeiro/api/receber/x` 401; `/financeiro/api/backup` 401.
  - `contas juntam o lançado com Controle, DECONTO e Estoque; o fluxo filtra mês e empresa` → PUTs nos quatro sistemas; `?mes=2026-11&empresa=Deconto Transportes` traz as automáticas e `fluxo.totais` certo.
  - `receber uma operação grava pago no Controle e avisa ao vivo; desfazer volta` → PUT `operacao/km/op-1` (1500, `pago: false`); ouvintes de `/operacao/api/eventos` e `/financeiro/api/eventos`; POST `{ pago: true, data: '2026-11-21' }` → `km` com `pago: true`, `recebidoEm`; o do Controle recebe `"pago":true`, o do Financeiro `"tipo":"financeiro"`; a conta `auto:operacao:km:op-1` fica paga em 21/11; `{ pago: false }` → aberta. Sem valor 400; id que não existe 404.
  - `gravar no Estoque avisa o Financeiro; km do dia no DECONTO não`.
  - `backup do Financeiro sai com o PDF anexado` → POST `/financeiro/api/arquivos` (PDF), PUT conta com `arquivo`; `/financeiro/api/backup` → `backup-financeiro-<hoje>.json`, `app: 'financeiro'`, a conta e os mesmos bytes do PDF.
  - `Painel: cartão do Financeiro abre e mostra as contas vencendo` → `href="/financeiro/"` e o texto `vencida` dentro do cartão.
- [ ] **Step 2: Rodar e ver falhar** — `PORTA_TESTE_SRV=4299 node --test painel/testes/financeiro-servidor.test.js` → FAIL (404).
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** — o comando acima, `servidor.test.js`, `estoque-servidor.test.js` e `backup-servidor.test.js` → PASS; `bash painel/servidor/montar-pacote.sh <tmp>` lista `financeiro.js` e `publico/financeiro.html`.
- [ ] **Step 5: Commit** — `Financeiro no servidor: contas calculadas, receber operação e aviso ao vivo`.

### Task 3: Página do Financeiro: contas lançadas, avisos, fluxo e Excel

**Files:**
- Modify: `financeiro/financeiro.html` (HTML único na forma do `estoque.html`: barra, `#estado`, `#quem`, `#baixar-backup`, `#toast`, `#sem-painel`; `zipar`/`montarXlsx` copiados do Estoque)
- Test: `painel/testes/financeiro-telas.test.js`

**Interfaces:**
- Consumes: as rotas da Task 2, `api/dados/contas/:id` (PUT/DELETE), `api/lote`, `api/arquivos`, `api/eventos`.
- Produces (ids que os testes usam): `#avisos` (`li[data-conta]` em grupos "Vencidas", "Vencem hoje", "Próximos 7 dias"); filtros `#f-mes` (`type="month"`), `#f-empresa`, `#f-tipo`; `#fluxo-resumo`; `#t-fluxo` (`tr[data-dia]`); `#t-contas` (`tr[data-conta="<id>"]`, botões `[data-acao="pagar"|"cancelar"|"reabrir"|"editar"|"apagar"]`, link `a.origem`); formulário `#f-conta` (`#c-tipo`, `#c-desc`, `#c-empresa`, `#c-cat`, `#c-pessoa`, `#c-valor`, `#c-venc`, `#c-parcelas`, `#c-forma`, `#c-obs`, `#c-arquivo`); formulário `#f-baixa` (`#b-data`, `#b-valor`, `#b-forma`, `#b-venc`, `data-modo` `pagar`|`prazo`); `[data-acao="excel"]` → `financeiro-AAAA-MM.xlsx` com abas `Contas` e `Fluxo de caixa`.

- [ ] **Step 1: Escrever os testes de tela que falham** (datas a partir do hoje de Xanxerê):
  - `Financeiro: conta a pagar em 3 parcelas e a receber pela tela` → 1.000,00 em 3 com vencimento 31/12/2026 → valores `[333.34, 333.33, 333.33]`, vencimentos `2026-12-31, 2027-01-31, 2027-02-28`, mesmo `grupo`; uma a receber de cliente.
  - `Financeiro: avisos no topo; pagar, receber, cancelar e reabrir` → abertas vencida, hoje e +5 dias (pela API) aparecem nos três grupos; "Pagar" com 1.450,00 e Pix → `paga`, `valorPago: 1450`, `pagoEm` hoje, sai dos avisos; "Receber" a vencida; "Cancelar" e "Reabrir".
  - `Financeiro: fluxo do mês por empresa e Excel` → contas do mês de duas empresas; filtro de uma empresa: `#fluxo-resumo` com os totais e `#t-fluxo` com o saldo do último dia; Excel com as abas `Contas` e `Fluxo de caixa` e as descrições.
  - `Financeiro: anexo PDF abre e "Baixar backup" leva o anexo`.
  - `celular 390px: Financeiro sem rolagem para o lado` (com contas e `#f-baixa` aberto).
  - `nenhum erro de página` (último teste).
- [ ] **Step 2: Rodar e ver falhar** — `PW_CANAL=chrome PORTA_TESTE=4298 NODE_PATH=<pw> node --test painel/testes/financeiro-telas.test.js` → FAIL.
- [ ] **Step 3: Implementar a página.** Valor > 0, descrição e vencimento obrigatórios; parcelas 1 a 60; parcelas e edição gravam pelo `api/lote`/PUT; o anexo sobe antes de gravar.
- [ ] **Step 4: Rodar e ver passar.**
- [ ] **Step 5: Commit** — `Financeiro: página com contas, parcelas, avisos, fluxo do mês e Excel`.

### Task 4: Página: automáticos, "a prazo" e receber operação

**Files:**
- Modify: `financeiro/financeiro.html`
- Test: `painel/testes/financeiro-telas.test.js`

**Interfaces:**
- Consumes: conta automática (`origem`, `aPrazo`) e `POST api/receber/:id` (Task 2).
- Produces: na linha automática, `[data-acao="prazo"]` (despesa paga sem "a prazo"), `[data-acao="tirar-prazo"]`, `[data-acao="pagar"]` (a prazo aberta), `[data-acao="receber-op"]`/`[data-acao="desfazer-op"]` (operação); sem Editar/Apagar/Cancelar.

- [ ] **Step 1: Escrever os testes que falham:**
  - `Financeiro: automáticos aparecem uma vez com link; "a prazo" vira conta aberta e paga` → manutenção, abastecimento posto e compra do Estoque pela API → três linhas `auto:…` com `a.origem`; "A prazo" na manutenção com vencimento +10 → uma linha só, "Aberta"; "Pagar" → paga; "Tirar o a prazo" → volta a paga na data da manutenção.
  - `Financeiro: receber uma operação marca pago no Controle, que vê sem recarregar` → Controle aberto em `/operacao/#operacao`; "Receber" no Financeiro → `km.pago === true` e o Controle mostra "Pago" sem recarregar; "Desfazer" → "A receber".
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** (o arquivo inteiro).
- [ ] **Step 5: Commit** — `Financeiro: automáticos com link, "a prazo" e receber operação do Controle`.

### Task 5: Conferência final
- [ ] Uma suíte de cada vez: `servidor`, `estoque-servidor`, `backup-servidor`, `financeiro-servidor` (`PORTA_TESTE_SRV=4299`) e `telas`, `estoque-telas`, `backup-telas`, `financeiro-telas` (`PW_CANAL=chrome PORTA_TESTE=4298 NODE_PATH=<pw>`) → PASS.
- [ ] `bash painel/servidor/montar-pacote.sh <tmp>` → o tar tem `financeiro.js` e `publico/financeiro.html`.
- [ ] Revisão do branch inteiro por um revisor novo; corrigir o que for de verdade.
