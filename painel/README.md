# Painel Deconto

Um endereço só, com login, onde a equipe entra e escolhe o sistema da empresa. A tela inicial
mostra os sistemas em cartões; cada um abre no seu endereço, com os seus dados separados, e o
que alguém lança aparece na hora para quem está com o mesmo sistema aberto. Roda num servidor
Linux (a VM da Locaweb) com Node.js, sem nenhum pacote do npm.

Fase 1 (agora): um login só, o `admin`, com a senha criada na instalação (trocável na tela
inicial); todos os sistemas aparecem para quem entra. Agora o admin cria outros usuários na tela
inicial (Usuários) e marca os sistemas que cada um abre; o servidor confere em toda rota.
A tela inicial completa é do admin: quem tem um sistema só entra direto nele (e troca a senha em
"Minha senha", `/senha`); quem tem dois ou mais vê só os cartões dos seus.

## Sistemas

1. **DECONTO** (`/frota/`): a frota, com abastecimento, manutenção, documentos com
   vencimento (e os PDFs guardados no servidor) e relatório. Aba **Checklist**: o motorista faz o
   checklist antes da operação pelo app do ponto (`/ponto/checklist`, item Não OK com foto e
   comentário); cada Não OK vira pendência no Painel até lançar a manutenção ligada ou marcar
   "resolvido"; o Painel avisa o caminhão com agenda hoje no Controle e sem checklist.
2. **Controle de Operação** (`/operacao/`): o antigo Controle Munck, com agenda de operação,
   operações (cliente, destinos, valor, pago, km e horímetro), documento e seguro de cada
   caminhão, manutenção e relatório. Fora da tela inicial desde 25/12/2026 (`oculto` em
   `servidor/sistemas.js`): os dados continuam e a página abre pelo endereço.
3. **RH** (`/rh/`): controle interno de ponto. Cada funcionário bate o ponto pelo app "Ponto
   Deconto" (`/ponto/`, instalável no celular), entrando com CPF e senha, com foto tirada na hora
   pela câmera e localização obrigatória, na hora do servidor. A central mostra os
   registros do dia com foto e "ver no mapa", corrige ou inclui com justificativa (o original fica
   guardado) e tira o relatório do mês para a contabilidade (Excel e impressão). Não é o ponto
   oficial (REP-P, Portaria 671/2021).
4. **Financeiro**: em desenvolvimento.
5. **Cargas**: em desenvolvimento.
6. **Monitoramento de Frota**: em desenvolvimento (integração futura).
7. **Compras** (`/estoque/`; antes "Estoque"): materiais, pneus e tanques de diesel, com saldo calculado no servidor
   junto com o Abastecimento do DECONTO e as peças das Manutenções do DECONTO e do Controle
   ([estoque/README.md](../estoque/README.md)).
8. **Relatórios** (`/relatorios/`, só o admin): os índices do mês por empresa e por caminhão
   (km, combustível, km/L, manutenção, custo por km, operações, faturado, a receber, horas de munck
   e resultado), com o mês anterior, 12 meses e Excel. Não tem dados próprios: a página
   `relatorios/relatorios.html` faz as contas com os dados do DECONTO e do Controle. A empresa vem
   do campo **Empresa** do caminhão e do semirreboque do DECONTO; o caminhão do Controle acha a dele
   pelo mesmo id (ou pela placa).

## Onde fica cada coisa

- `servidor/servidor.js`: o programa (login, tela inicial, rotas de cada sistema, avisos ao vivo).
- `servidor/sistemas.js`: a lista de sistemas da tela inicial. Sistema novo = uma linha aqui e
  a página dele em `publico/`.
- `servidor/banco.js`: os dados de cada sistema (`data/<sistema>.json`, cópia por dia), os
  arquivos do DECONTO e a carga inicial.
- `servidor/paginas.js`: as telas de login e inicial e a moldura de cada sistema.
- `servidor/backup.js`: o "Baixar backup" de cada sistema (`/<sistema>/api/backup`, um `.json`
  com os arquivos embutidos, sem senhas) e o "Baixar backup geral" do admin (`/api/backup-geral`, `.zip`).
- `servidor/instalar-no-servidor.sh` e `servidor/montar-pacote.sh`: o instalador e o pacote
  `painel-deconto-servidor.tar.gz`, publicado pelo GitHub Actions
  (`.github/workflows/painel-deconto.yml`). Passo a passo em
  [servidor/LEIA-ME.md](servidor/LEIA-ME.md).
- As páginas dos sistemas não ficam aqui: o pacote leva `sistema-carlise/frota.html` (DECONTO),
  `munck/munck.html` (Controle de Operação) e `rh/rh.html` (RH). As telas do app do ponto
  (entrar, trocar a senha, câmera), o manifest e o service worker ficam em `servidor/paginas.js`;
  os ícones do app, em `servidor/icones/`.
- `testes/servidor.test.js`: os testes do servidor.
- Compras: `servidor/estoque.js` (o cálculo do saldo), a página `estoque/estoque.html` e os testes
  `testes/estoque-servidor.test.js` e `testes/estoque-telas.test.js`.

## Testes

Na raiz do repositório:

```bash
node --test painel/testes/servidor.test.js
node --test painel/testes/backup-servidor.test.js
node --test painel/testes/relatorios-servidor.test.js
```
