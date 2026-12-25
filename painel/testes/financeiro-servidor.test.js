'use strict';
/* Testes do Financeiro no servidor. Rodar: node --test painel/testes/financeiro-servidor.test.js
   Primeiro o cálculo (funções puras, sem servidor); depois as rotas e os avisos ao vivo,
   com o servidor num processo filho e pastas temporárias. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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
  // a pagar e a receber separados: muita operação a receber atrasada não esconde a conta a pagar
  assert.strictEqual(avisoPainel(r.contas), 'A pagar: 1 vencida, 1 em 7 dias · A receber: 1 hoje');
  const outro = calc({ financeiro: { contas: [conta('a', { vencimento: '2026-11-01' }), conta('b', { vencimento: '2026-11-02' }), conta('c', { vencimento: HOJE }), conta('d', { vencimento: HOJE }),
    ...[1, 2, 3].map(i => conta('r' + i, { tipo: 'receber', vencimento: '2026-11-0' + i }))] } });
  assert.strictEqual(avisoPainel(outro.contas), 'A pagar: 2 vencidas, 2 hoje · A receber: 3 atrasadas');
  assert.strictEqual(avisoPainel([]), '');
});

test('compra de material sem nome: a descrição aponta o sistema Compras', () => {
  const r = calc({ estoque: { movimentos: [{ id: 'mv-s', tipo: 'entrada', materialId: 'sumiu', data: '2026-11-01', qtd: 2, valorUnit: 10 }] } });
  assert.strictEqual(por(r, 'auto:estoque:movimentos:mv-s').descricao, 'Compra · no sistema Compras');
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
    ['receber', 1500, 'aberta', '2026-12-15', D, 'Construtora Alfa', 'Serviços', '', false], 'operação de 15/11 vence 30 dias depois (dono, 2026-11-29)');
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
  assert.deepStrictEqual([op.vencimento, op.aPrazo], ['2026-12-15', false], 'operação não tem "a prazo"');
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
    operacao: { km: [{ id: 'op-1', data: '2026-10-16', caminhaoId: 'cam-1', cliente: 'Alfa', valor: 2000, pago: false }] }, // vence em 15/11 (30 dias)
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
  assert.strictEqual(mexeNoFinanceiro('frota', { tipo: 'set', col: 'trocas' }), false);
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

// ---------- servidor: rotas e avisos ao vivo ----------
// o node --test pode rodar este arquivo junto do servidor.test.js e do estoque-servidor.test.js: quatro portas depois
const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 4;
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-financeiro-'));
const PUBLICO = path.join(tmp, 'publico');
fs.mkdirSync(PUBLICO, { recursive: true });
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle de Operação'], ['estoque.html', 'Estoque'], ['rh.html', 'RH'], ['financeiro.html', 'Financeiro']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);
let proc = null, cookie = '';
before(() => new Promise((ok, falha) => {
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: 'senhaTeste1', PASTA_DADOS: path.join(tmp, 'data'), PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
  let saida = '';
  proc.stdout.on('data', async c => {
    saida += c;
    if (!saida.includes('Painel Deconto em') || cookie) return;
    const r = await fetch(BASE + '/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'admin', senha: 'senhaTeste1' }) });
    cookie = r.headers.get('set-cookie').split(';')[0];
    ok();
  });
  proc.stderr.on('data', c => { saida += c; });
  proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
  setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 8000);
}));
after(async () => {
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
});
const pedir = (rota, opc = {}) => fetch(BASE + rota, Object.assign({ redirect: 'manual' }, opc, { headers: Object.assign({ cookie }, opc.headers || {}) }));
const enviar = async (metodo, rota, corpo) => {
  const r = await pedir(rota, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  assert.strictEqual(r.status, 200, metodo + ' ' + rota + ': ' + await r.clone().text());
  return r;
};
const contas = async (q = '') => (await pedir('/financeiro/api/contas' + q)).json();
const esperar = ms => new Promise(r => setTimeout(r, ms));
async function ouvir(rota) {
  const ctl = new AbortController();
  const r = await fetch(BASE + rota, { headers: { cookie }, signal: ctl.signal });
  const leitor = r.body.getReader();
  let txt = '';
  const lido = (async () => { try { for (;;) { const { value, done } = await leitor.read(); if (done) break; txt += Buffer.from(value).toString(); } } catch (e) { /* fechado daqui */ } })();
  return { fim: async () => { await esperar(300); ctl.abort(); await lido; return txt; } };
}
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const diasAte = n => { const d = new Date(hojeSP() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

test('sem login: página, contas, receber e backup do Financeiro não abrem', async () => {
  const r = await fetch(BASE + '/financeiro/', { redirect: 'manual' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.get('location'), '/entrar');
  assert.strictEqual((await fetch(BASE + '/financeiro/api/contas')).status, 401);
  assert.strictEqual((await fetch(BASE + '/financeiro/api/receber/op-1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"pago":true}' })).status, 401);
  assert.strictEqual((await fetch(BASE + '/financeiro/api/backup')).status, 401);
  assert.strictEqual((await fetch(BASE + '/financeiro/api/dados')).status, 401);
});

test('contas juntam o lançado com Controle, DECONTO e Estoque; o fluxo filtra mês e empresa', async () => {
  await enviar('PUT', '/frota/api/dados/caminhoes/cam-1', { placa: 'ABC1D23', empresa: D });
  await enviar('PUT', '/frota/api/dados/abastecimentos/ab-1', { data: '2026-11-03', caminhaoId: 'cam-1', litros: 140, valor: 800, posto: 'Posto Trevo' });
  await enviar('PUT', '/operacao/api/dados/km/op-f', { data: '2026-10-16', caminhaoId: 'cam-1', cliente: 'Alfa', valor: 2000, pago: false });
  await enviar('PUT', '/estoque/api/dados/movimentos/mv-1', { tipo: 'entrada', materialId: 'x', data: '2026-11-03', qtd: 10, valorUnit: 40 });
  await enviar('PUT', '/financeiro/api/dados/contas/aluguel', { tipo: 'pagar', descricao: 'Aluguel', empresa: D, valor: 1500, vencimento: '2026-11-25', situacao: 'aberta' });
  const d = await contas('?mes=2026-11&empresa=' + encodeURIComponent(D));
  assert.match(d.hoje, /^\d{4}-\d{2}-\d{2}$/);
  for (const id of ['aluguel', 'auto:frota:abastecimentos:ab-1', 'auto:operacao:km:op-f', 'auto:estoque:movimentos:mv-1']) assert.ok(d.contas.some(c => c.id === id), id);
  assert.deepStrictEqual(d.fluxo.totais, { entradas: 0, saidas: 800, entradasPrev: 2000, saidasPrev: 1500, saldo: -300 });
  assert.deepStrictEqual(d.empresas, ['Deconto Auto Socorro Transportes', 'MD Terraplanagem', 'Prestadora GP', D, 'Sem empresa'], 'as do cadastro primeiro, depois o nome que só está no caminhão');
  assert.strictEqual((await contas('?mes=2026-11')).fluxo.totais.saidas, 1200);
  const sem = await contas('?mes=xx');
  assert.deepStrictEqual([sem.fluxo.mes, sem.fluxo.empresa], [sem.hoje.slice(0, 7), '']);
});

test('receber uma operação grava pago no Controle e avisa ao vivo; desfazer volta', async () => {
  await enviar('PUT', '/operacao/api/dados/km/op-1', { data: '2026-11-15', caminhaoId: 'cam-1', cliente: 'Construtora Alfa', valor: 1500, pago: false });
  const o = await ouvir('/operacao/api/eventos'), f = await ouvir('/financeiro/api/eventos');
  await enviar('POST', '/financeiro/api/receber/op-1', { pago: true, data: '2026-11-21' });
  const km = async () => (await (await pedir('/operacao/api/dados')).json()).km.find(k => k.id === 'op-1');
  const k = await km();
  assert.deepStrictEqual([k.pago, k.recebidoEm, k.cliente, k.valor], [true, '2026-11-21', 'Construtora Alfa', 1500]);
  assert.match(await o.fim(), /"pago":true/);
  assert.match(await f.fim(), /"tipo":"financeiro"/);
  const conta = async () => (await contas()).contas.find(c => c.id === 'auto:operacao:km:op-1');
  let c = await conta();
  assert.deepStrictEqual([c.situacao, c.pagoEm, c.valorPago], ['paga', '2026-11-21', 1500]);
  await enviar('POST', '/financeiro/api/receber/op-1', { pago: false });
  const desfeito = await km();
  assert.strictEqual(desfeito.pago, false);
  assert.ok(!('recebidoEm' in desfeito));
  c = await conta();
  assert.deepStrictEqual([c.situacao, c.pagoEm], ['aberta', '']);
  // recusas: sem valor, que não existe, data errada, sem JSON
  await enviar('PUT', '/operacao/api/dados/km/op-sem', { data: '2026-11-15', caminhaoId: 'cam-1', cliente: 'X', valor: null, pago: false });
  const post = (id, corpo) => pedir('/financeiro/api/receber/' + id, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  assert.strictEqual((await post('op-sem', { pago: true })).status, 400);
  assert.strictEqual((await post('nao-existe', { pago: true })).status, 404);
  const ruim = await post('op-1', { pago: true, data: '31/11/2026' });
  assert.strictEqual(ruim.status, 400);
  assert.match((await ruim.json()).erro, /data/);
  assert.strictEqual((await pedir('/financeiro/api/receber/op-1', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x' })).status, 415);
  assert.strictEqual((await km()).pago, false, 'nada mudou com as recusas');
});

test('gravar no Estoque avisa o Financeiro; troca de conjunto no DECONTO não', async () => {
  let f = await ouvir('/financeiro/api/eventos');
  await enviar('PUT', '/estoque/api/dados/movimentos/mv-2', { tipo: 'entrada', materialId: 'x', data: '2026-11-04', qtd: 1, valorUnit: 10 });
  assert.match(await f.fim(), /"tipo":"financeiro"/);
  f = await ouvir('/financeiro/api/eventos');
  await enviar('PUT', '/frota/api/dados/trocas/tr-1', { data: '2026-11-05', caminhaoId: 'cam-1', motoristaAnt: '', motoristaNovo: '' });
  assert.doesNotMatch(await f.fim(), /"tipo":"financeiro"/);
});

test('backup do Financeiro sai com o PDF anexado', async () => {
  const PDF = Buffer.from('%PDF-1.4\n% boleto do teste\n%%EOF\n');
  const up = await pedir('/financeiro/api/arquivos', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-Nome-Arquivo': encodeURIComponent('boleto março.pdf') }, body: PDF });
  assert.strictEqual(up.status, 200);
  const arquivo = await up.json();
  await enviar('PUT', '/financeiro/api/dados/contas/c-boleto', { tipo: 'pagar', descricao: 'Boleto', valor: 99.9, vencimento: '2026-12-10', situacao: 'aberta', arquivo });
  const r = await pedir('/financeiro/api/backup');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.headers.get('content-disposition'), `attachment; filename="backup-financeiro-${hojeSP()}.json"`);
  const b = await r.json();
  assert.strictEqual(b.app, 'financeiro');
  assert.ok(b.dados.contas.some(c => c.id === 'c-boleto'));
  assert.strictEqual(b.arquivos[arquivo.id].nome, 'boleto março.pdf');
  assert.ok(Buffer.from(b.arquivos[arquivo.id].dados, 'base64').equals(PDF), 'os mesmos bytes do PDF');
});

test('Painel: cartão do Financeiro abre e mostra as contas vencendo', async () => {
  await enviar('PUT', '/financeiro/api/dados/contas/c-vencida', { tipo: 'pagar', descricao: 'Luz', valor: 300, vencimento: diasAte(-3), situacao: 'aberta' });
  await enviar('PUT', '/financeiro/api/dados/contas/c-hoje', { tipo: 'receber', descricao: 'Frete', valor: 900, vencimento: diasAte(0), situacao: 'aberta' });
  const html = await (await pedir('/')).text();
  const cartao = html.match(/<a class="cartao" href="\/financeiro\/"[\s\S]*?<\/a>/);
  assert.ok(cartao, 'o cartão do Financeiro abre');
  assert.match(cartao[0], /class="aviso"[^>]*>A pagar: \d+ vencidas?[^<]*· A receber: [^<]*1 hoje/);
  assert.ok(!/class="aviso"/.test(html.replace(cartao[0], '')), 'o aviso só no cartão do Financeiro');
  assert.match(await (await pedir('/financeiro/')).text(), /window\.PAINEL = \{[^<]*"sistema":"financeiro"/);
});

test('operação a receber vence 30 dias depois; paga direto no Controle conta como recebida na data dela', () => {
  const r = calc({ operacao: { km: [
    { id: 'o-a', data: '2026-10-20', valor: 100, pago: false },
    { id: 'o-b', data: '2026-10-25', valor: 200, pago: false },
    { id: 'o-c', data: '2026-11-02', valor: 300, pago: true },
  ] } });
  const p = id => r.contas.find(c => c.id === 'auto:operacao:km:' + id);
  assert.deepStrictEqual([p('o-a').vencimento, p('o-a').prazo], ['2026-11-19', 'vencida']);
  assert.deepStrictEqual([p('o-b').vencimento, p('o-b').prazo], ['2026-11-24', 'semana']);
  assert.deepStrictEqual([p('o-c').situacao, p('o-c').pagoEm], ['paga', '2026-11-02']);
});

test('multa paga pela empresa vira conta a pagar até ser paga; do motorista, cancelada ou sem vencimento não entra', () => {
  const multa = (id, extra) => Object.assign({ id, data: '2026-11-02', veiculoTipo: 'caminhao', veiculoId: 'cam-1', infracao: 'Excesso de velocidade', orgao: 'PRF', valor: 195.23, vencimento: '2026-11-25', quemPaga: 'empresa', situacao: 'aguardando' }, extra);
  // as multas são do RH; as antigas que ficaram no DECONTO também entram (com o mesmo id, vale a do RH)
  const r = calc({ frota: {
    caminhoes: [{ id: 'cam-1', placa: 'ABC1D23', empresa: D }], semirreboques: [{ id: 'sr-1', placa: 'SRB1A11', empresa: M }],
    multas: [
      multa('mu-sr', { veiculoTipo: 'semirreboque', veiculoId: 'sr-1', valor: 130.16, vencimento: '2026-11-19', situacao: 'recurso' }),
      multa('mu-paga', { valor: 999 }), multa('mu-mot', { quemPaga: 'motorista' }),
    ],
  }, rh: {
    multas: [
      multa('mu-1'),
      multa('mu-paga', { situacao: 'paga', pagoEm: '2026-11-18', valorPago: 156.18 }),
      multa('mu-paga-sem-data', { situacao: 'paga' }),
      multa('mu-canc', { situacao: 'cancelada' }),
      multa('mu-sem-venc', { vencimento: '' }), multa('mu-sem-valor', { valor: null }), multa('mu-sem-quem', { quemPaga: '' }),
    ],
  } });
  assert.deepStrictEqual(r.contas.map(c => c.id).sort(), ['auto:rh:multas:mu-1', 'auto:rh:multas:mu-paga', 'auto:rh:multas:mu-paga-sem-data', 'auto:rh:multas:mu-sr']);
  const m1 = por(r, 'auto:rh:multas:mu-1');
  assert.deepStrictEqual([m1.tipo, m1.valor, m1.situacao, m1.vencimento, m1.empresa, m1.categoria, m1.pessoa, m1.prazo, m1.aPrazo],
    ['pagar', 195.23, 'aberta', '2026-11-25', D, 'Multas', 'PRF', 'semana', false]);
  assert.deepStrictEqual(m1.origem, { sistema: 'rh', col: 'multas', id: 'mu-1', link: '/rh/#multas' });
  assert.strictEqual(m1.descricao, 'Multa · Excesso de velocidade · ABC1D23');
  const sr = por(r, 'auto:rh:multas:mu-sr');
  assert.deepStrictEqual([sr.empresa, sr.situacao, sr.prazo, sr.origem.link], [M, 'aberta', 'vencida', '/rh/#multas'], 'em recurso continua a pagar; a antiga do DECONTO abre no RH');
  const pg = por(r, 'auto:rh:multas:mu-paga');
  assert.deepStrictEqual([pg.situacao, pg.pagoEm, pg.valorPago, pg.valor, pg.prazo], ['paga', '2026-11-18', 156.18, 195.23, ''], 'data e valor pagos vêm da multa (a do RH)');
  const sd = por(r, 'auto:rh:multas:mu-paga-sem-data');
  assert.deepStrictEqual([sd.pagoEm, sd.valorPago], ['2026-11-25', 195.23]);
  assert.strictEqual(mexeNoFinanceiro('rh', { tipo: 'set', col: 'multas' }), true, 'gravar multa no RH avisa o Financeiro');
  assert.strictEqual(mexeNoFinanceiro('frota', { tipo: 'set', col: 'multas' }), false, 'o DECONTO não grava mais multa');
});

test('sinistro: franquia a pagar e valor a receber, pagos e recebidos pelas datas do próprio sinistro', () => {
  const sin = (id, extra) => Object.assign({ id, data: '2026-11-02', veiculoTipo: 'caminhao', veiculoId: 'cam-1', tipo: 'colisao', terceiro: 'Terceiro Exemplo', seguro: true, franquia: 2500.5, valorReceber: 1800.25, situacao: 'aberto' }, extra);
  const r = calc({ frota: {
    caminhoes: [{ id: 'cam-1', placa: 'ABC1D23', empresa: D }], semirreboques: [{ id: 'sr-1', placa: 'SRB1A11', empresa: M }],
    sinistros: [
      sin('si-1'),
      sin('si-datas', { veiculoTipo: 'semirreboque', veiculoId: 'sr-1', franquiaVence: '2026-11-27', previsaoReceber: '2026-11-20', franquiaPagaEm: '2026-11-18', recebidoEm: '2026-11-19' }),
      sin('si-sem-valor', { franquia: null, valorReceber: 0 }),
      sin('si-sem-data', { data: '' }),
    ],
  } });
  assert.deepStrictEqual(r.contas.map(c => c.id).sort(), ['auto:frota:sinistros:si-1:franquia', 'auto:frota:sinistros:si-1:receber', 'auto:frota:sinistros:si-datas:franquia', 'auto:frota:sinistros:si-datas:receber']);
  const f = por(r, 'auto:frota:sinistros:si-1:franquia');
  assert.deepStrictEqual([f.tipo, f.valor, f.situacao, f.vencimento, f.empresa, f.categoria, f.prazo, f.descricao],
    ['pagar', 2500.5, 'aberta', '2026-11-02', D, 'Sinistros', 'vencida', 'Sinistro · franquia · ABC1D23'], 'sem vencimento da franquia: a data do sinistro');
  assert.deepStrictEqual(f.origem, { sistema: 'frota', col: 'sinistros', id: 'si-1:franquia', link: '/frota/#sinistros' });
  const rc = por(r, 'auto:frota:sinistros:si-1:receber');
  assert.deepStrictEqual([rc.tipo, rc.valor, rc.situacao, rc.vencimento, rc.empresa, rc.categoria, rc.pessoa, rc.descricao],
    ['receber', 1800.25, 'aberta', '2026-12-02', D, 'Sinistros', 'Terceiro Exemplo', 'Sinistro · a receber · ABC1D23'], 'sem previsão: 30 dias depois do sinistro');
  const fd = por(r, 'auto:frota:sinistros:si-datas:franquia'), rd = por(r, 'auto:frota:sinistros:si-datas:receber');
  assert.deepStrictEqual([fd.empresa, fd.vencimento, fd.situacao, fd.pagoEm, fd.valorPago], [M, '2026-11-27', 'paga', '2026-11-18', 2500.5]);
  assert.deepStrictEqual([rd.vencimento, rd.situacao, rd.pagoEm, rd.valorPago], ['2026-11-20', 'paga', '2026-11-19', 1800.25]);
  assert.strictEqual(mexeNoFinanceiro('frota', { tipo: 'set', col: 'sinistros' }), true, 'gravar sinistro avisa o Financeiro');
});

test('receita do DECONTO: dia com valor é conta a receber; receber pelo Financeiro grava "recebido em" no dia e avisa ao vivo', async () => {
  // o cálculo: vence 30 dias depois, empresa do caminhão, recebida com "recebido em"; sem valor ou sem data não entra
  const dia = (id, extra) => Object.assign({ id, data: '2026-11-02', caminhaoId: 'cam-1', kmInicial: 1, kmFinal: 2, origem: 'Cidade A', destino: 'Cidade B', cliente: 'Cliente Exemplo', valor: 1234.5 }, extra);
  const r = calc({ frota: { caminhoes: [{ id: 'cam-1', placa: 'ABC1D23', empresa: D }], dias: [
    dia('d-1'), dia('d-rec', { recebidoEm: '2026-11-10' }), dia('d-sem-cam', { caminhaoId: 'nao-existe', cliente: '' }),
    dia('d-0', { valor: null }), dia('d-neg', { valor: -5 }), dia('d-sem-data', { data: '' }),
  ] } });
  assert.deepStrictEqual(r.contas.map(c => c.id).sort(), ['auto:frota:dias:d-1', 'auto:frota:dias:d-rec', 'auto:frota:dias:d-sem-cam']);
  const c = por(r, 'auto:frota:dias:d-1');
  assert.deepStrictEqual([c.tipo, c.valor, c.situacao, c.vencimento, c.prazo, c.empresa, c.pessoa, c.descricao],
    ['receber', 1234.5, 'aberta', '2026-12-02', '', D, 'Cliente Exemplo', 'Frete · Cliente Exemplo · Cidade A → Cidade B · ABC1D23']);
  assert.deepStrictEqual(c.origem, { sistema: 'frota', col: 'dias', id: 'd-1', link: '/frota/#dia' });
  const rec = por(r, 'auto:frota:dias:d-rec');
  assert.deepStrictEqual([rec.situacao, rec.pagoEm, rec.valorPago], ['paga', '2026-11-10', 1234.5]);
  const semCam = por(r, 'auto:frota:dias:d-sem-cam');
  assert.deepStrictEqual([semCam.empresa, semCam.descricao], ['Sem empresa', 'Frete · Cidade A → Cidade B']);
  assert.strictEqual(mexeNoFinanceiro('frota', { tipo: 'set', col: 'dias' }), true, 'gravar dia avisa o Financeiro');

  // a rota: recebe, desfaz e recusa, como a da operação
  await enviar('PUT', '/frota/api/dados/dias/dia-rec', { data: '2026-11-15', caminhaoId: 'cam-1', kmInicial: 1, kmFinal: 2, cliente: 'Cliente Exemplo', valor: 800 });
  const fr = await ouvir('/frota/api/eventos'), f = await ouvir('/financeiro/api/eventos');
  await enviar('POST', '/financeiro/api/receber-dia/dia-rec', { pago: true, data: '2026-11-21' });
  const doDia = async () => (await (await pedir('/frota/api/dados')).json()).dias.find(x => x.id === 'dia-rec');
  const d = await doDia();
  assert.deepStrictEqual([d.recebidoEm, d.valor, d.cliente, 'pago' in d], ['2026-11-21', 800, 'Cliente Exemplo', false]);
  assert.match(await fr.fim(), /"recebidoEm":"2026-11-21"/);
  assert.match(await f.fim(), /"tipo":"financeiro"/);
  const conta = async () => (await contas()).contas.find(x => x.id === 'auto:frota:dias:dia-rec');
  let k = await conta();
  assert.deepStrictEqual([k.situacao, k.pagoEm, k.valorPago], ['paga', '2026-11-21', 800]);
  await enviar('POST', '/financeiro/api/receber-dia/dia-rec', { pago: false });
  assert.ok(!('recebidoEm' in await doDia()));
  k = await conta();
  assert.deepStrictEqual([k.situacao, k.pagoEm], ['aberta', '']);
  await enviar('PUT', '/frota/api/dados/dias/dia-sem', { data: '2026-11-15', caminhaoId: 'cam-1', kmInicial: 1, kmFinal: 2, valor: null });
  const post = (id, corpo) => pedir('/financeiro/api/receber-dia/' + id, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  assert.strictEqual((await post('dia-sem', { pago: true })).status, 400);
  assert.strictEqual((await post('nao-existe', { pago: true })).status, 404);
  assert.strictEqual((await post('dia-rec', { pago: true, data: '31/11/2026' })).status, 400);
  assert.strictEqual((await fetch(BASE + '/financeiro/api/receber-dia/dia-rec', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"pago":true}' })).status, 401, 'sem login');
  assert.ok(!('recebidoEm' in await doDia()), 'nada mudou com as recusas');
});

test('contas recorrentes: um mês por conta, do início até o mês que vem; dia 31 em fevereiro; parcelas; valor novo só nos meses não pagos', async () => {
  const rec = (id, extra) => Object.assign({ id, tipo: 'pagar', descricao: 'Aluguel do pátio', categoria: 'Aluguel', empresa: D, pessoa: 'Imobiliária Exemplo', valor: 1500, dia: 10, inicio: '2026-09', fim: '', parcelas: null }, extra);
  const pago = (rid, mes, extra) => Object.assign({ id: `auto:financeiro:recorrentes:${rid}:${mes}`, origem: `financeiro:recorrentes:${rid}:${mes}`, vencimento: `${mes}-10`, situacao: 'paga', pagoEm: `${mes}-09`, valorPago: 1500, forma: 'Pix' }, extra);
  const dados = (alug = {}) => ({ financeiro: {
    recorrentes: [
      rec('r-alug', alug),
      rec('r-31', { dia: 31, inicio: '2026-01', parcelas: 3, valor: 99.9 }),
      rec('r-rec', { tipo: 'receber', descricao: 'Aluguel da sala', empresa: '', pessoa: 'Cliente Exemplo', valor: 800, dia: 5, inicio: '2026-11', fim: '2027-06' }),
      rec('r-fim', { inicio: '2026-10', fim: '2026-10' }),
      rec('r-futuro', { inicio: '2027-01' }),
      rec('r-sem-valor', { valor: 0 }), rec('r-dia-0', { dia: 0 }), rec('r-dia-32', { dia: 32 }), rec('r-inicio', { inicio: '09/2026' }), rec('r-tipo', { tipo: 'outro' }), rec('', {}),
    ],
    contas: [pago('r-alug', '2026-09'), pago('r-rec', '2026-11', { vencimento: '2026-11-05', pagoEm: '2026-11-06', valorPago: 800 })],
  } });
  const ids = r => r.contas.map(c => c.id.replace('auto:financeiro:recorrentes:', '')).sort();
  let r = calc(dados());
  assert.deepStrictEqual(ids(r), ['r-31:2026-01', 'r-31:2026-02', 'r-31:2026-03', 'r-alug:2026-09', 'r-alug:2026-10', 'r-alug:2026-11', 'r-alug:2026-12', 'r-fim:2026-10', 'r-rec:2026-11', 'r-rec:2026-12'],
    'hoje é 20/11: até dezembro; 3 parcelas param em março; o fim para em outubro; o que começa em janeiro ainda não tem conta');
  assert.deepStrictEqual(['01', '02', '03'].map(m => por(r, 'auto:financeiro:recorrentes:r-31:2026-' + m)).map(c => [c.vencimento, c.parcela, c.parcelas]),
    [['2026-01-31', 1, 3], ['2026-02-28', 2, 3], ['2026-03-31', 3, 3]], 'dia 31 em fevereiro vence no dia 28');
  const out = por(r, 'auto:financeiro:recorrentes:r-alug:2026-10');
  assert.deepStrictEqual([out.tipo, out.valor, out.vencimento, out.situacao, out.prazo, out.empresa, out.categoria, out.pessoa, out.descricao, 'parcela' in out],
    ['pagar', 1500, '2026-10-10', 'aberta', 'vencida', D, 'Aluguel', 'Imobiliária Exemplo', 'Aluguel do pátio', false]);
  assert.deepStrictEqual(out.origem, { sistema: 'financeiro', col: 'recorrentes', id: 'r-alug:2026-10', link: '/financeiro/#recorrentes' });
  const set = por(r, 'auto:financeiro:recorrentes:r-alug:2026-09');
  assert.deepStrictEqual([set.situacao, set.pagoEm, set.valorPago, set.forma, set.valor], ['paga', '2026-09-09', 1500, 'Pix', 1500], 'pago pelo "Pagar" de sempre');
  const sala = por(r, 'auto:financeiro:recorrentes:r-rec:2026-11');
  assert.deepStrictEqual([sala.tipo, sala.empresa, sala.situacao, sala.pagoEm, sala.valorPago, sala.vencimento], ['receber', 'Sem empresa', 'paga', '2026-11-06', 800, '2026-11-05'], 'a receber também');
  const dez = por(r, 'auto:financeiro:recorrentes:r-rec:2026-12');
  assert.deepStrictEqual([dez.situacao, dez.vencimento], ['aberta', '2026-12-05']);

  // mudar o valor: só os meses não pagos; o mês pago fica com o que foi pago
  r = calc(dados({ valor: 1650 }));
  assert.deepStrictEqual(['09', '10', '11', '12'].map(m => por(r, 'auto:financeiro:recorrentes:r-alug:2026-' + m).valor), [1500, 1650, 1650, 1650]);
  // encerrar antes do mês pago: o mês pago continua (o dinheiro já saiu)
  r = calc(dados({ fim: '2026-08' }));
  assert.deepStrictEqual(ids(r).filter(i => i.startsWith('r-alug')), ['r-alug:2026-09']);
  // virada do ano: em dezembro vai até janeiro
  r = calcularFinanceiro(dados(), '2026-12-15');
  assert.strictEqual(ids(r).filter(i => i.startsWith('r-alug')).pop(), 'r-alug:2027-01');
  assert.ok(ids(r).includes('r-futuro:2027-01'), 'o que começa no mês que vem já aparece');

  // a rota das contas manda as recorrentes para a aba
  await enviar('PUT', '/financeiro/api/dados/recorrentes/rc-rota', rec('rc-rota', { inicio: hojeSP().slice(0, 7) }));
  const k = await contas();
  assert.deepStrictEqual(k.recorrentes.map(x => x.id), ['rc-rota']);
  assert.ok(k.contas.some(c => c.id === `auto:financeiro:recorrentes:rc-rota:${hojeSP().slice(0, 7)}`));
});

test('contrato mensal de locação: mês fechado vira conta a receber (mensal proporcional, hora excedente); a operação dentro dele não', () => {
  /* setembro: 16 a 30 = 15 de 30 dias → mensal 4.500 e 30 h incluídas; usou 20 h → 4.500, vence 10/10.
     outubro: inteiro → 9.000 e 60 h; usou 50 + 15,5 = 65,5 h → 5,5 h × 200 = 1.100 → 10.100, vence 10/11; recebido em 12/11.
     novembro ainda não acabou (hoje 20/11): não vira conta. ctr-fim: agosto, 20 de 31 dias → 2.000 e 20 h; usou 25 h → +500 → 2.500;
     vence no dia 31 de setembro, que vira 30/09. */
  const op = (id, data, extra) => Object.assign({ id, data, caminhaoId: 'mk-1', cliente: 'Cliente Exemplo', kmInicial: 1, kmFinal: 2, valor: null, pago: false }, extra);
  const r = calc({
    frota: { caminhoes: [{ id: 'mk-1', placa: 'CTR1A11', empresa: D }] },
    operacao: {
      caminhoes: [{ id: 'mk-2', placa: 'CTR2B22' }],
      contratos: [
        { id: 'ctr-1', cliente: 'Cliente Exemplo', caminhaoId: 'mk-1', inicio: '2026-09-16', fim: '', valorMensal: 9000, horasIncluidas: 60, valorHoraExcedente: 200, diaVencimento: 10, recebidos: { '2026-10': '2026-11-12' } },
        { id: 'ctr-fim', cliente: 'Outro Cliente Teste', caminhaoId: 'mk-2', inicio: '2026-08-01', fim: '2026-08-20', valorMensal: 3100, horasIncluidas: 31, valorHoraExcedente: 100, diaVencimento: 31 },
        { id: 'ctr-torto', cliente: '', caminhaoId: 'mk-1', inicio: '2026-01-01', valorMensal: 100 },
        { id: 'ctr-ao-contrario', cliente: 'Cliente Exemplo', caminhaoId: 'mk-1', inicio: '2026-06-10', fim: '2026-06-01', valorMensal: 100 },
      ],
      km: [
        op('k-set', '2026-09-20', { horimetroInicial: 100, horimetroFinal: 120, valor: 800 }),
        op('k-out1', '2026-10-05', { cliente: '  cliente   EXEMPLO ', horimetroInicial: 120, horimetroFinal: 170, valor: 999, pago: true }),
        op('k-out2', '2026-10-25', { horimetroInicial: 170, horimetroFinal: 185.5 }),
        op('k-antes', '2026-09-10', { valor: 700 }),
        op('k-outro-cam', '2026-10-07', { caminhaoId: 'mk-2', valor: 500, horimetroInicial: 0, horimetroFinal: 30 }),
        op('k-outro-cli', '2026-10-08', { cliente: 'Outra Empresa Teste', valor: 300, horimetroInicial: 0, horimetroFinal: 10 }),
        op('k-ago', '2026-08-15', { caminhaoId: 'mk-2', cliente: 'Outro Cliente Teste', horimetroInicial: 0, horimetroFinal: 25 }),
        op('k-ago-fora', '2026-08-25', { caminhaoId: 'mk-2', cliente: 'Outro Cliente Teste', valor: 400, horimetroInicial: 25, horimetroFinal: 35 }),
      ],
    },
  });
  const ids = r.contas.map(c => c.id).sort();
  assert.deepStrictEqual(ids.filter(id => id.includes(':contratos:')), ['auto:operacao:contratos:ctr-1:2026-09', 'auto:operacao:contratos:ctr-1:2026-10', 'auto:operacao:contratos:ctr-fim:2026-08']);
  assert.deepStrictEqual(ids.filter(id => id.includes(':km:')), ['auto:operacao:km:k-ago-fora', 'auto:operacao:km:k-antes', 'auto:operacao:km:k-outro-cam', 'auto:operacao:km:k-outro-cli'],
    'a operação dentro do contrato não vira conta própria');
  const set = por(r, 'auto:operacao:contratos:ctr-1:2026-09');
  assert.deepStrictEqual([set.tipo, set.valor, set.vencimento, set.situacao, set.prazo, set.empresa, set.pessoa, set.categoria],
    ['receber', 4500, '2026-10-10', 'aberta', 'vencida', D, 'Cliente Exemplo', 'Locação'], 'primeiro mês pela metade');
  assert.deepStrictEqual(set.origem, { sistema: 'operacao', col: 'contratos', id: 'ctr-1:2026-09', link: '/operacao/#contratos' });
  assert.strictEqual(set.descricao, 'Contrato · Cliente Exemplo · 09/2026 · CTR1A11');
  const out = por(r, 'auto:operacao:contratos:ctr-1:2026-10');
  assert.deepStrictEqual([out.valor, out.vencimento, out.situacao, out.pagoEm, out.valorPago], [10100, '2026-11-10', 'paga', '2026-11-12', 10100], 'hora excedente; recebido no contrato');
  const ago = por(r, 'auto:operacao:contratos:ctr-fim:2026-08');
  assert.deepStrictEqual([ago.valor, ago.vencimento, ago.empresa, ago.descricao], [2500, '2026-09-30', 'Sem empresa', 'Contrato · Outro Cliente Teste · 08/2026 · CTR2B22'], 'último mês pela metade; dia 31 em mês de 30');
  assert.strictEqual(mexeNoFinanceiro('operacao', { tipo: 'set', col: 'contratos' }), true, 'gravar contrato avisa o Financeiro');
});
