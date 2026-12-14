'use strict';
/* Testes de tela do Painel do RH (Playwright): a primeira aba da central do RH, com os indicadores do mês
   (as contas do Relatório do mês e do Banco de horas), "Precisa de atenção", os gráficos em SVG, o Excel
   e o PDF (impressão só do Painel). Rodar: node --test painel/testes/rh-painel-graficos.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página do RH de verdade.
   O relógio das páginas fica parado na sexta, 13/11/2026, meio-dia (clock do Playwright). Nomes inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test pode rodar este arquivo junto do telas.test.js: 62 portas depois da dele
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 62;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-rh-painel-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
const HOJE = new Date('2026-11-13T12:00:00-03:00');
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'rh', 'rh.html'), path.join(PUBLICO, 'rh.html'));
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle de Operação']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);

let proc = null, navegador = null, testeAtual = '';
const errosDePagina = [], abertos = [];
before(async () => {
  await new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: SENHA, PASTA_DADOS: path.join(tmp, 'data'), PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga'), PONTO_INTERVALO_S: '0' }), stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    proc.stdout.on('data', c => { saida += c; if (saida.includes('Painel Deconto em')) ok(); });
    proc.stderr.on('data', c => { saida += c; });
    proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
    setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 15000);
  });
  navegador = await chromium.launch(process.env.PW_CANAL ? { channel: process.env.PW_CANAL } : {});
  await semear();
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
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
const semEspaco = s => String(s).replace(/\s+/g, ' ').trim();
const larguraDaPagina = p => p.evaluate(() => document.documentElement.scrollWidth);
const CELULAR = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const kpis = p => p.$$eval('#p-kpis .kpi', ks => Object.fromEntries(ks.map(k => [k.dataset.k, k.querySelector('.kpi-val').textContent.trim()])));
const linhas = (p, sel) => p.$$eval(sel + ' tbody tr', trs => trs.map(tr => [...tr.cells].map(c => c.textContent.replace(/\s+/g, ' ').trim()).join(' | ')));
const colunas = (p, box) => p.locator(box + ' svg[role="img"] g.col').count();
const minutos = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const fmt = m => Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
async function mudarMes(p, mes) { await p.fill('#p-mes', mes); await p.locator('#p-mes').dispatchEvent('change'); }

/* Os dados, uma vez para todos os testes:
   Ana (8:00): de 03/11 a 13/11; extra 1:00 (03), 2:30 (05) e 1:00 (10); atestado na sexta 06; sem registro em 09, 11 e 12
     (3 faltas); 13 é hoje (conta a hora, não conta falta). O exame periódico de 30/11/2025 vence em 30/11/2026.
   Caio (8:00, motorista): só 12/11, 07:00-16:00 e uma entrada sem saída às 17:00 (9:00, extra 1:00); sem exame.
   Bruno (8:00, desligado): 15/10 07:00-17:00 (extra 2:00), falta em 16/10, último registro 19/10 08:00-12:00.
   Multas: uma em outubro (R$ 195,23), uma paga em novembro (R$ 130,16) e uma cancelada em novembro (não conta). */
