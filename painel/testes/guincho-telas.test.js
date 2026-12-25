'use strict';
/* Testes de tela da aba GUINCHO do DECONTO (Playwright): as subabas Serviços, Seguradoras e Terceirizados,
   o cadastro das seguradoras e dos terceirizados, o serviço feito pela Deconto ou por um terceiro, o km × valor do km,
   pago e reembolso, cartões, filtros, planilhas, o que não pode ser apagado e o outro navegador.
   Rodar: node --test painel/testes/guincho-telas.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 121; // porta só deste arquivo
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-guincho-'));
const PUBLICO = path.join(tmp, 'publico'), DADOS = path.join(tmp, 'data');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.mkdirSync(DADOS, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));

/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const curta = s => s.slice(8, 10) + '/' + s.slice(5, 7);
const semEspaco = s => String(s).replace(/\s+/g, ' ');
// dados de antes da aba: o arquivo ainda não tem seguradoras, terceirizados nem guinchos
const base = { situacao: 'rodando', categoria: '', criadoEm: '2026-11-01T10:00:00.000Z' };
fs.writeFileSync(path.join(DADOS, 'frota.json'), JSON.stringify({
  caminhoes: { 'cam-g1': { ...base, id: 'cam-g1', placa: 'GUI1A01', tipo: 'Truck', motoristaId: 'mot-g1' }, 'cam-g2': { ...base, id: 'cam-g2', placa: 'GUI2B02', tipo: 'Truck' } },
  motoristas: { 'mot-g1': { id: 'mot-g1', nome: 'Motorista Guincho', categoria: 'E', situacao: 'ativo' } },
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
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
const dados = ctx => pedir(ctx, 'GET', '/frota/api/dados');
const lista = async (ctx, col) => (await dados(ctx))[col] || [];
const gravar = (ctx, col, obj) => pedir(ctx, 'PUT', `/frota/api/dados/${col}/${obj.id}`, obj);
async function limpar(ctx) { for (const col of ['guinchos', 'seguradoras', 'terceirizados']) for (const x of await lista(ctx, col)) await pedir(ctx, 'DELETE', `/frota/api/dados/${col}/${x.id}`); }
const seguradora = (id, nome, extra) => Object.assign({ id, nome, cnpj: '', telefone: '', email: '', contato: '', obs: '', criadoEm: '2026-12-01T10:00:00.000Z' }, extra);
const terceirizado = (id, nome, extra) => Object.assign({ id, nome, cnpj: '', telefone: '', contato: '', pix: '', obs: '', criadoEm: '2026-12-01T10:00:00.000Z' }, extra);
const servico = (id, extra) => Object.assign({ id, data: dia(0), seguradoraId: 'seg-1', cliente: '', sinistro: id, veiculo: 'Carro de passeio', origem: 'Curitiba', destino: 'Joinville', km: null, valorKm: null, valor: 1000,
  quem: 'deconto', caminhaoId: 'cam-g1', motoristaId: 'mot-g1', terceiroId: '', motoristaTerceiro: '', valorTerceiro: null, terceiroPago: false, terceiroPagoEm: '',
  pago: false, pagoEm: '', reembolso: false, reembolsoEm: '', valorReembolso: null, obs: '', criadoEm: '2026-12-01T10:00:00.000Z' }, extra);
const terc = { quem: 'terceiro', caminhaoId: '', motoristaId: '', terceiroId: 'ter-1', motoristaTerceiro: 'Motorista Terceiro' };
async function cadastros(ctx) {
  await gravar(ctx, 'seguradoras', seguradora('seg-1', 'Seguradora Exemplo', { cnpj: '11222333000181' }));
  await gravar(ctx, 'terceirizados', terceirizado('ter-1', 'Transportes Guincho Exemplo', { cnpj: '98765432000198' }));
}
const toast = (p, txt) => p.waitForFunction(x => document.querySelector('#toast').textContent.includes(x), txt, { timeout: 15000 });
const semToast = p => p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
const kpi = (p, k) => p.textContent(`#gui-kpis [data-k="${k}"] .kpi-val`).then(x => semEspaco(x).trim());
const linhas = (p, t = '#t-guinchos', parte = 'tbody') => p.$$eval(`${t} ${parte} tr`, trs => trs.map(tr => tr.textContent.replace(/\s+/g, ' ').trim()));
const opcoes = (p, sel) => p.$$eval(sel + ' option', os => os.map(o => o.textContent));
const visivel = (p, sel) => p.isVisible(sel);
const erro = async (p, form, trecho) => { await p.click(form + ' button[type="submit"]'); assert.match(await p.textContent(form + ' .f-msg'), trecho); };
// a subaba muda no hashchange, que pode chegar depois do clique (a página acabou de abrir): espera a marcada ser a do endereço
const assentar = p => p.waitForFunction(() => document.querySelector('#gui-subabas a[aria-current="page"]')?.dataset.subaba === (location.hash.split('/')[1] || 'servicos'));
const irSub = async (p, nome) => { await p.click(`#gui-subabas a:has-text("${nome}")`); await assentar(p); };

teste('a aba GUINCHO vem depois de FRETES BERTOLINI; as subabas ficam no endereço e voltam ao recarregar', async () => {
  const ctx = await logado(), p = await abrir(ctx, '/frota/');
  const abas = await p.$$eval('.aba', as => as.map(a => a.dataset.aba));
  assert.strictEqual(abas[abas.indexOf('fretes') + 1], 'guincho');
  assert.strictEqual((await p.textContent('.aba[data-aba="guincho"]')).trim(), 'GUINCHO');
  await p.click('.aba[data-aba="guincho"]');
  assert.strictEqual(new URL(p.url()).hash, '#guincho');
  const sub = async () => p.$$eval('#gui-subabas a', as => as.filter(a => a.getAttribute('aria-current') === 'page').map(a => a.textContent.trim()));
  assert.deepStrictEqual(await p.$$eval('#gui-subabas a', as => as.map(a => a.textContent.trim())), ['Serviços', 'Seguradoras', 'Terceirizados']);
  assert.deepStrictEqual(await sub(), ['Serviços'], 'começa em Serviços');
  assert.ok(await visivel(p, '#f-guincho'));
  assert.ok(!(await visivel(p, '#f-seguradora')) && !(await visivel(p, '#f-terceirizado')));
  assert.match((await linhas(p))[0], /Nenhum serviço/);
  await irSub(p, 'Seguradoras');
  assert.strictEqual(new URL(p.url()).hash, '#guincho/seguradoras');
  assert.deepStrictEqual(await sub(), ['Seguradoras']);
  assert.ok(await visivel(p, '#f-seguradora'));
  assert.ok(!(await visivel(p, '#f-guincho')));
  assert.strictEqual(await p.getAttribute('.aba[data-aba="guincho"]', 'aria-selected'), 'true', 'a aba GUINCHO continua marcada');
  await p.reload();
  await p.waitForFunction(() => document.querySelector('#estado').textContent.trim() === 'Salvo no servidor');
  assert.deepStrictEqual(await sub(), ['Seguradoras'], 'recarregar fica na subaba');
  assert.ok(await visivel(p, '#f-seguradora'));
  await irSub(p, 'Terceirizados');
  assert.strictEqual(new URL(p.url()).hash, '#guincho/terceirizados');
  assert.ok(await visivel(p, '#f-terceirizado'));
  assert.ok(!(await visivel(p, '#f-seguradora')));
  await p.goBack();
  await assentar(p);
  assert.deepStrictEqual(await sub(), ['Seguradoras'], 'o voltar do navegador volta à subaba anterior');
  await p.click('.aba[data-aba="guincho"]');
  await assentar(p);
  assert.deepStrictEqual(await sub(), ['Serviços'], 'a aba GUINCHO abre em Serviços');
});

teste('seguradoras e terceirizados: nome obrigatório, CNPJ conferido, formatado e sem repetir; aparecem para escolher no serviço', async () => {
  const ctx = await logado();
  await limpar(ctx);
  const p = await abrir(ctx, '/frota/#guincho/seguradoras');
  assert.match((await linhas(p, '#t-seguradoras'))[0], /Nenhuma seguradora/);
  await erro(p, '#f-seguradora', /nome da seguradora/i);
  await p.fill('#seg-nome', 'Seguradora Exemplo');
  await p.fill('#seg-cnpj', '11.222.333/0001-80');
  await erro(p, '#f-seguradora', /CNPJ/);
  await p.fill('#seg-cnpj', '11222333000181');
  await p.fill('#seg-tel', '(41) 3000-0000');
  await p.fill('#seg-email', 'sinistros@exemplo.com.br');
  await p.fill('#seg-contato', 'Central de sinistros');
  await p.fill('#seg-obs', 'Paga em 30 dias');
  assert.deepStrictEqual(await lista(ctx, 'seguradoras'), [], 'nada foi gravado com erro');
  await p.click('#f-seguradora button[type="submit"]');
  await toast(p, 'Seguradora salva');
  const [s] = await lista(ctx, 'seguradoras');
  assert.match(s.id, /^seg/);
  assert.deepStrictEqual([s.nome, s.cnpj, s.telefone, s.email, s.contato, s.obs], ['Seguradora Exemplo', '11222333000181', '(41) 3000-0000', 'sinistros@exemplo.com.br', 'Central de sinistros', 'Paga em 30 dias']);
  const [l] = await linhas(p, '#t-seguradoras');
  for (const tem of ['Seguradora Exemplo', '11.222.333/0001-81', '(41) 3000-0000', 'sinistros@exemplo.com.br', 'Central de sinistros', 'Paga em 30 dias']) assert.ok(l.includes(tem), `a linha tem ${tem}: ${l}`);
  assert.strictEqual(await p.inputValue('#seg-nome'), '', 'o formulário fica limpo');
  // não repete o nome (nem com outra maiúscula) nem o CNPJ
  await p.fill('#seg-nome', 'SEGURADORA exemplo');
  await erro(p, '#f-seguradora', /Já tem uma seguradora com este nome/);
  await p.fill('#seg-nome', 'Outra Seguradora');
  await p.fill('#seg-cnpj', '11.222.333/0001-81');
  await erro(p, '#f-seguradora', /Seguradora Exemplo já tem este CNPJ/);
  await p.fill('#seg-cnpj', '');
  await semToast(p);
  await p.click('#f-seguradora button[type="submit"]');
  await toast(p, 'Seguradora salva');
  // corrigir não cria outra
  await p.click(`#t-seguradoras [data-acao="editar"][data-alvo="seguradoras:${s.id}"]`);
  assert.strictEqual(await p.inputValue('#seg-cnpj'), '11.222.333/0001-81', 'o CNPJ vem formatado');
  await p.fill('#seg-tel', '(41) 3000-1111');
  await semToast(p);
  await p.click('#f-seguradora button[type="submit"]');
  await toast(p, 'Seguradora salva');
  const segs = await lista(ctx, 'seguradoras');
  assert.strictEqual(segs.length, 2);
  assert.deepStrictEqual([segs.find(x => x.id === s.id).telefone, segs.find(x => x.id === s.id).cnpj], ['(41) 3000-1111', '11222333000181']);

  await irSub(p, 'Terceirizados');
  assert.match((await linhas(p, '#t-terceirizados'))[0], /Nenhuma empresa/);
  await erro(p, '#f-terceirizado', /nome da empresa/i);
  await p.fill('#ter-nome', 'Transportes Guincho Exemplo');
  await p.fill('#ter-cnpj', '98765432000199');
  await erro(p, '#f-terceirizado', /CNPJ/);
  await p.fill('#ter-cnpj', '98765432000198');
  await p.fill('#ter-tel', '(47) 99999-0000');
  await p.fill('#ter-contato', 'Plantão');
  await p.fill('#ter-pix', 'pix@exemplo.com.br');
  await p.fill('#ter-obs', 'Atende à noite');
  await p.click('#f-terceirizado button[type="submit"]');
  await toast(p, 'Empresa salva');
  const [t] = await lista(ctx, 'terceirizados');
  assert.match(t.id, /^ter/);
  assert.deepStrictEqual([t.nome, t.cnpj, t.telefone, t.contato, t.pix, t.obs], ['Transportes Guincho Exemplo', '98765432000198', '(47) 99999-0000', 'Plantão', 'pix@exemplo.com.br', 'Atende à noite']);
  const [lt] = await linhas(p, '#t-terceirizados');
  for (const tem of ['Transportes Guincho Exemplo', '98.765.432/0001-98', '(47) 99999-0000', 'Plantão', 'pix@exemplo.com.br']) assert.ok(lt.includes(tem), `a linha tem ${tem}: ${lt}`);
  await p.fill('#ter-nome', 'transportes guincho exemplo');
  await erro(p, '#f-terceirizado', /Já tem uma empresa com este nome/);
  await p.fill('#ter-nome', 'Outra Empresa');
  await p.fill('#ter-cnpj', '98765432000198');
  await erro(p, '#f-terceirizado', /Transportes Guincho Exemplo já tem este CNPJ/);
  // no serviço: as seguradoras, o Particular e os terceirizados
  await irSub(p, 'Serviços');
  assert.deepStrictEqual(await opcoes(p, '#gui-seg'), ['Escolha a seguradora', 'Outra Seguradora', 'Seguradora Exemplo', 'Particular (sem seguradora)']);
  assert.deepStrictEqual(await opcoes(p, '#gui-ter'), ['Escolha a empresa', 'Transportes Guincho Exemplo']);
  await limpar(ctx);
});

teste('serviço feito pela Deconto: o que é obrigatório, o motorista do caminhão, km × valor do km e a data do pagamento', async () => {
  const ctx = await logado();
  await limpar(ctx);
  const p = await abrir(ctx, '/frota/#guincho');
  const f = '#f-guincho';
  assert.strictEqual(await p.inputValue('#gui-data'), dia(0), 'começa com a data de hoje');
  assert.ok(await p.isChecked(`${f} input[name="quem"][value="deconto"]`), 'começa em Deconto');
  assert.ok(await visivel(p, '#gui-cam') && await visivel(p, '#gui-mot'));
  assert.ok(!(await visivel(p, '#gui-ter')) && !(await visivel(p, '#gui-vter')) && !(await visivel(p, '#gui-cliente')) && !(await visivel(p, '#gui-pagoem')));
  // as duas escolhas lado a lado
  const [a, b] = await p.$$eval(`${f} input[name="quem"]`, is => is.map(i => i.closest('label').getBoundingClientRect()).map(r => [r.top, r.left]));
  assert.ok(Math.abs(a[0] - b[0]) < 4 && b[1] > a[1], 'Deconto e Terceirizado lado a lado');
  await p.fill('#gui-data', '');
  await erro(p, f, /data/i);
  await p.fill('#gui-data', dia(-1));
  await erro(p, f, /seguradora/i);
  await p.selectOption('#gui-seg', 'particular');
  assert.ok(await visivel(p, '#gui-cliente'), 'Particular pede o cliente');
  await erro(p, f, /cliente/i);
  await p.fill('#gui-cliente', 'Cliente Exemplo');
  await erro(p, f, /origem/i);
  await p.fill('#gui-origem', 'Curitiba');
  await erro(p, f, /destino/i);
  await p.fill('#gui-destino', 'Joinville');
  await erro(p, f, /valor acordado/i);
  // km × valor do km: aparece a conta e o valor acordado vem junto, até a pessoa escrever outro
  await p.fill('#gui-km', '120');
  assert.strictEqual(await p.textContent('#gui-conta'), '', 'sem o valor do km não tem conta');
  await p.fill('#gui-vkm', '5,50');
  assert.match(await p.textContent('#gui-conta'), /120 km × R\$\s?5,50 = R\$\s?660,00/);
  assert.strictEqual(await p.inputValue('#gui-valor'), '660,00');
  await p.fill('#gui-km', '100');
  assert.strictEqual(await p.inputValue('#gui-valor'), '550,00', 'o valor que veio da conta acompanha');
  await p.fill('#gui-valor', '600');
  await p.fill('#gui-km', '110');
  assert.match(await p.textContent('#gui-conta'), /R\$\s?605,00/);
  assert.strictEqual(await p.inputValue('#gui-valor'), '600', 'o valor escrito à mão fica');
  await p.fill('#gui-km', 'abc');
  await erro(p, f, /km/i);
  await p.fill('#gui-km', '110');
  await erro(p, f, /caminhão/i);
  await p.selectOption('#gui-cam', 'cam-g1');
  assert.strictEqual(await p.inputValue('#gui-mot'), 'mot-g1', 'o motorista do caminhão');
  // pago: a data aparece com hoje; é obrigatória e não pode ser depois de hoje
  await p.check('#gui-pago');
  assert.ok(await visivel(p, '#gui-pagoem'));
  assert.strictEqual(await p.inputValue('#gui-pagoem'), dia(0));
  await p.fill('#gui-pagoem', '');
  await erro(p, f, /quando foi pago|data em que foi pago/i);
  await p.fill('#gui-pagoem', dia(1));
  await erro(p, f, /depois de hoje/i);
  await p.fill('#gui-pagoem', dia(-1));
  await p.fill('#gui-sinistro', 'SIN-001');
  await p.fill('#gui-veiculo', 'Carro de passeio prata');
  await p.fill('#gui-obs', 'Pátio do cliente');
  assert.deepStrictEqual(await lista(ctx, 'guinchos'), [], 'nada foi gravado com erro');
  await p.click(`${f} button[type="submit"]`);
  await toast(p, 'Serviço de guincho salvo');
  const [g] = await lista(ctx, 'guinchos');
  assert.match(g.id, /^gui/);
  const pega = (o, ks) => Object.fromEntries(ks.map(k => [k, o[k]]));
  assert.deepStrictEqual(pega(g, ['data', 'seguradoraId', 'cliente', 'sinistro', 'veiculo', 'origem', 'destino', 'km', 'valorKm', 'valor', 'quem', 'caminhaoId', 'motoristaId', 'terceiroId', 'motoristaTerceiro', 'valorTerceiro', 'terceiroPago', 'terceiroPagoEm', 'pago', 'pagoEm', 'reembolso', 'reembolsoEm', 'valorReembolso', 'obs']), {
    data: dia(-1), seguradoraId: '', cliente: 'Cliente Exemplo', sinistro: 'SIN-001', veiculo: 'Carro de passeio prata', origem: 'Curitiba', destino: 'Joinville', km: 110, valorKm: 5.5, valor: 600,
    quem: 'deconto', caminhaoId: 'cam-g1', motoristaId: 'mot-g1', terceiroId: '', motoristaTerceiro: '', valorTerceiro: null, terceiroPago: false, terceiroPagoEm: '',
    pago: true, pagoEm: dia(-1), reembolso: false, reembolsoEm: '', valorReembolso: null, obs: 'Pátio do cliente' });
  const [l] = await linhas(p);
  for (const tem of ['Particular', 'Cliente Exemplo', 'SIN-001', 'Curitiba → Joinville', 'GUI1A01', 'Motorista Guincho', 'R$ 600,00', 'Pago em ' + curta(dia(-1))]) assert.ok(l.includes(tem), `a linha tem ${tem}: ${l}`);
  assert.doesNotMatch(l, /A pagar|A receber/, 'serviço da Deconto não tem pagamento a terceiro');
  assert.strictEqual(await p.inputValue('#gui-valor'), '', 'o formulário fica limpo para o próximo');
  assert.strictEqual(await p.textContent('#gui-conta'), '');
  assert.ok(!(await p.isChecked('#gui-pago')));
  await limpar(ctx);
});

teste('serviço terceirizado: empresa, motorista e valor do terceiro, já pago ou a pagar; reembolso; corrigir', async () => {
  const ctx = await logado();
  await limpar(ctx);
  await cadastros(ctx);
  const p = await abrir(ctx, '/frota/#guincho');
  const f = '#f-guincho';
  await p.selectOption('#gui-seg', 'seg-1');
  await p.fill('#gui-origem', 'Araucária');
  await p.fill('#gui-destino', 'Ponta Grossa');
  await p.fill('#gui-valor', '800');
  await p.selectOption('#gui-cam', 'cam-g1'); // escolheu antes de trocar para terceiro: não vai junto
  await p.check(`${f} input[name="quem"][value="terceiro"]`);
  assert.ok(!(await visivel(p, '#gui-cam')) && !(await visivel(p, '#gui-mot')), 'caminhão e motorista da Deconto somem');
  assert.ok(await visivel(p, '#gui-ter') && await visivel(p, '#gui-motter') && await visivel(p, '#gui-vter'));
  assert.ok(await p.isChecked(`${f} input[name="terceiroPago"][value="false"]`), 'começa em Vai ter que pagar');
  assert.ok(!(await visivel(p, '#gui-terpagoem')));
  await erro(p, f, /empresa/i);
  await p.selectOption('#gui-ter', 'ter-1');
  await erro(p, f, /valor do terceiro/i);
  await p.fill('#gui-vter', '500');
  await p.fill('#gui-motter', 'Motorista Terceiro');
  await p.check(`${f} input[name="terceiroPago"][value="true"]`);
  assert.strictEqual(await p.inputValue('#gui-terpagoem'), dia(0), 'Já foi pago: a data vem com hoje');
  await p.fill('#gui-terpagoem', '');
  await erro(p, f, /terceiro foi pago/i);
  await p.fill('#gui-terpagoem', dia(1));
  await erro(p, f, /depois de hoje/i);
  await p.fill('#gui-terpagoem', dia(-2));
  // reembolso: a data pode ficar em branco (ainda não chegou), mas não depois de hoje; o valor em branco é o acordado
  await p.check('#gui-reemb');
  assert.ok(await visivel(p, '#gui-reembem') && await visivel(p, '#gui-vreemb'));
  await p.fill('#gui-reembem', dia(1));
  await erro(p, f, /reembolso.*depois de hoje/i);
  await p.fill('#gui-reembem', '');
  await p.click(`${f} button[type="submit"]`);
  await toast(p, 'Serviço de guincho salvo');
  let [g] = await lista(ctx, 'guinchos');
  const pega = (o, ks) => Object.fromEntries(ks.map(k => [k, o[k]]));
  const campos = ['seguradoraId', 'cliente', 'valor', 'quem', 'caminhaoId', 'motoristaId', 'terceiroId', 'motoristaTerceiro', 'valorTerceiro', 'terceiroPago', 'terceiroPagoEm', 'pago', 'pagoEm', 'reembolso', 'reembolsoEm', 'valorReembolso'];
  assert.deepStrictEqual(pega(g, campos), { seguradoraId: 'seg-1', cliente: '', valor: 800, quem: 'terceiro', caminhaoId: '', motoristaId: '', terceiroId: 'ter-1', motoristaTerceiro: 'Motorista Terceiro',
    valorTerceiro: 500, terceiroPago: true, terceiroPagoEm: dia(-2), pago: false, pagoEm: '', reembolso: true, reembolsoEm: '', valorReembolso: 800 });
  let [l] = await linhas(p);
  for (const tem of ['Seguradora Exemplo', 'Araucária → Ponta Grossa', 'Transportes Guincho Exemplo', 'Motorista Terceiro', 'R$ 800,00', 'A receber', 'Pago', 'R$ 500,00']) assert.ok(l.includes(tem), `a linha tem ${tem}: ${l}`);
  assert.doesNotMatch(l, /GUI1A01/);
  assert.ok(!(await visivel(p, '#gui-ter')), 'o formulário volta para Deconto');
  // corrigir: vem no modo terceiro; passa a "Vai ter que pagar" e o reembolso chega
  await p.click(`#t-guinchos [data-acao="editar"][data-alvo="guinchos:${g.id}"]`);
  assert.ok(await p.isChecked(`${f} input[name="quem"][value="terceiro"]`));
  assert.ok(await visivel(p, '#gui-ter') && !(await visivel(p, '#gui-cam')));
  assert.ok(await p.isChecked(`${f} input[name="terceiroPago"][value="true"]`));
  assert.ok(await p.isChecked('#gui-reemb'));
  assert.strictEqual(await p.inputValue('#gui-vreemb'), '800');
  // na correção a conta do km não troca o valor acordado já salvo
  await p.fill('#gui-km', '100'); await p.fill('#gui-vkm', '9');
  assert.strictEqual(await p.inputValue('#gui-valor'), '800');
  await p.check(`${f} input[name="terceiroPago"][value="false"]`);
  assert.ok(!(await visivel(p, '#gui-terpagoem')));
  await p.fill('#gui-reembem', dia(-1));
  await p.fill('#gui-vreemb', '750');
  await semToast(p);
  await p.click(`${f} button[type="submit"]`);
  await toast(p, 'Serviço de guincho salvo');
  const todos = await lista(ctx, 'guinchos');
  assert.strictEqual(todos.length, 1, 'corrigir não cria outro');
  g = todos[0];
  assert.deepStrictEqual(pega(g, ['km', 'valorKm', 'valor', 'terceiroPago', 'terceiroPagoEm', 'reembolso', 'reembolsoEm', 'valorReembolso']), { km: 100, valorKm: 9, valor: 800, terceiroPago: false, terceiroPagoEm: '', reembolso: true, reembolsoEm: dia(-1), valorReembolso: 750 });
  [l] = await linhas(p);
  assert.match(l, /A pagar/);
  // de volta para Deconto: o terceiro sai do serviço
  await p.click(`#t-guinchos [data-acao="editar"][data-alvo="guinchos:${g.id}"]`);
  await p.check(`${f} input[name="quem"][value="deconto"]`);
  await erro(p, f, /caminhão/i);
  await p.selectOption('#gui-cam', 'cam-g2');
  await p.uncheck('#gui-reemb');
  await semToast(p);
  await p.click(`${f} button[type="submit"]`);
  await toast(p, 'Serviço de guincho salvo');
  [g] = await lista(ctx, 'guinchos');
  assert.deepStrictEqual(pega(g, ['quem', 'caminhaoId', 'terceiroId', 'motoristaTerceiro', 'valorTerceiro', 'terceiroPago', 'reembolso', 'reembolsoEm', 'valorReembolso']),
    { quem: 'deconto', caminhaoId: 'cam-g2', terceiroId: '', motoristaTerceiro: '', valorTerceiro: null, terceiroPago: false, reembolso: false, reembolsoEm: '', valorReembolso: null });
  await limpar(ctx);
});

teste('cartões do mês escolhido, filtros, linha de total e planilhas; no computador a lista cabe com o Apagar', async () => {
  const ctx = await logado();
  await limpar(ctx);
  await cadastros(ctx);
  await gravar(ctx, 'guinchos', servico('g-a', { valor: 1000, pago: true, pagoEm: dia(0) }));
  await gravar(ctx, 'guinchos', servico('g-b', { seguradoraId: '', cliente: 'Cliente Particular', valor: 800, ...terc, valorTerceiro: 500 }));
  await gravar(ctx, 'guinchos', servico('g-c', { valor: 300, ...terc, valorTerceiro: 200, terceiroPago: true, terceiroPagoEm: dia(0) }));
  await gravar(ctx, 'guinchos', servico('g-old', { data: dia(-40), km: 130, valorKm: 6.5, valor: 845, reembolso: true, reembolsoEm: '', valorReembolso: 845, obs: 'Pátio' }));
  const p = await abrir(ctx, '/frota/#guincho');
  const nomes = async () => (await linhas(p)).map(l => (l.match(/g-old|g-a|g-b|g-c/) || ['?'])[0]).sort();
  const cartoes = async () => [await kpi(p, 'servicos'), await kpi(p, 'valor'), await kpi(p, 'recebido'), await kpi(p, 'receber'), await kpi(p, 'pagar')];
  assert.deepStrictEqual(await nomes(), ['g-a', 'g-b', 'g-c'], 'a lista começa no mês atual');
  assert.deepStrictEqual(await cartoes(), ['3', 'R$ 2.100,00', 'R$ 1.000,00', 'R$ 1.100,00', 'R$ 500,00']);
  await p.selectOption('#fgui-mes', 'todos');
  assert.deepStrictEqual(await nomes(), ['g-a', 'g-b', 'g-c', 'g-old']);
  assert.deepStrictEqual(await cartoes(), ['4', 'R$ 2.945,00', 'R$ 1.000,00', 'R$ 1.945,00', 'R$ 500,00'], 'os cartões seguem o mês escolhido');
  assert.match((await linhas(p, '#t-guinchos', 'tfoot'))[0], /Total ?R\$ ?2\.945,00/);
  assert.match((await linhas(p)).find(l => l.includes('g-old')), /Reembolso/);
  assert.ok(await p.$eval('#t-guinchos', t => t.scrollWidth <= t.parentElement.clientWidth), 'no computador a lista cabe sem cortar o Apagar');
  assert.ok(await p.isVisible('#t-guinchos [data-acao="apagar"]'));
  // filtros
  await p.selectOption('#fgui-seg', 'seg-1');
  assert.deepStrictEqual(await nomes(), ['g-a', 'g-c', 'g-old']);
  await p.selectOption('#fgui-seg', 'particular');
  assert.deepStrictEqual(await nomes(), ['g-b']);
  await p.selectOption('#fgui-seg', '');
  await p.selectOption('#fgui-quem', 'terceiro');
  assert.deepStrictEqual(await nomes(), ['g-b', 'g-c']);
  await p.selectOption('#fgui-quem', 'deconto');
  assert.deepStrictEqual(await nomes(), ['g-a', 'g-old']);
  await p.selectOption('#fgui-quem', '');
  await p.selectOption('#fgui-sit', 'receber');
  assert.deepStrictEqual(await nomes(), ['g-b', 'g-c', 'g-old']);
  await p.selectOption('#fgui-sit', 'pago');
  assert.deepStrictEqual(await nomes(), ['g-a']);
  await p.selectOption('#fgui-sit', '');
  // planilhas
  const [b] = await Promise.all([p.waitForEvent('download'), p.click('[data-csv="guinchos"]')]);
  assert.match(b.suggestedFilename(), /^guincho-/);
  const csv = fs.readFileSync(await b.path(), 'utf8').replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.strictEqual(csv.length, 5, 'o título e os 4 serviços');
  assert.strictEqual(csv[0], 'Data;Seguradora;Cliente;Sinistro ou protocolo;Veículo guinchado;Origem;Destino;Km;Valor do km (R$);Valor acordado (R$);Quem fez;Placa;Motorista;Empresa terceirizada;Valor do terceiro (R$);Pagamento ao terceiro;Pago ao terceiro em;Pago;Pago em;Reembolso;Reembolsado em;Valor do reembolso (R$);Observação');
  assert.strictEqual(csv[1], br(dia(-40)) + ';Seguradora Exemplo;;g-old;Carro de passeio;Curitiba;Joinville;130;6,50;845,00;Deconto;GUI1A01;Motorista Guincho;;;;;Não;;Sim;;845,00;Pátio');
  assert.ok(csv.includes(br(dia(0)) + ';Particular;Cliente Particular;g-b;Carro de passeio;Curitiba;Joinville;;;800,00;Terceirizado;;Motorista Terceiro;Transportes Guincho Exemplo;500,00;Vai ter que pagar;;Não;;Não;;;'), csv.join('\n'));
  assert.ok(csv.includes(br(dia(0)) + ';Seguradora Exemplo;;g-c;Carro de passeio;Curitiba;Joinville;;;300,00;Terceirizado;;Motorista Terceiro;Transportes Guincho Exemplo;200,00;Já foi pago;' + br(dia(0)) + ';Não;;Não;;;'), csv.join('\n'));
  const xlsx = await p.evaluate(async () => new TextDecoder('latin1').decode(new Uint8Array(await new Blob([planilhaTudo()]).arrayBuffer())));
  assert.ok(xlsx.includes('<sheet name="Guincho"'), 'a aba Guincho na planilha com tudo');
  await limpar(ctx);
});

teste('seguradora, terceirizado, caminhão e motorista com serviço não são apagados; outro navegador vê sem recarregar; cabe no celular', async () => {
  const ctx = await logado({ viewport: { width: 375, height: 800 } });
  await limpar(ctx);
  await cadastros(ctx);
  await gravar(ctx, 'seguradoras', seguradora('seg-2', 'Seguradora Sem Servico'));
  await gravar(ctx, 'guinchos', servico('g-d', { caminhaoId: 'cam-g2', motoristaId: 'mot-g1' }));
  await gravar(ctx, 'guinchos', servico('g-t', { ...terc, valorTerceiro: 400 }));
  const p = await abrir(ctx, '/frota/#guincho');
  const outro = await abrir(await logado(), '/frota/#guincho'); // outra pessoa, com a aba aberta
  const largura = () => p.evaluate(() => document.documentElement.scrollWidth);
  assert.strictEqual(await p.locator('#t-guinchos tbody tr').count(), 2);
  assert.ok(await largura() <= 375, 'Serviços sem rolagem de lado');
  await p.check('#f-guincho input[name="quem"][value="terceiro"]');
  await p.check('#gui-pago'); await p.check('#gui-reemb');
  assert.ok(await largura() <= 375, 'o formulário de terceiro sem rolagem de lado');
  // a seguradora com serviços, pela tela
  await irSub(p, 'Seguradoras');
  assert.ok(await largura() <= 375, 'Seguradoras sem rolagem de lado');
  assert.match(await p.textContent('#t-seguradoras'), /Seguradora Exemplo/);
  await semToast(p);
  await p.click('#t-seguradoras [data-acao="apagar"][data-alvo="seguradoras:seg-1"]');
  await p.click('#t-seguradoras [data-acao="apagar-sim"]');
  await toast(p, '2 serviços');
  for (const [col, id, txt] of [['terceirizados', 'ter-1', '1 serviço'], ['caminhoes', 'cam-g2', '1 lançamento'], ['motoristas', 'mot-g1', '1 lançamento']]) {
    await semToast(p);
    await p.evaluate(([c, i]) => apagarRegistro(c, i), [col, id]);
    await toast(p, txt);
  }
  const d = await dados(ctx);
  for (const [col, id] of [['seguradoras', 'seg-1'], ['terceirizados', 'ter-1'], ['caminhoes', 'cam-g2'], ['motoristas', 'mot-g1']]) assert.ok(d[col].some(x => x.id === id), col + ' continua');
  // a seguradora sem serviço sai
  await semToast(p);
  await p.click('#t-seguradoras [data-acao="apagar"][data-alvo="seguradoras:seg-2"]');
  await p.click('#t-seguradoras [data-acao="apagar-sim"]');
  await toast(p, 'Apagado');
  assert.ok(!(await lista(ctx, 'seguradoras')).some(x => x.id === 'seg-2'));
  await irSub(p, 'Terceirizados');
  assert.ok(await largura() <= 375, 'Terceirizados sem rolagem de lado');
  // o outro navegador vê o serviço novo e o apagado sem recarregar
  await gravar(ctx, 'guinchos', servico('g-novo', { origem: 'Paranaguá', destino: 'Morretes' }));
  await outro.waitForFunction(() => document.querySelector('#t-guinchos').textContent.includes('Paranaguá → Morretes'), null, { timeout: 15000 });
  await irSub(p, 'Serviços');
  await semToast(p);
  await p.click('#t-guinchos [data-acao="apagar"][data-alvo="guinchos:g-novo"]');
  await p.click('#t-guinchos [data-acao="apagar-sim"]');
  await toast(p, 'Apagado');
  await outro.waitForFunction(() => !document.querySelector('#t-guinchos').textContent.includes('Paranaguá'), null, { timeout: 15000 });
  assert.deepStrictEqual((await lista(ctx, 'guinchos')).map(g => g.id).sort(), ['g-d', 'g-t']);
  await limpar(ctx);
});
