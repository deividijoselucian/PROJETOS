'use strict';
/* Testes de tela da aba FREELANCE do DECONTO (Playwright): o cadastro dos freelancers (nome, CPF conferido e sem
   repetir), o lançamento (dia, freelancer, caminhão, km inicial e final, valor final e o tipo: diária, serviço ou
   empreitada), os cartões do mês, filtros, corrigir, planilhas, o que não pode ser apagado e a tela ao vivo.
   Pessoas, CPFs, placas e valores são inventados (os CPFs têm o dígito certo).
   Rodar: node --test painel/testes/freelance-telas.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 119; // porta só deste arquivo
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-freelance-'));
const PUBLICO = path.join(tmp, 'publico'), DADOS = path.join(tmp, 'data');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.mkdirSync(DADOS, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));

/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const semEspaco = s => String(s).replace(/\s+/g, ' ').trim();
const CRIADO = '2026-12-01T10:00:00.000Z';
// dados de antes da aba: o arquivo ainda não tem as listas de freelancers e de lançamentos.
// O caminhão 1 tem motorista e km: o lançamento do freelancer não pega nada dele
const base = { situacao: 'rodando', categoria: '', criadoEm: '2026-11-01T10:00:00.000Z' };
fs.writeFileSync(path.join(DADOS, 'frota.json'), JSON.stringify({
  caminhoes: { 'cam-f1': { ...base, id: 'cam-f1', placa: 'FRL1A01', tipo: 'Truck', motoristaId: 'mot-f1', kmInicial: 120000 }, 'cam-f2': { ...base, id: 'cam-f2', placa: 'FRL2B02', tipo: 'Truck', categoria: 'Rede Viva' } },
  motoristas: { 'mot-f1': { id: 'mot-f1', nome: 'Motorista Teste', categoria: 'E', situacao: 'ativo' } },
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

async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
const dados = ctx => pedir(ctx, 'GET', '/frota/api/dados');
const gravar = (ctx, col, obj) => pedir(ctx, 'PUT', `/frota/api/dados/${col}/${obj.id}`, obj);
const limpar = async ctx => { const d = await dados(ctx); for (const col of ['freelas', 'freelancers']) for (const x of d[col]) await pedir(ctx, 'DELETE', `/frota/api/dados/${col}/${x.id}`); };
const pessoa = (id, nome, cpf = '') => ({ id, nome, telefone: '', cpf, pix: '', obs: '', criadoEm: CRIADO });
const lanc = (id, extra) => Object.assign({ id, data: dia(0), freelancerId: 'flc-1', caminhaoId: 'cam-f1', kmInicial: 100, kmFinal: 150, kmRodados: 50, tipo: 'diaria', valor: 300,
  descricao: id, obs: '', criadoEm: CRIADO }, extra);
const toast = (p, txt) => p.waitForFunction(x => document.querySelector('#toast').textContent.includes(x), txt, { timeout: 15000 });
const semToast = p => p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
const kpi = (p, k) => p.textContent(`#frl-kpis [data-k="${k}"] .kpi-val`).then(semEspaco);
const sub = (p, k) => p.textContent(`#frl-kpis [data-k="${k}"] .kpi-sub`).then(semEspaco);
const linhas = (p, t, parte = 'tbody') => p.$$eval(`${t} ${parte} tr`, trs => trs.map(tr => tr.textContent.replace(/\s+/g, ' ').trim()));
const linha = async (p, t, trecho) => (await linhas(p, t)).find(l => l.includes(trecho)) || '';
const naLinha = (p, t, id, trecho) => p.waitForFunction(([t, id, x]) => [...document.querySelectorAll(t + ' tbody tr')].some(tr => { const s = tr.textContent.replace(/\s+/g, ' '); return s.includes(id) && s.includes(x); }), [t, id, trecho], { timeout: 15000 });
const salvar = async (p, form) => { await semToast(p); await p.click(`${form} button[type="submit"]`); };
const opcoesDe = (p, sel) => p.$$eval(sel + ' option', os => os.map(o => o.textContent.replace(/\s+/g, ' ').trim()));
const tipo = (p, nome) => p.click(`#f-freela label.seg:has-text("${nome}")`); // o tipo é tocado, como um botão
const marcado = p => p.evaluate(() => { const r = document.querySelector('#f-freela input[name="tipo"]:checked'); return r ? r.value : null; });
/* uma aba do Excel (o arquivo não é comprimido): cada linha vira { título da coluna: valor } */
function abaDoXlsx(xlsx, nome) {
  const nomes = [...xlsx.matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]);
  const folha = [...xlsx.matchAll(/<sheetData>(.*?)<\/sheetData>/gs)][nomes.indexOf(nome)][1];
  const rows = [...folha.matchAll(/<row r="\d+">(.*?)<\/row>/gs)].map(r => Object.fromEntries([...r[1].matchAll(/<c r="([A-Z]+)\d+"[^>]*>(?:<v>([^<]*)<\/v>|<is><t[^>]*>([^<]*)<\/t><\/is>)<\/c>/g)].map(c => [c[1], c[3] != null ? c[3] : Number(c[2])])));
  return rows.slice(4).map(r => Object.fromEntries(Object.entries(rows[3]).map(([col, titulo]) => [titulo, r[col] === undefined ? '' : r[col]])));
}
const serial = d => Math.round((Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400000); // a data como o Excel guarda

teste('a aba vem depois do CONTROLE JORNADA MUNCK e a barra cabe; o freelancer tem nome, CPF conferido e sem repetir; corrigir', async () => {
  const ctx = await logado(), p = await abrir(ctx, '/frota/');
  const abas = await p.$$eval('.aba', as => as.map(a => a.dataset.aba));
  assert.strictEqual(abas[abas.indexOf('jornada') + 1], 'freelance');
  assert.strictEqual((await p.textContent('.aba[data-aba="freelance"]')).trim(), 'FREELANCE');
  // a aba Compras está saindo desta página (outro ramo): sem ela, a barra de abas cabe inteira no computador
  await p.addStyleTag({ content: '.aba[data-aba="compras"]{display:none}' });
  assert.ok(await p.$eval('.abas', b => b.scrollWidth <= b.clientWidth), 'a barra de abas cabe em 1280 px');
  await p.click('.aba[data-aba="freelance"]');
  assert.strictEqual(new URL(p.url()).hash, '#freelance');
  assert.match((await linhas(p, '#t-freelancers'))[0], /Nenhum freelancer/);
  assert.match((await linhas(p, '#t-freelas'))[0], /Nenhum lançamento/);
  const novo = () => p.click('#v-freelance [data-acao="abrir-form"][data-form="f-freelancer"]');
  const erro = async trecho => { await salvar(p, '#f-freelancer'); assert.match(await p.textContent('#f-freelancer .f-msg'), trecho); };
  await novo();
  await erro(/nome/i);
  await p.fill('#flc-nome', 'João Exemplo');
  for (const ruim of ['123.456.789-00', '111.111.111-11', '1234567890', 'abc']) { await p.fill('#flc-cpf', ruim); await erro(/CPF/); }
  assert.deepStrictEqual((await dados(ctx)).freelancers, [], 'nada foi gravado com erro');
  await p.fill('#flc-cpf', '12345678909'); await p.fill('#flc-tel', '(41) 90000-0001'); await p.fill('#flc-pix', 'joao@exemplo.com'); await p.fill('#flc-obs', 'Ajudante de carga');
  await salvar(p, '#f-freelancer'); await toast(p, 'Freelancer salvo');
  const [j] = (await dados(ctx)).freelancers;
  assert.match(j.id, /^flc/);
  assert.deepStrictEqual([j.nome, j.telefone, j.cpf, j.pix, j.obs], ['João Exemplo', '(41) 90000-0001', '12345678909', 'joao@exemplo.com', 'Ajudante de carga']);
  assert.ok(await p.$eval('#f-freelancer', f => f.hidden), 'o cadastro fecha depois de salvar');
  assert.match(await linha(p, '#t-freelancers', 'João'), /João Exemplo.*\(41\) 90000-0001.*123\.456\.789-09.*joao@exemplo\.com.*Ajudante de carga/);
  // o mesmo CPF não entra de novo, nem escrito de outro jeito; sem CPF pode, e dois sem CPF também
  await novo();
  await p.fill('#flc-nome', 'Outro Exemplo'); await p.fill('#flc-cpf', '123 456 789 09');
  await erro(/João Exemplo já tem este CPF/);
  await p.fill('#flc-cpf', '');
  await salvar(p, '#f-freelancer'); await toast(p, 'Freelancer salvo');
  await novo();
  await p.fill('#flc-nome', 'Ana Exemplo'); await p.fill('#flc-cpf', '987.654.321-00');
  await salvar(p, '#f-freelancer'); await toast(p, 'Freelancer salvo');
  assert.strictEqual((await dados(ctx)).freelancers.length, 3);
  assert.deepStrictEqual(await opcoesDe(p, '#frl-pes'), ['Escolha o freelancer', 'Ana Exemplo', 'João Exemplo', 'Outro Exemplo'], 'para escolher no lançamento, em ordem de nome');
  assert.deepStrictEqual(await opcoesDe(p, '#ffrl-pes'), ['Todos os freelancers', 'Ana Exemplo', 'João Exemplo', 'Outro Exemplo']);
  // corrigir: guardar com o próprio CPF não conta como repetido; não cria outro
  await p.click(`#t-freelancers [data-acao="editar"][data-alvo="freelancers:${j.id}"]`);
  assert.strictEqual(await p.inputValue('#flc-nome'), 'João Exemplo');
  await p.fill('#flc-tel', '(41) 90000-0009');
  await salvar(p, '#f-freelancer'); await toast(p, 'Freelancer salvo');
  const todos = (await dados(ctx)).freelancers, volta = todos.find(x => x.id === j.id);
  assert.strictEqual(todos.length, 3, 'corrigir não cria outro');
  assert.deepStrictEqual([volta.telefone, volta.cpf, volta.criadoEm], ['(41) 90000-0009', '12345678909', j.criadoEm]);
  await limpar(ctx);
});

teste('lançar: o que falta é avisado; km final menor que o inicial não entra; km rodados; os três tipos; trocar o caminhão não preenche nada', async () => {
  const ctx = await logado();
  await limpar(ctx);
  await gravar(ctx, 'freelancers', pessoa('flc-1', 'João Exemplo', '12345678909'));
  const p = await abrir(ctx, '/frota/#freelance');
  assert.strictEqual(await p.inputValue('#frl-data'), dia(0), 'começa com a data de hoje');
  const erro = async trecho => { await salvar(p, '#f-freela'); assert.match(await p.textContent('#f-freela .f-msg'), trecho); };
  await p.fill('#frl-data', '');
  await erro(/data/i);
  await p.fill('#frl-data', dia(0));
  await erro(/freelancer/i);
  await p.selectOption('#frl-pes', 'flc-1');
  await erro(/caminhão/i);
  await p.selectOption('#frl-cam', 'cam-f1');
  // o caminhão tem motorista e km, mas escolher o caminhão não preenche mais nada
  assert.deepStrictEqual(await p.$$eval('#f-freela input[type="text"]', els => els.map(e => e.value)), ['', '', '', '', '', ''], 'os campos continuam em branco');
  assert.strictEqual(await marcado(p), null, 'nenhum tipo marcado');
  await erro(/valor final/i);
  await p.fill('#frl-ki', 'abc');
  await erro(/km/i);
  await p.fill('#frl-ki', '120.500'); await p.fill('#frl-kf', '120.400');
  assert.strictEqual(await p.inputValue('#frl-km'), '', 'final menor não tem conta');
  await erro(/não pode ser menor/i);
  await p.fill('#frl-kf', '120.780');
  assert.strictEqual(await p.inputValue('#frl-km'), '280', 'os km rodados mudam enquanto digita');
  assert.ok(await p.$eval('#frl-km', el => el.readOnly), 'os km rodados não se digitam');
  for (const ruim of ['0', '-5', 'abc']) { await p.fill('#frl-valor', ruim); await erro(/valor final/i); }
  await p.fill('#frl-valor', '350,00');
  await erro(/diária, serviço ou empreitada/i);
  assert.deepStrictEqual((await dados(ctx)).freelas, [], 'nada foi gravado com erro');
  await tipo(p, 'Diária');
  assert.strictEqual(await marcado(p), 'diaria');
  await p.fill('#frl-desc', 'Descarga de postes'); await p.fill('#frl-obs', 'Começou às 7h');
  await p.evaluate(() => { document.querySelector('#frl-km').value = '999'; }); // o que estiver no campo calculado não vale
  await salvar(p, '#f-freela'); await toast(p, 'Lançamento salvo');
  const [x] = (await dados(ctx)).freelas;
  assert.match(x.id, /^frl/);
  assert.deepStrictEqual([x.data, x.freelancerId, x.caminhaoId, x.kmInicial, x.kmFinal, x.kmRodados, x.tipo, x.valor, x.descricao, x.obs],
    [dia(0), 'flc-1', 'cam-f1', 120500, 120780, 280, 'diaria', 350, 'Descarga de postes', 'Começou às 7h']);
  const [l] = await linhas(p, '#t-freelas');
  for (const tem of [/João Exemplo/, /FRL1A01/, /120\.500 → 120\.780/, /280 km/, /Diária/, /R\$ 350,00/, /Descarga de postes/, /Começou às 7h/]) assert.match(l, tem);
  assert.deepStrictEqual([await p.inputValue('#frl-data'), await p.inputValue('#frl-pes'), await p.inputValue('#frl-km'), await marcado(p)], [dia(0), '', '', null], 'o formulário fica limpo para o próximo, com a mesma data');
  // serviço e empreitada; sem km, os km rodados ficam em branco
  for (const [t, v] of [['Serviço', '1.200,50'], ['Empreitada', '5.000']]) {
    await p.selectOption('#frl-pes', 'flc-1'); await p.selectOption('#frl-cam', 'cam-f1'); await p.fill('#frl-valor', v); await tipo(p, t);
    await salvar(p, '#f-freela'); await toast(p, 'Lançamento salvo');
  }
  assert.deepStrictEqual((await dados(ctx)).freelas.map(x => [x.tipo, x.valor, x.kmInicial, x.kmFinal, x.kmRodados]).sort(),
    [['diaria', 350, 120500, 120780, 280], ['empreitada', 5000, null, null, null], ['servico', 1200.5, null, null, null]]);
  // na lista o tipo é uma etiqueta, cada um de uma cor
  const pills = await p.$$eval('#t-freelas tbody .pill', ps => ps.map(x => [x.textContent.trim(), x.className]));
  assert.deepStrictEqual(pills.map(x => x[0]).sort(), ['Diária', 'Empreitada', 'Serviço']);
  assert.strictEqual(new Set(pills.map(x => x[1])).size, 3, 'três cores');
  assert.match(await linha(p, '#t-freelas', 'Empreitada'), /FRL1A01 ?— ?Empreitada ?R\$ 5\.000,00/, 'sem km fica —');
  await limpar(ctx);
});

teste('cartões do mês escolhido com o valor por tipo; filtros; total; corrigir; categoria; planilhas; no computador o Apagar aparece', async () => {
  const ctx = await logado();
  await limpar(ctx);
  await gravar(ctx, 'freelancers', pessoa('flc-1', 'João Exemplo', '12345678909'));
  await gravar(ctx, 'freelancers', pessoa('flc-2', 'Ana Exemplo'));
  await gravar(ctx, 'freelas', lanc('lanc-a', { obs: 'Chuva à tarde' }));
  await gravar(ctx, 'freelas', lanc('lanc-b', { caminhaoId: 'cam-f2', kmInicial: 1000, kmFinal: 1100, kmRodados: 100, tipo: 'servico', valor: 1200.5 }));
  await gravar(ctx, 'freelas', lanc('lanc-c', { freelancerId: 'flc-2', kmInicial: null, kmFinal: null, kmRodados: null, tipo: 'empreitada', valor: 5000 }));
  await gravar(ctx, 'freelas', lanc('lanc-d', { freelancerId: 'flc-2', kmInicial: 10, kmFinal: 10, kmRodados: 0, valor: 250 }));
  await gravar(ctx, 'freelas', lanc('antiga', { data: dia(-40), kmInicial: 5, kmFinal: 25, kmRodados: 20, valor: 999 }));
  const p = await abrir(ctx, '/frota/#freelance');
  const nomes = async () => (await linhas(p, '#t-freelas')).map(l => (l.match(/lanc-[a-d]|antiga/) || ['?'])[0]).sort();
  const cartoes = async () => Promise.all(['lancamentos', 'valor', 'km', 'diaria', 'servico', 'empreitada'].map(k => kpi(p, k)));
  assert.deepStrictEqual(await nomes(), ['lanc-a', 'lanc-b', 'lanc-c', 'lanc-d'], 'a lista começa no mês atual');
  assert.deepStrictEqual(await cartoes(), ['4', 'R$ 6.750,50', '150 km', 'R$ 550,00', 'R$ 1.200,50', 'R$ 5.000,00']);
  assert.deepStrictEqual([await sub(p, 'diaria'), await sub(p, 'empreitada')], ['2 lançamentos', '1 lançamento']);
  // os cartões são do mês escolhido na lista
  await p.selectOption('#ffrl-mes', dia(-40).slice(0, 7));
  assert.deepStrictEqual(await nomes(), ['antiga']);
  assert.deepStrictEqual(await cartoes(), ['1', 'R$ 999,00', '20 km', 'R$ 999,00', 'R$ 0,00', 'R$ 0,00']);
  await p.selectOption('#ffrl-mes', 'todos');
  assert.deepStrictEqual(await nomes(), ['antiga', 'lanc-a', 'lanc-b', 'lanc-c', 'lanc-d']);
  assert.deepStrictEqual((await cartoes()).slice(0, 3), ['5', 'R$ 7.749,50', '170 km']);
  assert.match((await linhas(p, '#t-freelas', 'tfoot'))[0], /Total ?170 km ?R\$ 7\.749,50/);
  // filtros: freelancer, caminhão e tipo; com uma linha só não tem total
  await p.selectOption('#ffrl-pes', 'flc-2');
  assert.deepStrictEqual(await nomes(), ['lanc-c', 'lanc-d']);
  await p.selectOption('#ffrl-tipo', 'diaria');
  assert.deepStrictEqual(await nomes(), ['lanc-d']);
  assert.strictEqual(await p.locator('#t-freelas tfoot').count(), 0, 'uma linha só, sem total');
  await p.selectOption('#ffrl-pes', '');
  assert.deepStrictEqual(await nomes(), ['antiga', 'lanc-a', 'lanc-d']);
  assert.match((await linhas(p, '#t-freelas', 'tfoot'))[0], /Total ?70 km ?R\$ 1\.549,00/);
  await p.selectOption('#ffrl-tipo', '');
  await p.selectOption('#ffrl-cam', 'cam-f2');
  assert.deepStrictEqual(await nomes(), ['lanc-b']);
  await p.selectOption('#ffrl-cam', '');
  // no computador a lista cabe e o Apagar aparece, também na confirmação
  assert.ok(await p.$eval('#t-freelas', t => t.scrollWidth <= t.parentElement.clientWidth), 'a lista cabe sem rolar de lado');
  const direita = sel => p.$eval(sel, el => el.getBoundingClientRect().right);
  assert.ok(await direita('#t-freelas [data-alvo="freelas:lanc-a"][data-acao="apagar"]') <= 1280, 'o Apagar aparece');
  await p.click('#t-freelas [data-alvo="freelas:lanc-a"][data-acao="apagar"]');
  assert.ok(await direita('#t-freelas [data-acao="apagar-sim"]') <= 1280, 'o Sim, apagar aparece');
  await p.click('#t-freelas [data-acao="apagar-nao"]');
  // planilha da lista, do mais antigo para o mais novo
  const [b] = await Promise.all([p.waitForEvent('download'), p.click('[data-csv="freelas"]')]);
  assert.match(b.suggestedFilename(), /^freelance-/);
  const csv = fs.readFileSync(await b.path(), 'utf8').replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.strictEqual(csv.length, 6, 'o título e os 5 lançamentos');
  assert.strictEqual(csv[0], 'Data;Freelancer;CPF;Placa;Km inicial;Km final;Km rodados;Tipo;Valor final (R$);Descrição;Observação');
  assert.strictEqual(csv[1], br(dia(-40)) + ';João Exemplo;123.456.789-09;FRL1A01;5;25;20;Diária;999,00;antiga;');
  assert.ok(csv.includes(br(dia(0)) + ';Ana Exemplo;;FRL1A01;;;;Empreitada;5000,00;lanc-c;'), 'sem km e sem CPF fica em branco');
  assert.ok(csv.includes(br(dia(0)) + ';João Exemplo;123.456.789-09;FRL1A01;100;150;50;Diária;300,00;lanc-a;Chuva à tarde'));
  // a planilha com tudo tem a aba Freelance
  const xlsx = await p.evaluate(async () => new TextDecoder().decode(new Uint8Array(await planilhaTudo().arrayBuffer())));
  const xf = abaDoXlsx(xlsx, 'Freelance');
  assert.strictEqual(xf.length, 5);
  assert.deepStrictEqual(xf.find(r => r['Descrição'] === 'antiga'), { Data: serial(dia(-40)), Freelancer: 'João Exemplo', CPF: '123.456.789-09', Placa: 'FRL1A01',
    'Km inicial': 5, 'Km final': 25, 'Km rodados': 20, Tipo: 'Diária', 'Valor final': 999, 'Descrição': 'antiga', 'Observação': '' });
  assert.deepStrictEqual(xf.find(r => r['Descrição'] === 'lanc-c'), { Data: serial(dia(0)), Freelancer: 'Ana Exemplo', CPF: '', Placa: 'FRL1A01',
    'Km inicial': '', 'Km final': '', 'Km rodados': '', Tipo: 'Empreitada', 'Valor final': 5000, 'Descrição': 'lanc-c', 'Observação': '' });
  // corrigir: vem preenchido, com o tipo marcado; muda o tipo e o km final, e a conta é refeita
  await p.click('#t-freelas [data-acao="editar"][data-alvo="freelas:lanc-a"]');
  assert.deepStrictEqual([await p.inputValue('#frl-pes'), await p.inputValue('#frl-cam'), await p.inputValue('#frl-ki'), await p.inputValue('#frl-kf'), await p.inputValue('#frl-km'), await p.inputValue('#frl-valor'), await marcado(p)],
    ['flc-1', 'cam-f1', '100', '150', '50', '300', 'diaria']);
  await tipo(p, 'Serviço');
  await p.fill('#frl-kf', '180');
  assert.strictEqual(await p.inputValue('#frl-km'), '80');
  await salvar(p, '#f-freela'); await toast(p, 'Lançamento salvo');
  const todos = (await dados(ctx)).freelas, a = todos.find(x => x.id === 'lanc-a');
  assert.strictEqual(todos.length, 5, 'corrigir não cria outro');
  assert.deepStrictEqual([a.tipo, a.kmFinal, a.kmRodados, a.valor, a.obs, a.criadoEm], ['servico', 180, 80, 300, 'Chuva à tarde', CRIADO]);
  await p.selectOption('#ffrl-mes', dia(0).slice(0, 7));
  assert.deepStrictEqual(await cartoes(), ['4', 'R$ 6.750,50', '180 km', 'R$ 250,00', 'R$ 1.500,50', 'R$ 5.000,00'], 'os cartões acompanham a correção');
  // a categoria: só os caminhões dela, e o filtro do caminhão solta
  await p.selectOption('#ffrl-cam', 'cam-f1');
  await p.selectOption('#cat-global', 'Rede Viva');
  assert.strictEqual(await p.inputValue('#ffrl-cam'), '', 'trocar a categoria solta o filtro do caminhão');
  assert.deepStrictEqual(await nomes(), ['lanc-b']);
  assert.deepStrictEqual(await cartoes(), ['1', 'R$ 1.200,50', '100 km', 'R$ 0,00', 'R$ 1.200,50', 'R$ 0,00']);
  await p.selectOption('#cat-global', '');
  await limpar(ctx);
});

teste('o que outra pessoa lança aparece sem recarregar: o freelancer novo para escolher, a linha e os cartões', async () => {
  const ctx = await logado();
  await limpar(ctx);
  const a = await abrir(ctx, '/frota/#freelance'), b = await abrir(await logado(), '/frota/#freelance');
  await b.evaluate(() => { window.__semRecarregar = 'sim'; });
  await a.click('#v-freelance [data-acao="abrir-form"][data-form="f-freelancer"]');
  await a.fill('#flc-nome', 'Pedro Exemplo');
  await salvar(a, '#f-freelancer'); await toast(a, 'Freelancer salvo');
  await b.waitForFunction(() => [...document.querySelectorAll('#frl-pes option')].some(o => o.textContent === 'Pedro Exemplo'), null, { timeout: 15000 });
  await naLinha(b, '#t-freelancers', 'Pedro Exemplo', 'Pedro Exemplo');
  const pedro = (await dados(ctx)).freelancers.find(x => x.nome === 'Pedro Exemplo');
  await a.selectOption('#frl-pes', pedro.id); await a.selectOption('#frl-cam', 'cam-f2');
  await a.fill('#frl-valor', '480'); await tipo(a, 'Empreitada');
  await salvar(a, '#f-freela'); await toast(a, 'Lançamento salvo');
  await naLinha(b, '#t-freelas', 'Pedro Exemplo', 'R$ 480,00');
  assert.deepStrictEqual([await kpi(b, 'lancamentos'), await kpi(b, 'empreitada')], ['1', 'R$ 480,00']);
  assert.strictEqual(await b.evaluate(() => window.__semRecarregar), 'sim', 'o outro navegador não recarregou');
  await limpar(ctx);
});

teste('caminhão e freelancer com lançamento não são apagados; sem lançamento o freelancer apaga; cabe no celular', async () => {
  const ctx = await logado({ viewport: { width: 375, height: 800 } });
  await limpar(ctx);
  await gravar(ctx, 'freelancers', pessoa('flc-1', 'João Exemplo', '12345678909'));
  await gravar(ctx, 'freelas', lanc('l-1', { descricao: 'Montagem de estrutura metálica no galpão do cliente', obs: 'Levou as próprias ferramentas' }));
  const p = await abrir(ctx, '/frota/#freelance');
  assert.strictEqual(await p.locator('#t-freelas tbody tr').count(), 1);
  const largura = () => p.evaluate(() => document.documentElement.scrollWidth);
  await tipo(p, 'Empreitada');
  assert.ok(await largura() <= 375, 'sem rolagem de lado');
  await p.click('#v-freelance [data-acao="abrir-form"][data-form="f-freelancer"]');
  assert.ok(await largura() <= 375, 'sem rolagem de lado com o cadastro aberto');
  for (const [col, id, txt] of [['caminhoes', 'cam-f1', 'tem 1 lançamento'], ['freelancers', 'flc-1', 'João Exemplo tem 1 lançamento']]) {
    await semToast(p);
    await p.evaluate(([c, i]) => apagarRegistro(c, i), [col, id]);
    await toast(p, txt);
    assert.ok((await dados(ctx))[col].some(x => x.id === id), col + ' continua');
  }
  // pela tela: apagar pede confirmação; sem lançamento, o freelancer pode ser apagado
  await semToast(p);
  await p.click('#t-freelas [data-acao="apagar"]'); await p.click('#t-freelas [data-acao="apagar-sim"]'); await toast(p, 'Apagado');
  await semToast(p);
  await p.click('#t-freelancers [data-acao="apagar"]'); await p.click('#t-freelancers [data-acao="apagar-sim"]'); await toast(p, 'Apagado');
  const d = await dados(ctx);
  assert.deepStrictEqual([d.freelas, d.freelancers], [[], []]);
});
