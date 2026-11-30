'use strict';
/* Testes de tela do checklist antes da operação (Playwright): o motorista no app do ponto e o
   DECONTO com as pendências, o histórico, os modelos e os avisos.
   Rodar: node --test painel/testes/checklist-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test pode rodar este arquivo junto do telas.test.js: quatro portas depois da dele
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 4;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-checklist-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));
fs.copyFileSync(path.join(RAIZ, 'rh', 'rh.html'), path.join(PUBLICO, 'rh.html'));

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
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 } }, opc));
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
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota + ': ' + (await r.text()));
  return r.json();
}
const dados = async (ctx, sis) => pedir(ctx, 'GET', `/${sis}/api/dados`);
const larguraDaPagina = p => p.evaluate(() => document.documentElement.scrollWidth);
const CELULAR = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const LOCAL = { latitude: -26.8766, longitude: -52.4036, accuracy: 15 };
const hojeLocal = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

let ultimoCpf = 50000000000;
/* funcionário do RH pronto no app do ponto (senha já trocada): o cookie do ponto */
async function celularPronto(adm, fid, nome) {
  const cpf = String(++ultimoCpf);
  await pedir(adm, 'PUT', '/rh/api/dados/funcionarios/' + fid, { nome, cpf, cargo: 'Motorista', jornadaMin: 528, situacao: 'ativo' });
  const { senha } = await pedir(adm, 'POST', '/rh/api/senha/' + fid, {});
  const r = await fetch(BASE + '/ponto/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cpf, senha }) });
  const ck = r.headers.get('set-cookie').split(';')[0];
  assert.strictEqual((await fetch(BASE + '/ponto/senha', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: ck }, body: JSON.stringify({ nova: 'senhaNova1' }) })).status, 200);
  return ck;
}
/* o celular do motorista: logado no app, com local e a câmera falsa ao vivo (um canvas que muda de cor) */
async function celular(ck, camera = cameraFalsa) {
  const ctx = await contexto(CELULAR);
  await ctx.addCookies([{ name: 'ponto', value: ck.slice('ponto='.length), domain: '127.0.0.1', path: '/ponto' }]);
  await ctx.grantPermissions(['geolocation'], { origin: BASE });
  await ctx.setGeolocation(LOCAL);
  await ctx.addInitScript(() => { try { localStorage.setItem('ponto-aviso-lido', '1'); } catch (e) { /* about:blank */ } });
  await ctx.addInitScript(camera);
  return ctx;
}
function cameraFalsa() {
  if (!navigator.mediaDevices) return; // about:blank
  navigator.mediaDevices.getUserMedia = async pedido => {
    window.pedidoCamera = pedido;
    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = 1280; c.height = 720;
    let n = 0;
    const desenhar = () => { g.fillStyle = n++ % 2 ? '#a62' : '#62a'; g.fillRect(0, 0, c.width, c.height); };
    desenhar();
    setInterval(desenhar, 100);
    return c.captureStream(10);
  };
}
/* o checklist pela API, como o app manda: tudo OK menos os itens em nok (com foto e comentário) */
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(200, 7), Buffer.from([0xFF, 0xD9])]);
let seqCk = 0;
async function checklistPelaAPI(adm, ck, camId, nok = [], modelos = ['caminhao'], foto = JPEG.toString('base64')) {
  const cfg = (await dados(adm, 'frota')).config.find(x => x.id === 'checklist');
  const itens = cfg.modelos.filter(m => modelos.includes(m.id)).flatMap(m => m.itens.map(i => ({ modelo: m.id, id: i.id, resp: nok.includes(i.id) ? 'nok' : 'ok', comentario: nok.includes(i.id) ? 'Problema: ' + i.texto : '', foto: nok.includes(i.id) ? foto : undefined })));
  const r = await fetch(BASE + '/ponto/checklist', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: ck }, body: JSON.stringify({ id: 'ck-tela' + String(++seqCk).padStart(6, '0'), caminhaoId: camId, km: 200000, horimetro: modelos.includes('munck') ? 300 : undefined, lat: -26.8, lon: -52.4, precisao: 10, itens }) });
  const txt = await r.text();
  assert.strictEqual(r.status, 200, txt);
  return JSON.parse(txt);
}
let preparado = null;
async function preparar() {
  if (preparado) return preparado;
  const adm = await logado();
  await pedir(adm, 'PUT', '/frota/api/dados/caminhoes/c-tr', { placa: 'TRK1A11', apelido: 'Truck', situacao: 'rodando', criadoEm: new Date().toISOString() });
  await pedir(adm, 'PUT', '/frota/api/dados/caminhoes/c-mk', { placa: 'MCK2B22', apelido: 'Munck 2', situacao: 'rodando', criadoEm: new Date().toISOString() });
  await pedir(adm, 'PUT', '/operacao/api/dados/caminhoes/op-mk', { placa: 'MCK2B22', apelido: 'Munck 2', situacao: 'ativo' });
  preparado = { ck: await celularPronto(adm, 'f-bia', 'Bia do Checklist') };
  return preparado;
}
// marca todos os itens como OK (pelo próprio rádio, como o toque)
const tudoOk = p => p.evaluate(() => document.querySelectorAll('.ck-item input[value="ok"]').forEach(i => i.click()));
const esperarCamera = p => p.waitForFunction(() => { const v = document.querySelector('#video'); return !!v && v.videoWidth > 0 && !document.querySelector('#tirar').disabled; }, null, { timeout: 15000 });

