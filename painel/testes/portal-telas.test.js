'use strict';
/* Testes de tela do Portal do cliente (Playwright): o admin cria o acesso no Controle de Operação
   (Cadastro › Acesso dos clientes) e o cliente entra em /cliente/. Rodar: node --test painel/testes/portal-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. Nomes e placas inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 12;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-portal-telas-'));
const PUBLICO = path.join(tmp, 'publico'), DADOS = path.join(tmp, 'data');
fs.mkdirSync(PUBLICO, { recursive: true });
fs.mkdirSync(DADOS, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));
fs.writeFileSync(path.join(PUBLICO, 'frota.html'), '<title>DECONTO</title>\n<p>pagina</p>');
fs.writeFileSync(path.join(PUBLICO, 'rh.html'), '<title>RH</title>\n<p>pagina</p>');
{
  const usuario = (u, senha, admin) => { const sal = crypto.randomBytes(16).toString('hex'); return { usuario: u, nome: u, admin, sal, hash: crypto.scryptSync(senha, sal, 32).toString('hex') }; };
  fs.writeFileSync(path.join(DADOS, 'usuarios.json'), JSON.stringify([usuario('admin', 'senhaAdmin1', true), usuario('joao', 'senhaJoao1', false)]));
  fs.writeFileSync(path.join(DADOS, 'operacao.json'), JSON.stringify({
    caminhoes: { 'cam-1': { id: 'cam-1', placa: 'TST1A11', apelido: 'Munck Teste', situacao: 'ativo' } },
    motoristas: { 'mot-1': { id: 'mot-1', nome: 'Motorista Secreto', situacao: 'ativo' } },
    km: {
      k1: { id: 'k1', cliente: 'Cliente Exemplo', data: '2026-10-01', caminhaoId: 'cam-1', motoristaId: 'mot-1', destinoA: 'Cidade A', destinoB: 'Cidade B', kmInicial: 1000, kmFinal: 1100, horimetroInicial: 10, horimetroFinal: 14.5, valor: 1500, pago: true, recebidoEm: '2026-10-10', obs: 'NOTA INTERNA UM' },
      k2: { id: 'k2', cliente: 'Outra Empresa Teste', data: '2026-10-02', caminhaoId: 'cam-1', destinoA: 'Cidade Z', valor: 999, obs: 'NOTA DA OUTRA' },
    },
  }));
}

let proc = null, navegador = null, testeAtual = '';
const errosDePagina = [], abertos = [];
before(async () => {
  await new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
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
async function contexto(opc) {
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 } }, opc));
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  return ctx;
}
async function logado(usuario, senha) {
  const ctx = await contexto();
  assert.strictEqual((await ctx.request.post(BASE + '/api/entrar', { data: { usuario, senha } })).status(), 200, 'login pela API');
  return ctx;
}
async function cadastro(ctx) {
  const p = await ctx.newPage();
  await p.goto(BASE + '/operacao/#cadastro');
  await p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
  return p;
}
const linha = (p, usuario) => p.locator('#t-clientes tbody tr', { hasText: usuario });
async function senhaMostrada(p, usuario) {
  await p.locator('#ca-senha').filter({ hasText: usuario }).waitFor();
  return (await p.locator('#ca-senha strong').textContent()).trim();
}
async function clienteEntra(p, usuario, senha) {
  await p.fill('#usuario', usuario);
  await p.fill('#senha', senha);
  await p.click('#ir');
}

teste('admin cria o acesso no Cadastro, o cliente entra e vê só o dele; desligar derruba; senha nova vale', async () => {
  const adm = await cadastro(await logado('admin', 'senhaAdmin1'));
  await adm.locator('#bloco-clientes h2', { hasText: 'Acesso dos clientes' }).waitFor();
  await adm.locator('#t-clientes', { hasText: 'Nenhum acesso de cliente' }).waitFor();
  // usuário inválido: o servidor recusa e a mensagem aparece no formulário
  await adm.fill('#ca-cliente', 'Cliente Exemplo');
  await adm.fill('#ca-usuario', 'x');
  await adm.click('#f-cliente-acesso button[type="submit"]');
  await adm.locator('#f-cliente-acesso .f-msg.erro', { hasText: 'usuário' }).waitFor();
  await adm.fill('#ca-usuario', 'exemplo');
  await adm.click('#f-cliente-acesso button[type="submit"]');
  const senha1 = await senhaMostrada(adm, 'exemplo');
  assert.match(senha1, /^[a-z2-9]{8}$/);
  assert.match(await adm.locator('#ca-senha').textContent(), /\/cliente\//);
  await linha(adm, 'exemplo').filter({ hasText: 'Cliente Exemplo' }).locator('.pill', { hasText: /^Ligado$/ }).waitFor();
  assert.strictEqual(await adm.inputValue('#ca-usuario'), '', 'o formulário limpa');

  // o cliente, em outro navegador
  const cli = await (await contexto()).newPage();
  await cli.goto(BASE + '/cliente/');
  await cli.locator('#f').waitFor();
  await clienteEntra(cli, 'exemplo', 'errada1');
  await cli.locator('#msg', { hasText: 'errados' }).waitFor();
  await clienteEntra(cli, 'exemplo', senha1);
  await cli.locator('#t-op', { hasText: 'TST1A11' }).waitFor();
  assert.strictEqual(await cli.textContent('#cli-nome'), 'Cliente Exemplo');
  const op = await cli.textContent('#t-op');
  for (const t of ['01/10/2026', 'Cidade A → Cidade B', '4,5', '100', 'R$', '1.500,00', 'Pago em 10/10/2026']) assert.ok(op.includes(t), t + ' em ' + op);
  const tudo = await cli.textContent('body');
  for (const t of ['Outra Empresa', 'Cidade Z', 'NOTA', 'Motorista Secreto', 'Munck Teste']) assert.ok(!tudo.includes(t), t);
  assert.match(await cli.textContent('#t-agenda'), /Nenhum serviço marcado/);

  // desligar: o cliente cai na próxima vez que abrir
  await linha(adm, 'exemplo').locator('button', { hasText: 'Desligar' }).click();
  await linha(adm, 'exemplo').locator('.pill', { hasText: /^Desligado$/ }).waitFor();
  await cli.reload();
  await cli.locator('#f').waitFor();
  assert.ok(await cli.locator('#app').isHidden());
  await clienteEntra(cli, 'exemplo', senha1);
  await cli.locator('#msg', { hasText: 'desligado' }).waitFor();

  // ligar de novo e gerar senha nova: a antiga não entra, a nova sim
  await linha(adm, 'exemplo').locator('button', { hasText: /^Ligar/ }).click();
  await linha(adm, 'exemplo').locator('.pill', { hasText: /^Ligado$/ }).waitFor();
  await linha(adm, 'exemplo').locator('button', { hasText: 'Gerar senha nova' }).click();
  await adm.locator('#ca-senha strong').filter({ hasNotText: senha1 }).waitFor();
  const senha2 = await senhaMostrada(adm, 'exemplo');
  assert.notStrictEqual(senha2, senha1);
  await clienteEntra(cli, 'exemplo', senha1);
  await cli.locator('#msg', { hasText: 'errados' }).waitFor();
  await clienteEntra(cli, 'exemplo', senha2);
  await cli.locator('#t-op', { hasText: 'TST1A11' }).waitFor();
  await cli.click('#sair');
  await cli.locator('#f').waitFor();
  await cli.reload();
  await cli.locator('#f').waitFor();
});

teste('quem não é admin não vê o Acesso dos clientes (e a página não pede a lista)', async () => {
  const ctx = await logado('joao', 'senhaJoao1');
  const pedidos = [];
  ctx.on('request', r => { if (r.url().includes('acessos-clientes')) pedidos.push(r.url()); });
  const p = await cadastro(ctx);
  await p.locator('#v-cadastro h2', { hasText: 'Motoristas' }).waitFor();
  assert.ok(await p.locator('#bloco-clientes').isHidden());
  assert.ok(p.url().includes('/operacao/'), 'continua no Controle');
  assert.deepStrictEqual(pedidos, []);
});

teste('o portal no celular: a tabela cabe com rolagem só dentro dela', async () => {
  const adm = await logado('admin', 'senhaAdmin1');
  const r = await adm.request.post(BASE + '/operacao/api/acessos-clientes', { data: { usuario: 'celular', cliente: 'Cliente Exemplo' } });
  const { senha } = await r.json();
  const p = await (await contexto({ viewport: { width: 375, height: 812 } })).newPage();
  await p.goto(BASE + '/cliente/');
  await clienteEntra(p, 'celular', senha);
  await p.locator('#t-op', { hasText: 'TST1A11' }).waitFor();
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'a página não rola de lado');
});
