#!/usr/bin/env bash
# Monta painel-deconto-servidor.tar.gz: o programa do servidor, as páginas dos sistemas
# (DECONTO, Controle de Operação e RH) e o instalador, numa pasta painel-deconto/.
# Não leva dados, carga nem senha.
# Uso: bash painel/servidor/montar-pacote.sh [pasta-de-saida]
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$AQUI/../.." && pwd)"
SAIDA="${1:-$AQUI/dist}"
mkdir -p "$SAIDA"
SAIDA="$(cd "$SAIDA" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
DEST="$TMP/painel-deconto"
mkdir -p "$DEST/publico" "$DEST/icones"
cp "$AQUI/servidor.js" "$AQUI/sistemas.js" "$AQUI/banco.js" "$AQUI/paginas.js" "$AQUI/backup.js" \
   "$AQUI/instalar-no-servidor.sh" "$AQUI/.env.example" "$AQUI/LEIA-ME.md" "$DEST/"
cp "$AQUI/icones/icone-192.png" "$AQUI/icones/icone-512.png" "$DEST/icones/"
# Estoque: o cálculo do saldo e a página
cp "$AQUI/estoque.js" "$DEST/"
# Checklist antes da operação: as regras (a tela fica em paginas.js)
cp "$AQUI/checklist.js" "$DEST/"
# Jornada do motorista: a conta do dia (a tela fica em paginas.js e no rh.html)
cp "$AQUI/jornada.js" "$DEST/"
# Portal do cliente: o filtro do que o cliente vê (a tela fica em paginas.js)
cp "$AQUI/portal.js" "$DEST/"
cp "$RAIZ/estoque/estoque.html" "$DEST/publico/estoque.html"
# Financeiro: o cálculo das contas e a página
cp "$AQUI/financeiro.js" "$DEST/"
cp "$RAIZ/financeiro/financeiro.html" "$DEST/publico/financeiro.html"
cp "$RAIZ/sistema-carlise/frota.html" "$DEST/publico/frota.html"
cp "$RAIZ/munck/munck.html" "$DEST/publico/operacao.html"
cp "$RAIZ/rh/rh.html" "$DEST/publico/rh.html"
# Relatórios por empresa: só a página (as contas são feitas nela)
cp "$RAIZ/relatorios/relatorios.html" "$DEST/publico/relatorios.html"
# Painel do dono: o resumo do dia (dono.js) e a página
cp "$AQUI/dono.js" "$DEST/"
cp "$RAIZ/dono/dono.html" "$DEST/publico/dono.html"
# Histórico de alterações: a gravação e a leitura dos arquivos do mês, e a página
cp "$AQUI/historico.js" "$DEST/"
cp "$RAIZ/historico/historico.html" "$DEST/publico/historico.html"
chmod +x "$DEST/instalar-no-servidor.sh"
# dono root no pacote: extraído como root em /opt, nenhum outro usuário da VM fica dono do programa
tar --owner=0 --group=0 --numeric-owner -czf "$SAIDA/painel-deconto-servidor.tar.gz" -C "$TMP" painel-deconto
echo "Pronto: $SAIDA/painel-deconto-servidor.tar.gz"
