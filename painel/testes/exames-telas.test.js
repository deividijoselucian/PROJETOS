'use strict';
/* Testes de tela do ASO e exames do RH (Playwright): a aba Exames (validade padrão por tipo, lançar
   com o PDF nos arquivos do RH, editar e apagar) e os avisos (vencendo em até 30 dias, vencido, ativo
   sem exame, inapto), na aba e em Registros. Rodar: node --test painel/testes/exames-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página do RH de verdade.
   O relógio das páginas fica parado em 01/12/2026 (clock do Playwright): os avisos dependem de "hoje". */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test pode rodar este arquivo junto do telas.test.js: 50 portas depois da dele
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 50;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-exames-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
const HOJE = new Date('2026-12-01T12:00:00-03:00');
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'rh', 'rh.html'), path.join(PUBLICO, 'rh.html'));
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle de Operação']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const PDF2 = Buffer.concat([Buffer.from('%PDF-1.4\n% outro ASO\n'), PDF.subarray(9)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(100, 3)]);

let proc = null, navegador = null, testeAtual = '';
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
});
function teste(nome, fn) {
  test(nome, { timeout: 180000 }, async t => {
    testeAtual = nome;
    try { await fn(t); } finally { for (const c of abertos.splice(0)) await c.close().catch(() => {}); }
  });
}
async function logado(opc = {}) {
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 } }, opc));
  abertos.push(ctx);
  await ctx.clock.setFixedTime(HOJE);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  assert.strictEqual((await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } })).status(), 200);
  return ctx;
}
async function abrir(ctx, rota) { const p = await ctx.newPage(); await p.goto(BASE + rota); return p; }
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota + ': ' + (await r.text()));
  return r.json();
}
const dados = ctx => pedir(ctx, 'GET', '/rh/api/dados');
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
const semEspaco = s => String(s).replace(/\s+/g, ' ').trim();
const larguraDaPagina = p => p.evaluate(() => document.documentElement.scrollWidth);
const CELULAR = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const linhas = (p, sel) => p.$$eval(sel, trs => trs.map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent.replace(/\s+/g, ' ').trim())));
const avisos = (p, sel) => p.$$eval(sel + ' li', ls => ls.map(l => l.textContent.replace(/\s+/g, ' ').trim()));
const toastDiz = (p, t) => p.waitForFunction(t => document.querySelector('#toast').textContent === t, t, { timeout: 5000 });
const salvar = p => p.click('#f-exame button[type="submit"]');

async function semear(ctx, funcs, exames = []) {
  for (const [id, f] of Object.entries(funcs)) await pedir(ctx, 'PUT', '/rh/api/dados/funcionarios/' + id, Object.assign({ cpf: '', cargo: 'Motorista', jornadaMin: 480, situacao: 'ativo' }, f));
  for (const [id, funcionarioId, tipo, data, resultado, validadeMeses] of exames) {
    await pedir(ctx, 'PUT', '/rh/api/dados/exames/' + id, { funcionarioId, tipo, data, resultado, clinica: 'Clínica Exemplo', validadeMeses, arquivo: null, criadoEm: new Date().toISOString() });
  }
}
/* o PDF trocado ou apagado sai do servidor logo depois do toast: espera até 5 s o 404 */
async function esperarSumir(ctx, id) {
  for (let i = 0; i < 50; i++) { if ((await ctx.request.get(BASE + '/rh/api/arquivos/' + id)).status() === 404) return; await new Promise(r => setTimeout(r, 100)); }
  assert.fail('o arquivo ' + id + ' continua no servidor');
}

