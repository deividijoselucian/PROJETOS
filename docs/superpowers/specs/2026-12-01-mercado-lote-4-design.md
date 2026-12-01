# Lote 4 de funções do mercado — design curto (8 funções)

**Data:** 2026-12-01 · Pedido do dono: "só faz RH e o dinheiro e a gestão" da lista de 11 (não fazer
Operação e munck: plano de içamento, app do motorista, agenda visual). Construir e publicar sem pedir
OK a cada passo. Um agente por função, ramo próprio a partir do mesmo commit, depois a junção. As
decisões abaixo são minhas.

## Regras comuns
- Valem as "Regras comuns" de `2026-11-30-mercado-lote-2-design.md` e as lições do lote 3
  (`2026-12-01-mercado-lote-3-design.md`):
  - prefixo da função em todo nome novo de alto nível;
  - teste acha a aba pelo `data-aba`;
  - nada de porta que o Chrome recusa.
- **Hoje só existe um usuário, o admin.** Não há tela de usuários: a função 2 cria essa tela.

## Gestão

### 1. Painel do dono (prefixo `dono`)
- Sistema novo **só do admin**: `{ id: 'dono', numero: 9, nome: 'Painel do dono', soAdmin: true,
  pagina: 'dono.html', cols: [] }`. Página `dono/dono.html` (entra no `montar-pacote.sh`).
- **Uma rota do servidor monta o resumo**, `GET /dono/api/resumo`. A conta fica num módulo novo
  `painel/servidor/dono.js` (função pura, com testes) e reaproveita o `financeiro.js`.
- **Cartões, cada um com link para a aba de onde vem:**
  - **Dinheiro**, a partir das contas de `calcularFinanceiro`: a receber vencido (total e quantas),
    a receber nos próximos 7 dias, a pagar vencido, a pagar nos próximos 7 dias, e recebido − pago
    do mês (`fluxoDoMes`).
  - **Frota:** caminhões por situação (rodando, parado, na oficina, fora), OS abertas, documentos
    vencidos ou vencendo em 30 dias, e multas aguardando indicação com prazo em até 7 dias.
  - **Operação:** serviços da agenda hoje e amanhã, orçamentos enviados esperando resposta,
    boletins enviados sem assinatura.
  - **Pessoas:** quantos bateram a Entrada hoje dos ativos, despesas para aprovar, férias vencidas.
- Coleção que ainda não existe (ou vem vazia) mostra 0. O módulo não pode quebrar por falta de dado.
- **Teste:** `dono-servidor.test.js` (+36) e `dono-telas.test.js` (+36).

### 2. Usuários e permissões (prefixo `usu`)
- **Tela "Usuários" na página inicial**, só para o admin, no bloco de admin onde já está o backup.
- **O que o admin faz:**
  - criar usuário (nome, usuário). O servidor gera a senha e mostra uma vez, como no Portal do
    cliente;
  - marcar **quais sistemas** a pessoa abre. Por padrão, todos que não são só do admin;
  - desligar e religar a pessoa, e gerar senha nova;
  - tornar admin ou não. O último admin não pode deixar de ser admin nem ser desligado.
- **Guardado em `usuarios.json`**, com os campos novos `sistemas` (lista de ids) e `ativo`. Quem
  não tem `sistemas` abre todos, como hoje. Desligar ou trocar a senha derruba as sessões da pessoa.
- **O servidor confere em todo lugar:**
  - sistema fora da lista: 403 na API e volta à página inicial na tela;
  - os cartões da página inicial e o `/api/eu` só mostram os permitidos.
- **Páginas que leem outro sistema** (por exemplo o DECONTO lendo o Controle) continuam abrindo
  quando a pessoa não tem acesso ao outro. Só a parte que depende dele fica de fora, sem erro.
  Teste isso com um usuário sem o Controle.
- **Teste:** `usuarios-servidor.test.js` (+38) e `usuarios-telas.test.js` (+38).

### 3. Histórico de alterações (prefixo `hist`)
- **Toda gravação fica registrada:** a API genérica, o lote, as rotas próprias, o celular do ponto
  e o portal do cliente.
- **O registro:** `{ em, quem, origem, sistema, col, id, acao: 'criou'|'mudou'|'apagou', antes,
  depois }`.
  - `quem` é o usuário do painel, ou "celular: <funcionário>", ou "portal: <usuário>".
  - O jeito mais simples é o `banco.js` avisar quem gravou com o antes e o depois.
- **Guardado** em `data/historico/AAAA-MM.jsonl`, um arquivo por mês, só acrescentando.
  - Texto maior que 2 KB vai cortado (por exemplo assinatura em data URL).
  - Arquivos com mais de 24 meses são apagados.
- **Sistema novo só do admin:** `{ id: 'historico', numero: 10, nome: 'Histórico de alterações',
  soAdmin: true, pagina: 'historico.html', cols: [] }`, com a página `historico/historico.html`.
  - Filtros: sistema, coleção, quem, período e id.
  - Cada linha mostra só os campos que mudaram (antes → depois).
- **Teste:** `historico-servidor.test.js` (+40) e `historico-telas.test.js` (+40).

## Dinheiro

