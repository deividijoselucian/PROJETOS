'use strict';
/* Testes do servidor das compras com fornecedor, NF e arquivo da NF (o sistema de id "estoque") e de como a compra
   chega ao Financeiro. Rodar: node --test painel/testes/compras-fornecedor-servidor.test.js
   Primeiro o cálculo (funções puras, sem servidor); depois o servidor num processo filho, com pastas temporárias:
   as empresas para quem não abre o Financeiro, o arquivo da NF (quem abre e quem não abre) e o backup.
   Empresas, fornecedores, pessoas, NFs e valores inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { calcularSaldos } = require('../servidor/estoque');
const { calcularFinanceiro, mexeNoFinanceiro } = require('../servidor/financeiro');

// ---------- cálculo ----------
const HOJE = '2026-11-20';
const DEC = 'Deconto Auto Socorro Transportes', GP = 'Prestadora GP', MD = 'MD Terraplanagem', SEM = 'Sem empresa';
const CAD = [{ id: 'emp-deconto', nome: DEC, ativa: true }, { id: 'emp-gp', nome: GP, ativa: true }, { id: 'emp-md', nome: MD, ativa: true }];
const arq = n => ({ id: 'arq-' + String(n).repeat(32), nome: `nf-${n}.pdf`, tipo: 'application/pdf', tamanho: 10, onde: 'servidor' });
const compra = (id, extra) => Object.assign({ id, tipo: 'entrada', materialId: 'f1', data: '2026-11-03', qtd: 2, valorUnit: 50, criadoEm: '2026-11-03T10:00:00.000Z' }, extra);
const EST = {
  materiais: [{ id: 'f1', nome: 'Filtro de óleo', categoria: 'Filtros', unidade: 'un' }, { id: 'o1', nome: 'Óleo 15W40', categoria: 'Óleos', unidade: 'L' }],
  fornecedores: [{ id: 'forn-a', nome: 'Auto Peças Modelo', cnpj: '11222333000181' }, { id: 'forn-b', nome: 'Distribuidora Exemplo' }],
  movimentos: [
    // a nota 4521 do Auto Peças Modelo tem três materiais: o arquivo foi anexado em duas (vale o da lançada primeiro)
    compra('c1', { fornecedorId: 'forn-a', fornecedor: 'nome de quando foi salva', nota: '4521', obs: 'entrega no pátio', empresaId: 'emp-gp', empresa: 'nome antigo da GP', arquivo: arq(1), criadoEm: '2026-11-03T10:00:01.000Z' }),
    compra('c2', { materialId: 'o1', fornecedorId: 'forn-a', nota: ' 4521 ', empresaId: 'emp-gp', criadoEm: '2026-11-03T10:00:02.000Z' }),
    compra('c7', { fornecedorId: 'forn-a', nota: '4521', empresaId: 'emp-gp', arquivo: arq(2), criadoEm: '2026-11-03T10:00:07.000Z' }),
    compra('c3', { fornecedorId: 'forn-b', nota: '4521', empresaId: 'emp-md' }), // outro fornecedor com o mesmo número
    compra('c4', { fornecedorId: 'forn-a', nota: '4522', empresaId: 'emp-sumiu', empresa: 'Firma de Antes' }), // outro número
    compra('c5', { fornecedorId: 'forn-a', nota: '', empresaId: 'emp-deconto' }), // sem número
    compra('c6', { fornecedor: 'Loja Antiga', nota: '77' }), // de antes do cadastro: o fornecedor escrito à mão, sem empresa
    { id: 's1', tipo: 'saida', materialId: 'f1', data: '2026-11-04', qtd: 1, quem: 'Pessoa Teste' },
  ],
};

test('compra no saldo: o nome do fornecedor do cadastro, a NF e o arquivo (o dela ou o de outra compra da mesma nota)', () => {
  const r = calcularSaldos({ estoque: EST }, HOJE), por = id => r.movimentos.find(m => m.id === id);
  assert.strictEqual(por('c1').texto, 'Auto Peças Modelo · NF 4521 · entrega no pátio', 'vale o nome do cadastro, não o de quando foi salva');
  assert.strictEqual(por('c6').texto, 'Loja Antiga · NF 77', 'a compra antiga continua com o fornecedor escrito');
  assert.strictEqual(por('s1').texto, 'Pessoa Teste');
  assert.deepStrictEqual(['c1', 'c2', 'c7', 'c3', 'c4', 'c5', 'c6'].map(id => (por(id).arquivoNF || {}).id),
    [arq(1).id, arq(1).id, arq(2).id, undefined, undefined, undefined, undefined], 'mesmo fornecedor e mesmo número: o arquivo vale para todas; fornecedor ou número diferente, ou sem número, não');
  assert.deepStrictEqual(por('c2').reg, EST.movimentos[1], 'o registro vai junto, para corrigir a compra');
  assert.strictEqual(por('s1').reg, undefined);
  assert.deepStrictEqual(r.fornecedores, EST.fornecedores);
  assert.deepStrictEqual(calcularSaldos({ estoque: { materiais: EST.materiais } }, HOJE).fornecedores, [], 'sem a coleção não quebra');
});

test('compra no Financeiro: a empresa da compra, o fornecedor em "pessoa", o número em "nf", a NF na descrição e o arquivo', () => {
  const r = calcularFinanceiro({ financeiro: { empresas: CAD }, estoque: EST }, HOJE), c = id => r.contas.find(x => x.id === 'auto:estoque:movimentos:' + id);
  assert.deepStrictEqual([c('c1').empresa, c('c1').pessoa, c('c1').nf, c('c1').descricao, c('c1').arquivo, c('c1').valor, c('c1').situacao, c('c1').pagoEm],
    [GP, 'Auto Peças Modelo', '4521', 'Compra · Filtro de óleo · NF 4521', arq(1), 100, 'paga', '2026-11-03']);
  assert.strictEqual(c('c1').empresaId, undefined, 'a empresa vem da compra: no Financeiro não se troca');
  assert.deepStrictEqual([c('c2').nf, c('c2').arquivo, c('c2').descricao], ['4521', arq(1), 'Compra · Óleo 15W40 · NF 4521'], 'a outra compra da mesma nota abre o mesmo arquivo');
  assert.deepStrictEqual([c('c3').empresa, c('c3').pessoa, c('c3').arquivo], [MD, 'Distribuidora Exemplo', undefined]);
  assert.strictEqual(c('c4').empresa, 'Firma de Antes', 'a empresa que saiu do cadastro fica com o nome guardado na compra');
  assert.deepStrictEqual([c('c5').empresa, c('c5').nf, c('c5').descricao], [DEC, '', 'Compra · Filtro de óleo']);
  assert.deepStrictEqual([c('c6').empresa, c('c6').pessoa, c('c6').nf, c('c6').arquivo], [SEM, 'Loja Antiga', '77', undefined], 'a compra antiga: sem empresa e com o fornecedor escrito');
  // a compra sem empresa ainda aceita a escolhida no Financeiro; a que tem a sua não é trocada por ela
  const escolha = id => ({ id: 'empresa:estoque:movimentos:' + id, origem: 'empresa:estoque:movimentos:' + id, empresaId: 'emp-md' });
  const e = calcularFinanceiro({ financeiro: { empresas: CAD, contas: [escolha('c6'), escolha('c1')] }, estoque: EST }, HOJE).contas;
  assert.deepStrictEqual(['c6', 'c1'].map(id => e.find(x => x.id === 'auto:estoque:movimentos:' + id).empresa), [MD, GP]);
});

test('mudar o nome do fornecedor avisa o Financeiro (a "pessoa" da conta muda)', () => {
  assert.strictEqual(mexeNoFinanceiro('estoque', { tipo: 'set', col: 'fornecedores' }), true);
});

// ---------- servidor ----------
const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 115;
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-compras-fornecedor-'));
const DADOS = path.join(tmp, 'data'), PUBLICO = path.join(tmp, 'publico');
fs.mkdirSync(DADOS, { recursive: true });
fs.mkdirSync(PUBLICO, { recursive: true });
for (const arqPagina of ['frota.html', 'operacao.html', 'estoque.html', 'rh.html', 'financeiro.html']) fs.writeFileSync(path.join(PUBLICO, arqPagina), `<title>Teste</title>\n<p>pagina ${arqPagina}</p>`);
{
  const usuario = (u, sistemas) => { const sal = crypto.randomBytes(16).toString('hex'); return Object.assign({ usuario: u, nome: 'Pessoa ' + u, sal, hash: crypto.scryptSync('senhaTeste1', sal, 32).toString('hex'), admin: !sistemas }, sistemas ? { sistemas } : {}); };
  // cada um com um sistema só: quem lança as compras, quem cuida do Financeiro e quem não abre nenhum dos dois
  fs.writeFileSync(path.join(DADOS, 'usuarios.json'), JSON.stringify([usuario('admin'), usuario('compras', ['estoque']), usuario('fin', ['financeiro']), usuario('rh', ['rh'])]));
}
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(Array.from({ length: 256 }, (_, i) => i)), Buffer.from('\n%%EOF\n')]);
let proc = null;
const ck = {};
before(async () => {
  await new Promise((ok, falha) => {
    let saida = '';
    proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stdout.on('data', c => { saida += c; if (saida.includes('Painel Deconto em')) ok(); });
    proc.stderr.on('data', c => { saida += c; });
    proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
    setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 8000);
  });
  for (const u of ['admin', 'compras', 'fin', 'rh']) {
    const r = await fetch(BASE + '/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: u, senha: 'senhaTeste1' }) });
    assert.strictEqual(r.status, 200, 'entrou ' + u);
    ck[u] = r.headers.get('set-cookie').split(';')[0];
  }
});
after(async () => {
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
});
const pedir = (quem, metodo, rota, corpo) => fetch(BASE + rota, { method: metodo, redirect: 'manual', headers: Object.assign({ cookie: ck[quem] || '' }, corpo === undefined ? {} : { 'Content-Type': 'application/json' }), body: corpo === undefined ? undefined : JSON.stringify(corpo) });
const ok = async (quem, metodo, rota, corpo) => { const r = await pedir(quem, metodo, rota, corpo); assert.strictEqual(r.status, 200, `${quem} ${metodo} ${rota}: ${await r.clone().text()}`); return r.json(); };
const status = async (quem, metodo, rota) => (await pedir(quem, metodo, rota)).status;
const anexar = async (quem, nome) => {
  const r = await fetch(BASE + '/estoque/api/arquivos', { method: 'POST', headers: { cookie: ck[quem], 'Content-Type': 'application/pdf', 'X-Nome-Arquivo': encodeURIComponent(nome) }, body: PDF });
  assert.strictEqual(r.status, 200, 'o sistema das compras guarda arquivos: ' + await r.clone().text());
  return r.json();
};
const bytes = async (quem, rota) => { const r = await pedir(quem, 'GET', rota); assert.strictEqual(r.status, 200, quem + ' ' + rota); return Buffer.from(await r.arrayBuffer()); };

test('quem lança a compra sem abrir o Financeiro recebe as empresas ativas: só o nome e o id', { timeout: 60000 }, async () => {
  assert.strictEqual(await status('compras', 'GET', '/financeiro/api/contas'), 403, 'não abre o Financeiro');
  const gp = (await ok('admin', 'GET', '/financeiro/api/contas')).cadEmpresas.find(e => e.nome === GP);
  await ok('admin', 'PUT', '/financeiro/api/dados/empresas/' + gp.id, Object.assign({}, gp, { cnpj: '11444777000161', obs: 'só do Financeiro' }));
  const porNome = l => l.slice().sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  assert.deepStrictEqual(porNome((await ok('compras', 'GET', '/estoque/api/saldos')).empresas), [{ id: 'emp-deconto', nome: DEC }, { id: 'emp-md', nome: MD }, { id: 'emp-gp', nome: GP }]);
  await ok('admin', 'PUT', '/financeiro/api/dados/empresas/emp-md', { nome: MD, ativa: false });
  assert.deepStrictEqual(porNome((await ok('compras', 'GET', '/estoque/api/saldos')).empresas).map(e => e.nome), [DEC, GP], 'a desativada não aparece para lançar');
  // o cadastro de fornecedores grava pela rota de sempre e vem junto com os saldos
  await ok('compras', 'PUT', '/estoque/api/dados/fornecedores/forn-1', { nome: 'Auto Peças Modelo', cnpj: '11222333000181', telefone: '(49) 3333-0000', cidade: 'Cidade Teste' });
  assert.deepStrictEqual((await ok('compras', 'GET', '/estoque/api/saldos')).fornecedores, [{ id: 'forn-1', nome: 'Auto Peças Modelo', cnpj: '11222333000181', telefone: '(49) 3333-0000', cidade: 'Cidade Teste' }]);
});

test('arquivo da NF: quem abre as compras ou o Financeiro abre; quem não abre nenhum dos dois recebe 403', { timeout: 60000 }, async () => {
  const a = await anexar('compras', 'NF 4521.pdf'), solto = await anexar('compras', 'solto.pdf');
  assert.match(a.id, /^arq-[0-9a-f]{32}$/);
  await ok('compras', 'PUT', '/estoque/api/dados/materiais/mat-1', { nome: 'Filtro de óleo', categoria: 'Filtros', unidade: 'un', ativo: true });
  const base = { tipo: 'entrada', materialId: 'mat-1', data: '2026-11-03', qtd: 2, valorUnit: 50, fornecedorId: 'forn-1', fornecedor: 'Auto Peças Modelo', nota: '4521', empresaId: 'emp-gp', empresa: GP };
  await ok('compras', 'PUT', '/estoque/api/dados/movimentos/mv-1', Object.assign({ arquivo: a, criadoEm: '2026-11-03T10:00:01.000Z' }, base));
  await ok('compras', 'PUT', '/estoque/api/dados/movimentos/mv-2', Object.assign({ criadoEm: '2026-11-03T10:00:02.000Z' }, base));
  const movs = (await ok('compras', 'GET', '/estoque/api/saldos')).movimentos;
  assert.deepStrictEqual(['mv-1', 'mv-2'].map(id => movs.find(m => m.id === id).arquivoNF.id), [a.id, a.id]);
  // no Financeiro: a conta da compra com a empresa, o fornecedor, o número e o arquivo
  const contas = (await ok('fin', 'GET', '/financeiro/api/contas')).contas, c = id => contas.find(x => x.id === 'auto:estoque:movimentos:' + id);
  assert.deepStrictEqual([c('mv-1').empresa, c('mv-1').pessoa, c('mv-1').nf, c('mv-1').arquivo.id, c('mv-2').arquivo.id], [GP, 'Auto Peças Modelo', '4521', a.id, a.id]);
  // quem abre
  assert.ok((await bytes('compras', '/estoque/api/arquivos/' + a.id)).equals(PDF), 'pelo sistema das compras');
  const r = await pedir('fin', 'GET', '/financeiro/api/arquivos/' + a.id);
  assert.deepStrictEqual([r.status, r.headers.get('content-type')], [200, 'application/pdf'], 'pelo Financeiro, o endereço do link "Anexo" da conta');
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(PDF), 'os mesmos bytes');
  assert.ok((await bytes('admin', '/financeiro/api/arquivos/' + a.id)).equals(PDF));
  // quem não abre: cada um só pelo sistema que tem; sem nenhum dos dois, por nenhum
  for (const [quem, rota, esperado] of [['fin', '/estoque/api/arquivos/', 403], ['compras', '/financeiro/api/arquivos/', 403], ['rh', '/estoque/api/arquivos/', 403], ['rh', '/financeiro/api/arquivos/', 403], ['ninguem', '/estoque/api/arquivos/', 401], ['ninguem', '/financeiro/api/arquivos/', 401]]) {
    assert.strictEqual(await status(quem, 'GET', rota + a.id), esperado, quem + ' ' + rota);
  }
  // pelo Financeiro só sai o arquivo que está numa compra, e só para abrir
  assert.strictEqual(await status('fin', 'GET', '/financeiro/api/arquivos/' + solto.id), 404, 'arquivo que não é de nenhuma compra');
  assert.strictEqual(await status('fin', 'DELETE', '/financeiro/api/arquivos/' + a.id), 404, 'o Financeiro não apaga o arquivo da compra');
  assert.ok((await bytes('compras', '/estoque/api/arquivos/' + a.id)).equals(PDF), 'continua lá');
  // o backup do sistema leva o arquivo da NF e os fornecedores
  const b = await ok('compras', 'GET', '/estoque/api/backup');
  assert.deepStrictEqual(Object.keys(b.arquivos), [a.id], 'só o arquivo que está numa compra');
  assert.deepStrictEqual([b.arquivos[a.id].nome, b.arquivos[a.id].tipo], ['NF 4521.pdf', 'application/pdf']);
  assert.ok(Buffer.from(b.arquivos[a.id].dados, 'base64').equals(PDF), 'os bytes da NF no backup');
  assert.deepStrictEqual(b.dados.fornecedores.map(f => f.nome), ['Auto Peças Modelo']);
  assert.strictEqual(b.dados.movimentos.find(m => m.id === 'mv-1').arquivo.id, a.id);
});