teste('Aba Exames: validade padrão por tipo, lançar com o PDF nos arquivos do RH, editar trocando o PDF e apagar', async () => {
  const ctx = await logado();
  await semear(ctx, { 'f-ana': { nome: 'Ana Exame' }, 'f-ivo': { nome: 'Ivo Desligado', situacao: 'desligado' } });
  const p = await abrir(ctx, '/rh/#exames');
  await esperarServidor(p);
  assert.strictEqual(semEspaco(await p.locator('.abas a[data-aba="exames"]').textContent()), 'Exames');
  assert.strictEqual(await p.getAttribute('[data-aba="exames"]', 'aria-current'), 'page');
  assert.strictEqual(await p.isHidden('#v-registros'), true);
  // validade padrão: 12 meses no admissional e no periódico; vazia (não vence) nos outros
  assert.strictEqual(await p.inputValue('#ex-tipo'), 'admissional');
  assert.strictEqual(await p.inputValue('#ex-validade'), '12');
  const padrao = {};
  for (const t of ['retorno', 'mudanca', 'demissional', 'periodico', 'admissional']) { await p.selectOption('#ex-tipo', t); padrao[t] = await p.inputValue('#ex-validade'); }
  assert.deepStrictEqual(padrao, { retorno: '', mudanca: '', demissional: '', periodico: '12', admissional: '12' });
  // o desligado também aparece: o demissional é lançado dele
  await p.waitForFunction(() => document.querySelectorAll('#ex-func option').length === 3);
  assert.deepStrictEqual(await p.$$eval('#ex-func option', os => os.map(o => o.textContent)), ['Escolha', 'Ana Exame', 'Ivo Desligado (desligado)']);
  await salvar(p);
  await toastDiz(p, 'Escolha o funcionário.');
  await p.selectOption('#ex-func', 'f-ana');
  await p.selectOption('#ex-tipo', 'periodico');
  await salvar(p);
  await toastDiz(p, 'Preencha a data do exame.');
  await p.fill('#ex-data', '2026-12-02');
  await salvar(p);
  await toastDiz(p, 'A data do exame não pode ser depois de hoje.');
  await p.fill('#ex-data', '2026-11-20');
  await p.selectOption('#ex-resultado', 'apto');
  await p.fill('#ex-clinica', 'Clínica Exemplo');
  // o ASO é PDF
  await p.setInputFiles('#ex-pdf', { name: 'aso.png', mimeType: 'image/png', buffer: PNG });
  await salvar(p);
  await toastDiz(p, 'O ASO precisa ser um arquivo PDF.');
  assert.deepStrictEqual((await dados(ctx)).exames, []);
  await p.setInputFiles('#ex-pdf', { name: 'aso.pdf', mimeType: 'application/pdf', buffer: PDF });
  await salvar(p);
  await toastDiz(p, 'Exame lançado.');
  const [x] = (await dados(ctx)).exames;
  assert.deepStrictEqual([x.funcionarioId, x.tipo, x.data, x.resultado, x.clinica, x.validadeMeses], ['f-ana', 'periodico', '2026-11-20', 'apto', 'Clínica Exemplo', 12]);
  assert.deepStrictEqual([x.arquivo.onde, x.arquivo.tipo, x.arquivo.nome], ['servidor', 'application/pdf', 'aso.pdf']);
  const r = await ctx.request.get(BASE + '/rh/api/arquivos/' + x.arquivo.id);
  assert.strictEqual(r.status(), 200);
  assert.match(r.headers()['content-type'], /^application\/pdf/);
  assert.ok((await r.body()).equals(PDF), 'o PDF guardado é o enviado');
  // a linha da tabela: validade calculada (20/11/2026 + 12 meses) e o link do PDF
  const sel = `#t-exames tr[data-exame="${x.id}"]`;
  await p.waitForSelector(sel);
  assert.deepStrictEqual((await linhas(p, sel))[0].slice(0, 7), ['Ana Exame', 'Periódico', '20/11/2026', 'Apto', 'Clínica Exemplo', '20/11/2027', 'Ver PDF']);
  assert.strictEqual(await p.getAttribute(sel + ' a', 'href'), 'api/arquivos/' + x.arquivo.id);
  assert.deepStrictEqual([await p.inputValue('#ex-func'), await p.inputValue('#ex-tipo'), await p.inputValue('#ex-validade')], ['', 'admissional', '12'], 'o formulário limpa depois de salvar');
  // editar: troca o resultado, a validade e o PDF; o PDF antigo sai do servidor
  await p.click(sel + ' [data-acao="editar-exame"]');
  assert.strictEqual(await p.textContent('#ex-titulo'), 'Editar exame de Ana Exame');
  assert.deepStrictEqual(await Promise.all(['#ex-func', '#ex-tipo', '#ex-data', '#ex-resultado', '#ex-clinica', '#ex-validade'].map(s => p.inputValue(s))), ['f-ana', 'periodico', '2026-11-20', 'apto', 'Clínica Exemplo', '12']);
  assert.match(await p.textContent('#ex-pdf-dica'), /aso\.pdf/);
  await p.selectOption('#ex-resultado', 'restricao');
  await p.fill('#ex-validade', '6');
  await p.setInputFiles('#ex-pdf', { name: 'aso-novo.pdf', mimeType: 'application/pdf', buffer: PDF2 });
  await salvar(p);
  await toastDiz(p, 'Exame salvo.');
  const [y] = (await dados(ctx)).exames;
  assert.deepStrictEqual([y.id, y.resultado, y.validadeMeses, y.criadoEm, y.arquivo.nome], [x.id, 'restricao', 6, x.criadoEm, 'aso-novo.pdf']);
  await esperarSumir(ctx, x.arquivo.id);
  assert.ok((await (await ctx.request.get(BASE + '/rh/api/arquivos/' + y.arquivo.id)).body()).equals(PDF2));
  await p.waitForFunction(s => document.querySelector(s).textContent.includes('20/05/2027'), sel);
  assert.deepStrictEqual((await linhas(p, sel))[0].slice(3, 6), ['Apto com restrição', 'Clínica Exemplo', '20/05/2027']);
  // editar sem escolher outro PDF: o PDF fica; validade vazia = não vence
  await p.click(sel + ' [data-acao="editar-exame"]');
  await p.fill('#ex-validade', '');
  await salvar(p);
  await toastDiz(p, 'Exame salvo.');
  const [z] = (await dados(ctx)).exames;
  assert.deepStrictEqual([z.validadeMeses, z.arquivo.id], [0, y.arquivo.id]);
  await p.waitForFunction(s => document.querySelector(s).textContent.includes('não vence'), sel);
  // apagar: o PDF vai junto
  p.once('dialog', d => d.accept());
  await p.click(sel + ' [data-acao="apagar-exame"]');
  await toastDiz(p, 'Exame apagado.');
  assert.deepStrictEqual((await dados(ctx)).exames, []);
  await esperarSumir(ctx, y.arquivo.id);
  assert.match(semEspaco(await p.textContent('#t-exames')), /Nenhum exame lançado ainda/);
});

