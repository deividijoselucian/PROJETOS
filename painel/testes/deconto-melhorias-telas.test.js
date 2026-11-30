'use strict';
/* Testes de tela das melhorias do DECONTO: preventiva por km, data e horas de munck, vencimentos de
   cursos e laudos, consumo km/l e L/h com alerta, Configurações (Playwright).
   Rodar: node --test painel/testes/deconto-melhorias-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test roda os arquivos ao mesmo tempo: quatro portas depois da do telas.test.js
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 4;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-melhorias-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));
fs.copyFileSync(path.join(RAIZ, 'estoque', 'estoque.html'), path.join(PUBLICO, 'estoque.html'));
const ARQ_PDF = path.join(tmp, 'certificado.pdf');
fs.writeFileSync(ARQ_PDF, Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'));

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
/* abre o DECONTO e espera as horas do Controle chegarem */
async function abrirComControle(ctx, rota) {
  const p = await abrir(ctx, rota);
  await p.waitForFunction(() => OPER.ok === true, null, { timeout: 10000 });
  return p;
}
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
const gravar = (ctx, sis, col, obj) => pedir(ctx, 'PUT', `/${sis}/api/dados/${col}/${obj.id}`, obj);
async function dados(ctx) { return pedir(ctx, 'GET', '/frota/api/dados'); }
/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const semEspaco = s => String(s).replace(/\s+/g, ' ');
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.includes(x); }, trecho, { timeout: 15000 });
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout });
const situacoes = (p, camId) => p.evaluate(id => { const c = cam(id); return Object.fromEntries(c.preventiva.map(i => [i.id, situacaoItem(c, i)])); }, camId);
const caminhao = (id, placa, extra) => Object.assign({ id, placa, tipo: 'Truck', situacao: 'rodando', categoria: '', criadoEm: '2026-11-01T10:00:00.000Z' }, extra);
const operacao = (id, caminhaoId, data, horas) => ({ id, caminhaoId, data, horimetroInicial: 1000, horimetroFinal: 1000 + horas, usouMunck: true, kmInicial: null, kmFinal: null });

// ---------- Preventiva: cálculo ----------
teste('preventiva: vale o que chega primeiro (km, data e horas)', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-pv1', 'PVA1A01', { kmInicial: 100000, preventiva: [
    { id: 'pv-a', nome: 'Revisão do munck', km: 10000, prazo: 12, unidade: 'meses', horas: 100, ultimaData: dia(-30), ultimaKm: 100000 },
    { id: 'pv-b', nome: 'Troca de óleo do motor', km: 4000, prazo: null, unidade: 'meses', horas: null, ultimaData: dia(-30), ultimaKm: 100000 },
    { id: 'pv-c', nome: 'Filtros', km: null, prazo: 20, unidade: 'dias', horas: null, ultimaData: dia(-30), ultimaKm: null },
  ] }));
  await gravar(ctx, 'frota', 'dias', { id: 'dia-pv1', data: dia(-1), caminhaoId: 'cam-pv1', motoristaId: '', kmInicial: 104000, kmFinal: 105000 });
  await gravar(ctx, 'operacao', 'km', operacao('op-pv1', 'cam-pv1', dia(-10), 95));
  await gravar(ctx, 'operacao', 'km', operacao('op-pv0', 'cam-pv1', dia(-40), 50)); // antes da última: não conta
  const p = await abrirComControle(ctx, '/frota/');
  const s = await situacoes(p, 'cam-pv1');
  assert.strictEqual(s['pv-a'].nivel, 'breve', 'A: 95 de 100 h');
  assert.strictEqual(s['pv-a'].partes[0].tipo, 'horas', 'A: as horas chegam primeiro');
  assert.deepStrictEqual(s['pv-a'].partes.map(x => x.tipo).sort(), ['data', 'horas', 'km']);
  assert.match(semEspaco(s['pv-a'].partes[0].txt), /faltam 5 h/);
  assert.strictEqual(s['pv-b'].nivel, 'vencida', 'B: 5.000 de 4.000 km');
  assert.match(semEspaco(s['pv-b'].partes[0].txt), /passou 1\.000 km/);
  assert.strictEqual(s['pv-c'].nivel, 'vencida', 'C: 30 de 20 dias');
  assert.strictEqual(s['pv-c'].partes[0].tipo, 'data');
  assert.match(semEspaco(s['pv-c'].partes[0].txt), /venceu há 10 dias/);
});

