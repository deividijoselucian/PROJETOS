# Checklist antes da operação — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O motorista, logado no app Ponto Deconto, faz o checklist do caminhão (OK / Não OK / Não se aplica; Não OK com foto ao vivo e comentário; km e horímetro se munck); cada Não OK vira pendência no DECONTO, que aparece na aba Checklist e no Painel de avisos e fecha com uma manutenção ligada ou com "resolvido" + observação; o Painel avisa o caminhão com agenda hoje no Controle e sem checklist.

**Architecture:** Regras puras num módulo novo `painel/servidor/checklist.js` (modelos padrão, modelos de cada caminhão, ligação funcionário↔motorista, leitura e conferência do envio), testáveis sem servidor, como `estoque.js`. `servidor.js` só cola: `GET/POST /ponto/checklist` dentro de `rotaPonto` (cookie `ponto`), `POST /frota/api/pendencias/<id>/resolver` (cookie do painel) e o modelo padrão injetado no `GET /frota/api/dados` quando ainda não foi salvo. No DECONTO, coleções novas `checklists` e `pendencias` com `soServidor` (como `pontos` do RH); os modelos e o "que modelo cada caminhão usa" ficam num documento `config/checklist`, editável. Fotos são arquivos do DECONTO (`arquivosDe.frota`).

**Tech Stack:** Node.js 18+ sem pacotes; HTML/JS sem dependências; `node:test` e Playwright (Chrome, câmera falsa por canvas, GPS do contexto).

**Spec:** `docs/superpowers/specs/2026-11-29-checklist-design.md`

## Global Constraints
- Respostas por item: `ok`, `nok`, `na`. **Não OK exige foto (câmera ao vivo) e comentário**; sem um dos dois o servidor recusa (400) e não grava nada.
- Foto: JPEG ou PNG conferido pelos bytes (`FOTO_OK`), até **3 MB** cada (`LIMITE_FOTO`); corpo do envio até **12 MB**; câmera de trás `facingMode: 'environment'`, ~1024 px, JPEG 0.8; nenhum `<input type=file>`.
- Data/hora do servidor no fuso de Xanxerê (`noFuso`); funcionário, nome e local vêm da sessão e do GPS, nunca do corpo. Local obrigatório como no ponto (`enableHighAccuracy`, 20 s).
- A rota de envio só aceita o cookie `ponto` (sessão ativa, senha já trocada); grava como o funcionário da sessão; a página só leva os caminhões ativos (`situacao !== 'fora'`: id, placa e apelido, modelos) e os modelos.
- `checklists` e `pendencias` são `soServidor` no DECONTO: PUT/DELETE/lote dão 403.
- Envio repetido (resposta perdida no 3G): o celular manda o mesmo `id` (`ck-` + 10 a 40 letras minúsculas/números); o servidor devolve o mesmo comprovante sem gravar de novo. No máximo **10** checklists por funcionário por dia.
- Ligação funcionário→motorista do DECONTO: CPF igual (se o motorista tiver `cpf`), senão nome igual (sem acento, sem diferença de maiúscula/espaço); sem ligação, `motoristaId: ''` e fica o nome do funcionário.
- Caminhão "munck": o que está marcado em `config/checklist.porCaminhao`; sem marcação, usa "Caminhão" e, se a placa estiver no Controle (fora da frota não conta), também "Munck". Horímetro obrigatório só com o modelo "munck".
- Para juntar com os outros agentes: aba, avisos e rotas em blocos próprios; mudanças de uma linha nos pontos comuns (lista de abas, `render`, `calcAlertas`, `COLS`).
- Portas: `checklist-servidor.test.js` usa `PORTA_TESTE_SRV + 4`; `checklist-telas.test.js` usa `PORTA_TESTE + 4`.

## Review Focus
1. Resposta perdida e o motorista toca "Enviar" de novo: não pode duplicar checklist nem pendências. → teste do `id` repetido na Task 2.
2. O dono muda o modelo enquanto o motorista preenche: item que o servidor espera e não veio → 400 "abra o checklist de novo", nada gravado. → Task 1.
3. Pendência ligada a uma manutenção que depois é apagada: a pendência volta a ficar aberta (o fechamento pela manutenção é calculado, não gravado). → Task 4.
4. O dono digita no modelo e chega um aviso ao vivo (outro navegador): o texto que ele está digitando não some. → Task 5 (o formulário só é preenchido de novo quando não foi mexido).
5. Funcionário que não é motorista no DECONTO (ajudante): envia normalmente, fica o nome dele e `motoristaId: ''`. → Task 1.