// ---------- o motorista no app do ponto ----------
teste('motorista no celular (390 px): do app do ponto faz o checklist do munck; Não OK sem foto não vai; com a foto da câmera de trás e o comentário, envia', async () => {
  const { ck } = await preparar();
  const adm = await logado();
  const ctx = await celular(ck);
  const p = await abrir(ctx, '/ponto/');
  await p.click('#ir-checklist');
  await p.waitForURL(BASE + '/ponto/checklist');
  assert.ok(!(await p.isVisible('#ck-resto')), 'sem caminhão escolhido, não há itens');
  await p.selectOption('#ck-cam', 'c-mk');
  await p.waitForSelector('.ck-item[data-k="munck:cabo"]');
  assert.ok(await p.isVisible('#ck-hor-box'), 'munck pede o horímetro');
  assert.ok(await p.locator('.ck-item[data-k="caminhao:pneus"]').count() === 1, 'e tem os itens do caminhão');
  await tudoOk(p);
  await p.click('.ck-item[data-k="munck:cabo"] label.r-nok');
  assert.ok(await p.isVisible('.ck-item[data-k="munck:cabo"] .ck-com'), 'Não OK abre o comentário e a foto');
  await p.fill('#ck-km', '154.321');
  await p.fill('#ck-hor', '1520,5');
  await p.fill('.ck-item[data-k="munck:cabo"] .ck-com', 'Cabo desfiado perto do gancho');
  await p.click('#ck-enviar');
  await p.waitForFunction(() => /foto/.test(document.querySelector('#msg').textContent));
  assert.strictEqual((await dados(adm, 'frota')).checklists.length, 0, 'sem a foto nada foi enviado');
  assert.ok(await larguraDaPagina(p) <= 390, 'sem rolagem para o lado');
  assert.strictEqual(await p.locator('input[type="file"]').count(), 0, 'sem foto da galeria');
  // a câmera de trás, ao vivo, abre no item
  await p.click('.ck-item[data-k="munck:cabo"] .ck-foto');
  await esperarCamera(p);
  assert.strictEqual(await p.evaluate(() => window.pedidoCamera.video.facingMode), 'environment');
  assert.ok(await p.evaluate(() => !!document.querySelector('.ck-item[data-k="munck:cabo"] #camera')), 'a câmera aparece no próprio item');
  await p.click('#tirar');
  await p.waitForSelector('.ck-item[data-k="munck:cabo"] .ck-mini:not([hidden])');
  assert.ok(!(await p.isVisible('#camera')), 'a câmera fecha depois da foto');
  await p.click('#ck-enviar');
  await p.waitForSelector('#comprovante:not([hidden])', { timeout: 30000 });
  assert.match(await p.textContent('#comp-tipo'), /Checklist enviado/);
  assert.match(await p.textContent('#comp-det'), /MCK2B22/);
  assert.ok(await larguraDaPagina(p) <= 390, 'comprovante sem rolagem para o lado');
  const d = await dados(adm, 'frota');
  assert.strictEqual(d.checklists.length, 1);
  const c = d.checklists[0];
  assert.deepStrictEqual([c.caminhaoId, c.motorista, c.km, c.horimetro, c.lat, c.lon, c.precisao], ['c-mk', 'Bia do Checklist', 154321, 1520.5, LOCAL.latitude, LOCAL.longitude, 15]);
  const cabo = c.itens.find(i => i.id === 'cabo');
  assert.deepStrictEqual([cabo.resp, cabo.comentario], ['nok', 'Cabo desfiado perto do gancho']);
  assert.ok(c.itens.filter(i => i.id !== 'cabo').every(i => i.resp === 'ok'));
  assert.strictEqual(d.pendencias.length, 1);
  // a foto da câmera (1280×720) chegou reduzida a 1024 px, em JPEG
  const pa = await abrir(adm, '/');
  const tam = await pa.evaluate(async id => { const r = await fetch('/frota/api/arquivos/' + id); const b = await createImageBitmap(await r.blob()); return { tipo: r.headers.get('content-type'), w: b.width, h: b.height }; }, cabo.foto.id);
  assert.deepStrictEqual(tam, { tipo: 'image/jpeg', w: 1024, h: 576 });
});