async function semear() {
  const ctx = await navegador.newContext();
  assert.strictEqual((await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } })).status(), 200);
  const func = (id, f) => pedir(ctx, 'PUT', '/rh/api/dados/funcionarios/' + id, Object.assign({ cpf: '', cargo: 'Motorista', jornadaMin: 480, situacao: 'ativo' }, f));
  const reg = async (fid, data, ...marcas) => { for (const m of marcas) { const [tipo, hora] = m.split(' '); await pedir(ctx, 'POST', '/rh/api/pontos', { funcionarioId: fid, data, hora, tipo, justificativa: 'Teste do Painel' }); } };
  const par = (fid, data, ...pares) => reg(fid, data, ...pares.flatMap(x => { const [e, s] = x.split('-'); return ['entrada ' + e, 'saida ' + s]; }));
  await func('f-ana', { nome: 'Ana Painel', cargo: 'Auxiliar' });
  await func('f-caio', { nome: 'Caio Painel', controlaJornada: true });
  await func('f-bruno', { nome: 'Bruno Painel', situacao: 'desligado' });
  await par('f-ana', '2026-11-03', '08:00-12:00', '13:00-18:00');
  await par('f-ana', '2026-11-04', '08:00-12:00', '13:00-17:00');
  await par('f-ana', '2026-11-05', '08:00-12:00', '13:00-19:30');
  await par('f-ana', '2026-11-10', '08:00-17:00');
  await par('f-ana', '2026-11-13', '08:00-10:00');
  await reg('f-caio', '2026-11-12', 'entrada 07:00', 'saida 16:00', 'entrada 17:00');
  await par('f-bruno', '2026-10-15', '07:00-17:00');
  await par('f-bruno', '2026-10-19', '08:00-12:00');
  await pedir(ctx, 'PUT', '/rh/api/dados/atestados/at-ana', { funcionarioId: 'f-ana', tipo: 'medico', de: '2026-11-06', ate: '2026-11-06', minutos: 0, obs: '', criadoEm: '2026-11-06T12:00:00.000Z' });
  await pedir(ctx, 'PUT', '/rh/api/dados/exames/ex-ana', { funcionarioId: 'f-ana', tipo: 'periodico', data: '2025-11-30', resultado: 'apto', clinica: 'Clínica Exemplo', validadeMeses: 12, arquivo: null, criadoEm: '2025-11-30T12:00:00.000Z' });
  const multa = (id, extra) => pedir(ctx, 'PUT', '/rh/api/dados/multas/' + id, Object.assign({ veiculoTipo: 'caminhao', veiculoId: 'cam-x', hora: '10:00', local: 'BR-000 km 1', ait: id.toUpperCase(), orgao: 'PRF', infracao: 'Infração de teste', gravidade: 'media',
    chegouEm: '', vencimento: '', motoristaId: '', quemPaga: 'motorista', situacao: 'indicado', pagoEm: '', valorPago: null, obs: '', arquivo: null, criadoEm: '2026-10-01T10:00:00.000Z' }, extra));
  await multa('mu-out', { data: '2026-10-05', valor: 195.23 });
  await multa('mu-nov', { data: '2026-11-03', valor: 130.16, situacao: 'paga', pagoEm: '2026-11-10' });
  await multa('mu-canc', { data: '2026-11-04', valor: 88.38, situacao: 'cancelada' });
  await ctx.close();
}

teste('Painel é a primeira aba e abre sem nada no endereço; as outras abas continuam abrindo pelo endereço', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/');
  await esperarServidor(p);
  assert.deepStrictEqual(await p.$$eval('nav.abas a', l => l.map(a => a.dataset.aba)), ['painel', 'registros', 'funcionarios', 'relatorio', 'jornada', 'ferias', 'epi', 'bancohoras', 'exames', 'atestados', 'multas']);
  assert.strictEqual(semEspaco(await p.textContent('nav.abas a[data-aba="painel"]')), 'Painel');
  assert.strictEqual(await p.getAttribute('nav.abas a[data-aba="painel"]', 'aria-current'), 'page');
  assert.ok(await p.isVisible('#v-painel') && await p.isHidden('#v-registros'));
  assert.strictEqual(await p.inputValue('#p-mes'), '2026-11', 'abre no mês de hoje');
  assert.deepStrictEqual(await p.$$eval('.grafico-box', bs => bs.map(b => !!b.closest('#v-painel'))), [true, true, true, true, true], 'todos os gráficos ficam no Painel, a tela inicial');
  for (const aba of ['registros', 'funcionarios', 'relatorio', 'jornada', 'ferias', 'epi', 'bancohoras', 'exames', 'atestados', 'multas']) {
    const q = await abrir(ctx, '/rh/#' + aba);
    await q.waitForSelector('#v-' + aba + ':not([hidden])');
    assert.ok(await q.isHidden('#v-painel'), aba + ': o Painel some');
    assert.strictEqual(await q.getAttribute(`nav.abas a[data-aba="${aba}"]`, 'aria-current'), 'page');
    await q.close();
  }
  await p.click('nav.abas a[data-aba="exames"]');
  await p.waitForSelector('#v-exames:not([hidden])');
  await p.click('nav.abas a[data-aba="painel"]');
  await p.waitForSelector('#v-painel:not([hidden])');
});

