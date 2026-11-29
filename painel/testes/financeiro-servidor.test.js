'use strict';
/* Testes do Financeiro no servidor. Rodar: node --test painel/testes/financeiro-servidor.test.js
   Primeiro o cálculo (funções puras, sem servidor); depois as rotas e os avisos ao vivo,
   com o servidor num processo filho e pastas temporárias. */
const { test } = require('node:test');
const assert = require('node:assert');
const { calcularFinanceiro, fluxoDoMes, avisoPainel, mexeNoFinanceiro, operacaoRecebida } = require('../servidor/financeiro');

// ---------- cálculo ----------
const HOJE = '2026-11-20';
const D = 'Deconto Transportes', M = 'Munck Sul';
const conta = (id, extra) => Object.assign({ id, tipo: 'pagar', descricao: 'Conta ' + id, empresa: D, categoria: 'Outros', pessoa: '', valor: 100, vencimento: '2026-11-25', situacao: 'aberta' }, extra);
const calc = dados => calcularFinanceiro(dados, HOJE);
const por = (r, id) => r.contas.find(c => c.id === id);

test('conta a pagar e a receber lançadas, com parcelas; empresa vazia vira "Sem empresa"', () => {
  const r = calc({ financeiro: { contas: [
    conta('c-pagar', { categoria: 'Aluguel', pessoa: 'Imobiliária', valor: 1500 }),
    conta('c-receber', { tipo: 'receber', empresa: '', pessoa: 'Cliente X', valor: 5000 }),
    conta('p-1', { grupo: 'g1', parcela: 1, parcelas: 3, valor: 333.34, vencimento: '2026-12-31' }),
    conta('p-2', { grupo: 'g1', parcela: 2, parcelas: 3, valor: 333.33, vencimento: '2027-01-31' }),
    conta('p-3', { grupo: 'g1', parcela: 3, parcelas: 3, valor: 333.33, vencimento: '2027-02-28' }),
  ] } });
  assert.strictEqual(r.hoje, HOJE);
  assert.strictEqual(r.contas.length, 5);
  const rec = por(r, 'c-receber');
  assert.deepStrictEqual([rec.tipo, rec.empresa, rec.pessoa, rec.valor, rec.situacao], ['receber', 'Sem empresa', 'Cliente X', 5000, 'aberta']);
  const p2 = por(r, 'p-2');
  assert.deepStrictEqual([p2.grupo, p2.parcela, p2.parcelas, p2.valor, p2.vencimento], ['g1', 2, 3, 333.33, '2027-01-31']);
  const pg = por(r, 'c-pagar');
  assert.deepStrictEqual([pg.origem, pg.aPrazo, pg.categoria, pg.pessoa], [null, false, 'Aluguel', 'Imobiliária']);
  assert.deepStrictEqual(r.empresas, [D, 'Sem empresa']);
});

test('vencidas, vencendo hoje e em 7 dias; paga e cancelada não avisam', () => {
  const r = calc({ financeiro: { contas: [
    conta('v', { vencimento: '2026-11-19' }), conta('h', { vencimento: '2026-11-20', tipo: 'receber' }),
    conta('s', { vencimento: '2026-11-27' }), conta('l', { vencimento: '2026-11-28' }),
    conta('pg', { vencimento: '2026-11-10', situacao: 'paga', pagoEm: '2026-11-10', valorPago: 100 }),
    conta('cc', { vencimento: '2026-11-10', situacao: 'cancelada' }),
  ] } });
  assert.deepStrictEqual(['v', 'h', 's', 'l', 'pg', 'cc'].map(id => por(r, id).prazo), ['vencida', 'hoje', 'semana', '', '', '']);
  assert.strictEqual(avisoPainel(r.contas), '1 conta vencida · 1 vence hoje · 1 nos próximos 7 dias');
  const outro = calc({ financeiro: { contas: [conta('a', { vencimento: '2026-11-01' }), conta('b', { vencimento: '2026-11-02' }), conta('c', { vencimento: HOJE }), conta('d', { vencimento: HOJE })] } });
  assert.strictEqual(avisoPainel(outro.contas), '2 contas vencidas · 2 vencem hoje');
  assert.strictEqual(avisoPainel([]), '');
});

