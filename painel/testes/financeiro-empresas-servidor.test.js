'use strict';
/* Testes das empresas do Financeiro no servidor. Rodar: node --test painel/testes/financeiro-empresas-servidor.test.js
   Primeiro o cálculo (funções puras, sem servidor); depois as três empresas que existem desde o começo,
   com o servidor num processo filho e pastas temporárias (ele sobe mais de uma vez com os mesmos dados). */
const { test, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { calcularFinanceiro, fluxoDoMes } = require('../servidor/financeiro');

// ---------- cálculo ----------
const HOJE = '2026-11-20';
const DEC = 'Deconto Auto Socorro Transportes', GP = 'Prestadora GP', MD = 'MD Terraplanagem', SEM = 'Sem empresa';
const CAD = [{ id: 'emp-deconto', nome: DEC, ativa: true }, { id: 'emp-gp', nome: GP, ativa: true }, { id: 'emp-md', nome: MD, ativa: true }];
const conta = (id, extra) => Object.assign({ id, tipo: 'pagar', descricao: 'Conta ' + id, categoria: 'Outros', valor: 100, vencimento: '2026-11-25', situacao: 'aberta' }, extra);
const calc = dados => calcularFinanceiro(dados, HOJE);
const emp = (r, id) => (r.contas.find(c => c.id === id) || {}).empresa;

test('conta lançada: vale a empresa do cadastro pelo id; mudar o nome no cadastro muda na conta', () => {
  const contas = [
    conta('c-id', { empresaId: 'emp-gp', empresa: 'nome de quando foi salva' }),
    conta('c-texto', { empresa: '  deconto  AUTO socorro transportes ' }),
    conta('c-fora', { empresa: 'Firma de Fora' }),
    conta('c-vazia', { empresa: '' }),
    conta('c-id-sumiu', { empresaId: 'emp-apagada', empresa: 'Firma Antiga' }),
  ];
  const r = calc({ financeiro: { empresas: CAD, contas } });
  assert.deepStrictEqual(['c-id', 'c-texto', 'c-fora', 'c-vazia', 'c-id-sumiu'].map(id => emp(r, id)), [GP, DEC, 'Firma de Fora', SEM, 'Firma Antiga']);
  assert.strictEqual(r.contas.find(c => c.id === 'c-id').empresaId, 'emp-gp', 'o id vai junto, para a correção');
  // as do cadastro primeiro (em ordem), depois os nomes de fora dele e, por fim, "Sem empresa"
  assert.deepStrictEqual(r.empresas, [DEC, MD, GP, 'Firma Antiga', 'Firma de Fora', SEM]);
  const novo = calc({ financeiro: { empresas: CAD.map(e => (e.id === 'emp-gp' ? Object.assign({}, e, { nome: 'GP Serviços' }) : e)), contas } });
  assert.strictEqual(emp(novo, 'c-id'), 'GP Serviços');
  assert.deepStrictEqual(novo.empresas.slice(0, 3), [DEC, 'GP Serviços', MD]);
  assert.strictEqual(fluxoDoMes(novo.contas, '2026-11', 'GP Serviços').totais.saidasPrev, 100, 'o filtro por empresa acompanha o nome novo');
});

test('automática herda a empresa do veículo sem diferença de maiúscula, acento ou espaço; nome de fora do cadastro fica como está', () => {
  const ab = (id, caminhaoId) => ({ id, data: '2026-11-03', caminhaoId, litros: 100, valor: 500 });
  const r = calc({
    financeiro: { empresas: CAD.concat([{ id: 'emp-x', nome: 'Nome Novo Ltda', nomesAntigos: ['Nome Velho'], ativa: true }]) },
    frota: {
      caminhoes: [{ id: 'cam-1', placa: 'AAA1A11', empresa: 'deconto auto socorro transportes' }, { id: 'cam-2', placa: 'BBB2B22', empresa: ' MD   Terraplánagem ' },
        { id: 'cam-3', placa: 'CCC3C33', empresa: 'Transportes de Fora' }, { id: 'cam-4', placa: 'DDD4D44', empresa: '' }, { id: 'cam-5', placa: 'EEE5E55', empresa: 'NOME VELHO' }],
      semirreboques: [{ id: 'sr-1', placa: 'SRB1A11', empresa: 'PRESTADORA GP' }],
      abastecimentos: [ab('a1', 'cam-1'), ab('a2', 'cam-2'), ab('a3', 'cam-3'), ab('a4', 'cam-4'), ab('a5', 'cam-5')],
      manutencoes: [{ id: 'm1', data: '2026-11-04', veiculoTipo: 'semirreboque', veiculoId: 'sr-1', tipo: 'Pneus', valor: 300 }],
    },
  });
  assert.deepStrictEqual(['a1', 'a2', 'a3', 'a4', 'a5'].map(id => emp(r, 'auto:frota:abastecimentos:' + id)), [DEC, MD, 'Transportes de Fora', SEM, 'Nome Novo Ltda']);
  assert.strictEqual(emp(r, 'auto:frota:manutencoes:m1'), GP);
  assert.deepStrictEqual(r.empresas, [DEC, MD, 'Nome Novo Ltda', GP, 'Transportes de Fora', SEM]);
});

test('automática que veio sem empresa: vale a escolhida na tela, num registro à parte do "a prazo"; a do veículo não é trocada', () => {
  const base = {
    frota: { caminhoes: [{ id: 'cam-1', placa: 'AAA1A11', empresa: DEC }, { id: 'cam-2', placa: 'BBB2B22' }], abastecimentos: [{ id: 'a1', data: '2026-11-03', caminhaoId: 'cam-1', litros: 100, valor: 500 }], manutencoes: [{ id: 'm2', data: '2026-11-05', veiculoTipo: 'caminhao', veiculoId: 'cam-2', tipo: 'Freios', valor: 200 }] },
    operacao: { km: [{ id: 'op-1', data: '2026-11-10', caminhaoId: 'cam-2', cliente: 'Cliente Teste', valor: 900, pago: false }] },
    estoque: { materiais: [{ id: 'f1', nome: 'Filtro', categoria: 'Filtros' }], movimentos: [{ id: 'mv-1', tipo: 'entrada', materialId: 'f1', data: '2026-11-03', qtd: 10, valorUnit: 40 }, { id: 'mv-2', tipo: 'entrada', materialId: 'f1', data: '2026-11-04', qtd: 1, valorUnit: 40 }] },
  };
  const despesas = [{ id: 'dp-1', data: '2026-11-06', funcionario: 'Funcionário Teste', tipo: 'pedagio', valor: 45, situacao: 'aprovada' }];
  const escolha = (chave, empresaId) => ({ id: 'empresa:' + chave, origem: 'empresa:' + chave, empresaId });
  const r = calc(Object.assign({}, base, { financeiro: { empresas: CAD, despesas, contas: [
    escolha('estoque:movimentos:mv-1', 'emp-md'),
    escolha('financeiro:despesas:dp-1', 'emp-gp'),
    escolha('operacao:km:op-1', 'emp-gp'),
    escolha('frota:manutencoes:m2', 'emp-md'),
    { id: 'auto:frota:manutencoes:m2', origem: 'frota:manutencoes:m2', vencimento: '2026-11-30', situacao: 'aberta' },
    escolha('frota:abastecimentos:a1', 'emp-gp'),
  ] } }));
  const c = id => r.contas.find(x => x.id === 'auto:' + id);
  assert.deepStrictEqual([c('estoque:movimentos:mv-1').empresa, c('estoque:movimentos:mv-1').empresaId, c('estoque:movimentos:mv-1').situacao, c('estoque:movimentos:mv-1').aPrazo], [MD, 'emp-md', 'paga', false], 'só a empresa: continua paga na data, sem "a prazo"');
  assert.strictEqual(c('estoque:movimentos:mv-2').empresa, SEM, 'a que ninguém escolheu continua sem empresa');
  assert.deepStrictEqual([c('financeiro:despesas:dp-1').empresa, c('financeiro:despesas:dp-1').situacao], [GP, 'aberta'], 'o reembolso continua aberto');
  assert.deepStrictEqual([c('operacao:km:op-1').empresa, c('operacao:km:op-1').tipo], [GP, 'receber'], 'a receber também');
  assert.deepStrictEqual([c('frota:manutencoes:m2').empresa, c('frota:manutencoes:m2').aPrazo, c('frota:manutencoes:m2').vencimento], [MD, true, '2026-11-30'], 'junto com o "a prazo"');
  assert.deepStrictEqual([c('frota:abastecimentos:a1').empresa, c('frota:abastecimentos:a1').empresaId], [DEC, undefined], 'o veículo tem empresa: vale a dele');
  assert.strictEqual(r.contas.length, 6, 'os registros de cima não viram contas');
});

test('recorrente e máquina com a empresa do cadastro; a desativada sai dos filtros quando não tem mais nada', () => {
  const cad = CAD.map(e => (e.id === 'emp-md' ? Object.assign({}, e, { ativa: false }) : e)).concat([{ id: 'emp-parada', nome: 'Parada Ltda', ativa: false }]);
  const recorrentes = [{ id: 'rc-1', tipo: 'pagar', descricao: 'Internet', empresaId: 'emp-gp', valor: 100, dia: 10, inicio: '2026-11' }, { id: 'rc-2', tipo: 'pagar', descricao: 'Antiga', valor: 50, dia: 10, inicio: '2026-11' }];
  const r = calc({ financeiro: { empresas: cad, recorrentes, maquinas: [{ id: 'maq-1', nome: 'Retro Teste', empresaId: 'emp-md' }] } });
  assert.strictEqual(emp(r, 'auto:financeiro:recorrentes:rc-1:2026-11'), GP);
  assert.strictEqual(emp(r, 'auto:financeiro:recorrentes:rc-2:2026-11'), SEM, 'a recorrente antiga, sem empresa');
  assert.deepStrictEqual(r.empresas, [DEC, MD, GP, SEM], 'a MD está desativada mas tem máquina; a Parada não tem nada');
});

test('sem cadastro de empresas nada muda: o nome escrito vale como está', () => {
  const r = calc({ financeiro: { contas: [conta('a', { empresa: 'Deconto Transportes' }), conta('b', { empresa: 'DECONTO TRANSPORTES' }), conta('c', {})] } });
  assert.deepStrictEqual(r.empresas, ['Deconto Transportes', 'DECONTO TRANSPORTES', SEM]);
});

// ---------- servidor: as três empresas desde o começo ----------
const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 107;
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-financeiro-empresas-'));
const PUBLICO = path.join(tmp, 'publico');
fs.mkdirSync(PUBLICO, { recursive: true });
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle de Operação'], ['estoque.html', 'Estoque'], ['rh.html', 'RH'], ['financeiro.html', 'Financeiro']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);
let proc = null, cookie = '';
function subir(pasta) {
  return new Promise((ok, falha) => {
    let saida = '', pronto = false;
    proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: 'senhaTeste1', PASTA_DADOS: path.join(tmp, pasta), PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stdout.on('data', async c => {
      saida += c;
      if (!saida.includes('Painel Deconto em') || pronto) return;
      pronto = true;
      const r = await fetch(BASE + '/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'admin', senha: 'senhaTeste1' }) });
      cookie = r.headers.get('set-cookie').split(';')[0];
      clearTimeout(demora);
      ok();
    });
    proc.stderr.on('data', c => { saida += c; });
    proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
    const demora = setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 8000);
  });
}
const parar = () => new Promise(ok => { if (!proc) return ok(); proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); proc = null; });
after(async () => { await parar(); fs.rmSync(tmp, { recursive: true, force: true }); });
const pedir = async (metodo, rota, corpo) => {
  const r = await fetch(BASE + rota, { method: metodo, headers: { cookie, 'Content-Type': 'application/json' }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  assert.strictEqual(r.status, 200, metodo + ' ' + rota + ': ' + await r.clone().text());
  return r.json();
};
const nomes = async () => (await pedir('GET', '/financeiro/api/contas')).cadEmpresas.map(e => e.nome).sort();

test('as três empresas existem desde o começo; a que a pessoa tirou não volta quando o servidor sobe de novo', { timeout: 60000 }, async () => {
  await subir('data');
  assert.deepStrictEqual(await nomes(), [DEC, MD, GP]);
  const d = await pedir('GET', '/financeiro/api/contas');
  assert.ok(d.cadEmpresas.every(e => e.id && e.ativa === true), 'com id e ativas');
  assert.deepStrictEqual(d.empresas, [DEC, MD, GP], 'os filtros já oferecem as três');
  // o cadastro grava pela rota de sempre; a conta guarda o id
  const gp = d.cadEmpresas.find(e => e.nome === GP);
  await pedir('PUT', '/financeiro/api/dados/empresas/emp-nova', { nome: 'Empresa Nova Teste', ativa: true });
  await pedir('PUT', '/financeiro/api/dados/contas/ct-1', { tipo: 'pagar', descricao: 'Aluguel', empresaId: gp.id, valor: 1500, vencimento: '2026-11-25', situacao: 'aberta' });
  await pedir('PUT', '/financeiro/api/dados/empresas/' + gp.id, Object.assign({}, gp, { nome: 'GP Serviços' }));
  const depois = await pedir('GET', '/financeiro/api/contas?mes=2026-11&empresa=' + encodeURIComponent('GP Serviços'));
  assert.strictEqual(depois.contas.find(c => c.id === 'ct-1').empresa, 'GP Serviços', 'a conta acompanha o nome novo');
  assert.strictEqual(depois.fluxo.totais.saidasPrev, 1500);
  // tirar uma (pela rota de apagar) e subir de novo: fica como a pessoa deixou
  await pedir('DELETE', '/financeiro/api/dados/empresas/' + d.cadEmpresas.find(e => e.nome === MD).id);
  await parar();
  await subir('data');
  assert.deepStrictEqual(await nomes(), [DEC, 'Empresa Nova Teste', 'GP Serviços']);
});

test('Financeiro que já tinha dados e ainda não tinha empresas: ganha as três e não perde nada', { timeout: 60000 }, async () => {
  await parar();
  fs.mkdirSync(path.join(tmp, 'antigo'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'antigo', 'financeiro.json'), JSON.stringify({ contas: { 'ct-velha': { id: 'ct-velha', tipo: 'pagar', descricao: 'Conta de antes', valor: 80, vencimento: '2026-11-25', situacao: 'aberta' } }, recorrentes: {} }));
  await subir('antigo');
  assert.deepStrictEqual(await nomes(), [DEC, MD, GP]);
  const d = await pedir('GET', '/financeiro/api/contas');
  assert.deepStrictEqual(d.contas.filter(c => c.id === 'ct-velha').map(c => [c.descricao, c.empresa]), [['Conta de antes', SEM]]);
  // tudo desativado ou apagado: subir de novo não cria outra vez
  for (const e of d.cadEmpresas) await pedir('DELETE', '/financeiro/api/dados/empresas/' + e.id);
  await parar();
  await subir('antigo');
  assert.deepStrictEqual(await nomes(), []);
});