teste('preventiva: em breve a 90% do intervalo; sem última feita não vence', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-pv2', 'PVA1A02', { kmInicial: 59000, preventiva: [
    { id: 'pv-d', nome: 'Troca de óleo do motor', km: 10000, unidade: 'meses', ultimaData: dia(-5), ultimaKm: 50000 },
    { id: 'pv-e', nome: 'Filtros', km: 10000, unidade: 'meses', ultimaData: dia(-5), ultimaKm: 50100 },
    { id: 'pv-f', nome: 'Lubrificação', km: 10000, unidade: 'meses', ultimaData: '', ultimaKm: null },
  ] }));
  const p = await abrir(ctx, '/frota/');
  const s = await situacoes(p, 'cam-pv2');
  assert.strictEqual(s['pv-d'].nivel, 'breve', '9.000 de 10.000 km = 90%');
  assert.strictEqual(s['pv-e'].nivel, 'ok', '8.900 de 10.000 km');
  assert.match(semEspaco(s['pv-e'].partes[0].txt), /faltam 1\.100 km/);
  assert.strictEqual(s['pv-f'].nivel, 'sem');
  assert.strictEqual(s['pv-f'].txt, 'Informe a última vez');
});

teste('preventiva: sem o Controle sobram km e data', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-pv3', 'PVA1A03', { kmInicial: 105000, preventiva: [
    { id: 'pv-g', nome: 'Revisão do munck', km: 10000, prazo: 12, unidade: 'meses', horas: 100, ultimaData: dia(-30), ultimaKm: 100000 },
    { id: 'pv-h', nome: 'Cabo de aço', horas: 50, unidade: 'meses', ultimaData: dia(-30) },
  ] }));
  await gravar(ctx, 'operacao', 'km', operacao('op-pv3', 'cam-pv3', dia(-10), 95));
  await ctx.route('**/operacao/api/dados', r => r.fulfill({ status: 404, contentType: 'application/json', body: '{"erro":"Não encontrado."}' }));
  const p = await ctx.newPage();
  const resposta = p.waitForResponse(r => r.url().endsWith('/operacao/api/dados'));
  await p.goto(BASE + '/frota/');
  await resposta;
  await p.waitForTimeout(200);
  assert.strictEqual(await p.evaluate(() => OPER.ok), false);
  const s = await situacoes(p, 'cam-pv3');
  assert.deepStrictEqual(s['pv-g'].partes.map(x => x.tipo).sort(), ['data', 'km'], 'sem a parte das horas');
  assert.strictEqual(s['pv-g'].nivel, 'ok', '5.000 de 10.000 km e 1 de 12 meses');
  assert.strictEqual(s['pv-h'].nivel, 'sem', 'só de horas: sem como medir');
});

// ---------- Preventiva: aba e avisos ----------
teste('aba Preventiva: cadastra item, mostra a situação e avisa no Painel; editar o caminhão mantém o plano', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-pv4', 'PVB2B04', { kmInicial: 89500 }));
  const p = await abrir(ctx, '/frota/#preventiva');
  await p.selectOption('#pv-cam', 'cam-pv4');
  await p.fill('#pv-nome', 'Troca de óleo do motor');
  await p.fill('#pv-km', '10.000');
  await p.fill('#pv-ultima', dia(-10));
  await p.fill('#pv-ultima-km', '80.000');
  await p.click('#f-pv button[type="submit"]');
  await esperarToast(p, 'salvo');
  const c = (await dados(ctx)).caminhoes.find(x => x.id === 'cam-pv4');
  assert.strictEqual(c.preventiva.length, 1);
  assert.deepStrictEqual([c.preventiva[0].nome, c.preventiva[0].km, c.preventiva[0].ultimaData, c.preventiva[0].ultimaKm], ['Troca de óleo do motor', 10000, dia(-10), 80000]);
  await esperarTexto(p, '#t-pv-itens', 'Troca de óleo do motor');
  await esperarTexto(p, '#t-prev', 'faltam 500 km');
  assert.match(semEspaco(await p.textContent('#t-prev')), /PVB2B04.*Troca de óleo do motor.*Em breve/);
  // no Painel de avisos
  await p.evaluate(() => { location.hash = 'painel'; });
  await esperarTexto(p, '#alertas', 'Troca de óleo do motor do PVB2B04: faltam 500 km');
  // editar o caminhão na aba Frota não apaga o plano
  await p.evaluate(() => { location.hash = 'frota'; });
  await p.click('#t-cam [data-acao="editar"][data-alvo="caminhoes:cam-pv4"]');
  await p.fill('#cam-modelo', 'Atego 2426');
  await p.click('#f-cam button[type="submit"]');
  await esperarToast(p, 'salvo');
  const c2 = (await dados(ctx)).caminhoes.find(x => x.id === 'cam-pv4');
  assert.strictEqual(c2.modelo, 'Atego 2426');
  assert.strictEqual((c2.preventiva || []).length, 1, 'o plano continua no caminhão');
  // apagar o item pede confirmação
  await p.evaluate(() => { location.hash = 'preventiva'; });
  await p.selectOption('#pv-cam', 'cam-pv4');
  await p.click('#t-pv-itens [data-acao="pv-apagar"]');
  await p.click('#t-pv-itens [data-acao="pv-apagar-sim"]');
  await esperarToast(p, 'Apagado');
  assert.strictEqual(((await dados(ctx)).caminhoes.find(x => x.id === 'cam-pv4').preventiva || []).length, 0);
});

