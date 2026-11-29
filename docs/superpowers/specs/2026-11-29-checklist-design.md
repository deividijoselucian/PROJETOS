# Checklist antes da operação — design curto

**Data:** 2026-11-29 · Escolha do dono (pesquisa de mercado): lista no celular, com foto, do caminhão
e do munck; item reprovado vira pendência de manutenção.

## O que faz
- **No app Ponto Deconto** (o motorista já entra com CPF e senha): botão **"Checklist do caminhão"**.
  Escolhe o caminhão (lista do DECONTO, ativos), responde cada item **OK / Não OK / Não se aplica**;
  **Não OK exige foto (câmera ao vivo) e comentário**; km atual (e horímetro, se munck); envia.
  Grava data/hora do servidor, motorista, localização.
- **Modelos de checklist** (cadastro no DECONTO, aba **Checklist**): "Caminhão" (pneus, luzes, freios,
  vazamentos, extintor, documentos, cinto…) e "Munck" (patolas, cabo de aço, gancho e trava, mangueiras
  hidráulicas, comandos, limitador de carga, sinalização…). Cada caminhão usa um ou mais modelos
  (munck usa os dois). O dono pode editar itens.
- **Pendência:** cada item Não OK abre uma **pendência de manutenção** no DECONTO (caminhão, item,
  foto, data, motorista), que aparece no **Painel de avisos** e na aba Checklist; fecha ao lançar a
  manutenção ligada a ela ou com "resolvido" + observação.
- **Histórico:** checklists por caminhão e por dia, com fotos; "caminhão sem checklist hoje" para os
  que têm operação agendada no dia (Controle), no Painel de avisos.

## Como (decisões minhas)
- Checklists e pendências ficam no **DECONTO** (coleções novas, gravadas só pelo servidor como o
  ponto); fotos como arquivos do DECONTO. O app do ponto ganha a tela; a rota de envio usa a sessão do
  ponto (só o próprio motorista grava; não lê nada além da lista de caminhões e dos modelos).
- Funcionário do RH ↔ motorista do DECONTO: ligação por **CPF** (se o motorista do DECONTO tiver CPF)
  ou pelo nome; sem ligação, grava o nome do funcionário.

## Fora do escopo
Assinatura, checklist de equipamentos sem caminhão, NR-11 formal com responsável técnico.
