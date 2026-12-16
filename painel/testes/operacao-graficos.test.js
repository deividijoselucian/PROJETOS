'use strict';
/* Testes de tela dos Indicadores do Painel do Controle de Operação (Playwright): números do período, filtro por
   caminhão, gráficos, Excel e PDF. Rodar: node --test painel/testes/operacao-graficos.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página de verdade. Nomes e placas inventados.
   O relógio da página fica parado em 15/10/2026 (clock do Playwright): os períodos dependem de "hoje". */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test roda os arquivos ao mesmo tempo: 70 portas depois da do telas.test.js
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 70;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-operacao-graficos-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
const HOJE = new Date(2026, 9, 15, 12, 0, 0);
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));

let proc = null, navegador = null, testeAtual = '', semeado = false;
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
async function pedir(ctx, metodo, rota, corpo) {
  // o Node fecha a conexão parada há 5 s; se o pedido saiu por ela (ECONNRESET), não chegou ao servidor: manda de novo
  const ir = () => ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  const r = await ir().catch(e => { if (!/ECONNRESET/.test(e.message)) throw e; return ir(); });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
const gravar = (ctx, col, obj) => pedir(ctx, 'PUT', `/operacao/api/dados/${col}/${obj.id}`, obj);

/* O caso montado à mão (hoje = 15/10/2026):
   outubro: k1 (cam-a, Alfa, Norte, 1.000 pago, munck, 50 km, 4 h), k2 (cam-a, Beta, Sul, 500 a receber, 20 km),
            k3 (cam-b, Alfa, Norte, 2.000 a receber, munck, 40 km, 6 h) → 3 operações, 3.500, recebido 1.000, a receber 2.500;
            manutenção 450 (cam-a); orçamentos: aprovado (cam-a), enviado (cam-b), recusado (cam-a), rascunho → 1 de 3.
   setembro: k4 (cam-b, 800 a receber, vence 20/10: não atrasou). agosto: k5 (cam-a, 300 a receber: atrasado).
   dezembro de 2025: k6 (cam-a, 1.200 pago). outubro de 2025: k7, fora dos 12 meses. */
async function semear(ctx) {
  if (semeado) return;
  semeado = true;
  await gravar(ctx, 'caminhoes', { id: 'cam-a', placa: 'IND1A11', apelido: 'Munck Teste 1', situacao: 'ativo' });
  await gravar(ctx, 'caminhoes', { id: 'cam-b', placa: 'IND2B22', apelido: 'Munck Teste 2', situacao: 'ativo' });
  await gravar(ctx, 'motoristas', { id: 'mot-1', nome: 'Motorista Alfa', situacao: 'ativo' });
  await gravar(ctx, 'motoristas', { id: 'mot-2', nome: 'Motorista Beta', situacao: 'ativo' });
  const op = (id, data, caminhaoId, motoristaId, cliente, valor, pago, usouMunck, kmInicial, kmFinal, hor) => gravar(ctx, 'km', Object.assign({ id, data, caminhaoId, motoristaId, cliente, valor, pago, usouMunck, kmInicial, kmFinal }, hor ? { horimetroInicial: hor[0], horimetroFinal: hor[1] } : {}));
  await op('k1', '2026-10-02', 'cam-a', 'mot-1', 'Cliente Norte', 1000, true, true, 100, 150, [10, 14]);
  await op('k2', '2026-10-05', 'cam-a', 'mot-2', 'Cliente Sul', 500, false, false, 150, 170);
  await op('k3', '2026-10-10', 'cam-b', 'mot-1', 'Cliente Norte', 2000, false, true, 0, 40, [0, 6]);
  await op('k4', '2026-09-20', 'cam-b', 'mot-2', 'Cliente Leste', 800, false, true, 40, 60);
  await op('k5', '2026-08-10', 'cam-a', 'mot-1', 'Cliente Sul', 300, false, false, 80, 100);
  await op('k6', '2025-12-05', 'cam-a', 'mot-2', 'Cliente Oeste', 1200, true, false, 0, 30);
  await op('k7', '2025-10-20', 'cam-b', 'mot-1', 'Cliente Norte', 9999, true, false, 0, 10);
  await gravar(ctx, 'manutencoes', { id: 'm1', data: '2026-10-03', caminhaoId: 'cam-a', tipo: 'Pneus', valor: 450 });
  await gravar(ctx, 'manutencoes', { id: 'm2', data: '2026-09-15', caminhaoId: 'cam-b', tipo: 'Freios', valor: 200 });
  const orc = (id, criadoEm, situacao, caminhaoId) => gravar(ctx, 'orcamentos', { id, cliente: 'Cliente Orçado', servico: 'Içamento', precoHora: 300, horaMinima: 3, valorFixo: null, situacao, caminhaoId, criadoEm });
  await orc('o1', '2026-10-01T12:00:00.000Z', 'aprovado', 'cam-a');
  await orc('o2', '2026-10-04T12:00:00.000Z', 'enviado', 'cam-b');
  await orc('o3', '2026-10-06T12:00:00.000Z', 'recusado', 'cam-a');
  await orc('o4', '2026-10-07T12:00:00.000Z', 'rascunho', 'cam-a');
  await orc('o5', '2026-09-01T12:00:00.000Z', 'aprovado', 'cam-a');
}
async function logado(viewport) {
  const ctx = await navegador.newContext({ viewport: viewport || { width: 1280, height: 900 }, acceptDownloads: true });
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  const r = await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } });
  assert.strictEqual(r.status(), 200, 'login pela API');
  await semear(ctx);
  await ctx.clock.setFixedTime(HOJE);
  return ctx;
}
async function abrir(ctx, rota) {
  const p = await ctx.newPage();
  await p.goto(BASE + rota);
  await p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
  await p.waitForSelector('#painel-cams .munk');
  return p;
}
const brl = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n).replace(/\s/g, ' ');
const limpa = s => s.replace(/\s/g, ' ').trim();
const ind = (p, k) => p.$eval(`#ind-kpis [data-k="${k}"] .kpi-val`, el => el.textContent).then(limpa);
const indSub = (p, k) => p.$eval(`#ind-kpis [data-k="${k}"] .kpi-sub`, el => el.textContent).then(limpa);
const rel = (p, rot) => p.$$eval('#rel-conteudo .kpi', (ks, r) => { const k = ks.find(x => x.querySelector('.kpi-rot').textContent.trim() === r); return k ? [k.querySelector('.kpi-val').textContent, k.querySelector('.kpi-sub').textContent] : null; }, rot).then(x => x && x.map(limpa));
async function indicadores(p, periodo, camId) {
  await p.selectOption('#ind-periodo', periodo);
  await p.selectOption('#ind-cam', camId);
  return { ops: await ind(p, 'ops'), fat: await ind(p, 'fat'), pago: await ind(p, 'pago'), rec: await ind(p, 'rec'), km: await ind(p, 'km'), horas: await ind(p, 'horas'), ticket: await ind(p, 'ticket'), munck: await ind(p, 'munck'), manut: await ind(p, 'manut'), orc: await ind(p, 'orc') };
}
async function relatorio(p, periodo, camId) {
  await p.click('.aba[data-aba="relatorio"]');
  await p.click(`[data-periodo="${periodo}"]`);
  await p.selectOption('#rel-cam', camId);
  const km = await rel(p, 'Km rodados');
  const r = { ops: km[1].split(' ')[0], fat: (await rel(p, 'Faturado'))[0], rec: (await rel(p, 'A receber'))[0], km: km[0], horas: (await rel(p, 'Horas de munck'))[0], manut: (await rel(p, 'Manutenção'))[0] };
  await p.click('.aba[data-aba="painel"]');
  await p.waitForSelector('#ind-kpis [data-k="fat"]');
  return r;
}
const nBarras = (p, id) => p.locator(`#${id} svg g.col`).count();

