'use strict';
/* Testes do Portal do cliente (/cliente/). Rodar: node --test painel/testes/portal-servidor.test.js
   Primeiro o filtro (portal.js, sem servidor); depois as rotas, com o servidor num processo filho e
   pastas temporárias. Clientes, placas e nomes são inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { portalDoCliente } = require('../servidor/portal');
const { PRAZO_RECEBER_DIAS } = require('../servidor/financeiro');

const maisDias = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
// o Controle de um mês qualquer: dois clientes, uma obra antiga, observações e motorista que não podem sair
function controle(hoje) {
  return {
    caminhoes: [{ id: 'cam-1', placa: 'TST1A11', apelido: 'Munck Teste', obs: 'CAMINHAO INTERNO' }],
    motoristas: [{ id: 'mot-1', nome: 'Motorista Secreto', telefone: '49999990000' }],
    obras: [{ id: 'ob-1', nome: 'Cliente Exemplo' }],
    km: [
      { id: 'k1', cliente: 'Cliente Exemplo', data: '2026-10-01', caminhaoId: 'cam-1', motoristaId: 'mot-1', destinoA: 'Cidade A', destinoB: 'Cidade B', kmInicial: 1000, kmFinal: 1100, horimetroInicial: 10, horimetroFinal: 14.5, valor: 1500, pago: true, recebidoEm: '2026-10-10', obs: 'NOTA INTERNA UM' },
      { id: 'k2', cliente: '  cliente   EXEMPLO ', data: '2026-11-05', caminhaoId: 'cam-1', motoristaId: 'mot-1', destinoA: 'Cidade C', kmInicial: 2000, kmFinal: 2050, valor: '800', pago: false, obs: 'NOTA INTERNA DOIS', usouMunck: true },
      { id: 'k3', obraId: 'ob-1', data: '2026-09-01', caminhaoId: 'cam-x', kmInicial: 5, horas: 2 },
      { id: 'k4', cliente: 'Outra Empresa Teste', data: '2026-11-06', caminhaoId: 'cam-1', valor: 999, obs: 'NOTA DA OUTRA' },
      { id: 'k5', cliente: 'Cliente Exemplo', data: 'ontem', valor: 10 },
      { id: 'k6', cliente: 'Cliente Exemplo Filial', data: '2026-11-07', valor: 20 },
    ],
    agenda: [
      { id: 'a1', cliente: 'Cliente Exemplo', data: maisDias(hoje, 5), hora: '08:00', caminhaoId: 'cam-1', motoristaId: 'mot-1', destinoA: 'Cidade D', servico: 'Içamento', situacao: 'confirmado', obs: 'OBS DA AGENDA' },
      { id: 'a2', cliente: 'Cliente Exemplo', data: maisDias(hoje, -3), situacao: 'agendado' },
      { id: 'a3', cliente: 'Cliente Exemplo', data: maisDias(hoje, 2), situacao: 'cancelado' },
      { id: 'a4', cliente: 'Outra Empresa Teste', data: maisDias(hoje, 1), situacao: 'agendado' },
      { id: 'a5', cliente: 'CLIENTE EXEMPLO', data: maisDias(hoje, -1), dataFim: hoje, situacao: 'agendado' },
      { id: 'a6', cliente: 'Cliente Exemplo', data: hoje, situacao: 'feito' },
    ],
    manutencoes: [{ id: 'm1', caminhaoId: 'cam-1', data: '2026-10-02', valor: 5000, oficina: 'Oficina Teste' }],
    documentos: [], config: [],
  };
}
const CAMPOS_AGENDA = ['data', 'dataFim', 'hora', 'placa', 'destinoA', 'destinoB', 'servico', 'situacao'];
const CAMPOS_OP = ['data', 'placa', 'destinoA', 'destinoB', 'horas', 'km', 'valor', 'situacao', 'recebidoEm', 'vencimento'];
const soCampos = (lista, campos) => lista.every(x => Object.keys(x).every(k => campos.includes(k)));

// ---------- o filtro ----------
test('o cliente vê só o dele (sem diferença de maiúscula, minúscula ou espaço), com a obra antiga pelo nome', () => {
  const hoje = '2026-11-30', r = portalDoCliente(controle(hoje), 'cliente exemplo', hoje);
  assert.strictEqual(r.cliente, 'cliente exemplo');
  assert.strictEqual(r.hoje, hoje);
  assert.deepStrictEqual(r.operacoes.map(o => o.data), ['2026-11-05', '2026-10-01', '2026-09-01'], 'mais nova primeiro; sem a outra empresa, a filial e a data inválida');
  assert.deepStrictEqual(r.agenda.map(a => a.data), [maisDias(hoje, -1), maisDias(hoje, 5)], 'de hoje em diante, sem o cancelado e o feito');
});

test('operação: data, placa, de onde para onde, horas, km, valor e a situação (pago ou a pagar em 30 dias)', () => {
  const hoje = '2026-11-30', r = portalDoCliente(controle(hoje), 'Cliente Exemplo', hoje);
  assert.strictEqual(PRAZO_RECEBER_DIAS, 30);
  assert.deepStrictEqual(r.operacoes, [
    { data: '2026-11-05', placa: 'TST1A11', destinoA: 'Cidade C', destinoB: '', horas: 0, km: 50, valor: 800, situacao: 'aberto', vencimento: maisDias('2026-11-05', PRAZO_RECEBER_DIAS) },
    { data: '2026-10-01', placa: 'TST1A11', destinoA: 'Cidade A', destinoB: 'Cidade B', horas: 4.5, km: 100, valor: 1500, situacao: 'pago', recebidoEm: '2026-10-10' },
    { data: '2026-09-01', placa: '', destinoA: '', destinoB: '', horas: 2, km: 0, valor: null },
  ]);
  assert.deepStrictEqual(r.agenda[1], { data: maisDias(hoje, 5), hora: '08:00', placa: 'TST1A11', destinoA: 'Cidade D', destinoB: '', servico: 'Içamento', situacao: 'confirmado' });
  assert.deepStrictEqual(r.agenda[0], { data: maisDias(hoje, -1), dataFim: hoje, hora: '', placa: '', destinoA: '', destinoB: '', servico: '', situacao: 'agendado' });
});

test('nunca sai observação, motorista, custo, id nem outro cliente; nome vazio não vê nada', () => {
  const hoje = '2026-11-30', r = portalDoCliente(controle(hoje), 'Cliente Exemplo', hoje), txt = JSON.stringify(r);
  for (const proibido of ['NOTA', 'OBS DA AGENDA', 'Motorista', 'mot-1', 'Outra Empresa', 'Filial', 'Oficina', '5000', 'CAMINHAO INTERNO', 'Munck Teste', 'k1', 'a1', 'usouMunck']) assert.ok(!txt.includes(proibido), proibido);
  assert.ok(soCampos(r.agenda, CAMPOS_AGENDA) && soCampos(r.operacoes, CAMPOS_OP), txt);
  for (const nome of ['', '   ', null, undefined]) assert.deepStrictEqual([portalDoCliente(controle(hoje), nome, hoje).operacoes, portalDoCliente(controle(hoje), nome, hoje).agenda], [[], []]);
  assert.deepStrictEqual(portalDoCliente(undefined, 'Cliente Exemplo', hoje), { cliente: 'Cliente Exemplo', hoje, agenda: [], operacoes: [] });
});

// ---------- servidor ----------
const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 12;
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-portal-'));
const DADOS = path.join(tmp, 'data'), PUBLICO = path.join(tmp, 'publico');
fs.mkdirSync(DADOS, { recursive: true });
fs.mkdirSync(PUBLICO, { recursive: true });
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle de Operação'], ['rh.html', 'RH']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);
const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
{
  const c = controle(hoje()), porId = l => Object.fromEntries(l.map(x => [x.id, x]));
  fs.writeFileSync(path.join(DADOS, 'operacao.json'), JSON.stringify(Object.fromEntries(Object.entries(c).map(([col, l]) => [col, porId(l)]))));
  const usuario = (u, senha, admin) => { const sal = crypto.randomBytes(16).toString('hex'); return { usuario: u, nome: u, admin, sal, hash: crypto.scryptSync(senha, sal, 32).toString('hex') }; };
  fs.writeFileSync(path.join(DADOS, 'usuarios.json'), JSON.stringify([usuario('admin', 'senhaAdmin1', true), usuario('joao', 'senhaJoao1', false)]));
}
let proc = null;
const painel = {};
before(() => new Promise((ok, falha) => {
  const env = Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') });
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let saida = '', pronto = false;
  proc.stdout.on('data', async c => {
    saida += c;
    if (!saida.includes('Painel Deconto em') || pronto) return;
    pronto = true;
    for (const [u, senha] of [['admin', 'senhaAdmin1'], ['joao', 'senhaJoao1']]) {
      const r = await fetch(BASE + '/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: u, senha }) });
      painel[u] = r.headers.get('set-cookie').split(';')[0];
    }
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
const ACESSOS = '/operacao/api/acessos-clientes';
// cria o acesso pelo admin e devolve a senha gerada
async function criar(usuario, cliente) {
  const r = await pedir('POST', ACESSOS, { usuario, cliente }, painel.admin);
  assert.strictEqual(r.status, 200, usuario);
  const d = await r.json();
  assert.match(d.senha, /^[a-z2-9]{8}$/);
  return d.senha;
}
let ip = 0; // cada entrada de outro endereço: o limite de senhas erradas é por endereço
const entrar = (usuario, senha, end = '10.0.0.' + (++ip)) => pedir('POST', '/cliente/entrar', { usuario, senha }, '', { 'X-Real-IP': end });
async function sessao(usuario, senha) {
  const r = await entrar(usuario, senha);
  assert.strictEqual(r.status, 200, 'entrou ' + usuario);
  return r.headers.get('set-cookie').split(';')[0];
}
const dados = c => pedir('GET', '/cliente/dados', undefined, c);
const senhas = {};

test('sem a sessão do cliente, /cliente/dados dá 401 (nem com o cookie do painel do admin)', async () => {
  assert.strictEqual((await dados('')).status, 401);
  assert.strictEqual((await dados(painel.admin)).status, 401);
  assert.strictEqual((await dados('cliente=' + 'x'.repeat(43))).status, 401);
});

test('a página /cliente/ abre sem login; /cliente manda para /cliente/', async () => {
  const r = await pedir('GET', '/cliente/');
  assert.strictEqual(r.status, 200);
  assert.match(await r.text(), /Portal do cliente/);
  const r2 = await pedir('GET', '/cliente');
  assert.strictEqual(r2.status, 301);
  assert.strictEqual(r2.headers.get('location'), '/cliente/');
});

test('acessos dos clientes: sem login 401; quem não é admin recebe 403 em tudo', async () => {
  assert.strictEqual((await pedir('GET', ACESSOS)).status, 401);
  assert.strictEqual((await pedir('GET', ACESSOS, undefined, painel.joao)).status, 403);
  assert.strictEqual((await pedir('POST', ACESSOS, { usuario: 'joaocli', cliente: 'Cliente Exemplo' }, painel.joao)).status, 403);
  assert.strictEqual((await pedir('POST', ACESSOS + '/qualquer', { ativo: false }, painel.joao)).status, 403);
  assert.strictEqual((await pedir('POST', ACESSOS + '/qualquer/senha', {}, painel.joao)).status, 403);
  assert.ok(!fs.existsSync(path.join(DADOS, 'cliente-acessos.json')), 'nada foi gravado');
});

test('admin cria o acesso: a senha sai uma vez; a lista e o disco não têm a senha; usuário repetido ou inválido não entra', async () => {
  senhas.exemplo = await criar('exemplo', '  Cliente   Exemplo ');
  senhas.outra = await criar('outra', 'Outra Empresa Teste');
  const lista = await (await pedir('GET', ACESSOS, undefined, painel.admin)).json();
  assert.deepStrictEqual(lista.map(a => [a.usuario, a.cliente, a.ativo]), [['exemplo', 'Cliente Exemplo', true], ['outra', 'Outra Empresa Teste', true]]);
  assert.ok(lista.every(a => !('hash' in a) && !('sal' in a) && !('senha' in a)));
  const disco = fs.readFileSync(path.join(DADOS, 'cliente-acessos.json'), 'utf8');
  assert.ok(!disco.includes(senhas.exemplo) && !disco.includes(senhas.outra), 'o disco guarda só o scrypt');
  assert.ok(JSON.parse(disco).exemplo.hash);
  assert.strictEqual((await pedir('POST', ACESSOS, { usuario: 'Exemplo', cliente: 'Outro' }, painel.admin)).status, 409);
  for (const corpo of [{ usuario: 'a', cliente: 'X' }, { usuario: '__proto__', cliente: 'X' }, { usuario: 'com espaco', cliente: 'X' }, { usuario: 'semcliente', cliente: '   ' }, {}]) {
    assert.strictEqual((await pedir('POST', ACESSOS, corpo, painel.admin)).status, 400, JSON.stringify(corpo));
  }
  assert.strictEqual((await pedir('POST', ACESSOS + '/naoexiste/senha', {}, painel.admin)).status, 404);
  assert.strictEqual((await pedir('POST', ACESSOS + '/constructor', { ativo: false }, painel.admin)).status, 404);
});

test('cliente entra: cookie "cliente" só em /cliente e HttpOnly; vê só o dele, sem campo interno', async () => {
  const r = await entrar('exemplo', senhas.exemplo);
  assert.strictEqual(r.status, 200);
  const sc = r.headers.get('set-cookie');
  assert.match(sc, /^cliente=[\w-]{43};/);
  assert.match(sc, /Path=\/cliente;/);
  assert.match(sc, /HttpOnly/);
  const d = await (await dados(sc.split(';')[0])).json();
  assert.strictEqual(d.cliente, 'Cliente Exemplo');
  assert.deepStrictEqual(d.operacoes.map(o => o.data), ['2026-11-05', '2026-10-01', '2026-09-01']);
  assert.deepStrictEqual(d.agenda.map(a => a.situacao), ['agendado', 'confirmado']);
  const txt = JSON.stringify(d);
  for (const proibido of ['NOTA', 'OBS DA AGENDA', 'Motorista', 'mot-1', 'Outra Empresa', 'Oficina', 'hash', 'sal']) assert.ok(!txt.includes(proibido), proibido);
  assert.ok(soCampos(d.agenda, CAMPOS_AGENDA) && soCampos(d.operacoes, CAMPOS_OP));
});

test('o cliente B não vê o A; o cookie do cliente não abre o painel nem os outros sistemas', async () => {
  const c = await sessao('outra', senhas.outra);
  const d = await (await dados(c)).json();
  assert.strictEqual(d.cliente, 'Outra Empresa Teste');
  assert.deepStrictEqual(d.operacoes.map(o => [o.data, o.valor]), [['2026-11-06', 999]]);
  assert.deepStrictEqual(d.agenda.length, 1);
  assert.ok(!JSON.stringify(d).includes('Cliente Exemplo') && !JSON.stringify(d).includes('Cidade'));
  assert.strictEqual((await pedir('GET', '/operacao/api/dados', undefined, c)).status, 401);
  assert.strictEqual((await pedir('GET', ACESSOS, undefined, c)).status, 401);
  assert.strictEqual((await pedir('GET', '/', undefined, c)).status, 302);
});

test('senha errada: 8 por endereço a cada 15 minutos; a 9ª dá 429 mesmo com a senha certa; outro endereço entra', async () => {
  const end = '10.1.1.1';
  for (let i = 0; i < 8; i++) assert.strictEqual((await entrar('exemplo', 'errada' + i, end)).status, 401, 'tentativa ' + (i + 1));
  const r = await entrar('exemplo', senhas.exemplo, end);
  assert.strictEqual(r.status, 429);
  assert.match((await r.json()).erro, /15 minutos/);
  assert.strictEqual((await entrar('naoexiste', 'x', end)).status, 429);
  assert.strictEqual((await entrar('exemplo', senhas.exemplo, '10.1.1.2')).status, 200);
});

test('acesso desligado: a sessão aberta cai na hora e não entra mais; ligado de novo, entra', async () => {
  const c = await sessao('outra', senhas.outra);
  const r = await pedir('POST', ACESSOS + '/outra', { ativo: false }, painel.admin);
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual((await r.json()).acessos.find(a => a.usuario === 'outra').ativo, false);
  assert.strictEqual((await dados(c)).status, 401);
  const r2 = await entrar('outra', senhas.outra);
  assert.strictEqual(r2.status, 403);
  assert.match((await r2.json()).erro, /desligado/);
  assert.strictEqual((await pedir('POST', ACESSOS + '/outra', { ativo: 'nao' }, painel.admin)).status, 400);
  assert.strictEqual((await pedir('POST', ACESSOS + '/outra', { ativo: true }, painel.admin)).status, 200);
  assert.strictEqual((await dados(await sessao('outra', senhas.outra))).status, 200);
});

test('senha nova: a antiga não entra mais e as sessões abertas caem', async () => {
  const c = await sessao('exemplo', senhas.exemplo);
  const r = await pedir('POST', ACESSOS + '/exemplo/senha', {}, painel.admin);
  assert.strictEqual(r.status, 200);
  const nova = (await r.json()).senha;
  assert.notStrictEqual(nova, senhas.exemplo);
  assert.strictEqual((await dados(c)).status, 401);
  assert.strictEqual((await entrar('exemplo', senhas.exemplo)).status, 401);
  senhas.exemplo = nova;
  assert.strictEqual((await dados(await sessao('exemplo', nova))).status, 200);
});

test('sair apaga a sessão; entrar só aceita JSON; rota que não existe dá 404', async () => {
  const c = await sessao('exemplo', senhas.exemplo);
  const r = await pedir('POST', '/cliente/sair', {}, c);
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /^cliente=;.*Max-Age=0/);
  assert.strictEqual((await dados(c)).status, 401);
  const f = await fetch(BASE + '/cliente/entrar', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'usuario=exemplo&senha=' + senhas.exemplo });
  assert.strictEqual(f.status, 415);
  assert.strictEqual((await pedir('GET', '/cliente/outra-coisa')).status, 404);
});
