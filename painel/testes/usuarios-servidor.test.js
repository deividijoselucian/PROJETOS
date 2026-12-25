'use strict';
/* Testes do servidor de Usuários e permissões: só o admin mexe nos usuários; cada um abre só os sistemas
   da sua lista (quem não tem a lista abre todos, como hoje); desligar ou gerar senha nova derruba as
   sessões; o último admin não deixa de ser admin nem é desligado.
   Rodar: node --test painel/testes/usuarios-servidor.test.js
   Servidor num processo filho, com pastas temporárias. Usuários e nomes inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 38;
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-usuarios-'));
const DADOS = path.join(tmp, 'data'), PUBLICO = path.join(tmp, 'publico');
fs.mkdirSync(DADOS, { recursive: true });
fs.mkdirSync(PUBLICO, { recursive: true });
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle'], ['rh.html', 'RH'], ['financeiro.html', 'Financeiro'], ['estoque.html', 'Estoque'], ['relatorios.html', 'Relatórios']]) {
  fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<span id="quem"><a href="/" title="Voltar ao Painel Deconto">← Painel<span class="longo">&nbsp;Deconto</span></a></span>\n<p>pagina ${arq}</p>`);
}
{
  const usuario = (u, senha, extra) => { const sal = crypto.randomBytes(16).toString('hex'); return Object.assign({ usuario: u, nome: 'Pessoa ' + u, sal, hash: crypto.scryptSync(senha, sal, 32).toString('hex') }, extra); };
  // o admin e o joao como os de hoje (sem "sistemas" nem "ativo"); a maria só com o DECONTO; o velho ainda com o Painel do dono, que saiu
  fs.writeFileSync(path.join(DADOS, 'usuarios.json'), JSON.stringify([usuario('admin', 'senhaAdmin1', { admin: true }), usuario('joao', 'senhaJoao1', { admin: false }), usuario('maria', 'senhaMaria1', { admin: false, sistemas: ['frota'] }), usuario('velho', 'senhaVelho1', { admin: false, sistemas: ['frota', 'dono'] })]));
}
const TODOS = ['frota', 'operacao', 'rh', 'financeiro', 'estoque']; // os prontos que não são só do admin
// os só do admin, na ordem de sistemas.js (relatorios, historico...)
const SISTEMAS = require('../servidor/sistemas');
const SO_ADMIN = SISTEMAS.filter(s => s.pronto && s.soAdmin).map(s => s.id);

let proc = null;
const ck = {};
const pedir = (metodo, rota, corpo, cookie = '', extra = {}) => fetch(BASE + rota, { method: metodo, redirect: 'manual', headers: Object.assign({ 'Content-Type': 'application/json', cookie }, extra), body: corpo === undefined ? undefined : JSON.stringify(corpo) });
async function entrar(usuario, senha) {
  const r = await pedir('POST', '/api/entrar', { usuario, senha });
  return { status: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0], corpo: await r.json().catch(() => ({})) };
}
async function logar(usuario, senha) {
  const e = await entrar(usuario, senha);
  assert.strictEqual(e.status, 200, 'entrou ' + usuario);
  return e.cookie;
}
const esperar = ms => new Promise(r => setTimeout(r, ms));
// avisos ao vivo: terminou(ms) diz se o servidor fechou a conexão nesse tempo
async function ouvir(rota, cookie) {
  const ctl = new AbortController();
  const r = await fetch(BASE + rota, { headers: { cookie }, signal: ctl.signal });
  const leitor = r.body.getReader();
  let fechou = false;
  const lido = (async () => { try { for (;;) { const { done } = await leitor.read(); if (done) { fechou = true; break; } } } catch (e) { /* fechado daqui */ } })();
  return { status: r.status, terminou: ms => Promise.race([lido.then(() => fechou), esperar(ms).then(() => false)]), fim: async () => { ctl.abort(); await lido; } };
}
const lista = async () => { const r = await pedir('GET', '/api/usuarios', undefined, ck.admin); assert.strictEqual(r.status, 200); return r.json(); };
const doUsuario = async usuario => (await lista()).find(x => x.usuario === usuario);
const mudar = (usuario, corpo, cookie = ck.admin) => pedir('POST', '/api/usuarios/' + encodeURIComponent(usuario), corpo, cookie);
async function criar(usuario, extra = {}) {
  const r = await pedir('POST', '/api/usuarios', Object.assign({ usuario, nome: 'Pessoa ' + usuario }, extra), ck.admin);
  assert.strictEqual(r.status, 200, 'criou ' + usuario);
  return r.json();
}