teste('motorista no celular: sem permissão da câmera, o item Não OK explica como liberar', async () => {
  const { ck } = await preparar();
  const ctx = await celular(ck, () => { if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('negado', 'NotAllowedError')); });
  const p = await abrir(ctx, '/ponto/checklist');
  await p.selectOption('#ck-cam', 'c-tr');
  await p.waitForSelector('.ck-item[data-k="caminhao:freios"]');
  assert.ok(!(await p.isVisible('#ck-hor-box')), 'caminhão sem munck não pede horímetro');
  await p.click('.ck-item[data-k="caminhao:freios"] label.r-nok');
  await p.click('.ck-item[data-k="caminhao:freios"] .ck-foto');
  await p.waitForFunction(() => /câmera/i.test(document.querySelector('.ck-item[data-k="caminhao:freios"] .ck-msg').textContent));
  const m = await p.textContent('.ck-item[data-k="caminhao:freios"] .ck-msg');
  assert.match(m, /Android/);
  assert.match(m, /iPhone/);
  assert.ok(!(await p.isVisible('#tirar')));
});

teste('motorista no celular: trocar de caminhão com a câmera aberta fecha a câmera, e ela abre de novo no outro', async () => {
  const { ck } = await preparar();
  const p = await abrir(await celular(ck), '/ponto/checklist');
  await p.selectOption('#ck-cam', 'c-tr');
  const idAntes = await p.evaluate(() => ID);
  await p.click('.ck-item[data-k="caminhao:luzes"] label.r-nok');
  await p.click('.ck-item[data-k="caminhao:luzes"] .ck-foto');
  await esperarCamera(p);
  await p.selectOption('#ck-cam', 'c-mk');
  // o envio de outro caminhão é outro checklist: não pode cair no "já recebido" do primeiro
  assert.notStrictEqual(await p.evaluate(() => ID), idAntes);
  await p.waitForSelector('.ck-item[data-k="munck:cabo"]');
  assert.ok(await p.evaluate(() => !!document.getElementById('camera') && document.getElementById('camera').hidden), 'a câmera continua na página, fechada');
  assert.strictEqual(await p.evaluate(() => document.getElementById('video').srcObject), null, 'e desligada');
  await p.click('.ck-item[data-k="munck:gancho"] label.r-nok');
  await p.click('.ck-item[data-k="munck:gancho"] .ck-foto');
  await esperarCamera(p);
  await p.click('#tirar');
  await p.waitForSelector('.ck-item[data-k="munck:gancho"] .ck-mini:not([hidden])');
});