test('automáticos do Controle, DECONTO e Estoque, uma vez cada, com empresa e link', () => {
  const r = calc({
    frota: {
      caminhoes: [{ id: 'cam-1', placa: 'ABC1D23', empresa: D }, { id: 'cam-2', placa: 'XYZ9K88', empresa: '' }],
      semirreboques: [{ id: 'sr-1', placa: 'SRB1A11', empresa: M }],
      manutencoes: [
        { id: 'man-1', data: '2026-11-12', veiculoTipo: 'caminhao', veiculoId: 'cam-1', tipo: 'Freios', oficina: 'Oficina Boa', servico: 100, valor: 260, pecas: [{ origem: 'estoque', materialId: 'f1', qtd: 2, preco: 40 }, { origem: 'comprada', nome: 'Lona', qtd: 1, valor: 80 }] },
        { id: 'man-sr', data: '2026-11-13', veiculoTipo: 'semirreboque', veiculoId: 'sr-1', tipo: 'Pneus', valor: 300 },
        { id: 'man-so-estoque', data: '2026-11-14', veiculoTipo: 'caminhao', veiculoId: 'cam-1', tipo: 'Filtros', servico: 0, valor: 80, pecas: [{ origem: 'estoque', materialId: 'f1', qtd: 2, preco: 40 }] },
      ],
      abastecimentos: [
        { id: 'ab-posto', data: '2026-11-03', caminhaoId: 'cam-1', litros: 140, valor: 800, posto: 'Posto Trevo, Xanxerê' },
        { id: 'ab-tanque', data: '2026-11-04', caminhaoId: 'cam-1', litros: 90, valor: 500, tanqueId: 'tq-1' },
      ],
    },
    operacao: {
      caminhoes: [{ id: 'mk-9', placa: 'ABC1D23' }],
      km: [
        { id: 'op-1', data: '2026-11-15', caminhaoId: 'cam-1', cliente: 'Construtora Alfa', valor: 1500, pago: false },
        { id: 'op-2', data: '2026-11-10', caminhaoId: 'cam-2', cliente: 'Beta', valor: 900, pago: true, recebidoEm: '2026-11-18' },
        { id: 'op-0', data: '2026-11-10', caminhaoId: 'cam-1', cliente: 'Sem valor', valor: null, pago: false },
      ],
      manutencoes: [{ id: 'mo-1', data: '2026-11-16', caminhaoId: 'mk-9', tipo: 'Revisão do munck', oficina: 'Munck Center', valor: 450 }],
    },
    estoque: {
      materiais: [{ id: 'f1', nome: 'Filtro de óleo', categoria: 'Filtros' }, { id: 'tq-1', nome: 'Tanque pátio', categoria: 'Combustível' }, { id: 'epi', nome: 'Luva', categoria: 'EPI' }],
      movimentos: [
        { id: 'mv-1', tipo: 'entrada', materialId: 'f1', data: '2026-11-03', qtd: 10, valorUnit: 40, fornecedor: 'Auto Peças Sul' },
        { id: 'mv-2', tipo: 'entrada', materialId: 'tq-1', data: '2026-11-02', qtd: 1000, valorUnit: 5.5, fornecedor: 'Distribuidora' },
        { id: 'mv-3', tipo: 'entrada', materialId: 'epi', data: '2026-11-02', qtd: 2, valorUnit: null },
        { id: 'mv-4', tipo: 'saida', materialId: 'f1', data: '2026-11-04', qtd: 1 },
        { id: 'mv-5', tipo: 'entrada', materialId: 'epi', data: '2026-11-05', qtd: 3, valorUnit: 10 },
      ],
    },
  });
  const ids = r.contas.map(c => c.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'nenhum id repetido');
  assert.deepStrictEqual(ids.slice().sort(), ['auto:estoque:movimentos:mv-1', 'auto:estoque:movimentos:mv-2', 'auto:estoque:movimentos:mv-5', 'auto:frota:abastecimentos:ab-posto',
    'auto:frota:manutencoes:man-1', 'auto:frota:manutencoes:man-sr', 'auto:operacao:km:op-1', 'auto:operacao:km:op-2', 'auto:operacao:manutencoes:mo-1']);
  const op1 = por(r, 'auto:operacao:km:op-1');
  assert.deepStrictEqual([op1.tipo, op1.valor, op1.situacao, op1.vencimento, op1.empresa, op1.pessoa, op1.categoria, op1.prazo, op1.aPrazo],
    ['receber', 1500, 'aberta', '2026-11-15', D, 'Construtora Alfa', 'Serviços', 'vencida', false]);
  assert.deepStrictEqual(op1.origem, { sistema: 'operacao', col: 'km', id: 'op-1', link: '/operacao/#operacao' });
  assert.match(op1.descricao, /Construtora Alfa/);
  const op2 = por(r, 'auto:operacao:km:op-2');
  assert.deepStrictEqual([op2.situacao, op2.pagoEm, op2.valorPago, op2.empresa, op2.prazo], ['paga', '2026-11-18', 900, 'Sem empresa', '']);
  const man = por(r, 'auto:frota:manutencoes:man-1');
  assert.deepStrictEqual([man.tipo, man.valor, man.situacao, man.pagoEm, man.valorPago, man.vencimento, man.categoria, man.pessoa, man.empresa, man.origem.link, man.prazo],
    ['pagar', 180, 'paga', '2026-11-12', 180, '2026-11-12', 'Manutenção', 'Oficina Boa', D, '/frota/#manutencao', '']);
  assert.match(man.descricao, /Freios/);
  assert.match(man.descricao, /ABC1D23/);
  assert.deepStrictEqual([por(r, 'auto:frota:manutencoes:man-sr').empresa, por(r, 'auto:frota:manutencoes:man-sr').valor], [M, 300]);
  const mo = por(r, 'auto:operacao:manutencoes:mo-1');
  assert.deepStrictEqual([mo.empresa, mo.valor, mo.origem.link, mo.pessoa], [D, 450, '/operacao/#manutencao', 'Munck Center']);
  const ab = por(r, 'auto:frota:abastecimentos:ab-posto');
  assert.deepStrictEqual([ab.valor, ab.categoria, ab.pessoa, ab.empresa, ab.origem.link, ab.situacao], [800, 'Combustível', 'Posto Trevo, Xanxerê', D, '/frota/#abastecer', 'paga']);
  const mv1 = por(r, 'auto:estoque:movimentos:mv-1');
  assert.deepStrictEqual([mv1.valor, mv1.categoria, mv1.empresa, mv1.pessoa, mv1.origem.link], [400, 'Peças', 'Sem empresa', 'Auto Peças Sul', '/estoque/']);
  assert.match(mv1.descricao, /Filtro de óleo/);
  assert.deepStrictEqual([por(r, 'auto:estoque:movimentos:mv-2').valor, por(r, 'auto:estoque:movimentos:mv-2').categoria], [5500, 'Combustível']);
  assert.deepStrictEqual([por(r, 'auto:estoque:movimentos:mv-5').valor, por(r, 'auto:estoque:movimentos:mv-5').categoria], [30, 'Outros']);
  assert.deepStrictEqual(r.empresas, [D, M, 'Sem empresa']);
});

