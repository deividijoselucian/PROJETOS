'use strict';
/* Testes do Boletim de medição no servidor. Rodar: node --test painel/testes/boletins-servidor.test.js
   Primeiro as funções de portal.js (sem servidor); depois as rotas: o Portal do cliente mostra e assina só o
   boletim do próprio cliente, e a rota comum não muda o que já foi enviado ou assinado. Nomes inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { bolDoPortal, bolImagemOk, bolTravado } = require('../servidor/portal');

// um PNG de 1×1 de verdade; a assinatura da tela é um PNG em data URL
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const linha = (extra) => Object.assign({ kmId: 'k1', data: '2026-11-03', placa: 'TST1A11', destinoA: 'Cidade A', destinoB: 'Cidade B', horimetroInicial: 10, horimetroFinal: 14.5,
  horas: 4.5, horasCobradas: 4.5, km: 100, deslocamento: 150, valor: 1500, orcamentoId: 'orc-1' }, extra);
const assinatura = { imagem: PNG, nome: 'Assinante Teste', documento: 'DOC INTERNO 123', em: '2026-11-20T13:00:00.000Z', origem: 'presencial' };
function controle() {
  return {
    caminhoes: [{ id: 'cam-1', placa: 'TST1A11', situacao: 'ativo' }],
    km: [{ id: 'k1', cliente: 'Cliente Exemplo', data: '2026-11-03', caminhaoId: 'cam-1', valor: 1500, obs: 'NOTA INTERNA' }],
    boletins: [
      { id: 'b-env', numero: 'BM-2026-001', cliente: 'Cliente Exemplo', de: '2026-11-01', ate: '2026-11-30', situacao: 'enviado', linhas: [linha()], total: 1500, enviadoEm: '2026-11-15T10:00:00.000Z', criadoEm: '2026-11-15T09:00:00.000Z' },
      { id: 'b-ass', numero: 'BM-2026-002', cliente: '  cliente   EXEMPLO ', de: '2026-10-01', ate: '2026-10-31', situacao: 'assinado', linhas: [linha({ kmId: 'k0', data: '2026-10-02', valor: 800 })], total: 800, assinatura },
      { id: 'b-ras', numero: 'BM-2026-003', cliente: 'Cliente Exemplo', de: '2026-12-01', ate: '2026-12-31', situacao: 'rascunho', linhas: [linha()], total: 1500 },
      { id: 'b-can', numero: 'BM-2026-004', cliente: 'Cliente Exemplo', de: '2026-09-01', ate: '2026-09-30', situacao: 'cancelado', motivo: 'MOTIVO INTERNO', linhas: [linha()], total: 1500 },
      { id: 'b-out', numero: 'BM-2026-005', cliente: 'Outra Empresa Teste', de: '2026-11-01', ate: '2026-11-30', situacao: 'enviado', linhas: [linha({ placa: 'OUT9Z99', destinoA: 'Cidade Z' })], total: 999 },
      { id: 'b-fil', numero: 'BM-2026-006', cliente: 'Cliente Exemplo Filial', de: '2026-11-01', ate: '2026-11-30', situacao: 'enviado', linhas: [], total: 0 },
    ],
  };
}
const CAMPOS_BOL = ['id', 'numero', 'de', 'ate', 'situacao', 'total', 'linhas', 'assinatura'];
const CAMPOS_LINHA = ['data', 'placa', 'destinoA', 'destinoB', 'horimetroInicial', 'horimetroFinal', 'horas', 'horasCobradas', 'km', 'deslocamento', 'valor'];

// ---------- portal.js ----------
test('no portal: só o enviado e o assinado do próprio cliente (sem diferença de maiúscula, minúscula ou espaço), mais novo primeiro', () => {
  const r = bolDoPortal(controle(), 'cliente exemplo');
  assert.deepStrictEqual(r.map(b => [b.id, b.numero, b.situacao]), [['b-ass', 'BM-2026-002', 'assinado'], ['b-env', 'BM-2026-001', 'enviado']]);
  assert.deepStrictEqual(r[1], { id: 'b-env', numero: 'BM-2026-001', de: '2026-11-01', ate: '2026-11-30', situacao: 'enviado', total: 1500,
    linhas: [{ data: '2026-11-03', placa: 'TST1A11', destinoA: 'Cidade A', destinoB: 'Cidade B', horimetroInicial: 10, horimetroFinal: 14.5, horas: 4.5, horasCobradas: 4.5, km: 100, deslocamento: 150, valor: 1500 }] });
  assert.deepStrictEqual(r[0].assinatura, { nome: 'Assinante Teste', em: '2026-11-20T13:00:00.000Z', origem: 'presencial' });
  const txt = JSON.stringify(r);
  for (const proibido of ['MOTIVO', 'DOC INTERNO', 'base64', 'k1', 'orc-1', 'Outra Empresa', 'Cidade Z', 'Filial', 'NOTA', 'b-ras', 'b-can']) assert.ok(!txt.includes(proibido), proibido);
  assert.ok(r.every(b => Object.keys(b).every(k => CAMPOS_BOL.includes(k)) && b.linhas.every(l => Object.keys(l).every(k => CAMPOS_LINHA.includes(k)))), txt);
  for (const nome of ['', '   ', null, undefined]) assert.deepStrictEqual(bolDoPortal(controle(), nome), []);
  assert.deepStrictEqual(bolDoPortal(undefined, 'Cliente Exemplo'), []);
});

test('a imagem da assinatura: só PNG de verdade em data URL, até 200 KB', () => {
  assert.strictEqual(bolImagemOk(PNG), true);
  const grande = 'data:image/png;base64,' + Buffer.concat([Buffer.from(PNG.split(',')[1], 'base64'), Buffer.alloc(160 * 1024)]).toString('base64');
  for (const ruim of [grande, PNG.replace('image/png', 'image/jpeg'), 'data:image/png;base64,' + Buffer.from('nao e png nenhum').toString('base64'), PNG + '<script>', 'iVBORw0KGgo', '', null, 12, {}]) {
    assert.strictEqual(bolImagemOk(ruim), false, String(ruim).slice(0, 40));
  }
});

test('rota comum: o rascunho muda à vontade; o enviado e o assinado não mudam, e a situação só anda', () => {
  const [env, ass, ras, can] = controle().boletins, com = (b, extra) => Object.assign({}, b, extra);
  assert.strictEqual(bolTravado(null, ras), '', 'novo');
  assert.strictEqual(bolTravado(ras, com(ras, { linhas: [], total: 0 })), '', 'rascunho recalcula');
  assert.strictEqual(bolTravado(ras, com(ras, { situacao: 'enviado' })), '');
  assert.strictEqual(bolTravado(ras, null), '', 'rascunho pode sair');
  assert.strictEqual(bolTravado(env, com(env, { situacao: 'cancelado', motivo: 'Erro no período' })), '');
  assert.strictEqual(bolTravado(env, com(env, { situacao: 'assinado', assinatura })), '', 'assinado na tela');
  assert.strictEqual(bolTravado(ass, com(ass, { situacao: 'cancelado', motivo: 'Refeito' })), '');
  for (const [nome, antes, depois] of [
    ['enviado: linhas', env, com(env, { linhas: [] })], ['enviado: total', env, com(env, { total: 1 })], ['enviado: número', env, com(env, { numero: 'BM-2026-099' })],
    ['enviado: cliente', env, com(env, { cliente: 'Outro' })], ['enviado: período', env, com(env, { ate: '2026-12-31' })], ['enviado volta a rascunho', env, com(env, { situacao: 'rascunho' })],
    ['enviado apagado', env, null], ['assinado: troca a assinatura', ass, com(ass, { assinatura: Object.assign({}, assinatura, { nome: 'Outro Nome' }) })],
    ['assinado: tira a assinatura', ass, com(ass, { situacao: 'cancelado', assinatura: undefined })], ['assinado volta a enviado', ass, com(ass, { situacao: 'enviado' })],
    ['assinado apagado', ass, null], ['cancelado volta', can, com(can, { situacao: 'enviado' })], ['cancelado apagado', can, null],
    ['assinado sem desenho', env, com(env, { situacao: 'assinado', assinatura: Object.assign({}, assinatura, { imagem: 'data:image/png;base64,AAAA' }) })],
    ['assinado sem nome', env, com(env, { situacao: 'assinado', assinatura: Object.assign({}, assinatura, { nome: ' ' }) })],
    ['assinado sem assinatura', env, com(env, { situacao: 'assinado' })],
  ]) assert.ok(bolTravado(antes, depois), nome);
});

// ---------- servidor ----------
const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 28;
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-boletins-'));
const DADOS = path.join(tmp, 'data'), PUBLICO = path.join(tmp, 'publico');
fs.mkdirSync(DADOS, { recursive: true });
fs.mkdirSync(PUBLICO, { recursive: true });
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle de Operação'], ['rh.html', 'RH']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);
{
  const porId = l => Object.fromEntries(l.map(x => [x.id, x]));
  fs.writeFileSync(path.join(DADOS, 'operacao.json'), JSON.stringify(Object.fromEntries(Object.entries(controle()).map(([col, l]) => [col, porId(l)]))));
  const sal = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(path.join(DADOS, 'usuarios.json'), JSON.stringify([{ usuario: 'admin', nome: 'admin', admin: true, sal, hash: crypto.scryptSync('senhaAdmin1', sal, 32).toString('hex') }]));
}
let proc = null, admin = '';
before(() => new Promise((ok, falha) => {
  const env = Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') });
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let saida = '', pronto = false;
  proc.stdout.on('data', async c => {
    saida += c;
    if (!saida.includes('Painel Deconto em') || pronto) return;
    pronto = true;
    const r = await fetch(BASE + '/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'admin', senha: 'senhaAdmin1' }) });
    admin = r.headers.get('set-cookie').split(';')[0];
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
const pedir = (metodo, rota, corpo, cookie = '', extra = {}) => fetch(BASE + rota, { method: metodo, redirect: 'manual', headers: Object.assign({ 'Content-Type': 'application/json', cookie }, extra), body: corpo === undefined ? undefined : JSON.stringify(corpo) });
let ip = 0;
async function cliente(usuario, nome) {
  const r = await pedir('POST', '/operacao/api/acessos-clientes', { usuario, cliente: nome }, admin);
  assert.strictEqual(r.status, 200, 'acesso ' + usuario);
  const e = await pedir('POST', '/cliente/entrar', { usuario, senha: (await r.json()).senha }, '', { 'X-Real-IP': '10.0.0.' + (++ip) });
  assert.strictEqual(e.status, 200, 'entrou ' + usuario);
  return e.headers.get('set-cookie').split(';')[0];
}
const assinar = (id, corpo, cookie, extra) => pedir('POST', `/cliente/boletins/${id}/assinar`, corpo, cookie, Object.assign({ 'X-Real-IP': '10.9.9.9' }, extra));
const noDisco = async id => (await (await pedir('GET', '/operacao/api/dados', undefined, admin)).json()).boletins.find(b => b.id === id);
const sessoes = {};

test('/cliente/dados traz os boletins do cliente; o outro cliente não vê os dele', async () => {
  sessoes.exemplo = await cliente('exemplo', 'Cliente Exemplo');
  sessoes.outra = await cliente('outra', 'Outra Empresa Teste');
  const a = await (await pedir('GET', '/cliente/dados', undefined, sessoes.exemplo)).json();
  assert.deepStrictEqual(a.boletins.map(b => b.numero), ['BM-2026-002', 'BM-2026-001']);
  assert.deepStrictEqual(a.operacoes.map(o => o.valor), [1500], 'o resto do portal continua igual');
  const b = await (await pedir('GET', '/cliente/dados', undefined, sessoes.outra)).json();
  assert.deepStrictEqual(b.boletins.map(x => x.numero), ['BM-2026-005']);
  assert.ok(!JSON.stringify(b).includes('Cliente Exemplo') && !JSON.stringify(b).includes('TST1A11'));
});

test('assinar pelo portal: sem sessão 401; o boletim de outro cliente, o rascunho e o cancelado dão 404; nada muda', async () => {
  const corpo = { nome: 'Assinante Teste', imagem: PNG };
  assert.strictEqual((await assinar('b-env', corpo, '')).status, 401);
  assert.strictEqual((await assinar('b-env', corpo, admin)).status, 401, 'o cookie do painel não vale aqui');
  assert.strictEqual((await assinar('b-env', corpo, sessoes.outra)).status, 404, 'o cliente B não assina o boletim do A');
  for (const id of ['b-out', 'b-ras', 'b-can', 'b-fil', 'nao-existe', '__proto__']) assert.strictEqual((await assinar(id, corpo, sessoes.exemplo)).status, 404, id);
  assert.strictEqual((await assinar('b-ass', corpo, sessoes.exemplo)).status, 409, 'já assinado');
  assert.strictEqual((await noDisco('b-env')).situacao, 'enviado');
  assert.strictEqual((await noDisco('b-out')).situacao, 'enviado');
  assert.strictEqual((await pedir('POST', '/cliente/boletins/b-env/outra-coisa', corpo, sessoes.exemplo)).status, 404);
});

test('assinar pelo portal: confere o nome e o desenho; grava a hora do servidor e o IP, com origem portal; depois não assina de novo', async () => {
  const f = await fetch(BASE + '/cliente/boletins/b-env/assinar', { method: 'POST', headers: { 'Content-Type': 'text/plain', cookie: sessoes.exemplo }, body: JSON.stringify({ nome: 'X', imagem: PNG }) });
  assert.strictEqual(f.status, 415);
  assert.strictEqual((await assinar('b-env', { imagem: PNG }, sessoes.exemplo)).status, 400, 'sem nome');
  assert.strictEqual((await assinar('b-env', { nome: 'Assinante', imagem: PNG.replace('image/png', 'image/jpeg') }, sessoes.exemplo)).status, 400, 'não é PNG');
  const grande = 'data:image/png;base64,' + Buffer.concat([Buffer.from(PNG.split(',')[1], 'base64'), Buffer.alloc(400 * 1024)]).toString('base64');
  assert.strictEqual((await assinar('b-env', { nome: 'Assinante', imagem: grande }, sessoes.exemplo)).status, 413, 'passa de 200 KB');
  assert.strictEqual((await noDisco('b-env')).situacao, 'enviado');
  const antes = Date.now();
  const r = await assinar('b-env', { nome: '  Assinante Portal  ', imagem: PNG, origem: 'presencial', em: '2000-01-01T00:00:00.000Z', ip: '1.1.1.1' }, sessoes.exemplo);
  assert.strictEqual(r.status, 200);
  const b = await noDisco('b-env');
  assert.strictEqual(b.situacao, 'assinado');
  assert.deepStrictEqual([b.assinatura.nome, b.assinatura.imagem, b.assinatura.origem, b.assinatura.ip], ['Assinante Portal', PNG, 'portal', '10.9.9.9']);
  assert.ok(Date.parse(b.assinatura.em) >= antes - 1000 && Date.parse(b.assinatura.em) <= Date.now() + 1000, 'a hora é a do servidor');
  assert.deepStrictEqual([b.numero, b.linhas, b.total], ['BM-2026-001', [linha()], 1500], 'o resto do boletim não muda');
  assert.strictEqual((await assinar('b-env', { nome: 'De Novo', imagem: PNG }, sessoes.exemplo)).status, 409);
  const d = await (await pedir('GET', '/cliente/dados', undefined, sessoes.exemplo)).json();
  assert.deepStrictEqual(d.boletins.find(x => x.numero === 'BM-2026-001').assinatura, { nome: 'Assinante Portal', em: b.assinatura.em, origem: 'portal' });
  assert.ok(!JSON.stringify(d).includes('10.9.9.9'), 'o IP não volta para a tela');
});

test('rota comum do Controle: o assinado não muda (só cancela) e o enviado não se apaga; o rascunho muda e sai', async () => {
  const b = await noDisco('b-env'), put = (id, obj) => pedir('PUT', '/operacao/api/dados/boletins/' + id, obj, admin);
  assert.strictEqual((await put('b-env', Object.assign({}, b, { linhas: [], total: 0 }))).status, 409);
  assert.strictEqual((await put('b-env', Object.assign({}, b, { assinatura: Object.assign({}, b.assinatura, { nome: 'Outro' }) }))).status, 409);
  assert.strictEqual((await put('b-env', Object.assign({}, b, { situacao: 'enviado' }))).status, 409);
  assert.deepStrictEqual(await noDisco('b-env'), b, 'nada mudou');
  assert.strictEqual((await pedir('DELETE', '/operacao/api/dados/boletins/b-out', undefined, admin)).status, 409);
  // assinatura na tela, pela rota comum: o desenho tem de ser PNG
  const out = await noDisco('b-out'), na = { imagem: PNG, nome: 'Assinante Presencial', documento: '000.000.000-00', em: new Date().toISOString(), origem: 'presencial' };
  assert.strictEqual((await put('b-out', Object.assign({}, out, { situacao: 'assinado', assinatura: Object.assign({}, na, { imagem: 'data:image/png;base64,AAAA' }) }))).status, 409);
  assert.strictEqual((await put('b-out', Object.assign({}, out, { situacao: 'assinado', assinatura: na }))).status, 200);
  assert.strictEqual((await put('b-env', Object.assign({}, b, { situacao: 'cancelado', motivo: 'Refeito com outro período' }))).status, 200);
  assert.strictEqual((await noDisco('b-env')).assinatura.ip, '10.9.9.9', 'cancelado, a assinatura fica');
  const r = await noDisco('b-ras');
  assert.strictEqual((await put('b-ras', Object.assign({}, r, { linhas: [], total: 0 }))).status, 200);
  assert.strictEqual((await pedir('DELETE', '/operacao/api/dados/boletins/b-ras', undefined, admin)).status, 200);
});
