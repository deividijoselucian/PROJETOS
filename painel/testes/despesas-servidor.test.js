'use strict';
/* Testes das despesas de viagem (app do ponto → Financeiro). Rodar: node --test painel/testes/despesas-servidor.test.js
   Primeiro a conta a pagar (financeiro.js, sem servidor); depois as rotas, com o servidor num processo
   filho e pastas temporárias. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { calcularFinanceiro } = require('../servidor/financeiro');

const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(200, 7), Buffer.from([0xFF, 0xD9])]);

// ---------- conta a pagar ----------
const despesa = (id, extra) => Object.assign({ id, funcionarioId: 'f-1', funcionario: 'Motorista Teste', tipo: 'pedagio', valor: 12.5, data: '2026-11-10', hora: '09:15', situacao: 'pendente' }, extra);
test('despesa aprovada vira conta a pagar aberta (reembolso), no fim do mês da despesa; pendente e recusada não', () => {
  const r = calcularFinanceiro({ financeiro: { contas: [], despesas: [
    despesa('dp-a', { situacao: 'aprovada' }),
    despesa('dp-b', { tipo: 'hospedagem', valor: 180, situacao: 'aprovada', data: '2026-02-03' }),
    despesa('dp-p'),
    despesa('dp-r', { situacao: 'recusada', motivo: 'Sem recibo legível' }),
    despesa('dp-sem-valor', { situacao: 'aprovada', valor: 0 }),
  ] } }, '2026-11-20');
  assert.deepStrictEqual(r.contas.map(c => [c.id, c.vencimento, c.prazo]), [['auto:financeiro:despesas:dp-b', '2026-02-28', 'vencida'], ['auto:financeiro:despesas:dp-a', '2026-11-30', '']]);
  assert.match(r.contas[0].descricao, /Hospedagem/);
  const c = r.contas[1];
  assert.deepStrictEqual([c.tipo, c.valor, c.categoria, c.pessoa, c.empresa, c.vencimento, c.situacao, c.prazo, c.aPrazo], ['pagar', 12.5, 'Despesas de viagem', 'Motorista Teste', 'Sem empresa', '2026-11-30', 'aberta', '', false]);
  assert.match(c.descricao, /Despesa de viagem · Pedágio/);
  assert.deepStrictEqual(c.origem, { sistema: 'financeiro', col: 'despesas', id: 'dp-a', link: '/financeiro/#despesas' });
});

test('o reembolso pago no Financeiro (registro com a origem) fica pago; o valor continua o da despesa', () => {
  const r = calcularFinanceiro({ financeiro: { despesas: [despesa('dp-a', { situacao: 'aprovada', valor: 40 })], contas: [
    { id: 'auto:financeiro:despesas:dp-a', origem: 'financeiro:despesas:dp-a', vencimento: '2026-11-30', situacao: 'paga', pagoEm: '2026-11-12', valorPago: 40, forma: 'Pix' },
  ] } }, '2026-11-20');
  assert.strictEqual(r.contas.length, 1);
  const c = r.contas[0];
  assert.deepStrictEqual([c.situacao, c.pagoEm, c.valorPago, c.forma, c.valor, c.aPrazo], ['paga', '2026-11-12', 40, 'Pix', 40, true]);
});

// ---------- servidor: o app do ponto manda, o Financeiro guarda ----------
const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 10;
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-despesas-'));
const DADOS = path.join(tmp, 'data'), PUBLICO = path.join(tmp, 'publico');
fs.mkdirSync(PUBLICO, { recursive: true });
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['rh.html', 'RH'], ['financeiro.html', 'Financeiro']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);
let proc = null, cookie = '';
before(() => new Promise((ok, falha) => {
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: 'senhaTeste1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga'), PONTO_INTERVALO_S: '0' }), stdio: ['ignore', 'pipe', 'pipe'] });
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
const json = (metodo, rota, corpo, ck = cookie) => fetch(BASE + rota, { method: metodo, redirect: 'manual', headers: { 'Content-Type': 'application/json', cookie: ck }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
async function gravar(metodo, rota, corpo) { const r = await json(metodo, rota, corpo); assert.strictEqual(r.status, 200, metodo + ' ' + rota); }
const fin = async () => (await pedir('/financeiro/api/dados')).json();
const contas = async () => (await pedir('/financeiro/api/contas')).json();
const arquivosNoDisco = () => { const p = path.join(DADOS, 'arquivos', 'financeiro'); return fs.existsSync(p) ? fs.readdirSync(p).length : 0; };
const diaNoFuso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const esperar = ms => new Promise(r => setTimeout(r, ms));
async function ouvir(rota) {
  const ctl = new AbortController();
  const r = await fetch(BASE + rota, { headers: { cookie }, signal: ctl.signal });
  const leitor = r.body.getReader();
  let txt = '';
  const lido = (async () => { try { for (;;) { const { value, done } = await leitor.read(); if (done) break; txt += Buffer.from(value).toString(); } } catch (e) { /* fechado daqui */ } })();
  return { fim: async () => { await esperar(300); ctl.abort(); await lido; return txt; } };
}
let ultimoCpf = 70000000000, seqId = 0;
// funcionário do RH logado no app do ponto, com a senha trocada: o cookie do ponto
async function funcionario(fid, nome, trocar = true) {
  const cpf = String(++ultimoCpf);
  await gravar('PUT', '/rh/api/dados/funcionarios/' + fid, { nome, cpf, cargo: 'Motorista', jornadaMin: 528, situacao: 'ativo' });
  const senha = (await (await json('POST', '/rh/api/senha/' + fid, {})).json()).senha;
  const ck = (await json('POST', '/ponto/entrar', { cpf, senha }, '')).headers.get('set-cookie').split(';')[0];
  if (trocar) assert.strictEqual((await json('POST', '/ponto/senha', { nova: 'senhaNova1' }, ck)).status, 200);
  return ck;
}
const idNovo = () => 'dp-teste' + String(++seqId).padStart(6, '0');
const envio = extra => Object.assign({ id: idNovo(), tipo: 'pedagio', valor: 12.5, foto: JPEG.toString('base64'), obs: 'Praça de Xaxim', lat: -26.96, lon: -52.53, precisao: 20 }, extra);
const mandar = (ck, corpo) => json('POST', '/ponto/despesa', corpo, ck);
let ckAna = '';

