'use strict';
/* Testes de tela das Férias do RH (Playwright): a data de admissão no cadastro, a aba Férias
   (períodos aquisitivo e concessivo, saldo, marcar, editar e apagar), os avisos e o dia de férias no
   relatório do mês. Rodar: node --test painel/testes/ferias-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página do RH de verdade.
   O relógio das páginas fica parado em 30/11/2026 (clock do Playwright): os avisos dependem de "hoje". */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test pode rodar este arquivo junto do telas.test.js: 24 portas depois da dele
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 24;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-ferias-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
const HOJE = new Date('2026-11-30T12:00:00-03:00');
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'rh', 'rh.html'), path.join(PUBLICO, 'rh.html'));
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle de Operação']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);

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
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }, opc));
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

async function semear(ctx, funcs, ferias = []) {
  for (const [id, f] of Object.entries(funcs)) await pedir(ctx, 'PUT', '/rh/api/dados/funcionarios/' + id, Object.assign({ cpf: '', cargo: 'Motorista', jornadaMin: 480, situacao: 'ativo' }, f));
  for (const [id, funcionarioId, inicio, dias, extra] of ferias) await pedir(ctx, 'PUT', '/rh/api/dados/ferias/' + id, Object.assign({ funcionarioId, inicio, dias, abono: false, avisoDado: false, obs: '' }, extra));
}
const linhas = (p, sel) => p.$$eval(sel, trs => trs.map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent.replace(/\s+/g, ' ').trim())));
const periodos = (p, fid) => linhas(p, `.fe-func[data-func="${fid}"] .fe-periodos tbody tr`);
const avisos = (p, sel) => p.$$eval(sel + ' li', ls => ls.map(l => l.textContent.replace(/\s+/g, ' ').trim()));
const toastDiz = (p, t) => p.waitForFunction(t => document.querySelector('#toast').textContent === t, t, { timeout: 5000 });

teste('Cadastro: a data de admissão grava e volta ao editar; sem ela também salva', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/#funcionarios');
  await esperarServidor(p);
  assert.match(semEspaco(await p.textContent('label:has(#fu-admissao)')), /^Admissão/);
  await p.fill('#fu-nome', 'Lia Admitida');
  await p.fill('#fu-cpf', '12312312301');
  await p.fill('#fu-jornada', '8:00');
  await p.fill('#fu-admissao', '2026-03-02');
  await p.click('#f-func button[type="submit"]');
  await p.waitForFunction(() => document.querySelector('#t-func').textContent.includes('Lia Admitida'));
  await p.click('[data-acao="fechar-senha"]');
  const f = (await dados(ctx)).funcionarios.find(x => x.nome === 'Lia Admitida');
  assert.strictEqual(f.admissao, '2026-03-02');
  await p.click(`[data-acao="editar"][data-id="${f.id}"]`);
  assert.strictEqual(await p.inputValue('#fu-admissao'), '2026-03-02');
  await p.fill('#fu-admissao', '');
  await p.click('#f-func button[type="submit"]');
  await p.waitForFunction(() => document.querySelector('#fu-titulo').textContent === 'Novo funcionário');
  assert.strictEqual((await dados(ctx)).funcionarios.find(x => x.id === f.id).admissao, '');
  assert.strictEqual(await p.inputValue('#fu-admissao'), '', 'o formulário limpo vem sem a data');
});

