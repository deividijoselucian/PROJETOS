# DECONTO: preventiva, vencimentos e consumo — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No DECONTO (`sistema-carlise/frota.html`): plano de manutenção preventiva por km, data e horas de munck (aba Preventiva), vencimentos de cursos de motorista e laudos de veículo (lista Vencimentos) e consumo km/L e L/h com alerta de desvio, tudo no Painel de avisos e com os percentuais em Configurações.

**Architecture:** Sem coleção nova e sem mudar o servidor. O plano fica no próprio caminhão (`caminhoes[].preventiva`), a manutenção ganha `planoItens`, os cursos são `documentos` com `veiculoTipo: 'motorista'` e os percentuais são `config/percentuais`. As horas de munck vêm de `GET /operacao/api/dados` (coleção `km` do Controle, mesmo id de caminhão), lidas como o DECONTO já lê `/estoque/api/saldos`. O código novo fica num bloco próprio (`PREVENTIVA, VENCIMENTOS E CONSUMO`), com listeners próprios; no código antigo entram só ganchos de uma linha.

**Tech Stack:** HTML único com JS sem pacotes, `node:test` + Playwright (`PW_CANAL=chrome`), servidor do Painel (`painel/servidor`) sem mudança.

**Spec:** `docs/superpowers/specs/2026-11-29-deconto-melhorias-design.md` (pesquisa: `docs/superpowers/specs/rascunhos/2026-11-28-mercado-frota.md`).

## Global Constraints
- Tudo dentro de `sistema-carlise/frota.html`; nada novo em `painel/servidor/*`.
- Item do plano: "a cada X km", "a cada N dias/meses" e/ou "a cada H horas de munck" — **vale o que chegar primeiro** (a parte com a maior fração do intervalo usada decide).
- Situação do item: **em dia / vence em breve (90% do intervalo) / vencida**, com "faltam X km / N dias / H h".
- Última feita = a mais nova entre "última feita em" (data + km, à mão no plano) e a manutenção do caminhão com o item marcado.
- Horas de munck = soma das horas das operações do Controle do caminhão (mesmo id) depois da data da última; hora da operação = `horimetroFinal − horimetroInicial` (ou `horas`), como `horasDe` do Controle. Sem Controle (arquivo local, rota 404/erro): só km e data.
- Cursos do motorista: NR-11 (operador de munck), NR-10 (linha viva), NR-35, direção defensiva, MOPP, outro — número, validade, PDF. Veículo: + laudo do munck/guindauto (ART); aferição do tacógrafo e seguro já existem.
- Aviso de vencimento: **30 dias antes** (o "outros documentos, CNH e exame" que já existe, padrão 30) e vencido.
- Consumo: km/L de "completou o tanque" a "completou o tanque" (`consumoPorAbastecimento`, que já existe); média dos 90 dias antes do último tanque; **alerta quando o último tanque fica 20% pior que a média, com no mínimo 3 tanques de histórico**; L/h = litros de diesel ÷ horas de munck dos últimos 90 dias, quando houver horas.
- Percentuais em Configurações: `config/percentuais = { breve: 90, desvio: 20 }` (padrões quando não gravado).
- Outros agentes mexem no cadastro de caminhão/semirreboque (Empresa) e criam aba Checklist + avisos: blocos e abas próprios; no Painel de avisos só uma linha que chama `alertasMelhorias()`.
- Testes novos só em `painel/testes/deconto-melhorias-telas.test.js`, porta `PORTA_TESTE + 4`.

## Review Focus
1. **Plano novo sem "última feita":** não pode aparecer como vencido; mostra "Informe a última vez" e não avisa (Task 1).
2. **Manutenção marcada sem km:** o ciclo de km recomeça no km do caminhão naquela data, não no zero (Task 3).
3. **Editar o caminhão na aba Frota:** o plano continua lá (o salvar junta com o registro antigo) (Task 2).
4. **Corrigir a manutenção tirando a marca:** o ciclo volta para a última anterior (Task 3).
5. **Curso de motorista nas telas de veículo:** não aparece em "Documentos por veículo" nem quebra o Excel; motorista desligado não avisa (Task 4).

---

### Task 1: Cálculo da preventiva e horas do Controle

**Files:**
- Modify: `sistema-carlise/frota.html` (bloco novo antes de "Planilhas, cópia de segurança e exemplo"; uma linha em `sincronizar()` ao lado de `pedirEstoque()`)
- Test: `painel/testes/deconto-melhorias-telas.test.js` (novo; mesmo esqueleto de `estoque-telas.test.js`, copiando `frota.html` e `munck.html`)