---

### Task 1: Regras do checklist (módulo puro)

**Files:**
- Create: `painel/servidor/checklist.js`
- Test: `painel/testes/checklist-servidor.test.js` (parte sem servidor)

**Interfaces:**
- Produces:
  - `MODELOS_PADRAO`: `{ id: 'checklist', modelos: [{ id: 'caminhao', nome: 'Caminhão', itens: [{ id, texto }] }, { id: 'munck', nome: 'Munck', itens }], porCaminhao: {} }`. Caminhão: pneus, luzes, freios, vazamentos, extintor, documentos, cinto, retrovisores e para-brisa, buzina e alarme de ré, óleo e água, painel sem alerta. Munck: patolas, cabo de aço, gancho e trava, mangueiras hidráulicas, comandos, limitador de carga, sinalização, óleo hidráulico, lança e pinos, cintas e acessórios.
  - `configChecklist(doc) → { modelos, porCaminhao }` — tolera lixo: sem `doc` ou sem modelos válidos, o padrão; item sem `id`/`texto` sai.
  - `normPlaca(p) → string`
  - `modelosDe(cfg, cam, ehMunck: boolean) → modelo[]`
  - `ligarMotorista(f, motoristas) → motoristaId | ''`
  - `estadoChecklist({ caminhoes, motoristas, config, caminhoesControle }, f) → { nome, caminhoes: [{ id, rotulo, modelos: [ids] }], modelos, sugerido }` (`sugerido`: o caminhão cujo `motoristaId` é o motorista ligado)
  - `lerEnvio(corpo, modelos, { FOTO_OK, LIMITE_FOTO }) → { status, erro } | { id, km, horimetro, lat, lon, precisao, itens: [{ modelo, id, texto, resp, comentario, buf, tipo }] }`

- [ ] **Step 1: testes que falham** — `node:test` sem servidor:
  - `configChecklist(null)` tem os modelos `caminhao` e `munck` com itens; um doc com `modelos: [{ id: 'caminhao', nome: 'Caminhão', itens: [{ id: 'x', texto: 'Item novo' }, { id: '', texto: 'sem id' }] }]` dá só o item `x`.
  - `modelosDe`: sem marcação → `['caminhao']`; `ehMunck` → `['caminhao','munck']`; `porCaminhao[c.id] = ['munck']` vence o padrão.
  - `ligarMotorista`: CPF com pontos igual → id; nome "JOSÉ  da silva" acha "Jose da Silva"; desligado não liga; nenhum → `''`.
  - `estadoChecklist`: não traz caminhão `fora`, nem renavam/chassi/obs; placa do Controle vira munck; `sugerido` é o caminhão do motorista ligado.
  - `lerEnvio`: tudo OK com km → itens com `resp`; item esperado faltando → 400 /abra o checklist de novo/; `nok` sem foto → 400 /foto/; `nok` sem comentário → 400 /coment/; foto que não é JPEG/PNG → 415; foto > 3 MB → 413; sem km → 400; munck sem horímetro → 400; sem lat/lon → 400 /localiza/; `id` fora do formato → 400.
- [ ] **Step 2:** `PORTA_TESTE_SRV=4499 node --test painel/testes/checklist-servidor.test.js` falha (módulo não existe).
- [ ] **Step 3:** implementar `checklist.js`.
- [ ] **Step 4:** rodar e ver passar.
- [ ] **Step 5:** commit "Checklist: regras (modelos, ligação do motorista, conferência do envio)".

### Task 2: Servidor — envio pelo app, pendência resolvida, dados