// ---------- o DECONTO: pendências, histórico e avisos ----------
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.includes(x); }, [sel, trecho], { timeout });
const semTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && !el.textContent.includes(x); }, [sel, trecho], { timeout });
const irPara = async (p, aba) => { await p.evaluate(x => { location.hash = x; }, aba); await p.waitForFunction(x => { const v = document.querySelector('#v-' + x); return !!v && !v.hidden; }, aba); };
// JPEG de verdade (a miniatura precisa abrir), feito pelo navegador
const jpegReal = p => p.evaluate(() => { const c = document.createElement('canvas'); c.width = 320; c.height = 240; const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, 320, 240); return c.toDataURL('image/jpeg', 0.8).split(',')[1]; });

teste('DECONTO: a pendência do checklist aparece na aba Checklist e no Painel; fecha com "resolvido" ou com a manutenção ligada, e apagar a manutenção reabre', async () => {
  const { ck } = await preparar();
  const adm = await logado();
  const p = await abrir(adm, '/frota/#checklist');
  await esperarServidor(p);
  const enviado = await checklistPelaAPI(adm, ck, 'c-tr', ['freios', 'luzes'], ['caminhao'], await jpegReal(p));
  const pend = (await dados(adm, 'frota')).pendencias.filter(x => x.checklistId === enviado.id);
  const freios = pend.find(x => x.itemId === 'freios'), luzes = pend.find(x => x.itemId === 'luzes');
  // chega ao vivo, com a foto
  await p.waitForSelector(`[data-pend="${freios.id}"]`);
  const caixa = await p.textContent(`[data-pend="${freios.id}"]`);
  for (const x of ['TRK1A11', 'Freios', 'Problema: Freios', 'Bia do Checklist']) assert.ok(caixa.includes(x), 'a pendência mostra ' + x);
  await p.waitForFunction(id => { const i = document.querySelector(`[data-pend="${id}"] img`); return !!i && i.complete && i.naturalWidth > 0; }, freios.id);
  // no Painel de avisos
  await irPara(p, 'painel');
  await esperarTexto(p, '#alertas', 'TRK1A11: "Freios (pedal e freio de mão)" Não OK');
  assert.match(await p.textContent('#alertas'), /Checklist/);
  // "Resolvido" pede a observação
  await irPara(p, 'checklist');
  await p.click(`[data-pend="${luzes.id}"] [data-ck="resolver"]`);
  await p.click(`[data-pend="${luzes.id}"] [data-ck="resolver-ok"]`);
  await esperarTexto(p, `[data-pend="${luzes.id}"] .f-msg`, 'observação');
  assert.ok(!(await dados(adm, 'frota')).pendencias.find(x => x.id === luzes.id).resolvida, 'sem observação não fechou');
  await p.fill(`[data-pend="${luzes.id}"] .ck-obs`, 'Lâmpada trocada no pátio');
  await p.click(`[data-pend="${luzes.id}"] [data-ck="resolver-ok"]`);
  await p.waitForSelector(`[data-pend="${luzes.id}"]`, { state: 'detached' });
  assert.strictEqual((await dados(adm, 'frota')).pendencias.find(x => x.id === luzes.id).resolvida.obs, 'Lâmpada trocada no pátio');
  await esperarTexto(p, '#t-ck-fechadas', 'Lâmpada trocada no pátio');
  // "Lançar manutenção" abre a Manutenção já ligada à pendência; salvar fecha
  await p.click(`[data-pend="${freios.id}"] [data-ck="manut"]`);
  await p.waitForFunction(() => !document.querySelector('#v-manutencao').hidden);
  assert.strictEqual(await p.inputValue('#man-veic'), 'caminhao:c-tr');
  assert.strictEqual(await p.inputValue('#man-tipo'), 'Corretiva (quebra)');
  assert.match(await p.inputValue('#man-desc'), /Freios/);
  assert.strictEqual(await p.evaluate(() => document.querySelector('#f-man [name="pendenciaId"]').value), freios.id);
  assert.match(await p.textContent('#f-man .f-msg'), /pendência/);
  await p.fill('#man-valor', '350');
  await p.click('#f-man button[type="submit"]');
  await p.waitForFunction(() => /Manutenção salva/.test((document.querySelector('#toast') || {}).textContent || ''), null, { timeout: 15000 });
  const man = (await dados(adm, 'frota')).manutencoes.find(m => m.pendenciaId === freios.id);
  assert.ok(man, 'a manutenção ficou ligada à pendência');
  assert.strictEqual(man.veiculoId, 'c-tr');
  assert.strictEqual(await p.evaluate(() => document.querySelector('#f-man [name="pendenciaId"]').value), '', 'o formulário limpo não fica ligado');
  // "Editar" uma manutenção continua levando o foco para a data (o campo escondido não pega o foco)
  await p.click(`#t-man [data-acao="editar"][data-alvo="manutencoes:${man.id}"]`);
  await p.waitForFunction(() => document.activeElement && document.activeElement.id === 'man-data');
  assert.strictEqual(await p.evaluate(() => document.querySelector('#f-man [name="pendenciaId"]').value), freios.id, 'corrigir mantém a ligação');
  await p.click('#f-man [data-acao="cancelar-edicao"]');
  await irPara(p, 'checklist');
  await p.waitForSelector(`[data-pend="${freios.id}"]`, { state: 'detached' });
  await esperarTexto(p, '#t-ck-fechadas', 'Manutenção');
  await irPara(p, 'painel');
  await semTexto(p, '#bloco-alertas', '"Freios (pedal e freio de mão)" Não OK');
  // apagar a manutenção reabre a pendência
  await pedir(adm, 'DELETE', '/frota/api/dados/manutencoes/' + man.id);
  await esperarTexto(p, '#alertas', 'TRK1A11: "Freios (pedal e freio de mão)" Não OK');
  await irPara(p, 'checklist');
  await p.waitForSelector(`[data-pend="${freios.id}"]`);
  // histórico por caminhão e por dia, com as fotos ao abrir
  await p.selectOption('#ck-f-cam', 'c-tr');
  await esperarTexto(p, '#t-checklists', 'TRK1A11');
  assert.ok(!(await p.textContent('#t-checklists')).includes('MCK2B22'), 'só o caminhão escolhido');
  await p.click(`#t-checklists [data-ck="ver"][data-id="${enviado.id}"]`);
  await esperarTexto(p, '#ck-detalhe', 'Problema: Freios');
  assert.match(await p.textContent('#ck-detalhe'), /Bia do Checklist/);
  await p.waitForFunction(() => [...document.querySelectorAll('#ck-detalhe img')].filter(i => i.complete && i.naturalWidth > 0).length === 2);
  await p.fill('#ck-f-dia', hojeLocal());
  await p.dispatchEvent('#ck-f-dia', 'change');
  await esperarTexto(p, '#t-checklists', 'TRK1A11');
  await p.fill('#ck-f-dia', '2001-01-01');
  await p.dispatchEvent('#ck-f-dia', 'change');
  await esperarTexto(p, '#t-checklists', 'Nenhum checklist');
});