teste('Indicadores: os números do período batem com o Relatório, o filtro por caminhão muda tudo e o atrasado aparece em destaque', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/operacao/');
  await p.waitForSelector('#indicadores h2');
  assert.strictEqual(await p.inputValue('#ind-periodo'), 'mes', 'começa em Este mês');
  assert.deepStrictEqual(await p.$$eval('#ind-periodo option', os => os.map(o => o.textContent)), ['Este mês', 'Mês passado', 'Últimos 12 meses', 'Este ano']);

  const todos = await indicadores(p, 'mes', '');
  assert.deepStrictEqual(todos, { ops: '3', fat: brl(3500), pago: brl(1000), rec: brl(2500), km: '110km', horas: '10h', ticket: brl(3500 / 3), munck: '67%', manut: brl(450), orc: '33%' });
  assert.strictEqual(await indSub(p, 'rec'), 'nada atrasado');
  assert.strictEqual(await indSub(p, 'orc'), '1 de 3 enviados');
  assert.strictEqual(await indSub(p, 'munck'), '2 de 3 operações');
  const r = await relatorio(p, 'mes', '');
  assert.deepStrictEqual(r, { ops: todos.ops, fat: todos.fat, rec: todos.rec, km: todos.km, horas: todos.horas, manut: todos.manut }, 'Este mês igual ao Relatório');

  // filtro por caminhão
  const a = await indicadores(p, 'mes', 'cam-a');
  assert.deepStrictEqual(a, { ops: '2', fat: brl(1500), pago: brl(1000), rec: brl(500), km: '70km', horas: '4h', ticket: brl(750), munck: '50%', manut: brl(450), orc: '50%' });
  const ra = await relatorio(p, 'mes', 'cam-a');
  assert.deepStrictEqual(ra, { ops: a.ops, fat: a.fat, rec: a.rec, km: a.km, horas: a.horas, manut: a.manut }, 'cam-a igual ao Relatório');

  // este ano: o de agosto passou de 30 dias sem receber
  const ano = await indicadores(p, 'ano', '');
  assert.deepStrictEqual([ano.ops, ano.fat, ano.rec, ano.manut], ['5', brl(4600), brl(3600), brl(650)]);
  assert.strictEqual(await p.$eval('#ind-kpis [data-k="rec"] .kpi-sub .pill.bad', el => el.textContent).then(limpa), brl(300) + ' atrasado');
  const rano = await relatorio(p, 'ano', '');
  assert.deepStrictEqual([rano.ops, rano.fat, rano.rec, rano.manut], [ano.ops, ano.fat, ano.rec, ano.manut], 'Este ano igual ao Relatório');

  // mês passado e últimos 12 meses (este não existe no Relatório)
  const ant = await indicadores(p, 'mesant', '');
  assert.deepStrictEqual([ant.ops, ant.fat, ant.manut, ant.orc], ['1', brl(800), brl(200), '100%']);
  const doze = await indicadores(p, '12m', '');
  assert.deepStrictEqual([doze.ops, doze.fat, doze.pago], ['6', brl(5800), brl(2200)]);
  assert.match(await p.textContent('#ind-per'), /novembro de 2025 a outubro de 2026/);
});

