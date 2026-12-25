'use strict';
/* Testes de tela do cadastro do funcionário no RH (Playwright): o salário e o PIS no formulário (os dois
   opcionais; o PIS com o dígito conferido e sem repetir), na lista e na edição; e o Relatório do mês com
   o PIS no cabeçalho de cada funcionário (tela, Excel e impressão), sem o salário, de todos ou de um
   funcionário de cada vez. Rodar: node --test painel/testes/rh-cadastro-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página do RH de verdade.
   Nomes, CPF, PIS e salários inventados (o PIS só com o dígito certo). */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 105; // porta só deste arquivo
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-rh-cadastro-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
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
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 } }, opc));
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
const funcionarios = async ctx => (await pedir(ctx, 'GET', '/rh/api/dados')).funcionarios;
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
const semEspaco = s => String(s).replace(/\s+/g, ' ').trim();
const larguraDaPagina = p => p.evaluate(() => document.documentElement.scrollWidth);
const CELULAR = { viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const toastTem = (p, t) => p.waitForFunction(t => document.querySelector('#toast').className.includes('show') && document.querySelector('#toast').textContent.includes(t), t, { timeout: 5000 });
const limparToast = p => p.evaluate(() => { const t = document.querySelector('#toast'); t.textContent = ''; t.className = 'toast'; });
const salvar = p => p.click('#f-func button[type="submit"]');
const linhaDe = (p, nome) => p.locator('#t-func tbody tr').filter({ hasText: nome });
const semear = async (ctx, funcs) => { for (const [id, f] of Object.entries(funcs)) await pedir(ctx, 'PUT', '/rh/api/dados/funcionarios/' + id, Object.assign({ cpf: '', cargo: 'Motorista', jornadaMin: 480, situacao: 'ativo' }, f)); };
const ponto = (ctx, funcionarioId, tipo, data, hora) => pedir(ctx, 'POST', '/rh/api/pontos', { funcionarioId, tipo, data, hora, justificativa: 'Teste do relatório' });
// salva pelo formulário e espera o toast (o erro) ou o funcionário gravado
async function salvarComErro(p, pedaco) { await limparToast(p); await salvar(p); await toastTem(p, pedaco); }

teste('PIS: 11 números com o dígito conferido (pesos 3,2,9,8,7,6,5,4,3,2; 10 e 11 viram 0) e mostrado como 000.00000.00-0', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/#funcionarios');
  await esperarServidor(p);
  const validos = ['12345678900', '40000000000', '10000000008', '12034567899', '98765432103'];
  const errados = ['12345678901', '10000000000', '00000000000', '1234567890', '123456789000', '', '1234567890a'];
  assert.deepStrictEqual(await p.evaluate(l => l.map(x => pisValido(x)), validos), validos.map(() => true));
  assert.deepStrictEqual(await p.evaluate(l => l.map(x => pisValido(x)), errados), errados.map(() => false));
  assert.deepStrictEqual(await p.evaluate(() => [fmtPIS('12345678900'), fmtPIS(''), fmtPIS(undefined)]), ['123.45678.90-0', '', '']);
});