teste('Aba Férias: períodos aquisitivo e concessivo, saldo tirando do período mais antigo, e os avisos (aqui e em Registros), com 29/02 e dia 31', async () => {
  const ctx = await logado();
  await semear(ctx, {
    'f-ana': { nome: 'Ana Férias', admissao: '2023-06-01' },
    'f-bia': { nome: 'Bia Bissexta', admissao: '2024-02-29' }, // ano bissexto: sem 29/02, o período seguinte começa em 01/03
    'f-caio': { nome: 'Caio Prazo', admissao: '2025-01-30' }, // concessivo termina em 29/01/2027: hoje + 60 dias
    'f-davi': { nome: 'Davi Dia31', admissao: '2025-01-31' }, // concessivo termina em 30/01/2027: hoje + 61 dias
    'f-eva': { nome: 'Eva Sem Admissão' },
    'f-ivo': { nome: 'Ivo Desligado', admissao: '2020-01-10', situacao: 'desligado' },
  }, [
    ['fe-a1', 'f-ana', '2024-07-01', 20, { abono: true }],
    ['fe-a2', 'f-ana', '2025-07-01', 30],
    ['fe-a3', 'f-ana', '2026-08-01', 15],
    ['fe-a4', 'f-ana', '2027-01-10', 25, { obs: 'Viagem' }], // 15 dias do período 3 e 10 do 4
    ['fe-d1', 'f-davi', '2026-12-31', 10], // começa em hoje + 31 dias: ainda sem aviso
    ['fe-e1', 'f-eva', '2026-12-30', 30], // hoje + 30 dias: dar o aviso
    ['fe-e2', 'f-eva', '2026-12-10', 10, { avisoDado: true }],
  ]);
  const p = await abrir(ctx, '/rh/#ferias');
  await esperarServidor(p);
  assert.strictEqual(semEspaco(await p.locator('.abas a[data-aba="ferias"]').textContent()), 'Férias');
  assert.strictEqual(await p.getAttribute('[data-aba="ferias"]', 'aria-current'), 'page');
  await p.locator('.fe-func[data-func="f-ana"]').waitFor({ timeout: 5000 });
  assert.deepStrictEqual(await periodos(p, 'f-ana'), [
    ['01/06/2023 a 31/05/2024', '01/06/2024 a 31/05/2025', '30', '30', '0', 'em dia'],
    ['01/06/2024 a 31/05/2025', '01/06/2025 a 31/05/2026', '30', '30', '0', 'em dia'],
    ['01/06/2025 a 31/05/2026', '01/06/2026 a 31/05/2027', '30', '30', '0', 'em dia'],
    ['01/06/2026 a 31/05/2027', '01/06/2027 a 31/05/2028', '30', '10', '20', 'em aquisição'],
  ]);
  assert.deepStrictEqual((await linhas(p, '.fe-func[data-func="f-ana"] .fe-lista tbody tr')).map(l => l.slice(0, 5)), [
    ['01/07/2024 a 20/07/2024', '20', 'sim', 'não', ''],
    ['01/07/2025 a 30/07/2025', '30', 'não', 'não', ''],
    ['01/08/2026 a 15/08/2026', '15', 'não', 'não', ''],
    ['10/01/2027 a 03/02/2027', '25', 'não', 'não', 'Viagem'],
  ]);
  assert.match(semEspaco(await p.textContent('.fe-func[data-func="f-ana"]')), /Admissão 01\/06\/2023/);
  assert.deepStrictEqual(await periodos(p, 'f-bia'), [
    ['29/02/2024 a 28/02/2025', '01/03/2025 a 28/02/2026', '30', '0', '30', 'vencidas: pagar em dobro'],
    ['01/03/2025 a 28/02/2026', '01/03/2026 a 28/02/2027', '30', '0', '30', 'a dar até 28/02/2027'],
    ['01/03/2026 a 28/02/2027', '01/03/2027 a 28/02/2028', '30', '0', '30', 'em aquisição'], // 29/02/2028 já começa o período seguinte
  ]);
  assert.deepStrictEqual((await periodos(p, 'f-caio'))[0], ['30/01/2025 a 29/01/2026', '30/01/2026 a 29/01/2027', '30', '0', '30', 'prazo termina em 60 dias']);
  assert.deepStrictEqual((await periodos(p, 'f-davi'))[0], ['31/01/2025 a 30/01/2026', '31/01/2026 a 30/01/2027', '30', '10', '20', 'a dar até 30/01/2027']);
  assert.match(semEspaco(await p.textContent('.fe-func[data-func="f-eva"]')), /Sem data de admissão/);
  assert.strictEqual(await p.locator('.fe-func[data-func="f-eva"] .fe-lista tbody tr').count(), 2);
  assert.strictEqual(await p.locator('.fe-func[data-func="f-ivo"]').count(), 0, 'desligado fica de fora');
  const esperados = [
    'Bia Bissexta: férias vencidas do período 29/02/2024 a 28/02/2025, com 30 dias de saldo. Passou do prazo: a CLT manda pagar em dobro.',
    'Caio Prazo: o prazo para dar as férias do período 30/01/2025 a 29/01/2026 termina em 29/01/2027, com 30 dias de saldo.',
    'Eva Sem Admissão: férias a partir de 30/12/2026: entregue o aviso de férias por escrito (CLT art. 135) e marque "Aviso de férias entregue".',
  ];
  assert.deepStrictEqual(await avisos(p, '#fe-avisos'), esperados);
  // os mesmos avisos onde o RH vê os avisos do ponto: em Registros
  await p.evaluate(() => { location.hash = 'registros'; });
  await p.waitForSelector('#r-ferias li');
  assert.deepStrictEqual(await avisos(p, '#r-ferias'), esperados);
});

