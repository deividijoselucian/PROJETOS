# Relatórios por empresa — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Campo **Empresa** no caminhão e no semirreboque do DECONTO e uma página nova **Relatórios** (`/relatorios/`, só o admin) com os índices do mês por empresa e por caminhão, mês anterior, gráfico de 12 meses e Excel.

**Architecture:** `relatorios` entra em `sistemas.js` como sistema pronto sem coleções (`cols: []`) e com `soAdmin: true`; o servidor só serve a página e barra quem não é admin. A página `relatorios/relatorios.html` lê `/frota/api/dados` e `/operacao/api/dados` e faz as contas no navegador com as fórmulas do DECONTO (km pelo hodômetro do dia, km/L de tanque cheio a tanque cheio, total da manutenção) e do Controle (valor, pago, horímetro).

**Tech Stack:** Node 18 sem pacotes (`painel/servidor`), HTML único por sistema, `node:test`, Playwright (`PW_CANAL=chrome`).

**Spec:** `docs/superpowers/specs/2026-11-29-relatorios-empresa-design.md`

## Global Constraints
- Campo `empresa` (texto) em `caminhoes` e `semirreboques` do DECONTO, com esse nome (o Financeiro lê o mesmo).
- "Do mês" = `data` começa com `AAAA-MM`.
- km, combustível e manutenção vêm **só do DECONTO**; do Controle entram operações (quantidade), faturado (Σ `valor`), a receber (Σ `valor` com `pago !== true`) e horas de munck (`horimetroFinal − horimetroInicial`, senão `horas`). O km das operações não entra. A manutenção do Controle aparece **à parte**, marcada, e não entra no custo/km nem no resultado.
- Fórmulas do DECONTO: km = Σ max(0, kmFinal − kmInicial) dos `dias`; litros = Σ litros com `combustivel !== 'Arla 32'`; combustível R$ = Σ `valor` (diesel + Arla); preço do litro = R$ do diesel ÷ litros; km/L de tanque cheio a tanque cheio (trechos com `km` e `tanqueCheio`), e km ÷ litros só quando o grupo nunca marcou tanque cheio; manutenção = Σ `valor` (já é o total com as peças); custo/km = (combustível + manutenção) ÷ km.
- Resultado = faturado − combustível − manutenção; a tela diz que hoje só o Controle tem receita.
- Empresa do caminhão do Controle: o caminhão do DECONTO com o **mesmo id**; senão o de mesma placa (`normPlaca`); senão "Sem empresa". Empresa vazia no DECONTO = "Sem empresa".
- Só o admin vê o cartão e a página; quem não é admin vai para `/` (página) ou recebe 403 (API).
- Nada de nome ou dado real no repositório: testes com empresas e placas inventadas.
- `frota.html`: só o cadastro de caminhão e semirreboque (campo, datalist, botão, sugestão, coluna) — os outros agentes mexem no resto.
- Arquivos compartilhados (`servidor.js`, `paginas.js`, `sistemas.js`, `montar-pacote.sh`, instalador, workflow, `telas.test.js`): só o mínimo, em bloco próprio.
- Portas: `relatorios-servidor.test.js` usa `PORTA_TESTE_SRV` (padrão 3395); `relatorios-telas.test.js` usa `PORTA_TESTE` (padrão 3394).

## Review Focus
1. **Mês sem lançamento:** km/L, custo/km e preço do litro mostram "—" (sem divisão por zero) e a página não dá erro de JavaScript (Task 3).
2. **Operação de caminhão apagado ou sem placa no Controle:** entra em "Sem empresa" sem quebrar a conta (Task 3).
3. **A mesma empresa escrita com espaço a mais ou outra caixa** ("Alfa Transportes" e " alfa transportes "): uma linha só (Task 3).
4. **Nome de empresa com `<` ou `&`:** aparece como texto nos filtros e nas tabelas (Task 3).
5. **Falha ao ler os dados:** a página diz que não conseguiu carregar, em vez de ficar em branco (Task 3).

---

### Task 1: DECONTO — campo Empresa e "Preencher empresa pelos proprietários"

**Files:**
- Modify: `sistema-carlise/frota.html` (forms `f-cam` e `f-semi`, `<datalist>`s, `atualizarDatalists`, `preencherForm`, ouvinte de `input`, ouvinte de cliques, `renderFrota` só nas células de placa de `#t-cam` e `#t-semi`)
- Test: `painel/testes/relatorios-telas.test.js` (novo; sobe o servidor com as páginas de verdade como o `estoque-telas.test.js`)