teste('aba Preventiva: copiar o plano para os do mesmo tipo junta pelo nome', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-pv5', 'PVC3C05', { tipo: 'Bitruck', kmInicial: 1000, preventiva: [
    { id: 'pv-o5', nome: 'Troca de óleo do motor', km: 10000, prazo: 6, unidade: 'meses', horas: null, ultimaData: dia(-1), ultimaKm: 1000 },
    { id: 'pv-f5', nome: 'Filtros', km: 20000, prazo: null, unidade: 'meses', horas: null, ultimaData: dia(-1), ultimaKm: 1000 },
  ] }));
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-pv6', 'PVC3C06', { tipo: 'Bitruck', kmInicial: 1000, preventiva: [
    { id: 'pv-x', nome: 'troca de óleo do motor ', km: 5000, prazo: null, unidade: 'meses', horas: null, ultimaData: dia(-3), ultimaKm: 900 },
  ] }));
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-pv7', 'PVC3C07', { tipo: 'Toco', kmInicial: 1000 }));
  const p = await abrir(ctx, '/frota/#preventiva');
  await p.selectOption('#pv-cam', 'cam-pv5');
  await esperarTexto(p, '#pv-copiar-box', 'Bitruck');
  await p.click('[data-acao="pv-copiar"]');
  await esperarToast(p, 'copiado');
  const cams = (await dados(ctx)).caminhoes;
  const seis = cams.find(x => x.id === 'cam-pv6').preventiva;
  assert.strictEqual(seis.length, 2);
  const oleo = seis.find(i => i.id === 'pv-x');
  assert.deepStrictEqual([oleo.km, oleo.prazo, oleo.ultimaData, oleo.ultimaKm], [10000, 6, dia(-3), 900], 'mesmo item: intervalos novos, a última dele');
  const filtros = seis.find(i => i.nome === 'Filtros');
  assert.ok(filtros && filtros.id !== 'pv-f5' && !filtros.ultimaData, 'item novo, sem a última do outro caminhão');
  assert.strictEqual((cams.find(x => x.id === 'cam-pv7').preventiva || []).length, 0, 'outro tipo não muda');
});

