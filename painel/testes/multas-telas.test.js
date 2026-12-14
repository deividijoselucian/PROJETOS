'use strict';
/* Testes de tela das Multas, que foram do DECONTO para o RH (Playwright): lançar a multa com o motorista sugerido
   (pelo dia do DECONTO, pela operação ou pela agenda do Controle, senão o fixo), prazo de indicação do condutor,
   avisos, pontos de 12 meses e o limite, lista com filtros, Excel, a conta a pagar no Financeiro, as multas antigas
   que ficaram no DECONTO e o RH sem acesso ao DECONTO. Rodar: node --test painel/testes/multas-telas.test.js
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
const PUBLICO = path.join(tmp, 'publico'), DADOS = path.join(tmp, 'data');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.mkdirSync(DADOS, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'rh', 'rh.html'), path.join(PUBLICO, 'rh.html'));
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));
fs.copyFileSync(path.join(RAIZ, 'financeiro', 'financeiro.html'), path.join(PUBLICO, 'financeiro.html'));
const ARQ_PDF = path.join(tmp, 'notificacao.pdf');
fs.writeFileSync(ARQ_PDF, Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'));

/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const semEspaco = s => String(s).replace(/\s+/g, ' ');
const caminhao = (id, placa, extra) => Object.assign({ id, placa, tipo: 'Truck', situacao: 'rodando', categoria: '', empresa: 'Transportes Exemplo', criadoEm: '2026-11-01T10:00:00.000Z' }, extra);
const motorista = (id, nome) => ({ id, nome, categoria: 'E', situacao: 'ativo' });
const multa = (id, extra) => Object.assign({ id, veiculoTipo: 'caminhao', veiculoId: 'cam-mu3', data: dia(-60), hora: '10:00', local: 'BR-000 km 1', ait: id.toUpperCase(), orgao: 'PRF', infracao: 'Infração de teste', gravidade: 'media',
  valor: 130.16, chegouEm: '', vencimento: '', motoristaId: '', quemPaga: 'empresa', situacao: 'indicado', pagoEm: '', valorPago: null, obs: '', arquivo: null, criadoEm: '2026-11-01T10:00:00.000Z' }, extra);
// uma multa antiga, gravada no DECONTO antes da mudança (hoje ninguém grava multa lá): o RH mostra e o Financeiro conta
fs.writeFileSync(path.join(DADOS, 'frota.json'), JSON.stringify({
  caminhoes: { 'cam-ant': caminhao('cam-ant', 'MUG7G07', { empresa: 'Transportes Exemplo' }) },
  multas: { 'mu-antiga': multa('mu-antiga', { veiculoId: 'cam-ant', valor: 77.31, vencimento: dia(40), situacao: 'aguardando', infracao: 'Infração antiga' }) },
}));

let proc = null, navegador = null, testeAtual = '';
const errosDePagina = [], abertos = [];
function subir() {
  return new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: SENHA, PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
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
async function logado(opc = {}, usuario = 'admin', senha = SENHA) {
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }, opc));
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  const r = await ctx.request.post(BASE + '/api/entrar', { data: { usuario, senha } });
  assert.strictEqual(r.status(), 200, 'login pela API');
  return ctx;
}
async function abrir(ctx, rota) {
  const p = await ctx.newPage();
  await p.goto(BASE + rota);
  await p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
  return p;
}
// o RH leu o DECONTO e o Controle (ou ficou sem eles)
const leuOsOutros = p => p.waitForFunction(() => MUL.frota !== undefined && MUL.operacao !== undefined, null, { timeout: 10000 });
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
const gravar = (ctx, sis, col, obj) => pedir(ctx, 'PUT', `/${sis}/api/dados/${col}/${obj.id}`, obj);
const multasGravadas = async ctx => (await pedir(ctx, 'GET', '/rh/api/dados')).multas;
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.includes(x); }, trecho, { timeout: 15000 });
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout });

teste('a aba Multas está no RH; o DECONTO não tem mais a aba nem grava multa', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/');
  await p.click('nav.abas [data-aba="multas"]');
  await p.waitForSelector('#v-multas:not([hidden])');
  const f = await abrir(ctx, '/frota/');
  assert.strictEqual(await f.locator('.aba[data-aba="multas"]').count(), 0, 'sem a aba no DECONTO');
  assert.strictEqual(await f.locator('#f-multa, #cfg-pontos').count(), 0, 'sem o formulário e sem o limite nas Configurações');
  const r = await ctx.request.fetch(BASE + '/frota/api/dados/multas/mu-nova', { method: 'PUT', data: multa('mu-nova') });
  assert.strictEqual(r.status(), 400, 'multas saíram das coleções do DECONTO');
});

teste('lançar multa: motorista pelo dia do DECONTO, prazo de indicação 30 dias depois da notificação, PDF nos arquivos do RH e lista', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'motoristas', motorista('mot-mu-dia', 'Motorista Do Dia'));
  await gravar(ctx, 'frota', 'motoristas', motorista('mot-mu-fixo', 'Motorista Fixo Um'));
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-mu1', 'MUA1A01', { motoristaId: 'mot-mu-fixo' }));
  await gravar(ctx, 'frota', 'dias', { id: 'dia-mu1', data: dia(-10), caminhaoId: 'cam-mu1', motoristaId: 'mot-mu-dia', semirreboqueId: '', kmInicial: 1000, kmFinal: 1200 });
  const p = await abrir(ctx, '/rh/#multas');
  await leuOsOutros(p);
  await p.selectOption('#mul-veic', 'caminhao:cam-mu1');
  await p.fill('#mul-data', dia(-10));
  assert.strictEqual(await p.inputValue('#mul-mot'), 'mot-mu-dia');
  assert.match(await p.textContent('#mul-mot-dica'), /pelo dia lançado/);
  await p.fill('#mul-hora', '14:35');
  await p.fill('#mul-local', 'BR-000 km 10, Cidade Exemplo');
  await p.fill('#mul-ait', 'AIT-TESTE-001');
  await p.fill('#mul-orgao', 'PRF');
  await p.fill('#mul-infracao', '000-00 Infração de exemplo');
  await p.selectOption('#mul-grav', 'grave');
  await p.fill('#mul-valor', '195,23');
  await p.fill('#mul-chegou', dia(-5));
  assert.match(await p.textContent('#mul-prazo-dica'), new RegExp('até ' + br(dia(25))), 'o prazo aparece no formulário');
  await p.fill('#mul-venc', dia(20));
  await p.setInputFiles('#mul-arquivo', ARQ_PDF);
  await p.click('#mul-f-multa button[type="submit"]');
  await esperarToast(p, 'Multa salva');
  const m = (await multasGravadas(ctx)).find(x => x.ait === 'AIT-TESTE-001');
  assert.ok(m, 'gravada no RH');
  assert.deepStrictEqual([m.veiculoTipo, m.veiculoId, m.data, m.hora, m.motoristaId, m.gravidade, m.valor, m.chegouEm, m.vencimento, m.quemPaga, m.situacao],
    ['caminhao', 'cam-mu1', dia(-10), '14:35', 'mot-mu-dia', 'grave', 195.23, dia(-5), dia(20), 'empresa', 'aguardando']);
  assert.strictEqual(m.arquivo && m.arquivo.onde, 'servidor', 'PDF no servidor');
  assert.strictEqual((await ctx.request.get(BASE + '/rh/api/arquivos/' + m.arquivo.id)).status(), 200, 'nos arquivos do RH');
  await esperarTexto(p, '#mul-t-multas', 'AIT-TESTE-001');
  const linha = semEspaco(await p.textContent('#mul-t-multas'));
  assert.match(linha, /MUA1A01.*Motorista Do Dia.*000-00 Infração de exemplo.*Grave · 5 pontos.*R\$\s?195,23/);
  assert.match(linha, new RegExp('Indicar até ' + br(dia(25))));
  assert.match(linha, /Ver PDF/);
  // corrigir: a situação "Paga" mostra a data e o valor pagos
  await p.click(`#mul-t-multas [data-acao="mul-editar"][data-id="${m.id}"]`);
  assert.strictEqual(await p.inputValue('#mul-veic'), 'caminhao:cam-mu1');
  assert.strictEqual(await p.inputValue('#mul-valor'), '195,23');
  assert.strictEqual(await p.isVisible('#mul-pago-em'), false);
  await p.selectOption('#mul-sit', 'indicado');
  await p.click('#mul-f-multa button[type="submit"]');
  await esperarToast(p, 'Multa salva');
  const depois = (await multasGravadas(ctx)).find(x => x.id === m.id);
  assert.deepStrictEqual([depois.situacao, depois.arquivo.id], ['indicado', m.arquivo.id], 'o arquivo fica');
  await esperarTexto(p, '#mul-t-multas', 'Condutor indicado');
  assert.doesNotMatch(semEspaco(await p.textContent('#mul-t-multas')), /Indicar até/, 'indicado: o prazo some');
  // apagar
  p.once('dialog', d => d.accept());
  await p.click(`#mul-t-multas [data-acao="mul-apagar"][data-id="${m.id}"]`);
  await esperarToast(p, 'Multa apagada');
  assert.ok(!(await multasGravadas(ctx)).some(x => x.id === m.id));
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
  const p = await abrir(ctx, '/rh/#multas');
  await p.waitForFunction(() => MUL.operacao && MUL.operacao.agenda.length > 0, null, { timeout: 10000 });
  await p.selectOption('#mul-veic', 'caminhao:cam-mu2');
  const sugestao = async data => { await p.fill('#mul-data', data); return [await p.inputValue('#mul-mot'), semEspaco(await p.textContent('#mul-mot-dica'))]; };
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
  await p.selectOption('#mul-mot', 'mot-mu-ag');
  assert.strictEqual(await p.textContent('#mul-mot-dica'), '');
  [id] = await sugestao(dia(-3));
  assert.strictEqual(id, 'mot-mu-ag');
});

teste('avisos na aba e nos Registros: indicação e boleto vencendo e vencidos; pontos de 12 meses com o limite das Configurações', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'motoristas', motorista('mot-mu-pts', 'Motorista Pontuado'));
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-mu3', 'MUC3C03'));
  const lote = [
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
  ];
  for (const m of lote) await gravar(ctx, 'rh', 'multas', m);
  const p = await abrir(ctx, '/rh/#registros');
  await esperarTexto(p, '#r-multas', 'MU-IND-BREVE');
  for (const sel of ['#r-multas', '#mul-avisos']) {
    if (sel === '#mul-avisos') { await p.click('nav.abas [data-aba="multas"]'); await esperarTexto(p, sel, 'MU-IND-BREVE'); }
    const al = semEspaco(await p.textContent(sel));
    assert.match(al, new RegExp('Indicação do condutor da multa MU-IND-BREVE do MUC3C03.*vence em 5 dias \\(' + br(dia(5)) + '\\)'), sel);
    assert.match(al, new RegExp('Indicação do condutor da multa MU-IND-VENC do MUC3C03.*venceu em ' + br(dia(-1))), sel);
    assert.match(al, new RegExp('Boleto da multa MU-BOL-BREVE do MUC3C03.*vence em 3 dias'), sel);
    assert.match(al, new RegExp('Boleto da multa MU-BOL-VENC do MUC3C03.*venceu em ' + br(dia(-2))), sel);
    assert.doesNotMatch(al, /MU-IND-OK|MU-BOL-PAGA|MU-BOL-CANC/, sel);
    assert.match(al, /Motorista Pontuado tem 32 pontos em multas nos últimos 12 meses/, sel);
  }
  // a aba mostra os pontos de cada motorista
  await esperarTexto(p, '#mul-t-pontos', 'Motorista Pontuado');
  assert.match(semEspaco(await p.textContent('#mul-t-pontos')), /Motorista Pontuado.*5.*32/);
  // o limite, nas Configurações da aba (config/multas do RH)
  await p.click('#mul-config summary');
  assert.strictEqual(await p.inputValue('#mul-limite'), '30');
  await p.fill('#mul-limite', '33');
  await p.click('#mul-f-limite button[type="submit"]');
  await esperarToast(p, '33 pontos');
  assert.strictEqual((await pedir(ctx, 'GET', '/rh/api/dados')).config.find(x => x.id === 'multas').limitePontos, 33);
  await p.waitForFunction(() => !document.querySelector('#mul-avisos').textContent.includes('Motorista Pontuado'));
  assert.match(semEspaco(await p.textContent('#mul-avisos')), /MU-IND-BREVE/, '32 pontos não chega a 33; os prazos continuam');
  await gravar(ctx, 'rh', 'config', { id: 'multas', limitePontos: 30 });
  for (const m of lote) await pedir(ctx, 'DELETE', '/rh/api/dados/multas/' + m.id);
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
  ]) await gravar(ctx, 'rh', 'multas', m);
  const p = await abrir(ctx, '/rh/#multas');
  await leuOsOutros(p);
  await esperarTexto(p, '#mul-t-multas', 'MU-F-C');
  const aits = () => p.$$eval('#mul-t-multas tbody tr', ls => ls.map(l => (l.textContent.match(/MU-F-[A-C]/) || [''])[0]).filter(Boolean).sort());
  await p.selectOption('#mul-filtro-veic', 'caminhao:cam-mu4');
  await p.waitForFunction(() => !document.querySelector('#mul-t-multas').textContent.includes('MU-F-C'));
  assert.deepStrictEqual(await aits(), ['MU-F-A', 'MU-F-B']);
  await p.selectOption('#mul-filtro-sit', 'recurso');
  await p.waitForFunction(() => !document.querySelector('#mul-t-multas').textContent.includes('MU-F-A'));
  assert.deepStrictEqual(await aits(), ['MU-F-B']);
  await p.selectOption('#mul-filtro-sit', '');
  await p.selectOption('#mul-filtro-veic', '');
  await p.selectOption('#mul-filtro-mot', 'mot-mu-f1');
  await p.waitForFunction(() => !document.querySelector('#mul-t-multas').textContent.includes('MU-F-B'));
  assert.deepStrictEqual(await aits(), ['MU-F-A', 'MU-F-C']);
  await p.fill('#mul-filtro-ini', dia(-10));
  await p.fill('#mul-filtro-fim', dia(0));
  await p.waitForFunction(() => !document.querySelector('#mul-t-multas').textContent.includes('MU-F-A'));
  assert.deepStrictEqual(await aits(), ['MU-F-C']);
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="mul-excel"]')]);
  assert.match(baixado.suggestedFilename(), /^multas-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const xlsx = await p.evaluate(async () => new TextDecoder().decode(new Uint8Array(await mulPlanilha().arrayBuffer())));
  assert.match(xlsx, /MU-F-C/);
  assert.doesNotMatch(xlsx, /MU-F-A|MU-F-B/, 'só as da tela');
  assert.match(xlsx, /MUE5E05/);
});

teste('Financeiro: a multa da empresa é conta a pagar que se paga no RH', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-mu6', 'MUF6F06', { empresa: 'Transportes Exemplo' }));
  await gravar(ctx, 'rh', 'multas', multa('mu-fin', { veiculoId: 'cam-mu6', valor: 293.47, vencimento: dia(0), infracao: 'Infração do Financeiro' }));
  await gravar(ctx, 'rh', 'multas', multa('mu-fin-mot', { veiculoId: 'cam-mu6', valor: 88.38, vencimento: dia(0), quemPaga: 'motorista' }));
  const f = await abrir(ctx, '/financeiro/#contas');
  const sel = '#t-contas tr[data-conta="auto:rh:multas:mu-fin"]';
  await f.waitForSelector(sel);
  assert.match(semEspaco(await f.textContent(sel)), /Multa · Infração do Financeiro · MUF6F06.*Transportes Exemplo.*Multas.*R\$\s?293,47/);
  assert.strictEqual(await f.locator(sel + ' [data-acao="prazo"]').count(), 0, 'sem "A prazo": paga-se na multa');
  assert.strictEqual(await f.getAttribute(sel + ' a.origem', 'href'), '/rh/#multas');
  assert.strictEqual((await f.textContent(sel + ' a.origem')).trim(), 'Abrir no RH');
  assert.strictEqual(await f.locator('[data-conta="auto:rh:multas:mu-fin-mot"]').count(), 0, 'a do motorista não entra');
  // marcar paga no RH: o Financeiro muda sozinho
  const p = await abrir(ctx, '/rh/#multas');
  await leuOsOutros(p);
  await p.click('#mul-t-multas [data-acao="mul-editar"][data-id="mu-fin"]');
  await p.selectOption('#mul-sit', 'paga');
  assert.strictEqual(await p.inputValue('#mul-pago-em'), '', 'em branco: fica a data de hoje');
  await p.fill('#mul-valor-pago', '234,78');
  await p.click('#mul-f-multa button[type="submit"]');
  await esperarToast(p, 'Multa salva');
  const m = (await multasGravadas(ctx)).find(x => x.id === 'mu-fin');
  assert.deepStrictEqual([m.situacao, m.pagoEm, m.valorPago], ['paga', dia(0), 234.78]);
  await esperarTexto(f, sel, 'Paga em');
  assert.match(semEspaco(await f.textContent(sel)), /pago R\$\s?234,78/);
});

teste('a multa antiga que ficou no DECONTO aparece no RH, conta no Financeiro e, corrigida, passa a ser do RH', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/#multas');
  await esperarTexto(p, '#mul-t-multas', 'MU-ANTIGA');
  assert.match(semEspaco(await p.textContent('#mul-t-multas')), /MUG7G07.*Infração antiga/);
  assert.strictEqual(await p.locator('#mul-t-multas [data-acao="mul-apagar"][data-id="mu-antiga"]').count(), 0, 'a antiga não se apaga daqui');
  const contas = (await pedir(ctx, 'GET', '/financeiro/api/contas')).contas;
  assert.ok(contas.some(c => c.id === 'auto:rh:multas:mu-antiga' && c.valor === 77.31), 'o Financeiro conta a antiga');
  await p.click('#mul-t-multas [data-acao="mul-editar"][data-id="mu-antiga"]');
  assert.strictEqual(await p.inputValue('#mul-veic'), 'caminhao:cam-ant');
  await p.selectOption('#mul-sit', 'indicado');
  await p.click('#mul-f-multa button[type="submit"]');
  await esperarToast(p, 'Multa salva');
  const m = (await multasGravadas(ctx)).find(x => x.id === 'mu-antiga');
  assert.deepStrictEqual([m && m.situacao, m && m.valor, m && 'mulDoDeconto' in m], ['indicado', 77.31, false], 'gravada no RH, com o resto que tinha');
  const conta = (await pedir(ctx, 'GET', '/financeiro/api/contas')).contas.filter(c => c.id === 'auto:rh:multas:mu-antiga');
  assert.strictEqual(conta.length, 1, 'uma conta só: a do RH vale');
});

teste('sem acesso ao DECONTO nem ao Controle: a aba abre, mostra as multas e fica sem a sugestão', async () => {
  const adm = await logado();
  await gravar(adm, 'rh', 'multas', multa('mu-sem-acesso', { veiculoId: 'cam-mu1' }));
  const nova = await pedir(adm, 'POST', '/api/usuarios', { usuario: 'rh.teste', nome: 'Pessoa Do RH', sistemas: ['rh'] });
  const ctx = await logado({}, 'rh.teste', nova.senha);
  const p = await abrir(ctx, '/rh/#multas');
  await leuOsOutros(p);
  assert.deepStrictEqual(await p.evaluate(() => [MUL.frota, MUL.operacao]), [null, null], '403: sem o DECONTO e sem o Controle');
  assert.strictEqual(await p.isVisible('#mul-sem-deconto'), true, 'o aviso de que falta o acesso');
  await esperarTexto(p, '#mul-t-multas', 'MU-SEM-ACESSO');
  await p.fill('#mul-data', dia(-1));
  assert.strictEqual(await p.textContent('#mul-mot-dica'), '', 'sem sugestão');
});

teste('celular 390px: aba Multas sem rolagem para o lado', async () => {
  const ctx = await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const p = await abrir(ctx, '/rh/#multas');
  await esperarTexto(p, '#mul-t-multas', 'MU-F-C');
  await p.waitForTimeout(300);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 390);
});