**Interfaces:**
- Produces: `caminhoes[].empresa` e `semirreboques[].empresa` (texto, `''` quando vazio); `proprietarioDe(obs) -> string` (o texto depois de "Proprietário:" até `·`, `;`, `|`, fim de linha ou ` - `; `''` sem isso); botão `data-acao="preencher-empresas"`; `<datalist id="lista-empresas">`.

- [ ] **Step 1: Escrever os testes que falham** em `relatorios-telas.test.js`:
  - `DECONTO: o campo Empresa grava e sugere as empresas já usadas` → cadastra pela tela o caminhão `EMP1A11` com Empresa `Alfa Transportes` e o semirreboque `EMP2B22` com `Beta Serviços`; pela API `caminhoes` tem `empresa === 'Alfa Transportes'` e `semirreboques` tem `'Beta Serviços'`; os dois campos usam `list="lista-empresas"` e o datalist tem as duas; a linha do caminhão em `#t-cam` mostra `Alfa Transportes`.
  - `DECONTO: "Preencher empresa pelos proprietários" usa a observação e não apaga o que já foi escrito` → pela API: caminhão vazio com obs `Proprietário: Gama Locações · Renavam 1`, caminhão com obs `Proprietário: Delta` e empresa `Já Escrita`, semirreboque vazio com `Proprietário: Gama Locações - CNPJ 0`, caminhão sem obs; editar o primeiro mostra o placeholder `Sugestão: Gama Locações`; clicar no botão → toast `2 veículos`; pela API: `Gama Locações`, `Já Escrita`, `Gama Locações`, `''`.

- [ ] **Step 2: Rodar e ver falhar** — `PORTA_TESTE=4198 PW_CANAL=chrome NODE_PATH=… node --test painel/testes/relatorios-telas.test.js` → FAIL (sem `#cam-empresa`).

- [ ] **Step 3: Implementar** — campo `<input id="cam-empresa" name="empresa" list="lista-empresas">` (e `semi-empresa`) depois da Categoria; `preencher('lista-empresas', …empresa dos dois)`; `sugerirEmpresa(f)` põe `placeholder = 'Sugestão: ' + proprietarioDe(obs)` (chamada no fim de `preencherForm` e no `input` de `f-cam`/`f-semi`); botão "Preencher empresa pelos proprietários" no cabeçalho de "Caminhões", que grava num `gravarVarios` só os veículos com empresa vazia e proprietário na observação e avisa quantos foram (ou que não havia nenhum); a empresa aparece como `.fraco` embaixo da placa nas duas tabelas.

- [ ] **Step 4: Rodar e ver passar** — mesmo comando → PASS; `telas.test.js` continua passando.

- [ ] **Step 5: Commit** — `DECONTO: campo Empresa no caminhão e no semirreboque, preenchido pelos proprietários`.

### Task 2: Servidor — página Relatórios só para o admin

**Files:**
- Modify: `painel/servidor/sistemas.js` (um item no fim), `painel/servidor/servidor.js` (uma linha depois de `sistemaPorId`), `painel/servidor/paginas.js` (`paginaInicial` filtra `soAdmin`)
- Create: `relatorios/relatorios.html` (esqueleto: título, barra, "Carregando…")
- Modify: `painel/servidor/montar-pacote.sh`, `painel/servidor/instalar-no-servidor.sh`, `.github/workflows/painel-deconto.yml` (blocos próprios), `painel/README.md` (a linha do sistema 8 e o teste)
- Modify: `painel/testes/telas.test.js` (só a lista de cartões do primeiro teste ganha `Relatórios`)
- Test: `painel/testes/relatorios-servidor.test.js` (novo; dois usuários, `admin` e `joao` sem admin, como o `backup-servidor.test.js`)

**Interfaces:**
- Produces: `{ id: 'relatorios', numero: 8, nome: 'Relatórios', pronto: true, soAdmin: true, pagina: 'relatorios.html', arquivos: false, extras: [], cols: [] }`; `window.PAINEL.sistema === 'relatorios'` na página.

- [ ] **Step 1: Escrever os testes que falham**:
  - `só o admin vê o cartão Relatórios` → `/` do admin tem `href="/relatorios/"`; o do joao não tem.
  - `só o admin abre a página; quem não é admin volta para o Painel e a API dá 403` → admin: `/relatorios` → 301 `/relatorios/`; `/relatorios/` → 200 com `"sistema":"relatorios"`; joao: `/relatorios/` → 302 `/`, `/relatorios/api/dados` → 403; joao continua lendo `/frota/api/dados` (200).