**Interfaces:**
- Produces:
  - `percentuais() -> { breve: number, desvio: number }` (90 e 20 sem config).
  - `OPER = { ok: boolean, km: object[] }`; `async lerOperacao()` (só com `PAINEL`; 404/erro → `ok: false`; depois `agendarRender()`).
  - `horasMunck(camId, depoisDe, ate?) -> number|null` (null sem Controle; soma das operações com `data > depoisDe` e `data <= ate`).
  - `kmNaData(camId, data) -> number|null` (maior km de km do dia/abastecimento/manutenção até a data, ou `kmInicial`; null se 0).
  - `ultimaFeita(c, item) -> { data, km, manutencaoId? } | null`.
  - `situacaoItem(c, item) -> { ultima, partes: [{ tipo: 'km'|'data'|'horas', falta, frac, txt }] (frac decrescente), frac, nivel: 'vencida'|'breve'|'ok'|'sem', txt }`.
  - Item: `{ id: 'pv-…', nome, km, prazo, unidade: 'meses'|'dias', horas, ultimaData, ultimaKm }` em `caminhoes[].preventiva`.

- [ ] **Step 1: Escrever os testes que falham** — dados pela API (`PUT /frota/api/dados/...` e `/operacao/api/dados/km/...`), conta pela página (`p.evaluate`):
  - `preventiva: vale o que chega primeiro (km, data e horas)` — caminhão com km 105.000 hoje e três itens com última há 30 dias aos 100.000 km: A `{ km: 10000, prazo: 12, unidade: 'meses', horas: 100 }` com 95 h de operação depois → `nivel 'breve'`, `partes[0].tipo 'horas'`; B `{ km: 4000 }` → `'vencida'`, `partes[0].txt` contém "passou 1.000 km"; C `{ prazo: 20, unidade: 'dias' }` → `'vencida'` por data.
  - `preventiva: em breve a 90% do intervalo` — `{ km: 10000 }` usado 9.000 → `'breve'`; usado 8.900 → `'ok'` com "faltam 1.100 km".
  - `preventiva: sem última feita não vence` — item sem `ultimaData` → `nivel 'sem'`, `txt` "Informe a última vez".
  - `preventiva: sem o Controle sobram km e data` — contexto com `/operacao/api/dados` respondendo 404 → item A sem parte `horas`, `OPER.ok === false`; item só de horas → `'sem'`.
- [ ] **Step 2: Rodar e ver falhar** — `node --test painel/testes/deconto-melhorias-telas.test.js` → FAIL (`situacaoItem is not defined`).
- [ ] **Step 3: Implementar** as funções do Interfaces no bloco novo; a data vence em `ultima.data + prazo` (meses de calendário ou dias); `frac` da data = dias passados ÷ dias do intervalo; `nivel` = `vencida` com frac ≥ 1, `breve` com frac ≥ `breve/100`.
- [ ] **Step 4: Rodar e ver passar** — mesmo comando → PASS.
- [ ] **Step 5: Commit** — `DECONTO: cálculo da preventiva por km, data e horas do Controle`.

### Task 2: Aba Preventiva e avisos no Painel

**Files:**
- Modify: `sistema-carlise/frota.html` (aba `preventiva` no `<nav>` depois de Manutenção; `<section id="v-preventiva">`; `rotear()` aceita `preventiva`; uma linha `renderMelhorias()` no fim de `render()`; uma linha `out.push(...alertasMelhorias())` em `calcAlertas()` depois do laço das próximas manutenções; submit antigo só para `form.ficha[data-col]`; `PADROES['f-pv']`)
- Test: `painel/testes/deconto-melhorias-telas.test.js`

**Interfaces:**
- Consumes: Task 1.
- Produces: `renderMelhorias()` (despacha por `UI.aba`), `renderPreventiva()`, `alertasMelhorias() -> [{ nivel, ordem, txt }]` (preventiva: `vencida → 'vencido'`, `breve → 'breve'`), `copiarPlano(camId) -> number` (junta pelo nome nos outros caminhões ativos do mesmo `tipo`, sem apagar a última feita deles), `ligarMelhorias()` (listeners próprios de click/change/submit, chamado em `iniciar()`).
- Tela: `#pv-cam` (caminhão do plano), `#t-pv-itens` (itens com Editar/Apagar), `#f-pv` (`pv-nome`, `pv-km`, `pv-prazo`, `pv-unidade`, `pv-horas`, `pv-ultima`, `pv-ultima-km`), `[data-acao="pv-copiar"]`, situação em `#t-prev` com filtros `#fp-cam`, `#fp-sit`.