test('preparo: funcionária do RH logada no app do ponto (sem nenhum ponto batido)', async () => {
  ckAna = await funcionario('f-ana', 'Ana Despesa');
});

test('quem está logado manda a despesa com a foto do recibo: grava em nome dele, com a hora do servidor, pendente', async () => {
  const antes = arquivosNoDisco(), f = await ouvir('/financeiro/api/eventos');
  const corpo = envio({ funcionarioId: 'f-outro', funcionario: 'Fulano', data: '2000-01-01', hora: '00:00', em: '2000-01-01T00:00:00Z', situacao: 'aprovada', origem: 'rh' });
  const r = await mandar(ckAna, corpo);
  assert.strictEqual(r.status, 200, await r.clone().text());
  const resp = await r.json();
  assert.deepStrictEqual(Object.keys(resp).sort(), ['data', 'hora', 'id', 'ok', 'tipo', 'valor']);
  assert.deepStrictEqual([resp.id, resp.tipo, resp.valor, resp.data], [corpo.id, 'pedagio', 12.5, diaNoFuso()]);
  assert.match(await f.fim(), /despesas/, 'o Financeiro aberto fica sabendo na hora');
  const d = (await fin()).despesas.find(x => x.id === corpo.id);
  assert.deepStrictEqual([d.funcionarioId, d.funcionario, d.tipo, d.valor, d.obs, d.data, d.situacao, d.origem], ['f-ana', 'Ana Despesa', 'pedagio', 12.5, 'Praça de Xaxim', diaNoFuso(), 'pendente', 'celular']);
  assert.ok(Math.abs(Date.parse(d.em) - Date.now()) < 60000, 'a hora é a do servidor');
  assert.deepStrictEqual([d.lat, d.lon, d.precisao], [-26.96, -52.53, 20]);
  assert.strictEqual(d.foto.tipo, 'image/jpeg');
  const foto = await pedir('/financeiro/api/arquivos/' + d.foto.id);
  assert.strictEqual(foto.status, 200);
  assert.ok(Buffer.from(await foto.arrayBuffer()).equals(JPEG));
  assert.strictEqual(arquivosNoDisco(), antes + 2, 'a foto e o nome dela');
  // a resposta se perdeu e o celular manda de novo: o mesmo comprovante, nada repetido
  const de2 = await mandar(ckAna, corpo);
  assert.strictEqual(de2.status, 200);
  assert.deepStrictEqual(await de2.json(), resp);
  assert.strictEqual((await fin()).despesas.filter(x => x.id === corpo.id).length, 1);
  assert.strictEqual(arquivosNoDisco(), antes + 2);
  // o mesmo id por outro funcionário não vale
  assert.strictEqual((await mandar(await funcionario('f-beto', 'Beto Outro'), corpo)).status, 409);
  // sem o local (não liberado) também vai
  const sem = envio({ lat: undefined, lon: undefined, precisao: undefined, tipo: 'refeicao', valor: '32.9' });
  assert.strictEqual((await mandar(ckAna, sem)).status, 200);
  const d2 = (await fin()).despesas.find(x => x.id === sem.id);
  assert.deepStrictEqual([d2.tipo, d2.valor, d2.lat, d2.lon, d2.precisao], ['refeicao', 32.9, null, null, null]);
});

