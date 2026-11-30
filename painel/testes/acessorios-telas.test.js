'use strict';
/* Testes de tela dos Acessórios de içamento do DECONTO (Playwright): cadastrar com o certificado, inspeções
   dentro do item (a próxima = última + periodicidade; reprovada tira de uso), avisos no Painel, filtros,
   Excel e o "Baixar tudo". Rodar: node --test painel/testes/acessorios-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test roda os arquivos ao mesmo tempo: dezesseis portas depois da do telas.test.js
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 16;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-acessorios-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
const ARQ_PDF = path.join(tmp, 'certificado.pdf');
fs.writeFileSync(ARQ_PDF, Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'));
const ARQ_PNG = path.join(tmp, 'inspecao.png');
fs.writeFileSync(ARQ_PNG, Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(100, 3)]));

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
const gravar = (ctx, col, obj) => pedir(ctx, 'PUT', `/frota/api/dados/${col}/${obj.id}`, obj);
const gravados = async ctx => (await pedir(ctx, 'GET', '/frota/api/dados')).acessorios || [];
/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const semEspaco = s => String(s).replace(/\s+/g, ' ');
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.includes(x); }, trecho, { timeout: 15000 });
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout });
const caminhao = (id, placa) => ({ id, placa, tipo: 'Truck', situacao: 'rodando', categoria: '', empresa: 'Transportes Exemplo', criadoEm: '2026-11-01T10:00:00.000Z' });
const insp = (data, resultado = 'aprovado') => ({ id: 'insp-' + data + '-' + resultado, data, resultado, quem: 'Inspetor Exemplo', obs: '', foto: null });
const aces = (id, extra) => Object.assign({ id, tipo: 'Manilha', identificacao: id.toUpperCase(), capacidade: 3.25, fabricante: 'Fabricante Exemplo', caminhaoId: 'cam-ac2', validade: '', periodicidade: 90,
  situacao: 'uso', inspecoes: [insp(dia(-10))], arquivo: null, criadoEm: new Date().toISOString() }, extra);
/* o servidor apaga o arquivo logo depois do toast: espera até 5 s o 404 */
async function esperarSumir(ctx, id) {
  for (let i = 0; i < 50; i++) { if ((await ctx.request.get(BASE + '/frota/api/arquivos/' + id)).status() === 404) return; await new Promise(r => setTimeout(r, 100)); }
  assert.fail('o arquivo ' + id + ' continua no servidor');
}

