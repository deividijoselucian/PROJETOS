# Jornada do motorista (Lei 13.103) — design curto

**Data:** 2026-11-30 · Escolha do dono (pesquisa de mercado, item 10): jornada do motorista ligada
ao ponto. O RH continua **controle interno** (decisão anterior do dono). Construir e publicar sem
pedir OK a cada passo.

## O que faz
- **Cadastro do funcionário (RH):** caixa nova "Motorista — controla jornada".
- **App Ponto Deconto**, só para quem tem a caixa marcada: depois da **Entrada** (foto + GPS, como
  hoje) aparecem os botões de situação: **Dirigindo**, **Trabalhando parado** (munck, carga,
  serviço), **Espera** (carga, descarga, fiscalização), **Refeição**, **Descanso**. Cada toque grava a
  hora do servidor e o GPS (obrigatório); **sem foto**. A tela mostra a situação atual e há quanto
  tempo. A **Saída** (foto + GPS) fecha o dia. Entre a Entrada e o primeiro toque conta "Trabalhando
  parado".
- **Coleção nova `marcacoes`** no RH, gravada só pelo servidor (como `pontos`):
  `{ id, funcionarioId, situacao, data, hora, em, lat, lon, precisao, origem }`. O RH corrige ou inclui
  com justificativa, igual ao ponto (registro novo aponta para o antigo com `substitui`).
- **Conta de cada dia** (entre a Entrada e a Saída):
  - tempos de direção, trabalho parado, espera, refeição e descanso;
  - **jornada = direção + trabalho parado + espera** (a espera conta: STF, ADI 5322, 2023);
  - **hora extra** = jornada − 8 h.
- **Alertas** do dia (limites em Configurações do RH, com estes padrões):
  - direção contínua acima de **5 h 30** (CTB art. 67-C);
  - menos de **30 min** de descanso ou refeição dentro de cada **6 h** de direção (CTB art. 67-C § 1º);
  - refeição menor que **1 h** (CLT art. 235-C § 2º);
  - hora extra acima de **2 h** (CLT art. 235-C; até 4 h com convenção coletiva: limite configurável);
  - menos de **11 h** seguidas entre a Saída e a Entrada seguinte (CLT art. 235-C § 3º; o STF não
    aceitou fracionar);
  - dia só com Entrada e Saída, sem marcações: "sem marcações de jornada".
- **Tela "Jornada" no RH:** por motorista e dia, uma barra do dia com as situações em cores,
  os totais e os alertas. O mês por motorista traz horas normais, extras, espera, direção e número
  de alertas. Excel do mês.

## Como (decisões minhas)
- Conta num módulo do servidor (`painel/servidor/jornada.js`), com testes de unidade; a tela do RH
  usa o mesmo cálculo (rota de dados ou cópia fiel da função, como os outros sistemas fazem).
- O relatório mensal para a contabilidade não muda; a jornada é uma tela e um Excel à parte.
- Mesmos limites anti-abuso do ponto: um toque por minuto; teto de marcações por dia.

## Fora do escopo
Descanso semanal de 35 h, tempo de espera pago à parte, dupla de motoristas, viagem de longa
distância, integração com tacógrafo ou rastreador, ponto eletrônico legal (Portaria 671).
