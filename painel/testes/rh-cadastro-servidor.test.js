'use strict';
/* Testes do servidor para o salário e o PIS do cadastro do RH: os dois ficam só no RH. Não vão para o app
   do ponto (telas e respostas), nem para o que o app grava no DECONTO e no Financeiro, nem para quem não
   abre o RH, nem para o portal do cliente, nem para os avisos ao vivo dos outros sistemas.
   Rodar: node --test painel/testes/rh-cadastro-servidor.test.js
   Servidor num processo filho, com pastas temporárias. Nomes, CPF, PIS e salário inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { configChecklist } = require('../servidor/checklist');

const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 105; // porta só deste arquivo
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-rh-cadastro-'));
const PUBLICO = path.join(tmp, 'publico');
fs.mkdirSync(PUBLICO, { recursive: true });
for (const arq of ['frota', 'operacao', 'rh', 'financeiro', 'estoque', 'relatorios', 'historico']) fs.writeFileSync(path.join(PUBLICO, arq + '.html'), `<title>${arq}</title>\n<p>pagina ${arq}</p>`);
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(200, 7), Buffer.from([0xFF, 0xD9])]);
const LOCAL = { lat: -26.8766, lon: -52.4036, precisao: 12 };
const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// o que não pode sair do RH: os dois campos e os valores, escritos de qualquer jeito
const FUNC = { nome: 'Sergio Sigilo', cpf: '70000000105', cargo: 'Motorista', jornadaMin: 528, situacao: 'ativo', controlaJornada: true, salario: 4321.09, pis: '12034567899' };
const SEGREDOS = [/"salario"/i, /"pis"/i, /4321[.,]09/, /4\.321,09/, /12034567899/, /120\.34567\.89-9/];
const semSegredo = (txt, onde) => { for (const s of SEGREDOS) assert.doesNotMatch(txt, s, onde); };

let proc = null;
const ck = {}; // admin, fred (sem o RH), ponto (o celular do funcionário), cliente (o portal)
before(() => new Promise((ok, falha) => {
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: 'senhaTeste1', PASTA_DADOS: path.join(tmp, 'data'), PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga'), PONTO_INTERVALO_S: '0' }), stdio: ['ignore', 'pipe', 'pipe'] });
  let saida = '';
  proc.stdout.on('data', c => { saida += c; if (saida.includes('Painel Deconto em')) ok(); });
  proc.stderr.on('data', c => { saida += c; });
  proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
  setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 8000);
}));
after(async () => {
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
});
const json = (metodo, rota, corpo, cookie = ck.admin) => fetch(BASE + rota, { method: metodo, redirect: 'manual', headers: { 'Content-Type': 'application/json', cookie: cookie || '' }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
const cookieDe = r => r.headers.get('set-cookie').split(';')[0];
async function certo(r, onde) { const txt = await r.text(); assert.strictEqual(r.status, 200, onde + ': ' + txt); return txt; }
const gravar = async (rota, corpo) => certo(await json('PUT', rota, corpo), rota);
// pede com o cookie dado, confere o 200 e que a resposta não traz o salário nem o PIS
async function limpo(metodo, rota, corpo, cookie) {
  const txt = await certo(await json(metodo, rota, corpo, cookie), metodo + ' ' + rota);
  semSegredo(txt, metodo + ' ' + rota);
  return txt;
}
const esperar = ms => new Promise(r => setTimeout(r, ms));
// avisos ao vivo: junta o que chegar até o fim()
async function ouvir(rota, cookie) {
  const ctl = new AbortController();
  const r = await fetch(BASE + rota, { headers: { cookie }, signal: ctl.signal });
  assert.strictEqual(r.status, 200, rota);
  const leitor = r.body.getReader();
  let txt = '';
  const lido = (async () => { try { for (;;) { const { value, done } = await leitor.read(); if (done) break; txt += Buffer.from(value).toString(); } } catch (e) { /* fechado daqui */ } })();
  return { fim: async () => { await esperar(300); ctl.abort(); await lido; return txt; } };
}