teste('Aba Férias: marcar, conferir, editar e apagar pela tela; regras do formulário', async () => {
  const ctx = await logado();
  await semear(ctx, { 'f-gil': { nome: 'Gil Teste', admissao: '2025-03-10' } });
  const p = await abrir(ctx, '/rh/#ferias');
  await esperarServidor(p);
  const bloco = p.locator('.fe-func[data-func="f-gil"]');
  await bloco.waitFor({ timeout: 5000 });
  assert.deepStrictEqual(await periodos(p, 'f-gil'), [
    ['10/03/2025 a 09/03/2026', '10/03/2026 a 09/03/2027', '30', '0', '30', 'a dar até 09/03/2027'],
    ['10/03/2026 a 09/03/2027', '10/03/2027 a 09/03/2028', '30', '0', '30', 'em aquisição'],
  ]);
  assert.match(semEspaco(await bloco.textContent()), /Sem férias marcadas/);
  await p.selectOption('#fe-func', 'f-gil');
  await p.fill('#fe-inicio', '2026-12-14');
  // menos de 5 dias: não grava
  await p.fill('#fe-dias', '4');
  await p.click('#f-ferias button[type="submit"]');
  await toastDiz(p, 'Escreva os dias de férias: de 5 a 30.');
  // abono de 10 dias com 30 de férias: passa de 30
  await p.fill('#fe-dias', '30');
  await p.check('#fe-abono');
  await p.click('#f-ferias button[type="submit"]');
  await toastDiz(p, 'Com o abono de 10 dias, são no máximo 20 dias de férias.');
  const deGil = async () => (await dados(ctx)).ferias.filter(z => z.funcionarioId === 'f-gil');
  assert.deepStrictEqual(await deGil(), []);
  // 20 dias + abono = os 30 do período
  await p.fill('#fe-dias', '20');
  await p.fill('#fe-obs', 'Combinado com o funcionário');
  await p.click('#f-ferias button[type="submit"]');
  await toastDiz(p, 'Férias marcadas.');
  const [x] = await deGil();
  assert.deepStrictEqual([x.funcionarioId, x.inicio, x.dias, x.abono, x.avisoDado, x.obs], ['f-gil', '2026-12-14', 20, true, false, 'Combinado com o funcionário']);
  assert.deepStrictEqual((await periodos(p, 'f-gil'))[0], ['10/03/2025 a 09/03/2026', '10/03/2026 a 09/03/2027', '30', '30', '0', 'em dia']);
  assert.deepStrictEqual((await linhas(p, '.fe-func[data-func="f-gil"] .fe-lista tbody tr')).map(l => l.slice(0, 5)), [['14/12/2026 a 02/01/2027', '20', 'sim', 'não', 'Combinado com o funcionário']]);
  const avisoGil = 'Gil Teste: férias a partir de 14/12/2026: entregue o aviso de férias por escrito (CLT art. 135) e marque "Aviso de férias entregue".';
  assert.ok((await avisos(p, '#fe-avisos')).includes(avisoGil), 'aviso de férias a dar');
  assert.strictEqual(await p.inputValue('#fe-func'), '', 'o formulário limpa depois de salvar');
  // outras férias por cima destas: não grava
  await p.selectOption('#fe-func', 'f-gil');
  await p.fill('#fe-inicio', '2026-12-20');
  await p.fill('#fe-dias', '10');
  await p.click('#f-ferias button[type="submit"]');
  await toastDiz(p, 'Já tem férias marcadas nesses dias: 14/12/2026 a 02/01/2027.');
  assert.strictEqual((await deGil()).length, 1);
  // editar: 15 dias sem abono, aviso entregue
  await bloco.locator(`[data-acao="editar-ferias"][data-id="${x.id}"]`).click();
  assert.strictEqual(await p.textContent('#fe-titulo'), 'Editar férias de Gil Teste');
  assert.deepStrictEqual([await p.inputValue('#fe-func'), await p.inputValue('#fe-inicio'), await p.inputValue('#fe-dias'), await p.isChecked('#fe-abono'), await p.isChecked('#fe-aviso')], ['f-gil', '2026-12-14', '20', true, false]);
  await p.uncheck('#fe-abono');
  await p.fill('#fe-dias', '15');
  await p.check('#fe-aviso');
  await p.click('#f-ferias button[type="submit"]');
  await toastDiz(p, 'Férias salvas.');
  const [y] = await deGil();
  assert.deepStrictEqual([y.dias, y.abono, y.avisoDado, y.criadoEm], [15, false, true, x.criadoEm]);
  assert.deepStrictEqual((await periodos(p, 'f-gil'))[0], ['10/03/2025 a 09/03/2026', '10/03/2026 a 09/03/2027', '30', '15', '15', 'a dar até 09/03/2027']);
  assert.ok(!(await avisos(p, '#fe-avisos')).includes(avisoGil), 'aviso entregue: sem aviso');
  assert.strictEqual(await p.textContent('#fe-titulo'), 'Marcar férias');
  // apagar
  p.once('dialog', d => d.accept());
  await bloco.locator(`[data-acao="apagar-ferias"][data-id="${x.id}"]`).click();
  await toastDiz(p, 'Férias apagadas.');
  assert.deepStrictEqual(await deGil(), []);
  assert.deepStrictEqual((await periodos(p, 'f-gil'))[0][4], '30');
});