- [ ] **Step 2: Rodar e ver falhar** — `PORTA_TESTE_SRV=4199 node --test painel/testes/relatorios-servidor.test.js` → FAIL.
- [ ] **Step 3: Implementar** o item, a trava (`if (sis.soAdmin && !u.admin) return ehApi ? json(res, 403, …) : redirecionar(res, '/')`), o filtro dos cartões, o esqueleto e as linhas do pacote/instalador/workflow (`node --test painel/testes/relatorios-servidor.test.js` numa linha própria; `relatorios/relatorios.html` nos `paths`).
- [ ] **Step 4: Rodar e ver passar** — o novo, `servidor`, `backup-servidor` e `telas` (primeiro teste) → PASS; `bash painel/servidor/montar-pacote.sh <tmp>` e `tar tzf` lista `painel-deconto/publico/relatorios.html`.
- [ ] **Step 5: Commit** — `Relatórios: cartão e página só para o admin`.

### Task 3: Página Relatórios — índices do mês por empresa e por caminhão

**Files:**
- Modify: `relatorios/relatorios.html`
- Test: `painel/testes/relatorios-telas.test.js`

**Interfaces:**
- Consumes: Task 1 (`empresa`), Task 2 (rota da página).
- Produces (no `<script>` da página, para a Task 4 e os testes):
  - `calcular(F, C, mes) -> { linhas: [Linha], empresas: [nome] }` — `F`/`C` = JSON de `/frota/api/dados` e `/operacao/api/dados` (`{ col: [registros] }`); uma `Linha` por veículo com movimento no mês ou caminhão ativo do DECONTO, e por caminhão do Controle que não está no DECONTO.
  - `Linha = { chave, tipo: 'caminhao'|'semirreboque'|'controle', placa, apelido, empresa, km, litros, comb, gastoDiesel, manut, manutControle, ops, faturado, receber, horas }`.
  - `somar(linhas, F, mes) -> Total` = soma dos campos + `precoL`, `kml`, `custo`, `resultado` (os quatro `null` quando não dá para calcular). `kml` refaz os trechos de tanque cheio dos abastecimentos dos caminhões das linhas.
  - Filtros `#f-mes` (`AAAA-MM`, últimos 24 meses + meses com dado) e `#f-empresa` (`''` = todas); cartões `#kpis [data-k="km|litros|comb|precoL|kml|manut|custo|ops|faturado|receber|horas|resultado"]` com `.kpi-val` e `.kpi-sub` ("Mês anterior: …"); tabelas `#t-empresas` (`tr[data-empresa]`, total no `tfoot`) e `#t-caminhoes` (`tr[data-chave]`); `#manut-controle` (a manutenção do Controle, à parte); `#erro` quando não carrega.
- Empresa: `trim` + espaços juntos; grupo sem diferença de maiúsculas, mostrando a primeira grafia; vazia = `Sem empresa` (sempre por último).