teste('Avisos de exames: vencendo em até 30 dias, vencido, ativo sem exame e inapto; vale o exame mais novo; desligado não avisa; os mesmos em Registros', async () => {
  const ctx = await logado();
  for (const f of (await dados(ctx)).funcionarios) await pedir(ctx, 'DELETE', '/rh/api/dados/funcionarios/' + f.id); // os do teste anterior avisariam
  await semear(ctx, {
    'f-ok': { nome: 'Olga Em Dia' },
    'f-v30': { nome: 'Vera Trinta' },
    'f-v31': { nome: 'Vito Trinta e Um' },
    'f-hoje': { nome: 'Hugo Hoje' },
    'f-venc': { nome: 'Lia Vencida' },
    'f-6m': { nome: 'Rita Seis Meses' },
    'f-sem': { nome: 'Saulo Sem Exame' },
    'f-inap': { nome: 'Ines Inapta' },
    'f-novo': { nome: 'Nilo Novo' },
    'f-ret': { nome: 'Rui Retorno' },
    'f-rest': { nome: 'Raul Restrição' },
    'f-desl': { nome: 'Davi Desligado', situacao: 'desligado' },
    'f-desl2': { nome: 'Dora Desligada', situacao: 'desligado' },
  }, [
    ['ex-ok', 'f-ok', 'periodico', '2026-06-10', 'apto', 12],
    ['ex-v30', 'f-v30', 'periodico', '2025-12-31', 'apto', 12], // vence em 31/12/2026: hoje + 30
    ['ex-v31', 'f-v31', 'periodico', '2026-01-01', 'apto', 12], // vence em 01/01/2027: hoje + 31, sem aviso
    ['ex-hoje', 'f-hoje', 'admissional', '2025-12-01', 'apto', 12], // vence hoje
    ['ex-venc', 'f-venc', 'admissional', '2025-11-30', 'apto', 12], // venceu ontem
    ['ex-6m', 'f-6m', 'periodico', '2026-05-31', 'apto', 6], // 31/05 + 6 meses: 30/11 (novembro não tem 31)
    ['ex-inap', 'f-inap', 'periodico', '2026-10-01', 'inapto', 12],
    ['ex-n2', 'f-novo', 'periodico', '2026-11-01', 'apto', 12], // o mais novo vale, mesmo lançado antes
    ['ex-n1', 'f-novo', 'periodico', '2025-06-01', 'inapto', 12], // inapto e vencido, mas é o antigo
    ['ex-r1', 'f-ret', 'periodico', '2025-12-20', 'apto', 12], // vence em 20/12/2026
    ['ex-r2', 'f-ret', 'retorno', '2026-03-01', 'apto', 0], // sem validade: continua valendo a do periódico
    ['ex-rest', 'f-rest', 'periodico', '2026-09-01', 'restricao', 12],
    ['ex-desl', 'f-desl', 'admissional', '2024-01-10', 'inapto', 12],
  ]);
  const p = await abrir(ctx, '/rh/#exames');
  await esperarServidor(p);
  await p.waitForSelector('#ex-avisos li');
  const esperados = [
    'Ines Inapta: inapto no exame periódico de 01/10/2026.',
    'Lia Vencida: o exame admissional de 30/11/2025 venceu em 30/11/2026 (há 1 dia).',
    'Rita Seis Meses: o exame periódico de 31/05/2026 venceu em 30/11/2026 (há 1 dia).',
    'Saulo Sem Exame: nenhum exame lançado.',
    'Hugo Hoje: o exame admissional de 01/12/2025 vence em 01/12/2026 (hoje).',
    'Rui Retorno: o exame periódico de 20/12/2025 vence em 20/12/2026 (em 19 dias).',
    'Vera Trinta: o exame periódico de 31/12/2025 vence em 31/12/2026 (em 30 dias).',
  ];
  assert.deepStrictEqual(await avisos(p, '#ex-avisos'), esperados);
  const todosAvisos = (await avisos(p, '#ex-avisos')).join(' ');
  for (const nome of ['Davi Desligado', 'Dora Desligada', 'Nilo Novo', 'Olga Em Dia', 'Vito Trinta e Um', 'Raul Restrição']) assert.ok(!todosAvisos.includes(nome), nome + ' não avisa');
  // na tabela, o mais novo de cada um vem primeiro
  assert.deepStrictEqual((await linhas(p, '#t-exames tbody tr')).filter(l => l[0] === 'Nilo Novo').map(l => l.slice(1, 4)), [['Periódico', '01/11/2026', 'Apto'], ['Periódico', '01/06/2025', 'Inapto']]);
  // os mesmos avisos onde o RH vê os do ponto: em Registros
  await p.evaluate(() => { location.hash = 'registros'; });
  await p.waitForSelector('#r-exames li');
  assert.deepStrictEqual(await avisos(p, '#r-exames'), esperados);
  // em Registros só os 12 primeiros; o resto fica na aba
  const extras = {};
  for (let i = 1; i <= 6; i++) extras['f-x' + i] = { nome: 'Zeca Extra ' + i };
  await semear(ctx, extras);
  await p.waitForFunction(() => document.querySelectorAll('#r-exames li').length === 13);
  const r = await avisos(p, '#r-exames');
  assert.deepStrictEqual(r.slice(0, 4), esperados.slice(0, 4));
  assert.deepStrictEqual(r.slice(4, 10), [1, 2, 3, 4, 5, 6].map(i => `Zeca Extra ${i}: nenhum exame lançado.`));
  assert.deepStrictEqual(r.slice(10), [esperados[4], esperados[5], 'e mais 1 na aba Exames.']);
  await p.evaluate(() => { location.hash = 'exames'; });
  await p.waitForFunction(() => document.querySelectorAll('#ex-avisos li').length === 13);
});

teste('celular 390px: aba Exames sem rolagem para o lado', async () => {
  const ctx = await logado(CELULAR);
  await semear(ctx, { 'f-cel': { nome: 'Caio Celular' } }, [['ex-cel', 'f-cel', 'periodico', '2025-11-01', 'inapto', 12]]);
  const p = await abrir(ctx, '/rh/#exames');
  await esperarServidor(p);
  await p.waitForSelector('#t-exames tr[data-exame="ex-cel"]');
  assert.ok(await larguraDaPagina(p) <= 390, 'largura: ' + await larguraDaPagina(p));
});

teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