teste('os indicadores do mês batem com o Relatório do mês e o Banco de horas; o filtro de funcionário e outro mês', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/');
  await esperarServidor(p);
  const k = await kpis(p);
  assert.deepStrictEqual(Object.keys(k), ['ativos', 'horas', 'extras', 'faltas', 'atestados', 'banco', 'pendencias']);
  assert.deepStrictEqual([k.ativos, k.horas, k.extras, k.faltas, k.atestados, k.banco], ['2', '47:30', '5:30', '3', '1', '-18:30']);
  // as horas e o acima da jornada são os do Relatório do mês, somados
  const q = await abrir(ctx, '/rh/#relatorio');
  await esperarServidor(q);
  const resumo = await q.$$eval('#m-resumo tbody tr[data-func]', trs => trs.map(tr => [...tr.cells].map(c => c.textContent.trim())));
  assert.strictEqual(fmt(resumo.reduce((t, l) => t + minutos(l[4]), 0)), k.horas);
  assert.strictEqual(fmt(resumo.reduce((t, l) => t + minutos(l[5]), 0)), k.extras);
  // o saldo é o acumulado do Banco de horas, somado
  await q.evaluate(() => { location.hash = 'bancohoras'; });
  await q.waitForSelector('#b-resumo');
  const saldos = await q.$$eval('#b-resumo tbody tr[data-func]', trs => trs.map(tr => [tr.dataset.func, tr.cells[6].textContent.trim()]));
  assert.deepStrictEqual(saldos, [['f-ana', '-19:30'], ['f-caio', '+1:00']]);
  // só a Ana
  await p.selectOption('#p-func', 'f-ana');
  await p.waitForFunction(() => document.querySelector('#p-kpis [data-k="horas"] .kpi-val').textContent === '38:30');
  const a = await kpis(p);
  assert.deepStrictEqual([a.horas, a.extras, a.faltas, a.atestados, a.banco], ['38:30', '4:30', '3', '1', '-19:30']);
  // outubro: só o Bruno (desligado depois do dia 19) tem registro; falta no dia 16
  await p.selectOption('#p-func', '');
  await mudarMes(p, '2026-10');
  await p.waitForFunction(() => document.querySelector('#p-kpis [data-k="horas"] .kpi-val').textContent === '14:00');
  const o = await kpis(p);
  assert.deepStrictEqual([o.horas, o.extras, o.faltas, o.atestados, o.banco], ['14:00', '2:00', '1', '0', '-10:00']);
});