teste('cadastrar com certificado; inspeção aprovada dá a próxima; reprovada tira de uso; corrigir e apagar', async () => {
  const ctx = await logado();
  await gravar(ctx, 'caminhoes', caminhao('cam-ac1', 'ACA1A01'));
  const p = await abrir(ctx, '/frota/#acessorios');
  assert.strictEqual(await p.getAttribute('.aba[data-aba="acessorios"]', 'aria-selected'), 'true');
  assert.strictEqual(await p.inputValue('#ac-per'), '90', 'inspeção a cada 90 dias');
  assert.strictEqual(await p.inputValue('#ac-sit'), 'uso');
  await p.selectOption('#ac-tipo', 'Cinta');
  await p.fill('#ac-ident', 'CT-TESTE-01');
  await p.fill('#ac-cap', '2,5');
  await p.fill('#ac-fab', 'Fabricante Exemplo');
  await p.selectOption('#ac-cam', 'cam-ac1');
  await p.fill('#ac-val', dia(400));
  await p.setInputFiles('#ac-arquivo', ARQ_PDF);
  await p.click('#f-aces button[type="submit"]');
  await esperarToast(p, 'Acessório salvo');
  const a = (await gravados(ctx)).find(x => x.identificacao === 'CT-TESTE-01');
  assert.ok(a, 'gravado');
  assert.deepStrictEqual([a.tipo, a.capacidade, a.fabricante, a.caminhaoId, a.validade, a.periodicidade, a.situacao, a.inspecoes], ['Cinta', 2.5, 'Fabricante Exemplo', 'cam-ac1', dia(400), 90, 'uso', []]);
  assert.strictEqual(a.arquivo && a.arquivo.onde, 'servidor', 'PDF no servidor');
  await esperarTexto(p, '#t-acessorios', 'CT-TESTE-01');
  const linha = semEspaco(await p.textContent('#t-acessorios'));
  assert.match(linha, /Cinta CT-TESTE-01.*2,5 t.*Fabricante Exemplo.*ACA1A01.*Sem inspeção/);
  assert.match(linha, new RegExp(br(dia(90))), 'sem inspeção: a próxima conta do cadastro');
  assert.match(linha, /Ver PDF/);

  // inspeção aprovada, com foto
  await p.click(`#t-acessorios [data-acao="aces-inspecoes"][data-alvo="acessorios:${a.id}"]`);
  await p.waitForSelector('#f-insp', { state: 'visible' });
  assert.match(await p.textContent('#ac-insp-tit'), /Cinta CT-TESTE-01/);
  assert.strictEqual(await p.inputValue('#in-data'), dia(0));
  await p.fill('#in-data', dia(1));
  await p.fill('#in-quem', 'Inspetor Teste');
  await p.click('#f-insp button[type="submit"]');
  await esperarTexto(p, '#f-insp .f-msg', 'depois de hoje');
  await p.fill('#in-data', dia(-10));
  await p.fill('#in-obs', 'Sem cortes');
  await p.setInputFiles('#in-foto', ARQ_PNG);
  await p.click('#f-insp button[type="submit"]');
  await esperarToast(p, 'Inspeção salva');
  let g = (await gravados(ctx)).find(x => x.id === a.id);
  assert.strictEqual(g.inspecoes.length, 1);
  const i1 = g.inspecoes[0];
  assert.deepStrictEqual([i1.data, i1.resultado, i1.quem, i1.obs, g.situacao], [dia(-10), 'aprovado', 'Inspetor Teste', 'Sem cortes', 'uso']);
  assert.strictEqual(i1.foto && i1.foto.onde, 'servidor', 'foto no servidor');
  await esperarTexto(p, '#t-ac-insp', 'Inspetor Teste');
  assert.match(semEspaco(await p.textContent('#t-ac-insp')), /Aprovado.*Inspetor Teste.*Sem cortes.*Ver foto/);
  await esperarTexto(p, '#t-acessorios', br(dia(80)), 8000); // a próxima: última + 90 dias
  const [aba] = await Promise.all([ctx.waitForEvent('page'), p.click('#t-ac-insp [data-acao="aces-foto"]')]);
  await aba.close();
  assert.strictEqual(await p.inputValue('#in-data'), dia(0), 'o formulário volta para hoje');

  // reprovada: sai de uso
  await p.selectOption('#in-res', 'reprovado');
  await p.fill('#in-quem', 'Inspetor Teste');
  await p.click('#f-insp button[type="submit"]');
  await esperarToast(p, 'Inspeção salva');
  g = (await gravados(ctx)).find(x => x.id === a.id);
  assert.deepStrictEqual([g.inspecoes.length, g.situacao], [2, 'fora']);
  await esperarTexto(p, '#t-acessorios', 'Fora de uso');

  // corrigir o acessório: as inspeções ficam
  await p.click(`#t-acessorios [data-acao="editar"][data-alvo="acessorios:${a.id}"]`);
  assert.strictEqual(await p.inputValue('#ac-ident'), 'CT-TESTE-01');
  assert.strictEqual(await p.inputValue('#ac-cam'), 'cam-ac1');
  assert.strictEqual(await p.inputValue('#ac-sit'), 'fora');
  await p.fill('#ac-per', '30');
  await p.click('#f-aces button[type="submit"]');
  await esperarToast(p, 'Acessório salvo');
  g = (await gravados(ctx)).find(x => x.id === a.id);
  assert.deepStrictEqual([g.periodicidade, g.inspecoes.length, g.situacao, g.arquivo && g.arquivo.id], [30, 2, 'fora', a.arquivo.id]);

  // apagar a inspeção reprovada, com confirmação
  const reprov = g.inspecoes.find(x => x.resultado === 'reprovado');
  await p.click(`#t-ac-insp [data-acao="apagar"][data-alvo="insp:${reprov.id}"]`);
  await p.click('#t-ac-insp [data-acao="aces-apagar-insp"]');
  await esperarToast(p, 'Inspeção apagada');
  g = (await gravados(ctx)).find(x => x.id === a.id);
  assert.deepStrictEqual(g.inspecoes.map(x => x.resultado), ['aprovado']);

  // apagar o acessório leva o certificado e as fotos
  await p.click(`#t-acessorios [data-acao="apagar"][data-alvo="acessorios:${a.id}"]`);
  await p.click('#t-acessorios [data-acao="apagar-sim"]');
  await esperarToast(p, 'Apagado');
  assert.ok(!(await gravados(ctx)).some(x => x.id === a.id));
  await esperarSumir(ctx, a.arquivo.id);
  await esperarSumir(ctx, i1.foto.id);
  assert.ok(await p.isHidden('#ac-insp-box'), 'as inspeções fecham');
});