test('despesa errada é recusada com o motivo e nada é gravado', async () => {
  const antes = (await fin()).despesas.length, arqs = arquivosNoDisco();
  const casos = [
    [envio({ id: 'qualquer' }), 400, /abra a tela de novo/i],
    [envio({ tipo: 'gasolina' }), 400, /tipo/],
    [envio({ valor: '' }), 400, /valor/],
    [envio({ valor: 0 }), 400, /valor/],
    [envio({ valor: -3 }), 400, /valor/],
    [envio({ valor: 'doze' }), 400, /valor/],
    [envio({ valor: 20000.01 }), 400, /valor/],
    [envio({ foto: '' }), 400, /foto do recibo/],
    [envio({ foto: Buffer.from('não é foto').toString('base64') }), 415, /JPG ou PNG/],
    [envio({ foto: Buffer.concat([JPEG, Buffer.alloc(3 * 1024 * 1024)]).toString('base64') }), 413, /3 MB/],
    [envio({ tipo: 'outro', obs: '  ' }), 400, /observação/],
  ];
  for (const [corpo, status, msg] of casos) {
    const r = await mandar(ckAna, corpo);
    assert.strictEqual(r.status, status, JSON.stringify(corpo).slice(0, 80));
    assert.match((await r.json()).erro, msg);
  }
  assert.strictEqual((await fin()).despesas.length, antes);
  assert.strictEqual(arquivosNoDisco(), arqs, 'nenhuma foto ficou no disco');
});

test('a sessão do ponto só manda a despesa e abre a tela dela; o resto do Financeiro não abre', async () => {
  const tela = await json('GET', '/ponto/despesa', undefined, ckAna);
  assert.strictEqual(tela.status, 200);
  const html = await tela.text();
  assert.match(html, /Despesa de viagem/);
  assert.match(html, /Pedágio/);
  assert.match(html, /o celular manda também o local/);
  for (const [metodo, rota] of [['GET', '/financeiro/api/dados'], ['GET', '/financeiro/api/contas'], ['POST', '/financeiro/api/despesas/x/aprovar'], ['GET', '/financeiro/api/eventos']]) {
    assert.strictEqual((await json(metodo, rota, metodo === 'GET' ? undefined : {}, ckAna)).status, 401, metodo + ' ' + rota);
  }
  const foto = (await fin()).despesas[0].foto.id;
  assert.strictEqual((await json('GET', '/financeiro/api/arquivos/' + foto, undefined, ckAna)).status, 401, 'nem a foto');
  // o cookie do painel não manda despesa; sem login, a tela vai para a entrada do app
  assert.strictEqual((await mandar(cookie, envio())).status, 401);
  assert.strictEqual((await mandar('', envio())).status, 401);
  const semLogin = await json('GET', '/ponto/despesa', undefined, '');
  assert.strictEqual(semLogin.status, 302);
  assert.strictEqual(semLogin.headers.get('location'), '/ponto/');
  const form = await fetch(BASE + '/ponto/despesa', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: ckAna }, body: 'tipo=pedagio' });
  assert.strictEqual(form.status, 415);
  // quem ainda tem de trocar a senha não manda despesa
  const ckNovo = await funcionario('f-novo', 'Novo Sem Senha', false);
  assert.strictEqual((await json('GET', '/ponto/despesa', undefined, ckNovo)).status, 302);
  assert.strictEqual((await mandar(ckNovo, envio())).status, 403);
  // o app tem o botão e o aviso de privacidade fala da despesa (LGPD)
  const app = await (await json('GET', '/ponto/', undefined, ckAna)).text();
  assert.match(app, /href="\/ponto\/despesa"/);
  assert.match(app.slice(app.indexOf('id="aviso"'), app.indexOf('id="entendi"')), /despesa/);
});

