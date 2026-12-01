'use strict';
/* Testes de tela do Contrato mensal de locação (Playwright): a aba Contratos do Controle de Operação cadastra
   o contrato, mostra o fechamento mês a mês e recebe o mês; o Financeiro e o Boletim deixam de fora as
   operações de dentro do contrato. Rodar: node --test painel/testes/contratos-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. Nomes e placas inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test roda os arquivos ao mesmo tempo: 46 portas depois da do telas.test.js
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 46;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-contratos-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));
fs.copyFileSync(path.join(RAIZ, 'financeiro', 'financeiro.html'), path.join(PUBLICO, 'financeiro.html'));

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
async function logado() {
  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 } });
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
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
const contas = async ctx => (await pedir(ctx, 'GET', '/financeiro/api/contas')).contas;
/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const brl = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n).replace(/\s/g, ' ');
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.replace(/\s/g, ' ').includes(x); }, trecho, { timeout: 15000 });
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout });
const salvar = p => p.click('#f-ctr button[type="submit"]');

/* O caso montado à mão, em meses que já acabaram:
   setembro de 2026: 16 a 30 = 15 de 30 dias → mensal 4.500 e 30 h incluídas; usou 20 h → 4.500, vence 10/10/2026.
   outubro: inteiro → 9.000 e 60 h; usou 50 + 15,5 = 65,5 h → 5,5 h × 200 = 1.100 → 10.100, vence 10/11/2026. */
