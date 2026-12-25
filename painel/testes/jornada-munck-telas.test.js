'use strict';
/* Testes de tela da aba CONTROLE JORNADA MUNCK do DECONTO (Playwright): as horas e o valor calculados pelo
   horímetro, o que é obrigatório, corrigir, filtros, totais, planilha e o que não pode ser apagado.
   Rodar: node --test painel/testes/jornada-munck-telas.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 103; // porta só deste arquivo
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-jornada-munck-'));
const PUBLICO = path.join(tmp, 'publico'), DADOS = path.join(tmp, 'data');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.mkdirSync(DADOS, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));

/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const semEspaco = s => String(s).replace(/\s+/g, ' ');
// dados de antes da aba: o arquivo ainda não tem a lista de jornadas
const base = { situacao: 'rodando', categoria: '', criadoEm: '2026-11-01T10:00:00.000Z' };
fs.writeFileSync(path.join(DADOS, 'frota.json'), JSON.stringify({
  caminhoes: { 'cam-j1': { ...base, id: 'cam-j1', placa: 'MCK1A01', tipo: 'Cavalo mecânico', motoristaId: 'mot-j1' }, 'cam-j2': { ...base, id: 'cam-j2', placa: 'MCK2B02', tipo: 'Truck', categoria: 'Rede Viva' } },
  motoristas: { 'mot-j1': { id: 'mot-j1', nome: 'Motorista Teste', categoria: 'E', situacao: 'ativo' } },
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
const jornadas = async ctx => (await pedir(ctx, 'GET', '/frota/api/dados')).jornadas;
const gravar = (ctx, obj) => pedir(ctx, 'PUT', '/frota/api/dados/jornadas/' + obj.id, obj);
const jornada = (id, extra) => Object.assign({ id, data: dia(0), caminhaoId: 'cam-j1', motoristaId: '', origem: 'Curitiba', destino: 'Joinville', tipo: 'Içamento', descricao: id,
  horimetroInicial: 100, horimetroFinal: 110, horas: 10, valorHora: 150, valor: 1500, criadoEm: '2026-12-01T10:00:00.000Z' }, extra);
const limparJornadas = async ctx => { for (const j of await jornadas(ctx)) await pedir(ctx, 'DELETE', '/frota/api/dados/jornadas/' + j.id); };
const toast = (p, txt) => p.waitForFunction(x => document.querySelector('#toast').textContent.includes(x), txt, { timeout: 15000 });
const kpi = (p, k) => p.textContent(`#jor-kpis [data-k="${k}"] .kpi-val`).then(x => semEspaco(x).trim());
const linhas = (p, parte = 'tbody') => p.$$eval(`#t-jornadas ${parte} tr`, trs => trs.map(tr => tr.textContent.replace(/\s+/g, ' ').trim()));
const salvar = p => p.click('#f-jornada button[type="submit"]');

teste('dados de antes da aba abrem; o que falta é avisado; as horas e o valor saem do horímetro', async () => {
  const ctx = await logado(), p = await abrir(ctx, '/frota/');
  const abas = await p.$$eval('.aba', as => as.map(a => a.dataset.aba));
  assert.ok(abas.indexOf('jornada') > abas.indexOf('fretes'), 'a jornada vem depois dos fretes: ' + abas);
  assert.strictEqual((await p.textContent('.aba[data-aba="jornada"]')).trim(), 'CONTROLE JORNADA MUNCK');
  await p.click('.aba[data-aba="jornada"]');
  assert.strictEqual(new URL(p.url()).hash, '#jornada');
  assert.match((await linhas(p))[0], /Nenhuma jornada/);
  assert.deepStrictEqual([await kpi(p, 'jornadas'), await kpi(p, 'valor')], ['0', '—']);
  assert.strictEqual(await p.inputValue('#jor-data'), dia(0), 'começa com a data de hoje');
  const erro = async trecho => { await salvar(p); assert.match(await p.textContent('#f-jornada .f-msg'), trecho); };
  await p.fill('#jor-data', '');
  await erro(/data/i);
  await p.fill('#jor-data', dia(0));
  await erro(/caminhão/i);
  await p.selectOption('#jor-cam', 'cam-j1');
  assert.strictEqual(await p.inputValue('#jor-mot'), 'mot-j1', 'o motorista do caminhão');
  await erro(/horímetro inicial/i);
  await p.fill('#jor-hi', '1.250,5');
  await erro(/horímetro final/i);
  assert.strictEqual(await p.inputValue('#jor-horas'), '', 'sem o final não tem conta');
  await p.fill('#jor-hf', '1.249');
  await erro(/não pode ser menor/i);
  assert.strictEqual(await p.inputValue('#jor-horas'), '');
  await p.fill('#jor-hf', '1.258');
  assert.strictEqual(await p.inputValue('#jor-horas'), '7,5', 'as horas mudam enquanto digita');
  assert.strictEqual(await p.inputValue('#jor-valor'), '', 'sem o valor por hora não tem valor final');
  for (const ruim of ['-5', 'abc']) { await p.fill('#jor-vh', ruim); await erro(/valor por hora/i); }
  assert.deepStrictEqual(await jornadas(ctx), [], 'nada foi gravado com erro');
  await p.fill('#jor-vh', '1.150,50');
  assert.strictEqual(await p.inputValue('#jor-valor'), '8.628,75');
  for (const id of ['#jor-horas', '#jor-valor']) assert.ok(await p.$eval(id, el => el.readOnly), id + ' não se digita');
  await p.fill('#jor-origem', 'Curitiba'); await p.fill('#jor-destino', 'Joinville');
  await p.fill('#jor-tipo', 'Içamento'); await p.fill('#jor-desc', 'Poste de concreto');
  // o que estiver escrito nos campos calculados não vale: a conta é refeita ao salvar
  await p.evaluate(() => { document.querySelector('#jor-horas').value = '999'; document.querySelector('#jor-valor').value = '1'; });
  await salvar(p);
  await toast(p, 'Jornada salva');
  const [j] = await jornadas(ctx);
  assert.match(j.id, /^jor/);
  assert.deepStrictEqual([j.data, j.caminhaoId, j.motoristaId, j.origem, j.destino, j.tipo, j.descricao, j.horimetroInicial, j.horimetroFinal, j.horas, j.valorHora, j.valor],
    [dia(0), 'cam-j1', 'mot-j1', 'Curitiba', 'Joinville', 'Içamento', 'Poste de concreto', 1250.5, 1258, 7.5, 1150.5, 8628.75]);
  const [linha] = await linhas(p);
  for (const tem of [/MCK1A01/, /Motorista Teste/, /Curitiba → Joinville/, /Içamento/, /Poste de concreto/, /1\.250,5 → 1\.258/, /7,5 h/, /1\.150,50/, /8\.628,75/]) assert.match(linha, tem);
  assert.deepStrictEqual([await kpi(p, 'jornadas'), await kpi(p, 'horas'), await kpi(p, 'valor')], ['1', '7,5 h', 'R$ 8.628,75']);
  assert.strictEqual(await p.inputValue('#jor-horas'), '', 'o formulário fica limpo para a próxima');
  assert.deepStrictEqual(await p.$$eval('#lista-tipos-jornada option', os => os.map(o => o.value)), ['Içamento'], 'o tipo já usado aparece para escolher');
  await limparJornadas(ctx);
});

teste('conta com casas decimais; sem valor por hora fica —, nunca R$ 0,00; corrigir refaz a conta', async () => {
  const ctx = await logado(), p = await abrir(ctx, '/frota/#jornada');
  const lancar = async (hi, hf, vh) => {
    await p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
    await p.selectOption('#jor-cam', 'cam-j2');
    await p.fill('#jor-hi', hi); await p.fill('#jor-hf', hf); await p.fill('#jor-vh', vh);
    await salvar(p); await toast(p, 'Jornada salva');
    return (await jornadas(ctx)).find(j => j.horimetroInicial === Number(hi.replace(',', '.')));
  };
  const curta = await lancar('10,1', '10,3', '');
  assert.deepStrictEqual([curta.horas, curta.valorHora, curta.valor], [0.2, null, null]);
  let [linha] = await linhas(p);
  assert.match(linha, /0,2 h ?— ?—/); assert.doesNotMatch(linha, /0,00/);
  assert.strictEqual(await kpi(p, 'valor'), '—');
  // 0,1 h × 90,85 = 9,085: o meio centavo sobe
  const centavo = await lancar('20,2', '20,3', '90,85');
  assert.deepStrictEqual([centavo.horas, centavo.valor], [0.1, 9.09]);
  const zero = await lancar('30', '30', '100');
  assert.deepStrictEqual([zero.horas, zero.valor], [0, 0], 'final igual ao inicial pode');
  // corrigir: vem preenchido com a conta; muda o final e o valor por hora
  await p.click(`#t-jornadas [data-acao="editar"][data-alvo="jornadas:${centavo.id}"]`);
  assert.deepStrictEqual([await p.inputValue('#jor-hi'), await p.inputValue('#jor-horas'), await p.inputValue('#jor-valor')], ['20,2', '0,1', '9,09']);
  await p.fill('#jor-hf', '22,7'); await p.fill('#jor-vh', '200');
  assert.deepStrictEqual([await p.inputValue('#jor-horas'), await p.inputValue('#jor-valor')], ['2,5', '500,00']);
  await p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
  await salvar(p); await toast(p, 'Jornada salva');
  let volta = (await jornadas(ctx)).find(j => j.id === centavo.id);
  assert.deepStrictEqual([volta.horimetroFinal, volta.horas, volta.valorHora, volta.valor, volta.criadoEm], [22.7, 2.5, 200, 500, centavo.criadoEm]);
  // apagar o valor por hora tira o valor final
  await p.click(`#t-jornadas [data-acao="editar"][data-alvo="jornadas:${centavo.id}"]`);
  await p.fill('#jor-vh', '');
  assert.strictEqual(await p.inputValue('#jor-valor'), '');
  await p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
  await salvar(p); await toast(p, 'Jornada salva');
  volta = (await jornadas(ctx)).find(j => j.id === centavo.id);
  assert.deepStrictEqual([volta.horas, volta.valorHora, volta.valor], [2.5, null, null]);
  assert.strictEqual((await jornadas(ctx)).length, 3, 'corrigir não cria outra');
  await limparJornadas(ctx);
});

teste('filtros, linha de total, cartões do mês, categoria e planilhas; no computador a lista cabe', async () => {
  const ctx = await logado();
  await gravar(ctx, jornada('desta-1', { motoristaId: 'mot-j1', horimetroInicial: 12345.5, horimetroFinal: 12355.75, horas: 10.25, valorHora: 1234.56, valor: 12654.24,
    origem: 'São José dos Pinhais', destino: 'Balneário Camboriú', descricao: 'desta-1 montagem de estrutura metálica no segundo andar' }));
  await gravar(ctx, jornada('desta-2', { caminhaoId: 'cam-j2', horas: 0.2, horimetroFinal: 100.2, valorHora: null, valor: null, origem: '' }));
  await gravar(ctx, jornada('antiga', { data: dia(-40), horas: 4, horimetroFinal: 104, valor: 600 }));
  const p = await abrir(ctx, '/frota/#jornada');
  const nomes = async () => (await linhas(p)).map(l => l.match(/desta-1|desta-2|antiga/)[0]).sort();
  assert.deepStrictEqual(await nomes(), ['desta-1', 'desta-2'], 'a lista começa no mês atual');
  assert.deepStrictEqual([await kpi(p, 'jornadas'), await kpi(p, 'horas'), await kpi(p, 'valor')], ['2', '10,45 h', 'R$ 12.654,24']);
  assert.match((await linhas(p)).find(l => l.includes('desta-2')), /— → Joinville/);
  await p.selectOption('#fjor-mes', 'todos');
  assert.deepStrictEqual(await nomes(), ['antiga', 'desta-1', 'desta-2']);
  assert.match((await linhas(p, 'tfoot'))[0], /Total ?14,45 h.*R\$ ?13\.254,24/);
  assert.strictEqual(await kpi(p, 'horas'), '10,45 h', 'os cartões são sempre do mês atual');
  assert.ok(await p.$eval('#t-jornadas', t => t.scrollWidth <= t.parentElement.clientWidth), 'no computador a lista cabe sem cortar o Apagar');
  const baixar = async seletor => { const [b] = await Promise.all([p.waitForEvent('download'), p.click(seletor)]); return [b.suggestedFilename(), fs.readFileSync(await b.path(), 'utf8')]; };
  const [nome, planilha] = await baixar('[data-csv="jornadas"]');
  assert.match(nome, /^controle-jornada-munck-/);
  const csv = planilha.replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.strictEqual(csv.length, 4, 'o título e as 3 jornadas');
  assert.strictEqual(csv[0], 'Data;Placa;Motorista;Origem;Destino;Tipo;Descrição;Horímetro inicial;Horímetro final;Horas trabalhadas;Valor por hora (R$);Valor final (R$)');
  assert.strictEqual(csv[1], br(dia(-40)) + ';MCK1A01;;Curitiba;Joinville;Içamento;antiga;100,00;104,00;4,00;150,00;600,00');
  assert.ok(csv.some(l => l.endsWith(';desta-2;100,00;100,20;0,20;;')), 'sem valor por hora fica em branco na planilha');
  // a planilha com tudo também tem a aba
  const xlsx = await p.evaluate(async () => new TextDecoder('latin1').decode(new Uint8Array(await new Blob([planilhaTudo()]).arrayBuffer())));
  assert.ok(xlsx.includes('<sheet name="Controle Jornada Munck"'), 'a aba na planilha com tudo');
  // por caminhão e por categoria
  await p.selectOption('#fjor-cam', 'cam-j2');
  assert.deepStrictEqual(await nomes(), ['desta-2']);
  await p.selectOption('#cat-global', 'Rede Viva');
  assert.strictEqual(await p.inputValue('#fjor-cam'), '', 'trocar a categoria solta o filtro do caminhão');
  assert.deepStrictEqual(await nomes(), ['desta-2']);
  assert.deepStrictEqual([await kpi(p, 'jornadas'), await kpi(p, 'horas'), await kpi(p, 'valor')], ['1', '0,2 h', '—']);
  await limparJornadas(ctx);
});

teste('caminhão e motorista com jornada não são apagados; cabe no celular', async () => {
  const ctx = await logado({ viewport: { width: 375, height: 800 } });
  await gravar(ctx, jornada('j-1', { motoristaId: 'mot-j1' }));
  const p = await abrir(ctx, '/frota/#jornada');
  assert.strictEqual(await p.locator('#t-jornadas tbody tr').count(), 1);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 375, 'sem rolagem de lado');
  for (const [col, id] of [['caminhoes', 'cam-j1'], ['motoristas', 'mot-j1']]) {
    await p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
    await p.evaluate(([c, i]) => apagarRegistro(c, i), [col, id]);
    await toast(p, '1 lançamento');
    assert.ok((await pedir(ctx, 'GET', '/frota/api/dados'))[col].some(x => x.id === id), col + ' continua');
  }
  // apagar a jornada pede confirmação
  await p.click('#t-jornadas [data-acao="apagar"]');
  await p.click('#t-jornadas [data-acao="apagar-sim"]');
  await toast(p, 'Apagado');
  assert.deepStrictEqual(await jornadas(ctx), []);
});