test('"a prazo" vira conta a pagar aberta, sem duplicar; segue o valor da origem; origem apagada some', () => {
  const prazo = { id: 'auto:frota:manutencoes:man-1', origem: 'frota:manutencoes:man-1', vencimento: '2026-11-30', situacao: 'aberta' };
  const orfao = { id: 'auto:frota:abastecimentos:nao-existe', origem: 'frota:abastecimentos:nao-existe', vencimento: '2026-11-30', situacao: 'aberta' };
  const deOperacao = { id: 'auto:operacao:km:op-1', origem: 'operacao:km:op-1', vencimento: '2026-12-30', situacao: 'aberta' };
  const dados = (valor, sobre = prazo) => ({
    financeiro: { contas: [sobre, orfao, deOperacao] },
    frota: { manutencoes: [{ id: 'man-1', data: '2026-11-12', veiculoTipo: 'caminhao', veiculoId: 'cam-1', tipo: 'Freios', valor }] },
    operacao: { km: [{ id: 'op-1', data: '2026-11-15', valor: 1500, pago: false }] },
  });
  let r = calc(dados(350));
  assert.strictEqual(r.contas.length, 2, 'a manutenção e a operação, uma vez cada');
  let c = por(r, 'auto:frota:manutencoes:man-1');
  assert.deepStrictEqual([c.tipo, c.situacao, c.vencimento, c.aPrazo, c.valor, c.pagoEm, c.valorPago, c.prazo], ['pagar', 'aberta', '2026-11-30', true, 350, '', null, '']);
  assert.strictEqual(c.origem.id, 'man-1');
  r = calc(dados(410));
  assert.strictEqual(por(r, 'auto:frota:manutencoes:man-1').valor, 410, 'corrigiu na origem, muda aqui');
  const op = por(r, 'auto:operacao:km:op-1');
  assert.deepStrictEqual([op.vencimento, op.aPrazo], ['2026-11-15', false], 'operação não tem "a prazo"');
  c = por(calc(dados(350, Object.assign({}, prazo, { situacao: 'paga', pagoEm: '2026-12-01', valorPago: 350, forma: 'Boleto' }))), 'auto:frota:manutencoes:man-1');
  assert.deepStrictEqual([c.situacao, c.pagoEm, c.valorPago, c.forma, c.aPrazo], ['paga', '2026-12-01', 350, 'Boleto', true]);
});