teste('aba Contratos: cadastra, fecha mês a mês (proporcional e hora excedente), vira conta no Financeiro e recebe; a operação de dentro fica "No contrato"', async () => {
  const ctx = await logado();
  await gravar(ctx, 'caminhoes', { id: 'cam-c1', placa: 'CTR1A11', situacao: 'ativo' });
  await gravar(ctx, 'caminhoes', { id: 'cam-c2', placa: 'CTR2B22', situacao: 'ativo' });
  const op = (id, data, extra) => gravar(ctx, 'km', Object.assign({ id, data, caminhaoId: 'cam-c1', cliente: 'Cliente Exemplo', kmInicial: 1, kmFinal: 2, usouMunck: true, valor: null, pago: false }, extra));
  await op('k-set', '2026-09-20', { horimetroInicial: 100, horimetroFinal: 120, valor: 800 });
  await op('k-out1', '2026-10-05', { cliente: 'cliente  exemplo', horimetroInicial: 120, horimetroFinal: 170 });
  await op('k-out2', '2026-10-25', { horimetroInicial: 170, horimetroFinal: 185.5 });
  await op('k-antes', '2026-09-10', { usouMunck: false, horimetroInicial: null, horimetroFinal: null, valor: 700 });
  await op('k-outro', '2026-10-07', { caminhaoId: 'cam-c2', valor: 500, horimetroInicial: 0, horimetroFinal: 30 });

  const p = await abrir(ctx, '/operacao/');
  await p.click('.aba[data-aba="contratos"]');
  await p.waitForFunction(() => location.hash === '#contratos');
  await esperarTexto(p, '#t-ctr', 'Nenhum contrato');
  await p.click('[data-acao="abrir-form"][data-form="f-ctr"]');
  assert.strictEqual(await p.getAttribute('#ctr-cliente', 'list'), 'lista-clientes', 'a mesma lista de clientes');
  assert.strictEqual(await p.inputValue('#ctr-dia'), '10', 'vence no dia 10 do mês seguinte, se ninguém mudar');
  await p.fill('#ctr-cliente', '');
  await salvar(p);
  await esperarTexto(p, '#f-ctr .f-msg', 'Escreva o cliente');
  await p.fill('#ctr-cliente', 'Cliente Exemplo');
  await p.selectOption('#ctr-cam', 'cam-c1');
  await p.fill('#ctr-inicio', '2026-09-16');
  await p.fill('#ctr-fim', '2026-09-01');
  await salvar(p);
  await esperarTexto(p, '#f-ctr .f-msg', 'antes do início');
  await p.fill('#ctr-fim', '2026-10-31');
  await salvar(p);
  await esperarTexto(p, '#f-ctr .f-msg', 'valor mensal');
  await p.fill('#ctr-mensal', '9.000,00');
  await p.fill('#ctr-horas', '60');
  await p.fill('#ctr-hora', '200,00');
  await salvar(p);
  await esperarToast(p, 'Contrato salvo');
  const [ctr] = (await dados(ctx)).contratos;
  assert.deepStrictEqual([ctr.cliente, ctr.caminhaoId, ctr.inicio, ctr.fim, ctr.valorMensal, ctr.horasIncluidas, ctr.valorHoraExcedente, ctr.diaVencimento],
    ['Cliente Exemplo', 'cam-c1', '2026-09-16', '2026-10-31', 9000, 60, 200, 10]);
  await esperarTexto(p, `#t-ctr tr[data-ctr="${ctr.id}"]`, 'Encerrado');

  // o fechamento mês a mês
  await p.click(`[data-acao="ctr-abrir"][data-ctr="${ctr.id}"]`);
  await p.waitForSelector('#t-ctr-meses tr[data-mes="2026-10"]');
  const cel = (mes, c) => p.$eval(`#t-ctr-meses tr[data-mes="${mes}"] td[data-c="${c}"]`, el => el.textContent.replace(/\s/g, ' ').trim());
  const linha = async mes => { const o = {}; for (const c of ['dias', 'mensal', 'incluidas', 'usadas', 'excedente', 'valor', 'vence']) o[c] = await cel(mes, c); return o; };
  assert.deepStrictEqual(await linha('2026-09'), { dias: '15 de 30', mensal: brl(4500), incluidas: '30 h', usadas: '20 h', excedente: '—', valor: brl(4500), vence: '10/10/2026' }, 'primeiro mês pela metade');
  assert.deepStrictEqual(await linha('2026-10'), { dias: '31 de 31', mensal: brl(9000), incluidas: '60 h', usadas: '65,5 h', excedente: '5,5 h', valor: brl(10100), vence: '10/11/2026' }, 'hora excedente');
  assert.strictEqual(await p.locator('#t-ctr-meses tbody tr').count(), 2, 'até o fim do contrato');
  await esperarTexto(p, '#t-ctr-meses tr[data-mes="2026-09"]', 'Vencido');

  // Financeiro: um a receber por mês fechado, com o mesmo valor; a operação de dentro não vira conta
  let cs = await contas(ctx);
  const doCtr = mes => cs.find(c => c.id === `auto:operacao:contratos:${ctr.id}:${mes}`);
  assert.deepStrictEqual([doCtr('2026-09').valor, doCtr('2026-09').vencimento, doCtr('2026-10').valor, doCtr('2026-10').vencimento], [4500, '2026-10-10', 10100, '2026-11-10']);
  assert.deepStrictEqual(cs.filter(c => c.id.startsWith('auto:operacao:km:')).map(c => c.id).sort(), ['auto:operacao:km:k-antes', 'auto:operacao:km:k-outro']);

  // recebe outubro com a data escolhida; desfazer volta
  await p.fill('#t-ctr-meses tr[data-mes="2026-10"] input.ctr-data', '2026-11-12');
  await p.click('#t-ctr-meses tr[data-mes="2026-10"] [data-acao="ctr-recebido"]');
  await esperarToast(p, 'recebido');
  await esperarTexto(p, '#t-ctr-meses tr[data-mes="2026-10"]', 'Recebido em 12/11/2026');
  assert.deepStrictEqual((await dados(ctx)).contratos[0].recebidos, { '2026-10': '2026-11-12' });
  cs = await contas(ctx);
  assert.deepStrictEqual([doCtr('2026-10').situacao, doCtr('2026-10').pagoEm, doCtr('2026-09').situacao], ['paga', '2026-11-12', 'aberta']);
  await p.click('#t-ctr-meses tr[data-mes="2026-10"] [data-acao="ctr-desfazer"]');
  await esperarTexto(p, '#t-ctr-meses tr[data-mes="2026-10"]', 'Vencido');
  assert.deepStrictEqual((await dados(ctx)).contratos[0].recebidos, {});

  // no Financeiro, a conta do contrato só leva ao Controle: recebe-se no contrato
  const f = await abrir(ctx, '/financeiro/');
  const acoes = await f.waitForFunction(id => S.porId.has(id) && acoesHTML(S.porId.get(id)), `auto:operacao:contratos:${ctr.id}:2026-10`, { timeout: 15000 }).then(h => h.jsonValue());
  assert.match(acoes, /Abrir no Controle/);
  assert.doesNotMatch(acoes, /A prazo|Receber/);
  await f.close();

  // Operação: a de dentro do contrato aparece "No contrato" e não soma no a receber
  await p.click('.aba[data-aba="operacao"]');
  await p.selectOption('#fk-mes', 'todos');
  await esperarTexto(p, '#t-km', 'No contrato');
  assert.strictEqual(await p.locator('#t-km .pill', { hasText: 'No contrato' }).count(), 3);
  assert.strictEqual(await p.locator('#t-km .pill', { hasText: 'A receber' }).count(), 2);
  await esperarTexto(p, '#km-resumo', `(${brl(1200)} a receber)`);

  // Boletim: as operações do contrato ficam de fora (o contrato cobra por elas)
  await p.click('.aba[data-aba="boletins"]');
  await p.fill('#bol-cliente', 'Cliente Exemplo');
  await p.fill('#bol-de', '2026-09-01');
  await p.fill('#bol-ate', '2026-10-31');
  await p.click('#f-bol button[type="submit"]');
  await esperarToast(p, `2 operações, ${brl(1200)}`);
  assert.deepStrictEqual((await dados(ctx)).boletins[0].linhas.map(l => l.kmId).sort(), ['k-antes', 'k-outro']);

  // um caminhão não fica em dois contratos ao mesmo tempo; o contrato que começa hoje fica em andamento, sem conta
  await p.click('.aba[data-aba="contratos"]');
  await p.click('[data-acao="abrir-form"][data-form="f-ctr"]');
  await p.fill('#ctr-cliente', 'Outro Cliente Teste');
  await p.selectOption('#ctr-cam', 'cam-c1');
  await p.fill('#ctr-inicio', '2026-10-01');
  await p.fill('#ctr-mensal', '5.000,00');
  await salvar(p);
  await esperarTexto(p, '#f-ctr .f-msg', 'já tem contrato');
  await p.selectOption('#ctr-cam', 'cam-c2');
  await p.fill('#ctr-inicio', dia(0));
  await salvar(p);
  await esperarToast(p, 'Contrato salvo');
  const novo = (await dados(ctx)).contratos.find(c => c.id !== ctr.id);
  await esperarTexto(p, `#t-ctr tr[data-ctr="${novo.id}"]`, 'Ativo');
  await p.click(`[data-acao="ctr-abrir"][data-ctr="${novo.id}"]`);
  await esperarTexto(p, `#t-ctr-meses tr[data-mes="${dia(0).slice(0, 7)}"]`, 'Em andamento');
  assert.ok(!(await contas(ctx)).some(c => c.id.includes(`:contratos:${novo.id}:`)), 'o mês que não acabou não vira conta');
});