before(() => new Promise((ok, falha) => {
  const env = Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') });
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let saida = '', pronto = false;
  proc.stdout.on('data', async c => {
    saida += c;
    if (!saida.includes('Painel Deconto em') || pronto) return;
    pronto = true;
    try {
      for (const [u, senha] of [['admin', 'senhaAdmin1'], ['joao', 'senhaJoao1'], ['maria', 'senhaMaria1'], ['velho', 'senhaVelho1']]) ck[u] = await logar(u, senha);
      ok();
    } catch (e) { falha(e); }
  });
  proc.stderr.on('data', c => { saida += c; });
  proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
  setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 8000);
}));
after(async () => {
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('quem não é admin não mexe nos usuários (e sem entrar é 401)', async () => {
  for (const [metodo, rota, corpo] of [['GET', '/api/usuarios'], ['POST', '/api/usuarios', { usuario: 'intruso', nome: 'Intruso' }], ['POST', '/api/usuarios/maria', { ativo: false }],
    ['POST', '/api/usuarios/joao', { admin: true }], ['POST', '/api/usuarios/joao', { sistemas: TODOS }], ['POST', '/api/usuarios/admin/senha', {}]]) {
    assert.strictEqual((await pedir(metodo, rota, corpo, ck.joao)).status, 403, 'joao ' + metodo + ' ' + rota);
    assert.strictEqual((await pedir(metodo, rota, corpo, ck.maria)).status, 403, 'maria ' + metodo + ' ' + rota);
    assert.strictEqual((await pedir(metodo, rota, corpo)).status, 401, 'sem entrar ' + metodo + ' ' + rota);
  }
  const l = await lista();
  assert.ok(!l.some(x => x.usuario === 'intruso'), 'não criou');
  assert.deepStrictEqual(l.map(x => [x.usuario, x.admin, x.ativo]), [['admin', true, true], ['joao', false, true], ['maria', false, true], ['velho', false, true]], 'nada mudou');
  assert.ok(l.every(x => !('hash' in x) && !('sal' in x)), 'a lista não leva a senha');
  assert.strictEqual((await entrar('admin', 'senhaAdmin1')).status, 200, 'a senha do admin continua');
});

test('quem não tem a lista de sistemas abre todos, como hoje; os só do admin continuam só do admin', async () => {
  const eu = async c => (await (await pedir('GET', '/api/eu', undefined, c)).json()).sistemas;
  assert.deepStrictEqual(await eu(ck.admin), [...TODOS, ...SO_ADMIN]);
  assert.deepStrictEqual(await eu(ck.joao), TODOS);
  for (const s of TODOS) {
    assert.strictEqual((await pedir('GET', `/${s}/`, undefined, ck.joao)).status, 200, 'joao abre /' + s + '/');
    assert.strictEqual((await pedir('GET', `/${s}/api/dados`, undefined, ck.joao)).status, 200, 'joao lê ' + s);
  }
  assert.strictEqual((await pedir('GET', '/relatorios/api/dados', undefined, ck.joao)).status, 403);
  assert.strictEqual((await pedir('GET', '/relatorios/', undefined, ck.joao)).headers.get('location'), '/');
  const inicial = await (await pedir('GET', '/', undefined, ck.joao)).text();
  for (const s of TODOS) assert.strictEqual(inicial.includes(`href="/${s}/"`), s !== 'operacao', 'cartão ' + s + ' (o Controle é oculto)');
  assert.ok(!inicial.includes('href="/relatorios/"'), 'sem o cartão dos Relatórios');
  assert.ok(!inicial.includes('id="bloco-usuarios"'), 'joao não vê a tela de Usuários');
  assert.ok(!inicial.includes('cartao breve') && !inicial.includes('Em desenvolvimento'), 'os cartões "Em desenvolvimento" são só do admin');
  assert.ok(!inicial.includes('backup'), 'o backup geral é só do admin');
  assert.ok((await (await pedir('GET', '/', undefined, ck.admin)).text()).includes('id="bloco-usuarios"'), 'o admin vê a tela de Usuários');
});

test('sistema fora da lista: 403 na API, nos arquivos, no backup e nos avisos ao vivo; a página volta à inicial', async () => {
  const c = ck.maria;
  assert.deepStrictEqual((await (await pedir('GET', '/api/eu', undefined, c)).json()).sistemas, ['frota']);
  assert.strictEqual((await pedir('GET', '/frota/', undefined, c)).status, 200);
  assert.strictEqual((await pedir('GET', '/frota/api/dados', undefined, c)).status, 200);
  for (const s of ['operacao', 'rh', 'financeiro', 'estoque', 'relatorios']) {
    for (const rota of [`/${s}/`, `/${s}`]) {
      const r = await pedir('GET', rota, undefined, c);
      assert.strictEqual(r.status, 302, rota);
      assert.strictEqual(r.headers.get('location'), '/', rota + ' volta à inicial');
    }
    for (const [metodo, rota, corpo] of [['GET', `/${s}/api/dados`], ['GET', `/${s}/api/backup`], ['GET', `/${s}/api/eventos`], ['GET', `/${s}/api/arquivos/arq-qualquer`],
      ['PUT', `/${s}/api/dados/config/teste`, { id: 'teste', nome: 'Não pode' }], ['DELETE', `/${s}/api/dados/config/teste`], ['POST', `/${s}/api/lote`, { ops: [{ tipo: 'set', col: 'config', obj: { id: 'teste' } }] }]]) {
      const r = await pedir(metodo, rota, corpo, c);
      assert.strictEqual(r.status, 403, metodo + ' ' + rota);
      await r.body?.cancel();
    }
  }
  // envio de arquivo, que não é JSON
  const pdf = await pedir('POST', '/rh/api/arquivos', undefined, c, { 'Content-Type': 'application/pdf' });
  assert.strictEqual(pdf.status, 403);
  for (const [s, rota] of [['estoque', 'saldos'], ['financeiro', 'contas'], ['rh', 'jornada'], ['operacao', 'acessos-clientes']]) assert.strictEqual((await pedir('GET', `/${s}/api/${rota}`, undefined, c)).status, 403, rota);
  // só tem o DECONTO: a inicial manda direto para ele (a inicial de quem tem mais de um setor está no fim)
  const inicial = await pedir('GET', '/', undefined, c);
  assert.strictEqual(inicial.status, 302);
  assert.strictEqual(inicial.headers.get('location'), '/frota/');
  const arqOp = path.join(DADOS, 'operacao.json');
  assert.ok(!fs.existsSync(arqOp) || !fs.readFileSync(arqOp, 'utf8').includes('Não pode'), 'nada foi gravado no Controle');
});

test('quem ainda tem o Painel do dono (que saiu) na lista: entra e abre o resto; sem cartão, página nem API do dono', async () => {
  assert.ok(!SISTEMAS.some(s => s.id === 'dono'), 'o dono saiu de sistemas.js');
  const c = ck.velho;
  assert.deepStrictEqual((await (await pedir('GET', '/api/eu', undefined, c)).json()).sistemas, ['frota']);
  assert.strictEqual((await pedir('GET', '/frota/', undefined, c)).status, 200);
  assert.strictEqual((await pedir('GET', '/frota/api/dados', undefined, c)).status, 200);
  // o dono não conta como setor: só com o DECONTO, a inicial manda direto para ele
  assert.strictEqual((await pedir('GET', '/', undefined, c)).headers.get('location'), '/frota/');
  for (const cookie of [c, ck.admin]) {
    const tela = await (await pedir('GET', '/', undefined, cookie)).text();
    assert.ok(!tela.includes('/dono/') && !tela.includes('Painel do dono'), 'sem o cartão do dono');
    assert.strictEqual((await pedir('GET', '/dono/', undefined, cookie)).status, 404);
    const api = await pedir('GET', '/dono/api/resumo', undefined, cookie);
    assert.strictEqual(api.status, 404);
    assert.ok((await api.json()).erro);
  }
  // o editor de usuários: a lista gravada fica como está até o admin mudar; ao mudar, o id que não existe sai
  assert.deepStrictEqual((await doUsuario('velho')).sistemas, ['frota', 'dono']);
  const r = await mudar('velho', { sistemas: ['frota', 'rh', 'dono'] });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual((await r.json()).usuarios.find(x => x.usuario === 'velho').sistemas, ['frota', 'rh']);
  // com dois setores tem a inicial: só os dois cartões, nenhum cartão vazio no lugar do dono
  const inicial = await (await pedir('GET', '/', undefined, c)).text();
  assert.strictEqual((inicial.match(/class="cartao[ "]/g) || []).length, 2);
  assert.ok(!inicial.includes('dono'));
});

test('o admin cria o usuário: o servidor gera a senha e mostra uma vez; por padrão todos os sistemas que não são só do admin', async () => {
  const d = await criar(' Pedro.Teste ');
  assert.strictEqual(d.usuario, 'pedro.teste');
  assert.match(d.senha, /^[a-hjkmnp-z2-9]{8}$/);
  const p = d.usuarios.find(x => x.usuario === 'pedro.teste');
  assert.deepStrictEqual(p, Object.assign({}, p, { nome: 'Pessoa Pedro.Teste', admin: false, ativo: true, sistemas: TODOS }));
  assert.ok(!('hash' in p) && !('sal' in p));
  const disco = fs.readFileSync(path.join(DADOS, 'usuarios.json'), 'utf8');
  assert.ok(!disco.includes(d.senha), 'a senha não vai para o disco, só o scrypt');
  const c = await logar('pedro.teste', d.senha);
  assert.deepStrictEqual((await (await pedir('GET', '/api/eu', undefined, c)).json()).sistemas, TODOS);
  assert.ok(!(await lista()).find(x => x.usuario === 'pedro.teste').senha, 'a senha não aparece de novo na lista');
  // só os sistemas que existem e não são só do admin
  const s = (await criar('lia', { sistemas: ['operacao', 'relatorios', 'nada', 'operacao'] })).usuarios.find(x => x.usuario === 'lia');
  assert.deepStrictEqual(s.sistemas, ['operacao']);
  // usuário que não dá, repetido, sem nome
  for (const [corpo, status] of [[{ usuario: 'x', nome: 'Um' }, 400], [{ usuario: '__proto__', nome: 'Um' }, 400], [{ usuario: 'com espaço', nome: 'Um' }, 400], [{ usuario: 'PEDRO.TESTE', nome: 'Outro' }, 409], [{ usuario: 'admin', nome: 'Outro' }, 409], [{ usuario: 'sem.nome', nome: '  ' }, 400], [{ usuario: 'lista', nome: 'Um', sistemas: 'frota' }, 400],
    // sem setor nenhum não cria (o formulário começa sem nenhum marcado); o admin abre todos, não precisa
    [{ usuario: 'sem.setor', nome: 'Um', sistemas: [] }, 400], [{ usuario: 'sem.setor', nome: 'Um', sistemas: ['nada'] }, 400]]) {
    const r = await pedir('POST', '/api/usuarios', corpo, ck.admin);
    assert.strictEqual(r.status, status, JSON.stringify(corpo));
    assert.ok((await r.json()).erro);
  }
  assert.strictEqual((await mudar('ninguem', { ativo: false })).status, 404);
  assert.strictEqual((await pedir('POST', '/api/usuarios/ninguem/senha', {}, ck.admin)).status, 404);
  assert.strictEqual((await mudar('lia', { ativo: 'sim' })).status, 400);
  assert.strictEqual((await mudar('lia', {})).status, 400);
});

test('mudar os sistemas vale na hora e fecha os avisos ao vivo; a entrada continua', async () => {
  const d = await criar('ana', { sistemas: ['frota', 'operacao'] });
  const c = await logar('ana', d.senha);
  const sse = await ouvir('/operacao/api/eventos', c);
  try {
    assert.strictEqual(sse.status, 200);
    const r = await mudar('ana', { sistemas: ['frota'] });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual((await r.json()).usuarios.find(x => x.usuario === 'ana').sistemas, ['frota']);
    assert.ok(await sse.terminou(2000), 'a conexão de avisos do Controle fechou');
  } finally { await sse.fim(); }
  assert.strictEqual((await pedir('GET', '/operacao/api/dados', undefined, c)).status, 403);
  assert.strictEqual((await pedir('GET', '/operacao/api/eventos', undefined, c)).status, 403, 'não abre de novo');
  assert.strictEqual((await pedir('GET', '/frota/api/dados', undefined, c)).status, 200, 'a entrada continua');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(DADOS, 'usuarios.json'), 'utf8')).find(x => x.usuario === 'ana').sistemas, ['frota'], 'gravado no usuarios.json');
  // nenhum sistema: só a página inicial
  assert.strictEqual((await mudar('ana', { sistemas: [] })).status, 200);
  assert.strictEqual((await pedir('GET', '/frota/api/dados', undefined, c)).status, 403);
  assert.deepStrictEqual((await (await pedir('GET', '/api/eu', undefined, c)).json()).sistemas, []);
});

