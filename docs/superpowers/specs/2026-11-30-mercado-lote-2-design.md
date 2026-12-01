# Lote 2 de funções do mercado — design curto (10 funções)

**Data:** 2026-11-30 · Escolha do dono: "Fazer todas" (as 10 da segunda lista). Construir e publicar
sem pedir OK a cada passo. Cada função é feita por um agente, em ramo próprio, a partir do mesmo
commit; depois os ramos são juntados. As decisões abaixo são minhas (o dono passou o "como").

## Regras comuns (valem para as 10)
- **Valores calculados, não copiados.** Como já é feito no Financeiro (`auto()` em
  `painel/servidor/financeiro.js`), no Estoque (`estoque.js`) e na Jornada (`jornada.js`).
- **Siga o padrão que já existe:**
  - aba nova no DECONTO: copie o jeito da aba Multas (`sistema-carlise/frota.html`);
  - aba nova no RH: copie a aba Jornada (`rh/rh.html`);
  - coisa mandada pelo celular: copie o checklist e as marcações de jornada (`paginas.js` e
    `servidor.js`: `enviarChecklist`, `marcarJornada`), com coleção `soServidor`;
  - avisos: no Painel de avisos do próprio sistema.
- **Mexa pouco nos arquivos que todos mexem.** Dez ramos vão ser juntados:
  - botão de aba novo vai no fim da lista de abas; seção nova vai depois da última seção;
  - não reformate nem mude de lugar código que já existe;
  - coleção nova: uma palavra a mais em `cols` (e `soServidor`, se for o caso) em `sistemas.js`.
- **Módulo novo do servidor** (`painel/servidor/<nome>.js`): entra em `montar-pacote.sh` (cp),
  `instalar-no-servidor.sh` (checa se o arquivo existe) e `.github/workflows/painel-deconto.yml`
  (`node --check` e a suíte `-servidor` no `node --test`).
- **Repositório público:** nada de dado pessoal real em teste, commit ou exemplo. Use nomes
  inventados ("Motorista Teste", "Cliente Exemplo").
- **Testes:** `node:test` + Playwright, um arquivo novo por função em `painel/testes/` (veja a porta
  de cada uma abaixo; as suítes somam a porta ao `PORTA_TESTE`/`PORTA_TESTE_SRV`, como as outras).
  As 16 suítes que já existem continuam passando.

## 1. Orçamento que vira agenda (Controle de Operação)
- Aba **Orçamentos** em `munck/munck.html` (publicada como `operacao.html`), coleção `orcamentos`.
- Campos: cliente (mesma lista de clientes), contato, serviço, caminhão (opcional), Destino A/B
  (mesmas sugestões de cidade), data prevista, preço por hora, hora mínima, deslocamento (R$ fixo),
  valor fixo (opcional, no lugar da conta por hora), validade da proposta, observação.
- Situação: rascunho → enviado → aprovado / recusado; "vencido" é calculado pela validade.
- **Imprimir/PDF** (tela de impressão do navegador) para mandar ao cliente.
- **Aprovado → Agendar:** cria o item da agenda já preenchido, com `orcamentoId`.
- Na operação lançada de um serviço que veio de orçamento: "Valor pelo orçamento: R$ X
  (Y h × R$ Z, mínimo W h, + deslocamento)", com botão para pôr no campo valor. A pessoa confere.
- Teste: `orcamentos-telas.test.js`, porta +8.
- Fora: contrato mensal, assinatura do cliente, envio por e-mail.

## 2. Despesas de viagem pelo app (app do ponto + Financeiro)
- No app do ponto, qualquer funcionário logado tem o botão **Despesa**, também depois da Saída
  (um pedágio pode ser pago depois de bater o ponto): tipo (pedágio, refeição,
  borracharia, hospedagem, outro), valor, foto do recibo (obrigatória), observação. Gravada pelo
  servidor com hora e GPS (se houver). Limite por dia, como o checklist.
- Coleção `despesas` no Financeiro (`soServidor`). Rota própria para o escritório **aprovar** ou
  **recusar** (com motivo).
- Aba **Despesas** no `financeiro/financeiro.html`: lista com foto, filtros e Excel.
- Aprovada → **conta a pagar** sozinha (categoria "Despesas de viagem", pessoa = funcionário,
  reembolso), pelo mesmo caminho do `auto()`.