test('fluxo do mês por empresa bate com a conta feita à mão', () => {
  const r = calc({
    financeiro: { contas: [
      conta('frete', { tipo: 'receber', valor: 5000, vencimento: '2026-11-10', situacao: 'paga', pagoEm: '2026-11-12', valorPago: 4900 }),
      conta('aluguel', { valor: 1500, vencimento: '2026-11-25' }),
      conta('cancelada', { valor: 999, vencimento: '2026-11-15', situacao: 'cancelada' }),
      conta('outubro', { valor: 700, vencimento: '2026-10-30', situacao: 'paga', pagoEm: '2026-10-30', valorPago: 700 }),
      conta('imposto', { empresa: M, valor: 300, vencimento: '2026-11-05' }),
      conta('dezembro', { valor: 50, vencimento: '2026-12-01' }),
    ] },
    frota: {
      caminhoes: [{ id: 'cam-1', placa: 'ABC1D23', empresa: D }],
      abastecimentos: [{ id: 'ab-1', data: '2026-11-03', caminhaoId: 'cam-1', valor: 800, litros: 140 }, { id: 'ab-t', data: '2026-11-04', caminhaoId: 'cam-1', valor: 500, litros: 90, tanqueId: 'tq-1' }],
      manutencoes: [{ id: 'man-1', data: '2026-11-12', veiculoTipo: 'caminhao', veiculoId: 'cam-1', tipo: 'Freios', valor: 260, pecas: [{ origem: 'estoque', materialId: 'f1', qtd: 2, preco: 40 }] }],
    },
    operacao: { km: [{ id: 'op-1', data: '2026-11-15', caminhaoId: 'cam-1', cliente: 'Alfa', valor: 2000, pago: false }] },
    estoque: { materiais: [{ id: 'f1', nome: 'Filtro', categoria: 'Filtros' }], movimentos: [{ id: 'mv-1', tipo: 'entrada', materialId: 'f1', data: '2026-11-03', qtd: 10, valorUnit: 40 }] },
  });
  const f = fluxoDoMes(r.contas, '2026-11', D);
  assert.deepStrictEqual([f.mes, f.empresa], ['2026-11', D]);
  assert.deepStrictEqual(f.dias, [
    { data: '2026-11-03', entradas: 0, saidas: 800, entradasPrev: 0, saidasPrev: 0, saldo: -800 },
    { data: '2026-11-12', entradas: 4900, saidas: 180, entradasPrev: 0, saidasPrev: 0, saldo: 3920 },
    { data: '2026-11-15', entradas: 0, saidas: 0, entradasPrev: 2000, saidasPrev: 0, saldo: 5920 },
    { data: '2026-11-25', entradas: 0, saidas: 0, entradasPrev: 0, saidasPrev: 1500, saldo: 4420 },
  ]);
  assert.deepStrictEqual(f.totais, { entradas: 4900, saidas: 980, entradasPrev: 2000, saidasPrev: 1500, saldo: 4420 });
  assert.deepStrictEqual(fluxoDoMes(r.contas, '2026-11', '').totais, { entradas: 4900, saidas: 1380, entradasPrev: 2000, saidasPrev: 1800, saldo: 3720 });
  assert.deepStrictEqual(fluxoDoMes(r.contas, '2026-11', 'Sem empresa').totais, { entradas: 0, saidas: 400, entradasPrev: 0, saidasPrev: 0, saldo: -400 });
  // centavos não se perdem na soma
  const c = calc({ financeiro: { contas: [0.1, 0.2, 0.7].map((v, i) => conta('x' + i, { valor: v, vencimento: '2026-11-0' + (i + 1) })) } });
  assert.deepStrictEqual(fluxoDoMes(c.contas, '2026-11', '').totais, { entradas: 0, saidas: 0, entradasPrev: 0, saidasPrev: 1, saldo: -1 });
});

