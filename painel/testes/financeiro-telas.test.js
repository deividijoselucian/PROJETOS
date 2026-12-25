'use strict';
/* Testes de tela do Financeiro (Playwright). Rodar: node --test painel/testes/financeiro-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test pode rodar este arquivo junto do telas.test.js e do estoque-telas.test.js: quatro portas depois
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 4;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-financeiro-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));
fs.copyFileSync(path.join(RAIZ, 'estoque', 'estoque.html'), path.join(PUBLICO, 'estoque.html'));
fs.copyFileSync(path.join(RAIZ, 'financeiro', 'financeiro.html'), path.join(PUBLICO, 'financeiro.html'));
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\n% boleto da tela\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const ARQ_PDF = path.join(tmp, 'boleto-teste.pdf');
fs.writeFileSync(ARQ_PDF, PDF);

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
});
function teste(nome, fn) {
  test(nome, { timeout: 180000 }, async t => {
    testeAtual = nome;
    try { await fn(t); } finally { for (const c of abertos.splice(0)) await c.close().catch(() => {}); }
  });
}
async function contexto(opc = {}) {
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }, opc));
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  return ctx;
}
async function logado(opc) {
  const ctx = await contexto(opc);
  const r = await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } });
  assert.strictEqual(r.status(), 200, 'login pela API');
  return ctx;
}
async function abrir(ctx, rota) {
  const p = await ctx.newPage();
  await p.goto(BASE + rota);
  return p;
}
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && t.textContent.includes(x); }, trecho, { timeout: 15000 });
const limparToast = p => p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
const texto = (p, sel) => p.evaluate(s => (document.querySelector(s) || {}).textContent || '', sel);
// o "R$ 1.450,00" do Intl tem espaço que não quebra: compara com espaços comuns
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout });
const esperarSumir = (p, sel, timeout = 8000) => p.waitForFunction(s => !document.querySelector(s), sel, { timeout });
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
const dadosFin = async ctx => (await pedir(ctx, 'GET', '/financeiro/api/dados')).contas;
const contaPor = async (ctx, descricao) => (await dadosFin(ctx)).find(c => c.descricao === descricao);
let n = 0;
const id = p => p + '-' + Date.now().toString(36) + (++n);
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const dia = k => { const d = new Date(hojeSP() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
async function criarConta(ctx, dados) {
  const cid = id('ct');
  await pedir(ctx, 'PUT', '/financeiro/api/dados/contas/' + cid, Object.assign({ tipo: 'pagar', empresa: 'Deconto Transportes', categoria: 'Outros', situacao: 'aberta', criadoEm: new Date().toISOString() }, dados));
  return cid;
}
const semEspaco = s => s.replace(/\s+/g, ' ');

// ---------- contas lançadas ----------
teste('Financeiro: conta a pagar em 3 parcelas e a receber pela tela', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/financeiro/#contas');
  await esperarServidor(p);
  const lancar = async (campos, aviso) => {
    for (const [sel, v] of Object.entries(Object.assign({ '#c-empresa': 'Prestadora GP' }, campos))) { // a empresa é obrigatória, escolhida do cadastro
      if (sel === '#c-empresa') await p.selectOption(sel, { label: v }); else if (sel === '#c-tipo' || sel === '#c-forma') await p.selectOption(sel, v); else await p.fill(sel, v);
    }
    await limparToast(p);
    await p.click('#f-conta button[type="submit"]');
    await esperarToast(p, aviso);
  };
  await lancar({ '#c-tipo': 'pagar', '#c-desc': 'Pneus novos', '#c-empresa': 'Deconto Auto Socorro Transportes', '#c-cat': 'Peças', '#c-pessoa': 'Pneus Sul', '#c-valor': '1.000,00', '#c-venc': '2026-12-31', '#c-parcelas': '3', '#c-forma': 'Boleto' }, 'Pneus novos');
  const ps = (await dadosFin(ctx)).filter(c => c.descricao === 'Pneus novos').sort((a, b) => a.parcela - b.parcela);
  assert.deepStrictEqual(ps.map(c => [c.parcela, c.parcelas, c.valor, c.vencimento, c.situacao, c.tipo, c.empresa, c.categoria, c.pessoa, c.forma]), [
    [1, 3, 333.34, '2026-12-31', 'aberta', 'pagar', 'Deconto Auto Socorro Transportes', 'Peças', 'Pneus Sul', 'Boleto'],
    [2, 3, 333.33, '2027-01-31', 'aberta', 'pagar', 'Deconto Auto Socorro Transportes', 'Peças', 'Pneus Sul', 'Boleto'],
    [3, 3, 333.33, '2027-02-28', 'aberta', 'pagar', 'Deconto Auto Socorro Transportes', 'Peças', 'Pneus Sul', 'Boleto'],
  ]);
  assert.ok(ps[0].grupo && ps.every(c => c.grupo === ps[0].grupo), 'as parcelas no mesmo grupo');
  await lancar({ '#c-tipo': 'receber', '#c-desc': 'Frete Chapecó', '#c-pessoa': 'Cliente Beta', '#c-valor': '2.500', '#c-venc': dia(10) }, 'Frete Chapecó');
  const r = await contaPor(ctx, 'Frete Chapecó');
  assert.deepStrictEqual([r.tipo, r.valor, r.vencimento, r.situacao, r.pessoa, !!r.grupo], ['receber', 2500, dia(10), 'aberta', 'Cliente Beta', false]);
  // a parcela aparece no mês dela
  await p.fill('#f-mes', '2027-01');
  await esperarTexto(p, `#t-contas tr[data-conta="${ps[1].id}"]`, '2/3');
  assert.match(semEspaco(await texto(p, `#t-contas tr[data-conta="${ps[1].id}"]`)), /Pneus novos.*R\$ 333,33/);
  // corrigir uma parcela muda só ela
  await p.click(`#t-contas tr[data-conta="${ps[1].id}"] [data-acao="editar"]`);
  assert.strictEqual(await p.inputValue('#c-valor'), '333,33');
  assert.strictEqual(await p.isVisible('#c-parcelas'), false, 'na correção não tem parcelas');
  await p.fill('#c-valor', '350');
  await limparToast(p);
  await p.click('#f-conta button[type="submit"]');
  await esperarToast(p, 'corrigida');
  const depois = (await dadosFin(ctx)).filter(c => c.descricao === 'Pneus novos').sort((a, b) => a.parcela - b.parcela);
  assert.deepStrictEqual(depois.map(c => [c.parcela, c.valor, c.grupo === ps[0].grupo, c.vencimento]), [[1, 333.34, true, '2026-12-31'], [2, 350, true, '2027-01-31'], [3, 333.33, true, '2027-02-28']]);
  // sem valor não salva
  await p.fill('#c-desc', 'Sem valor');
  await p.selectOption('#c-empresa', { label: 'Prestadora GP' });
  await p.fill('#c-valor', '');
  await p.fill('#c-venc', dia(1));
  await p.click('#f-conta button[type="submit"]');
  await esperarTexto(p, '#f-conta .f-msg', 'valor');
  assert.strictEqual(await contaPor(ctx, 'Sem valor'), undefined);
});

teste('Financeiro: avisos no topo; pagar, receber, cancelar e reabrir', async () => {
  const ctx = await logado();
  const luz = await criarConta(ctx, { descricao: 'Luz', valor: 300, vencimento: dia(-2) });
  const aluguel = await criarConta(ctx, { descricao: 'Aluguel', valor: 1500, vencimento: dia(0) });
  const seguro = await criarConta(ctx, { descricao: 'Seguro', valor: 800, vencimento: dia(5) });
  const frete = await criarConta(ctx, { tipo: 'receber', descricao: 'Frete atrasado', valor: 1200, vencimento: dia(-3) });
  const longe = await criarConta(ctx, { descricao: 'Longe', valor: 50, vencimento: dia(20) });
  const p = await abrir(ctx, '/financeiro/#contas');
  await esperarServidor(p);
  await p.waitForSelector(`#avisos [data-conta="${luz}"]`);
  const em = async (grupo, cid) => p.locator(`#avisos [data-grupo="${grupo}"] [data-conta="${cid}"]`).count();
  assert.deepStrictEqual([await em('vencida', luz), await em('vencida', frete), await em('hoje', aluguel), await em('semana', seguro)], [1, 1, 1, 1]);
  assert.strictEqual(await p.locator(`#avisos [data-conta="${longe}"]`).count(), 0);
  assert.match(await texto(p, '#avisos'), /Vencidas[\s\S]*Vencem hoje[\s\S]*Próximos 7 dias/);
  const vencidas = await p.$$eval('#avisos [data-grupo="vencida"] li[data-conta]', ls => ls.map(l => l.dataset.conta));
  assert.ok(vencidas.indexOf(luz) < vencidas.indexOf(frete), 'a pagar antes de a receber: ' + vencidas.join(', '));
  // pagar o aluguel com outro valor e Pix
  await p.click(`#avisos [data-conta="${aluguel}"] [data-acao="pagar"]`);
  assert.strictEqual(await p.isVisible('#f-baixa'), true);
  assert.strictEqual(await p.inputValue('#b-valor'), '1.500,00');
  assert.strictEqual(await p.inputValue('#b-data'), hojeSP());
  await p.fill('#b-valor', '1.450,00');
  await p.selectOption('#b-forma', 'Pix');
  await limparToast(p);
  await p.click('#f-baixa button[type="submit"]');
  await esperarToast(p, 'Aluguel');
  const a = await contaPor(ctx, 'Aluguel');
  assert.deepStrictEqual([a.situacao, a.valorPago, a.pagoEm, a.forma], ['paga', 1450, hojeSP(), 'Pix']);
  await esperarSumir(p, `#avisos [data-conta="${aluguel}"]`);
  assert.strictEqual(await p.isVisible('#f-baixa'), false);
  // receber o frete atrasado
  assert.match(await texto(p, `#avisos [data-conta="${frete}"] [data-acao="pagar"]`), /Receber/);
  await p.click(`#avisos [data-conta="${frete}"] [data-acao="pagar"]`);
  await limparToast(p);
  await p.click('#f-baixa button[type="submit"]');
  await esperarToast(p, 'Frete atrasado');
  const f = await contaPor(ctx, 'Frete atrasado');
  assert.deepStrictEqual([f.situacao, f.valorPago, f.pagoEm], ['paga', 1200, hojeSP()]);
  // cancelar o seguro (no mês dele) e reabrir
  await p.fill('#f-mes', dia(5).slice(0, 7));
  await p.waitForSelector(`#t-contas tr[data-conta="${seguro}"] [data-acao="cancelar"]`);
  await p.click(`#t-contas tr[data-conta="${seguro}"] [data-acao="cancelar"]`);
  await esperarSumir(p, `#avisos [data-conta="${seguro}"]`);
  assert.strictEqual((await contaPor(ctx, 'Seguro')).situacao, 'cancelada');
  await esperarTexto(p, `#t-contas tr[data-conta="${seguro}"]`, 'Cancelada');
  await p.click(`#t-contas tr[data-conta="${seguro}"] [data-acao="reabrir"]`);
  await p.waitForSelector(`#avisos [data-conta="${seguro}"]`);
  assert.strictEqual((await contaPor(ctx, 'Seguro')).situacao, 'aberta');
  // reabrir uma paga tira o pagamento
  await p.fill('#f-mes', hojeSP().slice(0, 7));
  await p.waitForSelector(`#t-contas tr[data-conta="${aluguel}"] [data-acao="reabrir"]`);
  await p.click(`#t-contas tr[data-conta="${aluguel}"] [data-acao="reabrir"]`);
  await p.waitForSelector(`#avisos [data-conta="${aluguel}"]`);
  const a2 = await contaPor(ctx, 'Aluguel');
  assert.deepStrictEqual([a2.situacao, a2.pagoEm || '', a2.valorPago ?? null], ['aberta', '', null]);
});

teste('Financeiro: fluxo do mês por empresa e Excel', async () => {
  const ctx = await logado();
  const A = 'Deconto Transportes', B = 'Munck Sul';
  await criarConta(ctx, { tipo: 'receber', empresa: A, descricao: 'Frete março', valor: 5000, vencimento: '2027-03-10', situacao: 'paga', pagoEm: '2027-03-12', valorPago: 4900 });
  await criarConta(ctx, { empresa: A, descricao: 'Diesel março', valor: 800, vencimento: '2027-03-03', situacao: 'paga', pagoEm: '2027-03-03', valorPago: 800 });
  await criarConta(ctx, { empresa: A, descricao: 'Aluguel março', valor: 1500, vencimento: '2027-03-25' });
  await criarConta(ctx, { tipo: 'receber', empresa: A, descricao: 'Serviço março', valor: 2000, vencimento: '2027-03-15' });
  await criarConta(ctx, { empresa: B, descricao: 'Imposto março', valor: 300, vencimento: '2027-03-05' });
  await criarConta(ctx, { empresa: A, descricao: 'Cancelada março', valor: 999, vencimento: '2027-03-06', situacao: 'cancelada' });
  const p = await abrir(ctx, '/financeiro/#contas');
  await esperarServidor(p);
  await p.fill('#f-mes', '2027-03');
  await p.waitForSelector(`#f-empresa option[value="${B}"]`, { state: 'attached' });
  await p.selectOption('#f-empresa', A);
  await esperarTexto(p, '#fluxo-resumo', 'R$ 4.600,00');
  const resumo = semEspaco(await texto(p, '#fluxo-resumo'));
  for (const v of ['R$ 4.900,00', 'R$ 2.000,00', 'R$ 800,00', 'R$ 1.500,00']) assert.ok(resumo.includes(v), v + ' em: ' + resumo);
  assert.deepStrictEqual(await p.$$eval('#t-fluxo tbody tr[data-dia]', trs => trs.map(t => t.dataset.dia)), ['2027-03-03', '2027-03-12', '2027-03-15', '2027-03-25']);
  assert.match(semEspaco(await texto(p, '#t-fluxo tr[data-dia="2027-03-25"]')), /R\$ 4\.600,00/);
  const contas = semEspaco(await texto(p, '#t-contas'));
  assert.ok(contas.includes('Frete março') && contas.includes('Cancelada março') && !contas.includes('Imposto março'), contas);
  // Excel do que está na tela
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="excel"]')]);
  assert.strictEqual(baixado.suggestedFilename(), 'financeiro-2027-03.xlsx');
  const xlsx = fs.readFileSync(await baixado.path()).toString('utf8');
  assert.ok(xlsx.includes('name="Contas"') && xlsx.includes('name="Fluxo de caixa"'), 'abas Contas e Fluxo de caixa');
  assert.ok(xlsx.includes('Frete março') && xlsx.includes(A) && !xlsx.includes('Imposto março'), 'os dados filtrados na planilha');
  // todas as empresas
  await p.selectOption('#f-empresa', '');
  await esperarTexto(p, '#fluxo-resumo', 'R$ 4.300,00');
});

teste('Financeiro: anexo PDF abre e "Baixar backup" leva o anexo', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/financeiro/#contas');
  await esperarServidor(p);
  await p.selectOption('#c-tipo', 'pagar'); // a aba abre em Entrada
  await p.fill('#c-desc', 'Boleto da oficina');
  await p.selectOption('#c-empresa', { label: 'Prestadora GP' });
  await p.fill('#c-valor', '640');
  await p.fill('#c-venc', dia(3));
  await p.setInputFiles('#c-arquivo', ARQ_PDF);
  await limparToast(p);
  await p.click('#f-conta button[type="submit"]');
  await esperarToast(p, 'Boleto da oficina');
  const c = await contaPor(ctx, 'Boleto da oficina');
  assert.match(c.arquivo.id, /^arq-[0-9a-f]{32}$/);
  assert.strictEqual(c.arquivo.nome, 'boleto-teste.pdf');
  await p.fill('#f-mes', dia(3).slice(0, 7));
  const link = p.locator(`#t-contas tr[data-conta="${c.id}"] a.anexo`);
  await link.waitFor();
  const r = await ctx.request.get(new URL(await link.getAttribute('href'), BASE + '/financeiro/').href);
  assert.strictEqual(r.status(), 200);
  assert.ok(Buffer.from(await r.body()).equals(PDF), 'o anexo abre com os mesmos bytes');
  await p.waitForSelector('#baixar-backup', { state: 'visible' });
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#baixar-backup')]);
  assert.strictEqual(d.suggestedFilename(), `backup-financeiro-${hojeSP()}.json`);
  const b = JSON.parse(fs.readFileSync(await d.path(), 'utf8'));
  assert.strictEqual(b.app, 'financeiro');
  assert.ok(Buffer.from(b.arquivos[c.arquivo.id].dados, 'base64').equals(PDF), 'o anexo dentro do backup');
});

teste('celular 390px: Financeiro sem rolagem para o lado', async () => {
  const ctx = await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const cid = await criarConta(ctx, { descricao: 'Conta com uma descrição bem comprida para o celular', pessoa: 'Fornecedor de nome comprido Ltda', valor: 12345.67, vencimento: dia(-1) });
  const p = await abrir(ctx, '/financeiro/#contas');
  await esperarServidor(p);
  await p.click(`#avisos [data-conta="${cid}"] [data-acao="pagar"]`);
  await p.waitForTimeout(300);
  const largura = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(largura <= 390, 'largura: ' + largura);
});

// ---------- automáticos ----------
teste('Financeiro: automáticos aparecem uma vez com link; "a prazo" vira conta aberta e paga', async () => {
  const ctx = await logado();
  const hoje = hojeSP();
  await pedir(ctx, 'PUT', '/frota/api/dados/caminhoes/cam-fin', { placa: 'FIN1A23', empresa: 'Deconto Transportes', situacao: 'rodando', kmInicial: 1000 });
  const man = valor => ({ data: hoje, veiculoTipo: 'caminhao', veiculoId: 'cam-fin', tipo: 'Freios', oficina: 'Oficina Boa', servico: valor, valor, criadoEm: new Date().toISOString() });
  await pedir(ctx, 'PUT', '/frota/api/dados/manutencoes/man-fin', man(700));
  await pedir(ctx, 'PUT', '/frota/api/dados/abastecimentos/ab-fin', { data: hoje, caminhaoId: 'cam-fin', litros: 160, valor: 950, posto: 'Posto Trevo', combustivel: 'Diesel S10', criadoEm: new Date().toISOString() });
  await pedir(ctx, 'PUT', '/estoque/api/dados/materiais/mat-fin', { nome: 'Filtro de ar', categoria: 'Filtros', unidade: 'un', ativo: true });
  await pedir(ctx, 'PUT', '/estoque/api/dados/movimentos/mv-fin', { tipo: 'entrada', materialId: 'mat-fin', data: hoje, qtd: 4, valorUnit: 25, fornecedor: 'Auto Peças Sul', criadoEm: new Date().toISOString() });
  const p = await abrir(ctx, '/financeiro/#contas');
  await esperarServidor(p);
  const MAN = 'auto:frota:manutencoes:man-fin', linha = x => `#t-contas tr[data-conta="${x}"]`;
  for (const [x, link, txt] of [[MAN, '/frota/#manutencao', 'R$ 700,00'], ['auto:frota:abastecimentos:ab-fin', '/frota/#abastecer', 'R$ 950,00'], ['auto:estoque:movimentos:mv-fin', '/estoque/', 'R$ 100,00']]) {
    await esperarTexto(p, linha(x), txt);
    assert.strictEqual(await p.locator(linha(x)).count(), 1, 'uma linha só: ' + x);
    assert.strictEqual(await p.getAttribute(linha(x) + ' a.origem', 'href'), link);
    assert.match(await texto(p, linha(x)), /Paga/);
    assert.strictEqual(await p.locator(`${linha(x)} [data-acao="editar"], ${linha(x)} [data-acao="apagar"], ${linha(x)} [data-acao="cancelar"]`).count(), 0, 'automática não se edita aqui');
  }
  // a compra aponta o sistema pelo nome (Compras): na linha, no link, na frase do topo e na planilha
  const MV = linha('auto:estoque:movimentos:mv-fin');
  assert.strictEqual(await texto(p, MV + ' a.origem'), 'Abrir em Compras');
  assert.match(await texto(p, MV), /Auto Peças Sul · de Compras/);
  assert.match(await texto(p, '#tudo .hint'), /compras de material, do sistema Compras \(já pagas na data\)/);
  const [planilha] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="excel"]')]);
  const xlsx = fs.readFileSync(await planilha.path()).toString('utf8');
  assert.ok(xlsx.includes('>Compras</t>') && xlsx.includes('>DECONTO</t>') && !xlsx.includes('de Compras'), 'na coluna da origem vai só o nome do sistema');
  // o valor vem da origem: corrigiu no DECONTO, muda aqui sem recarregar
  await p.evaluate(() => { window.__semRecarregar = 'sim'; });
  await pedir(ctx, 'PUT', '/frota/api/dados/manutencoes/man-fin', man(720));
  await esperarTexto(p, linha(MAN), 'R$ 720,00');
  // "a prazo": vira conta a pagar aberta, uma vez só
  await p.click(`${linha(MAN)} [data-acao="prazo"]`);
  assert.strictEqual(await p.isVisible('#b-venc'), true);
  assert.strictEqual(await p.isVisible('#b-data'), false);
  await p.fill('#b-venc', dia(3));
  await limparToast(p);
  await p.click('#f-baixa button[type="submit"]');
  await esperarToast(p, 'a prazo');
  await p.waitForSelector(`#avisos [data-grupo="semana"] [data-conta="${MAN}"]`);
  assert.strictEqual(await p.locator(`#avisos [data-conta="${MAN}"]`).count(), 1);
  const contas = async () => (await pedir(ctx, 'GET', '/financeiro/api/contas')).contas.filter(c => c.id === MAN);
  let c = await contas();
  assert.deepStrictEqual(c.map(x => [x.situacao, x.vencimento, x.aPrazo, x.valor]), [['aberta', dia(3), true, 720]]);
  // pagar a conta a prazo
  await p.click(`#avisos [data-conta="${MAN}"] [data-acao="pagar"]`);
  assert.strictEqual(await p.inputValue('#b-valor'), '720,00');
  await limparToast(p);
  await p.click('#f-baixa button[type="submit"]');
  await esperarToast(p, 'Paga');
  c = await contas();
  assert.deepStrictEqual(c.map(x => [x.situacao, x.pagoEm, x.valorPago, x.aPrazo]), [['paga', hoje, 720, true]]);
  // tirar o "a prazo": volta a paga na data da manutenção, sem registro no Financeiro
  await p.waitForSelector(`${linha(MAN)} [data-acao="tirar-prazo"]`);
  await p.click(`${linha(MAN)} [data-acao="tirar-prazo"]`);
  await p.waitForFunction(s => !document.querySelector(s), `${linha(MAN)} [data-acao="tirar-prazo"]`, { timeout: 8000 });
  c = await contas();
  assert.deepStrictEqual(c.map(x => [x.situacao, x.pagoEm, x.aPrazo]), [['paga', hoje, false]]);
  assert.ok(!(await dadosFin(ctx)).some(x => x.id === MAN), 'o registro do "a prazo" saiu');
  assert.strictEqual(await p.evaluate(() => window.__semRecarregar), 'sim');
});

teste('Financeiro: receber uma operação marca pago no Controle, que vê sem recarregar', async () => {
  const ctx = await logado();
  const hoje = hojeSP(), OP = 'auto:operacao:km:op-tela';
  // a operação vence 30 dias depois (dono, 2026-11-29): a de 30 dias atrás vence hoje
  const menos30 = d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - 30); return x.toISOString().slice(0, 10); };
  await pedir(ctx, 'PUT', '/operacao/api/dados/caminhoes/cam-op', { placa: 'OPE1R23', apelido: 'Munck 1', situacao: 'ativo' });
  await pedir(ctx, 'PUT', '/operacao/api/dados/km/op-tela', { data: menos30(hoje), caminhaoId: 'cam-op', cliente: 'Construtora Gama', valor: 1800, pago: false, kmInicial: 100, kmFinal: 150, criadoEm: new Date().toISOString() });
  const ctl = await abrir(await logado(), '/operacao/#operacao');
  await esperarServidor(ctl);
  await ctl.selectOption('#fk-mes', 'todos'); // a operação é de 30 dias atrás
  const linhaCtl = () => ctl.evaluate(() => { const tr = [...document.querySelectorAll('#t-km tr')].find(t => t.textContent.includes('Construtora Gama')); return tr ? tr.textContent.replace(/\s+/g, ' ') : ''; });
  await ctl.waitForFunction(() => [...document.querySelectorAll('#t-km tr')].some(t => t.textContent.includes('Construtora Gama')));
  assert.match(await linhaCtl(), /A receber/);
  await ctl.evaluate(() => { window.__semRecarregar = 'sim'; });
  const p = await abrir(ctx, '/financeiro/#contas');
  await esperarServidor(p);
  await p.waitForSelector(`#avisos [data-grupo="hoje"] [data-conta="${OP}"]`);
  assert.match(await texto(p, `#avisos [data-conta="${OP}"] [data-acao="pagar"]`), /Receber/);
  await p.click(`#avisos [data-conta="${OP}"] [data-acao="pagar"]`);
  assert.strictEqual(await p.isVisible('#b-data'), true);
  assert.strictEqual(await p.isVisible('#b-valor'), false, 'o valor é o da operação');
  await limparToast(p);
  await p.click('#f-baixa button[type="submit"]');
  await esperarToast(p, 'Recebida');
  const km = async () => (await pedir(ctx, 'GET', '/operacao/api/dados')).km.find(k => k.id === 'op-tela');
  assert.deepStrictEqual([(await km()).pago, (await km()).recebidoEm], [true, hoje]);
  await ctl.waitForFunction(() => { const tr = [...document.querySelectorAll('#t-km tr')].find(t => t.textContent.includes('Construtora Gama')); return !!tr && /Pago/.test(tr.textContent); }, null, { timeout: 8000 });
  assert.strictEqual(await ctl.evaluate(() => window.__semRecarregar), 'sim', 'o Controle não recarregou');
  // desfazer
  await esperarTexto(p, `#t-contas tr[data-conta="${OP}"]`, 'Recebida');
  await p.click(`#t-contas tr[data-conta="${OP}"] [data-acao="desfazer-op"]`);
  await ctl.waitForFunction(() => { const tr = [...document.querySelectorAll('#t-km tr')].find(t => t.textContent.includes('Construtora Gama')); return !!tr && /A receber/.test(tr.textContent); }, null, { timeout: 8000 });
  assert.strictEqual((await km()).pago, false);
  await p.waitForSelector(`#avisos [data-conta="${OP}"]`);
});

// ---------- por último ----------
teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