test('desligado não entra e perde as sessões abertas; religado entra de novo', async () => {
  const d = await criar('bruno');
  const c1 = await logar('bruno', d.senha), c2 = await logar('bruno', d.senha);
  const sse = await ouvir('/frota/api/eventos', c1);
  try {
    const r = await mudar('bruno', { ativo: false });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await r.json()).usuarios.find(x => x.usuario === 'bruno').ativo, false);
    assert.ok(await sse.terminou(2000), 'a conexão de avisos fechou');
  } finally { await sse.fim(); }
  for (const c of [c1, c2]) {
    assert.strictEqual((await pedir('GET', '/api/eu', undefined, c)).status, 401, 'sessão derrubada');
    assert.strictEqual((await pedir('GET', '/frota/', undefined, c)).headers.get('location'), '/entrar');
  }
  const e = await entrar('bruno', d.senha);
  assert.strictEqual(e.status, 403, 'senha certa, mas desligado');
  assert.match(e.corpo.erro, /desligad/i);
  assert.strictEqual(e.cookie, '', 'sem cookie');
  assert.strictEqual((await entrar('bruno', 'errada123')).status, 401, 'senha errada continua 401');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(DADOS, 'usuarios.json'), 'utf8')).find(x => x.usuario === 'bruno').ativo, false);
  assert.strictEqual((await mudar('bruno', { ativo: true })).status, 200);
  await logar('bruno', d.senha);
});