**Files:**
- Modify: `painel/servidor/sistemas.js` (frota ganha `checklists`, `pendencias`; `soServidor: ['checklists', 'pendencias']`)
- Modify: `painel/servidor/servidor.js` (bloco "Checklist" com `enviarChecklist`; 3 linhas em `rotaPonto`; rota de resolver; injeção do padrão em `dados`)
- Modify: `painel/servidor/paginas.js` (`paginaChecklist(estado)` mínima, completada na Task 3)
- Modify: `.github/workflows/painel-deconto.yml`, `painel/servidor/montar-pacote.sh`, `painel/servidor/instalar-no-servidor.sh` (`checklist.js`)
- Test: `painel/testes/checklist-servidor.test.js` (parte com servidor)

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `GET /ponto/checklist` → sem sessão ou com troca de senha pendente: 302 `/ponto/`; com sessão: `paginaChecklist(estadoChecklist(...))`.
  - `POST /ponto/checklist` JSON `{ id, caminhaoId, km, horimetro, lat, lon, precisao, itens: [{ modelo, id, resp, comentario, foto (base64) }] }` → `{ ok, id, placa, data, hora, pendencias }`; 401 sem sessão, 403 senha a trocar, 415 não JSON, 404 caminhão que não existe ou fora da frota, 429 passou de 10 no dia, 409 `id` de outro funcionário.
  - Registro `checklists`: `{ id, caminhaoId, placa, data, hora, em, funcionarioId, motorista, motoristaId, lat, lon, precisao, km, horimetro, modelos, itens: [{ modelo, id, texto, resp, comentario?, foto? }], origem: 'celular' }`.
  - Registro `pendencias`: `{ id: 'pd-…', checklistId, caminhaoId, placa, modelo, itemId, item, comentario, foto, data, hora, em, motorista, motoristaId, funcionarioId }` e, quando resolvida, `resolvida: { obs, por, em }`.
  - `POST /frota/api/pendencias/<id>/resolver` JSON `{ obs }` → `{ ok, pendencia }`; 400 sem observação, 404, 409 já resolvida.
  - `GET /frota/api/dados`: `config` traz `MODELOS_PADRAO` enquanto o dono não salvou o `config/checklist`.

- [ ] **Step 1: testes que falham** (servidor num processo filho, como `estoque-servidor.test.js`; funcionário e caminhões cadastrados pelas APIs do RH, DECONTO e Controle):
  - modelo padrão: `/frota/api/dados` tem `config/checklist` com `caminhao` e `munck`; `PUT /frota/api/dados/config/checklist` com item novo → a página `/ponto/checklist` mostra o item novo.
  - o motorista logado envia com um Não OK, foto e comentário → 200; o registro tem a hora do servidor, o funcionário da sessão (o `funcionarioId`/`motorista`/`data` do corpo não valem), lat/lon, km; uma pendência com a foto; a foto abre em `/frota/api/arquivos/<id>` como `image/jpeg`.
  - mesmo `id` de novo → 200 com o mesmo comprovante e nada novo no disco.
  - Não OK sem foto → 400 e nada gravado (nem foto no disco).
  - munck (placa no Controle) sem horímetro → 400; com → 200.
  - isolamento: a página do checklist não traz renavam, chassi, obs, caminhão fora da frota nem outro funcionário; o cookie `ponto` dá 401 em `/frota/api/dados`, `/frota/api/pendencias/x/resolver`, `/operacao/api/dados`, `/rh/api/dados`; o cookie do painel dá 401 em `POST /ponto/checklist`; caminhão fora da frota → 404.
  - `soServidor`: `PUT`/`DELETE /frota/api/dados/checklists/x`, `…/pendencias/x` e lote com `pendencias` → 403.
  - resolver: sem obs 400; com obs 200 e `resolvida.por === 'admin'`; de novo 409; id que não existe 404.
  - limite: 11º checklist do dia → 429.
- [ ] **Step 2:** rodar e ver falhar.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar `checklist-servidor` e `servidor` (nada antigo quebra) e ver passar.
- [ ] **Step 5:** commit "Checklist: envio pelo app do ponto e pendências no servidor".

### Task 3: Tela do checklist no app do ponto

**Files:**
- Modify: `painel/servidor/paginas.js` (`JS_CAMERA` com `local()`, `comoLiberar()`, `quadro(video)`, usado pelo ponto e pelo checklist; botão `#ir-checklist` no app; `paginaChecklist` completa)
- Test: `painel/testes/checklist-telas.test.js` (novo; setup como `estoque-telas.test.js`)

**Interfaces:**
- Consumes: rotas da Task 2.
- Produces (seletores): `#ir-checklist` (no app do ponto), `#ck-cam`, `#ck-itens` com `fieldset.ck-item[data-k="<modelo>:<item>"]`, rádios `value="ok|nok|na"`, `.ck-com`, `button.ck-foto`, `img.ck-mini`, `#camera` com `video#video`, `#tirar`, `#cancelar`; `#ck-km`, `#ck-hor-box`/`#ck-hor`, `#ck-enviar`, `#msg`, `#comprovante`/`#comp-tipo`.