teste('Funcionários: o salário e o PIS são opcionais, conferidos quando preenchidos, aparecem na lista e voltam na edição', async () => {
  const ctx = await logado();
  // um funcionário de antes, sem os dois campos, continua editável
  await semear(ctx, { 'f-antigo': { nome: 'Ari Antigo', cpf: '10120230355' } });
  const p = await abrir(ctx, '/rh/#funcionarios');
  await esperarServidor(p);
  assert.strictEqual(semEspaco(await p.locator('label:has(#fu-salario)').textContent()), 'Salário (R$)');
  assert.strictEqual(semEspaco(await p.locator('label:has(#fu-pis)').textContent()), 'PIS');
  assert.strictEqual(await p.getAttribute('#fu-pis', 'placeholder'), '000.00000.00-0');
  await linhaDe(p, 'Ari Antigo').locator('[data-acao="editar"]').click();
  assert.deepStrictEqual([await p.inputValue('#fu-salario'), await p.inputValue('#fu-pis')], ['', '']);
  await p.fill('#fu-cargo', 'Operador');
  await limparToast(p);
  await salvar(p);
  await p.waitForSelector('#d-senha[open]'); // ainda não tinha a senha do app: ganha agora
  await p.click('[data-acao="fechar-senha"]');
  await toastTem(p, 'Funcionário salvo.');
  let antigo = (await funcionarios(ctx)).find(x => x.id === 'f-antigo');
  assert.deepStrictEqual([antigo.cargo, antigo.salario, antigo.pis], ['Operador', null, '']);

  // novo, com os dois em branco: cadastra
  await p.fill('#fu-nome', 'Bia Nova');
  await p.fill('#fu-cpf', '101.202.303-66');
  await p.fill('#fu-jornada', '8:00');
  await salvar(p);
  await p.waitForSelector('#d-senha[open]');
  await p.click('[data-acao="fechar-senha"]');
  let bia = (await funcionarios(ctx)).find(x => x.nome === 'Bia Nova');
  assert.deepStrictEqual([bia.salario, bia.pis], [null, '']);

  // preenchidos errados: não grava e diz o que conferir
  await linhaDe(p, 'Bia Nova').locator('[data-acao="editar"]').click();
  for (const pis of ['123.45678.90-1', '123', 'abc']) {
    await p.fill('#fu-pis', pis);
    await salvarComErro(p, 'PIS');
  }
  await p.fill('#fu-pis', '');
  for (const salario of ['dois mil', '0', '-5']) {
    await p.fill('#fu-salario', salario);
    await salvarComErro(p, 'salário');
  }
  bia = (await funcionarios(ctx)).find(x => x.nome === 'Bia Nova');
  assert.deepStrictEqual([bia.salario, bia.pis], [null, ''], 'nada errado foi gravado');

  // certos: o PIS com a pontuação e o salário como se escreve (2.500,50)
  await p.fill('#fu-pis', '123.45678.90-0');
  await p.fill('#fu-salario', '2.500,50');
  await limparToast(p);
  await salvar(p);
  await toastTem(p, 'Funcionário salvo.');
  bia = (await funcionarios(ctx)).find(x => x.nome === 'Bia Nova');
  assert.deepStrictEqual([bia.salario, bia.pis, bia.cpf, bia.jornadaMin], [2500.5, '12345678900', '10120230366', 480]);
  const linha = semEspaco(await linhaDe(p, 'Bia Nova').textContent());
  assert.match(linha, /PIS 123\.45678\.90-0/);
  assert.match(linha, /R\$ 2\.500,50/);
  assert.doesNotMatch(semEspaco(await linhaDe(p, 'Ari Antigo').textContent()), /PIS|R\$/, 'quem não tem não mostra');
  await linhaDe(p, 'Bia Nova').locator('[data-acao="editar"]').click();
  assert.deepStrictEqual([await p.inputValue('#fu-salario'), await p.inputValue('#fu-pis')], ['2500,5', '123.45678.90-0']);
  await p.click('[data-acao="cancelar-func"]');
  assert.deepStrictEqual([await p.inputValue('#fu-salario'), await p.inputValue('#fu-pis')], ['', '']);

  // dois funcionários não ficam com o mesmo PIS (escrito sem a pontuação também vale)
  await linhaDe(p, 'Ari Antigo').locator('[data-acao="editar"]').click();
  await p.fill('#fu-pis', '12345678900');
  await salvarComErro(p, 'Bia Nova');
  assert.strictEqual((await funcionarios(ctx)).find(x => x.id === 'f-antigo').pis, '');
  await p.fill('#fu-pis', '10000000008');
  await p.fill('#fu-salario', '1800');
  await limparToast(p);
  await salvar(p);
  await toastTem(p, 'Funcionário salvo.');
  antigo = (await funcionarios(ctx)).find(x => x.id === 'f-antigo');
  assert.deepStrictEqual([antigo.salario, antigo.pis], [1800, '10000000008']);
  // salvar de novo o próprio PIS não conta como repetido; e apagar os dois volta a ficar em branco
  await linhaDe(p, 'Ari Antigo').locator('[data-acao="editar"]').click();
  await limparToast(p);
  await salvar(p);
  await toastTem(p, 'Funcionário salvo.');
  await linhaDe(p, 'Ari Antigo').locator('[data-acao="editar"]').click();
  await p.fill('#fu-pis', '');
  await p.fill('#fu-salario', '');
  await limparToast(p);
  await salvar(p);
  await toastTem(p, 'Funcionário salvo.');
  antigo = (await funcionarios(ctx)).find(x => x.id === 'f-antigo');
  assert.deepStrictEqual([antigo.salario, antigo.pis], [null, '']);
});