- [ ] **Step 1: Escrever os testes que falham**
  - `aba Preventiva: cadastra item, mostra a situação e avisa no Painel` — pela tela: escolhe o caminhão, item "Troca de óleo do motor" a cada 10.000 km, última há 10 dias com km atual − 9.500 → `#t-prev` com "Em breve" e "faltam 500 km"; `#alertas` (aba Painel) com "Troca de óleo do motor do ABC-…"; editar o caminhão pela aba Frota e salvar mantém `preventiva` no servidor.
  - `aba Preventiva: copiar o plano para os do mesmo tipo` — dois caminhões `Truck`, um com 2 itens, o outro com "Troca de óleo do motor" e última feita → copiar → o segundo fica com 2 itens e a mesma `ultimaData` no de óleo; caminhão de outro tipo não muda.
- [ ] **Step 2: Rodar e ver falhar** — FAIL (`#pv-cam` não existe).
- [ ] **Step 3: Implementar** a aba, o editor (gravar = `gravar('caminhoes', { ...c, preventiva })`; apagar com "Apagar? Sim/Não" por `UI.confirmar = 'pv:'+id`), a tabela de situação (mais urgente primeiro) e os avisos.
- [ ] **Step 4: Rodar e ver passar** — PASS.
- [ ] **Step 5: Commit** — `DECONTO: aba Preventiva com plano por caminhão e avisos no Painel`.

### Task 3: "Itens do plano" na Manutenção zeram o ciclo

**Files:**
- Modify: `sistema-carlise/frota.html` (`#man-plano-box` no `f-man`; `ajustarCamposManut()`, `limparForm` do `f-man` e `editar()` chamam `ajustarItensPlano`; `salvarForm` grava `o.planoItens`)
- Test: `painel/testes/deconto-melhorias-telas.test.js`

**Interfaces:**
- Consumes: Task 1 (`ultimaFeita` lê `manutencoes[].planoItens`).
- Produces: `ajustarItensPlano(marcados?: string[])` (refaz as caixas quando muda o caminhão; sem argumento mantém as marcadas), `itensPlanoMarcados() -> string[]`; `manutencoes[].planoItens: string[]` (vazio para semirreboque).

- [ ] **Step 1: Escrever os testes que falham**
  - `manutenção com o item marcado zera o ciclo` — item vencido (passou do km); lança manutenção pela tela marcando o item, com km → `situacaoItem` `'ok'` e "faltam 10.000 km"; `#t-prev` "Em dia".
  - `manutenção marcada sem km recomeça no km da data` — sem km, data de hoje → falta = intervalo (não vencida).
  - `corrigir a manutenção tirando a marca volta o ciclo` — editar, desmarcar, salvar → `planoItens` `[]` no servidor e o item volta a `'vencida'`.
- [ ] **Step 2: Rodar e ver falhar** — FAIL (`#man-plano` não existe).
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** — PASS; rodar também `estoque-telas.test.js` (mexe no `f-man`) → PASS.
- [ ] **Step 5: Commit** — `DECONTO: manutenção marca os itens do plano e zera o ciclo`.

### Task 4: Vencimentos de cursos e laudos

**Files:**
- Modify: `sistema-carlise/frota.html` (`TIPOS_DOC` ganha `'Laudo do munck/guindauto (ART)'` antes de `'Outro'`; `TIPOS_CURSO`; `#doc-tipo` com todos os tipos e `ajustarDoc()` esconde os que não são do dono; `#doc-veic` usa a lista `donos-doc` (veículos + Motoristas `motorista:<id>`); `ROTULOS_DOC` dos novos; aviso do salvar com o nome do motorista; `classeVeic`/Excel com "Motorista"; bloco `#bloco-venc` na aba Documentos)
- Test: `painel/testes/deconto-melhorias-telas.test.js`

**Interfaces:**
- Produces: `TIPOS_CURSO = ['NR-11 (operador de munck)', 'NR-10 (linha viva)', 'NR-35 (trabalho em altura)', 'Direção defensiva', 'MOPP (produtos perigosos)']` (+ `'Outro'`, que já existe); `vencimentos() -> [{ quem, tipoDono: 'motorista'|'veiculo', nome, numero, data, sit: { nivel, cls, txt }, doc? , motoristaId? }]`; `renderVencimentos()` (filtros `#fv-quem`, `#fv-sit`; tabela `#t-venc`); `alertasMelhorias()` passa a incluir os cursos (vencido / até `avisosCfg().dias`).