// ---------- modelos, modelo de cada caminhão e "sem checklist hoje" ----------
const telaDoMotorista = async ck => (await fetch(BASE + '/ponto/checklist', { headers: { cookie: ck } })).text();
const configCk = async adm => (await dados(adm, 'frota')).config.find(x => x.id === 'checklist');

teste('DECONTO: o dono edita o modelo (um item por linha) e o motorista vê; um aviso ao vivo não apaga o que ele digita; desmarcar Munck tira os itens do munck', async () => {
  const { ck } = await preparar();
  const adm = await logado();
  const p = await abrir(adm, '/frota/#checklist');
  await esperarServidor(p);
  const ta = '#f-ck-modelos textarea[data-modelo="caminhao"]';
  await p.waitForFunction(s => { const t = document.querySelector(s); return !!t && /Pneus/.test(t.value); }, ta);
  assert.match(await p.inputValue('#f-ck-modelos textarea[data-modelo="munck"]'), /Patolas/);
  await p.fill(ta, (await p.inputValue(ta)) + '\nTacógrafo aferido\n');
  // outro navegador muda os modelos enquanto o dono digita: a tela redesenha, mas o texto dele fica
  const outro = JSON.parse(JSON.stringify(await configCk(adm)));
  outro.modelos[1].itens[9].texto = 'Acessórios de içamento (mudado por outro)';
  await pedir(adm, 'PUT', '/frota/api/dados/config/checklist', outro);
  await p.waitForFunction(() => /mudado por outro/.test(JSON.stringify(D.config.get('checklist'))));
  await p.waitForTimeout(200);
  assert.match(await p.inputValue(ta), /Tacógrafo aferido/);
  await p.click('#f-ck-modelos button[type="submit"]');
  await p.waitForFunction(() => /Modelos do checklist salvos/.test((document.querySelector('#toast') || {}).textContent || ''));
  const cfg = await configCk(adm);
  const cam = cfg.modelos.find(m => m.id === 'caminhao');
  assert.strictEqual(cam.itens[cam.itens.length - 1].texto, 'Tacógrafo aferido');
  assert.ok(cam.itens.some(i => i.id === 'pneus' && /Pneus/.test(i.texto)), 'os itens que ficaram mantêm o id');
  assert.match(await telaDoMotorista(ck), /Tacógrafo aferido/);
  // modelo vazio não salva
  await p.fill('#f-ck-modelos textarea[data-modelo="munck"]', '  \n ');
  await p.click('#f-ck-modelos button[type="submit"]');
  await esperarTexto(p, '#f-ck-modelos .f-msg', 'pelo menos um item');
  assert.strictEqual((await configCk(adm)).modelos.find(m => m.id === 'munck').itens.length, 10);
  await p.reload();
  await esperarServidor(p);
  // o munck do Controle já vem marcado; desmarcar tira os itens do munck para o motorista
  const mk = '#t-ck-cam input[data-ck-cam="c-mk"][data-modelo="munck"]';
  await p.waitForSelector(mk);
  assert.ok(await p.isChecked(mk), 'placa no Controle: munck marcado');
  assert.ok(!(await p.isChecked('#t-ck-cam input[data-ck-cam="c-tr"][data-modelo="munck"]')));
  assert.match(await telaDoMotorista(ck), /"id":"c-mk","rotulo":"MCK2B22 · Munck 2","modelos":\["caminhao","munck"\]/);
  await p.uncheck(mk);
  await p.waitForFunction(() => /Checklist do MCK2B22/.test((document.querySelector('#toast') || {}).textContent || ''));
  assert.deepStrictEqual((await configCk(adm)).porCaminhao['c-mk'], ['caminhao']);
  assert.match(await telaDoMotorista(ck), /"id":"c-mk","rotulo":"MCK2B22 · Munck 2","modelos":\["caminhao"\]/);
  await p.check(mk);
  await p.waitForFunction(() => { const c = D.config.get('checklist'); return c && c.porCaminhao['c-mk'] && c.porCaminhao['c-mk'].length === 2; });
});

