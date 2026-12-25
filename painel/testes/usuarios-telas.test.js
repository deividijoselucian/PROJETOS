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
async function logado(usuario, senha) {
  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 } });
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  assert.strictEqual((await ctx.request.post(BASE + '/api/entrar', { data: { usuario, senha } })).status(), 200, 'login pela API: ' + usuario);
  return ctx;
}
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const SISTEMAS = ['frota', 'rh', 'financeiro', 'estoque']; // sem o Controle de Operação (oculto)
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
  // por padrão todos os sistemas (que não são só do admin) vêm marcados; o Controle não tem caixa (oculto); tira o Estoque
  assert.deepStrictEqual(await marcados(p, '#f-usu'), SISTEMAS);
  await p.fill('#usu-usuario', 'pessoa.teste');
  await p.uncheck('#f-usu [data-usu-sis="estoque"]');
  await p.click('#f-usu button[type="submit"]');
  await p.locator('#usu-senha', { hasText: 'pessoa.teste' }).waitFor();
  senhaPessoa = (await p.locator('#usu-senha strong').textContent()).trim();
  assert.match(senhaPessoa, /^[a-hjkmnp-z2-9]{8}$/);
  assert.strictEqual(await p.inputValue('#usu-usuario'), '', 'o formulário limpa');
  assert.deepStrictEqual(await marcados(p, '#f-usu'), SISTEMAS, 'e volta com todos marcados');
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