// ---------- Preventiva: a manutenção marca o item ----------
async function lancarManutencao(p, camId, itemId, km) {
  await p.evaluate(() => { location.hash = 'manutencao'; });
  await p.selectOption('#man-veic', 'caminhao:' + camId);
  await p.waitForSelector(`#man-plano input[value="${itemId}"]`);
  await p.check(`#man-plano input[value="${itemId}"]`);
  if (km) await p.fill('#man-km', km);
  await p.fill('#man-valor', '500');
  await p.click('#f-man button[type="submit"]');
  await esperarToast(p, 'Manutenção salva');
}
teste('manutenção com o item marcado zera o ciclo; corrigir tirando a marca volta o ciclo', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-pv8', 'PVD4D08', { kmInicial: 120000, preventiva: [
    { id: 'pv-m1', nome: 'Troca de óleo do motor', km: 10000, unidade: 'meses', ultimaData: dia(-60), ultimaKm: 105000 },
    { id: 'pv-m1b', nome: 'Filtros', km: 20000, unidade: 'meses', ultimaData: dia(-60), ultimaKm: 105000 },
  ] }));
  const p = await abrir(ctx, '/frota/');
  assert.strictEqual((await situacoes(p, 'cam-pv8'))['pv-m1'].nivel, 'vencida', 'antes: passou 5.000 km');
  await lancarManutencao(p, 'cam-pv8', 'pv-m1', '120.000');
  const man = (await dados(ctx)).manutencoes.find(m => m.veiculoId === 'cam-pv8');
  assert.deepStrictEqual(man.planoItens, ['pv-m1']);
  let s = await situacoes(p, 'cam-pv8');
  assert.strictEqual(s['pv-m1'].nivel, 'ok');
  assert.match(semEspaco(s['pv-m1'].partes[0].txt), /faltam 10\.000 km/);
  assert.strictEqual(s['pv-m1b'].nivel, 'ok', 'o item não marcado continua com a última dele (15.000 de 20.000)');
  assert.strictEqual(s['pv-m1b'].ultima.data, dia(-60));
  await p.evaluate(() => { location.hash = 'preventiva'; });
  await p.selectOption('#fp-cam', 'cam-pv8');
  await esperarTexto(p, '#t-prev', 'pela manutenção');
  // corrigir a manutenção tirando a marca
  await p.evaluate(() => { location.hash = 'manutencao'; });
  await p.click(`#t-man [data-acao="editar"][data-alvo="manutencoes:${man.id}"]`);
  assert.ok(await p.isChecked('#man-plano input[value="pv-m1"]'), 'a correção abre com o item marcado');
  await p.uncheck('#man-plano input[value="pv-m1"]');
  await p.click('#f-man button[type="submit"]');
  await esperarToast(p, 'Manutenção salva');
  assert.deepStrictEqual((await dados(ctx)).manutencoes.find(m => m.id === man.id).planoItens, []);
  s = await situacoes(p, 'cam-pv8');
  assert.strictEqual(s['pv-m1'].nivel, 'vencida', 'volta para a última anterior');
  assert.ok(!(await p.isChecked('#man-plano input[value="pv-m1"]')), 'o formulário limpo não fica marcado');
});

teste('manutenção marcada sem km recomeça no km do caminhão naquela data', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-pv9', 'PVD4D09', { kmInicial: 50000, preventiva: [
    { id: 'pv-m2', nome: 'Lubrificação e graxa', km: 10000, unidade: 'meses', ultimaData: dia(-100), ultimaKm: 45000 },
  ] }));
  await gravar(ctx, 'frota', 'dias', { id: 'dia-pv9', data: dia(-2), caminhaoId: 'cam-pv9', motoristaId: '', kmInicial: 59000, kmFinal: 60000 });
  const p = await abrir(ctx, '/frota/');
  assert.strictEqual((await situacoes(p, 'cam-pv9'))['pv-m2'].nivel, 'vencida');
  await lancarManutencao(p, 'cam-pv9', 'pv-m2', '');
  const s = (await situacoes(p, 'cam-pv9'))['pv-m2'];
  assert.strictEqual(s.nivel, 'ok');
  assert.match(semEspaco(s.partes[0].txt), /faltam 10\.000 km/, 'conta a partir dos 60.000 do caminhão');
});

