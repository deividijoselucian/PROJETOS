'use strict';
/* Testes de tela de Usuários e permissões (Playwright): o admin cria o usuário na página inicial (a senha
   aparece uma vez), marca os sistemas, desliga, religa e gera senha nova; quem não tem o Controle nem o
   Estoque abre o DECONTO sem erro de página (a parte que lê o Controle e o Estoque fica de fora).
   Rodar: node --test painel/testes/usuarios-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. Nomes e placas inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 38;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-usuarios-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));

let proc = null, navegador = null, testeAtual = '', senhaPessoa = '';
const errosDePagina = [], abertos = [];
before(async () => {
  await new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: SENHA, PASTA_DADOS: path.join(tmp, 'data'), PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    proc.stdout.on('data', c => { saida += c; if (saida.includes('Painel Deconto em')) ok(); });
    proc.stderr.on('data', c => { saida += c; });
    proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
    setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 15000);
  });
  navegador = await chromium.launch(process.env.PW_CANAL ? { channel: process.env.PW_CANAL } : {});
});
after(async () => {
  if (navegador) await navegador.close().catch(() => {});
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
  assert.deepStrictEqual(errosDePagina, [], 'nenhum erro de JavaScript nas páginas');
});
function teste(nome, fn) {
  test(nome, { timeout: 180000 }, async t => {
    testeAtual = nome;
    try { await fn(t); } finally { for (const c of abertos.splice(0)) await c.close().catch(() => {}); }
  });
}
async function contexto() {
  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 } });
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  return ctx;
}
async function logado(usuario, senha) {
  const ctx = await contexto();
  assert.strictEqual((await ctx.request.post(BASE + '/api/entrar', { data: { usuario, senha } })).status(), 200, 'login pela API: ' + usuario);
  return ctx;
}
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
// os setores com caixa de permissão, de sistemas.js: prontos, não só do admin e não ocultos (o Controle de Operação fica de fora)
const SETORES = require('../servidor/sistemas').filter(s => s.pronto && !s.soAdmin && !s.oculto);
const marcados = async (p, sel) => p.$$eval(sel + ' [data-usu-sis]', l => l.filter(c => c.checked).map(c => c.dataset.usuSis));

teste('o admin cria o usuário na tela Usuários: a senha aparece uma vez; sistemas, desligar, religar e senha nova', async () => {
  const ctx = await logado('admin', SENHA);
  const p = await ctx.newPage();
  await p.goto(BASE + '/');
  await p.locator('#bloco-usuarios h2', { hasText: 'Usuários' }).waitFor();
  const adm = p.locator('#usu-lista [data-usuario="admin"]');
  await adm.waitFor();
  assert.strictEqual(await adm.locator('[data-usu-sis]').count(), 0, 'admin abre todos: sem caixas');
  assert.match(await adm.textContent(), /Admin abre todos os sistemas/);
  // usuário que não dá: o servidor recusa e a mensagem aparece no formulário
  await p.fill('#usu-nome', 'Pessoa Teste');
  await p.fill('#usu-usuario', 'x');
  await p.click('#f-usu button[type="submit"]');
  await p.locator('#usu-msg.erro', { hasText: 'usuário' }).waitFor();
  // uma caixa por setor (o Controle, oculto, não tem) e nenhuma marcada: ninguém ganha todos os setores sem querer
  assert.deepStrictEqual(await p.$$eval('#f-usu [data-usu-sis]', l => l.map(c => c.dataset.usuSis)), SETORES.map(x => x.id));
  assert.deepStrictEqual(await marcados(p, '#f-usu'), []);
  // sem marcar nenhum setor não cria: a mensagem do servidor aparece
  await p.fill('#usu-usuario', 'pessoa.teste');
  await p.click('#f-usu button[type="submit"]');
  await p.locator('#usu-msg.erro', { hasText: 'Marque' }).waitFor();
  assert.ok(!(await pedir(ctx, 'GET', '/api/usuarios')).some(x => x.usuario === 'pessoa.teste'), 'não criou');
  for (const id of ['frota', 'rh', 'financeiro']) await p.check(`#f-usu [data-usu-sis="${id}"]`);
  await p.click('#f-usu button[type="submit"]');
  await p.locator('#usu-senha', { hasText: 'pessoa.teste' }).waitFor();
  senhaPessoa = (await p.locator('#usu-senha strong').textContent()).trim();
  assert.match(senhaPessoa, /^[a-hjkmnp-z2-9]{8}$/);
  assert.strictEqual(await p.inputValue('#usu-usuario'), '', 'o formulário limpa');
  assert.deepStrictEqual(await marcados(p, '#f-usu'), [], 'e volta sem nenhum marcado');
  const item = p.locator('#usu-lista [data-usuario="pessoa.teste"]');
  assert.deepStrictEqual(await marcados(p, '#usu-lista [data-usuario="pessoa.teste"]'), ['frota', 'rh', 'financeiro']);
  // tirar o RH na lista grava na hora
  await item.locator('[data-usu-sis="rh"]').uncheck();
  await p.locator('#usu-aviso.ok', { hasText: 'gravados' }).waitFor();
  const naLista = async () => (await pedir(ctx, 'GET', '/api/usuarios')).find(x => x.usuario === 'pessoa.teste');
  assert.deepStrictEqual((await naLista()).sistemas, ['frota', 'financeiro']);
  // quem já tinha o Controle (oculto) na lista: sem caixa para ele, e gravar os outros não tira a permissão guardada
  await pedir(ctx, 'POST', '/api/usuarios/pessoa.teste', { sistemas: ['frota', 'operacao', 'rh', 'financeiro'] });
  await p.reload();
  await item.waitFor();
  assert.strictEqual(await p.locator('[data-usu-sis="operacao"]').count(), 0, 'sem caixa do Controle');
  await item.locator('[data-usu-sis="rh"]').uncheck();
  await p.locator('#usu-aviso.ok', { hasText: 'gravados' }).waitFor();
  assert.deepStrictEqual((await naLista()).sistemas, ['frota', 'operacao', 'financeiro']);
  await pedir(ctx, 'POST', '/api/usuarios/pessoa.teste', { sistemas: ['frota', 'financeiro'] }); // o teste de baixo é de quem não tem o Controle
  // desligar: não entra; religar: entra de novo
  await item.locator('[data-usu-acao="ativo"]', { hasText: 'Desligar' }).click();
  await item.locator('.usu-tag-off', { hasText: 'Desligado' }).waitFor();
  await p.locator('#usu-aviso', { hasText: 'desligado' }).waitFor();
  assert.strictEqual((await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'pessoa.teste', senha: senhaPessoa } })).status(), 403);
  await item.locator('[data-usu-acao="ativo"]', { hasText: 'Religar' }).click();
  await p.locator('#usu-aviso', { hasText: 'religado' }).waitFor();
  assert.strictEqual((await naLista()).ativo, true);
  // senha nova: aparece uma vez e a velha deixa de valer
  await item.locator('[data-usu-acao="senha"]').click();
  await p.locator('#usu-senha', { hasText: 'pessoa.teste' }).waitFor();
  const nova = (await p.locator('#usu-senha strong').textContent()).trim();
  assert.notStrictEqual(nova, senhaPessoa);
  assert.strictEqual((await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'pessoa.teste', senha: senhaPessoa } })).status(), 401);
  senhaPessoa = nova;
  // o último admin: a mensagem do servidor aparece e nada muda
  await adm.locator('[data-usu-acao="admin"]').click();
  await p.locator('#usu-aviso.erro', { hasText: 'último admin' }).waitFor();
  assert.ok((await adm.textContent()).includes('Admin'));
  // celular: sem rolagem para o lado
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'sem rolagem para o lado em 390px');
});

teste('sem o Controle nem o Estoque: o DECONTO abre sem erro de página, e o Controle volta à página inicial', async () => {
  assert.ok(senhaPessoa, 'o teste de cima criou a pessoa');
  // dados que o DECONTO cruzaria com o Controle (horas de munck, agenda do checklist, motorista da multa) e com o Estoque
  const adm = await logado('admin', SENHA);
  const cam = { id: 'cam-us1', placa: 'TST1U11', tipo: 'Truck', situacao: 'rodando', categoria: '', empresa: 'Transportes Exemplo', kmInicial: 1000, criadoEm: '2026-11-01T10:00:00.000Z' };
  await pedir(adm, 'PUT', '/frota/api/dados/caminhoes/cam-us1', cam);
  await pedir(adm, 'PUT', '/frota/api/dados/dias/dia-us1', { id: 'dia-us1', caminhaoId: 'cam-us1', data: dia(-1), kmInicial: 1000, kmFinal: 1100, motoristaId: '', obs: '' });
  await pedir(adm, 'PUT', '/operacao/api/dados/caminhoes/cam-us1', { id: 'cam-us1', placa: 'TST1U11', apelido: 'Munck Teste', situacao: 'ativo' });
  await pedir(adm, 'PUT', '/operacao/api/dados/km/km-us1', { id: 'km-us1', cliente: 'Cliente Exemplo', data: dia(-1), caminhaoId: 'cam-us1', horimetroInicial: 10, horimetroFinal: 14, valor: 900 });
  await pedir(adm, 'PUT', '/operacao/api/dados/agenda/ag-us1', { id: 'ag-us1', cliente: 'Cliente Exemplo', data: dia(0), caminhaoId: 'cam-us1', situacao: 'agendado' });
  await pedir(adm, 'PUT', '/estoque/api/dados/materiais/tq-us1', { id: 'tq-us1', nome: 'Tanque Teste', tanque: true, unidade: 'L', ativo: true });

  const ctx = await logado('pessoa.teste', senhaPessoa);
  const p = await ctx.newPage();
  const cruzadas = [];
  p.on('response', r => { const u = new URL(r.url()); if (/^\/(operacao|estoque)\//.test(u.pathname)) cruzadas.push(u.pathname + ' ' + r.status()); });
  await p.goto(BASE + '/');
  const cartoes = await p.$$eval('a.cartao h2', l => l.map(h => h.textContent.trim()));
  assert.deepStrictEqual(cartoes, require('../servidor/sistemas').filter(s => ['frota', 'financeiro'].includes(s.id)).map(s => s.nome));
  assert.strictEqual(await p.locator('#bloco-usuarios').count(), 0, 'sem a tela de Usuários');
  assert.strictEqual(await p.locator('.cartao.breve').count(), 0, 'sem os cartões "Em desenvolvimento"');
  assert.strictEqual(await p.locator('#baixar-backup-geral').count(), 0, 'sem o backup geral');
  assert.strictEqual(await p.locator('#f-senha').count(), 1, 'com a troca da própria senha');

  await p.goto(BASE + '/frota/');
  await p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
  await p.waitForTimeout(800); // as leituras do Controle e do Estoque voltam com 403
  assert.ok(cruzadas.includes('/operacao/api/dados 403'), 'tentou ler o Controle: ' + cruzadas.join(', '));
  assert.ok(cruzadas.includes('/estoque/api/saldos 403'), 'tentou ler o Estoque: ' + cruzadas.join(', '));
  assert.ok(!cruzadas.some(x => / 200$/.test(x)), 'nada do Controle nem do Estoque chegou');
  // todas as abas abrem; o que depende do Controle e do Estoque fica de fora
  for (const aba of await p.$$eval('.aba[data-aba]', l => l.filter(a => !a.hidden).map(a => a.dataset.aba))) {
    await p.click(`.aba[data-aba="${aba}"]`);
    await p.waitForTimeout(150);
  }
  await p.click('.aba[data-aba="frota"]');
  await p.locator('main', { hasText: 'TST1U11' }).first().waitFor();
  await p.click('.aba[data-aba="abastecer"]');
  assert.strictEqual(await p.locator('#ab-onde-box').isHidden(), true, 'sem o Estoque, sem o tanque');
  assert.strictEqual(await p.locator('#estado').textContent().then(t => t.trim()), 'Salvo no servidor');

  // o Controle pela barra de endereço: volta à página inicial
  await p.goto(BASE + '/operacao/');
  assert.strictEqual(p.url(), BASE + '/');
});

teste('um setor só: entra e cai direto no setor, sem a volta ao painel; troca a própria senha em "Minha senha"', async () => {
  const [setor, outro] = SETORES;
  assert.ok(fs.existsSync(path.join(PUBLICO, setor.pagina)), 'a página do primeiro setor está na pasta do teste');
  const adm = await logado('admin', SENHA);
  const nova = await pedir(adm, 'POST', '/api/usuarios', { usuario: 'um.setor', nome: 'Pessoa De Um Setor', sistemas: [setor.id] });
  const noSetor = `${BASE}/${setor.id}/`;
  // entra pela tela de login, como a pessoa
  const ctx = await contexto();
  const p = await ctx.newPage();
  await p.goto(BASE + '/');
  await p.waitForURL(BASE + '/entrar');
  await p.fill('#usuario', 'um.setor');
  await p.fill('#senha', nova.senha);
  await p.click('#ir');
  await p.waitForURL(noSetor);
  await p.locator('#quem-nome', { hasText: 'Pessoa De Um Setor' }).waitFor();
  assert.strictEqual(await p.locator('#quem a[href="/"]').count(), 0, 'sem a volta ao painel');
  assert.ok(!(await p.locator('#quem').textContent()).includes('Painel'), 'nem o nome do painel na barra');
  const link = p.locator('#quem a[href="/senha"]');
  assert.strictEqual((await link.textContent()).trim(), 'Minha senha');
  assert.ok(await link.isVisible());
  // celular: a barra continua cabendo
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'sem rolagem para o lado em 390px');
  assert.ok(await link.isVisible(), '"Minha senha" aparece no celular');
  await p.setViewportSize({ width: 1280, height: 900 });
  // a inicial e o setor dos outros, pelo endereço: de volta ao setor dele
  for (const rota of ['/', `/${outro.id}/`]) {
    await p.goto(BASE + rota);
    assert.strictEqual(p.url(), noSetor, rota + ' leva ao setor dele');
  }
  // "Minha senha": só o bloco da senha
  await p.locator('#quem-nome', { hasText: 'Pessoa De Um Setor' }).waitFor();
  await p.click('#quem a[href="/senha"]');
  await p.waitForURL(BASE + '/senha');
  assert.strictEqual(await p.locator('.cartao').count(), 0, 'sem cartões');
  assert.strictEqual(await p.locator('#bloco-usuarios').count(), 0, 'sem a tela de Usuários');
  assert.match(await p.locator('.quem').textContent(), /Pessoa De Um Setor/);
  await p.fill('#atual', nova.senha);
  await p.fill('#nova', 'novaSenha88');
  await p.click('#f-senha button[type="submit"]');
  await p.locator('#msg-senha.ok', { hasText: 'Senha trocada.' }).waitFor();
  assert.strictEqual((await adm.request.post(BASE + '/api/entrar', { data: { usuario: 'um.setor', senha: nova.senha } })).status(), 401, 'a senha velha não entra mais');
  await logado('um.setor', 'novaSenha88');
  // a volta dá no setor
  await p.click('main a[href="/"]');
  await p.waitForURL(noSetor);
  // "Sair" continua lá
  await p.locator('#quem-nome', { hasText: 'Pessoa De Um Setor' }).waitFor();
  await p.click('#quem [data-acao="sair"]');
  await p.waitForURL(BASE + '/entrar');
});
