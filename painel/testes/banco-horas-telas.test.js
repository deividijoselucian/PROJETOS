'use strict';
/* Testes de tela do banco de horas (Playwright): a aba Banco de horas da central do RH e a jornada com
   sábado no cadastro. Rodar: node --test painel/testes/banco-horas-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página do RH de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test pode rodar este arquivo junto do telas.test.js: vinte portas depois da dele
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 20;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-banco-horas-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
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
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }, opc));
  abertos.push(ctx);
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
const limparToast = p => p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
const esperarToast = (p, trecho) => p.waitForFunction(x => document.querySelector('#toast').textContent.includes(x), trecho, { timeout: 15000 });
const lancamentos = p => p.$$eval('#b-lanc tbody tr', trs => trs.map(tr => [...tr.cells].map(c => c.textContent.replace(/\s+/g, ' ').trim()).join(' | ')));
const linha = (p, fid) => p.$$eval(`#b-resumo tr[data-func="${fid}"] td`, tds => tds.map(t => t.textContent.trim()));
const CELULAR = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
// "hoje" na página: quinta, 8 de outubro de 2026, meio-dia em Xanxerê (o dia de hoje ainda não conta)
const HOJE = new Date('2026-10-08T15:00:00Z');

// entrada e saída pelo RH (com justificativa), como o celular gravaria
async function trabalhou(ctx, fid, data, ...pares) {
  for (const par of pares) {
    const [e, s] = par.split('-');
    for (const [tipo, hora] of [['entrada', e], ['saida', s]]) await pedir(ctx, 'POST', '/rh/api/pontos', { funcionarioId: fid, data, hora, tipo, justificativa: 'Teste da tela' });
  }
}

teste('RH: a jornada do cadastro aceita o sábado ("8:00 + sáb 4:00"), mostra e volta ao editar', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/#funcionarios');
  await esperarServidor(p);
  await p.fill('#fu-nome', 'Sara Sábado');
  await p.fill('#fu-cpf', '10120230344');
  await p.fill('#fu-jornada', '8:00 + sáb 4:00');
  await p.click('#f-func button[type="submit"]');
  await p.waitForSelector('#d-senha[open]');
  await p.click('[data-acao="fechar-senha"]');
  const f = (await dados(ctx)).funcionarios.find(x => x.nome === 'Sara Sábado');
  assert.deepStrictEqual([f.jornadaMin, f.sabadoMin], [480, 240]);
  assert.match(semEspaco(await p.textContent(`#t-func tr:has([data-id="${f.id}"])`)), /8:00 \+ sáb 4:00/);
  await p.click(`[data-acao="editar"][data-id="${f.id}"]`);
  assert.strictEqual(await p.inputValue('#fu-jornada'), '8:00 + sáb 4:00');
  // sábado sem as horas: avisa e não grava
  await p.fill('#fu-jornada', '8:00 + sábado');
  await limparToast(p);
  await p.click('#f-func button[type="submit"]');
  await esperarToast(p, 'jornada');
  assert.strictEqual((await dados(ctx)).funcionarios.find(x => x.id === f.id).sabadoMin, 240);
  // só os dias de semana: o sábado sai
  await p.fill('#fu-jornada', '8:48');
  await p.click('#f-func button[type="submit"]');
  await p.waitForFunction(() => document.querySelector('#fu-titulo').textContent === 'Novo funcionário');
  const f2 = (await dados(ctx)).funcionarios.find(x => x.id === f.id);
  assert.deepStrictEqual([f2.jornadaMin, f2.sabadoMin], [528, 0]);
});

teste('RH: a aba Banco de horas soma as horas do relatório menos a jornada dos dias úteis, com saldo do mês e acumulado; lançamentos, zerar, aviso, Configurações e Excel', async () => {
  const ctx = await logado();
  await ctx.clock.setFixedTime(HOJE);
  // Bia: 8:00 de seg a sex e 4:00 no sábado; começou em 30/09 (o que vem antes não conta)
  await pedir(ctx, 'PUT', '/rh/api/dados/funcionarios/f-bia', { nome: 'Bia Banco', cpf: '20220220222', jornadaMin: 480, sabadoMin: 240, situacao: 'ativo' });
  await trabalhou(ctx, 'f-bia', '2026-09-30', '08:00-17:00'); // +1:00
  await trabalhou(ctx, 'f-bia', '2026-10-01', '08:00-12:00', '13:00-17:00'); // 0 (qui)
  // 02/10 (sex) sem registro: -8:00
  await trabalhou(ctx, 'f-bia', '2026-10-03', '08:00-12:00'); // sábado: 0
  await trabalhou(ctx, 'f-bia', '2026-10-04', '08:00-10:00'); // domingo: +2:00
  await trabalhou(ctx, 'f-bia', '2026-10-05', '07:00-19:00'); // +4:00
  await trabalhou(ctx, 'f-bia', '2026-10-06', '08:00-20:00'); // +4:00
  await trabalhou(ctx, 'f-bia', '2026-10-07', '08:00-16:00'); // 0
  await trabalhou(ctx, 'f-bia', '2026-10-08', '08:00-10:00'); // hoje: ainda não conta
  await pedir(ctx, 'PUT', '/rh/api/dados/bancohoras/bh-set', { funcionarioId: 'f-bia', data: '2026-09-30', tipo: 'ajuste', minutos: 120, justificativa: 'Curso fora do horário', por: 'admin', em: '2026-09-30T20:00:00.000Z' });
  // Carlos: 8:00 sem sábado; começou no sábado 03/10 e faltou 05, 06 e 07
  await pedir(ctx, 'PUT', '/rh/api/dados/funcionarios/f-carlos', { nome: 'Carlos Corte', cpf: '30330330333', jornadaMin: 480, situacao: 'ativo' });
  await trabalhou(ctx, 'f-carlos', '2026-10-03', '08:00-12:00');
  // Eva: desligada depois do dia 01/10 (os dias depois do último registro não contam)
  await pedir(ctx, 'PUT', '/rh/api/dados/funcionarios/f-eva', { nome: 'Eva Ex', cpf: '40440440444', jornadaMin: 480, situacao: 'desligado' });
  await trabalhou(ctx, 'f-eva', '2026-10-01', '08:00-16:00');

  const p = await abrir(ctx, '/rh/#bancohoras');
  await esperarServidor(p);
  assert.strictEqual(semEspaco(await p.textContent('.abas a[data-aba="bancohoras"]')), 'Banco de horas');
  assert.strictEqual(await p.getAttribute('.abas a[data-aba="bancohoras"]', 'aria-current'), 'page');
  assert.ok(await p.isHidden('#v-jornada') && await p.isVisible('#v-bancohoras'));
  assert.strictEqual(await p.inputValue('#b-mes'), '2026-10', 'abre no mês de hoje');
  // colunas: funcionário, jornada, trabalhadas, devidas, saldo do mês, lançamentos do mês, saldo acumulado
  assert.deepStrictEqual(await p.$$eval('#b-resumo tr[data-func]', trs => trs.map(t => t.dataset.func).filter(id => id.startsWith('f-'))), ['f-bia', 'f-carlos', 'f-eva']);
  assert.deepStrictEqual(await linha(p, 'f-bia'), ['Bia Banco', '8:00 + sáb 4:00', '46:00', '44:00', '+2:00', '0:00', '+5:00']);
  assert.deepStrictEqual(await linha(p, 'f-carlos'), ['Carlos Corte', '8:00', '4:00', '24:00', '-20:00', '0:00', '-20:00']);
  assert.deepStrictEqual(await linha(p, 'f-eva'), ['Eva Ex', '8:00', '8:00', '8:00', '0:00', '0:00', '0:00']);
  // aviso: abaixo de -10:00 (o padrão)
  assert.match(semEspaco(await p.textContent('#b-avisos')), /Carlos Corte \(-20:00\)/);
  assert.doesNotMatch(await p.textContent('#b-avisos'), /Bia/);
  assert.strictEqual(await p.getAttribute('#b-resumo tr[data-func="f-carlos"]', 'class'), 'marcado');
  // setembro: só o dia 30 da Bia e o ajuste; a Eva desligada não tem registro lá
  await p.fill('#b-mes', '2026-09');
  await p.locator('#b-mes').dispatchEvent('change');
  assert.deepStrictEqual(await linha(p, 'f-bia'), ['Bia Banco', '8:00 + sáb 4:00', '9:00', '8:00', '+1:00', '+2:00', '+3:00']);
  assert.deepStrictEqual(await linha(p, 'f-carlos'), ['Carlos Corte', '8:00', '0:00', '0:00', '0:00', '0:00', '0:00']);
  assert.strictEqual(await p.locator('#b-resumo tr[data-func="f-eva"]').count(), 0);
  assert.deepStrictEqual(await lancamentos(p), ['30/09/2026 | Bia Banco | Ajuste | +2:00 | Curso fora do horário | admin 30/09/2026 17:00']);
  await p.fill('#b-mes', '2026-10');
  await p.locator('#b-mes').dispatchEvent('change');

  // lançamento sem justificativa: avisa e não grava
  await p.selectOption('#b-func', 'f-bia');
  await p.selectOption('#b-tipo', 'folga');
  await p.fill('#b-data', '2026-10-07');
  await p.fill('#b-horas', '2:00');
  await limparToast(p);
  await p.click('#f-banco button[type="submit"]');
  await esperarToast(p, 'justificativa');
  assert.strictEqual((await dados(ctx)).bancohoras.length, 1);
  // folga compensada: tira as horas; quem lançou e quando ficam gravados
  await p.fill('#b-just', 'Saiu mais cedo na quarta, compensou');
  await p.click('#f-banco button[type="submit"]');
  await p.waitForFunction(() => document.querySelector('#b-resumo tr[data-func="f-bia"] td:last-child').textContent.trim() === '+3:00', null, { timeout: 5000 });
  assert.deepStrictEqual((await linha(p, 'f-bia')).slice(4), ['+2:00', '-2:00', '+3:00']);
  const folga = (await dados(ctx)).bancohoras.find(x => x.tipo === 'folga');
  assert.deepStrictEqual([folga.funcionarioId, folga.data, folga.minutos, folga.justificativa, folga.por, folga.em], ['f-bia', '2026-10-07', -120, 'Saiu mais cedo na quarta, compensou', 'admin', HOJE.toISOString()]);
  assert.deepStrictEqual(await lancamentos(p), ['07/10/2026 | Bia Banco | Folga compensada | -2:00 | Saiu mais cedo na quarta, compensou | admin 08/10/2026 12:00']);
  assert.strictEqual(await p.inputValue('#b-just'), '', 'o formulário limpa');

  // Configurações: aviso acima de 2:00 ou abaixo de -25:00
  await p.click('#b-config summary');
  assert.deepStrictEqual([await p.inputValue('#b-acima'), await p.inputValue('#b-abaixo')], ['40:00', '10:00']);
  await p.fill('#b-acima', '2:00');
  await p.fill('#b-abaixo', '25:00');
  await p.click('#f-banco-limites button[type="submit"]');
  await p.waitForFunction(() => /Bia Banco \(\+3:00\)/.test(document.querySelector('#b-avisos').textContent), null, { timeout: 5000 });
  assert.doesNotMatch(await p.textContent('#b-avisos'), /Carlos/);
  const cfg = (await dados(ctx)).config.find(x => x.id === 'bancohoras');
  assert.deepStrictEqual([cfg.acima, cfg.abaixo], [120, 1500]);

  // Zerar: horas pagas na folha com o saldo de agora
  await p.click('[data-acao="banco-zerar"]');
  assert.deepStrictEqual([await p.inputValue('#b-tipo'), await p.inputValue('#b-horas')], ['pago', '3:00']);
  await p.fill('#b-just', 'Pago na folha de outubro');
  await p.click('#f-banco button[type="submit"]');
  await p.waitForFunction(() => document.querySelector('#b-resumo tr[data-func="f-bia"] td:last-child').textContent.trim() === '0:00', null, { timeout: 5000 });
  assert.deepStrictEqual((await linha(p, 'f-bia')).slice(4), ['+2:00', '-5:00', '0:00']);
  assert.strictEqual((await p.textContent('#b-avisos')).trim(), '');
  assert.strictEqual((await dados(ctx)).bancohoras.find(x => x.tipo === 'pago').minutos, -180);
  // saldo negativo não tem o que pagar
  await p.selectOption('#b-func', 'f-carlos');
  await limparToast(p);
  await p.click('[data-acao="banco-zerar"]');
  await esperarToast(p, 'não há horas para pagar');
  // ajuste que soma
  await p.selectOption('#b-tipo', 'ajuste+');
  await p.fill('#b-data', '2026-10-05');
  await p.fill('#b-horas', '8:00');
  await p.fill('#b-just', 'Atestado médico');
  await p.click('#f-banco button[type="submit"]');
  await p.waitForFunction(() => document.querySelector('#b-resumo tr[data-func="f-carlos"] td:last-child').textContent.trim() === '-12:00', null, { timeout: 5000 });
  assert.strictEqual((await dados(ctx)).bancohoras.find(x => x.funcionarioId === 'f-carlos').minutos, 480);

  // Excel do mês: Resumo e Lançamentos
  const xml = await p.evaluate(async () => (await planilhaBanco('2026-10')).text());
  assert.ok(xml.includes('<sheet name="Resumo"') && xml.includes('<sheet name="Lançamentos"'), 'as abas');
  assert.ok(xml.includes('<v>' + (46 * 60 / 1440) + '</v>'), '46:00 trabalhadas');
  for (const t of ['8:00 + sáb 4:00', '-12:00', 'Pago na folha de outubro', 'Horas pagas na folha', 'Atestado médico']) assert.ok(xml.includes(t), 'no Excel: ' + t);
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="banco-excel"]')]);
  assert.strictEqual(baixado.suggestedFilename(), 'banco-de-horas-2026-10.xlsx');
});

teste('RH: dia de férias não conta como hora devida no banco de horas', async () => {
  const ctx = await logado();
  await ctx.clock.setFixedTime(HOJE);
  // Fábio: 8:00 sem sábado; trabalhou quinta 01/10 e está de férias de 02/10 a 07/10
  await pedir(ctx, 'PUT', '/rh/api/dados/funcionarios/f-fabio', { nome: 'Fábio Férias', cpf: '50550550555', jornadaMin: 480, situacao: 'ativo' });
  await trabalhou(ctx, 'f-fabio', '2026-10-01', '08:00-12:00', '13:00-17:00');
  await pedir(ctx, 'PUT', '/rh/api/dados/ferias/fe-fabio', { funcionarioId: 'f-fabio', inicio: '2026-10-02', dias: 6, abono: false });
  const p = await abrir(ctx, '/rh/#bancohoras');
  await esperarServidor(p);
  assert.deepStrictEqual(await linha(p, 'f-fabio'), ['Fábio Férias', '8:00', '8:00', '8:00', '0:00', '0:00', '0:00']);
});

teste('RH: o banco de horas continua rápido com um ano de registros de 50 funcionários', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/#bancohoras');
  await esperarServidor(p);
  const ms = await p.evaluate(() => {
    const hoje = hojeISO(), ini = Date.parse(hoje + 'T12:00:00Z');
    for (let f = 0; f < 50; f++) {
      D.funcionarios.set('fx' + f, { id: 'fx' + f, nome: 'Carga ' + f, jornadaMin: 528, situacao: 'ativo' });
      for (let d = 0; d < 365; d++) {
        const data = new Date(ini - d * 86400000).toISOString().slice(0, 10);
        [['entrada', '08:00'], ['saida', '12:00'], ['entrada', '13:00'], ['saida', '17:48']].forEach(([tipo, hora], i) => D.pontos.set(`px${f}-${d}-${i}`, { id: `px${f}-${d}-${i}`, funcionarioId: 'fx' + f, tipo, data, hora, origem: 'celular' }));
      }
    }
    const t0 = performance.now(); render(); return Math.round(performance.now() - t0);
  });
  assert.ok(ms < 1000, 'milissegundos: ' + ms);
});

teste('celular 390px: aba Banco de horas sem rolagem para o lado', async () => {
  const ctx = await logado(CELULAR);
  const p = await abrir(ctx, '/rh/#bancohoras');
  await esperarServidor(p);
  await p.fill('#b-mes', '2026-10');
  await p.locator('#b-mes').dispatchEvent('change');
  await p.click('#b-config summary');
  assert.ok(await larguraDaPagina(p) <= 390, 'largura: ' + await larguraDaPagina(p));
});

teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