// ---------- Vencimentos: cursos e laudos ----------
const tipoVisivel = (p, tipo) => p.evaluate(t => { const o = [...document.querySelector('#doc-tipo').options].find(x => x.value === t); return !!o && !o.hidden; }, tipo);
const doc = (id, veiculoTipo, veiculoId, tipo, vencimento) => ({ id, veiculoTipo, veiculoId, tipo, nomeOutro: '', numero: '', emissao: '', vencimento, valor: null, obs: '', arquivo: null, criadoEm: '2026-11-01T10:00:00.000Z' });
teste('curso do motorista com PDF avisa 30 dias antes e vencido; desligado não avisa', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'motoristas', { id: 'mot-cv1', nome: 'Ademir Teste', categoria: 'E', situacao: 'ativo' });
  await gravar(ctx, 'frota', 'motoristas', { id: 'mot-cv2', nome: 'Bruno Desligado', categoria: 'E', situacao: 'desligado' });
  await gravar(ctx, 'frota', 'documentos', doc('doc-cv2', 'motorista', 'mot-cv2', 'NR-35 (trabalho em altura)', dia(-5)));
  await gravar(ctx, 'frota', 'documentos', doc('doc-cv3', 'motorista', 'mot-cv1', 'MOPP (produtos perigosos)', dia(-3)));
  const p = await abrir(ctx, '/frota/#documentos');
  await p.selectOption('#doc-veic', 'motorista:mot-cv1');
  assert.strictEqual(await tipoVisivel(p, 'CRLV (licenciamento)'), false, 'motorista não tem CRLV');
  assert.strictEqual(await tipoVisivel(p, 'NR-11 (operador de munck)'), true);
  assert.strictEqual(await tipoVisivel(p, 'Outro'), true);
  await p.selectOption('#doc-tipo', 'NR-11 (operador de munck)');
  await p.fill('#doc-num', 'CERT-11');
  await p.fill('#doc-venc', dia(20));
  await p.setInputFiles('#doc-arquivo', ARQ_PDF);
  await p.click('#f-doc button[type="submit"]');
  await esperarToast(p, 'NR-11 (operador de munck) de Ademir Teste salvo');
  const d = (await dados(ctx)).documentos.find(x => x.veiculoId === 'mot-cv1' && x.tipo === 'NR-11 (operador de munck)');
  assert.ok(d, 'gravado');
  assert.strictEqual(d.veiculoTipo, 'motorista');
  assert.strictEqual(d.arquivo && d.arquivo.onde, 'servidor', 'PDF no servidor');
  await esperarTexto(p, '#t-venc', 'Vence em 20 dias');
  const venc = semEspaco(await p.textContent('#t-venc'));
  assert.match(venc, /Ademir Teste.*NR-11 \(operador de munck\).*CERT-11/);
  assert.match(venc, /Ver PDF/);
  assert.doesNotMatch(venc, /Bruno Desligado/);
  assert.doesNotMatch(await p.textContent('#docs-grupos'), /NR-11/, 'curso não aparece nos documentos por veículo');
  await p.selectOption('#fv-quem', 'veiculo');
  await p.waitForFunction(() => !document.querySelector('#t-venc').textContent.includes('Ademir'));
  // Painel de avisos
  await p.evaluate(() => { location.hash = 'painel'; });
  await esperarTexto(p, '#alertas', 'NR-11 (operador de munck) de Ademir Teste vence em 20 dias');
  const al = semEspaco(await p.textContent('#alertas'));
  assert.match(al, /MOPP \(produtos perigosos\) de Ademir Teste venceu em/);
  assert.doesNotMatch(al, /Bruno Desligado/);
  // renovar abre o formulário do mesmo motorista e do mesmo curso
  await p.evaluate(() => { location.hash = 'documentos'; });
  await p.selectOption('#fv-quem', 'motorista');
  await p.click('#t-venc [data-acao="renovar-doc"][data-alvo="documentos:doc-cv3"]');
  assert.deepStrictEqual(await p.evaluate(() => [document.querySelector('#doc-veic').value, document.querySelector('#doc-tipo').value]), ['motorista:mot-cv1', 'MOPP (produtos perigosos)']);
  // Excel de tudo com o curso
  const xlsx = await p.evaluate(async () => { const z = planilhaTudo(); const b = z instanceof Blob ? new Uint8Array(await z.arrayBuffer()) : z; return new TextDecoder().decode(b); });
  assert.match(xlsx, /Ademir Teste/);
  assert.match(xlsx, />Motorista</);
});

