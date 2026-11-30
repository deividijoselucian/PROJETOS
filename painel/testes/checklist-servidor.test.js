'use strict';
/* Testes do checklist antes da operação. Rodar: node --test painel/testes/checklist-servidor.test.js
   Primeiro as regras (checklist.js, sem servidor); depois as rotas, com o servidor num processo filho
   e pastas temporárias. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MODELOS_PADRAO, configChecklist, modelosDe, ligarMotorista, estadoChecklist, lerEnvio } = require('../servidor/checklist');

const PNG_INICIO = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const FOTO = { FOTO_OK: { 'image/jpeg': b => b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF, 'image/png': b => b.subarray(0, 8).equals(PNG_INICIO) }, LIMITE_FOTO: 3 * 1024 * 1024 };
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(200, 7), Buffer.from([0xFF, 0xD9])]);

// ---------- regras ----------
test('modelo padrão: Caminhão e Munck com itens; doc salvo vale e item sem id ou sem texto sai', () => {
  const pad = configChecklist(null);
  assert.deepStrictEqual(pad.modelos.map(m => [m.id, m.nome]), [['caminhao', 'Caminhão'], ['munck', 'Munck']]);
  assert.ok(pad.modelos[0].itens.some(i => /Pneus/.test(i.texto)) && pad.modelos[0].itens.some(i => /Freios/.test(i.texto)) && pad.modelos[0].itens.some(i => /Extintor/.test(i.texto)));
  assert.ok(pad.modelos[1].itens.some(i => /Patolas/.test(i.texto)) && pad.modelos[1].itens.some(i => /Cabo de aço/.test(i.texto)) && pad.modelos[1].itens.some(i => /Limitador de carga/.test(i.texto)));
  assert.strictEqual(MODELOS_PADRAO.id, 'checklist');
  const salvo = configChecklist({ id: 'checklist', modelos: [{ id: 'caminhao', nome: 'Caminhão', itens: [{ id: 'x', texto: 'Item novo' }, { id: '', texto: 'sem id' }, { id: 'y', texto: '  ' }] }], porCaminhao: { c1: ['munck'] } });
  assert.deepStrictEqual(salvo.modelos, [{ id: 'caminhao', nome: 'Caminhão', itens: [{ id: 'x', texto: 'Item novo' }] }]);
  assert.deepStrictEqual(salvo.porCaminhao, { c1: ['munck'] });
  assert.deepStrictEqual(configChecklist({ id: 'checklist', modelos: 'lixo' }).modelos.map(m => m.id), ['caminhao', 'munck'], 'doc com defeito: o padrão');
});

test('modelos de cada caminhão: Caminhão; munck (placa no Controle) usa os dois; o que o dono marcou vence', () => {
  const cfg = configChecklist(null), c = { id: 'c1', placa: 'ABC1D23' };
  assert.deepStrictEqual(modelosDe(cfg, c, false).map(m => m.id), ['caminhao']);
  assert.deepStrictEqual(modelosDe(cfg, c, true).map(m => m.id), ['caminhao', 'munck']);
  assert.deepStrictEqual(modelosDe(Object.assign({}, cfg, { porCaminhao: { c1: ['munck'] } }), c, false).map(m => m.id), ['munck']);
  assert.deepStrictEqual(modelosDe(Object.assign({}, cfg, { porCaminhao: { c1: [] } }), c, true), [], 'o dono desmarcou os dois');
});

test('funcionário do RH acha o motorista do DECONTO pelo CPF ou pelo nome; sem ligação, vazio', () => {
  const mots = [
    { id: 'm1', nome: 'Jose da Silva', situacao: 'ativo' },
    { id: 'm2', nome: 'Outro Nome', cpf: '111.222.333-44', situacao: 'ativo' },
    { id: 'm3', nome: 'Pedro Desligado', situacao: 'desligado' },
  ];
  assert.strictEqual(ligarMotorista({ nome: 'Qualquer', cpf: '11122233344' }, mots), 'm2', 'pelo CPF');
  assert.strictEqual(ligarMotorista({ nome: 'JOSÉ  da silva ', cpf: '99999999999' }, mots), 'm1', 'pelo nome, sem acento e espaço');
  assert.strictEqual(ligarMotorista({ nome: 'Pedro Desligado', cpf: '' }, mots), '', 'desligado não liga');
  assert.strictEqual(ligarMotorista({ nome: 'Ajudante Novo', cpf: '12312312312' }, mots), '');
});

test('o que a tela do motorista recebe: só caminhões ativos (id, placa e apelido) e os modelos', () => {
  const est = estadoChecklist({
    caminhoes: [
      { id: 'c1', placa: 'ABC1D23', apelido: 'Munck 1', renavam: '12345678901', chassi: '9BWZZZ377VT004251', obs: 'segredo', motoristaId: 'm1', situacao: 'rodando' },
      { id: 'c2', placa: 'XYZ9A87', situacao: 'parado' },
      { id: 'c3', placa: 'FOR4A00', situacao: 'fora' },
    ],
    motoristas: [{ id: 'm1', nome: 'Jose da Silva', situacao: 'ativo' }],
    config: null,
    caminhoesControle: [{ id: 'op-1', placa: 'abc-1d23' }, { id: 'op-2', placa: 'XYZ9A87', situacao: 'fora' }],
  }, { id: 'f1', nome: 'José da Silva', cpf: '' });
  assert.strictEqual(est.nome, 'José da Silva');
  assert.deepStrictEqual(est.caminhoes, [
    { id: 'c1', rotulo: 'ABC1D23 · Munck 1', modelos: ['caminhao', 'munck'] },
    { id: 'c2', rotulo: 'XYZ9A87', modelos: ['caminhao'] },
  ]);
  assert.deepStrictEqual(est.modelos.map(m => m.id), ['caminhao', 'munck']);
  assert.strictEqual(est.sugerido, 'c1', 'o caminhão do motorista ligado');
  const txt = JSON.stringify(est);
  for (const x of ['12345678901', '9BWZZZ', 'segredo', 'FOR4A00', 'op-1']) assert.ok(!txt.includes(x), 'não traz ' + x);
});

// um envio que passa: tudo OK menos o primeiro, Não OK com foto e comentário
const MODELOS = configChecklist(null).modelos;
function envio(modelos = MODELOS.slice(0, 1), mudar) {
  const itens = modelos.flatMap(m => m.itens.map(i => ({ modelo: m.id, id: i.id, resp: 'ok' })));
  itens[0] = Object.assign(itens[0], { resp: 'nok', comentario: 'Pneu traseiro careca', foto: JPEG.toString('base64') });
  return Object.assign({ id: 'ck-abcdefghij12', caminhaoId: 'c1', km: 123456, lat: -26.87, lon: -52.4, precisao: 12, itens }, mudar || {});
}
const erroDe = (corpo, modelos = MODELOS.slice(0, 1)) => lerEnvio(corpo, modelos, FOTO);

test('envio certo: cada item com a resposta, o Não OK com o comentário e a foto', () => {
  const r = erroDe(envio());
  assert.ok(!r.erro, r.erro);
  assert.strictEqual(r.id, 'ck-abcdefghij12');
  assert.strictEqual(r.km, 123456);
  assert.strictEqual(r.horimetro, null);
  assert.deepStrictEqual([r.lat, r.lon, r.precisao], [-26.87, -52.4, 12]);
  assert.strictEqual(r.itens.length, MODELOS[0].itens.length);
  const nok = r.itens[0];
  assert.deepStrictEqual([nok.modelo, nok.id, nok.texto, nok.resp, nok.comentario, nok.tipo], ['caminhao', MODELOS[0].itens[0].id, MODELOS[0].itens[0].texto, 'nok', 'Pneu traseiro careca', 'image/jpeg']);
  assert.ok(nok.buf.equals(JPEG));
  assert.ok(r.itens.slice(1).every(i => i.resp === 'ok' && !i.buf));
});

test('envio errado é recusado com o motivo', () => {
  const casos = [
    [envio(undefined, { itens: envio().itens.slice(1) }), 400, /abra o checklist de novo/],
    [envio(undefined, { itens: envio().itens.map((x, i) => (i === 0 ? Object.assign({}, x, { foto: '' }) : x)) }), 400, /foto/],
    [envio(undefined, { itens: envio().itens.map((x, i) => (i === 0 ? Object.assign({}, x, { comentario: '  ' }) : x)) }), 400, /coment/],
    [envio(undefined, { itens: envio().itens.map((x, i) => (i === 0 ? Object.assign({}, x, { foto: Buffer.from('não é foto').toString('base64') }) : x)) }), 415, /JPG ou PNG/],
    [envio(undefined, { itens: envio().itens.map((x, i) => (i === 0 ? Object.assign({}, x, { foto: Buffer.concat([JPEG, Buffer.alloc(3 * 1024 * 1024)]).toString('base64') }) : x)) }), 413, /3 MB/],
    [envio(undefined, { itens: envio().itens.map((x, i) => (i === 1 ? Object.assign({}, x, { resp: 'talvez' }) : x)) }), 400, /abra o checklist de novo/],
    [envio(undefined, { km: '' }), 400, /km/],
    [envio(undefined, { km: -5 }), 400, /km/],
    [envio(undefined, { lat: '' }), 400, /localiza/],
    [envio(undefined, { id: 'qualquer' }), 400, /./],
  ];
  for (const [corpo, status, msg] of casos) {
    const r = erroDe(corpo);
    assert.strictEqual(r.status, status, JSON.stringify(r));
    assert.match(r.erro, msg);
  }
  const munck = erroDe(envio(MODELOS), MODELOS);
  assert.strictEqual(munck.status, 400, 'munck sem horímetro');
  assert.match(munck.erro, /horímetro/);
  assert.strictEqual(erroDe(envio(MODELOS, { horimetro: 1520.5 }), MODELOS).horimetro, 1520.5);
  assert.strictEqual(erroDe(envio(undefined, { itens: [...envio().itens, { modelo: 'caminhao', id: 'nao-existe', resp: 'ok' }] })).itens.length, MODELOS[0].itens.length, 'item que não é do modelo fica de fora');
});

// ---------- servidor: o app do ponto manda, o DECONTO guarda ----------
// o node --test pode rodar este arquivo junto do servidor.test.js: quatro portas depois da dele
const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 4;
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-checklist-'));
const DADOS = path.join(tmp, 'data'), PUBLICO = path.join(tmp, 'publico');
fs.mkdirSync(PUBLICO, { recursive: true });
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle de Operação'], ['rh.html', 'RH']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);
let proc = null, cookie = '';
before(() => new Promise((ok, falha) => {
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: 'senhaTeste1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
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
// o admin (cookie do painel) e o celular (só o cookie que vier)
const pedir = (rota, opc = {}) => fetch(BASE + rota, Object.assign({ redirect: 'manual' }, opc, { headers: Object.assign({ cookie }, opc.headers || {}) }));
const json = (metodo, rota, corpo, ck = cookie) => fetch(BASE + rota, { method: metodo, redirect: 'manual', headers: { 'Content-Type': 'application/json', cookie: ck }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
async function gravar(metodo, rota, corpo) { const r = await json(metodo, rota, corpo); assert.strictEqual(r.status, 200, metodo + ' ' + rota); }
const frota = async () => (await pedir('/frota/api/dados')).json();
const arquivosNoDisco = () => { const p = path.join(DADOS, 'arquivos', 'frota'); return fs.existsSync(p) ? fs.readdirSync(p).length : 0; };
const diaNoFuso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
let ultimoCpf = 60000000000, seqId = 0;
// funcionário do RH já logado no app do ponto, com a senha trocada: devolve o cookie do ponto
async function motorista(fid, nome) {
  const cpf = String(++ultimoCpf);
  await gravar('PUT', '/rh/api/dados/funcionarios/' + fid, { nome, cpf, cargo: 'Motorista', jornadaMin: 528, situacao: 'ativo' });
  const senha = (await (await json('POST', '/rh/api/senha/' + fid, {})).json()).senha;
  const r = await json('POST', '/ponto/entrar', { cpf, senha }, '');
  const ck = r.headers.get('set-cookie').split(';')[0];
  assert.strictEqual((await json('POST', '/ponto/senha', { nova: 'senhaNova1' }, ck)).status, 200);
  return ck;
}
const idNovo = () => 'ck-teste' + String(++seqId).padStart(6, '0');
// o envio com os modelos de agora do caminhão: tudo OK; os itens em "nok" vão com foto e comentário
async function envioDe(camId, nok = [], extra = {}) {
  const cfg = configChecklist((await frota()).config.find(x => x.id === 'checklist'));
  const munck = camId === 'c-mk';
  const itens = cfg.modelos.filter(m => m.id === 'caminhao' || (munck && m.id === 'munck')).flatMap(m => m.itens.map(i => ({ modelo: m.id, id: i.id, resp: nok.includes(i.id) ? 'nok' : 'ok' })));
  for (const x of itens) if (x.resp === 'nok') Object.assign(x, { comentario: 'Problema em ' + x.id, foto: JPEG.toString('base64') });
  return Object.assign({ id: idNovo(), caminhaoId: camId, km: 100500, horimetro: munck ? 1520 : undefined, lat: -26.8766, lon: -52.4036, precisao: 9, itens }, extra);
}
const enviarCk = (ck, corpo) => json('POST', '/ponto/checklist', corpo, ck);
let ckCarlos = '';

test('preparo: caminhões no DECONTO e no Controle, motorista no DECONTO e no RH', async () => {
  await gravar('PUT', '/frota/api/dados/motoristas/m-1', { nome: 'Carlos Checklist', situacao: 'ativo' });
  await gravar('PUT', '/frota/api/dados/motoristas/m-2', { nome: 'Motorista Secreto', situacao: 'ativo' });
  await gravar('PUT', '/frota/api/dados/caminhoes/c-tst', { placa: 'TST1A11', apelido: 'Truck 1', renavam: '12345678901', chassi: '9BWZZZ377VT004251', obs: 'observação secreta', motoristaId: 'm-1', situacao: 'rodando' });
  await gravar('PUT', '/frota/api/dados/caminhoes/c-mk', { placa: 'MCK2B22', apelido: 'Munck 2', motoristaId: 'm-2', situacao: 'rodando' });
  await gravar('PUT', '/frota/api/dados/caminhoes/c-fora', { placa: 'FOR3C33', situacao: 'fora' });
  await gravar('PUT', '/operacao/api/dados/caminhoes/op-mk', { placa: 'MCK-2B22', situacao: 'ativo' });
  ckCarlos = await motorista('f-carlos', 'Carlos Checklist');
});

test('o modelo padrão de Caminhão e de Munck está no DECONTO e, editado, vale para o motorista', async () => {
  const doc = (await frota()).config.find(x => x.id === 'checklist');
  assert.ok(doc, 'o padrão vem nos dados');
  assert.deepStrictEqual(doc.modelos.map(m => m.id), ['caminhao', 'munck']);
  assert.ok(!fs.readFileSync(path.join(DADOS, 'frota.json'), 'utf8').includes('"checklist"'), 'o padrão não é gravado sozinho');
  const editado = JSON.parse(JSON.stringify(doc));
  editado.modelos[0].itens.push({ id: 'tacografo', texto: 'Tacógrafo aferido' });
  await gravar('PUT', '/frota/api/dados/config/checklist', editado);
  const tela = await (await json('GET', '/ponto/checklist', undefined, ckCarlos)).text();
  assert.match(tela, /Tacógrafo aferido/);
  assert.match(tela, /Patolas/);
});

test('o motorista logado envia o checklist com Não OK, foto e comentário: grava em nome dele, com a hora do servidor, e abre a pendência', async () => {
  const antes = arquivosNoDisco();
  const corpo = await envioDe('c-tst', ['freios'], { funcionarioId: 'f-outro', motorista: 'Fulano', motoristaId: 'm-2', data: '2000-01-01', hora: '00:00', em: '2000-01-01T00:00:00Z', origem: 'rh', placa: 'XXX0000' });
  const r = await enviarCk(ckCarlos, corpo);
  assert.strictEqual(r.status, 200, await r.clone().text());
  const resp = await r.json();
  assert.deepStrictEqual(Object.keys(resp).sort(), ['data', 'hora', 'id', 'ok', 'pendencias', 'placa']);
  assert.deepStrictEqual([resp.id, resp.placa, resp.data, resp.pendencias], [corpo.id, 'TST1A11', diaNoFuso(), 1]);
  const d = await frota();
  const ck = d.checklists.find(x => x.id === corpo.id);
  assert.deepStrictEqual([ck.caminhaoId, ck.placa, ck.funcionarioId, ck.motorista, ck.motoristaId, ck.data, ck.origem], ['c-tst', 'TST1A11', 'f-carlos', 'Carlos Checklist', 'm-1', diaNoFuso(), 'celular']);
  assert.ok(Math.abs(Date.parse(ck.em) - Date.now()) < 60000, 'a hora é a do servidor');
  assert.deepStrictEqual([ck.lat, ck.lon, ck.precisao, ck.km, ck.horimetro], [-26.8766, -52.4036, 9, 100500, null]);
  assert.deepStrictEqual(ck.modelos, ['caminhao']);
  const freios = ck.itens.find(i => i.id === 'freios');
  assert.deepStrictEqual([freios.resp, freios.comentario, freios.foto.tipo], ['nok', 'Problema em freios', 'image/jpeg']);
  assert.ok(ck.itens.some(i => i.id === 'tacografo' && i.resp === 'ok'), 'o item que o dono acrescentou');
  const ps = d.pendencias.filter(p => p.checklistId === corpo.id);
  assert.strictEqual(ps.length, 1);
  assert.deepStrictEqual([ps[0].caminhaoId, ps[0].placa, ps[0].itemId, ps[0].comentario, ps[0].motorista, ps[0].funcionarioId, ps[0].data, ps[0].foto.id], ['c-tst', 'TST1A11', 'freios', 'Problema em freios', 'Carlos Checklist', 'f-carlos', diaNoFuso(), freios.foto.id]);
  assert.match(ps[0].item, /Freios/);
  assert.ok(!ps[0].resolvida);
  const foto = await pedir('/frota/api/arquivos/' + ps[0].foto.id);
  assert.strictEqual(foto.status, 200);
  assert.strictEqual(foto.headers.get('content-type'), 'image/jpeg');
  assert.ok(Buffer.from(await foto.arrayBuffer()).equals(JPEG));
  assert.strictEqual(arquivosNoDisco(), antes + 2, 'a foto e o nome dela');
  // a resposta não chegou e o celular manda de novo: o mesmo comprovante, nada repetido
  const de2 = await enviarCk(ckCarlos, corpo);
  assert.strictEqual(de2.status, 200);
  assert.deepStrictEqual(await de2.json(), resp);
  const d2 = await frota();
  assert.strictEqual(d2.checklists.filter(x => x.id === corpo.id).length, 1);
  assert.strictEqual(d2.pendencias.length, d.pendencias.length);
  assert.strictEqual(arquivosNoDisco(), antes + 2);
  // o mesmo id por outro funcionário não vale
  const outro = await motorista('f-outro', 'Outro Funcionário Secreto');
  assert.strictEqual((await enviarCk(outro, corpo)).status, 409);
});

test('Não OK sem foto (ou sem comentário) é recusado e nada é gravado', async () => {
  const antes = await frota(), arqs = arquivosNoDisco();
  const sem = await envioDe('c-tst', ['luzes', 'pneus']);
  delete sem.itens.find(i => i.id === 'pneus').foto;
  const r = await enviarCk(ckCarlos, sem);
  assert.strictEqual(r.status, 400);
  assert.match((await r.json()).erro, /foto/);
  const semCom = await envioDe('c-tst', ['luzes']);
  semCom.itens.find(i => i.id === 'luzes').comentario = '';
  assert.strictEqual((await enviarCk(ckCarlos, semCom)).status, 400);
  const depois = await frota();
  assert.strictEqual(depois.checklists.length, antes.checklists.length);
  assert.strictEqual(depois.pendencias.length, antes.pendencias.length);
  assert.strictEqual(arquivosNoDisco(), arqs, 'nenhuma foto ficou no disco');
});

test('caminhão munck (a placa está no Controle) usa os dois modelos e pede o horímetro', async () => {
  const sem = await envioDe('c-mk', [], { horimetro: '' });
  const r = await enviarCk(ckCarlos, sem);
  assert.strictEqual(r.status, 400);
  assert.match((await r.json()).erro, /horímetro/);
  const ok = await envioDe('c-mk', ['cabo']);
  assert.strictEqual((await enviarCk(ckCarlos, ok)).status, 200);
  const ck = (await frota()).checklists.find(x => x.id === ok.id);
  assert.deepStrictEqual(ck.modelos, ['caminhao', 'munck']);
  assert.strictEqual(ck.horimetro, 1520);
  assert.strictEqual((await enviarCk(ckCarlos, await envioDe('c-fora'))).status, 404, 'caminhão fora da frota');
  assert.strictEqual((await enviarCk(ckCarlos, await envioDe('nao-existe'))).status, 404);
});

test('a sessão do ponto só lê os caminhões ativos e os modelos, e não abre mais nada', async () => {
  const tela = await (await json('GET', '/ponto/checklist', undefined, ckCarlos)).text();
  assert.match(tela, /TST1A11/);
  assert.match(tela, /MCK2B22 · Munck 2/);
  for (const x of ['12345678901', '9BWZZZ', 'observação secreta', 'FOR3C33', 'Motorista Secreto', 'Outro Funcionário Secreto', 'op-mk', 'Problema em freios']) assert.ok(!tela.includes(x), 'a página não traz ' + x);
  for (const [metodo, rota] of [['GET', '/frota/api/dados'], ['POST', '/frota/api/pendencias/x/resolver'], ['GET', '/operacao/api/dados'], ['GET', '/rh/api/dados'], ['PUT', '/frota/api/dados/config/checklist'], ['GET', '/frota/api/eventos']]) {
    const r = await json(metodo, rota, metodo === 'GET' ? undefined : {}, ckCarlos);
    assert.strictEqual(r.status, 401, metodo + ' ' + rota);
  }
  const foto = (await frota()).pendencias[0].foto.id;
  assert.strictEqual((await json('GET', '/frota/api/arquivos/' + foto, undefined, ckCarlos)).status, 401, 'nem a foto');
  // o cookie do painel não manda checklist; sem login, a tela vai para a entrada do app
  assert.strictEqual((await enviarCk(cookie, await envioDe('c-tst'))).status, 401);
  assert.strictEqual((await enviarCk('', await envioDe('c-tst'))).status, 401);
  const semLogin = await json('GET', '/ponto/checklist', undefined, '');
  assert.strictEqual(semLogin.status, 302);
  assert.strictEqual(semLogin.headers.get('location'), '/ponto/');
  const form = await fetch(BASE + '/ponto/checklist', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: ckCarlos }, body: 'caminhaoId=c-tst' });
  assert.strictEqual(form.status, 415);
  // quem ainda tem de trocar a senha não faz checklist
  const cpf = String(++ultimoCpf);
  await gravar('PUT', '/rh/api/dados/funcionarios/f-novo', { nome: 'Novo', cpf, situacao: 'ativo' });
  const senha = (await (await json('POST', '/rh/api/senha/f-novo', {})).json()).senha;
  const ckNovo = (await json('POST', '/ponto/entrar', { cpf, senha }, '')).headers.get('set-cookie').split(';')[0];
  assert.strictEqual((await json('GET', '/ponto/checklist', undefined, ckNovo)).status, 302);
  assert.strictEqual((await enviarCk(ckNovo, await envioDe('c-tst'))).status, 403);
});

test('checklists e pendências só o servidor grava (403 pela API de dados e pelo lote)', async () => {
  for (const col of ['checklists', 'pendencias']) {
    assert.strictEqual((await json('PUT', `/frota/api/dados/${col}/x1`, { a: 1 })).status, 403, 'PUT ' + col);
    assert.strictEqual((await json('DELETE', `/frota/api/dados/${col}/x1`)).status, 403, 'DELETE ' + col);
    assert.strictEqual((await json('POST', '/frota/api/lote', { ops: [{ tipo: 'set', col: 'motoristas', obj: { id: 'm-lote' } }, { tipo: 'set', col, obj: { id: 'x1' } }] })).status, 403, 'lote ' + col);
  }
});

test('pendência resolvida no DECONTO: com observação, quem e quando; sem observação ou de novo, não', async () => {
  const p = (await frota()).pendencias.find(x => !x.resolvida);
  const rota = `/frota/api/pendencias/${p.id}/resolver`;
  assert.strictEqual((await json('POST', rota, { obs: '  ' })).status, 400);
  const r = await json('POST', rota, { obs: 'Regulado na oficina do pátio', por: 'outro', em: '2000-01-01' });
  assert.strictEqual(r.status, 200);
  const res = (await r.json()).pendencia.resolvida;
  assert.deepStrictEqual([res.obs, res.por], ['Regulado na oficina do pátio', 'admin']);
  assert.ok(Math.abs(Date.parse(res.em) - Date.now()) < 60000);
  const gravada = (await frota()).pendencias.find(x => x.id === p.id);
  assert.deepStrictEqual(gravada.resolvida, res);
  assert.strictEqual(gravada.comentario, p.comentario, 'o que o motorista mandou não muda');
  assert.strictEqual((await json('POST', rota, { obs: 'de novo' })).status, 409);
  assert.strictEqual((await json('POST', '/frota/api/pendencias/pd-nao-existe/resolver', { obs: 'x' })).status, 404);
});

test('no máximo 10 checklists por funcionário por dia', async () => {
  const ck = await motorista('f-lim', 'Limite Teste');
  for (let i = 0; i < 10; i++) assert.strictEqual((await enviarCk(ck, await envioDe('c-tst'))).status, 200, 'envio ' + (i + 1));
  const r = await enviarCk(ck, await envioDe('c-tst'));
  assert.strictEqual(r.status, 429);
  assert.match((await r.json()).erro, /escritório/);
  // quem não é motorista no DECONTO (ajudante) envia com o nome dele e sem ligação
  const meus = (await frota()).checklists.filter(x => x.funcionarioId === 'f-lim');
  assert.ok(meus.length === 10 && meus.every(x => x.motoristaId === '' && x.motorista === 'Limite Teste'));
});

test('o aviso de privacidade do app fala do checklist, e a tela do checklist diz que o local vai junto (LGPD)', async () => {
  const app = await (await json('GET', '/ponto/', undefined, ckCarlos)).text();
  const aviso = app.slice(app.indexOf('id="aviso"'), app.indexOf('id="entendi"'));
  assert.match(aviso, /checklist do caminhão/);
  assert.match(aviso, /local/);
  assert.doesNotMatch(aviso, /Nada é enviado fora do registro/, 'o texto antigo ficou falso');
  assert.match(await (await json('GET', '/ponto/checklist', undefined, ckCarlos)).text(), /o celular manda também o local/);
});