- **Acerto do mês** por funcionário: aprovadas, recusadas e total a reembolsar.
- Teste: `despesas-servidor.test.js` (+10) e `despesas-telas.test.js` (+10).
- Fora: adiantamento de viagem, cartão corporativo.

## 3. Portal do cliente (`/cliente/`)
- Entrada própria: usuário e senha do cliente, separada do Painel. Cookie `cliente` com
  `Path=/cliente`, HttpOnly. Senha com o mesmo scrypt e sal do servidor. Limite de tentativas
  como o `/api/entrar`.
- Acessos em `data/cliente-acessos.json` e sessões em `data/cliente-sessoes.json`, fora das
  coleções, como as senhas do ponto.
- **Quem cria:** só o admin, no Controle de Operação, aba Cadastro, seção "Acesso dos clientes".
  Escolhe o nome do cliente (igual ao das operações), o usuário, e o servidor gera a senha. A senha
  aparece uma vez. Também dá para desligar o acesso ou gerar senha nova.
- **O que o cliente vê** (só leitura, filtrado no servidor pelo nome do cliente, sem diferença de
  maiúscula, minúscula ou espaço):
  - próximos serviços da agenda;
  - operações: data, placa, de onde para onde, horas, km, valor;
  - situação: pago, ou a receber com o vencimento de 30 dias (`PRAZO_RECEBER_DIAS`).
- **Nunca mostra** observação interna, motorista, custos nem outro cliente.
- Teste: `portal-servidor.test.js` (+12) e `portal-telas.test.js` (+12). Os testes do servidor
  provam que um cliente não vê o outro e que sem sessão a resposta é 401.
- Fora: pagar pelo portal, orçamentos no portal, cliente com várias empresas.

## 4. Taxa de uso de cada caminhão (Relatórios)
- Em `relatorios/relatorios.html`, nova seção **Uso da frota**, no mês escolhido.
- Por caminhão:
  - dias trabalhados = dias com dia lançado no DECONTO ou operação no Controle, sem repetir;
  - dias disponíveis = dias do mês sem os domingos;
  - **taxa** = dias trabalhados ÷ dias disponíveis;
  - horas de munck no mês, pelo horímetro das operações.
- Ordem: do menos usado para o mais usado. Abaixo de 50%: "sobrando". Acima de 90%: "no limite".
- Teste: `uso-frota-telas.test.js`, porta +14.

## 5. Acessórios de içamento (DECONTO)
- Aba **Acessórios** em `frota.html`, coleção `acessorios`.
- Campos: tipo (cinta, manilha, corrente, gancho, estropo, balancim, moitão, outro),
  identificação/nº, capacidade (t), fabricante, caminhão onde fica, certificado ou laudo (PDF),
  validade do fabricante, periodicidade da inspeção (dias, padrão 90), situação (em uso /
  reprovado, fora de uso).
- **Inspeções** dentro do item: data, resultado (aprovado / reprovado), quem fez, observação,
  foto. Reprovado → o item vai para "fora de uso".
- Próxima inspeção = última inspeção + periodicidade.
- Avisos no Painel do DECONTO: inspeção vencendo em até 7 dias ou vencida, validade vencendo em
  até 30 dias ou vencida. Itens fora de uso não dão aviso.
- Filtros, Excel e backup (rota genérica).
- Teste: `acessorios-telas.test.js`, porta +16.

## 6. Sinistros e acidentes (DECONTO)
- Aba **Sinistros** em `frota.html`, coleção `sinistros`.
- Campos: veículo, data e hora, local, motorista (sugerido como nas Multas: reuse a mesma
  função), tipo (colisão, tombamento, avaria no munck, dano a terceiro, dano à carga, roubo ou
  furto, outro), descrição, terceiro envolvido, nº do boletim de ocorrência, seguro acionado
  (sim/não, nº do sinistro na seguradora), franquia (R$), valor a receber de terceiro ou
  seguradora (R$), fotos e PDFs (arquivos do DECONTO), situação (aberto → em conserto → com a
  seguradora → encerrado).