teste('Relatório do mês: o PIS no cabeçalho do funcionário (tela, Excel e impressão), sem o salário; de todos ou de um de cada vez', async () => {
  const ctx = await logado();
  await semear(ctx, {
    'r-ana': { nome: 'Ana Relatório', cpf: '10120230377', pis: '12034567899', salario: 4321.09, jornadaMin: 480 },
    'r-beto': { nome: 'Beto Relatório', cpf: '10120230388', jornadaMin: 480 },
    'r-saiu': { nome: 'Caio Saiu', cpf: '10120230399', pis: '98765432103', situacao: 'desligado' },
  });
  await ponto(ctx, 'r-ana', 'entrada', '2026-10-05', '08:00'); await ponto(ctx, 'r-ana', 'saida', '2026-10-05', '12:00');
  await ponto(ctx, 'r-ana', 'entrada', '2026-10-06', '08:00'); await ponto(ctx, 'r-ana', 'saida', '2026-10-06', '17:30');
  await ponto(ctx, 'r-beto', 'entrada', '2026-10-05', '07:00'); await ponto(ctx, 'r-beto', 'saida', '2026-10-05', '10:00');
  const p = await abrir(ctx, '/rh/#relatorio');
  await esperarServidor(p);
  await p.fill('#m-mes', '2026-10');
  await p.locator('#m-mes').dispatchEvent('change');
  const bloco = id => p.locator(`.rel-func[data-func="${id}"]`);
  // só os deste teste: os funcionários dos testes de antes continuam no servidor
  const blocos = () => p.$$eval('.rel-func', bs => bs.map(b => b.dataset.func).filter(id => id.startsWith('r-')));
  await bloco('r-ana').waitFor({ timeout: 5000 });

  // todos: o resumo e um bloco por funcionário (o desligado sem registro no mês fica de fora)
  assert.deepStrictEqual(await p.$$eval('#m-func option', os => os.map(o => o.textContent).filter(t => !/Antigo|Nova/.test(t))), ['Todos', 'Ana Relatório', 'Beto Relatório', 'Caio Saiu (desligado)']);
  assert.deepStrictEqual(await blocos(), ['r-ana', 'r-beto']);
  assert.strictEqual(await p.locator('#m-resumo').count(), 1);
  const cabAna = semEspaco(await bloco('r-ana').locator('p.hint').textContent());
  assert.match(cabAna, /CPF 101\.202\.303-77 · PIS 120\.34567\.89-9 · Motorista · jornada do dia 8:00 · outubro de 2026/);
  assert.doesNotMatch(semEspaco(await bloco('r-beto').locator('p.hint').textContent()), /PIS/, 'quem não tem PIS não mostra');
  assert.strictEqual(await bloco('r-ana').locator('tr[data-dia]').count(), 31, 'todos os dias do mês');
  assert.deepStrictEqual((await bloco('r-ana').locator('tr[data-dia="2026-10-06"] td').allTextContents()).slice(1, 5), ['08:00', '17:30', '9:30', '1:30']);
  assert.strictEqual((await bloco('r-ana').locator('.total-horas').textContent()).trim(), '13:30');
  assert.doesNotMatch(await p.textContent('#m-conteudo'), /4321|4\.321|Salário/i, 'o salário não entra no relatório');
  let xml = await p.evaluate(() => planilhaMes('2026-10').text());
  for (const x of ['<sheet name="Resumo"', '<sheet name="Ana Relatório"', '<sheet name="Beto Relatório"', 'PIS 120.34567.89-9']) assert.ok(xml.includes(x), 'no Excel de todos: ' + x);
  assert.doesNotMatch(xml, /4321|Salário/i, 'o salário não vai para o Excel');
  let [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="excel"]')]);
  assert.strictEqual(baixado.suggestedFilename(), 'ponto-2026-10.xlsx');
  // na impressão de todos, cada funcionário começa numa folha
  await p.emulateMedia({ media: 'print' });
  assert.deepStrictEqual(await p.$$eval('.rel-func[data-func^="r-"]', bs => bs.map(b => getComputedStyle(b).breakBefore)), ['page', 'page']);
  assert.match(semEspaco(await bloco('r-ana').locator('p.hint').textContent()), /PIS 120\.34567\.89-9/);
  await p.emulateMedia({ media: 'screen' });

  // um de cada vez: só o bloco dele na tela, no Excel e na impressão (numa folha só, sem o resumo)
  await p.selectOption('#m-func', 'r-ana');
  await p.waitForFunction(() => document.querySelectorAll('.rel-func').length === 1);
  assert.deepStrictEqual(await blocos(), ['r-ana']);
  assert.strictEqual(await p.locator('#m-resumo').count(), 0);
  assert.strictEqual((await bloco('r-ana').locator('.total-horas').textContent()).trim(), '13:30');
  assert.strictEqual((await bloco('r-ana').locator('.total-extra').textContent()).trim(), '1:30');
  xml = await p.evaluate(() => planilhaMes('2026-10', 'r-ana').text());
  assert.deepStrictEqual(xml.match(/<sheet name="[^"]*"/g), ['<sheet name="Ana Relatório"']);
  assert.ok(xml.includes('PIS 120.34567.89-9') && xml.includes('<v>' + (810 / 1440) + '</v>'), 'o PIS e o total 13:30 no Excel dele');
  assert.doesNotMatch(xml, /Beto|4321/);
  [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="excel"]')]);
  assert.strictEqual(baixado.suggestedFilename(), 'ponto-2026-10-ana-relatorio.xlsx');
  await p.emulateMedia({ media: 'print' });
  assert.ok(!(await p.isVisible('#m-func')), 'sem os filtros na impressão');
  assert.ok(await bloco('r-ana').isVisible());
  assert.deepStrictEqual(await p.$$eval('.rel-func', bs => bs.map(b => getComputedStyle(b).breakBefore)), ['auto'], 'um só: sem folha em branco antes');
  assert.match(await p.textContent('.so-impressao'), /Controle interno de ponto/);
  await p.emulateMedia({ media: 'screen' });

  // o desligado sem registro no mês sai quando é escolhido; "Todos" volta ao que era
  await p.selectOption('#m-func', 'r-saiu');
  await p.waitForFunction(() => !!document.querySelector('.rel-func[data-func="r-saiu"]'));
  assert.deepStrictEqual(await blocos(), ['r-saiu']);
  assert.match(semEspaco(await bloco('r-saiu').locator('p.hint').textContent()), /PIS 987\.65432\.10-3/);
  assert.strictEqual((await bloco('r-saiu').locator('.total-horas').textContent()).trim(), '0:00');
  await p.selectOption('#m-func', '');
  await p.waitForSelector('#m-resumo');
  assert.deepStrictEqual(await blocos(), ['r-ana', 'r-beto']);
});

teste('celular 375px: o cadastro e o relatório de um funcionário sem rolagem para o lado', async () => {
  const ctx = await logado(CELULAR);
  await semear(ctx, { 'c-cel': { nome: 'Dora Celular de Nome Comprido', cpf: '10120230400', pis: '10203040500', salario: 12345.67 } });
  await ponto(ctx, 'c-cel', 'entrada', '2026-10-05', '08:00'); await ponto(ctx, 'c-cel', 'saida', '2026-10-05', '12:00');
  const p = await abrir(ctx, '/rh/#funcionarios');
  await esperarServidor(p);
  await linhaDe(p, 'Dora Celular').waitFor();
  assert.ok(await larguraDaPagina(p) <= 375, 'cadastro: ' + await larguraDaPagina(p));
  await p.evaluate(() => { location.hash = 'relatorio'; });
  await p.fill('#m-mes', '2026-10');
  await p.locator('#m-mes').dispatchEvent('change');
  await p.selectOption('#m-func', 'c-cel');
  await p.waitForFunction(() => document.querySelectorAll('.rel-func').length === 1);
  assert.ok(await larguraDaPagina(p) <= 375, 'relatório: ' + await larguraDaPagina(p));
});

teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
