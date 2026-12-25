'use strict';
/* Os fretes do DECONTO (FRETES BERTOLINI) no Financeiro, pelo servidor. Rodar: node --test painel/testes/financeiro-fretes-servidor.test.js
   A Deconto paga o frete (dono): cada frete que não foi cancelado e tem valor vira conta a pagar, já paga na data, como o
   abastecimento no posto ("A prazo" vira conta aberta). A aba Fretes lê a lista em api/contas (fretes), com a compra de cada um.
   Grava caminhões, motoristas, compras e fretes pelas APIs. Servidor num processo filho, com pastas temporárias.
   Empresas, pessoas, placas, NFs e valores inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mexeNoFinanceiro } = require('../servidor/financeiro');

const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 127; // porta só deste arquivo
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-financeiro-fretes-'));
const DADOS = path.join(tmp, 'data'), PUBLICO = path.join(tmp, 'publico');
fs.mkdirSync(DADOS, { recursive: true });
fs.mkdirSync(PUBLICO, { recursive: true });
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['estoque.html', 'Compras'], ['financeiro.html', 'Financeiro']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);
{
  const usuario = (u, senha, extra) => { const sal = crypto.randomBytes(16).toString('hex'); return Object.assign({ usuario: u, nome: 'Pessoa ' + u, sal, hash: crypto.scryptSync(senha, sal, 32).toString('hex') }, extra); };
  // a fia só abre o Financeiro; o beto só o DECONTO
  fs.writeFileSync(path.join(DADOS, 'usuarios.json'), JSON.stringify([usuario('admin', 'senhaAdmin1', { admin: true }), usuario('fia', 'senhaFia1', { admin: false, sistemas: ['financeiro'] }), usuario('beto', 'senhaBeto1', { admin: false, sistemas: ['frota'] })]));
}

let proc = null;
const ck = {};
const pedir = (metodo, rota, corpo, cookie = ck.admin) => fetch(BASE + rota, { method: metodo, redirect: 'manual', headers: { 'Content-Type': 'application/json', cookie }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
async function logar(usuario, senha) {
  const r = await pedir('POST', '/api/entrar', { usuario, senha }, '');
  assert.strictEqual(r.status, 200, 'entrou ' + usuario);
  return r.headers.get('set-cookie').split(';')[0];
}
before(async () => {
  await new Promise((ok, falha) => {
    proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    proc.stdout.on('data', c => { saida += c; if (saida.includes('Painel Deconto em')) ok(); });
    proc.stderr.on('data', c => { saida += c; });
    proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
    setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 15000);
  });
  ck.admin = await logar('admin', 'senhaAdmin1');
  ck.fia = await logar('fia', 'senhaFia1');
  ck.beto = await logar('beto', 'senhaBeto1');
});
after(async () => {
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
});
const gravar = async (sis, col, obj) => { const r = await pedir('PUT', `/${sis}/api/dados/${col}/${encodeURIComponent(obj.id)}`, obj); assert.strictEqual(r.status, 200, `gravar ${sis}/${col}/${obj.id}`); };
const financeiro = async (cookie = ck.fia) => { const r = await pedir('GET', '/financeiro/api/contas', undefined, cookie); assert.strictEqual(r.status, 200); return r.json(); };
const esperar = ms => new Promise(r => setTimeout(r, ms));
const frete = (id, extra) => Object.assign({ id, data: '2026-12-10', prazo: '', nf: '', cte: '', cidade: 'Joinville', caminhaoId: 'cam-gp', motoristaId: '', pedagio: null, valor: 300,
  horimetroInicial: null, horimetroFinal: null, situacao: 'agendado', saiuEm: '', entregueEm: '', recebedor: '', obs: '', criadoEm: '2026-12-10T10:00:00.000Z' }, extra);
const resumo = c => c && { tipo: c.tipo, valor: c.valor, vencimento: c.vencimento, situacao: c.situacao, pagoEm: c.pagoEm, valorPago: c.valorPago, categoria: c.categoria,
  pessoa: c.pessoa, descricao: c.descricao, empresa: c.empresa, link: c.origem && c.origem.link, aPrazo: c.aPrazo };
let chave = '';

test('mexeNoFinanceiro: gravar frete (e motorista, que aparece na aba Fretes) avisa o Financeiro', () => {
  for (const col of ['fretes', 'motoristas']) assert.strictEqual(mexeNoFinanceiro('frota', { tipo: 'set', col }), true, col);
});

test('a lista dos fretes vem em api/contas: sem entrar 401; sem o Financeiro 403; quem abre o Financeiro lê, mesmo sem o DECONTO', async () => {
  assert.strictEqual((await pedir('GET', '/financeiro/api/contas', undefined, '')).status, 401);
  assert.strictEqual((await pedir('GET', '/financeiro/api/contas', undefined, ck.beto)).status, 403);
  assert.deepStrictEqual((await financeiro()).fretes, []);
});

test('cada frete com o caminhão, o motorista, a empresa do caminhão e a compra (valor, fretes que valem e saldo); o cancelado vem marcado', async () => {
  await gravar('frota', 'caminhoes', { id: 'cam-gp', placa: 'FRT1A11', empresaId: 'emp-gp', empresa: 'Prestadora GP', situacao: 'rodando' });
  await gravar('frota', 'caminhoes', { id: 'cam-sem', placa: 'FRT2B22', situacao: 'rodando' });
  await gravar('frota', 'motoristas', { id: 'mot-1', nome: 'Motorista Exemplo' });
  await gravar('estoque', 'materiais', { id: 'mat-tab', nome: 'Tábua de pinus', categoria: 'Materiais', unidade: 'un', ativo: true });
  await gravar('estoque', 'movimentos', { id: 'mv-8100', tipo: 'entrada', materialId: 'mat-tab', data: '2026-12-08', nota: '8100', fornecedor: 'Madeireira Exemplo', qtd: 10, valorUnit: 50, precisaFrete: true, criadoEm: '2026-12-08T10:00:00.000Z' });
  chave = (await (await pedir('GET', '/frota/api/compras-frete')).json()).find(c => c.nf === '8100').chave;
  await gravar('frota', 'fretes', frete('fre-1', { motoristaId: 'mot-1', nf: '8100', cte: 'CT-77', valor: 300, pedagio: 45.5, situacao: 'entregue', entregueEm: '2026-12-11', compraChave: chave }));
  await gravar('frota', 'fretes', frete('fre-2', { data: '2026-12-12', cidade: 'Blumenau', valor: 250, compraChave: chave }));
  await gravar('frota', 'fretes', frete('fre-3', { data: '2026-12-13', cidade: 'Itajaí', caminhaoId: 'cam-sem', valor: 400, situacao: 'cancelado', compraChave: chave }));
  await gravar('frota', 'fretes', frete('fre-4', { data: '2026-12-14', cidade: 'Gaspar', caminhaoId: 'cam-sem', valor: null, pedagio: 20 }));

  const d = await financeiro(), f = id => d.fretes.find(x => x.id === id);
  assert.deepStrictEqual(d.fretes.map(x => x.id).sort(), ['fre-1', 'fre-2', 'fre-3', 'fre-4']);
  for (const x of d.fretes) assert.deepStrictEqual(Object.keys(x).sort(), ['cidade', 'compra', 'cte', 'data', 'empresa', 'id', 'motorista', 'nf', 'pedagio', 'placa', 'situacao', 'valor'], 'só o que a aba usa');
  // 300 + 250 dos que valem passam dos 500 da compra; o cancelado (400) não desconta
  const compra = { nf: '8100', fornecedor: 'Madeireira Exemplo', valor: 500, fretes: 550, saldo: -50 };
  assert.deepStrictEqual(f('fre-1'), { id: 'fre-1', data: '2026-12-10', placa: 'FRT1A11', motorista: 'Motorista Exemplo', cidade: 'Joinville', nf: '8100', cte: 'CT-77', valor: 300, pedagio: 45.5, situacao: 'entregue', empresa: 'Prestadora GP', compra });
  assert.deepStrictEqual([f('fre-2').situacao, f('fre-2').motorista, f('fre-2').pedagio, f('fre-2').compra], ['agendado', '', null, compra]);
  assert.deepStrictEqual([f('fre-3').situacao, f('fre-3').empresa, f('fre-3').compra], ['cancelado', 'Sem empresa', compra]);
  assert.deepStrictEqual([f('fre-4').valor, f('fre-4').pedagio, f('fre-4').compra], [null, 20, null]);
  // cancelar o outro: a compra volta a ter saldo
  await gravar('frota', 'fretes', frete('fre-2', { data: '2026-12-12', cidade: 'Blumenau', valor: 250, compraChave: chave, situacao: 'cancelado' }));
  assert.deepStrictEqual((await financeiro()).fretes.find(x => x.id === 'fre-1').compra, { nf: '8100', fornecedor: 'Madeireira Exemplo', valor: 500, fretes: 300, saldo: 200 });
  await gravar('frota', 'fretes', frete('fre-2', { data: '2026-12-12', cidade: 'Blumenau', valor: 250, compraChave: chave }));
});

test('a Deconto paga o frete: conta a pagar já paga na data, frete + pedágio, categoria Fretes, Bertolini, empresa do caminhão; o cancelado e o sem valor não', async () => {
  const d = await financeiro(), c = id => resumo(d.contas.find(x => x.id === 'auto:frota:fretes:' + id));
  assert.deepStrictEqual(c('fre-1'), { tipo: 'pagar', valor: 345.5, vencimento: '2026-12-10', situacao: 'paga', pagoEm: '2026-12-10', valorPago: 345.5, categoria: 'Fretes',
    pessoa: 'Bertolini', descricao: 'Frete · Joinville · NF 8100 · pedágio R$\u00a045,50', empresa: 'Prestadora GP', link: '/frota/#fretes', aPrazo: false });
  assert.deepStrictEqual(c('fre-2'), { tipo: 'pagar', valor: 250, vencimento: '2026-12-12', situacao: 'paga', pagoEm: '2026-12-12', valorPago: 250, categoria: 'Fretes',
    pessoa: 'Bertolini', descricao: 'Frete · Blumenau', empresa: 'Prestadora GP', link: '/frota/#fretes', aPrazo: false });
  assert.strictEqual(c('fre-3'), undefined, 'o cancelado não vira conta');
  assert.strictEqual(c('fre-4'), undefined, 'sem valor do frete não vira conta');
  // a compra continua com o valor todo
  assert.deepStrictEqual(d.contas.filter(x => x.id.startsWith('auto:estoque:movimentos:')).map(x => [x.id, x.valor]), [['auto:estoque:movimentos:mv-8100', 500]]);
  // descancelado, vira conta de novo
  await gravar('frota', 'fretes', frete('fre-3', { data: '2026-12-13', cidade: 'Itajaí', caminhaoId: 'cam-sem', valor: 400, compraChave: chave }));
  assert.deepStrictEqual(resumo((await financeiro()).contas.find(x => x.id === 'auto:frota:fretes:fre-3')).empresa, 'Sem empresa');
});

test('"A prazo" vira conta aberta e paga-se depois; a empresa escolhida para o frete sem empresa vale na conta e na aba Fretes', async () => {
  const id = 'auto:frota:fretes:fre-2', conta = async () => (await financeiro()).contas.find(x => x.id === id);
  // o que o botão "A prazo" grava (financeiro.html, salvarBaixa)
  await gravar('financeiro', 'contas', { id, origem: 'frota:fretes:fre-2', vencimento: '2027-01-15', situacao: 'aberta', criadoEm: new Date().toISOString() });
  assert.deepStrictEqual(resumo(await conta()), { tipo: 'pagar', valor: 250, vencimento: '2027-01-15', situacao: 'aberta', pagoEm: '', valorPago: null, categoria: 'Fretes',
    pessoa: 'Bertolini', descricao: 'Frete · Blumenau', empresa: 'Prestadora GP', link: '/frota/#fretes', aPrazo: true });
  // e o "Pagar" dela
  await gravar('financeiro', 'contas', { id, origem: 'frota:fretes:fre-2', vencimento: '2027-01-15', situacao: 'paga', pagoEm: '2027-01-14', valorPago: 250, forma: 'Pix' });
  assert.deepStrictEqual([(await conta()).situacao, (await conta()).pagoEm, (await conta()).forma], ['paga', '2027-01-14', 'Pix']);
  // o frete do caminhão sem empresa: escolhe-se a empresa na conta (o registro à parte do "Escolher")
  await gravar('financeiro', 'contas', { id: 'empresa:frota:fretes:fre-3', origem: 'empresa:frota:fretes:fre-3', empresaId: 'emp-md' });
  const d = await financeiro();
  assert.strictEqual(d.contas.find(x => x.id === 'auto:frota:fretes:fre-3').empresa, 'MD Terraplanagem');
  assert.strictEqual(d.fretes.find(x => x.id === 'fre-3').empresa, 'MD Terraplanagem', 'a aba mostra a mesma empresa da conta');
  assert.strictEqual(d.fretes.find(x => x.id === 'fre-4').empresa, 'Sem empresa', 'sem conta, a do caminhão');
});

test('gravar um frete no DECONTO avisa a página do Financeiro de quem não abre o DECONTO', async () => {
  const ctl = new AbortController();
  const r = await fetch(BASE + '/financeiro/api/eventos', { headers: { cookie: ck.fia }, signal: ctl.signal });
  assert.strictEqual(r.status, 200);
  const leitor = r.body.getReader();
  let txt = '';
  const lido = (async () => { try { for (;;) { const { value, done } = await leitor.read(); if (done) break; txt += Buffer.from(value).toString(); } } catch (e) { /* fechado daqui */ } })();
  await esperar(200);
  await gravar('frota', 'fretes', frete('fre-5', { cidade: 'Brusque', valor: 180 }));
  await esperar(300);
  ctl.abort();
  await lido;
  assert.match(txt, /"tipo":"financeiro"/);
  assert.doesNotMatch(txt, /Brusque/, 'o aviso não leva o frete');
});
