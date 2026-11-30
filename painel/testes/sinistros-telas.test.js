'use strict';
/* Testes de tela dos Sinistros do DECONTO (Playwright): lançar o sinistro com o motorista sugerido, seguro
   com franquia, valor a receber e PDF; conserto lançado na Manutenção ligado ao sinistro (custo = franquia +
   manutenções − a receber); avisos no Painel; lista com filtros e Excel; franquia e valor a receber no Financeiro.
   Rodar: node --test painel/testes/sinistros-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test roda os arquivos ao mesmo tempo: dezoito portas depois da do telas.test.js
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 18;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-sinistros-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));
fs.copyFileSync(path.join(RAIZ, 'financeiro', 'financeiro.html'), path.join(PUBLICO, 'financeiro.html'));
const ARQ_PDF = path.join(tmp, 'boletim.pdf');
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
const sinistrosGravados = async ctx => (await pedir(ctx, 'GET', '/frota/api/dados')).sinistros;
/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const semEspaco = s => String(s).replace(/\s+/g, ' ');
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.includes(x); }, trecho, { timeout: 15000 });
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout });
// gravou: o formulário sai da correção (o aviso de antes ainda pode estar na tela)
const esperarGravar = p => p.waitForFunction(() => !document.querySelector('#f-sinistro').dataset.editando, null, { timeout: 15000 });
const caminhao = (id, placa, extra) => Object.assign({ id, placa, tipo: 'Truck', situacao: 'rodando', categoria: '', empresa: 'Transportes Exemplo', criadoEm: '2026-11-01T10:00:00.000Z' }, extra);
const motorista = (id, nome) => ({ id, nome, categoria: 'E', situacao: 'ativo' });
const sinistro = (id, extra) => Object.assign({ id, veiculoTipo: 'caminhao', veiculoId: 'cam-si3', data: dia(-30), hora: '10:00', local: 'BR-000 km 1', motoristaId: '', tipo: 'colisao', descricao: 'Sinistro de teste',
  terceiro: '', boletim: id.toUpperCase(), seguro: true, numeroSinistro: '', franquia: null, franquiaVence: '', franquiaPagaEm: '', valorReceber: null, previsaoReceber: '', recebidoEm: '', situacao: 'aberto',
  arquivo: null, criadoEm: '2026-11-01T10:00:00.000Z' }, extra);

teste('lançar sinistro: motorista sugerido, seguro com franquia, valor a receber, PDF e lista', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'motoristas', motorista('mot-si-dia', 'Motorista Do Dia'));
  await gravar(ctx, 'frota', 'motoristas', motorista('mot-si-fixo', 'Motorista Fixo Um'));
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-si1', 'SIA1A01', { motoristaId: 'mot-si-fixo' }));
  await gravar(ctx, 'frota', 'dias', { id: 'dia-si1', data: dia(-4), caminhaoId: 'cam-si1', motoristaId: 'mot-si-dia', semirreboqueId: '', kmInicial: 1000, kmFinal: 1200 });
  const p = await abrir(ctx, '/frota/#sinistros');
  // a mesma sugestão das multas: o dia lançado; sem ele, o motorista fixo
  await p.selectOption('#si-veic', 'caminhao:cam-si1');
  await p.fill('#si-data', dia(-6));
  assert.strictEqual(await p.inputValue('#si-mot'), 'mot-si-fixo');
  assert.match(await p.textContent('#si-mot-dica'), /motorista fixo/);
  await p.fill('#si-data', dia(-4));
  assert.strictEqual(await p.inputValue('#si-mot'), 'mot-si-dia');
  assert.match(await p.textContent('#si-mot-dica'), /pelo dia lançado/);
  await p.fill('#si-hora', '16:20');
  await p.fill('#si-local', 'BR-000 km 50, Cidade Exemplo');
  await p.selectOption('#si-tipo', 'colisao');
  await p.fill('#si-desc', 'Batida na traseira na fila do pedágio');
  await p.fill('#si-terceiro', 'Terceiro Exemplo, placa TER0A00');
  await p.fill('#si-bo', 'BO-TESTE-123');
  assert.strictEqual(await p.isVisible('#si-franquia'), false, 'sem seguro: sem franquia');
  await p.check('#si-seguro');
  await p.fill('#si-num', 'SEG-TESTE-9');
  await p.fill('#si-franquia', '3.500,40');
  await p.fill('#si-receber', '1.200,10');
  await p.fill('#si-previsao', dia(20));
  await p.selectOption('#si-sit', 'conserto');
  await p.setInputFiles('#si-arquivo', ARQ_PDF);
  await p.click('#f-sinistro button[type="submit"]');
  await esperarToast(p, 'Sinistro salvo');
  const s = (await sinistrosGravados(ctx)).find(x => x.boletim === 'BO-TESTE-123');
  assert.ok(s, 'gravado');
  assert.deepStrictEqual([s.veiculoTipo, s.veiculoId, s.data, s.hora, s.motoristaId, s.tipo, s.terceiro, s.seguro, s.numeroSinistro, s.franquia, s.franquiaVence, s.franquiaPagaEm, s.valorReceber, s.previsaoReceber, s.recebidoEm, s.situacao],
    ['caminhao', 'cam-si1', dia(-4), '16:20', 'mot-si-dia', 'colisao', 'Terceiro Exemplo, placa TER0A00', true, 'SEG-TESTE-9', 3500.4, '', '', 1200.1, dia(20), '', 'conserto']);
  assert.strictEqual(s.arquivo && s.arquivo.onde, 'servidor', 'PDF no servidor');
  await esperarTexto(p, '#t-sinistros', 'BO-TESTE-123');
  const linha = semEspaco(await p.textContent('#t-sinistros'));
  assert.match(linha, /SIA1A01.*Motorista Do Dia.*Colisão.*BO-TESTE-123/);
  assert.match(linha, /R\$\s?2\.300,30/, 'custo: franquia − a receber, sem conserto ainda');
  assert.match(linha, /Em conserto/);
  assert.match(linha, /Ver PDF/);
  // corrigir: sem seguro, sai a franquia
  await p.click(`#t-sinistros [data-acao="editar"][data-alvo="sinistros:${s.id}"]`);
  assert.strictEqual(await p.inputValue('#si-veic'), 'caminhao:cam-si1');
  assert.strictEqual(await p.isChecked('#si-seguro'), true);
  assert.strictEqual(await p.inputValue('#si-franquia'), '3500,4');
  await p.uncheck('#si-seguro');
  assert.strictEqual(await p.isVisible('#si-franquia'), false);
  await p.click('#f-sinistro button[type="submit"]');
  await esperarGravar(p);
  const s2 = (await sinistrosGravados(ctx)).find(x => x.id === s.id);
  assert.deepStrictEqual([s2.seguro, s2.numeroSinistro, s2.franquia, s2.valorReceber], [false, '', null, 1200.1]);
});

teste('conserto lançado na Manutenção com o sinistro: custo = franquia + manutenções − valor a receber', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-si2', 'SIB2B02'));
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-si2b', 'SIC2C02'));
  await gravar(ctx, 'frota', 'sinistros', sinistro('si-custo', { veiculoId: 'cam-si2', franquia: 1000, valorReceber: 1500 }));
  await gravar(ctx, 'frota', 'manutencoes', { id: 'man-si-ja', data: dia(-1), veiculoTipo: 'caminhao', veiculoId: 'cam-si2', tipo: 'Funilaria e pintura', servico: 700, pecas: [], valor: 700, sinistroId: 'si-custo' });
  const p = await abrir(ctx, '/frota/#manutencao');
  await p.selectOption('#man-veic', 'caminhao:cam-si2');
  await p.selectOption('#man-tipo', 'Funilaria e pintura');
  await p.fill('#man-valor', '2.500,00');
  await p.selectOption('#man-sinistro', 'si-custo');
  await p.click('#f-man button[type="submit"]');
  await esperarToast(p, 'Manutenção salva');
  const m = (await pedir(ctx, 'GET', '/frota/api/dados')).manutencoes.find(x => x.sinistroId === 'si-custo' && x.id !== 'man-si-ja');
  assert.ok(m, 'manutenção ligada ao sinistro');
  assert.strictEqual(m.valor, 2500);
  // sinistro de outro veículo: não deixa
  await p.selectOption('#man-veic', 'caminhao:cam-si2b');
  await p.fill('#man-valor', '100');
  await p.selectOption('#man-sinistro', 'si-custo');
  await p.click('#f-man button[type="submit"]');
  await esperarTexto(p, '#f-man .f-msg', 'outro veículo');
  // corrigir a manutenção: o sinistro volta escolhido
  await p.click(`#t-man [data-acao="editar"][data-alvo="manutencoes:${m.id}"]`);
  assert.strictEqual(await p.inputValue('#man-sinistro'), 'si-custo');
  // a aba Sinistros: 1.000 + 700 + 2.500 − 1.500 = 2.700
  await p.evaluate(() => { location.hash = 'sinistros'; });
  await esperarTexto(p, '#t-sinistros', 'SI-CUSTO');
  const linha = semEspaco(await p.textContent('#t-sinistros'));
  assert.match(linha, /franquia R\$\s?1\.000,00\s?\+ conserto R\$\s?3\.200,00 \(2 manutenções\)\s?− a receber R\$\s?1\.500,00/);
  assert.match(linha, /R\$\s?2\.700,00/);
});

teste('avisos no Painel: franquia vencendo e vencida, valor a receber atrasado; pago e recebido não avisam', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-si3', 'SID3D03'));
  for (const s of [
    sinistro('si-fr-breve', { data: dia(-11), franquia: 500, franquiaVence: dia(3) }),
    sinistro('si-fr-venc', { data: dia(-12), franquia: 500 }), // sem vencimento: o da data do sinistro
    sinistro('si-fr-paga', { data: dia(-13), franquia: 500, franquiaPagaEm: dia(-1) }),
    sinistro('si-rec-atras', { data: dia(-40), valorReceber: 900 }), // sem previsão: 30 dias depois do sinistro
    sinistro('si-rec-ok', { data: dia(-41), valorReceber: 900, recebidoEm: dia(-2) }),
    sinistro('si-rec-longe', { data: dia(-5), valorReceber: 900, previsaoReceber: dia(30) }),
  ]) await gravar(ctx, 'frota', 'sinistros', s);
  const p = await abrir(ctx, '/frota/#painel');
  await esperarTexto(p, '#alertas', 'SID3D03');
  const al = semEspaco(await p.textContent('#alertas'));
  assert.match(al, new RegExp('Franquia do sinistro de ' + br(dia(-11)) + ' do SID3D03: vence em 3 dias \\(' + br(dia(3)) + '\\)'));
  assert.match(al, new RegExp('Franquia do sinistro de ' + br(dia(-12)) + ' do SID3D03: venceu em ' + br(dia(-12))));
  assert.match(al, new RegExp('Valor a receber do sinistro de ' + br(dia(-40)) + ' do SID3D03: venceu em ' + br(dia(-10))));
  assert.strictEqual((al.match(/do SID3D03/g) || []).length, 3, 'pago, recebido e o de daqui a 30 dias não avisam');
});

teste('lista: filtros por situação, motorista, veículo e período; Excel dos sinistros da tela', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'motoristas', motorista('mot-si-f1', 'Motorista Filtro'));
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-si4', 'SIG4G04'));
  await gravar(ctx, 'frota', 'semirreboques', { id: 'sr-si4', placa: 'SIE5E05', tipo: 'Graneleiro', situacao: 'rodando', empresa: 'Transportes Exemplo' });
  for (const s of [
    sinistro('si-f-a', { veiculoId: 'cam-si4', motoristaId: 'mot-si-f1', situacao: 'encerrado', data: dia(-50) }),
    sinistro('si-f-b', { veiculoId: 'cam-si4', situacao: 'seguradora', data: dia(-5) }),
    sinistro('si-f-c', { veiculoTipo: 'semirreboque', veiculoId: 'sr-si4', motoristaId: 'mot-si-f1', data: dia(-5), tipo: 'carga' }),
  ]) await gravar(ctx, 'frota', 'sinistros', s);
  const p = await abrir(ctx, '/frota/#sinistros');
  await esperarTexto(p, '#t-sinistros', 'SI-F-C');
  const bos = () => p.$$eval('#t-sinistros tbody tr', ls => ls.map(l => (l.textContent.match(/SI-F-[A-C]/) || [''])[0]).filter(Boolean).sort());
  await p.selectOption('#fsi-veic', 'caminhao:cam-si4');
  await p.waitForFunction(() => !document.querySelector('#t-sinistros').textContent.includes('SI-F-C'));
  assert.deepStrictEqual(await bos(), ['SI-F-A', 'SI-F-B']);
  await p.selectOption('#fsi-sit', 'seguradora');
  await p.waitForFunction(() => !document.querySelector('#t-sinistros').textContent.includes('SI-F-A'));
  assert.deepStrictEqual(await bos(), ['SI-F-B']);
  await p.selectOption('#fsi-sit', '');
  await p.selectOption('#fsi-veic', '');
  await p.selectOption('#fsi-mot', 'mot-si-f1');
  await p.waitForFunction(() => !document.querySelector('#t-sinistros').textContent.includes('SI-F-B'));
  assert.deepStrictEqual(await bos(), ['SI-F-A', 'SI-F-C']);
  await p.fill('#fsi-ini', dia(-10));
  await p.fill('#fsi-fim', dia(0));
  await p.waitForFunction(() => !document.querySelector('#t-sinistros').textContent.includes('SI-F-A'));
  assert.deepStrictEqual(await bos(), ['SI-F-C']);
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="sinistros-excel"]')]);
  assert.match(baixado.suggestedFilename(), /^sinistros-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const xlsx = await p.evaluate(async () => new TextDecoder().decode(new Uint8Array(await planilhaSinistros().arrayBuffer())));
  assert.match(xlsx, /SI-F-C/);
  assert.doesNotMatch(xlsx, /SI-F-A|SI-F-B/, 'só os da tela');
  assert.match(xlsx, /SIE5E05/);
  assert.match(xlsx, /Dano à carga/);
});

teste('Financeiro: franquia a pagar e valor a receber, pagos e recebidos no DECONTO', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-si6', 'SIF6F06', { empresa: 'Transportes Exemplo' }));
  await gravar(ctx, 'frota', 'sinistros', sinistro('si-fin', { veiculoId: 'cam-si6', data: dia(-3), franquia: 2345.67, franquiaVence: dia(0), valorReceber: 987.65, previsaoReceber: dia(0), terceiro: 'Terceiro Exemplo' }));
  const f = await abrir(ctx, '/financeiro/');
  const selF = '#t-contas tr[data-conta="auto:frota:sinistros:si-fin:franquia"]', selR = '#t-contas tr[data-conta="auto:frota:sinistros:si-fin:receber"]';
  await f.waitForSelector(selF);
  await f.waitForSelector(selR);
  assert.match(semEspaco(await f.textContent(selF)), /Sinistro · franquia · SIF6F06.*Transportes Exemplo.*Sinistros.*R\$\s?2\.345,67/);
  assert.match(semEspaco(await f.textContent(selR)), /Sinistro · a receber · SIF6F06.*Terceiro Exemplo.*R\$\s?987,65/);
  for (const sel of [selF, selR]) {
    assert.strictEqual(await f.locator(sel + ' button').count(), 0, 'sem botões: paga-se e recebe-se no sinistro');
    assert.strictEqual(await f.getAttribute(sel + ' a.origem', 'href'), '/frota/#sinistros');
  }
  // marcar a franquia paga e o valor recebido no DECONTO
  const p = await abrir(ctx, '/frota/#sinistros');
  await p.click('#t-sinistros [data-acao="editar"][data-alvo="sinistros:si-fin"]');
  await p.fill('#si-franquia-paga', dia(0));
  await p.fill('#si-recebido', dia(0));
  await p.click('#f-sinistro button[type="submit"]');
  await esperarGravar(p);
  const s = (await sinistrosGravados(ctx)).find(x => x.id === 'si-fin');
  assert.deepStrictEqual([s.franquiaPagaEm, s.recebidoEm], [dia(0), dia(0)]);
  await esperarTexto(f, selF, 'Paga em');
  await esperarTexto(f, selR, 'Recebida em');
});

teste('celular 390px: aba Sinistros sem rolagem para o lado', async () => {
  const ctx = await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const p = await abrir(ctx, '/frota/#sinistros');
  await esperarTexto(p, '#t-sinistros', 'SI-F-C');
  await p.waitForTimeout(300);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 390);
});