teste('laudo do munck do caminhão com PDF e aviso de vencido', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-lm1', 'LMA5E01'));
  const p = await abrir(ctx, '/frota/#documentos');
  await p.selectOption('#doc-veic', 'caminhao:cam-lm1');
  assert.strictEqual(await tipoVisivel(p, 'NR-11 (operador de munck)'), false, 'curso não é do caminhão');
  await p.selectOption('#doc-tipo', 'Laudo do munck/guindauto (ART)');
  assert.strictEqual((await p.textContent('#doc-num-rot')).trim(), 'Número da ART');
  await p.fill('#doc-num', 'ART-777');
  await p.fill('#doc-venc', dia(-1));
  await p.setInputFiles('#doc-arquivo', ARQ_PDF);
  await p.click('#f-doc button[type="submit"]');
  await esperarToast(p, 'salvo');
  const d = (await dados(ctx)).documentos.find(x => x.veiculoId === 'cam-lm1');
  assert.strictEqual(d.tipo, 'Laudo do munck/guindauto (ART)');
  assert.strictEqual(d.arquivo && d.arquivo.onde, 'servidor');
  await esperarTexto(p, '#docs-grupos', 'Laudo do munck/guindauto (ART)');
  await esperarTexto(p, '#t-venc', 'Venceu há 1 dia');
  assert.match(semEspaco(await p.textContent('#t-venc')), /LMA5E01.*Laudo do munck\/guindauto \(ART\).*ART-777/);
  await p.evaluate(() => { location.hash = 'painel'; });
  await esperarTexto(p, '#alertas', 'Laudo do munck/guindauto (ART) do LMA5E01 venceu');
});

// ---------- Consumo ----------
let nAb = 0;
const abastecer = (ctx, camId, data, km, litros, cheio = true) => gravar(ctx, 'frota', 'abastecimentos', { id: 'ab-cs-' + (++nAb), data, caminhaoId: camId, motoristaId: '', km, combustivel: 'Diesel S10', litros, valor: litros * 6, posto: 'Posto', tanqueCheio: cheio });
/* um tanque cheio de base e depois um ciclo de 1.000 km para cada litragem, a cada 10 dias até hoje − 2 */
async function ciclos(ctx, camId, litros) {
  let km = 20000, d = -2 - 10 * litros.length;
  await abastecer(ctx, camId, dia(d), km, 300);
  for (const l of litros) { d += 10; km += 1000; await abastecer(ctx, camId, dia(d), km, l); }
}
const consumo = (p, camId) => p.evaluate(id => { const r = consumoCam(id); return { n: r.ciclos.length, kml: r.ultimo && r.ultimo.kml, media: r.media, nHist: r.nHist, pior: r.pior, alerta: r.alerta, lh: r.lh }; }, camId);
teste('consumo: km/l entre dois "completou o tanque" (o parcial do meio soma os litros)', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-cs1', 'CSA6F01'));
  await abastecer(ctx, 'cam-cs1', dia(-10), 10000, 280);
  await abastecer(ctx, 'cam-cs1', dia(-8), 10500, 100, false);
  await abastecer(ctx, 'cam-cs1', dia(-5), 11000, 300);
  const p = await abrir(ctx, '/frota/#abastecer');
  const r = await consumo(p, 'cam-cs1');
  assert.strictEqual(r.n, 1);
  assert.strictEqual(r.kml, 2.5, '1.000 km com 400 L');
  await esperarTexto(p, '#t-consumo', 'CSA6F01');
  assert.match(semEspaco(await p.textContent('#t-consumo')), /CSA6F01.*2,50 km\/l/);
});

teste('consumo: alerta com 20% pior e no mínimo 3 tanques; gráfico do caminhão', async () => {
  const ctx = await logado();
  for (const [id, placa] of [['cam-cs2', 'CSA6F02'], ['cam-cs3', 'CSA6F03'], ['cam-cs4', 'CSA6F04']]) await gravar(ctx, 'frota', 'caminhoes', caminhao(id, placa));
  await ciclos(ctx, 'cam-cs2', [400, 400, 400, 500]); // 2,50 três vezes e o último 2,00: 20% pior
  await ciclos(ctx, 'cam-cs3', [400, 400, 500]);      // só 2 tanques antes
  await ciclos(ctx, 'cam-cs4', [400, 400, 400, 488]); // 2,05: 18% pior
  const p = await abrir(ctx, '/frota/#abastecer');
  const dois = await consumo(p, 'cam-cs2');
  assert.deepStrictEqual([dois.kml, dois.media, dois.nHist, dois.alerta], [2, 2.5, 3, true]);
  assert.strictEqual((await consumo(p, 'cam-cs3')).alerta, false, 'menos de 3 tanques de histórico');
  const quatro = await consumo(p, 'cam-cs4');
  assert.strictEqual(quatro.alerta, false, '18% não chega a 20%');
  assert.ok(quatro.pior > 0.17 && quatro.pior < 0.19);
  await esperarTexto(p, '#t-consumo', 'CSA6F02');
  assert.match(semEspaco(await p.textContent('#t-consumo')), /CSA6F02.*2,00 km\/l.*2,50 km\/l.*20% pior/);
  await p.selectOption('#cons-cam', 'cam-cs2');
  await p.waitForFunction(() => document.querySelectorAll('#gr-consumo .ponto').length === 4);
  await p.evaluate(() => { location.hash = 'painel'; });
  await esperarTexto(p, '#alertas', 'Consumo do CSA6F02 no último tanque');
  const al = semEspaco(await p.textContent('#alertas'));
  assert.match(al, /CSA6F02.*2,00 km\/l, 20% pior que a média \(2,50 km\/l\)/);
  assert.doesNotMatch(al, /Consumo do CSA6F03|Consumo do CSA6F04/);
});