teste('DECONTO: caminhão com operação agendada hoje no Controle e sem checklist aparece no Painel; com o checklist, o aviso some; agenda cancelada ou de outro dia não avisa', async () => {
  const { ck } = await preparar();
  const adm = await logado();
  const h = hojeLocal(), d = new Date(), dia = n => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  for (const [id, placa, ag] of [['ag', 'AGD3C33', { data: h, situacao: 'agendado', cliente: 'Celesc' }], ['md', 'MDI6F66', { data: dia(-1), dataFim: dia(1), situacao: 'confirmado' }], ['cx', 'CAN4D44', { data: h, situacao: 'cancelado' }], ['ou', 'OUT5E55', { data: dia(1), situacao: 'agendado' }]]) {
    await pedir(adm, 'PUT', '/frota/api/dados/caminhoes/c-' + id, { placa, situacao: 'rodando', criadoEm: new Date().toISOString() });
    await pedir(adm, 'PUT', '/operacao/api/dados/caminhoes/op-' + id, { placa, situacao: 'ativo' });
    await pedir(adm, 'PUT', '/operacao/api/dados/agenda/a-' + id, Object.assign({ caminhaoId: 'op-' + id }, ag));
  }
  const p = await abrir(adm, '/frota/#painel');
  await esperarServidor(p);
  await esperarTexto(p, '#alertas', 'AGD3C33 tem operação agendada hoje (Celesc) e ainda não tem checklist.');
  const txt = await p.textContent('#alertas');
  assert.match(txt, /MDI6F66 tem operação agendada hoje/, 'agenda de vários dias que pega hoje');
  assert.doesNotMatch(txt, /CAN4D44|OUT5E55/, 'cancelada ou de outro dia não avisa');
  await checklistPelaAPI(adm, ck, 'c-ag', [], ['caminhao', 'munck']); // está no Controle: é munck
  await semTexto(p, '#alertas', 'AGD3C33 tem operação agendada');
  assert.match(await p.textContent('#alertas'), /MDI6F66 tem operação agendada hoje/);
});

