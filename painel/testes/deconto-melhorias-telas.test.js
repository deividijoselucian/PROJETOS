'use strict';
/* Testes de tela das melhorias do DECONTO: vencimentos de cursos e laudos, consumo km/l e L/h com
   alerta, Configurações e as abas Preventiva, Acessórios e Km do dia que saíram (Playwright).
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
const caminhao = (id, placa, extra) => Object.assign({ id, placa, tipo: 'Truck', situacao: 'rodando', categoria: '', criadoEm: '2026-11-01T10:00:00.000Z' }, extra);
const operacao = (id, caminhaoId, data, horas) => ({ id, caminhaoId, data, horimetroInicial: 1000, horimetroFinal: 1000 + horas, usouMunck: true, kmInicial: null, kmFinal: null });

// ---------- Vencimentos: cursos e laudos ----------
const tipoVisivel = (p, tipo) => p.evaluate(t => { const o = [...document.querySelector('#doc-tipo').options].find(x => x.value === t); return !!o && !o.hidden; }, tipo);
const doc = (id, veiculoTipo, veiculoId, tipo, vencimento) => ({ id, veiculoTipo, veiculoId, tipo, nomeOutro: '', numero: '', emissao: '', vencimento, valor: null, obs: '', arquivo: null, criadoEm: '2026-11-01T10:00:00.000Z' });
teste('curso do motorista com PDF avisa 30 dias antes e vencido; desligado não avisa', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-cv1', 'CVA1A01')); // sem caminhão o Painel mostra só "Comece pela frota"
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
teste('Configurações (aba Frota) mudam o percentual do consumo; o "em breve" da preventiva antiga fica guardado', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'config', { id: 'percentuais', breve: 85, desvio: 20 });
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-cf2', 'CFG7G02'));
  await ciclos(ctx, 'cam-cf2', [400, 400, 400, 470]); // último 15% pior
  const p = await abrir(ctx, '/frota/#frota');
  assert.strictEqual((await consumo(p, 'cam-cf2')).alerta, false, '15% com o padrão de 20%');
  await p.waitForFunction(() => document.querySelector('#cfg-desvio').value === '20');
  assert.strictEqual(await p.locator('#cfg-breve').count(), 0, 'sem o campo da preventiva');
  const salvar = async desvio => {
    await p.fill('#cfg-desvio', desvio);
    await p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
    await p.click('#f-config button[type="submit"]');
  };
  await salvar('10');
  await esperarToast(p, 'Configurações salvas');
  const cfg = (await dados(ctx)).config.find(x => x.id === 'percentuais');
  assert.deepStrictEqual([cfg.breve, cfg.desvio], [85, 10]);
  assert.strictEqual((await consumo(p, 'cam-cf2')).alerta, true, '15% com 10%');
  for (const d of ['0', '95']) {
    await salvar(d);
    await esperarToast(p, 'Escreva de 1 a');
  }
  const cfg2 = (await dados(ctx)).config.find(x => x.id === 'percentuais');
  assert.deepStrictEqual([cfg2.breve, cfg2.desvio], [85, 10], 'valor errado não grava');
  await gravar(ctx, 'frota', 'config', { id: 'percentuais', breve: 90, desvio: 20 });
});

// ---------- a aba Preventiva saiu ----------
teste('sem a aba Preventiva: sem campos de próxima nem avisos; o antigo fica guardado; vencimentos, consumo e Configurações continuam', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-prev1', 'PRV1A01', { kmInicial: 105000, preventiva: [
    { id: 'pv-old', nome: 'Troca de óleo do motor', km: 10000, unidade: 'meses', ultimaData: dia(-60), ultimaKm: 105000 },
  ] }));
  await gravar(ctx, 'frota', 'dias', { id: 'dia-prev1', data: dia(-5), caminhaoId: 'cam-prev1', motoristaId: '', kmInicial: 120000, kmFinal: 121000 });
  await gravar(ctx, 'frota', 'manutencoes', { id: 'man-prev1', data: dia(-30), veiculoTipo: 'caminhao', veiculoId: 'cam-prev1', tipo: 'Troca de óleo e filtros', descricao: 'Óleo e filtros', oficina: 'Oficina Exemplo', km: 110000, servico: 500, pecas: [], valor: 500, proximaKm: 115000, proximaData: dia(-1), planoItens: ['pv-old'], criadoEm: '2026-11-01T10:00:00.000Z' });
  await gravar(ctx, 'frota', 'motoristas', { id: 'mot-prev1', nome: 'Motorista Teste Prev', categoria: 'E', situacao: 'ativo', validadeCnh: dia(40), validadeToxicologico: dia(-1) });
  const p = await abrir(ctx, '/frota/#preventiva');
  assert.strictEqual(await p.locator('[data-aba="preventiva"], #v-preventiva').count(), 0, 'sem a aba e a seção');
  assert.ok(await p.isVisible('#v-painel'), '#preventiva cai no Painel');
  // o motorista avisa, mas nada da preventiva nem da próxima manutenção
  await esperarTexto(p, '#alertas', 'Motorista Teste Prev');
  assert.doesNotMatch(semEspaco(await p.textContent('#alertas')), /Troca de óleo/);
  // Manutenção sem "Próxima" nem itens do plano; corrigir a antiga não apaga o que ela tinha
  await p.click('.aba[data-aba="manutencao"]');
  assert.strictEqual(await p.locator('#man-pkm, #man-pdata, #man-plano, #t-proximas').count(), 0);
  await p.selectOption('#fm-mes', 'todos');
  await p.click('#t-man [data-acao="editar"][data-alvo="manutencoes:man-prev1"]');
  await p.fill('#man-desc', 'Óleo, filtros e graxa');
  await p.click('#f-man button[type="submit"]');
  await esperarToast(p, 'Manutenção salva');
  const d = await dados(ctx);
  const m = d.manutencoes.find(x => x.id === 'man-prev1');
  assert.deepStrictEqual([m.descricao, m.proximaKm, m.proximaData, m.planoItens], ['Óleo, filtros e graxa', 115000, dia(-1), ['pv-old']]);
  assert.strictEqual(d.caminhoes.find(x => x.id === 'cam-prev1').preventiva.length, 1, 'o plano fica no caminhão');
  // vencimentos (Documentos), consumo (Abastecer) e Configurações (Frota) no lugar deles
  await p.click('.aba[data-aba="documentos"]');
  await esperarTexto(p, '#v-documentos #t-venc', 'Motorista Teste Prev');
  await p.click('.aba[data-aba="abastecer"]');
  await esperarTexto(p, '#v-abastecer #consumo-hint', 'pior que a média');
  assert.ok(await p.isVisible('#t-consumo'));
  await p.click('.aba[data-aba="frota"]');
  await p.waitForFunction(() => { const c = [...document.querySelectorAll('#v-frota #f-config input')]; return c.length > 0 && c.every(i => i.value !== ''); });
});

// ---------- a aba Acessórios saiu ----------
teste('sem a aba Acessórios: #acessorios cai no Painel, sem aviso nem aba no Excel; o acessório fica guardado e vai na cópia', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'acessorios', { id: 'ac-saiu', tipo: 'Cinta', identificacao: 'CT-SAIU-01', caminhaoId: '', validade: dia(-1), periodicidade: 90, situacao: 'uso', inspecoes: [], criadoEm: '2026-11-01T10:00:00.000Z' });
  await gravar(ctx, 'frota', 'motoristas', { id: 'mot-acs1', nome: 'Motorista Teste Acs', categoria: 'E', situacao: 'ativo', validadeCnh: dia(-1) });
  const p = await abrir(ctx, '/frota/#acessorios');
  assert.strictEqual(await p.locator('[data-aba="acessorios"], #v-acessorios').count(), 0, 'sem a aba e a seção');
  assert.ok(await p.isVisible('#v-painel'), '#acessorios cai no Painel');
  await esperarTexto(p, '#alertas', 'Motorista Teste Acs');
  assert.doesNotMatch(semEspaco(await p.textContent('#alertas')), /CT-SAIU-01/);
  const xlsx = await p.evaluate(async () => new TextDecoder().decode(new Uint8Array(await planilhaTudo().arrayBuffer())));
  assert.ok(xlsx.includes('name="Motoristas"') && !xlsx.includes('name="Acessórios"'), 'Baixar tudo sem a aba Acessórios');
  assert.ok(await p.evaluate(() => COLS.includes('acessorios')), 'a cópia leva os acessórios');
  assert.strictEqual((await dados(ctx)).acessorios.find(x => x.id === 'ac-saiu').identificacao, 'CT-SAIU-01');
});

// ---------- a aba Km do dia saiu ----------
teste('sem a aba Km do dia: #dia cai no Painel; o dia gravado pela API fica guardado e conta no km do Painel', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-kmd', 'KMD1A01'));
  await gravar(ctx, 'frota', 'dias', { id: 'dia-kmd', data: dia(0), caminhaoId: 'cam-kmd', motoristaId: '', semirreboqueId: '', kmInicial: 1000, kmFinal: 1250, cliente: 'Cliente Exemplo', valor: 900 });
  const p = await abrir(ctx, '/frota/#dia');
  assert.strictEqual(await p.locator('[data-aba="dia"], #v-dia, #f-dia').count(), 0, 'sem a aba, a seção e o formulário');
  assert.ok(await p.isVisible('#v-painel'), '#dia cai no Painel');
  const linha = '#t-painel tr:has([data-acao="ver-extrato"][data-cam="cam-kmd"])';
  await p.waitForSelector(linha);
  assert.match(semEspaco(await p.textContent(linha)), /250 km/, 'o km do dia antigo conta no Painel');
  assert.ok(await p.evaluate(() => COLS.includes('dias')), 'a cópia leva os dias');
  const d = (await dados(ctx)).dias.find(x => x.id === 'dia-kmd');
  assert.deepStrictEqual([d.kmInicial, d.kmFinal, d.valor], [1000, 1250, 900]);
});

// ---------- celular ----------
teste('celular 390px: Manutenção, Abastecer, Documentos, Frota e Painel sem rolagem para o lado', async () => {
  const ctx = await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const p = await abrir(ctx, '/frota/');
  const larguras = {};
  for (const aba of ['manutencao', 'abastecer', 'documentos', 'frota', 'painel']) {
    await p.evaluate(x => { location.hash = x; }, aba);
    await p.waitForFunction(x => { const v = document.querySelector('#v-' + x); return !!v && !v.hidden; }, aba);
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