- [ ] **Step 1: Escrever os testes que falham** com o caso montado à mão (mês `2026-10`; anterior `2026-09`), gravado pela API:
  - DECONTO: `cam-a1` `AAA1A11` e `cam-a2` `AAA2A22` = `Alfa Transportes`; `cam-b1` `BBB1B11` = `Beta Serviços`; `cam-s1` `SSS1S11` sem empresa; `semi-1` `RRR1R11` = ` beta serviços `. Dias: a1 10000→10400 e 10400→10600, a2 5000→5300, b1 20000→20500, a1 em 30/09 9000→10000. Abastecimentos: a1 30/09 km 10000 cheio 100 L R$ 600; a1 06/10 km 10600 cheio 200 L R$ 1200; a1 06/10 Arla 32 20 L R$ 100; a2 07/10 120 L R$ 720; b1 08/10 250 L R$ 1500. Manutenções: a1 R$ 300, semi-1 R$ 200, s1 R$ 100.
  - Controle: caminhão `cam-a1` com placa `QQQ0Q00` (acha pelo id), `op-x` com placa `BBB-1B11` (acha pela placa), `op-z` `ZZZ9Z99`. Operações: a1 R$ 2000 pago, horímetro 10→14, km 0→50; a1 R$ 1000 não pago, 14→16,5; op-x R$ 1500 não pago; op-z R$ 500 pago, 0→1; op-x 20/09 R$ 999; uma de `cam-apagado` sem valor. Manutenção do Controle: a1 R$ 400.
  - `Relatórios: os índices do mês batem com a conta feita à mão` → Todas: km `1.400`, litros `570`, comb `R$ 3.520,00`, preço `R$ 6,00`, km/L `3,00`, manutenção `R$ 600,00`, custo/km `R$ 2,94`, operações `5`, faturado `R$ 5.000,00`, a receber `R$ 2.500,00`, horas `7,5`, resultado `R$ 880,00`; mês anterior do km `1.000 km` e do faturado `R$ 999,00`; `#manut-controle` tem `R$ 400,00`. Linhas de `#t-empresas`: Alfa (900 km, km/L 3,00, custo R$ 2,58, resultado R$ 680,00), Beta (500 km, km/L 2,00, custo R$ 3,40, resultado −R$ 200,00), Sem empresa (custo "—", resultado R$ 400,00, operações 2).
  - `Relatórios: nada é contado duas vezes` → a soma das linhas de `#t-caminhoes` (km, comb, manutenção, faturado) é igual ao total; o km das operações (50) e a manutenção do Controle (400) não entram.
  - `Relatórios: o filtro de empresa mostra só a empresa` → `#f-empresa` = Beta: cartões com 500 km e faturado R$ 1.500,00; `#t-caminhoes` só `BBB1B11` e `RRR1R11`.
  - `Relatórios: o caminhão do Controle acha a empresa pelo id, senão pela placa` → linha de `cam-a1` = Alfa com faturado R$ 3.000,00 e horas 6,5; `BBB1B11` com R$ 1.500,00; `ZZZ9Z99` em Sem empresa.
  - `Relatórios: mês sem lançamento e nome com < e &` → `#f-mes` = `2025-01`: km/L, custo e preço "—", sem erro de página; empresa `Ômega <S&A>` aparece igual no `#f-empresa`.
  - `Relatórios: sem os dados do Controle a página avisa` → `ctx.route('**/operacao/api/dados', abort)` → `#erro` visível com "Não consegui carregar".
- [ ] **Step 2: Rodar e ver falhar** — `node --test painel/testes/relatorios-telas.test.js` → FAIL.
- [ ] **Step 3: Implementar** `calcular`, `somar`, filtros, cartões com mês anterior, tabelas e o aviso de que a receita hoje é só do Controle; estilo copiado do Estoque (barra, `.kpis`, `.tabela-box`).
- [ ] **Step 4: Rodar e ver passar** → PASS.
- [ ] **Step 5: Commit** — `Relatórios: índices do mês por empresa e por caminhão`.

### Task 4: Gráfico de 12 meses, Excel e celular

**Files:**
- Modify: `relatorios/relatorios.html`
- Test: `painel/testes/relatorios-telas.test.js`

**Interfaces:**
- Consumes: `calcular`, `somar` (Task 3).
- Produces: `#g-meses` (colunas empilhadas combustível + manutenção dos 12 meses até o mês escolhido, com faturado e resultado na dica; `graficoColunas` copiado do DECONTO) e `#t-meses` (Mês, Km, Combustível, Manutenção, Custo/km, Faturado, Resultado); botão `data-acao="excel"` baixa `relatorios-AAAA-MM.xlsx` com as abas `Por empresa`, `Por caminhão` e `12 meses` (escritor de `.xlsx` copiado do Estoque).

- [ ] **Step 1: Escrever os testes que falham**:
  - `Relatórios: 12 meses e Excel` → `#t-meses` tem 12 linhas, a de out/2026 com R$ 5.000,00 e a de set/2026 com 1.000 km; o `.xlsx` baixado tem `name="Por empresa"`, `name="Por caminhão"`, `name="12 meses"`, `Alfa Transportes` e as células `<v>1400</v>`, `<v>5000</v>`, `<v>880</v>`.
  - `celular 390px: Relatórios sem rolagem para o lado` → `document.documentElement.scrollWidth <= 390`.
- [ ] **Step 2: Rodar e ver falhar** → FAIL.
- [ ] **Step 3: Implementar** o gráfico, a tabela e o Excel.
- [ ] **Step 4: Rodar e ver passar** → PASS; depois todas as suítes, uma de cada vez.
- [ ] **Step 5: Commit** — `Relatórios: gráfico de 12 meses, Excel e celular`.
