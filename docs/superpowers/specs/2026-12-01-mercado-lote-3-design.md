# Lote 3 de funções do mercado — design curto (4 funções)

**Data:** 2026-12-01 · Pedido do dono: "fazer os outros 4 também" (as 4 da primeira lista). Construir e
publicar sem pedir OK a cada passo. Cada função é feita por um agente, em ramo próprio, a partir do
mesmo commit; depois os ramos são juntados. As decisões abaixo são minhas.

## Regras comuns
- Valem as "Regras comuns" de `2026-11-30-mercado-lote-2-design.md`: valores calculados, seguir o
  padrão que já existe, mexer pouco nos arquivos que todos mexem, módulo novo no pacote e no
  workflow, nada de dado pessoal real, testes `node:test` + Playwright.
- **Lições da junção do lote 2:**
  - funções e constantes novas de alto nível levam um prefixo da função (`bol`, `pneu`, `os`, `rec`).
    Dois ramos que criam o mesmo nome (`nDias`) derrubam a página sem conflito no merge;
  - teste não supõe a posição da aba ("a última aba"): acha a aba pelo `data-aba`;
  - nunca use porta que o Chrome recusa (6000, 5060, 5061, 6665–6669).

## 1. Boletim de medição (Controle de Operação + Portal do cliente)
- Aba **Boletins** em `munck/munck.html`, coleção `boletins` do sistema `operacao`.
- **Gerar:** cliente + período (de/até).
  - Entram as operações (coleção `km`) desse cliente no período que ainda não estão em outro boletim
    que não foi cancelado.
  - Cada linha: data, placa, de onde para onde, horímetro inicial e final, horas, horas cobradas, km,
    deslocamento e valor.
  - Operação que veio de agenda com orçamento usa as regras do orçamento (`valorPeloOrcamento`, hora
    mínima e deslocamento). As outras usam o valor da própria operação.
  - O boletim mostra o total.
- **O boletim congela o que foi enviado.** É um documento que o cliente assina, então as linhas
  ficam copiadas no registro (exceção consciente ao "calculado, não copiado"):
  - rascunho: pode recalcular;
  - enviado e assinado: não muda.
- **Número:** BM-AAAA-NNN.
- **Situação:** rascunho → enviado → assinado. Cancelado (com motivo) a partir de qualquer uma.
- **Imprimir/PDF** como o orçamento, com o espaço da assinatura ou a assinatura feita.
- **Assinatura**, em dois jeitos:
  - **Na tela, presencial:** "Assinar na tela" abre uma área para desenhar com o dedo, mais o nome e
    o documento de quem assina. Grava a imagem (PNG em data URL, até 200 KB), o nome, o documento, a
    data e a hora, com origem "presencial".
  - **Pelo Portal do cliente:** o boletim enviado aparece no portal só para aquele cliente, que
    confere e assina com a mesma área de desenho e o nome. A rota é do servidor (por exemplo
    `POST /cliente/boletins/<id>/assinar`). Ela confere que o boletim é do cliente da sessão, que
    está enviado e que ainda não foi assinado. Grava a hora do servidor e o IP, com origem "portal".
- Assinado não muda mais.
- **Teste:**
  - `boletins-telas.test.js` (+28);
  - `boletins-servidor.test.js` (+28), que prova que um cliente não vê nem assina o boletim de outro.
- **Fora:** envio por e-mail, nota fiscal.

## 2. Pneu por número de fogo (DECONTO)
- Aba **Pneus** em `sistema-carlise/frota.html`, coleção `pneus`.
- **Cadastro:** número de fogo (único), marca, modelo, medida, DOT, novo ou recapado, data e valor
  da compra, fornecedor, sulco inicial (mm).
- **Movimentos dentro do pneu** (lista `movs`):
  - montar (veículo, posição, km do veículo);
  - desmontar (km, motivo);
  - rodízio (desmonta e monta em outra posição no mesmo ato);
  - recapagem (enviado em, voltou em, custo, recapadora);
  - sucata (data, motivo).