test('dado torto não derruba a conta', () => {
  const r = calc({
    financeiro: { contas: [null, conta('t1', { valor: 'abc' }), conta('t2', { vencimento: '' }), { id: 'sem-tipo', valor: 10, vencimento: HOJE }, conta('ok'), { origem: 'frota:manutencoes:m2' }] },
    frota: { caminhoes: 'nao-e-lista', manutencoes: [null, { id: 'm', data: null, valor: 100 }, { id: 'm2', data: '2026-11-02', valor: 100, pecas: 'x' }, { id: 'm3', data: '2026-11-02', valor: '12,5' }], abastecimentos: [{ id: 'a', data: '2026-11-02', valor: -5 }] },
    operacao: { km: [{ id: 'k', data: '2026-11-02', valor: 'muito' }, { data: '2026-11-02', valor: 10 }], manutencoes: {} },
    estoque: { movimentos: [{ id: 'mv', tipo: 'entrada', data: '2026-11-02', qtd: 'x', valorUnit: 3 }] },
  });
  assert.deepStrictEqual(r.contas.map(c => c.id).sort(), ['auto:frota:manutencoes:m2', 'ok']);
  assert.doesNotThrow(() => calcularFinanceiro({}, HOJE));
});

test('mexeNoFinanceiro: o que muda o Financeiro', () => {
  assert.strictEqual(mexeNoFinanceiro('frota', { tipo: 'set', col: 'abastecimentos' }), true);
  assert.strictEqual(mexeNoFinanceiro('frota', { tipo: 'set', col: 'semirreboques' }), true);
  assert.strictEqual(mexeNoFinanceiro('frota', { tipo: 'set', col: 'dias' }), false);
  assert.strictEqual(mexeNoFinanceiro('operacao', { tipo: 'lote', ops: [{ col: 'agenda' }, { col: 'km' }] }), true);
  assert.strictEqual(mexeNoFinanceiro('operacao', { tipo: 'lote', ops: [{ col: 'agenda' }] }), false);
  assert.strictEqual(mexeNoFinanceiro('estoque', { tipo: 'del', col: 'movimentos' }), true);
  assert.strictEqual(mexeNoFinanceiro('rh', { tipo: 'set', col: 'pontos' }), false);
  assert.strictEqual(mexeNoFinanceiro('financeiro', { tipo: 'set', col: 'contas' }), false, 'quem ouve o Financeiro já recebe a gravação');
  assert.strictEqual(mexeNoFinanceiro('frota', null), false);
});

test('operacaoRecebida: recebe, desfaz e recusa', () => {
  const reg = { id: 'op-1', data: '2026-11-15', valor: 1500, pago: false, cliente: 'Alfa' };
  assert.deepStrictEqual(operacaoRecebida(reg, { pago: true }, HOJE).obj, Object.assign({}, reg, { pago: true, recebidoEm: HOJE }));
  assert.strictEqual(operacaoRecebida(reg, { pago: true, data: '2026-11-18' }, HOJE).obj.recebidoEm, '2026-11-18');
  assert.deepStrictEqual(reg.pago, false, 'não mexe no registro recebido');
  const desfeito = operacaoRecebida(Object.assign({}, reg, { pago: true, recebidoEm: '2026-11-18' }), { pago: false }, HOJE).obj;
  assert.deepStrictEqual(desfeito, Object.assign({}, reg, { pago: false }));
  assert.ok(!('recebidoEm' in desfeito));
  assert.strictEqual(operacaoRecebida(null, { pago: true }, HOJE).status, 404);
  assert.strictEqual(operacaoRecebida(Object.assign({}, reg, { valor: 0 }), { pago: true }, HOJE).status, 400);
  assert.strictEqual(operacaoRecebida(reg, { pago: true, data: '2026-11-31' }, HOJE).status, 400);
  const torto = operacaoRecebida(reg, { pago: 'sim' }, HOJE);
  assert.strictEqual(torto.status, 400);
  assert.ok(torto.erro);
});