teste('consumo: L/h do munck com horas nos últimos 90 dias; sem o Controle não tem L/h', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-cs5', 'CSA6F05'));
  await abastecer(ctx, 'cam-cs5', dia(-120), 5000, 999);
  await abastecer(ctx, 'cam-cs5', dia(-20), 6000, 200);
  await abastecer(ctx, 'cam-cs5', dia(-10), 7000, 200);
  await gravar(ctx, 'operacao', 'km', operacao('op-cs1', 'cam-cs5', dia(-15), 12));
  await gravar(ctx, 'operacao', 'km', operacao('op-cs2', 'cam-cs5', dia(-5), 8));
  await gravar(ctx, 'operacao', 'km', operacao('op-cs0', 'cam-cs5', dia(-100), 50)); // fora dos 90 dias
  const p = await abrirComControle(ctx, '/frota/#abastecer');
  const r = await consumo(p, 'cam-cs5');
  assert.deepStrictEqual(r.lh, { litros: 400, horas: 20, lh: 20 });
  await esperarTexto(p, '#t-consumo', '20,0 L/h');
  const ctx2 = await logado();
  await ctx2.route('**/operacao/api/dados', x => x.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
  const q = await abrir(ctx2, '/frota/#abastecer');
  assert.strictEqual((await consumo(q, 'cam-cs5')).lh, null);
});

// ---------- Configurações ----------
teste('Configurações mudam os percentuais da preventiva e do consumo', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-cf1', 'CFG7G01', { kmInicial: 108500, preventiva: [
    { id: 'pv-cf', nome: 'Troca de óleo do motor', km: 10000, unidade: 'meses', ultimaData: dia(-5), ultimaKm: 100000 },
  ] }));
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-cf2', 'CFG7G02'));
  await ciclos(ctx, 'cam-cf2', [400, 400, 400, 470]); // último 15% pior
  const p = await abrir(ctx, '/frota/#frota');
  assert.strictEqual((await situacoes(p, 'cam-cf1'))['pv-cf'].nivel, 'ok', '85% com o padrão de 90%');
  assert.strictEqual((await consumo(p, 'cam-cf2')).alerta, false, '15% com o padrão de 20%');
  assert.strictEqual(await p.inputValue('#cfg-breve'), '90');
  assert.strictEqual(await p.inputValue('#cfg-desvio'), '20');
  const salvar = async (breve, desvio) => {
    await p.fill('#cfg-breve', breve);
    await p.fill('#cfg-desvio', desvio);
    await p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
    await p.click('#f-config button[type="submit"]');
  };
  await salvar('80', '10');
  await esperarToast(p, 'Configurações salvas');
  const cfg = (await dados(ctx)).config.find(x => x.id === 'percentuais');
  assert.deepStrictEqual([cfg.breve, cfg.desvio], [80, 10]);
  assert.strictEqual((await situacoes(p, 'cam-cf1'))['pv-cf'].nivel, 'breve', '85% com 80%');
  assert.strictEqual((await consumo(p, 'cam-cf2')).alerta, true, '15% com 10%');
  for (const [b, d] of [['0', '10'], ['150', '10'], ['80', '0']]) {
    await salvar(b, d);
    await esperarToast(p, 'Escreva de 1 a');
  }
  const cfg2 = (await dados(ctx)).config.find(x => x.id === 'percentuais');
  assert.deepStrictEqual([cfg2.breve, cfg2.desvio], [80, 10], 'valor errado não grava');
  await gravar(ctx, 'frota', 'config', { id: 'percentuais', breve: 90, desvio: 20 });
});

