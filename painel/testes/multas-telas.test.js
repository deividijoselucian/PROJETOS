'use strict';
/* Testes de tela da Central de multas do DECONTO (Playwright): lançar a multa com o motorista sugerido,
   prazo de indicação do condutor, avisos no Painel, pontos de 12 meses, lista com filtros, Excel e a
   conta a pagar no Financeiro. Rodar: node --test painel/testes/multas-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test roda os arquivos ao mesmo tempo: seis portas depois da do telas.test.js
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 6;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-multas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));
fs.copyFileSync(path.join(RAIZ, 'financeiro', 'financeiro.html'), path.join(PUBLICO, 'financeiro.html'));
const ARQ_PDF = path.join(tmp, 'notificacao.pdf');
fs.writeFileSync(ARQ_PDF, Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'));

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
async function logado(opc = {}) {
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }, opc));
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
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
const gravar = (ctx, sis, col, obj) => pedir(ctx, 'PUT', `/${sis}/api/dados/${col}/${obj.id}`, obj);
const multasGravadas = async ctx => (await pedir(ctx, 'GET', '/frota/api/dados')).multas;
/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const semEspaco = s => String(s).replace(/\s+/g, ' ');
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.includes(x); }, trecho, { timeout: 15000 });
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout });
const caminhao = (id, placa, extra) => Object.assign({ id, placa, tipo: 'Truck', situacao: 'rodando', categoria: '', empresa: 'Transportes Exemplo', criadoEm: '2026-11-01T10:00:00.000Z' }, extra);
const motorista = (id, nome) => ({ id, nome, categoria: 'E', situacao: 'ativo' });
const multa = (id, extra) => Object.assign({ id, veiculoTipo: 'caminhao', veiculoId: 'cam-mu3', data: dia(-60), hora: '10:00', local: 'BR-000 km 1', ait: id.toUpperCase(), orgao: 'PRF', infracao: 'Infração de teste', gravidade: 'media',
  valor: 130.16, chegouEm: '', vencimento: '', motoristaId: '', quemPaga: 'empresa', situacao: 'indicado', pagoEm: '', valorPago: null, obs: '', arquivo: null, criadoEm: '2026-11-01T10:00:00.000Z' }, extra);

teste('lançar multa: motorista pelo dia lançado, prazo de indicação 30 dias depois da notificação, PDF e lista', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'motoristas', motorista('mot-mu-dia', 'Motorista Do Dia'));
  await gravar(ctx, 'frota', 'motoristas', motorista('mot-mu-fixo', 'Motorista Fixo Um'));
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-mu1', 'MUA1A01', { motoristaId: 'mot-mu-fixo' }));
  await gravar(ctx, 'frota', 'dias', { id: 'dia-mu1', data: dia(-10), caminhaoId: 'cam-mu1', motoristaId: 'mot-mu-dia', semirreboqueId: '', kmInicial: 1000, kmFinal: 1200 });
  const p = await abrir(ctx, '/frota/#multas');
  await p.selectOption('#mu-veic', 'caminhao:cam-mu1');
  await p.fill('#mu-data', dia(-10));
  assert.strictEqual(await p.inputValue('#mu-mot'), 'mot-mu-dia');
  assert.match(await p.textContent('#mu-mot-dica'), /pelo dia lançado/);
  await p.fill('#mu-hora', '14:35');
  await p.fill('#mu-local', 'BR-000 km 10, Cidade Exemplo');
  await p.fill('#mu-ait', 'AIT-TESTE-001');
  await p.fill('#mu-orgao', 'PRF');
  await p.fill('#mu-infracao', '000-00 Infração de exemplo');
  await p.selectOption('#mu-grav', 'grave');
  await p.fill('#mu-valor', '195,23');
  await p.fill('#mu-chegou', dia(-5));
  assert.match(await p.textContent('#mu-prazo-dica'), new RegExp('até ' + br(dia(25))), 'o prazo aparece no formulário');
  await p.fill('#mu-venc', dia(20));
  await p.setInputFiles('#mu-arquivo', ARQ_PDF);
  await p.click('#f-multa button[type="submit"]');
  await esperarToast(p, 'Multa salva');
  const m = (await multasGravadas(ctx)).find(x => x.ait === 'AIT-TESTE-001');
  assert.ok(m, 'gravada');
  assert.deepStrictEqual([m.veiculoTipo, m.veiculoId, m.data, m.hora, m.motoristaId, m.gravidade, m.valor, m.chegouEm, m.vencimento, m.quemPaga, m.situacao],
    ['caminhao', 'cam-mu1', dia(-10), '14:35', 'mot-mu-dia', 'grave', 195.23, dia(-5), dia(20), 'empresa', 'aguardando']);
  assert.strictEqual(m.arquivo && m.arquivo.onde, 'servidor', 'PDF no servidor');
  await esperarTexto(p, '#t-multas', 'AIT-TESTE-001');
  const linha = semEspaco(await p.textContent('#t-multas'));
  assert.match(linha, /MUA1A01.*Motorista Do Dia.*000-00 Infração de exemplo.*Grave · 5 pontos.*R\$\s?195,23/);
  assert.match(linha, new RegExp('Indicar até ' + br(dia(25))));
  assert.match(linha, /Ver PDF/);
  // corrigir: a situação "Paga" mostra a data e o valor pagos
  await p.click(`#t-multas [data-acao="editar"][data-alvo="multas:${m.id}"]`);
  assert.strictEqual(await p.inputValue('#mu-veic'), 'caminhao:cam-mu1');
  assert.strictEqual(await p.isVisible('#mu-pago-em'), false);
  await p.selectOption('#mu-sit', 'indicado');
  await p.click('#f-multa button[type="submit"]');
  await esperarToast(p, 'Multa salva');
  assert.strictEqual((await multasGravadas(ctx)).find(x => x.id === m.id).situacao, 'indicado');
  await esperarTexto(p, '#t-multas', 'Condutor indicado');
  assert.doesNotMatch(semEspaco(await p.textContent('#t-multas')), /Indicar até/, 'indicado: o prazo some');
});

teste('motorista sugerido pela operação ou pela agenda do Controle, senão o fixo; a escolha da pessoa fica', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'motoristas', motorista('mot-mu-ag', 'Motorista Da Agenda'));
  await gravar(ctx, 'frota', 'motoristas', motorista('mot-mu-op', 'Motorista Da Operacao'));
  await gravar(ctx, 'frota', 'motoristas', motorista('mot-mu-fixo2', 'Motorista Fixo Dois'));
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-mu2', 'MUB2B02', { motoristaId: 'mot-mu-fixo2' }));
  // no Controle: o caminhão com outro id (vale a placa) e o motorista com outro id (vale o nome)
  await gravar(ctx, 'operacao', 'caminhoes', { id: 'op-cam-mu2', placa: 'MUB2B02', situacao: 'rodando' });
  await gravar(ctx, 'operacao', 'motoristas', { id: 'op-mot-ag', nome: 'motorista da agenda ', situacao: 'ativo' });
  await gravar(ctx, 'operacao', 'agenda', { id: 'ag-mu1', data: dia(-8), dataFim: dia(-6), caminhaoId: 'op-cam-mu2', motoristaId: 'op-mot-ag', situacao: 'agendado' });
  await gravar(ctx, 'operacao', 'agenda', { id: 'ag-mu2', data: dia(-12), caminhaoId: 'op-cam-mu2', motoristaId: 'op-mot-ag', situacao: 'cancelado' });
  await gravar(ctx, 'operacao', 'km', { id: 'op-mu1', data: dia(-3), caminhaoId: 'cam-mu2', motoristaId: 'mot-mu-op', kmInicial: 10, kmFinal: 20 });
  const p = await abrir(ctx, '/frota/#multas');
  await p.waitForFunction(() => CK.controle && CK.controle.agenda.length > 0, null, { timeout: 10000 });
  await p.selectOption('#mu-veic', 'caminhao:cam-mu2');
  const sugestao = async data => { await p.fill('#mu-data', data); return [await p.inputValue('#mu-mot'), semEspaco(await p.textContent('#mu-mot-dica'))]; };
  let [id, dica] = await sugestao(dia(-7));
  assert.strictEqual(id, 'mot-mu-ag', 'agenda de vários dias, pela placa e pelo nome');
  assert.match(dica, /pela agenda do Controle/);
  [id, dica] = await sugestao(dia(-3));
  assert.strictEqual(id, 'mot-mu-op');
  assert.match(dica, /pela operação do Controle/);
  [id, dica] = await sugestao(dia(-12));
  assert.strictEqual(id, 'mot-mu-fixo2', 'agenda cancelada não conta');
  assert.match(dica, /motorista fixo — confira/);
  // a pessoa troca: mudar a data não passa por cima
  await p.selectOption('#mu-mot', 'mot-mu-ag');
  assert.strictEqual(await p.textContent('#mu-mot-dica'), '');
  [id] = await sugestao(dia(-3));
  assert.strictEqual(id, 'mot-mu-ag');
});

teste('avisos no Painel: indicação e boleto vencendo e vencidos; pontos de 12 meses com o limite das Configurações', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'motoristas', motorista('mot-mu-pts', 'Motorista Pontuado'));
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-mu3', 'MUC3C03'));
  for (const m of [
    multa('mu-ind-breve', { situacao: 'aguardando', chegouEm: dia(-25) }),
    multa('mu-ind-venc', { situacao: 'aguardando', chegouEm: dia(-31) }),
    multa('mu-ind-ok', { situacao: 'indicado', chegouEm: dia(-40) }),
    multa('mu-bol-breve', { vencimento: dia(3) }),
    multa('mu-bol-venc', { situacao: 'recurso', vencimento: dia(-2) }),
    multa('mu-bol-paga', { situacao: 'paga', vencimento: dia(-2), pagoEm: dia(-3) }),
    multa('mu-bol-canc', { situacao: 'cancelada', vencimento: dia(-2), chegouEm: dia(-31) }),
    // pontos: 4 gravíssimas (28) + 1 média (4) = 32; fora dos 12 meses e cancelada não contam
    ...[1, 2, 3, 4].map(i => multa('mu-pts-' + i, { motoristaId: 'mot-mu-pts', gravidade: 'gravissima', data: dia(-30 * i) })),
    multa('mu-pts-5', { motoristaId: 'mot-mu-pts', gravidade: 'media', data: dia(-200) }),
    multa('mu-pts-velha', { motoristaId: 'mot-mu-pts', gravidade: 'gravissima', data: dia(-400) }),
    multa('mu-pts-canc', { motoristaId: 'mot-mu-pts', gravidade: 'gravissima', data: dia(-10), situacao: 'cancelada' }),
  ]) await gravar(ctx, 'frota', 'multas', m);
  const p = await abrir(ctx, '/frota/#painel');
  await esperarTexto(p, '#alertas', 'MU-IND-BREVE');
  const al = semEspaco(await p.textContent('#alertas'));
  assert.match(al, new RegExp('Indicação do condutor da multa MU-IND-BREVE do MUC3C03.*vence em 5 dias \\(' + br(dia(5)) + '\\)'));
  assert.match(al, new RegExp('Indicação do condutor da multa MU-IND-VENC do MUC3C03.*venceu em ' + br(dia(-1))));
  assert.match(al, new RegExp('Boleto da multa MU-BOL-BREVE do MUC3C03.*vence em 3 dias'));
  assert.match(al, new RegExp('Boleto da multa MU-BOL-VENC do MUC3C03.*venceu em ' + br(dia(-2))));
  assert.doesNotMatch(al, /MU-IND-OK|MU-BOL-PAGA|MU-BOL-CANC/);
  assert.match(al, /Motorista Pontuado tem 32 pontos em multas nos últimos 12 meses/);
  // a aba mostra os pontos de cada motorista
  await p.evaluate(() => { location.hash = 'multas'; });
  await esperarTexto(p, '#t-mu-pontos', 'Motorista Pontuado');
  assert.match(semEspaco(await p.textContent('#t-mu-pontos')), /Motorista Pontuado.*5.*32/);
  // limite das Configurações
  await p.evaluate(() => { location.hash = 'frota'; });
  assert.strictEqual(await p.inputValue('#cfg-pontos'), '30');
  await p.fill('#cfg-pontos', '33');
  await p.click('#f-config button[type="submit"]');
  await esperarToast(p, 'Configurações salvas');
  assert.strictEqual((await pedir(ctx, 'GET', '/frota/api/dados')).config.find(x => x.id === 'multas').limitePontos, 33);
  await p.evaluate(() => { location.hash = 'painel'; });
  await esperarTexto(p, '#alertas', 'MU-IND-BREVE');
  assert.doesNotMatch(semEspaco(await p.textContent('#alertas')), /Motorista Pontuado/, '32 pontos não chega a 33');
  await gravar(ctx, 'frota', 'config', { id: 'multas', limitePontos: 30 });
});

teste('lista: filtros por situação, motorista, veículo e período; Excel das multas da tela', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'motoristas', motorista('mot-mu-f1', 'Motorista Filtro'));
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-mu4', 'MUD4D04'));
  await gravar(ctx, 'frota', 'semirreboques', { id: 'sr-mu4', placa: 'MUE5E05', tipo: 'Graneleiro', situacao: 'rodando', empresa: 'Transportes Exemplo' });
  for (const m of [
    multa('mu-f-a', { veiculoId: 'cam-mu4', motoristaId: 'mot-mu-f1', situacao: 'paga', data: dia(-50) }),
    multa('mu-f-b', { veiculoId: 'cam-mu4', situacao: 'recurso', data: dia(-5) }),
    multa('mu-f-c', { veiculoTipo: 'semirreboque', veiculoId: 'sr-mu4', motoristaId: 'mot-mu-f1', data: dia(-5) }),
  ]) await gravar(ctx, 'frota', 'multas', m);
  const p = await abrir(ctx, '/frota/#multas');
  await esperarTexto(p, '#t-multas', 'MU-F-C');
  const aits = () => p.$$eval('#t-multas tbody tr', ls => ls.map(l => (l.textContent.match(/MU-F-[A-C]/) || [''])[0]).filter(Boolean).sort());
  await p.selectOption('#fmu-veic', 'caminhao:cam-mu4');
  await p.waitForFunction(() => !document.querySelector('#t-multas').textContent.includes('MU-F-C'));
  assert.deepStrictEqual(await aits(), ['MU-F-A', 'MU-F-B']);
  await p.selectOption('#fmu-sit', 'recurso');
  await p.waitForFunction(() => !document.querySelector('#t-multas').textContent.includes('MU-F-A'));
  assert.deepStrictEqual(await aits(), ['MU-F-B']);
  await p.selectOption('#fmu-sit', '');
  await p.selectOption('#fmu-veic', '');
  await p.selectOption('#fmu-mot', 'mot-mu-f1');
  await p.waitForFunction(() => !document.querySelector('#t-multas').textContent.includes('MU-F-B'));
  assert.deepStrictEqual(await aits(), ['MU-F-A', 'MU-F-C']);
  await p.fill('#fmu-ini', dia(-10));
  await p.fill('#fmu-fim', dia(0));
  await p.waitForFunction(() => !document.querySelector('#t-multas').textContent.includes('MU-F-A'));
  assert.deepStrictEqual(await aits(), ['MU-F-C']);
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="multas-excel"]')]);
  assert.match(baixado.suggestedFilename(), /^multas-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const xlsx = await p.evaluate(async () => new TextDecoder().decode(new Uint8Array(await planilhaMultas().arrayBuffer())));
  assert.match(xlsx, /MU-F-C/);
  assert.doesNotMatch(xlsx, /MU-F-A|MU-F-B/, 'só as da tela');
  assert.match(xlsx, /MUE5E05/);
});

teste('Financeiro: a multa da empresa é conta a pagar que se paga no DECONTO', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-mu6', 'MUF6F06', { empresa: 'Transportes Exemplo' }));
  await gravar(ctx, 'frota', 'multas', multa('mu-fin', { veiculoId: 'cam-mu6', valor: 293.47, vencimento: dia(0), infracao: 'Infração do Financeiro' }));
  await gravar(ctx, 'frota', 'multas', multa('mu-fin-mot', { veiculoId: 'cam-mu6', valor: 88.38, vencimento: dia(0), quemPaga: 'motorista' }));
  const f = await abrir(ctx, '/financeiro/');
  const sel = '#t-contas tr[data-conta="auto:frota:multas:mu-fin"]';
  await f.waitForSelector(sel);
  assert.match(semEspaco(await f.textContent(sel)), /Multa · Infração do Financeiro · MUF6F06.*Transportes Exemplo.*Multas.*R\$\s?293,47/);
  assert.strictEqual(await f.locator(sel + ' [data-acao="prazo"]').count(), 0, 'sem "A prazo": paga-se na multa');
  assert.strictEqual(await f.getAttribute(sel + ' a.origem', 'href'), '/frota/#multas');
  assert.strictEqual(await f.locator('[data-conta="auto:frota:multas:mu-fin-mot"]').count(), 0, 'a do motorista não entra');
  // marcar paga no DECONTO
  const p = await abrir(ctx, '/frota/#multas');
  await p.click('#t-multas [data-acao="editar"][data-alvo="multas:mu-fin"]');
  await p.selectOption('#mu-sit', 'paga');
  assert.strictEqual(await p.inputValue('#mu-pago-em'), '', 'em branco: fica a data de hoje');
  await p.fill('#mu-valor-pago', '234,78');
  await p.click('#f-multa button[type="submit"]');
  await esperarToast(p, 'Multa salva');
  const m = (await multasGravadas(ctx)).find(x => x.id === 'mu-fin');
  assert.deepStrictEqual([m.situacao, m.pagoEm, m.valorPago], ['paga', dia(0), 234.78]);
  await esperarTexto(f, sel, 'Paga em');
  assert.match(semEspaco(await f.textContent(sel)), /pago R\$\s?234,78/);
});

teste('celular 390px: aba Multas sem rolagem para o lado', async () => {
  const ctx = await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const p = await abrir(ctx, '/frota/#multas');
  await esperarTexto(p, '#t-multas', 'MU-F-C');
  await p.waitForTimeout(300);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 390);
});
