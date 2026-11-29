# Relatórios por empresa (trabalho 2) — design curto

**Data:** 2026-11-29 · Dono: "painel indicativo apenas de relatórios integrado aos sistemas: todo
índice do mês, caminhões, combustível, manutenção, operações, separado por empresas". Escolha do
dono: **campo Empresa no caminhão**. Apoio (local, fora do git): `docs/superpowers/specs/rascunhos/2026-11-28-relatorios-empresa-rascunho.md`.

## O que faz
- **DECONTO → caminhão e semirreboque:** campo novo **Empresa** (texto com lista das já usadas).
  Vazio = o sistema sugere o "Proprietário: …" que já está na observação (botão "Preencher empresa
  pelos proprietários" aplica em todos de uma vez; a pessoa confere e muda).
- **Página nova "Relatórios"** (`/relatorios/`, cartão no Painel, só admin): filtros **mês** e
  **empresa** (ou todas). Cartões e tabelas por empresa e por caminhão:
  - km rodados, litros, R$ de combustível, preço médio do litro, **km/L**;
  - R$ de manutenção (total da manutenção, que já inclui peças do estoque), **custo por km**;
  - operações (Controle): quantidade, **faturado**, **a receber**, horas de munck;
  - **resultado** = faturado − combustível − manutenção (por empresa e por caminhão), deixando claro
    que só o Controle tem receita hoje;
  - comparação com o mês anterior; gráfico de 12 meses; Excel.
- O Controle acha a empresa pelo **mesmo id do caminhão** (os 11 vieram do DECONTO); se não achar,
  pela placa; senão "Sem empresa".

## Como (decisões minhas)
- Contas no **navegador**, lendo as rotas de dados que já existem (`/frota/api/dados`,
  `/operacao/api/dados`); a página repete as fórmulas que o DECONTO e o Controle já usam (km pelo
  hodômetro, total da manutenção).
- Campo `empresa` (texto) em `caminhoes` e `semirreboques` do DECONTO — o Financeiro também usa.
- Não contar duas vezes: km e manutenção vêm do DECONTO; o Controle entra só com operações e horas
  (manutenção do Controle soma à parte, marcada).

## Fora do escopo
Receita de frete do DECONTO, rateio de custos fixos, envio automático por e-mail.