teste('DECONTO: os avisos do checklist leem as manutenções uma vez só, por mais pendências que existam', async () => {
  const adm = await logado();
  const p = await abrir(adm, '/frota/#checklist');
  await esperarServidor(p);
  const leituras = await p.evaluate(() => {
    for (let i = 0; i < 300; i++) {
      D.pendencias.set('pd-x' + i, { id: 'pd-x' + i, caminhaoId: 'c-tr', placa: 'TRK1A11', item: 'Item ' + i, comentario: 'x', motorista: 'M', data: '2026-01-01', hora: '08:00', em: '2026-01-01T11:00:00Z' });
      D.manutencoes.set('man-x' + i, { id: 'man-x' + i, data: '2026-01-02', veiculoTipo: 'caminhao', veiculoId: 'c-tr', tipo: 'Outro', valor: 1, pendenciaId: i % 2 ? 'pd-x' + i : '' });
    }
    const valores = D.manutencoes.values.bind(D.manutencoes);
    let n = 0;
    D.manutencoes.values = () => { n++; return valores(); };
    alertasChecklist();
    renderChecklist();
    const abertas = document.querySelectorAll('#ck-pendencias [data-pend^="pd-x"]').length;
    return { n, abertas, alertas: alertasChecklist().filter(a => /Item \d+/.test(a.txt)).length };
  });
  assert.ok(leituras.n <= 4, 'leituras das manutenções: ' + leituras.n);
  assert.strictEqual(leituras.abertas, 150, 'as ligadas a uma manutenção do mesmo caminhão estão fechadas');
  assert.strictEqual(leituras.alertas, 150);
});

teste('celular 390px: aba Checklist do DECONTO sem rolagem para o lado', async () => {
  const ctx = await logado(CELULAR);
  const p = await abrir(ctx, '/frota/#checklist');
  await esperarServidor(p);
  await p.waitForSelector('#t-checklists [data-ck="ver"]');
  await p.click('#t-checklists [data-ck="ver"]');
  await p.waitForSelector('#ck-detalhe .ck-lista');
  await p.waitForTimeout(300);
  assert.ok(await larguraDaPagina(p) <= 390, 'largura: ' + await larguraDaPagina(p));
});

teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