test('depois da Saída a despesa também vai (o pedágio pode ser pago depois do ponto)', async () => {
  const ck = await funcionario('f-saida', 'Carla Saída');
  for (const tipo of ['entrada', 'saida']) {
    const r = await fetch(BASE + '/ponto/registrar', { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-Lat': '-26.8', 'X-Lon': '-52.4', cookie: ck }, body: JPEG });
    assert.strictEqual((await r.json()).tipo, tipo);
  }
  assert.strictEqual((await mandar(ck, envio())).status, 200);
});

test('despesas só o servidor grava (403 pela API de dados e pelo lote)', async () => {
  assert.strictEqual((await json('PUT', '/financeiro/api/dados/despesas/x1', { valor: 1 })).status, 403);
  assert.strictEqual((await json('DELETE', '/financeiro/api/dados/despesas/x1')).status, 403);
  assert.strictEqual((await json('POST', '/financeiro/api/lote', { ops: [{ tipo: 'set', col: 'contas', obj: { id: 'c-lote' } }, { tipo: 'set', col: 'despesas', obj: { id: 'x1' } }] })).status, 403);
});

test('o escritório aprova (vira conta a pagar) ou recusa com motivo; decidida não muda mais', async () => {
  const [a, b] = (await fin()).despesas.filter(x => x.funcionarioId === 'f-ana' && x.situacao === 'pendente');
  const f = await ouvir('/financeiro/api/eventos');
  const r = await json('POST', `/financeiro/api/despesas/${a.id}/aprovar`, { situacao: 'recusada', por: 'outro', valor: 999 });
  assert.strictEqual(r.status, 200, await r.clone().text());
  const ap = (await r.json()).despesa;
  assert.deepStrictEqual([ap.situacao, ap.decididaPor, ap.valor, ap.motivo], ['aprovada', 'admin', a.valor, undefined]);
  assert.ok(Math.abs(Date.parse(ap.decididaEm) - Date.now()) < 60000);
  assert.match(await f.fim(), /despesas/);
  const d = await contas();
  const conta = d.contas.find(c => c.id === 'auto:financeiro:despesas:' + a.id);
  assert.deepStrictEqual([conta.tipo, conta.valor, conta.categoria, conta.pessoa, conta.situacao], ['pagar', a.valor, 'Despesas de viagem', 'Ana Despesa', 'aberta']);
  assert.ok(d.despesas.some(x => x.id === a.id && x.situacao === 'aprovada'), 'a lista de despesas vem junto com as contas');
  // recusar pede o motivo
  const rota = `/financeiro/api/despesas/${b.id}/recusar`;
  assert.strictEqual((await json('POST', rota, { motivo: '  ' })).status, 400);
  const rc = await json('POST', rota, { motivo: 'Recibo ilegível' });
  assert.strictEqual(rc.status, 200);
  const rec = (await rc.json()).despesa;
  assert.deepStrictEqual([rec.situacao, rec.motivo, rec.decididaPor], ['recusada', 'Recibo ilegível', 'admin']);
  assert.ok(!(await contas()).contas.some(c => c.id === 'auto:financeiro:despesas:' + b.id), 'recusada não vira conta');
  assert.strictEqual((await json('POST', `/financeiro/api/despesas/${b.id}/aprovar`, {})).status, 409);
  assert.strictEqual((await json('POST', `/financeiro/api/despesas/${a.id}/recusar`, { motivo: 'x' })).status, 409);
  assert.strictEqual((await json('POST', '/financeiro/api/despesas/dp-nao-existe/aprovar', {})).status, 404);
  const gravada = (await fin()).despesas.find(x => x.id === a.id);
  assert.deepStrictEqual([gravada.foto, gravada.funcionario], [a.foto, 'Ana Despesa'], 'o que o funcionário mandou não muda');
  // pagar o reembolso pelo Financeiro: o registro com a origem, como o "a prazo"
  await gravar('PUT', '/financeiro/api/dados/contas/' + encodeURIComponent(conta.id), { origem: 'financeiro:despesas:' + a.id, vencimento: conta.vencimento, situacao: 'paga', pagoEm: diaNoFuso(), valorPago: a.valor, forma: 'Pix' });
  const paga = (await contas()).contas.find(c => c.id === conta.id);
  assert.deepStrictEqual([paga.situacao, paga.valorPago, paga.forma], ['paga', a.valor, 'Pix']);
});

test('no máximo 20 despesas por funcionário por dia', async () => {
  const ck = await funcionario('f-lim', 'Limite Teste');
  for (let i = 0; i < 20; i++) assert.strictEqual((await mandar(ck, envio())).status, 200, 'envio ' + (i + 1));
  const r = await mandar(ck, envio());
  assert.strictEqual(r.status, 429);
  assert.match((await r.json()).erro, /escritório/);
});