teste('avisos no Painel: inspeção em até 7 dias ou vencida, validade em até 30 dias ou vencida; fora de uso não avisa', async () => {
  const ctx = await logado();
  await gravar(ctx, 'caminhoes', caminhao('cam-ac2', 'ACB2B02'));
  for (const a of [
    aces('ac-insp-breve', { inspecoes: [insp(dia(-85))] }),
    aces('ac-insp-venc', { periodicidade: 30, inspecoes: [insp(dia(-40)), insp(dia(-100))] }), // vale a mais nova
    aces('ac-sem-insp', { inspecoes: [], criadoEm: new Date(dia(-100) + 'T12:00:00').toISOString() }), // sem inspeção: conta do cadastro
    aces('ac-val-breve', { validade: dia(20) }),
    aces('ac-val-venc', { validade: dia(-1) }),
    aces('ac-base', { caminhaoId: '', inspecoes: [insp(dia(-88))] }),
    aces('ac-ok', { validade: dia(31) }),
    aces('ac-fora', { situacao: 'fora', validade: dia(-5), inspecoes: [insp(dia(-400)), insp(dia(-2), 'reprovado')] }),
  ]) await gravar(ctx, 'acessorios', a);
  const p = await abrir(ctx, '/frota/#painel');
  await esperarTexto(p, '#alertas', 'AC-INSP-BREVE');
  const al = semEspaco(await p.textContent('#alertas'));
  assert.match(al, new RegExp('Manilha AC-INSP-BREVE do ACB2B02: inspeção vence em 5 dias \\(' + br(dia(5)) + '\\)'));
  assert.match(al, new RegExp('Manilha AC-INSP-VENC do ACB2B02: inspeção venceu em ' + br(dia(-10))));
  assert.match(al, new RegExp('Manilha AC-SEM-INSP do ACB2B02: inspeção venceu em ' + br(dia(-10))));
  assert.match(al, new RegExp('Manilha AC-VAL-BREVE do ACB2B02: validade do fabricante vence em 20 dias \\(' + br(dia(20)) + '\\)'));
  assert.match(al, new RegExp('Manilha AC-VAL-VENC do ACB2B02: validade do fabricante venceu em ' + br(dia(-1))));
  assert.match(al, /Manilha AC-BASE: inspeção vence em 2 dias/);
  assert.doesNotMatch(al, /AC-OK|AC-FORA/);
  assert.doesNotMatch(al, /AC-VAL-BREVE do ACB2B02: inspeção|AC-INSP-BREVE do ACB2B02: validade/);
});

teste('lista: filtros por tipo, caminhão e situação; Excel da tela com as inspeções; Baixar tudo', async () => {
  const ctx = await logado();
  await gravar(ctx, 'caminhoes', caminhao('cam-ac3', 'ACC3C03'));
  for (const a of [
    aces('ac-f-a', { tipo: 'Cinta', caminhaoId: 'cam-ac3' }),
    aces('ac-f-b', { caminhaoId: 'cam-ac3', situacao: 'fora', inspecoes: [Object.assign(insp(dia(-3), 'reprovado'), { quem: 'Inspetor Do Filtro', obs: 'Pino torto' })] }),
    aces('ac-f-c', { tipo: 'Cinta', caminhaoId: '' }),
  ]) await gravar(ctx, 'acessorios', a);
  const p = await abrir(ctx, '/frota/#acessorios');
  await esperarTexto(p, '#t-acessorios', 'AC-F-C');
  const ids = () => p.$$eval('#t-acessorios tbody tr', ls => ls.map(l => (l.textContent.match(/AC-F-[A-C]/) || [''])[0]).filter(Boolean).sort());
  assert.deepStrictEqual(await ids(), ['AC-F-A', 'AC-F-B', 'AC-F-C']);
  await p.selectOption('#fac-tipo', 'Cinta');
  await p.waitForFunction(() => !document.querySelector('#t-acessorios').textContent.includes('AC-F-B'));
  assert.deepStrictEqual(await ids(), ['AC-F-A', 'AC-F-C']);
  await p.selectOption('#fac-cam', 'cam-ac3');
  await p.waitForFunction(() => !document.querySelector('#t-acessorios').textContent.includes('AC-F-C'));
  assert.deepStrictEqual(await ids(), ['AC-F-A']);
  await p.selectOption('#fac-tipo', '');
  await p.selectOption('#fac-sit', 'fora');
  await p.waitForFunction(() => !document.querySelector('#t-acessorios').textContent.includes('AC-F-A'));
  assert.deepStrictEqual(await ids(), ['AC-F-B']);
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="aces-excel"]')]);
  assert.match(baixado.suggestedFilename(), /^acessorios-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const xlsx = await p.evaluate(async () => new TextDecoder().decode(new Uint8Array(await planilhaAcessorios().arrayBuffer())));
  assert.match(xlsx, /AC-F-B/);
  assert.doesNotMatch(xlsx, /AC-F-A|AC-F-C/, 'só os da tela');
  assert.match(xlsx, /ACC3C03/);
  assert.match(xlsx, /<sheet name="Inspeções"/);
  assert.match(xlsx, /Inspetor Do Filtro/);
  assert.match(xlsx, /Pino torto/);
  const tudo = await p.evaluate(async () => new TextDecoder().decode(new Uint8Array(await planilhaTudo().arrayBuffer())));
  assert.match(tudo, /<sheet name="Acessórios"/);
  assert.match(tudo, /AC-F-A[\s\S]*AC-F-C|AC-F-C[\s\S]*AC-F-A/, 'no Baixar tudo vão todos');
});

teste('celular 390px: aba Acessórios sem rolagem para o lado', async () => {
  const ctx = await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const p = await abrir(ctx, '/frota/#acessorios');
  await esperarTexto(p, '#t-acessorios', 'AC-F-C');
  await p.click('#t-acessorios [data-acao="aces-inspecoes"][data-alvo="acessorios:ac-f-b"]');
  await p.waitForSelector('#f-insp', { state: 'visible' });
  await p.waitForTimeout(300);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 390);
});