test('senha nova (gerada pelo admin) derruba as sessões; a senha velha deixa de valer', async () => {
  const d = await criar('carla');
  const c = await logar('carla', d.senha);
  const sse = await ouvir('/frota/api/eventos', c);
  let nova;
  try {
    const r = await pedir('POST', '/api/usuarios/carla/senha', {}, ck.admin);
    assert.strictEqual(r.status, 200);
    nova = await r.json();
    assert.strictEqual(nova.usuario, 'carla');
    assert.match(nova.senha, /^[a-hjkmnp-z2-9]{8}$/);
    assert.notStrictEqual(nova.senha, d.senha);
    assert.ok(await sse.terminou(2000), 'a conexão de avisos fechou');
  } finally { await sse.fim(); }
  assert.strictEqual((await pedir('GET', '/api/eu', undefined, c)).status, 401, 'sessão derrubada');
  assert.strictEqual((await entrar('carla', d.senha)).status, 401, 'a senha velha não vale');
  await logar('carla', nova.senha);
  // o admin gerando a própria senha nova: as outras entradas dele saem, a desta tela fica
  const outra = await logar('admin', 'senhaAdmin1');
  const r = await pedir('POST', '/api/usuarios/admin/senha', {}, ck.admin);
  assert.strictEqual(r.status, 200);
  const senhaAdmin = (await r.json()).senha;
  assert.strictEqual((await pedir('GET', '/api/eu', undefined, outra)).status, 401);
  assert.strictEqual((await pedir('GET', '/api/eu', undefined, ck.admin)).status, 200);
  assert.strictEqual((await pedir('POST', '/api/minha-senha', { atual: senhaAdmin, nova: 'senhaAdmin1' }, ck.admin)).status, 200, 'volta a senha do teste');
});