// ---------- celular ----------
teste('celular 390px: Preventiva, Manutenção, Abastecer, Documentos, Frota e Painel sem rolagem para o lado', async () => {
  const ctx = await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const p = await abrir(ctx, '/frota/');
  const larguras = {};
  for (const aba of ['preventiva', 'manutencao', 'abastecer', 'documentos', 'frota', 'painel']) {
    await p.evaluate(x => { location.hash = x; }, aba);
    await p.waitForFunction(x => { const v = document.querySelector('#v-' + x); return !!v && !v.hidden; }, aba);
    if (aba === 'manutencao') { await p.selectOption('#man-veic', 'caminhao:cam-pv8'); await p.waitForSelector('#man-plano input'); }
    if (aba === 'abastecer') { await p.selectOption('#cons-cam', 'cam-cs2'); await p.waitForSelector('#gr-consumo svg'); }
    await p.waitForTimeout(300);
    larguras[aba] = await p.evaluate(() => document.documentElement.scrollWidth);
  }
  assert.deepStrictEqual(Object.entries(larguras).filter(([, w]) => w > 390), [], 'larguras: ' + JSON.stringify(larguras));
});

// ---------- revisão final ----------
teste('revisão: apagar em "Documentos por veículo" pergunta só lá; na lista Vencimentos pergunta só nela', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-rv1', 'RVA8H01'));
  await gravar(ctx, 'frota', 'documentos', doc('doc-rv1', 'caminhao', 'cam-rv1', 'CRLV (licenciamento)', dia(100)));
  const p = await abrir(ctx, '/frota/#documentos');
  await esperarTexto(p, '#t-venc', 'RVA8H01');
  await p.click('#docs-grupos [data-acao="apagar"][data-alvo="documentos:doc-rv1"]');
  await p.waitForSelector('#docs-grupos [data-acao="apagar-sim"]');
  assert.strictEqual(await p.locator('#t-venc [data-acao="apagar-sim"], #t-venc [data-acao="venc-apagar-sim"]').count(), 0, 'Vencimentos não pergunta');
  await p.click('#docs-grupos [data-acao="apagar-nao"]');
  await p.click('#t-venc [data-acao="venc-apagar"][data-item="doc-rv1"]');
  assert.strictEqual(await p.locator('#docs-grupos [data-acao="apagar-sim"]').count(), 0, 'Documentos por veículo não pergunta');
  await p.click('#t-venc [data-acao="venc-apagar-sim"][data-item="doc-rv1"]');
  await esperarToast(p, 'Apagado');
  assert.ok(!(await dados(ctx)).documentos.some(x => x.id === 'doc-rv1'));
});

teste('revisão: curso salvo sem validade aparece em Vencimentos como "Não vence"', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'motoristas', { id: 'mot-rv2', nome: 'Celso Sem Validade', categoria: 'E', situacao: 'ativo' });
  await gravar(ctx, 'frota', 'documentos', doc('doc-rv2', 'motorista', 'mot-rv2', 'Direção defensiva', ''));
  const p = await abrir(ctx, '/frota/#documentos');
  await esperarTexto(p, '#t-venc', 'Celso Sem Validade');
  assert.match(semEspaco(await p.textContent('#t-venc')), /Celso Sem Validade.*Direção defensiva.*Não vence/);
});

teste('revisão: tipos do outro dono ficam desabilitados (o iPhone mostra opção escondida)', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/frota/#documentos');
  await p.selectOption('#doc-veic', 'motorista:mot-cv1');
  const estado = t => p.evaluate(x => { const o = [...document.querySelector('#doc-tipo').options].find(y => y.value === x); return o.disabled; }, t);
  assert.strictEqual(await estado('CRLV (licenciamento)'), true);
  assert.strictEqual(await estado('NR-11 (operador de munck)'), false);
  await p.selectOption('#doc-veic', 'caminhao:cam-lm1');
  assert.strictEqual(await estado('NR-11 (operador de munck)'), true);
  assert.strictEqual(await estado('Outro'), false);
});
