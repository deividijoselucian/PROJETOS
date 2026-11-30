# Financeiro — contas a pagar e a receber — design curto

**Data:** 2026-11-29 · Escolha do dono: **contas a pagar e receber**, com o que já existe entrando
sozinho, fluxo de caixa do mês por empresa e aviso de conta vencendo.

## O que faz
- **Contas lançadas:** tipo (a pagar / a receber), descrição, **empresa**, categoria (combustível,
  manutenção, peças, salários, impostos, aluguel, serviços, outros…), fornecedor/cliente, valor,
  **vencimento**, parcelas (gera N contas), situação (aberta, paga/recebida em data X com valor X,
  cancelada), forma (pix, boleto, dinheiro, cartão), anexo PDF (boleto/nota), observação.
- **Entram sozinhas (só leitura, com link para a origem):**
  - **A receber:** operações do Controle com valor e **não pagas** (cliente, data, valor). Marcar
    como recebida **no Financeiro** grava `pago: true` na operação (rota do servidor), para não haver
    duas verdades.
  - **A pagar/pago:** compras do **Estoque** (entrada com valor), **manutenções** do DECONTO e do
    Controle (total) e **abastecimentos em posto** do DECONTO — entram como **despesas já pagas** na
    data (o sistema de origem não tem "a prazo"). Pode-se marcar uma delas "a prazo" no Financeiro com
    vencimento; aí vira conta a pagar aberta.
- **Fluxo de caixa do mês** por empresa: entradas e saídas realizadas e previstas por dia, saldo
  acumulado, filtro de empresa e mês; **contas vencendo** (hoje, 7 dias, vencidas) no topo e no
  Painel; Excel.
- **Empresa:** escolhida na conta; nas automáticas vem do campo **Empresa do caminhão** (DECONTO) ou
  "Sem empresa".

## Como (decisões minhas)
- Sistema novo pronto `financeiro` (o cartão já existe), página `financeiro/financeiro.html`,
  coleções próprias (contas, categorias, config); os automáticos são **calculados** a partir dos
  outros sistemas (mesma ideia do Estoque), nada copiado.
- Rota do servidor para "marcar operação como recebida" (grava no Controle e avisa ao vivo).
- Backup e "Baixar backup" valem automaticamente (rota genérica).

## Fora do escopo
Conciliação com extrato bancário (OFX), nota fiscal, boleto gerado pelo sistema, DRE contábil.

## Decisão do dono (2026-11-29)
A operação não paga **vence 30 dias depois da data dela** (`PRAZO_RECEBER_DIAS = 30` em `painel/servidor/financeiro.js`). Operação marcada paga direto no Controle, sem data de recebimento, conta como recebida na data dela.