test('o último admin não deixa de ser admin nem é desligado', async () => {
  for (const corpo of [{ admin: false }, { ativo: false }]) {
    const r = await mudar('admin', corpo);
    assert.strictEqual(r.status, 409, JSON.stringify(corpo));
    assert.match((await r.json()).erro, /último admin/i);
  }
  let a = await doUsuario('admin');
  assert.deepStrictEqual([a.admin, a.ativo], [true, true]);
  // com um segundo admin pode; desligado, o outro volta a ser o último
  const d = await criar('dani', { admin: true });
  assert.strictEqual(d.usuarios.find(x => x.usuario === 'dani').admin, true);
  let cDani = await logar('dani', d.senha);
  assert.deepStrictEqual((await (await pedir('GET', '/api/eu', undefined, cDani)).json()).sistemas, [...TODOS, ...SO_ADMIN], 'admin abre todos');
  assert.strictEqual((await mudar('dani', { ativo: false })).status, 200);
  assert.strictEqual((await mudar('admin', { admin: false })).status, 409, 'o desligado não conta');
  assert.strictEqual((await mudar('dani', { ativo: true })).status, 200);
  cDani = await logar('dani', d.senha); // desligado, saiu
  // o dani tira o admin do admin; depois o dani é o último
  const r = await mudar('admin', { admin: false }, cDani);
  assert.strictEqual(r.status, 200);
  assert.strictEqual((await pedir('GET', '/api/usuarios', undefined, ck.admin)).status, 403, 'deixou de ser admin na hora');
  assert.strictEqual((await pedir('GET', '/relatorios/api/dados', undefined, ck.admin)).status, 403);
  assert.strictEqual((await mudar('dani', { admin: false }, cDani)).status, 409);
  assert.strictEqual((await mudar('admin', { admin: true }, cDani)).status, 200, 'volta a ser admin');
  a = await doUsuario('admin');
  assert.strictEqual(a.admin, true);
});

