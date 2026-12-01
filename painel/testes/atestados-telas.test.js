'use strict';
/* Testes de tela dos Feriados e atestados do RH (Playwright): a aba Feriados e atestados, a Páscoa e os
   nacionais, o Relatório do mês e o Banco de horas. Rodar: node --test painel/testes/atestados-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página do RH de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test pode rodar este arquivo junto do telas.test.js: quarenta e oito portas depois da dele
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 48;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-atestados-telas-'));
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
// "hoje" na página: sexta, 20 de fevereiro de 2026, meio-dia em Xanxerê (o dia de hoje ainda não conta no banco)
const HOJE = new Date('2026-02-20T15:00:00Z');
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
const limparToast = p => p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
const esperarToast = (p, trecho) => p.waitForFunction(x => document.querySelector('#toast').textContent.includes(x), trecho, { timeout: 15000 });
const CELULAR = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
// as células da linha, separadas por " | "
const celulas = (p, sel) => p.$$eval(sel + ' td', tds => tds.map(t => t.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
const feriadosDe = async (ctx, ano) => (await dados(ctx)).feriados.filter(x => String(x.data).startsWith(ano)).map(x => [x.data, x.nome, x.tipo]).sort((a, b) => a[0].localeCompare(b[0]));
async function funcionario(ctx, id, nome, extra = {}) {
  await pedir(ctx, 'PUT', '/rh/api/dados/funcionarios/' + id, Object.assign({ nome, cpf: '', cargo: 'Operador', jornadaMin: 480, situacao: 'ativo' }, extra));
}
// entrada e saída pelo RH (com justificativa), como o celular gravaria
async function trabalhou(ctx, fid, data, ...pares) {
  for (const par of pares) {
    const [e, s] = par.split('-');
    for (const [tipo, hora] of [['entrada', e], ['saida', s]]) await pedir(ctx, 'POST', '/rh/api/pontos', { funcionarioId: fid, data, hora, tipo, justificativa: 'Teste da tela' });
  }
}

teste('Páscoa (algoritmo gregoriano anônimo) certa em vários anos', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/#atestados');
  await esperarServidor(p);
  const certas = { 1961: '1961-04-02', 2000: '2000-04-23', 2008: '2008-03-23', 2011: '2011-04-24', 2019: '2019-04-21', 2024: '2024-03-31', 2025: '2025-04-20', 2026: '2026-04-05', 2027: '2027-03-28', 2028: '2028-04-16', 2038: '2038-04-25', 2285: '2285-03-22' };
  assert.deepStrictEqual(await p.evaluate(anos => Object.fromEntries(anos.map(a => [a, atfPascoa(Number(a))])), Object.keys(certas)), certas);
});

teste('Aba Feriados e atestados: "Pôr os nacionais" de 2026 e 2027 com os móveis da Páscoa, sem repetir; feriado municipal e ponto facultativo pela tela', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/#atestados');
  await esperarServidor(p);
  assert.strictEqual(semEspaco(await p.textContent('.abas a[data-aba="atestados"]')), 'Feriados e atestados');
  assert.strictEqual(await p.getAttribute('.abas a[data-aba="atestados"]', 'aria-current'), 'page');
  assert.ok(await p.isHidden('#v-registros') && await p.isVisible('#v-atestados'));
  assert.strictEqual(await p.inputValue('#atf-ano'), '2026', 'abre no ano de hoje');
  assert.strictEqual(semEspaco(await p.textContent('[data-acao="atf-nacionais"]')), 'Pôr os nacionais de 2026');

  await p.click('[data-acao="atf-nacionais"]');
  await esperarToast(p, '13 feriados de 2026');
  assert.deepStrictEqual(await feriadosDe(ctx, '2026'), [
    ['2026-01-01', 'Confraternização Universal', 'nacional'],
    ['2026-02-16', 'Carnaval (segunda)', 'facultativo'],
    ['2026-02-17', 'Carnaval (terça)', 'facultativo'],
    ['2026-04-03', 'Sexta-feira Santa', 'nacional'],
    ['2026-04-21', 'Tiradentes', 'nacional'],
    ['2026-05-01', 'Dia do Trabalho', 'nacional'],
    ['2026-06-04', 'Corpus Christi', 'facultativo'],
    ['2026-09-07', 'Independência do Brasil', 'nacional'],
    ['2026-10-12', 'Nossa Senhora Aparecida', 'nacional'],
    ['2026-11-02', 'Finados', 'nacional'],
    ['2026-11-15', 'Proclamação da República', 'nacional'],
    ['2026-11-20', 'Dia Nacional de Zumbi e da Consciência Negra', 'nacional'],
    ['2026-12-25', 'Natal', 'nacional'],
  ]);
  assert.ok((await dados(ctx)).feriados.every(x => x.dispensa === false), 'o ponto facultativo começa sem dispensa');
  assert.strictEqual(await p.locator('#atf-t-feriados tbody tr[data-data]').count(), 13);
  assert.match(await celulas(p, '#atf-t-feriados tr[data-data="2026-04-03"]'), /^03\/04\/2026 \| sex \| Sexta-feira Santa \| Nacional \| folga \|/);
  assert.match(await celulas(p, '#atf-t-feriados tr[data-data="2026-02-16"]'), /Carnaval \(segunda\) \| Ponto facultativo \| trabalha normal \|/);

  // de novo: não repete
  await limparToast(p);
  await p.click('[data-acao="atf-nacionais"]');
  await esperarToast(p, 'já estão lançados');
  assert.strictEqual((await dados(ctx)).feriados.length, 13);

  // 2027: a Páscoa é 28/03
  await p.fill('#atf-ano', '2027');
  await p.locator('#atf-ano').dispatchEvent('change');
  assert.strictEqual(semEspaco(await p.textContent('[data-acao="atf-nacionais"]')), 'Pôr os nacionais de 2027');
  assert.strictEqual(await p.locator('#atf-t-feriados tbody tr[data-data]').count(), 0, 'só os feriados do ano escolhido');
  await p.click('[data-acao="atf-nacionais"]');
  await esperarToast(p, '13 feriados de 2027');
  const de2027 = await feriadosDe(ctx, '2027');
  for (const x of [['2027-02-08', 'Carnaval (segunda)', 'facultativo'], ['2027-02-09', 'Carnaval (terça)', 'facultativo'], ['2027-03-26', 'Sexta-feira Santa', 'nacional'], ['2027-05-27', 'Corpus Christi', 'facultativo'], ['2027-11-20', 'Dia Nacional de Zumbi e da Consciência Negra', 'nacional']]) {
    assert.ok(de2027.some(y => y.join() === x.join()), '2027: ' + x.join(' '));
  }
  assert.strictEqual(de2027.length, 13);
  assert.strictEqual(await p.locator('#atf-t-feriados tbody tr[data-data]').count(), 13);

  // feriado municipal pela tela; a caixa "a empresa dispensa" só aparece no ponto facultativo
  await p.fill('#atf-ano', '2026');
  await p.locator('#atf-ano').dispatchEvent('change');
  await p.selectOption('#atf-fe-tipo', 'municipal');
  assert.ok(await p.isHidden('#atf-fe-dispensa'));
  await limparToast(p);
  await p.click('#atf-f-feriado button[type="submit"]');
  await esperarToast(p, 'data');
  await p.fill('#atf-fe-data', '2026-02-18');
  await p.fill('#atf-fe-nome', 'Aniversário da Cidade Teste');
  await p.click('#atf-f-feriado button[type="submit"]');
  await p.waitForSelector('#atf-t-feriados tr[data-data="2026-02-18"]', { timeout: 5000 });
  const mun = (await dados(ctx)).feriados.find(x => x.data === '2026-02-18');
  assert.deepStrictEqual([mun.nome, mun.tipo], ['Aniversário da Cidade Teste', 'municipal']);
  assert.strictEqual(await p.inputValue('#atf-fe-nome'), '', 'o formulário limpa');

  // Carnaval (terça): a empresa dispensa
  const ter = (await dados(ctx)).feriados.find(x => x.data === '2026-02-17');
  await p.click(`[data-acao="atf-editar-feriado"][data-id="${ter.id}"]`);
  assert.strictEqual(await p.inputValue('#atf-fe-nome'), 'Carnaval (terça)');
  assert.ok(await p.isVisible('#atf-fe-dispensa'));
  await p.check('#atf-fe-dispensa');
  await p.click('#atf-f-feriado button[type="submit"]');
  await p.waitForFunction(() => /a empresa dispensa/.test(document.querySelector('#atf-t-feriados tr[data-data="2026-02-17"]').textContent), null, { timeout: 5000 });
  assert.strictEqual((await dados(ctx)).feriados.find(x => x.id === ter.id).dispensa, true);

  // apagar
  p.once('dialog', d => d.accept());
  await p.click(`[data-acao="atf-apagar-feriado"][data-id="${mun.id}"]`);
  await p.waitForSelector('#atf-t-feriados tr[data-data="2026-02-18"]', { state: 'detached', timeout: 5000 });
  assert.ok(!(await dados(ctx)).feriados.some(x => x.id === mun.id));
});

teste('Atestados: lançar pela tela com o PDF nos arquivos do RH, declaração de horas, editar e apagar; regras do formulário', async () => {
  const ctx = await logado();
  await funcionario(ctx, 'f-ana', 'Ana Atestado');
  await funcionario(ctx, 'f-ivo', 'Ivo Desligado', { situacao: 'desligado' });
  const p = await abrir(ctx, '/rh/#atestados');
  await esperarServidor(p);
  assert.deepStrictEqual(await p.$$eval('#atf-at-func option', os => os.map(o => o.textContent)), ['Escolha', 'Ana Atestado']);
  // as horas só aparecem na declaração de horas
  assert.ok(await p.isHidden('#atf-at-horas'));
  await p.selectOption('#atf-at-tipo', 'horas');
  assert.ok(await p.isVisible('#atf-at-horas'));
  await p.selectOption('#atf-at-tipo', 'medico');
  assert.ok(await p.isHidden('#atf-at-horas'));

  await limparToast(p);
  await p.click('#atf-f-atestado button[type="submit"]');
  await esperarToast(p, 'funcionário');
  await p.selectOption('#atf-at-func', 'f-ana');
  await p.fill('#atf-at-de', '2026-02-11');
  await p.fill('#atf-at-ate', '2026-02-10');
  await limparToast(p);
  await p.click('#atf-f-atestado button[type="submit"]');
  await esperarToast(p, 'antes');
  assert.strictEqual((await dados(ctx)).atestados.length, 0);

  // atestado médico de dois dias, com o PDF
  await p.fill('#atf-at-ate', '2026-02-12');
  await p.fill('#atf-at-obs', 'Consulta');
  await p.setInputFiles('#atf-at-arquivo', { name: 'atestado-teste.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% atestado de teste\n%%EOF\n') });
  await p.click('#atf-f-atestado button[type="submit"]');
  await p.waitForSelector('#atf-t-atestados tbody tr[data-atestado]', { timeout: 5000 });
  const [a] = (await dados(ctx)).atestados;
  assert.deepStrictEqual([a.funcionarioId, a.tipo, a.de, a.ate, a.obs, a.arquivo.nome], ['f-ana', 'medico', '2026-02-11', '2026-02-12', 'Consulta', 'atestado-teste.pdf']);
  const pdf = await ctx.request.get(BASE + '/rh/api/arquivos/' + a.arquivo.id);
  assert.strictEqual(pdf.headers()['content-type'], 'application/pdf');
  assert.match(await pdf.text(), /atestado de teste/);
  assert.match(await celulas(p, `#atf-t-atestados tr[data-atestado="${a.id}"]`), /^Ana Atestado \| Atestado médico \| 11\/02\/2026 a 12\/02\/2026 \|  \| Consulta \| Ver arquivo \|/);
  assert.strictEqual(await p.getAttribute(`#atf-t-atestados tr[data-atestado="${a.id}"] a.atf-arquivo`, 'href'), 'api/arquivos/' + a.arquivo.id);
  assert.strictEqual(await p.inputValue('#atf-at-de'), '', 'o formulário limpa');

  // declaração de horas: sem as horas, avisa; "Até" vazio = o mesmo dia
  await p.selectOption('#atf-at-func', 'f-ana');
  await p.selectOption('#atf-at-tipo', 'horas');
  await p.fill('#atf-at-de', '2026-02-13');
  await limparToast(p);
  await p.click('#atf-f-atestado button[type="submit"]');
  await esperarToast(p, 'horas');
  await p.fill('#atf-at-horas', '3:00');
  await p.click('#atf-f-atestado button[type="submit"]');
  await p.waitForFunction(() => document.querySelectorAll('#atf-t-atestados tbody tr[data-atestado]').length === 2, null, { timeout: 5000 });
  const h = (await dados(ctx)).atestados.find(x => x.tipo === 'horas');
  assert.deepStrictEqual([h.de, h.ate, h.minutos, h.arquivo], ['2026-02-13', '2026-02-13', 180, undefined]);
  assert.match(await celulas(p, `#atf-t-atestados tr[data-atestado="${h.id}"]`), /^Ana Atestado \| Declaração de horas \| 13\/02\/2026 \| 3:00 \|  \|  \|/);

  // editar: muda o tipo e mantém o arquivo
  await p.click(`[data-acao="atf-editar-atestado"][data-id="${a.id}"]`);
  assert.deepStrictEqual([await p.inputValue('#atf-at-func'), await p.inputValue('#atf-at-tipo'), await p.inputValue('#atf-at-de'), await p.inputValue('#atf-at-ate')], ['f-ana', 'medico', '2026-02-11', '2026-02-12']);
  assert.match(await p.textContent('#atf-at-arquivo-dica'), /atestado-teste\.pdf/);
  await p.selectOption('#atf-at-tipo', 'licenca');
  await p.click('#atf-f-atestado button[type="submit"]');
  await p.waitForFunction(id => /Licença/.test(document.querySelector(`#atf-t-atestados tr[data-atestado="${id}"]`).textContent), a.id, { timeout: 5000 });
  const a2 = (await dados(ctx)).atestados.find(x => x.id === a.id);
  assert.deepStrictEqual([a2.tipo, a2.arquivo.id, a2.criadoEm], ['licenca', a.arquivo.id, a.criadoEm]);

  // apagar
  p.once('dialog', d => d.accept());
  await p.click(`[data-acao="atf-apagar-atestado"][data-id="${h.id}"]`);
  await p.waitForSelector(`#atf-t-atestados tr[data-atestado="${h.id}"]`, { state: 'detached', timeout: 5000 });
  assert.deepStrictEqual((await dados(ctx)).atestados.map(x => x.id), [a.id]);
});

// 8:00 de seg a sex, sem sábado; fevereiro de 2026, do dia 09 (segunda) até ontem (19, quinta). Os testes usam o mesmo
// servidor: cada um tem o seu funcionário, e os feriados de antes saem.
async function semanaDeTeste(ctx, fid, nome) {
  for (const x of (await dados(ctx)).feriados) await pedir(ctx, 'DELETE', '/rh/api/dados/feriados/' + x.id);
  await funcionario(ctx, fid, nome);
  await trabalhou(ctx, fid, '2026-02-09', '08:00-12:00', '13:00-17:00'); // 0
  await trabalhou(ctx, fid, '2026-02-10', '08:00-12:00', '13:00-17:00'); // 0
  // 11 e 12: atestado médico (não deve)
  await trabalhou(ctx, fid, '2026-02-13', '08:00-13:00'); // declaração de 3:00: deve 5:00, trabalhou 5:00
  // 14 sábado e 15 domingo
  // 16: Carnaval (segunda), ponto facultativo que a empresa não dispensa: faltou, deve 8:00
  // 17: Carnaval (terça), ponto facultativo que a empresa dispensa
  // 18: feriado municipal
  await trabalhou(ctx, fid, '2026-02-19', '08:00-12:00', '13:00-17:00'); // 0
  const fer = [['fer-seg', '2026-02-16', 'Carnaval (segunda)', 'facultativo', false], ['fer-ter', '2026-02-17', 'Carnaval (terça)', 'facultativo', true], ['fer-mun', '2026-02-18', 'Aniversário da Cidade Teste', 'municipal', false], ['fer-sex', '2026-04-03', 'Sexta-feira Santa', 'nacional', false]];
  for (const [id, data, nome, tipo, dispensa] of fer) await pedir(ctx, 'PUT', '/rh/api/dados/feriados/' + id, { data, nome, tipo, dispensa });
  await pedir(ctx, 'PUT', '/rh/api/dados/atestados/at1-' + fid, { funcionarioId: fid, tipo: 'medico', de: '2026-02-11', ate: '2026-02-12', minutos: 0, obs: '' });
  await pedir(ctx, 'PUT', '/rh/api/dados/atestados/at2-' + fid, { funcionarioId: fid, tipo: 'horas', de: '2026-02-13', ate: '2026-02-13', minutos: 180, obs: '' });
  await pedir(ctx, 'PUT', '/rh/api/dados/atestados/at3-' + fid, { funcionarioId: fid, tipo: 'justificada', de: '2026-04-06', ate: '2026-04-06', minutos: 0, obs: '' });
}

teste('Relatório do mês: o dia aparece como "Feriado: nome" ou o tipo do atestado em vez de falta; ponto facultativo só se a empresa dispensa (também no Excel)', async () => {
  const ctx = await logado();
  await semanaDeTeste(ctx, 'f-rel', 'Rui Relatório');
  const p = await abrir(ctx, '/rh/#relatorio');
  await esperarServidor(p);
  const obs = async dia => semEspaco(await p.textContent(`.rel-func[data-func="f-rel"] tr[data-dia="${dia}"] td:last-child`));
  await p.fill('#m-mes', '2026-02');
  await p.locator('#m-mes').dispatchEvent('change');
  await p.locator('.rel-func[data-func="f-rel"]').waitFor({ timeout: 5000 });
  assert.strictEqual(await obs('2026-02-10'), 'ajustado pelo RH');
  assert.strictEqual(await obs('2026-02-11'), 'Atestado médico');
  assert.strictEqual(await obs('2026-02-12'), 'Atestado médico');
  assert.strictEqual(await obs('2026-02-13'), 'Declaração de horas (3:00); ajustado pelo RH');
  assert.strictEqual(await obs('2026-02-16'), '', 'ponto facultativo sem dispensa: dia normal');
  assert.strictEqual(await obs('2026-02-17'), 'Ponto facultativo: Carnaval (terça)');
  assert.strictEqual(await obs('2026-02-18'), 'Feriado: Aniversário da Cidade Teste');
  const xml = await p.evaluate(() => planilhaMes('2026-02').text());
  for (const t of ['Atestado médico', 'Declaração de horas (3:00)', 'Ponto facultativo: Carnaval (terça)', 'Feriado: Aniversário da Cidade Teste']) assert.ok(xml.includes(t), 'no Excel: ' + t);
  await p.fill('#m-mes', '2026-04');
  await p.locator('#m-mes').dispatchEvent('change');
  await p.waitForFunction(() => !!document.querySelector('.rel-func[data-func="f-rel"] tr[data-dia="2026-04-03"]'));
  assert.strictEqual(await obs('2026-04-03'), 'Feriado: Sexta-feira Santa');
  assert.strictEqual(await obs('2026-04-06'), 'Falta justificada');
  assert.strictEqual(await obs('2026-04-07'), '');
});

teste('Banco de horas: feriado e atestado de dia inteiro não devem horas, a declaração tira as horas dela, e o ponto facultativo só se a empresa dispensa', async () => {
  const ctx = await logado();
  await semanaDeTeste(ctx, 'f-ban', 'Bia Banco');
  const p = await abrir(ctx, '/rh/#bancohoras');
  await esperarServidor(p);
  const linha = () => p.$$eval('#b-resumo tr[data-func="f-ban"] td', tds => tds.map(t => t.textContent.trim()));
  // devidas: 09, 10, 19 (8:00 cada) + 13 (8:00 - 3:00) + 16 (facultativo sem dispensa) = 37:00; sem a função seriam 72:00
  assert.deepStrictEqual(await linha(), ['Bia Banco', '8:00', '29:00', '37:00', '-8:00', '0:00', '-8:00']);
  assert.deepStrictEqual(await p.evaluate(() => { const f = D.funcionarios.get('f-ban'); return ['2026-02-11', '2026-02-13', '2026-02-16', '2026-02-17', '2026-02-18', '2026-04-03', '2026-04-06'].map(d => devidoNoDia(f, d)); }), [0, 300, 480, 0, 0, 0, 0]);
  // a empresa dispensa também a segunda de Carnaval: o saldo zera
  await pedir(ctx, 'PUT', '/rh/api/dados/feriados/fer-seg', { data: '2026-02-16', nome: 'Carnaval (segunda)', tipo: 'facultativo', dispensa: true });
  await p.waitForFunction(() => document.querySelector('#b-resumo tr[data-func="f-ban"] td:last-child').textContent.trim() === '0:00', null, { timeout: 5000 });
  assert.deepStrictEqual(await linha(), ['Bia Banco', '8:00', '29:00', '29:00', '0:00', '0:00', '0:00']);
  // declaração maior que a jornada do dia: não deve nada, e não vira hora a mais
  await pedir(ctx, 'PUT', '/rh/api/dados/atestados/at2-f-ban', { funcionarioId: 'f-ban', tipo: 'horas', de: '2026-02-13', ate: '2026-02-13', minutos: 600, obs: '' });
  await p.waitForFunction(() => document.querySelector('#b-resumo tr[data-func="f-ban"] td:last-child').textContent.trim() === '+5:00', null, { timeout: 5000 });
});

teste('celular 390px: aba Feriados e atestados sem rolagem para o lado', async () => {
  const ctx = await logado(CELULAR);
  await semanaDeTeste(ctx, 'f-cel', 'Cid Celular');
  const p = await abrir(ctx, '/rh/#atestados');
  await esperarServidor(p);
  await p.locator('#atf-t-atestados tbody tr[data-atestado]').first().waitFor({ timeout: 5000 });
  assert.ok(await larguraDaPagina(p) <= 390, 'largura: ' + await larguraDaPagina(p));
});

teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
