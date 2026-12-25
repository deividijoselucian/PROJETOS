'use strict';
/* Testes do servidor da ligação Compras → FRETES BERTOLINI: a rota /frota/api/compras-frete junta os materiais de cada NF
   do sistema Compras (fornecedor + NF) e devolve só as compras que precisam de frete ou já têm um, sem preço por unidade
   nem saldo do estoque. Quem abre o DECONTO lê, mesmo sem o sistema Compras.
   Rodar: node --test painel/testes/fretes-compras-servidor.test.js
   Servidor num processo filho, com pastas temporárias. Empresas, pessoas, NFs e valores inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 117; // porta só deste arquivo
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-fretes-compras-'));
const DADOS = path.join(tmp, 'data'), PUBLICO = path.join(tmp, 'publico');
fs.mkdirSync(DADOS, { recursive: true });
fs.mkdirSync(PUBLICO, { recursive: true });
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['estoque.html', 'Compras'], ['rh.html', 'RH']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);
{
  const usuario = (u, senha, extra) => { const sal = crypto.randomBytes(16).toString('hex'); return Object.assign({ usuario: u, nome: 'Pessoa ' + u, sal, hash: crypto.scryptSync(senha, sal, 32).toString('hex') }, extra); };
  // a ana só abre o DECONTO (cuida dos fretes); o beto só o RH
  fs.writeFileSync(path.join(DADOS, 'usuarios.json'), JSON.stringify([usuario('admin', 'senhaAdmin1', { admin: true }), usuario('ana', 'senhaAna1', { admin: false, sistemas: ['frota'] }), usuario('beto', 'senhaBeto1', { admin: false, sistemas: ['rh'] })]));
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
  ck.ana = await logar('ana', 'senhaAna1');
  ck.beto = await logar('beto', 'senhaBeto1');
});
after(async () => {
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
});
const gravar = async (sis, col, obj) => { const r = await pedir('PUT', `/${sis}/api/dados/${col}/${encodeURIComponent(obj.id)}`, obj); assert.strictEqual(r.status, 200, `gravar ${sis}/${col}/${obj.id}`); };
const comprasFrete = async (cookie = ck.admin) => { const r = await pedir('GET', '/frota/api/compras-frete', undefined, cookie); assert.strictEqual(r.status, 200); return r.json(); };
const esperar = ms => new Promise(r => setTimeout(r, ms));
let seq = 0;
const compra = extra => Object.assign({ id: 'mv-' + (++seq), tipo: 'entrada', data: '2026-12-10', qtd: 1, valorUnit: 100, criadoEm: '2026-12-10T12:00:00.000Z' }, extra);

test('sem nada no sistema Compras (nem o arquivo dele), a lista vem vazia', async () => {
  assert.ok(!fs.existsSync(path.join(DADOS, 'estoque.json')), 'o sistema Compras ainda não tem arquivo');
  assert.deepStrictEqual(await comprasFrete(), []);
});

test('quem abre o DECONTO lê a lista, mesmo sem o sistema Compras; sem entrar dá 401; sem o DECONTO dá 403', async () => {
  assert.strictEqual((await pedir('GET', '/frota/api/compras-frete', undefined, '')).status, 401);
  assert.strictEqual((await pedir('GET', '/frota/api/compras-frete', undefined, ck.beto)).status, 403);
  assert.strictEqual((await pedir('GET', '/estoque/api/saldos', undefined, ck.ana)).status, 403, 'a ana não abre o sistema Compras');
  assert.deepStrictEqual(await comprasFrete(ck.ana), []);
});

test('uma compra por NF: junta pelo fornecedor (o do cadastro, ou o nome sem maiúsculas, acentos e espaços) e pelo número da NF', async () => {
  for (const [id, nome] of [['mat-cim', 'Cimento CP II'], ['mat-are', 'Areia média'], ['mat-bri', 'Brita 1'], ['mat-tub', 'Tubo PVC 100'], ['mat-ver', 'Vergalhão 10 mm']]) await gravar('estoque', 'materiais', { id, nome, categoria: 'Materiais', unidade: 'un', ativo: true });
  await gravar('financeiro', 'empresas', { id: 'emp-teste', nome: 'Exemplo Logística', ativa: true });
  const serra = { fornecedorId: 'forn-serra', fornecedor: 'Depósito Serra Azul', empresaId: 'emp-x', empresa: 'Transportes Modelo' };
  // NF 4410 da Serra Azul: dois materiais, um marcado "Precisa de frete" e o outro com o arquivo da NF
  await gravar('estoque', 'movimentos', compra(Object.assign({ id: 'mv-4410-a', materialId: 'mat-cim', nota: '4410', qtd: 10, valorUnit: 32.5, data: '2026-12-11', precisaFrete: true }, serra)));
  await gravar('estoque', 'movimentos', compra(Object.assign({ id: 'mv-4410-b', materialId: 'mat-are', nota: '4410 ', qtd: 4, valorUnit: 120, data: '2026-12-09', precisaFrete: false, arquivo: { id: 'arq-nf-4410', nome: 'nf-4410.pdf', tipo: 'application/pdf', tamanho: 2048 } }, serra)));
  // a mesma NF 4410, de outro fornecedor: outra compra
  await gravar('estoque', 'movimentos', compra({ id: 'mv-4410-outro', materialId: 'mat-bri', nota: '4410', fornecedorId: 'forn-rio', fornecedor: 'Pedreira Rio Claro', precisaFrete: true, qtd: 2, valorUnit: 75.25 }));
  // compra antiga, sem o fornecedor do cadastro: o nome escrito de dois jeitos é o mesmo fornecedor; a empresa vem do cadastro do Financeiro
  await gravar('estoque', 'movimentos', compra({ id: 'mv-77-a', materialId: 'mat-tub', nota: '77', fornecedor: 'Ferragens São João', empresaId: 'emp-teste', precisaFrete: true, qtd: 3, valorUnit: 10 }));
  await gravar('estoque', 'movimentos', compra({ id: 'mv-77-b', materialId: 'mat-ver', nota: ' 77', fornecedor: 'ferragens  sao joao', qtd: 1, valorUnit: 0.1 }));
  // sem NF: cada uma é uma compra sozinha
  await gravar('estoque', 'movimentos', compra({ id: 'mv-sem-1', materialId: 'mat-cim', fornecedor: 'Casa do Construtor', precisaFrete: true, qtd: 1, valorUnit: 50 }));
  await gravar('estoque', 'movimentos', compra({ id: 'mv-sem-2', materialId: 'mat-cim', fornecedor: 'Casa do Construtor', nota: '', precisaFrete: true, qtd: 2, valorUnit: 50 }));
  // não entram: compra que não precisa de frete, saída e medição
  await gravar('estoque', 'movimentos', compra({ id: 'mv-sem-frete', materialId: 'mat-bri', nota: '9001', fornecedor: 'Pedreira Rio Claro', qtd: 1, valorUnit: 10 }));
  await gravar('estoque', 'movimentos', { id: 'mv-saida', tipo: 'saida', materialId: 'mat-cim', data: '2026-12-12', qtd: 1, nota: '4410', precisaFrete: true });
  await gravar('estoque', 'movimentos', { id: 'mv-med', tipo: 'medicao', materialId: 'mat-cim', data: '2026-12-12', valor: 3 });

  const lista = await comprasFrete(ck.ana);
  assert.strictEqual(lista.length, 5, JSON.stringify(lista));
  const campos = ['arquivo', 'chave', 'data', 'empresa', 'fornecedor', 'materiais', 'nf', 'precisaFrete', 'valor'];
  for (const c of lista) assert.deepStrictEqual(Object.keys(c).sort(), campos, 'só o que a aba usa (sem preço por unidade nem saldo)');
  assert.ok(!JSON.stringify(lista).includes('32.5') && !/saldo|valorUnit|qtd/.test(JSON.stringify(lista)));
  const da = (fornecedor, nf) => lista.filter(c => c.fornecedor === fornecedor && c.nf === nf);
  const [serraNF] = da('Depósito Serra Azul', '4410');
  assert.deepStrictEqual(Object.assign({}, serraNF, { chave: 'x' }), { chave: 'x', data: '2026-12-09', nf: '4410', fornecedor: 'Depósito Serra Azul', empresa: 'Transportes Modelo', valor: 805, materiais: ['Areia média', 'Cimento CP II'], arquivo: 'arq-nf-4410', precisaFrete: true });
  assert.deepStrictEqual(da('Pedreira Rio Claro', '4410').map(c => [c.valor, c.materiais, c.arquivo]), [[150.5, ['Brita 1'], '']]);
  const [ferr] = lista.filter(c => c.nf === '77');
  assert.deepStrictEqual([ferr.valor, ferr.materiais, ferr.empresa], [30.1, ['Tubo PVC 100', 'Vergalhão 10 mm'], 'Exemplo Logística']);
  assert.deepStrictEqual(da('Casa do Construtor', '').map(c => c.valor).sort(), [100, 50]);
  assert.strictEqual(new Set(lista.map(c => c.chave)).size, 5, 'cada compra com a sua chave');
  assert.ok(!lista.some(c => c.nf === '9001'), 'a que não precisa de frete não vem');
  // a chave não muda quando outro material entra na mesma NF
  await gravar('estoque', 'movimentos', compra(Object.assign({ id: 'mv-4410-c', materialId: 'mat-bri', nota: '4410', qtd: 1, valorUnit: 5 }, serra)));
  const depois = (await comprasFrete()).find(c => c.chave === serraNF.chave);
  assert.deepStrictEqual([depois.valor, depois.materiais], [810, ['Areia média', 'Brita 1', 'Cimento CP II']]);
});

test('a compra ligada a um frete continua na lista mesmo depois de desmarcar "Precisa de frete"', async () => {
  await gravar('estoque', 'movimentos', compra({ id: 'mv-5500', materialId: 'mat-cim', nota: '5500', fornecedor: 'Cerâmica Vale Verde', precisaFrete: true, qtd: 2, valorUnit: 300 }));
  const c = (await comprasFrete()).find(x => x.nf === '5500');
  await gravar('frota', 'fretes', { id: 'fre-5500', data: '2026-12-12', caminhaoId: 'cam-1', cidade: 'Joinville', nf: '5500', valor: 250, situacao: 'agendado', compraChave: c.chave });
  await gravar('estoque', 'movimentos', compra({ id: 'mv-5500', materialId: 'mat-cim', nota: '5500', fornecedor: 'Cerâmica Vale Verde', precisaFrete: false, qtd: 2, valorUnit: 300 }));
  const ainda = (await comprasFrete()).find(x => x.chave === c.chave);
  assert.deepStrictEqual([ainda && ainda.valor, ainda && ainda.precisaFrete], [600, false]);
  // sem o frete, sai
  assert.strictEqual((await pedir('DELETE', '/frota/api/dados/fretes/fre-5500')).status, 200);
  assert.ok(!(await comprasFrete()).some(x => x.chave === c.chave));
});

test('gravar uma compra no sistema Compras avisa a página do DECONTO de quem não abre o sistema Compras', async () => {
  const ctl = new AbortController();
  const r = await fetch(BASE + '/frota/api/eventos', { headers: { cookie: ck.ana }, signal: ctl.signal });
  assert.strictEqual(r.status, 200);
  const leitor = r.body.getReader();
  let txt = '';
  const lido = (async () => { try { for (;;) { const { value, done } = await leitor.read(); if (done) break; txt += Buffer.from(value).toString(); } } catch (e) { /* fechado daqui */ } })();
  await esperar(200);
  await gravar('estoque', 'movimentos', compra({ id: 'mv-6600', materialId: 'mat-cim', nota: '6600', fornecedor: 'Cerâmica Vale Verde', precisaFrete: true }));
  await esperar(300);
  ctl.abort();
  await lido;
  assert.match(txt, /"tipo":"estoque"/);
  assert.doesNotMatch(txt, /mv-6600|valorUnit/, 'o aviso não leva a compra');
});