/* ---------- O painel é do admin; os outros vão direto para o setor ----------
   Os setores saem de sistemas.js: os que têm cartão e caixa de permissão (prontos, não só do admin, não ocultos). */
const SETORES = SISTEMAS.filter(s => s.pronto && !s.soAdmin && !s.oculto);
const OCULTOS = SISTEMAS.filter(s => s.pronto && !s.soAdmin && s.oculto);
const cartoesDe = html => (html.match(/<a class="cartao" href="\/[^"]+\/"/g) || []).map(c => c.split('"')[3].replace(/\//g, ''));
const inicialDe = cookie => pedir('GET', '/', undefined, cookie);

test('um setor só: a inicial manda direto para o setor, e lá a volta ao painel dá lugar a "Minha senha"', async () => {
  const [setor, outro] = SETORES;
  const d = await criar('um.setor', { sistemas: [setor.id] });
  const c = await logar('um.setor', d.senha);
  const r = await inicialDe(c);
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.get('location'), `/${setor.id}/`);
  // o setor que não é dele volta à inicial, que manda para o dele
  assert.strictEqual((await pedir('GET', `/${outro.id}/`, undefined, c)).headers.get('location'), '/');
  const pagina = await (await pedir('GET', `/${setor.id}/`, undefined, c)).text();
  assert.ok(!pagina.includes('href="/"') && !pagina.includes('Painel Deconto'), 'sem a volta ao painel, que só mandaria de volta para cá');
  assert.match(pagina, /<a href="\/senha">Minha senha<\/a>/);
  assert.ok(pagina.includes(`pagina ${setor.pagina}`), 'o resto da página fica igual');
  // quem tem a tela inicial continua com a volta ao painel
  for (const cookie of [ck.admin, ck.joao]) {
    const p = await (await pedir('GET', `/${setor.id}/`, undefined, cookie)).text();
    assert.ok(p.includes('<a href="/" title="Voltar ao Painel Deconto">← Painel') && !p.includes('/senha'));
  }
  // um oculto a mais na lista não conta (não tem cartão): continua indo direto; a página dele, pelo endereço, também sem a volta
  if (OCULTOS.length) {
    assert.strictEqual((await mudar('um.setor', { sistemas: [setor.id, OCULTOS[0].id] })).status, 200);
    assert.strictEqual((await inicialDe(c)).headers.get('location'), `/${setor.id}/`);
    assert.match(await (await pedir('GET', `/${OCULTOS[0].id}/`, undefined, c)).text(), /<a href="\/senha">Minha senha<\/a>/);
  }
  // com dois setores passa a ter a tela inicial e a volta ao painel
  assert.strictEqual((await mudar('um.setor', { sistemas: [setor.id, outro.id] })).status, 200);
  assert.strictEqual((await inicialDe(c)).status, 200);
  assert.ok((await (await pedir('GET', `/${setor.id}/`, undefined, c)).text()).includes('<a href="/" title="Voltar ao Painel Deconto">'));
});

