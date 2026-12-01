'use strict';
/* Testes de tela do Boletim de medição (Playwright): a aba Boletins do Controle de Operação gera o boletim
   do cliente no período, congela as linhas quando é enviado, assina na tela e imprime; no Portal do cliente,
   o cliente confere e assina o dele. Rodar: node --test painel/testes/boletins-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. Nomes e placas inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test roda os arquivos ao mesmo tempo: 28 portas depois da do telas.test.js
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 28;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-boletins-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));

let proc = null, navegador = null, testeAtual = '';
const errosDePagina = [], abertos = [];
function subir() {
  return new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: SENHA, PASTA_DADOS: path.join(tmp, 'data'), PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    proc.stdout.on('data', c => { saida += c; if (saida.includes('Painel Deconto em')) ok(); });
    proc.stderr.on('data', c => { saida += c; });
    proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
    setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 15000);
  });
}
before(async () => {
  await subir();
  navegador = await chromium.launch(process.env.PW_CANAL ? { channel: process.env.PW_CANAL } : {});
});
after(async () => {
  if (navegador) await navegador.close().catch(() => {});
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
  assert.deepStrictEqual(errosDePagina, [], 'erros de JavaScript nas páginas');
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
async function logado() {
  const ctx = await contexto();
  const r = await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } });
  assert.strictEqual(r.status(), 200, 'login pela API');
  return ctx;
}
async function abrir(ctx, rota) {
  const p = await ctx.newPage();
  await p.goto(BASE + rota);
  await p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
  return p;
}
async function pedir(ctx, metodo, rota, corpo) {
  // o Node fecha a conexão parada há 5 s; se o pedido saiu por ela (ECONNRESET), não chegou ao servidor: manda de novo
  const ir = () => ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  const r = await ir().catch(e => { if (!/ECONNRESET/.test(e.message)) throw e; return ir(); });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
const gravar = (ctx, col, obj) => pedir(ctx, 'PUT', `/operacao/api/dados/${col}/${obj.id}`, obj);
const dados = ctx => pedir(ctx, 'GET', '/operacao/api/dados');
const boletim = async (ctx, id) => (await dados(ctx)).boletins.find(b => b.id === id);
/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const semEspaco = s => String(s).replace(/\s+/g, ' ');
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.includes(x); }, trecho, { timeout: 15000 });
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout });
// desenha um zigue-zague no quadro da assinatura, com o mouse
async function desenhar(p, sel) {
  const c = await p.locator(sel).boundingBox();
  await p.mouse.move(c.x + 20, c.y + c.height / 2);
  await p.mouse.down();
  for (let i = 1; i <= 12; i++) await p.mouse.move(c.x + 20 + i * (c.width - 40) / 12, c.y + c.height / 2 + (i % 2 ? -c.height / 4 : c.height / 4));
  await p.mouse.up();
}
// a tela de impressão: troca o window.print por uma foto do que sairia no papel
async function imprimir(p, botao) {
  await p.emulateMedia({ media: 'print' });
  await p.evaluate(() => {
    window.impresso = null;
    window.print = () => {
      const imp = document.querySelector('#bol-impressao'), d = s => getComputedStyle(document.querySelector(s)).display;
      window.impresso = { txt: imp.innerText, imgs: imp.querySelectorAll('img').length, imp: d('#bol-impressao'), barra: d('.barra'), main: d('main') };
    };
  });
  await p.click(botao);
  await p.waitForFunction(() => !!window.impresso);
  const r = await p.evaluate(() => window.impresso);
  await p.waitForFunction(() => !document.body.classList.contains('imprimir-bol'), null, { timeout: 5000 });
  await p.emulateMedia({ media: 'screen' });
  return r;
}
const ANO = dia(0).slice(0, 4);
const linhaB = extra => Object.assign({ kmId: 'k-x', data: dia(-3), placa: 'BOLP111', destinoA: 'Joinville - SC', destinoB: 'Blumenau - SC', horimetroInicial: 100, horimetroFinal: 101,
  horas: 1, horasCobradas: 3, km: 40, deslocamento: 150, valor: 1050 }, extra);
const bol = (id, extra) => Object.assign({ id, numero: 'BM-2026-900', cliente: 'Cliente Exemplo', de: dia(-30), ate: dia(0), situacao: 'enviado', linhas: [linhaB()], total: 1050,
  criadoEm: '2026-11-01T10:00:00.000Z' }, extra);

teste('aba Boletins: gera o boletim do cliente no período, pelo orçamento ou pelo valor da operação; não repete operação; o cancelado solta', async () => {
  const ctx = await logado();
  await gravar(ctx, 'caminhoes', { id: 'cam-b1', placa: 'BOL1A11', situacao: 'ativo' });
  await gravar(ctx, 'caminhoes', { id: 'cam-b2', placa: 'BOL2B22', situacao: 'ativo' });
  await gravar(ctx, 'orcamentos', { id: 'orc-b1', cliente: 'Cliente Exemplo', servico: 'Içamento', data: dia(-10), precoHora: 300, horaMinima: 3, deslocamento: 150, valorFixo: null, situacao: 'aprovado', criadoEm: '2026-11-01T10:00:00.000Z' });
  await gravar(ctx, 'agenda', { id: 'ag-b1', data: dia(-10), caminhaoId: 'cam-b1', cliente: 'Cliente Exemplo', situacao: 'feito', orcamentoId: 'orc-b1' });
  await gravar(ctx, 'km', { id: 'k-orc', data: dia(-10), caminhaoId: 'cam-b1', cliente: 'Cliente Exemplo', destinoA: 'Joinville - SC', destinoB: 'Blumenau - SC', kmInicial: 5000, kmFinal: 5040, usouMunck: true, horimetroInicial: 100, horimetroFinal: 101, valor: 999, pago: false });
  await gravar(ctx, 'km', { id: 'k-val', data: dia(-8), caminhaoId: 'cam-b2', cliente: 'cliente  exemplo', destinoA: 'Itajaí - SC', destinoB: '', kmInicial: 100, kmFinal: 160, usouMunck: false, horimetroInicial: null, horimetroFinal: null, valor: 700, pago: true });
  await gravar(ctx, 'km', { id: 'k-fora', data: dia(-40), caminhaoId: 'cam-b2', cliente: 'Cliente Exemplo', kmInicial: 1, kmFinal: 2, valor: 50 });
  await gravar(ctx, 'km', { id: 'k-outro', data: dia(-9), caminhaoId: 'cam-b2', cliente: 'Outra Empresa Teste', kmInicial: 1, kmFinal: 2, valor: 60 });
  const p = await abrir(ctx, '/operacao/');
  await p.click('.aba[data-aba="boletins"]');
  await p.waitForFunction(() => location.hash === '#boletins');
  await esperarTexto(p, '#t-bol', 'Nenhum boletim');
  assert.strictEqual(await p.getAttribute('#bol-cliente', 'list'), 'lista-clientes', 'a mesma lista de clientes');
  await p.fill('#bol-cliente', 'Cliente Exemplo');
  await p.fill('#bol-de', dia(-20));
  await p.fill('#bol-ate', dia(-25));
  await p.click('#f-bol button[type="submit"]');
  await esperarTexto(p, '#f-bol .f-msg', 'antes');
  await p.fill('#bol-ate', dia(0));
  await p.click('#f-bol button[type="submit"]');
  await esperarToast(p, `Boletim BM-${ANO}-001 gerado`);
  const b = (await dados(ctx)).boletins[0];
  assert.deepStrictEqual([b.numero, b.cliente, b.de, b.ate, b.situacao, b.total], [`BM-${ANO}-001`, 'Cliente Exemplo', dia(-20), dia(0), 'rascunho', 1750]);
  assert.deepStrictEqual(b.linhas.map(l => [l.kmId, l.data, l.placa, l.destinoA, l.destinoB, l.horimetroInicial, l.horimetroFinal, l.horas, l.horasCobradas, l.km, l.deslocamento, l.valor]), [
    ['k-orc', dia(-10), 'BOL1A11', 'Joinville - SC', 'Blumenau - SC', 100, 101, 1, 3, 40, 150, 1050], // orçamento: 3 h mínimas × 300 + 150 de deslocamento
    ['k-val', dia(-8), 'BOL2B22', 'Itajaí - SC', '', null, null, 0, null, 60, null, 700]]); // sem orçamento: o valor da operação
  // o boletim novo fica aberto, com as linhas e o total
  await esperarTexto(p, '#bol-ver', `BM-${ANO}-001`);
  const ver = semEspaco(await p.textContent('#bol-ver'));
  for (const t of ['Cliente Exemplo', 'BOL1A11', 'Joinville - SC → Blumenau - SC', 'R$ 1.050,00', 'R$ 700,00', 'R$ 1.750,00', 'Rascunho']) assert.ok(ver.includes(t), `"${t}" em: ${ver}`);
  assert.match(semEspaco(await p.textContent('#t-bol')), new RegExp(`BM-${ANO}-001.*Cliente Exemplo.*R\\$ 1\\.750,00.*Rascunho`));

  // de novo, as mesmas operações: já estão num boletim
  await p.fill('#bol-cliente', 'Cliente Exemplo');
  await p.click('#f-bol button[type="submit"]');
  await esperarTexto(p, '#f-bol .f-msg', 'Nenhuma operação');
  assert.strictEqual((await dados(ctx)).boletins.length, 1);

  // cancelado (com motivo) solta as operações para outro boletim, com o número seguinte
  await p.click('#bol-ver [data-acao="bol-cancelar"]');
  await p.click('#f-bol-cancelar button[type="submit"]');
  await esperarTexto(p, '#f-bol-cancelar .f-msg', 'motivo');
  await p.fill('#bol-motivo', 'Período errado');
  await p.click('#f-bol-cancelar button[type="submit"]');
  await esperarToast(p, 'cancelado');
  const c = await boletim(ctx, b.id);
  assert.deepStrictEqual([c.situacao, c.motivo, c.linhas.length], ['cancelado', 'Período errado', 2]);
  await esperarTexto(p, '#bol-ver', 'Período errado');
  assert.strictEqual(await p.locator('#bol-ver [data-acao="bol-cancelar"]').count(), 0);
  await p.fill('#bol-cliente', '  cliente exemplo ');
  await p.click('#f-bol button[type="submit"]');
  await esperarToast(p, `Boletim BM-${ANO}-002 gerado`);
  const b2 = (await dados(ctx)).boletins.find(x => x.numero === `BM-${ANO}-002`);
  assert.deepStrictEqual([b2.cliente, b2.linhas.map(l => l.kmId), b2.total], ['Cliente Exemplo', ['k-orc', 'k-val'], 1750]);
});

teste('rascunho recalcula; enviado não muda; assinar na tela; imprimir com o espaço da assinatura e com a assinatura feita', async () => {
  const ctx = await logado();
  await gravar(ctx, 'caminhoes', { id: 'cam-b3', placa: 'BOL3C33', situacao: 'ativo' });
  await gravar(ctx, 'km', { id: 'k-r1', data: dia(-5), caminhaoId: 'cam-b3', cliente: 'Cliente Recalculo', destinoA: 'Cidade Exemplo', kmInicial: 0, kmFinal: 10, valor: 400, pago: false });
  await gravar(ctx, 'boletins', bol('bol-r', { numero: 'BM-2026-050', cliente: 'Cliente Recalculo', situacao: 'rascunho', linhas: [linhaB({ kmId: 'k-r1', valor: 100 })], total: 100 }));
  const p = await abrir(ctx, '/operacao/#boletins');
  await p.click('#t-bol [data-acao="bol-abrir"][data-bol="bol-r"]');
  await esperarTexto(p, '#bol-ver', 'As operações mudaram');
  await p.click('#bol-ver [data-acao="bol-recalcular"]');
  await esperarToast(p, 'recalculado');
  assert.deepStrictEqual([(await boletim(ctx, 'bol-r')).total, (await boletim(ctx, 'bol-r')).linhas[0].placa], [400, 'BOL3C33']);
  await p.waitForFunction(() => !document.querySelector('#bol-ver').textContent.includes('mudaram'));
  assert.strictEqual(await p.locator('#bol-ver [data-acao="bol-assinar"]').count(), 0, 'rascunho não se assina');

  await p.click('#bol-ver [data-acao="bol-enviar"]');
  await esperarToast(p, 'enviado');
  const env = await boletim(ctx, 'bol-r');
  assert.strictEqual(env.situacao, 'enviado');
  assert.ok(env.enviadoEm);
  await esperarTexto(p, '#bol-ver', 'Enviado');
  assert.strictEqual(await p.locator('#bol-ver [data-acao="bol-recalcular"]').count(), 0, 'enviado não recalcula');
  // a operação muda depois: o boletim enviado fica como foi
  await gravar(ctx, 'km', { id: 'k-r1', data: dia(-5), caminhaoId: 'cam-b3', cliente: 'Cliente Recalculo', destinoA: 'Cidade Exemplo', kmInicial: 0, kmFinal: 10, valor: 555, pago: false });
  await p.waitForFunction(() => D.km.get('k-r1').valor === 555); // a página já recebeu a mudança
  await esperarTexto(p, '#bol-ver', 'R$ 400,00');
  assert.ok(!semEspaco(await p.textContent('#bol-ver')).includes('555'));
  assert.strictEqual((await boletim(ctx, 'bol-r')).total, 400);
  assert.ok(!(await p.textContent('#bol-ver')).includes('mudaram'));

  // Imprimir/PDF, ainda sem assinatura: o espaço para assinar
  assert.strictEqual(await p.$eval('#bol-impressao', el => getComputedStyle(el).display), 'none', 'na tela, o boletim impresso não aparece');
  const r1 = await imprimir(p, '#bol-ver [data-acao="bol-imprimir"]');
  assert.deepStrictEqual([r1.imp, r1.barra, r1.main, r1.imgs], ['block', 'none', 'none', 0], 'no papel, só o boletim');
  const t1 = semEspaco(r1.txt);
  for (const x of ['Boletim de medição', 'BM-2026-050', 'Cliente Recalculo', 'BOL3C33', 'Cidade Exemplo', 'R$ 400,00', 'Total', 'Assinatura do cliente']) assert.ok(t1.includes(x), `"${x}" em: ${t1}`);

  // assinar na tela: o desenho, o nome e o documento
  await p.click('#bol-ver [data-acao="bol-assinar"]');
  await p.locator('#f-bol-assinar').waitFor();
  await p.click('#f-bol-assinar button[type="submit"]');
  await esperarTexto(p, '#f-bol-assinar .f-msg', 'Faça a assinatura no quadro');
  await desenhar(p, '#bol-quadro');
  await p.click('#f-bol-assinar button[type="submit"]');
  await esperarTexto(p, '#f-bol-assinar .f-msg', 'nome');
  await p.fill('#bol-nome', 'Assinante Teste');
  await p.click('#f-bol-assinar button[type="submit"]');
  await esperarTexto(p, '#f-bol-assinar .f-msg', 'documento');
  await p.fill('#bol-doc', '000.000.000-00');
  await p.click('#f-bol-assinar button[type="submit"]');
  await esperarToast(p, 'assinado');
  const ass = await boletim(ctx, 'bol-r');
  assert.strictEqual(ass.situacao, 'assinado');
  assert.deepStrictEqual([ass.assinatura.nome, ass.assinatura.documento, ass.assinatura.origem], ['Assinante Teste', '000.000.000-00', 'presencial']);
  assert.match(ass.assinatura.imagem, /^data:image\/png;base64,/);
  assert.ok(ass.assinatura.imagem.length < 200 * 1024, 'até 200 KB');
  assert.ok(Math.abs(Date.parse(ass.assinatura.em) - Date.now()) < 60000, 'a data e a hora');
  assert.ok(await p.locator('#f-bol-assinar').isHidden());
  await esperarTexto(p, '#bol-ver', 'Assinado por Assinante Teste');
  assert.ok((await p.textContent('#bol-ver')).includes('na tela'));
  assert.strictEqual(await p.locator('#bol-ver img').count(), 1, 'a assinatura aparece');
  assert.strictEqual(await p.locator('#bol-ver [data-acao="bol-assinar"]').count(), 0);

  // impresso com a assinatura feita
  const r2 = await imprimir(p, '#bol-ver [data-acao="bol-imprimir"]');
  const t2 = semEspaco(r2.txt);
  assert.strictEqual(r2.imgs, 1);
  for (const x of ['Assinado por Assinante Teste', '000.000.000-00', 'R$ 400,00']) assert.ok(t2.includes(x), `"${x}" em: ${t2}`);
  assert.ok(!t2.includes('Assinatura do cliente'), 'sem o espaço em branco');

  // assinado ainda pode ser cancelado (com motivo); a assinatura fica gravada
  await p.click('#bol-ver [data-acao="bol-cancelar"]');
  await p.fill('#bol-motivo', 'Refeito');
  await p.click('#f-bol-cancelar button[type="submit"]');
  await esperarToast(p, 'cancelado');
  const can = await boletim(ctx, 'bol-r');
  assert.deepStrictEqual([can.situacao, can.motivo, can.assinatura.nome], ['cancelado', 'Refeito', 'Assinante Teste']);
});

teste('Portal do cliente: o enviado aparece só para o cliente dele, que confere e assina pelo celular; o Controle vê na hora', async () => {
  const adm = await logado();
  const acesso = async (usuario, cliente) => (await pedir(adm, 'POST', '/operacao/api/acessos-clientes', { usuario, cliente })).senha;
  const senhaA = await acesso('exemplo', 'Cliente Exemplo'), senhaB = await acesso('outra', 'Outra Empresa Teste');
  await gravar(adm, 'boletins', bol('bol-p1', { numero: 'BM-2026-101' }));
  await gravar(adm, 'boletins', bol('bol-p2', { numero: 'BM-2026-102', situacao: 'rascunho' }));
  await gravar(adm, 'boletins', bol('bol-p3', { numero: 'BM-2026-103', situacao: 'cancelado', motivo: 'Motivo interno' }));
  await gravar(adm, 'boletins', bol('bol-p4', { numero: 'BM-2026-104', cliente: 'Outra Empresa Teste', linhas: [linhaB({ placa: 'OUT9Z99', destinoA: 'Cidade Z' })] }));
  const esc = await abrir(adm, '/operacao/#boletins');
  await esc.click('#t-bol [data-acao="bol-abrir"][data-bol="bol-p1"]');
  await esperarTexto(esc, '#bol-ver', 'BM-2026-101');

  const cli = await (await contexto({ viewport: { width: 375, height: 812 } })).newPage();
  const entrar = async (usuario, senha) => { await cli.goto(BASE + '/cliente/'); await cli.fill('#usuario', usuario); await cli.fill('#senha', senha); await cli.click('#ir'); };
  await entrar('exemplo', senhaA);
  await cli.locator('#t-bol', { hasText: 'BM-2026-101' }).waitFor();
  const lista = await cli.textContent('#t-bol');
  for (const t of ['BM-2026-102', 'BM-2026-103', 'BM-2026-104']) assert.ok(!lista.includes(t), t);
  assert.ok(!(await cli.textContent('body')).includes('Motivo interno'));
  await cli.locator('#t-bol button', { hasText: 'Conferir e assinar' }).click();
  await cli.locator('#bol-ver').waitFor();
  const ver = semEspaco(await cli.textContent('#bol-ver'));
  for (const t of ['BM-2026-101', 'BOLP111', 'Joinville - SC → Blumenau - SC', 'R$ 1.050,00', 'R$ 150,00']) assert.ok(ver.includes(t), `"${t}" em: ${ver}`);
  await cli.click('#bol-assinar');
  await cli.locator('#bol-msg', { hasText: 'Faça a assinatura no quadro' }).waitFor();
  await desenhar(cli, '#bol-quadro');
  await cli.click('#bol-assinar');
  await cli.locator('#bol-msg', { hasText: 'nome' }).waitFor();
  await cli.fill('#bol-nome', 'Assinante Portal');
  await cli.click('#bol-assinar');
  await cli.locator('#bol-msg', { hasText: 'Boletim assinado' }).waitFor();
  await cli.locator('#bol-situacao', { hasText: 'Assinado por Assinante Portal' }).waitFor();
  await cli.locator('#t-bol', { hasText: 'Assinado' }).waitFor();
  assert.ok(await cli.locator('#f-bol').isHidden(), 'assinado: o quadro some');
  assert.ok(await cli.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'a página não rola de lado no celular');
  // o escritório, com o boletim aberto, vê a assinatura chegar (o aviso ao vivo traz o registro gravado no servidor)
  await esperarTexto(esc, '#bol-ver', 'Assinado por Assinante Portal');
  assert.ok((await esc.textContent('#bol-ver')).includes('pelo Portal do cliente'));
  const b = await esc.evaluate(() => D.boletins.get('bol-p1'));
  assert.deepStrictEqual([b.situacao, b.assinatura.nome, b.assinatura.origem], ['assinado', 'Assinante Portal', 'portal']);
  assert.match(b.assinatura.imagem, /^data:image\/png;base64,/);
  assert.match(b.assinatura.ip, /127\.0\.0\.1/);

  // o outro cliente só vê o dele
  await cli.click('#sair');
  await cli.locator('#f').waitFor();
  await entrar('outra', senhaB);
  await cli.locator('#t-bol', { hasText: 'BM-2026-104' }).waitFor();
  assert.ok(!(await cli.textContent('#t-bol')).includes('BM-2026-101'));
  assert.ok(await cli.locator('#bol-ver').isHidden(), 'o boletim aberto do outro não fica na tela');
});