- **Medição de sulco:** data, mm e km.
- **Situação calculada:** estoque, montado, na recapagem, sucata.
- **Posições:**
  - por eixo e lado (interno/externo nos eixos de rodado duplo) e estepe;
  - caminhão e semirreboque têm os seus eixos;
  - um lugar tem um pneu só, e um pneu está num lugar só.
- **Mapa do veículo:** escolhendo o veículo, mostra as posições e o pneu de cada uma.
- **Km rodado:** soma dos períodos montado, pelo km do veículo na montagem e na desmontagem.
  - Pneu montado agora: usa o `kmAtual` do veículo.
  - Semirreboque: soma o km dos dias em que estava engatado (o conjunto do dia).
- **Custo por km** = (compra + recapagens) ÷ km rodado.
- **Avisos:**
  - sulco no limite ou abaixo (Configurações; padrão 3 mm, o mínimo legal é 1,6 mm);
  - pneu montado sem medição de sulco há mais de 90 dias.
- Lista com filtros e Excel.
- A "troca de pneu" que já existe (coleção `trocas`) fica como está.
- **Teste:** `pneus-telas.test.js` (+30).
- **Fora:** pressão, ligação com o Estoque.

## 3. Ordem de serviço da oficina (DECONTO)
- Aba **Oficina** em `frota.html`, coleção `os`.
- **Abrir:**
  - campos: veículo, data, km, o que foi pedido, oficina (interna ou o nome da externa), previsão de
    saída e sinistro (opcional);
  - número OS-AAAA-NNN;
  - o veículo fica **Na oficina** (`situacao: 'oficina'`), e a OS guarda a situação de antes.
- **Durante:**
  - itens: peças do Estoque (material e quantidade, como as peças da Manutenção), peças compradas
    fora (descrição, valor) e mão de obra (descrição, valor);
  - situação: aberta → em andamento → aguardando peça.
- **Fechar:**
  - campos: data e km;
  - vira um registro de **Manutenção**, no mesmo formato do formulário, com `osId`;
  - o valor da manutenção é a mão de obra mais as peças de fora;
  - as peças do Estoque vão para a lista de peças da manutenção, e o sinistro, se houver, também;
  - o veículo volta à situação de antes.

  Assim o Estoque baixa as peças e o Financeiro lança a despesa pelos caminhos que já existem. A OS
  fechada só é lida; um erro se corrige na manutenção.
- **Imprimir** a OS para a oficina.
- **Avisos:** OS aberta há mais de 7 dias; previsão de saída vencida.
- **Teste:** `os-telas.test.js` (+32).

## 4. Receita do DECONTO (DECONTO + Relatórios + Financeiro)
- **Formulário do Dia** ganha três campos:
  - cliente: lista com os clientes do Controle e os já usados no DECONTO;
  - valor faturado do dia (R$);
  - recebido em (data).
- O cadastro do caminhão ganha **valor da diária (R$)**, que preenche o valor do dia. A pessoa pode
  trocar.
- **Relatórios:**
  - faturado = operações do Controle + valor dos dias do DECONTO;
  - sai a nota "o frete do DECONTO ainda não entra".
- **Financeiro:**
  - dia com valor vira **conta a receber**, como as operações: vence na data + `PRAZO_RECEBER_DIAS`
    e fica recebida quando tem "recebido em";
  - a empresa é a do caminhão;
  - o link é `/frota/#dia`;
  - marcar como recebida no Financeiro funciona como já funciona para a operação do Controle
    (`operacaoRecebida`).
- **Teste:** `receita-deconto-telas.test.js` (+34), um teste no `financeiro-servidor.test.js` e o
  conferido em `relatorios-telas.test.js`.
- **Fora:** os dias do DECONTO no Portal do cliente e no Boletim de medição.