teste('Relatório do mês: dia de férias aparece como "Férias" (também no Excel), com 29/02 de ano bissexto', async () => {
  const ctx = await logado();
  await semear(ctx, { 'f-rel': { nome: 'Rui Relatório', admissao: '2023-01-15' } }, [['fe-r1', 'f-rel', '2024-02-20', 15]]); // 20/02 a 05/03/2024
  await pedir(ctx, 'POST', '/rh/api/pontos', { funcionarioId: 'f-rel', tipo: 'entrada', data: '2024-02-19', hora: '08:00', justificativa: 'Teste do relatório' });
  const p = await abrir(ctx, '/rh/#relatorio');
  await esperarServidor(p);
  const obs = async dia => semEspaco(await p.textContent(`.rel-func[data-func="f-rel"] tr[data-dia="${dia}"] td:last-child`));
  await p.fill('#m-mes', '2024-02');
  await p.locator('#m-mes').dispatchEvent('change');
  await p.locator('.rel-func[data-func="f-rel"]').waitFor({ timeout: 5000 });
  assert.strictEqual(await obs('2024-02-19'), 'entrada sem saída; ajustado pelo RH');
  assert.strictEqual(await obs('2024-02-20'), 'Férias');
  assert.strictEqual(await obs('2024-02-29'), 'Férias');
  assert.strictEqual(await p.locator('.rel-func[data-func="f-rel"] tr[data-dia]').filter({ hasText: 'Férias' }).count(), 10);
  const xml = await p.evaluate(() => planilhaMes('2024-02').text());
  assert.strictEqual(xml.split('>Férias<').length - 1, 10, 'Excel: os 10 dias de fevereiro');
  await p.fill('#m-mes', '2024-03');
  await p.locator('#m-mes').dispatchEvent('change');
  await p.waitForFunction(() => !!document.querySelector('.rel-func[data-func="f-rel"] tr[data-dia="2024-03-05"]'));
  assert.strictEqual(await obs('2024-03-05'), 'Férias');
  assert.strictEqual(await obs('2024-03-06'), '');
});

teste('celular 390px: aba Férias sem rolagem para o lado', async () => {
  const ctx = await logado(CELULAR);
  const p = await abrir(ctx, '/rh/#ferias');
  await esperarServidor(p);
  await p.locator('.fe-func').first().waitFor({ timeout: 5000 });
  assert.ok(await larguraDaPagina(p) <= 390, 'largura: ' + await larguraDaPagina(p));
});

teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