- [ ] **Step 1: Escrever os testes que falham**
  - `curso do motorista com PDF avisa 30 dias antes e vencido` — pela tela: NR-11 do motorista, validade hoje+20, PDF → arquivo `onde: 'servidor'`; `#t-venc` "Vence em 20 dias"; Painel "NR-11 (operador de munck) de <nome> vence em 20 dias"; outro curso vencido → aviso "venceu"; motorista desligado não avisa; o curso não aparece em `#docs-grupos`.
  - `laudo do munck do caminhão com PDF e aviso` — "Laudo do munck/guindauto (ART)" vencido ontem com PDF → `#docs-grupos` e `#t-venc` "Venceu há 1 dia"; Painel "venceu".
  - `Excel de tudo com curso de motorista` — `planilhaTudo()` não lança erro e a aba Documentos tem o nome do motorista e "Motorista".
- [ ] **Step 2: Rodar e ver falhar** — FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** — PASS; rodar também `telas.test.js` (documento com PDF) → PASS.
- [ ] **Step 5: Commit** — `DECONTO: cursos dos motoristas, laudo do munck e lista Vencimentos`.

### Task 5: Consumo km/L e L/h com alerta

**Files:**
- Modify: `sistema-carlise/frota.html` (bloco `#bloco-consumo` na aba Abastecer, entre o formulário e a lista: tabela `#t-consumo` e gráfico `#gr-consumo` com `#cons-cam`)
- Test: `painel/testes/deconto-melhorias-telas.test.js`

**Interfaces:**
- Consumes: `consumos()` (já existe), `horasMunck`, `percentuais`.
- Produces: `consumoCam(camId) -> { ciclos: [{ id, data, km, litros, kml }], ultimo, media, nHist, pior, alerta, lh: { litros, horas, lh } | null }` — `media` = km ÷ litros dos tanques (sem o último) fechados nos 90 dias antes do último; `pior = (media − ultimo.kml) ÷ media`; `alerta = nHist >= 3 && pior >= desvio/100`; `renderConsumo()`; `alertasMelhorias()` inclui o desvio como `nivel 'aviso'`.

- [ ] **Step 1: Escrever os testes que falham**
  - `consumo: km/L entre dois "completou o tanque"` — cheio aos 10.000, parcial de 100 L, cheio aos 11.000 com 300 L → ciclo 2,50 km/l; `#t-consumo` "2,50 km/l".
  - `consumo: alerta com 20% pior e no mínimo 3 tanques` — 3 tanques a 2,50 e o último a 2,00 → `alerta true`, Painel "20% pior"; só 2 tanques antes → `false`; último a 2,05 (18%) → `false`.
  - `consumo: L/h do munck com horas no período` — 400 L de diesel e 20 h de operação nos 90 dias → `lh.lh === 20`; sem Controle → `lh === null`.
- [ ] **Step 2: Rodar e ver falhar** — FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** — PASS.
- [ ] **Step 5: Commit** — `DECONTO: consumo por caminhão, L/h do munck e alerta de desvio`.

### Task 6: Configurações, celular e README

**Files:**
- Modify: `sistema-carlise/frota.html` (`<section id="sec-config">` na aba Frota antes de Dados, `form#f-config` com `#cfg-breve` e `#cfg-desvio`, grava `config/percentuais`), `sistema-carlise/README.md`
- Test: `painel/testes/deconto-melhorias-telas.test.js`

**Interfaces:**
- Consumes: `percentuais()`.
- Produces: `preencherConfig()`, `salvarConfig()` (breve 1–99, desvio 1–90; erro em toast).

- [ ] **Step 1: Escrever os testes que falham**
  - `Configurações mudam os percentuais` — pela tela 80 e 10 → `config/percentuais` `{ breve: 80, desvio: 10 }`; item a 85% passa a "Em breve"; tanque 15% pior passa a avisar; 0 ou 150 → toast de erro e nada gravado.
  - `celular 390px: Preventiva, Abastecer, Documentos e Frota sem rolagem para o lado` — com dados das tarefas anteriores, `scrollWidth <= 390` em cada aba.
- [ ] **Step 2: Rodar e ver falhar** — FAIL.
- [ ] **Step 3: Implementar**; README: Preventiva, cursos/laudo/Vencimentos, Consumo e Configurações em poucas linhas.
- [ ] **Step 4: Rodar e ver passar** — PASS.
- [ ] **Step 5: Commit** — `DECONTO: Configurações dos percentuais, celular e README`.

### Task 7: Todas as suítes e revisão

- [ ] **Step 1:** rodar uma de cada vez: `servidor.test.js`, `estoque-servidor.test.js`, `backup-servidor.test.js` (`PORTA_TESTE_SRV=4399`), `telas.test.js`, `estoque-telas.test.js`, `backup-telas.test.js`, `deconto-melhorias-telas.test.js` (`PORTA_TESTE=4398`, `PW_CANAL=chrome`) → todas PASS.
- [ ] **Step 2:** revisão do branch inteiro por um revisor novo; corrigir o que for real; commit.
