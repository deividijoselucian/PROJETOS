'use strict';
/* Testes da confirmação de EPI pelo app do ponto (ficha de EPI do RH). Rodar: node --test painel/testes/epi-servidor.test.js
   O servidor sobe num processo filho, com pastas temporárias; os funcionários já estão logados no app. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// o node --test pode rodar este arquivo junto do servidor.test.js: 22 portas depois da dele
const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 22;
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-epi-'));
const DADOS = path.join(tmp, 'data'), PUBLICO = path.join(tmp, 'publico');
fs.mkdirSync(DADOS, { recursive: true });
fs.mkdirSync(PUBLICO, { recursive: true });
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle de Operação'], ['rh.html', 'RH']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);
// já logados no app: f-a e f-b com a senha trocada, f-cap já confirmou 30 entregas nas últimas horas, f-troca ainda tem de trocar a senha
const TOK = { 'f-a': 'A'.repeat(43), 'f-b': 'B'.repeat(43), 'f-cap': 'C'.repeat(43), 'f-troca': 'T'.repeat(43) };
const ck = fid => 'ponto=' + TOK[fid];
const entrega = (id, funcionarioId, data, extra) => Object.assign({ id, funcionarioId, epiId: 'ep-luva', epi: 'Luva de vaqueta', ca: '12345', quantidade: 1, data, motivo: 'primeira', criadoEm: data + 'T12:00:00.000Z' }, extra);
{
  const antes = new Date(Date.now() - 600000).toISOString(), entregas = {}, confirmacoesepi = {};
  const por = (e, c) => { entregas[e.id] = e; if (c) confirmacoesepi[c.id] = c; };
  por(entrega('en-a2', 'f-a', '2026-11-25', { epiId: 'ep-botina', epi: 'Botina', ca: '67890', motivo: 'troca' }));
  por(entrega('en-a1', 'f-a', '2026-11-20', { quantidade: 2 }));
  por(entrega('en-a3', 'f-a', '2026-11-01'), { id: 'ce-a3', entregaId: 'en-a3', funcionarioId: 'f-a', em: antes, lat: -26.8, lon: -52.4, precisao: 10 });
  por(entrega('en-b1', 'f-b', '2026-11-20'));
  for (let i = 0; i <= 30; i++) por(entrega('en-c' + i, 'f-cap', '2026-11-20'), i < 30 && { id: 'ce-c' + i, entregaId: 'en-c' + i, funcionarioId: 'f-cap', em: antes, lat: -26.8, lon: -52.4, precisao: 10 });
  fs.writeFileSync(path.join(DADOS, 'rh.json'), JSON.stringify({
    funcionarios: {
      'f-a': { id: 'f-a', nome: 'Funcionario EPI A', cpf: '00000000191', situacao: 'ativo' },
      'f-b': { id: 'f-b', nome: 'Funcionario EPI B', cpf: '00000000272', situacao: 'ativo' },
      'f-cap': { id: 'f-cap', nome: 'Limite EPI', cpf: '00000000353', situacao: 'ativo' },
      'f-troca': { id: 'f-troca', nome: 'Senha Nova EPI', cpf: '00000000434', situacao: 'ativo' },
    },
    epis: { 'ep-luva': { id: 'ep-luva', nome: 'Luva de vaqueta', ca: '12345', validadeCA: '2030-01-01', trocaDias: 30 } },
    entregas: Object.assign(entregas, { 'en-t1': entrega('en-t1', 'f-troca', '2026-11-20') }),
    confirmacoesepi,
  }));
  const ok = { hash: '00', sal: '00', trocar: false }, ate = Date.now() + 86400000;
  fs.writeFileSync(path.join(DADOS, 'ponto-senhas.json'), JSON.stringify(Object.fromEntries(Object.keys(TOK).map(f => [f, f === 'f-troca' ? Object.assign({}, ok, { trocar: true }) : ok]))));
  fs.writeFileSync(path.join(DADOS, 'ponto-sessoes.json'), JSON.stringify(Object.fromEntries(Object.entries(TOK).map(([fid, t]) => [crypto.createHash('sha256').update(t).digest('hex'), { fid, ate }]))));
}
let proc = null, cookie = '';
before(() => new Promise((ok, falha) => {
  const env = Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: 'senhaTeste1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') });
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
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
const json = (metodo, rota, corpo, c = cookie) => fetch(BASE + rota, { method: metodo, redirect: 'manual', headers: { 'Content-Type': 'application/json', cookie: c }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
const rh = async () => (await json('GET', '/rh/api/dados')).json();
const confirmacoes = async fid => (await rh()).confirmacoesepi.filter(c => c.funcionarioId === fid);
const LOCAL = { lat: -26.8766, lon: -52.4036, precisao: 12 };
const confirmar = (fid, corpo) => json('POST', '/ponto/epi', Object.assign({}, LOCAL, corpo), ck(fid));
// o que a tela do app recebe (var P = {...})
const estadoApp = async fid => JSON.parse((await (await json('GET', '/ponto/', undefined, ck(fid))).text()).match(/var P = (.*);\n/)[1]);

test('o app mostra só as entregas do próprio funcionário que ainda não foram confirmadas, da mais antiga para a mais nova', async () => {
  const a = await estadoApp('f-a');
  assert.deepStrictEqual(a.epis, [
    { id: 'en-a1', epi: 'Luva de vaqueta', ca: '12345', quantidade: 2, data: '2026-11-20', motivo: 'primeira' },
    { id: 'en-a2', epi: 'Botina', ca: '67890', quantidade: 1, data: '2026-11-25', motivo: 'troca' },
  ]);
  assert.deepStrictEqual((await estadoApp('f-b')).epis.map(e => e.id), ['en-b1']);
  const tela = await (await json('GET', '/ponto/', undefined, ck('f-a'))).text();
  assert.match(tela, /id="epi"/);
  assert.match(tela, /Recebi/);
});

test('confirmar: sem a sessão do ponto, 401 (nem com o cookie do painel); com a senha por trocar, 403', async () => {
  assert.strictEqual((await json('POST', '/ponto/epi', Object.assign({ entregaId: 'en-a1' }, LOCAL), '')).status, 401);
  assert.strictEqual((await json('POST', '/ponto/epi', Object.assign({ entregaId: 'en-a1' }, LOCAL))).status, 401);
  assert.strictEqual((await confirmar('f-troca', { entregaId: 'en-t1' })).status, 403);
  assert.deepStrictEqual(await confirmacoes('f-troca'), []);
});

test('confirmar: entrega de outro funcionário ou que não existe 404; sem GPS 400; sem JSON 415; nada é gravado', async () => {
  for (const entregaId of ['en-b1', 'nao-existe', '', undefined]) {
    const r = await confirmar('f-a', { entregaId });
    assert.strictEqual(r.status, 404, String(entregaId));
    assert.match((await r.json()).erro, /entrega/i);
  }
  for (const sem of [{ lat: '', lon: '' }, { lat: null }, { lon: 'abc' }, { lat: -95 }, { lon: 181 }]) {
    const r = await confirmar('f-a', Object.assign({ entregaId: 'en-a1' }, sem));
    assert.strictEqual(r.status, 400, JSON.stringify(sem));
    assert.match((await r.json()).erro, /localiza/);
  }
  assert.strictEqual((await fetch(BASE + '/ponto/epi', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: ck('f-a') }, body: 'entregaId=en-a1' })).status, 415);
  assert.deepStrictEqual((await confirmacoes('f-a')).map(c => c.id), ['ce-a3']);
  assert.deepStrictEqual((await confirmacoes('f-b')), []);
});

test('confirmar: grava em nome de quem está logado, com a hora do servidor e o GPS; a entrega some do app; de novo, 409', async () => {
  const r = await confirmar('f-a', { entregaId: 'en-a1', funcionarioId: 'f-b', em: '2000-01-01T00:00:00Z', id: 'ce-meu' });
  assert.strictEqual(r.status, 200, await r.clone().text());
  const resp = await r.json();
  assert.strictEqual(resp.entregaId, 'en-a1');
  assert.match(resp.hora, /^\d{2}:\d{2}$/);
  const c = (await confirmacoes('f-a')).find(x => x.entregaId === 'en-a1');
  assert.deepStrictEqual(Object.keys(c).sort(), ['em', 'entregaId', 'funcionarioId', 'id', 'lat', 'lon', 'precisao']);
  assert.deepStrictEqual([c.funcionarioId, c.lat, c.lon, c.precisao], ['f-a', LOCAL.lat, LOCAL.lon, 12]);
  assert.notStrictEqual(c.id, 'ce-meu');
  assert.ok(Math.abs(Date.parse(c.em) - Date.now()) < 60000, 'a hora é a do servidor');
  assert.deepStrictEqual((await estadoApp('f-a')).epis.map(e => e.id), ['en-a2']);
  const de2 = await confirmar('f-a', { entregaId: 'en-a1' });
  assert.strictEqual(de2.status, 409);
  assert.match((await de2.json()).erro, /já confirmou/);
  assert.strictEqual((await confirmacoes('f-a')).filter(x => x.entregaId === 'en-a1').length, 1);
  // dois toques ao mesmo tempo: uma confirmação só
  const st = (await Promise.all([confirmar('f-b', { entregaId: 'en-b1' }), confirmar('f-b', { entregaId: 'en-b1' })])).map(x => x.status).sort();
  assert.deepStrictEqual(st, [200, 409]);
  assert.strictEqual((await confirmacoes('f-b')).length, 1);
});

test('no máximo 30 confirmações pelo celular por dia', async () => {
  const r = await confirmar('f-cap', { entregaId: 'en-c30' });
  assert.strictEqual(r.status, 429);
  assert.match((await r.json()).erro, /RH/);
  assert.strictEqual((await confirmacoes('f-cap')).length, 30);
});

test('confirmacoesepi só o servidor grava (403 pela API de dados e pelo lote); catálogo e entregas a página do RH grava', async () => {
  assert.strictEqual((await json('PUT', '/rh/api/dados/confirmacoesepi/x1', { entregaId: 'en-a2', funcionarioId: 'f-a' })).status, 403);
  assert.strictEqual((await json('DELETE', '/rh/api/dados/confirmacoesepi/ce-a3')).status, 403);
  assert.strictEqual((await json('POST', '/rh/api/lote', { ops: [{ tipo: 'set', col: 'confirmacoesepi', obj: { id: 'x1' } }] })).status, 403);
  assert.strictEqual((await json('PUT', '/rh/api/dados/epis/ep-capacete', { nome: 'Capacete', ca: '11111', validadeCA: '2030-01-01', trocaDias: 0 })).status, 200);
  assert.strictEqual((await json('PUT', '/rh/api/dados/entregas/en-novo', entrega('en-novo', 'f-b', '2026-11-28'))).status, 200);
  const d = await rh();
  assert.ok(d.epis.some(e => e.id === 'ep-capacete'));
  assert.deepStrictEqual((await estadoApp('f-b')).epis.map(e => e.id), ['en-novo'], 'a entrega nova aparece no app');
});