teste('os gráficos: SVG com uma coluna por mês (12) ou uma barra por funcionário, e a tabela dos números embaixo', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/');
  await esperarServidor(p);
  await p.waitForSelector('#p-g-horas svg');
  for (const box of ['#p-g-horas', '#p-g-extras', '#p-g-faltas', '#p-g-saldo', '#p-g-multas']) {
    assert.ok((await p.getAttribute(box + ' svg', 'aria-label')).length > 10, box + ': o título do gráfico');
    assert.strictEqual(await p.locator(box).locator('xpath=..').locator('details.tabela-dados summary').textContent(), 'Ver os números em tabela');
  }
  assert.deepStrictEqual(await Promise.all(['#p-g-horas', '#p-g-faltas', '#p-g-multas'].map(b => colunas(p, b))), [12, 12, 12]);
  assert.strictEqual(await colunas(p, '#p-g-extras'), 2, 'a Ana e o Caio fizeram hora extra');
  assert.strictEqual(await colunas(p, '#p-g-saldo'), 2, 'os dois do Banco de horas');
  assert.deepStrictEqual(await p.$$eval('#p-g-extras text.rot-cat', ts => ts.map(t => t.textContent)), ['Ana Painel', 'Caio Painel'], 'da maior para a menor');
  // o saldo negativo vai para a esquerda do zero, o positivo para a direita
  const [caio, ana] = await p.$$eval('#p-g-saldo .marca', ms => ms.map(m => { const b = m.getBBox(); return { x: b.x, width: b.width }; })); // do maior saldo para o menor
  const zero = await p.$eval('#p-g-saldo line.base', l => Number(l.getAttribute('x1')));
  assert.ok(Math.abs(ana.x + ana.width - zero) < 1 && Math.abs(caio.x - zero) < 1, 'a Ana deve, o Caio tem a favor');
  // os 12 meses terminam no mês escolhido
  const horas = await linhas(p, '#p-t-horas');
  assert.strictEqual(horas.length, 12);
  assert.strictEqual(horas[0], 'Dezembro de 2025 | 0:00 | 0:00');
  assert.deepStrictEqual(horas.slice(-2), ['Outubro de 2026 | 14:00 | 2:00', 'Novembro de 2026 | 47:30 | 5:30']);
  assert.deepStrictEqual((await linhas(p, '#p-t-faltas')).slice(-2), ['Outubro de 2026 | 1 | 0', 'Novembro de 2026 | 3 | 1']);
  assert.deepStrictEqual((await linhas(p, '#p-t-multas')).slice(-2), ['Outubro de 2026 | 1 | R$ 195,23', 'Novembro de 2026 | 1 | R$ 130,16'], 'sem a cancelada');
  assert.deepStrictEqual(await linhas(p, '#p-t-extras'), ['Ana Painel | 38:30 | 4:30', 'Caio Painel | 9:00 | 1:00']);
  assert.deepStrictEqual(await linhas(p, '#p-t-saldo'), ['Caio Painel | +1:00', 'Ana Painel | -19:30']);
  assert.deepStrictEqual(await linhas(p, '#p-t-func'), ['Ana Painel | 38:30 | 4:30 | 3 | 1 | -19:30', 'Caio Painel | 9:00 | 1:00 | 0 | 0 | +1:00', 'Total | 47:30 | 5:30 | 3 | 1 | -18:30']);
  // os gráficos ficam em cima, logo depois dos números; os avisos e a tabela por funcionário vêm depois deles
  const ordem = await p.$$eval('#v-painel #p-kpis, #v-painel .grafico-box, #v-painel #p-atencao, #v-painel table', els => els.filter(e => !e.closest('details:not([open])')).map(e => e.id));
  assert.deepStrictEqual(ordem, ['p-kpis', 'p-g-horas', 'p-g-extras', 'p-g-faltas', 'p-g-saldo', 'p-g-multas', 'p-atencao', 'p-t-func']);
  // tocar na coluna mostra os números do mês
  await p.locator('#p-g-horas g.col').nth(11).locator('.alvo').click();
  assert.match(semEspaco(await p.textContent('#p-g-horas .dica-graf')), /Novembro de 2026.*Horas extras: 5:30.*Total: 47:30/);
});

teste('"Precisa de atenção" junta os avisos das abas, com o link para a aba onde se resolve', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/');
  await esperarServidor(p);
  const grupo = sel => p.$$eval(`#p-atencao [data-aviso="${sel}"] li`, ls => ls.map(l => l.textContent.replace(/\s+/g, ' ').trim()));
  assert.deepStrictEqual(await grupo('exames'), ['Caio Painel: nenhum exame lançado.', 'Ana Painel: o exame periódico de 30/11/2025 vence em 30/11/2026 (em 17 dias).']);
  assert.deepStrictEqual(await grupo('registros'), ['Caio Painel: entrada sem saída em 12/11/2026.']);
  assert.deepStrictEqual(await grupo('bancohoras'), ['Ana Painel: saldo de -19:30 (o aviso é acima de +40:00 ou abaixo de -10:00).']);
  // os alertas da jornada vêm do servidor, logo depois
  await p.waitForSelector('#p-atencao [data-aviso="jornada"] li');
  assert.match((await grupo('jornada'))[0], /^Caio Painel: \d+ alertas? de jornada em novembro de 2026\.$/);
  assert.strictEqual(await p.locator('#p-atencao [data-aviso="ferias"], #p-atencao [data-aviso="epi"], #p-atencao [data-aviso="multas"]').count(), 0, 'sem aviso, sem o grupo');
  assert.strictEqual((await kpis(p)).pendencias, '5');
  assert.match(semEspaco(await p.textContent('#p-kpis [data-k="pendencias"] .kpi-sub')), /Registros 1 · Exames 2 · Banco de horas 1 · Jornada 1/);
  await p.click('#p-atencao [data-aviso="exames"] a[href="#exames"]');
  await p.waitForSelector('#v-exames:not([hidden])');
});