test('preparo: o funcionário com salário e PIS no RH, um usuário sem o RH, o caminhão dele, um EPI entregue e um cliente no portal', async () => {
  ck.admin = cookieDe(await json('POST', '/api/entrar', { usuario: 'admin', senha: 'senhaTeste1' }, ''));
  await gravar('/rh/api/dados/funcionarios/f-seg', FUNC);
  const fred = JSON.parse(await certo(await json('POST', '/api/usuarios', { usuario: 'fred', nome: 'Fred Frota', sistemas: ['frota', 'operacao', 'financeiro', 'estoque'] }), 'criar fred'));
  ck.fred = cookieDe(await json('POST', '/api/entrar', { usuario: 'fred', senha: fred.senha }, ''));
  await gravar('/frota/api/dados/motoristas/m-seg', { nome: FUNC.nome, cpf: FUNC.cpf, situacao: 'ativo' });
  await gravar('/frota/api/dados/caminhoes/c-seg', { placa: 'SIG1L05', apelido: 'Truck do teste', motoristaId: 'm-seg', situacao: 'rodando' });
  await gravar('/rh/api/dados/epis/ep-luva', { nome: 'Luva de vaqueta', ca: '12345' });
  await gravar('/rh/api/dados/entregas/en-seg', { funcionarioId: 'f-seg', epiId: 'ep-luva', epi: 'Luva de vaqueta', ca: '12345', quantidade: 1, data: hoje(), motivo: 'primeira' });
  const acesso = JSON.parse(await certo(await json('POST', '/operacao/api/acessos-clientes', { usuario: 'cliente105', cliente: 'Cliente Exemplo' }), 'acesso do cliente'));
  ck.cliente = cookieDe(await json('POST', '/cliente/entrar', { usuario: 'cliente105', senha: acesso.senha }, ''));
  // o celular: entra com o CPF e a senha inicial e troca a senha
  const senha = JSON.parse(await certo(await json('POST', '/rh/api/senha/f-seg', {}), 'senha inicial')).senha;
  const entrou = await json('POST', '/ponto/entrar', { cpf: FUNC.cpf, senha }, '');
  ck.ponto = cookieDe(entrou);
  semSegredo(await certo(entrou, 'entrar no app'), 'POST /ponto/entrar');
  await limpo('POST', '/ponto/senha', { nova: 'senhaNova105' }, ck.ponto);
});

test('o RH (e só ele) lê o salário e o PIS que gravou', async () => {
  const f = JSON.parse(await certo(await json('GET', '/rh/api/dados'), 'dados do RH')).funcionarios.find(x => x.id === 'f-seg');
  assert.deepStrictEqual([f.salario, f.pis], [FUNC.salario, FUNC.pis]);
  // a conta da jornada (a tela Jornada e a nota do motorista nos Relatórios) leva só o id e o nome
  const j = JSON.parse(await limpo('GET', '/rh/api/jornada'));
  assert.deepStrictEqual(Object.keys(j.motoristas.find(m => m.id === 'f-seg')).sort(), ['dias', 'id', 'mes', 'nome']);
});

