# DECONTO — preventiva, vencimentos e consumo — design curto

**Data:** 2026-11-29 · Escolha do dono (pesquisa de mercado): preventiva por km, data e horímetro;
vencimentos de CNH, cursos e laudos; consumo km/L e L/h com alerta.
Pesquisa: `docs/superpowers/specs/rascunhos/2026-11-28-mercado-frota.md`.

## 1. Manutenção preventiva
- **Plano por caminhão** (ou por tipo de caminhão, copiado para os do tipo): itens como "Troca de
  óleo do motor", "Filtros", "Revisão do munck", cada um com **a cada X km**, **a cada N dias/meses**
  e/ou **a cada H horas de munck** — vale o que chegar primeiro.
- O sistema sabe quando foi feita a última: manutenção lançada com aquele item marcado (campo novo
  "Item do plano" na Manutenção) ou "última feita em" informada à mão no plano.
- **Situação de cada item:** em dia / vence em breve (90% do intervalo) / vencida, com "faltam X km /
  N dias / H horas". Aparece no **Painel de avisos** e numa aba **Preventiva**.
- km atual: o que o DECONTO já calcula. **Horas de munck:** soma das horas das operações do Controle
  daquele caminhão (mesmo id), lida pela rota de dados do Controle; sem Controle, só km e data.

## 2. Vencimentos de pessoas e equipamentos
- **Motorista:** CNH (já existe) + **cursos** com validade: NR-11 (operador de munck), NR-10 (linha
  viva), NR-35, direção defensiva, MOPP, outros — número, validade, PDF.
- **Caminhão:** além do CRLV — **laudo do munck/guindauto** (ART), **aferição do tacógrafo**,
  **seguro**, outros — validade e PDF.
- Aviso 30 dias antes e vencido, no Painel de avisos; lista "Vencimentos" com filtro.
  (Reaproveita o cadastro de documentos que já existe: tipos novos e "de quem" = motorista ou veículo.)

## 3. Consumo
- **km/L** por abastecimento "completou o tanque" a "completou o tanque" (método que já é usado) e
  média dos últimos 90 dias por caminhão; **L/h** para munck quando houver horas no período.
- **Alerta de desvio:** consumo do último ciclo **20% pior** que a média do próprio caminhão (mínimo 3
  ciclos de histórico) → aviso no Painel e destaque na tela de consumo; gráfico por caminhão.

## Decisões minhas
Tudo dentro do DECONTO (`sistema-carlise/frota.html`), sem sistema novo; percentuais (90% e 20%)
ficam em "Configurações" para o dono mudar.

## Fora do escopo
Ordem de serviço com aprovação, compra automática de peças, integração com telemetria.
