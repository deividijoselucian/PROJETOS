'use strict';
/* Sistemas do Painel Deconto, na ordem da tela inicial.
   pronto: false = cartão "Em desenvolvimento" (ainda não abre).
   Sistema novo: uma linha aqui e a página em publico/<pagina>.
   Sistema que sai (o 'dono', 2026-12-14): o id que ficou na lista de um usuário (usuarios.json) é ignorado.
   oculto: true = fora da tela inicial (cartão e caixa de permissão) e do filtro do Histórico; a página no endereço dela, a
   API, os dados, o backup e as contas dos outros continuam. Para voltar, tire o oculto. (operacao, a pedido, 2026-12-25) */
module.exports = [
  {
    id: 'frota', numero: 1, nome: 'DECONTO-AUTO-SOCORRO-TRANSPORTES', linha: 'PRESTADORA GP - MD TERRAPLANAGEM', pronto: true, // linha: escrito pequeno embaixo do nome
    descricao: 'Frota: abastecimento, manutenção, documentos com vencimento e relatório.',
    pagina: 'frota.html', arquivos: true, extras: [], cor: '#1C47B5',
    cols: ['caminhoes', 'semirreboques', 'motoristas', 'dias', 'abastecimentos', 'manutencoes', 'trocas', 'documentos', 'config', 'checklists', 'pendencias', 'acessorios', 'sinistros', 'os', 'pneus', 'fretes', 'jornadas', 'freelas', 'freelancers', 'seguradoras', 'terceirizados', 'guinchos'],
    // checklist antes da operação: só o servidor grava (o motorista manda pelo app do ponto; "resolvido" pela rota própria)
    soServidor: ['checklists', 'pendencias'],
    // antigas: saíram daqui (as multas foram para o RH); o que ficou gravado ainda é lido (dados, backup, contas), mas ninguém grava
    antigas: ['multas'],
  },
  {
    id: 'operacao', numero: 2, nome: 'Controle de Operação', pronto: true, oculto: true,
    descricao: 'Caminhões munck: agenda de operação, operações, documentos, manutenção e relatório.',
    pagina: 'operacao.html', arquivos: false, extras: [], cor: '#5B3FD6',
    // obras: só para mostrar os registros antigos (não se cria mais obra)
    cols: ['caminhoes', 'motoristas', 'obras', 'agenda', 'km', 'manutencoes', 'documentos', 'config', 'orcamentos', 'boletins', 'contratos'],
  },
  {
    id: 'rh', numero: 3, nome: 'RH', pronto: true,
    descricao: 'Ponto pelo celular com foto e local, registros de cada dia e relatório do mês para a contabilidade.',
    pagina: 'rh.html', arquivos: true, extras: [], cor: '#0B7550',
    // soServidor: só o servidor grava (o ponto e as marcações de jornada do celular, e a correção com justificativa).
    // config: os limites dos alertas da jornada (config/jornada, jornada.js).
    // As senhas e as sessões do app do ponto ficam fora daqui (data/ponto-senhas.json e ponto-sessoes.json).
    // EPI: catálogo (epis) e entregas a página grava; a confirmação (Recebi no app do ponto) só o servidor.
    // bancohoras: os lançamentos do banco de horas (folga, horas pagas, ajuste), gravados pela página
    // exames: ASO e exames (o PDF fica nos arquivos do RH), gravados pela página
    // feriados e atestados: a aba Feriados e atestados (o arquivo do atestado fica nos arquivos do RH)
    // multas: a aba Multas, que veio do DECONTO (a foto ou o PDF fica nos arquivos do RH; config/multas: o limite de pontos)
    cols: ['funcionarios', 'pontos', 'marcacoes', 'config', 'ferias', 'epis', 'entregas', 'confirmacoesepi', 'bancohoras', 'exames', 'feriados', 'atestados', 'multas'], soServidor: ['pontos', 'marcacoes', 'confirmacoesepi'],
  },
  {
    id: 'financeiro', numero: 4, nome: 'Financeiro', pronto: true,
    descricao: 'Contas a pagar e a receber, com o que já existe nos outros sistemas entrando sozinho, o fluxo de caixa do mês por empresa e as máquinas alugadas por hora.',
    pagina: 'financeiro.html', arquivos: true, extras: [], cor: '#8A5300',
    // as contas automáticas não são guardadas: o servidor calcula (financeiro.js) com o Controle, o DECONTO e o Estoque
    // despesas: as despesas de viagem mandadas pelo app do ponto; só o servidor grava (aprovar e recusar pela rota própria)
    // contatos e cobrancas: a aba Cobrança (o contato de cobrança de cada cliente e o registro de cada cobrança)
    // maquinas e servicos: a aba Máquinas (retroescavadeira e caçambas alugadas por hora; cada serviço com horas, pagamento e atraso)
    // empresas: a aba Empresas (o cadastro; cada conta, recorrente e máquina guarda o id da sua)
    cols: ['contas', 'despesas', 'recorrentes', 'contatos', 'cobrancas', 'maquinas', 'servicos', 'empresas'], soServidor: ['despesas'],
  },
  { id: 'cargas', numero: 5, nome: 'Cargas', pronto: false, descricao: 'Em desenvolvimento.', cor: '#BA2E29', cols: [] },
  { id: 'monitoramento', numero: 6, nome: 'Monitoramento de Frota', pronto: false, descricao: 'Em desenvolvimento.', cor: '#0E7490', cols: [] },
  {
    id: 'estoque', numero: 7, nome: 'Compras', pronto: true,
    descricao: 'Estoque de materiais, pneus e tanques de diesel: compras, saídas, medições, saldo e avisos. Ligado ao DECONTO.',
    pagina: 'estoque.html', arquivos: true, extras: [], cor: '#4D7C0F',
    // o saldo não é guardado: o servidor calcula (estoque.js) com o Abastecimento e as Manutenções dos outros
    // fornecedores: onde as compras são feitas; cada compra guarda o id do seu, o da empresa (do cadastro do Financeiro) e o arquivo da NF
    cols: ['materiais', 'movimentos', 'fornecedores'],
  },
  {
    id: 'relatorios', numero: 8, nome: 'Relatórios', pronto: true,
    descricao: 'Índices do mês por empresa e por caminhão: km, combustível, manutenção, custo por km, operações e resultado.',
    pagina: 'relatorios.html', arquivos: false, extras: [], cor: '#9D174D',
    // só uma página, só para o admin (mostra faturado e custos); as contas usam os dados do DECONTO e do Controle
    cols: [], soAdmin: true,
  },
  {
    id: 'historico', numero: 9, nome: 'Histórico de alterações', pronto: true,
    descricao: 'Quem criou, mudou ou apagou o quê em cada sistema, e quando. Fica guardado 24 meses.',
    pagina: 'historico.html', arquivos: false, extras: [], cor: '#475569',
    // só uma página, só para o admin; os registros ficam em data/historico/AAAA-MM.jsonl (historico.js), fora das coleções
    cols: [], soAdmin: true,
  },
];