### 4. Contas recorrentes (Financeiro, prefixo `recor`)
- **Aba "Recorrentes"** no `financeiro/financeiro.html`, coleção `recorrentes` do Financeiro.
- **Campos:** pagar ou receber, descrição, categoria, empresa, pessoa, valor, dia do vencimento,
  mês de início, e mês do fim ou número de parcelas (vazio = sem fim).
- **As contas de cada mês são calculadas** em `financeiro.js`, do início até o mês que vem.
  - O id é `auto:financeiro:recorrentes:<id>:<AAAA-MM>`.
  - Dia 31 em mês curto vira o último dia do mês.
  - Paga-se pelo "Pagar" de sempre (o registro "a prazo" que já existe).
- **Mudar o valor** vale para os meses ainda não pagos.
- **Encerrar** põe o mês do fim. Não se apaga recorrente com mês já pago.
- **Teste:** `recorrentes-telas.test.js` (+42) e um teste no `financeiro-servidor.test.js`.

### 5. Cobrança de atrasados (Financeiro, prefixo `cob`)
- **Aba "Cobrança"** no Financeiro, com as contas **a receber vencidas** agrupadas por pessoa:
  total, quantas e dias do atraso mais antigo.
- **Contato de cobrança** por cliente, na coleção `contatos` do Financeiro: telefone com DDD,
  e-mail e observação.
- **Botão WhatsApp:**
  - abre `https://wa.me/55<telefone>?text=<mensagem>` com a mensagem pronta: lista das contas, os
    valores e o total;
  - tem também "Copiar mensagem";
  - sem telefone, o botão pede para cadastrar.
- **Registro de cobrança**, na coleção `cobrancas`: data, como (WhatsApp, ligação, e-mail,
  pessoalmente), observação e "prometeu pagar em" (data).
  - Promessa vencida e ainda sem pagamento: aviso na aba.
- **Teste:** `cobranca-telas.test.js` (+44).

### 6. Contrato mensal de locação (Controle + Financeiro + Relatórios, prefixo `ctr`)
- **Aba "Contratos"** em `munck/munck.html`, coleção `contratos` do Controle.
- **Campos:** cliente, caminhão, início, fim (vazio = sem fim), valor mensal, horas incluídas no
  mês, valor da hora excedente, dia do vencimento no mês seguinte (padrão 10) e observação.
- **Fechamento de cada mês (calculado):**
  - horas usadas = horas do horímetro das operações daquele cliente e caminhão no mês;
  - valor = mensal + (horas usadas − incluídas, se passar) × hora excedente;
  - no mês de início ou de fim pela metade, o mensal e as horas incluídas ficam proporcionais aos
    dias;
  - a aba mostra o fechamento mês a mês.
- **Financeiro:** cada mês fechado (o mês já acabou) vira conta a receber, com vencimento no dia
  escolhido do mês seguinte.
- **Sem cobrar duas vezes:** as operações daquele cliente e caminhão dentro de um contrato ativo
  **não** viram conta a receber própria nem somam no faturado. O contrato soma.
  - **Relatórios:** o faturado do caminhão no mês recebe o valor do contrato daquele mês.
  - A operação dentro do contrato mostra "no contrato" no Controle.
- **Teste:** `contratos-telas.test.js` (+46), um teste no `financeiro-servidor.test.js` e o
  conferido em `relatorios-telas.test.js`.

## RH

### 7. Atestados e feriados (prefixo `atf`)
- **Aba "Feriados e atestados"** em `rh/rh.html`.
- **Feriados** (coleção `feriados`):
  - campos: data, nome e tipo (nacional, estadual, municipal, ponto facultativo);
  - o botão "Pôr os nacionais de AAAA" calcula os fixos e os móveis, que dependem da Páscoa
    (Sexta-feira Santa; Carnaval e Corpus Christi como ponto facultativo). Os municipais a pessoa
    lança;
  - o ponto facultativo **não** dispensa o dia, a menos que a pessoa marque "a empresa dispensa".
- **Atestados** (coleção `atestados`):
  - campos: funcionário, de, até, tipo (atestado médico, licença, falta justificada, declaração
    de horas), horas (só na declaração de horas), observação e arquivo (foto ou PDF, arquivos do
    RH).
- **Efeito:**
  - no relatório do mês, o dia aparece como "Feriado: nome" ou "Atestado" em vez de falta;
  - no banco de horas (`devidoNoDia`), feriado e atestado de dia inteiro não devem horas, e a
    declaração de horas tira as horas do devido.
- **Teste:** `atestados-telas.test.js` (+48).

### 8. ASO e exames (prefixo `aso`)
- **Aba "Exames"** em `rh/rh.html`, coleção `exames`.
- **Campos:** funcionário, tipo (admissional, periódico, retorno ao trabalho, mudança de risco,
  demissional), data, resultado (apto, inapto, apto com restrição), clínica ou médico, validade
  (padrão 12 meses no periódico e no admissional) e PDF (arquivos do RH).
- **Avisos** onde o RH já mostra os seus (como as férias):
  - exame vencendo em até 30 dias ou vencido;
  - funcionário ativo sem nenhum exame;
  - inapto.

  Desligado não avisa.
- **Teste:** `exames-telas.test.js` (+50).