teste('Indicadores: cada gráfico desenha as colunas e barras certas, com tabela dos números e legenda', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/operacao/');
  await p.waitForSelector('#ind-g-mes svg');
  // dono: todos os gráficos na tela inicial (o Painel abre sem # no endereço), também os do Relatório (km)
  assert.deepStrictEqual(await p.evaluate(() => [location.hash, UI.aba, document.querySelector('#v-painel').hidden]), ['', 'painel', false]);
  assert.deepStrictEqual(await p.$$eval('#indicadores .grafico-box', bs => bs.map(b => b.id)), ['ind-g-mes', 'ind-g-ops', 'ind-g-cam', 'ind-g-cli', 'ind-g-mot', 'ind-g-kmdia', 'ind-g-kmcam', 'ind-g-kmcli', 'ind-g-man']);
  assert.strictEqual(await nBarras(p, 'ind-g-kmdia'), 15, 'km por dia: 1 a 15 de outubro');
  assert.strictEqual(await p.textContent('#ind-g-kmdia-tit'), 'Km por dia');
  assert.strictEqual(await nBarras(p, 'ind-g-kmcam'), 2, 'km dos dois caminhões');
  assert.deepStrictEqual(await p.$$eval('#ind-t-kmcli tbody tr', trs => trs.map(t => [t.cells[0].textContent.trim(), t.cells[2].textContent.replace(/\s/g, ' ').trim()])), [['Cliente Norte', '90 km'], ['Cliente Sul', '20 km']]);
  for (const id of ['ind-g-mes', 'ind-g-ops', 'ind-g-cam', 'ind-g-cli', 'ind-g-mot', 'ind-g-kmdia', 'ind-g-kmcam', 'ind-g-kmcli', 'ind-g-man']) {
    assert.strictEqual(await p.getAttribute(`#${id} svg`, 'role'), 'img', id + ' é imagem');
    assert.ok((await p.getAttribute(`#${id} svg`, 'aria-label')).length > 3, id + ' tem título');
    assert.strictEqual(await p.textContent(`#${id} ~ details summary`).then(limpa), 'Ver os números em tabela');
  }
  assert.strictEqual(await nBarras(p, 'ind-g-mes'), 12, '12 meses');
  assert.strictEqual(await nBarras(p, 'ind-g-ops'), 12, '12 meses');
  assert.strictEqual(await nBarras(p, 'ind-g-cam'), 2, 'dois caminhões faturaram');
  assert.strictEqual(await nBarras(p, 'ind-g-cli'), 2, 'dois clientes');
  assert.strictEqual(await nBarras(p, 'ind-g-mot'), 2, 'dois motoristas');
  assert.strictEqual(await nBarras(p, 'ind-g-man'), 1, 'uma manutenção');
  assert.deepStrictEqual(await p.$$eval('#indicadores .legenda span', ss => ss.map(s => s.textContent.trim())), ['Recebido', 'A receber']);
  // a tabela do faturamento por mês: 12 linhas, outubro com os números
  assert.strictEqual(await p.locator('#ind-t-mes tbody tr').count(), 12);
  const out = await p.$$eval('#ind-t-mes tbody tr', trs => Array.from(trs[11].cells).map(c => c.textContent.replace(/\s/g, ' ').trim()));
  assert.deepStrictEqual(out, ['Outubro de 2026', brl(3500), brl(1000), brl(2500)]);
  assert.deepStrictEqual(await p.$$eval('#ind-t-cli tbody tr', trs => trs.map(t => t.cells[0].textContent.trim())), ['Cliente Norte', 'Cliente Sul']);
  assert.deepStrictEqual(await p.$$eval('#ind-t-mot tbody tr', trs => trs.map(t => [t.cells[0].textContent.trim(), t.cells[1].textContent.trim()])), [['Motorista Alfa', '2'], ['Motorista Beta', '1']]);
  // a dica do gráfico de colunas mostra o recebido e o a receber
  assert.match(await p.getAttribute('#ind-g-mes g.col:last-of-type rect.alvo', 'data-dica'), /Recebido: R\$\s1\.000,00\nA receber: R\$\s2\.500,00/);
  // filtro por caminhão: um caminhão só
  await p.selectOption('#ind-cam', 'cam-b');
  await p.waitForFunction(() => document.querySelectorAll('#ind-g-cam svg g.col').length === 1);
  assert.strictEqual(await nBarras(p, 'ind-g-mot'), 1, 'só o Alfa dirigiu o cam-b em outubro');
  assert.match(await p.textContent('#ind-g-man'), /Nenhuma manutenção/);
  // período longo: km por mês
  await p.selectOption('#ind-periodo', 'ano');
  assert.strictEqual(await p.textContent('#ind-g-kmdia-tit'), 'Km por mês');
  assert.strictEqual(await nBarras(p, 'ind-g-kmdia'), 10, 'janeiro a outubro');
});

