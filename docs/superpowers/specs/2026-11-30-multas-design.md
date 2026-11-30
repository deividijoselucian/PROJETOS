# Central de multas — design curto

**Data:** 2026-11-30 · Escolha do dono (pesquisa de mercado, item 7): central de multas ligada ao
motorista, com prazo de indicação do condutor. Construir e publicar sem pedir OK a cada passo.

## O que faz
- **Aba "Multas" no DECONTO** (`sistema-carlise/frota.html`), coleção nova `multas` do sistema `frota`.
- **Campos:** veículo (caminhão ou semirreboque), data e hora da infração, local, nº do auto (AIT),
  órgão autuador, infração (descrição/código), gravidade (leve 3, média 4, grave 5, gravíssima 7
  pontos), valor (R$, digitado da notificação), data em que a notificação da autuação chegou,
  vencimento do boleto, PDF/foto da notificação (arquivos do DECONTO), motorista, quem paga
  (empresa / motorista), situação, observação.
- **Situação:** aguardando indicação → condutor indicado → em recurso → paga / cancelada.
- **Motorista sugerido** ao lançar (a pessoa confere e pode trocar), na ordem:
  1. registro de **dia** do DECONTO (`dias`) daquele caminhão na data da infração;
  2. **operação ou agenda do Controle** naquele dia (mesmo id do caminhão; senão pela placa);
  3. **motorista fixo** do caminhão hoje.
  A tela mostra de onde veio ("pelo dia lançado", "pela agenda do Controle", "motorista fixo — confira").
- **Prazo de indicação do condutor:** 30 dias depois da chegada da notificação da autuação
  (CTB art. 257 § 7º, redação da Lei 14.071/2020). Some quando a situação sai de "aguardando indicação".
- **Avisos** no Painel de avisos do DECONTO: indicação vencendo em até 7 dias e vencida; boleto
  vencendo em até 7 dias e vencido (multa não paga nem cancelada).
- **Pontos por motorista:** soma dos pontos das multas dele com infração nos últimos 12 meses
  (canceladas não contam); aviso quando passar do limite de alerta (Configurações, padrão 30).
- **Financeiro:** multa com valor e vencimento, quem paga = empresa, não cancelada, entra sozinha
  como **conta a pagar** (categoria "Multas", empresa do caminhão), aberta até a multa ser marcada
  paga (data e valor pagos vêm da multa). Mesmo padrão de `auto()` em `painel/servidor/financeiro.js`.
- Lista com filtros (situação, motorista, caminhão, período), Excel, backup (rota genérica).

## Como (decisões minhas)
- Tudo no DECONTO, sem sistema novo; a busca do motorista é no navegador, lendo `/operacao/api/dados`
  como as outras telas que já leem o Controle.
- Valor não é pré-preenchido pela gravidade: vem da notificação.

## Fora do escopo
Consulta automática no Detran/SNE, recurso escrito pelo sistema, desconto em folha.