test('/senha: só o bloco "Trocar a minha senha" (o mesmo da inicial), para quem não tem a tela inicial', async () => {
  const d = await criar('so.senha', { sistemas: [SETORES[0].id] });
  const c = await logar('so.senha', d.senha);
  const r = await pedir('GET', '/senha', undefined, c);
  assert.strictEqual(r.status, 200);
  const tela = await r.text();
  const bloco = h => h.slice(h.indexOf('<form class="bloco" id="f-senha"'), h.indexOf('</form>', h.indexOf('id="f-senha"')));
  assert.ok(bloco(tela).includes('Trocar a minha senha'));
  assert.strictEqual(bloco(tela), bloco(await (await inicialDe(ck.admin)).text()), 'o mesmo bloco da inicial do admin');
  assert.ok(tela.includes("fetch('/api/minha-senha'") && tela.includes('id="sair"'), 'com o script da troca e o Sair');
  assert.ok(!tela.includes('class="cartao') && !tela.includes('id="bloco-usuarios"') && !tela.includes('backup'), 'sem cartões, usuários nem backup');
  assert.match(tela, /<a href="\/"[^>]*>← Voltar<\/a>/, 'com a volta (que para ele dá no setor)');
  assert.ok(tela.includes('Pessoa so.senha'), 'o nome de quem entrou');
  // a troca vale: a senha velha deixa de entrar
  assert.strictEqual((await pedir('POST', '/api/minha-senha', { atual: d.senha, nova: 'novaSenha77' }, c)).status, 200);
  assert.strictEqual((await entrar('so.senha', d.senha)).status, 401);
  await logar('so.senha', 'novaSenha77');
  assert.strictEqual((await pedir('GET', '/api/eu', undefined, c)).status, 200, 'a entrada de quem trocou continua');
  // sem entrar vai para o login; o admin também abre
  const fora = await pedir('GET', '/senha');
  assert.deepStrictEqual([fora.status, fora.headers.get('location')], [302, '/entrar']);
  assert.strictEqual((await pedir('GET', '/senha', undefined, ck.admin)).status, 200);
});