- **Custo:**
  - o conserto é lançado como Manutenção, que ganha o campo opcional "Sinistro". Assim ele já
    entra nos Relatórios e no Financeiro, sem contar duas vezes;
  - a aba mostra a franquia + as manutenções ligadas − o valor a receber.
- **Financeiro:** franquia = conta a pagar (empresa do caminhão, categoria "Sinistros");
  valor a receber = conta a receber. As duas pelo `auto()`, com link para `/frota/#sinistros`.
- Teste: `sinistros-telas.test.js` (+18) e um teste no `financeiro-servidor.test.js`.

## 7. Banco de horas (RH)
- Aba **Banco de horas** em `rh.html`.
- Por funcionário e mês:
  - horas trabalhadas, com a mesma conta do relatório do mês (`relatorioMes`);
  - menos a jornada do cadastro (`fu-jornada`), nos dias úteis (seg–sex; sábado se a jornada do
    cadastro disser);
  - saldo do mês e **saldo acumulado**.
- **Lançamentos** com justificativa, na coleção `bancohoras` do RH: folga compensada (tira
  horas), horas pagas na folha (zera ou tira), ajuste. Quem lançou e quando ficam gravados.
- Aviso: saldo acima de 40 h positivo ou abaixo de −10 h (limites em Configurações do RH).
- Excel do mês.
- Teste: `banco-horas-telas.test.js`, porta +20.
- Fora: regra de acordo coletivo, prazo de 6 meses de compensação.

## 8. Ficha de EPI (RH + app do ponto)
- Aba **EPI** em `rh.html`, coleções `epis` (catálogo: nome, nº do CA, validade do CA, troca a
  cada N dias) e `entregas` (funcionário, EPI, quantidade, data, motivo: primeira, troca, perda,
  dano).
- **Confirmação pelo celular:**
  - o funcionário vê no app do ponto as entregas pendentes e toca **Recebi**;
  - o servidor grava a hora e o GPS; vale como assinatura eletrônica (entrou com CPF e senha;
    NR-6 aceita sistema eletrônico);
  - a confirmação é `soServidor` (coleção `confirmacoesepi`).
- **Ficha de EPI** por funcionário para imprimir: entregas, CA, datas e confirmações.
- Avisos: CA vencido, troca vencendo em até 15 dias, entrega sem confirmação há mais de 7 dias.
- Teste: `epi-servidor.test.js` (+22) e `epi-telas.test.js` (+22).
- Fora: baixa no Estoque, assinatura desenhada na tela.

## 9. Férias (RH)
- Cadastro do funcionário ganha **data de admissão** (`fu-admissao`).
- Aba **Férias** em `rh.html`, coleção `ferias` (funcionário, início, dias, abono de 10 dias
  sim/não, observação).
- Por funcionário:
  - períodos aquisitivos (12 meses a partir da admissão) e o período concessivo (os 12 meses
    seguintes);
  - dias de direito (30), tirados e saldo de cada período.
- Avisos:
  - concessivo terminando em até 60 dias com saldo;
  - férias vencidas (passou do concessivo com saldo: a CLT manda pagar em dobro);
  - aviso de férias a dar (faltam 30 dias ou menos para o início; CLT art. 135).
- No relatório do ponto, dia de férias aparece como "Férias", não como falta.
- Teste: `ferias-telas.test.js`, porta +24.
- Fora: cálculo do valor das férias, faltas que reduzem dias (art. 130).

## 10. Nota do motorista (Relatórios, só admin)
- Em `relatorios/relatorios.html`, seção **Nota do motorista**, nos últimos 3 meses.
- Começa em 100 e perde pontos:
  - −5 por ponto de multa (multas do DECONTO, sem as canceladas);
  - −5 por item reprovado no checklist;
  - −3 por alerta de jornada (`/rh/api/jornada`), se o motorista tem a caixa marcada no RH;
  - −10 se o consumo (km/L) dos dias em que ele dirigiu ficou mais de 15% abaixo da média do
    caminhão.
- Mínimo 0. Ranking com o detalhe de cada desconto e Excel.
- O motorista do DECONTO e o funcionário do RH são ligados pelo nome (sem diferença de
  maiúscula, minúscula ou acento). Quem não tiver par simplesmente fica sem a parte da jornada.
- Teste: `nota-motorista-telas.test.js`, porta +26.