teste('Indicadores: o Excel tem as abas Indicadores e Por mês', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/operacao/');
  await p.waitForSelector('#ind-kpis [data-k="fat"]');
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('[data-acao="ind-excel"]')]);
  assert.strictEqual(d.suggestedFilename(), 'indicadores-operacao-2026-10-01-a-2026-10-31.xlsx');
  const txt = fs.readFileSync(await d.path()).toString('utf8');
  assert.ok(txt.includes('<sheet name="Indicadores"') && txt.includes('<sheet name="Por mês"'), 'as duas abas');
  for (const x of ['Este mês: outubro de 2026', 'Todos os caminhões', 'Faturamento', 'Recebido', 'A receber', 'Taxa de conversão', 'IND1A11', 'IND2B22', '<v>3500</v>', '<v>2500</v>', '<v>1500</v>', '<v>450</v>', 'Outubro de 2026', 'Novembro de 2025', '<v>1200</v>'])
    assert.ok(txt.includes(x), 'a planilha tem ' + x);
});

teste('Indicadores: o PDF imprime só os indicadores e os gráficos; o Painel de sempre continua funcionando', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/operacao/');
  await p.waitForSelector('#ind-g-mes svg');
  // dono: os gráficos sempre em cima. Indicadores logo depois do título e dos botões; dentro, números, depois gráficos
  assert.deepStrictEqual(await p.$$eval('#v-painel > *', els => els.map(e => e.id || e.className)), ['cab', 'indicadores', 'painel-kpis', 'bloco-alertas', 'bloco']);
  assert.deepStrictEqual(await p.$$eval('#indicadores > *', els => els.map(e => e.className)), ['bloco-cab', 'kpis', 'graficos']);
  // o de sempre: onde está cada munck
  assert.strictEqual(await p.textContent('#v-painel h1'), 'Onde está cada munck');
  assert.strictEqual(await p.locator('#painel-kpis .kpi').count(), 4);
  assert.strictEqual(await p.locator('#painel-cams .munk').count(), 2);
  await p.click('#painel-cams [data-acao="novo-km"][data-cam="cam-a"]');
  await p.waitForFunction(() => location.hash === '#operacao');
  assert.strictEqual(await p.inputValue('#km-cam'), 'cam-a');
  await p.click('.aba[data-aba="painel"]');
  await p.waitForSelector('#ind-g-mes svg');

  // Baixar PDF chama a impressão; antes de imprimir abre as tabelas dos gráficos e depois fecha
  await p.evaluate(() => { window.__impressoes = 0; window.print = () => { window.__impressoes++; }; });
  assert.ok(await p.isVisible('[data-acao="ind-pdf"]'));
  await p.click('[data-acao="ind-pdf"]');
  await p.waitForFunction(() => window.__impressoes === 1);
  assert.strictEqual(await p.evaluate(() => { dispatchEvent(new Event('beforeprint')); return document.querySelectorAll('#indicadores details:not([open])').length; }), 0, 'tabelas abertas no papel');
  assert.strictEqual(await p.evaluate(() => { dispatchEvent(new Event('afterprint')); return document.querySelectorAll('#indicadores details[open]').length; }), 0, 'e fechadas depois');

  await p.emulateMedia({ media: 'print' });
  assert.ok(await p.isVisible('#indicadores'), 'indicadores no papel');
  assert.ok(await p.isVisible('#ind-g-mes svg'), 'gráfico no papel');
  assert.ok(await p.isVisible('#ind-kpis [data-k="fat"]'), 'números no papel');
  for (const s of ['.barra', '.abas', '#painel-cams', '#painel-kpis', '[data-acao="ind-excel"]', '[data-acao="ind-pdf"]', '#ind-periodo', '#f-km'])
    assert.ok(!(await p.isVisible(s)), s + ' fora do papel');
  assert.strictEqual(await p.$eval('#ind-g-mes', el => getComputedStyle(el.closest('figure')).breakInside), 'avoid', 'gráfico não parte entre páginas');
  const pdf = await p.pdf({ format: 'A4' });
  assert.ok(pdf.length > 5000, 'PDF com conteúdo');
  await p.emulateMedia({ media: 'screen' });
  assert.ok(await p.isVisible('.barra'));

  // aberto no claude.ai (window.claude), o botão do PDF some
  const c = await ctx.newPage();
  await c.addInitScript(() => { window.claude = {}; });
  await c.goto(BASE + '/operacao/');
  await c.waitForSelector('#ind-kpis [data-k="fat"]');
  assert.ok(!(await c.isVisible('[data-acao="ind-pdf"]')), 'sem PDF no claude.ai');
  assert.ok(await c.isVisible('[data-acao="ind-excel"]'));
});

teste('Indicadores: na largura do celular nada passa da tela; as tabelas rolam de lado', async () => {
  const ctx = await logado({ width: 375, height: 812 });
  const p = await abrir(ctx, '/operacao/');
  await p.waitForSelector('#ind-g-cli svg');
  await p.evaluate(() => document.querySelectorAll('#indicadores details').forEach(d => { d.open = true; }));
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'sem rolagem lateral na página');
  assert.ok(await p.$$eval('#indicadores table', ts => ts.every(t => t.parentElement.classList.contains('tabela-box'))), 'tabelas dentro da caixa que rola');
});