test('a tela inicial de cada um: o admin com tudo; dois setores só com os dois cartões; nenhum setor com o recado', async () => {
  const doAdmin = await (await inicialDe(ck.admin)).text();
  assert.deepStrictEqual(cartoesDe(doAdmin), SISTEMAS.filter(s => s.pronto && !s.oculto).map(s => s.id), 'o admin com todos os que abrem');
  assert.strictEqual((doAdmin.match(/class="cartao breve"/g) || []).length, SISTEMAS.filter(s => !s.pronto && !s.oculto).length, 'e os "Em desenvolvimento"');
  for (const marca of ['id="baixar-backup-geral"', 'id="bloco-usuarios"', 'id="f-senha"']) assert.ok(doAdmin.includes(marca), 'admin: ' + marca);
  // usuário novo: uma caixa por setor, nenhuma marcada (ninguém ganha todos os setores sem querer)
  const caixas = doAdmin.match(/<input type="checkbox" data-usu-sis="[a-z]+"[^>]*>/g) || [];
  assert.deepStrictEqual(caixas.map(x => x.split('"')[3]), SETORES.map(s => s.id));
  assert.ok(!caixas.some(x => x.includes('checked')), 'nenhuma caixa marcada: ' + caixas.join(' '));

  const dois = [SETORES[0].id, SETORES[1].id];
  const d = await criar('dois.setores', { sistemas: dois });
  const c = await logar('dois.setores', d.senha);
  let r = await inicialDe(c);
  assert.strictEqual(r.status, 200);
  let tela = await r.text();
  assert.deepStrictEqual(cartoesDe(tela), dois);
  assert.strictEqual((tela.match(/class="cartao[ "]/g) || []).length, 2, 'só os dois cartões');
  for (const s of SISTEMAS.filter(x => !x.pronto)) assert.ok(!tela.includes(s.nome), 'sem o cartão ' + s.nome);
  assert.ok(!tela.includes('Em desenvolvimento') && !tela.includes('backup') && !tela.includes('id="bloco-usuarios"'), 'sem "Em desenvolvimento", backup e Usuários');
  assert.ok(tela.includes('id="f-senha"'), 'com a troca da própria senha');
  // nenhum setor: a inicial com o recado
  assert.strictEqual((await mudar('dois.setores', { sistemas: [] })).status, 200);
  r = await inicialDe(c);
  assert.strictEqual(r.status, 200);
  tela = await r.text();
  assert.ok(!tela.includes('class="cartao'), 'sem cartão nenhum');
  assert.match(tela, /Peça o acesso ao administrador/);
  assert.ok(!tela.includes('Escolha o sistema'), 'sem "Escolha o sistema"');
  assert.ok(tela.includes('id="f-senha"'));
  // admin sem setor marcado cria: abre todos (desligado em seguida, para o admin do teste continuar o único)
  const chefe = (await criar('chefe.teste', { sistemas: [], admin: true })).usuarios.find(x => x.usuario === 'chefe.teste');
  assert.deepStrictEqual([chefe.admin, chefe.sistemas], [true, []]);
  assert.strictEqual((await mudar('chefe.teste', { ativo: false })).status, 200);
});