teste('"Baixar relatório (Excel)": as abas Painel e Por mês', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/');
  await esperarServidor(p);
  const xml = await p.evaluate(async () => (await planilhaPainel('2026-11', '')).text());
  assert.ok(xml.includes('<sheet name="Painel"') && xml.includes('<sheet name="Por mês"'), 'as abas');
  for (const t of ['Painel do RH · novembro de 2026', 'Horas trabalhadas', 'Faltas (dias)', 'Atestados (dias)', 'Saldo do banco de horas', 'Ana Painel', 'Caio Painel', '-19:30', '-18:30', 'Dezembro de 2025', 'Novembro de 2026', '195.23']) assert.ok(xml.includes(t), 'no Excel: ' + t);
  assert.ok(xml.includes('<v>' + (47.5 * 60 / 1440) + '</v>'), '47:30 trabalhadas');
  assert.ok(!xml.includes('Bruno Painel'), 'o desligado sem registro em novembro fica de fora');
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('#v-painel [data-acao="painel-excel"]')]);
  assert.strictEqual(baixado.suggestedFilename(), 'painel-rh-2026-11.xlsx');
});

teste('"Baixar PDF": imprime só o Painel, com o mês e o filtro no título e sem as abas e os filtros', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/');
  await esperarServidor(p);
  await p.selectOption('#p-func', 'f-ana');
  await p.evaluate(() => { window.imprimiu = 0; window.print = () => { window.imprimiu++; }; });
  assert.strictEqual(semEspaco(await p.textContent('#v-painel [data-acao="imprimir"]')), 'Baixar PDF');
  await p.click('#v-painel [data-acao="imprimir"]');
  assert.strictEqual(await p.evaluate(() => window.imprimiu), 1);
  await p.emulateMedia({ media: 'print' });
  assert.ok(await p.isVisible('#v-painel'), 'o Painel sai');
  for (const sel of ['nav.abas', '#v-painel .filtros', '#v-relatorio', '.barra', '#v-painel details.tabela-dados']) assert.ok(await p.isHidden(sel), sel + ' não sai na impressão');
  assert.match(semEspaco(await p.textContent('#p-impressao')), /Painel do RH · novembro de 2026 · Ana Painel/);
  assert.ok(await p.isVisible('#p-impressao') && await p.isVisible('#p-t-func') && await p.isVisible('#p-g-horas svg'));
  assert.strictEqual(await p.$eval('#p-g-horas', el => getComputedStyle(el.closest('section')).breakInside), 'avoid', 'o gráfico não quebra no meio');
  const pdf = await p.pdf({ format: 'A4' });
  assert.ok(pdf.length > 5000 && pdf.subarray(0, 5).toString() === '%PDF-', 'PDF de ' + pdf.length + ' bytes');
  // na aba Relatório do mês, a impressão continua sendo a do relatório
  await p.evaluate(() => { location.hash = 'relatorio'; });
  await p.waitForSelector('#m-resumo');
  assert.ok(await p.isVisible('#v-relatorio') && await p.isHidden('#v-painel'));
});

teste('o Painel continua rápido com um ano de registros de 50 funcionários', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/');
  await esperarServidor(p);
  const ms = await p.evaluate(() => {
    const hoje = hojeISO(), ini = Date.parse(hoje + 'T12:00:00Z');
    for (let f = 0; f < 50; f++) {
      D.funcionarios.set('fx' + f, { id: 'fx' + f, nome: 'Carga ' + f, jornadaMin: 480, situacao: 'ativo' });
      for (let d = 0; d < 365; d++) {
        const data = new Date(ini - d * 86400000).toISOString().slice(0, 10);
        [['entrada', '08:00'], ['saida', '12:00'], ['entrada', '13:00'], ['saida', '17:30']].forEach(([tipo, hora], i) => D.pontos.set(`px${f}-${d}-${i}`, { id: `px${f}-${d}-${i}`, funcionarioId: 'fx' + f, tipo, data, hora, origem: 'celular' }));
      }
    }
    const t0 = performance.now(); render(); return Math.round(performance.now() - t0);
  });
  assert.ok(ms < 2000, 'milissegundos: ' + ms);
});

teste('celular 390px: o Painel sem rolagem para o lado', async () => {
  const ctx = await logado(CELULAR);
  const p = await abrir(ctx, '/rh/');
  await esperarServidor(p);
  await p.waitForSelector('#p-g-saldo svg');
  await p.click('#p-g-horas ~ details summary');
  assert.ok(await larguraDaPagina(p) <= 390, 'largura: ' + await larguraDaPagina(p));
});

teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