- [ ] **Step 1: teste que falha** (celular 390 px, câmera falsa por canvas, GPS do contexto): do app do ponto toca "Checklist do caminhão", escolhe o caminhão munck (aparece o horímetro), marca tudo OK e um Não OK; enviar sem foto → mensagem com "foto" e nada gravado; tira a foto (câmera `environment`), escreve o comentário, km e horímetro → comprovante "Checklist enviado"; sem rolagem para o lado; sem `input[type=file]`; a foto gravada tem 1024 px no lado maior. Câmera recusada → mensagem com "Android" e "iPhone". O fluxo do ponto (telas.test.js) continua passando.
- [ ] **Step 2:** rodar e ver falhar.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar `checklist-telas` e `telas` e ver passar.
- [ ] **Step 5:** commit "Checklist: tela no app do ponto (câmera de trás, foto no Não OK)".

### Task 4: DECONTO — aba Checklist com pendências e histórico, avisos no Painel

**Files:**
- Modify: `sistema-carlise/frota.html` — uma aba `#checklist` (some fora do Painel Deconto), `<section id="v-checklist">`, um `<input type="hidden" name="pendenciaId">` no `f-man`, um bloco de JS "Checklist" (render, eventos próprios com `data-ck`, `alertasChecklist()`), linhas de uma só mudança em `COLS_SERVIDOR`/`baixarDoServidor`/`aplicarAviso`, `rotear`, `render`, `calcAlertas` e `rotNivel`.
- Test: `painel/testes/checklist-telas.test.js`

**Interfaces:**
- Consumes: registros da Task 2; `POST api/pendencias/<id>/resolver`.
- Produces: `#ck-pendencias` (cada pendência `[data-pend="<id>"]` com `[data-ck="manut"]`, `[data-ck="resolver"]`, `.ck-obs`, `[data-ck="resolver-ok"]`), `#t-checklists` com `[data-ck="ver"]` e `#ck-detalhe`, `#ck-f-cam`, `#ck-f-dia`; nível de aviso `checklist` (pílula "Checklist"); pendência fechada por manutenção = existe manutenção com `pendenciaId === p.id` e o mesmo caminhão.

- [ ] **Step 1: teste que falha**: com um checklist enviado pela API (2 Não OK), a aba Checklist mostra as duas pendências com foto; o Painel mostra as duas em "Precisa de atenção"; "Resolvido" sem observação avisa e não fecha; com observação fecha; "Lançar manutenção" abre a Manutenção com o caminhão, "Corretiva (quebra)" e o item na descrição; salvar fecha a pendência e o aviso some do Painel; apagar essa manutenção reabre a pendência; o histórico filtra por caminhão e dia e mostra as fotos ao abrir.
- [ ] **Step 2:** rodar e ver falhar.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar `checklist-telas` e `telas` e ver passar.
- [ ] **Step 5:** commit "Checklist no DECONTO: pendências, histórico e avisos".

### Task 5: Modelos editáveis, modelo de cada caminhão e "sem checklist hoje"

**Files:**
- Modify: `sistema-carlise/frota.html` (bloco Checklist: `#f-ck-modelos` com um `textarea[data-modelo]` por modelo, um item por linha; `#t-ck-cam` com `input[data-ck-cam][data-modelo]`; leitura de `/operacao/api/dados` ao abrir e a cada 5 minutos para a agenda do dia e as placas do Controle)
- Modify: `painel/README.md` (uma linha sobre o checklist)
- Test: `painel/testes/checklist-telas.test.js`

**Interfaces:**
- Consumes: `config/checklist` (Task 1/2), agenda do Controle (`caminhaoId`, `data`, `dataFim`, `situacao`, `cliente`).
- Produces: aviso nível `aviso` "… tem operação agendada hoje … e ainda não tem checklist."

- [ ] **Step 1: teste que falha**: o dono acrescenta "Tacógrafo" ao modelo Caminhão e salva → o motorista vê o item; um aviso ao vivo enquanto ele digita não apaga o texto; desmarca "Munck" de um caminhão do Controle → o motorista não vê mais os itens do munck; caminhão com agenda hoje no Controle e sem checklist → aviso no Painel; depois do checklist pela API, o aviso some; agenda cancelada ou de outro dia não avisa; aba Checklist em 390 px sem rolagem para o lado; nenhum erro de página.
- [ ] **Step 2:** rodar e ver falhar.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar `checklist-telas` e ver passar.
- [ ] **Step 5:** commit "Checklist: modelos editáveis e aviso de caminhão sem checklist hoje".

### Task 6: Todas as suítes e revisão final
- [ ] Rodar uma de cada vez: `servidor`, `estoque-servidor`, `backup-servidor`, `checklist-servidor`, `telas`, `estoque-telas`, `backup-telas`, `checklist-telas`.
- [ ] Revisor novo no branch inteiro; corrigir o que for real; commit.