test('app do ponto: nenhuma tela e nenhuma resposta leva o salário ou o PIS (ponto, jornada, EPI, checklist e despesa)', async () => {
  for (const rota of ['/ponto/', '/ponto/checklist', '/ponto/despesa']) assert.match(await limpo('GET', rota, undefined, ck.ponto), /<html/i, rota);
  const bateu = await fetch(BASE + '/ponto/registrar', { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-Lat': '-26.8', 'X-Lon': '-52.4', cookie: ck.ponto }, body: JPEG });
  const ponto = await certo(bateu, 'registrar');
  semSegredo(ponto, 'POST /ponto/registrar');
  assert.deepStrictEqual([JSON.parse(ponto).tipo, JSON.parse(ponto).nome], ['entrada', FUNC.nome]);
  await limpo('POST', '/ponto/marcar', Object.assign({ situacao: 'direcao' }, LOCAL), ck.ponto);
  await limpo('POST', '/ponto/epi', Object.assign({ entregaId: 'en-seg' }, LOCAL), ck.ponto);
  const modelo = configChecklist(null).modelos.find(m => m.id === 'caminhao');
  const itens = modelo.itens.map((i, n) => Object.assign({ modelo: modelo.id, id: i.id, resp: n ? 'ok' : 'nok' }, n ? {} : { comentario: 'Pneu careca', foto: JPEG.toString('base64') }));
  await limpo('POST', '/ponto/checklist', Object.assign({ id: 'ck-teste000105', caminhaoId: 'c-seg', km: 100500, itens }, LOCAL), ck.ponto);
  await limpo('POST', '/ponto/despesa', Object.assign({ id: 'dp-teste000105', tipo: 'pedagio', valor: 12.5, foto: JPEG.toString('base64'), obs: 'Praça de teste' }, LOCAL), ck.ponto);
  assert.match(await limpo('GET', '/ponto/', undefined, ck.ponto), /Sergio Sigilo/, 'a tela do app, já com a entrada de hoje');
});

test('quem não abre o RH não lê o salário nem o PIS: nem nos dados dos outros sistemas, nem no que o app do ponto gravou neles', async () => {
  const frota = JSON.parse(await limpo('GET', '/frota/api/dados', undefined, ck.fred));
  // o checklist e a pendência que o funcionário mandou estão lá, só com o id e o nome dele
  assert.deepStrictEqual([frota.checklists[0].funcionarioId, frota.checklists[0].motorista, frota.checklists[0].motoristaId, frota.pendencias[0].motorista], ['f-seg', FUNC.nome, 'm-seg', FUNC.nome]);
  const contas = JSON.parse(await limpo('GET', '/financeiro/api/contas', undefined, ck.fred));
  assert.deepStrictEqual([contas.despesas[0].funcionarioId, contas.despesas[0].funcionario], ['f-seg', FUNC.nome]);
  for (const rota of ['/', '/api/eu', '/frota/', '/operacao/api/dados', '/financeiro/api/dados', '/estoque/api/dados', '/estoque/api/saldos']) await limpo('GET', rota, undefined, ck.fred);
  // o RH, o backup geral, os Relatórios e o Histórico (só do admin) ele não abre
  for (const rota of ['/rh/api/dados', '/rh/api/jornada', '/rh/api/backup', '/api/backup-geral', '/historico/api/registros', '/relatorios/api/dados']) {
    const r = await json('GET', rota, undefined, ck.fred);
    assert.strictEqual(r.status, 403, rota);
    semSegredo(await r.text(), rota);
  }
  for (const rota of ['/rh/', '/relatorios/', '/historico/']) assert.strictEqual((await json('GET', rota, undefined, ck.fred)).status, 302, rota);
  for (const rota of ['/rh/api/dados', '/rh/api/jornada', '/rh/api/backup']) assert.strictEqual((await json('GET', rota, undefined, '')).status, 401, rota + ' sem login');
});

test('portal do cliente: os dados dele não levam nada do cadastro do RH', async () => {
  const d = JSON.parse(await limpo('GET', '/cliente/dados', undefined, ck.cliente));
  assert.strictEqual(d.cliente, 'Cliente Exemplo');
  await limpo('GET', '/cliente/', undefined, ck.cliente);
});

test('avisos ao vivo: salvar o funcionário avisa só quem está no RH', async () => {
  const rh = await ouvir('/rh/api/eventos', ck.admin), outros = await Promise.all(['frota', 'operacao', 'financeiro', 'estoque'].map(s => ouvir(`/${s}/api/eventos`, ck.fred)));
  await esperar(200);
  await gravar('/rh/api/dados/funcionarios/f-seg', Object.assign({}, FUNC, { cargo: 'Motorista carreteiro' }));
  assert.match(await rh.fim(), /"pis":"12034567899"/, 'o RH recebe o registro inteiro');
  for (const o of outros) semSegredo(await o.fim(), 'avisos dos outros sistemas');
});
