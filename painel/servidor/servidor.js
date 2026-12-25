'use strict';
/* ====================================================================
   Painel Deconto no servidor (fase 1).
   Login (usuário admin), tela inicial com os sistemas e cada sistema no seu
   endereço (/frota/, /operacao/), com os dados de cada um separados, avisos ao
   vivo (Server-Sent Events) e os arquivos do DECONTO guardados no disco.
   Não usa nenhum pacote: só o Node.js 18 ou mais novo.
   ==================================================================== */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const SISTEMAS = require('./sistemas');
const { criarBanco, criarArquivos, importarCarga, lerJSON, gravarJSON, TIPOS_ARQ, LIMITE_ARQ } = require('./banco');
const { paginaEntrar, paginaInicial, paginaSenha, paginaSistema, paginaPonto, paginaPontoEntrar, paginaPontoMudou, paginaChecklist, paginaDespesa, MANIFEST_PONTO, SW_PONTO } = require('./paginas');
const backup = require('./backup');
const checklist = require('./checklist');
const jornada = require('./jornada');

const PASTA = __dirname;
lerEnv(path.join(PASTA, '.env'));
const PORTA = Number(process.env.PORTA || 3200);
const HOST = process.env.HOST || '127.0.0.1';
const DADOS = process.env.PASTA_DADOS || path.join(PASTA, 'data');
const PUBLICO = process.env.PASTA_PUBLICO || path.join(PASTA, 'publico');
const CARGA = process.env.PASTA_CARGA || path.join(PASTA, 'carga');
const DIAS_SESSAO = 30;

function lerEnv(arq) {
  let txt = '';
  try { txt = fs.readFileSync(arq, 'utf8'); } catch (e) { return; }
  for (const linha of txt.split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
}
fs.mkdirSync(DADOS, { recursive: true, mode: 0o700 });

/* Arquivo com defeito (cortado, ilegível): o painel não sobe. Subir vazio apagaria os dados na
   primeira gravação e, com o usuarios.json, faria a senha inicial voltar a valer. */
function semDefeito(ler) {
  try { return ler(); } catch (e) {
    if (!e.arquivoComDefeito) throw e;
    const nome = path.basename(e.arquivoComDefeito);
    console.error(`O Painel Deconto NÃO subiu: ${e.message}.`);
    console.error(`Nada foi gravado e o arquivo ficou como estava. Os dados de cada sistema têm uma cópia por dia em ${path.join(DADOS, 'copias')}: conserte o arquivo ou ponha no lugar dele a cópia mais nova e reinicie o painel.`);
    if (nome === 'usuarios.json') console.error('Se o usuarios.json não tiver conserto, apague-o: o admin volta com a PAINEL_SENHA do .env (ou com uma senha nova, mostrada aqui no log).');
    if (nome === 'sessoes.json' || nome === 'ponto-sessoes.json') console.error(`O ${nome} só guarda quem está com o painel (ou o app do ponto) aberto: pode apagá-lo, e todo mundo entra de novo.`);
    if (nome === 'ponto-senhas.json') console.error('Se o ponto-senhas.json não tiver conserto, apague-o: o RH gera uma senha nova para cada funcionário na central (Funcionários).');
    if (nome.startsWith('cliente-')) console.error(`O ${nome} é do Portal do cliente: apagado, os clientes entram de novo (sessões) ou o admin cria os acessos de novo no Controle de Operação (acessos).`);
    process.exit(1);
  }
}

/* ---------- sistemas: dados e arquivos ---------- */
const prontos = SISTEMAS.filter(s => s.pronto);
const bancos = {}, arquivosDe = {}, ouvintes = {}; // ouvintes: resposta aberta → chave da sessão dela
for (const s of prontos) {
  bancos[s.id] = semDefeito(() => criarBanco(DADOS, s));
  if (s.arquivos) arquivosDe[s.id] = criarArquivos(DADOS, s.id);
  ouvintes[s.id] = new Map();
}
const sistemaPorId = id => prontos.find(s => s.id === id);
const fonteBackup = s => ({ sis: s, banco: bancos[s.id], arquivos: arquivosDe[s.id] });

/* ---------- usuário e entradas ---------- */
const ARQ_USU = path.join(DADOS, 'usuarios.json');
const ARQ_SES = path.join(DADOS, 'sessoes.json');
let usuarios = semDefeito(() => lerJSON(ARQ_USU, []));
let sessoes = semDefeito(() => lerJSON(ARQ_SES, {}));
// app do ponto: senhas (scrypt) e sessões dos celulares fora do rh.json, que vai inteiro para a central
const ARQ_SENHAS_PONTO = path.join(DADOS, 'ponto-senhas.json'); // { <funcionarioId>: { hash, sal, trocar, em } }
const ARQ_SES_PONTO = path.join(DADOS, 'ponto-sessoes.json'); // { sha256(token): { fid, ate } }
const senhasPonto = semDefeito(() => lerJSON(ARQ_SENHAS_PONTO, {}));
const sessoesPonto = semDefeito(() => lerJSON(ARQ_SES_PONTO, {}));
// Portal do cliente: acessos (scrypt) e sessões fora do operacao.json, como as do ponto
const ARQ_ACESSOS_CLIENTE = path.join(DADOS, 'cliente-acessos.json'); // { <usuario>: { cliente, hash, sal, ativo, em, por } }
const ARQ_SES_CLIENTE = path.join(DADOS, 'cliente-sessoes.json'); // { sha256(token): { usuario, ate } }
const acessosCliente = semDefeito(() => lerJSON(ARQ_ACESSOS_CLIENTE, {}));
const sessoesCliente = semDefeito(() => lerJSON(ARQ_SES_CLIENTE, {}));
// scrypt assíncrono: conferir uma senha não trava o servidor para os outros
const hashSenha = (senha, sal) => new Promise((ok, falha) => crypto.scrypt(String(senha), sal, 32, (e, b) => e ? falha(e) : ok(b.toString('hex'))));
async function novaSenha(u, senha) { const sal = crypto.randomBytes(16).toString('hex'); u.hash = await hashSenha(senha, sal); u.sal = sal; }
async function senhaConfere(u, senha) {
  const a = Buffer.from(await hashSenha(senha, u.sal), 'hex'), b = Buffer.from(u.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ---------- carga inicial (só depois de ler tudo: com um arquivo com defeito, nada é gravado) ---------- */
for (const s of prontos) {
  const arqCarga = path.join(CARGA, s.id + '.json');
  if (!fs.existsSync(arqCarga)) continue;
  if (bancos[s.id].existia) { console.log(`Carga de ${s.nome} ignorada: o sistema já tem dados. (${arqCarga})`); continue; }
  let r;
  try { r = importarCarga(arqCarga, s, bancos[s.id], arquivosDe[s.id]); } catch (e) {
    console.error(`Carga de ${s.nome} não entrou: ${e.message}. Nada dela foi gravado; o arquivo continua em ${arqCarga}. Conserte e reinicie o painel.`);
    continue;
  }
  console.log(`Carga de ${s.nome}: ${r.registros} registros e ${r.arquivos} arquivos.`);
  try {
    const guardada = path.join(DADOS, `carga-importada-${s.id}-${new Date().toISOString().slice(0, 10)}.json`);
    fs.copyFileSync(arqCarga, guardada);
    fs.chmodSync(guardada, 0o600);
    fs.unlinkSync(arqCarga);
  } catch (e) { console.error(`A carga de ${s.nome} entrou, mas não consegui tirá-la de ${arqCarga}: ${e.message}`); }
}
// Financeiro: as empresas que existem desde o começo. Só quando a coleção ainda não estava no arquivo: quem tirou uma não a vê voltar
if (bancos.financeiro && bancos.financeiro.novas.includes('empresas') && !bancos.financeiro.lista('empresas').length) {
  bancos.financeiro.aplicarLote(require('./financeiro').EMPRESAS_INICIAIS.map(([id, nome]) => ({ tipo: 'set', col: 'empresas', obj: { id, nome, ativa: true } })));
  bancos.financeiro.gravarAgora();
}
function limparLixeiras() { for (const id in arquivosDe) arquivosDe[id].limparLixeira(); }
limparLixeiras();
setInterval(limparLixeiras, 86400000).unref();

/* ---------- histórico de alterações (historico.js): toda gravação depois da carga inicial ---------- */
const historico = require('./historico').criarHistorico(DADOS);
for (const id in bancos) bancos[id].histOuvir(historico.registrar);

if (!usuarios.length) {
  const senha = process.env.PAINEL_SENHA || crypto.randomBytes(9).toString('base64url');
  const admin = { usuario: 'admin', nome: 'Administrador', admin: true, criadoEm: new Date().toISOString() };
  admin.sal = crypto.randomBytes(16).toString('hex');
  admin.hash = crypto.scryptSync(String(senha), admin.sal, 32).toString('hex'); // na subida, antes de abrir a porta
  usuarios.push(admin);
  gravarJSON(ARQ_USU, usuarios);
  if (!process.env.PAINEL_SENHA) console.log('Usuário admin criado. Senha: ' + senha);
}
const chaveSessao = tok => crypto.createHash('sha256').update(tok).digest('hex');
function cookies(req) {
  const out = {};
  for (const parte of String(req.headers.cookie || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0) out[parte.slice(0, i).trim()] = decodeURIComponent(parte.slice(i + 1).trim());
  }
  return out;
}
function sessaoDe(req) {
  const tok = cookies(req).painel;
  if (!tok) return null;
  const s = sessoes[chaveSessao(tok)];
  if (!s || s.ate < Date.now()) return null;
  const u = usuarios.find(x => x.usuario === s.usuario);
  return u && usuAtivo(u) ? { tok, u } : null;
}
const viaHttps = req => String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
const cookieSessao = (req, tok, maxAge) => `painel=${tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${viaHttps(req) ? '; Secure' : ''}`;
// atrás do nginx vale o endereço que o próprio nginx mandou; o que o navegador escreve nesses cabeçalhos não conta
function ipDe(req) {
  const direto = req.socket.remoteAddress || '';
  if (!/^(::1|127\.|::ffff:127\.)/.test(direto)) return direto;
  const real = String(req.headers['x-real-ip'] || '').trim();
  if (real) return real;
  const lista = String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean);
  return lista.length ? lista[lista.length - 1] : direto;
}
const tentativas = new Map(); // no máximo 8 senhas erradas a cada 15 minutos por endereço

/* ---------- avisos ao vivo ---------- */
const sessaoValida = chave => { const x = sessoes[chave]; return !!x && x.ate >= Date.now(); };
/* Estoque: o saldo muda quando o Estoque grava, quando o DECONTO grava abastecimento/manutenção/caminhão
   e quando o Controle grava manutenção. Um canal só por página: o servidor manda { tipo: 'estoque' } aos
   ouvintes dos três e cada página busca /estoque/api/saldos de novo (o DECONTO busca também /frota/api/compras-frete). */
const { calcularSaldos } = require('./estoque');
const MEXE_NO_ESTOQUE = { estoque: null, frota: ['abastecimentos', 'manutencoes', 'caminhoes'], operacao: ['manutencoes'] };
function mexeNoEstoque(sisId, msg) {
  if (!bancos.estoque || !(sisId in MEXE_NO_ESTOQUE)) return false;
  const cols = MEXE_NO_ESTOQUE[sisId];
  return !cols || (msg.tipo === 'lote' ? msg.ops : [msg]).some(op => op && cols.includes(op.col));
}
/* DECONTO, aba FRETES BERTOLINI: as compras do sistema Compras que o frete leva. Uma compra é uma NF: os materiais da mesma NF
   são vários movimentos de entrada, juntados pelo fornecedor (o id do cadastro; sem ele, o nome sem maiúsculas, acentos e
   espaços) e pelo número da NF; sem NF, o movimento é uma compra sozinho. O frete guarda a chave (compraChave). Vão só as que
   precisam de frete ou já têm um frete, e só o que a aba mostra: nada de preço por unidade nem de saldo do estoque. */
const semAcento = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f\s]/g, '').toLowerCase();
function comprasFrete(est, fin, fretes) {
  const nomes = l => new Map(l.map(x => [x.id, x.nome]));
  const mats = nomes(est.lista('materiais')), forns = nomes(est.lista('fornecedores')), emps = nomes(fin ? fin.lista('empresas') : []);
  const ligadas = new Set(fretes.map(r => r.compraChave)), porChave = new Map();
  const movs = est.lista('movimentos').filter(x => x.tipo === 'entrada').sort((a, b) => String(a.criadoEm || '').localeCompare(String(b.criadoEm || '')) || String(a.id).localeCompare(String(b.id)));
  for (const x of movs) {
    const nf = String(x.nota || '').trim(), q = Number(x.qtd), vu = Number(x.valorUnit);
    const chave = nf ? (x.fornecedorId ? 'f:' + x.fornecedorId : 'n:' + semAcento(x.fornecedor)) + '|' + nf.toLowerCase() : 'm:' + x.id;
    if (!porChave.has(chave)) porChave.set(chave, { chave, data: '', nf, fornecedor: '', empresa: '', valor: 0, materiais: [], arquivo: '', precisaFrete: false });
    const c = porChave.get(chave), mat = mats.get(x.materialId);
    if (typeof x.data === 'string' && x.data && (!c.data || x.data < c.data)) c.data = x.data;
    c.fornecedor = c.fornecedor || forns.get(x.fornecedorId) || String(x.fornecedor || '');
    c.empresa = c.empresa || emps.get(x.empresaId) || String(x.empresa || '');
    if (q > 0 && vu > 0) c.valor += q * vu;
    if (mat && !c.materiais.includes(mat)) c.materiais.push(mat);
    if (!c.arquivo && x.arquivo && typeof x.arquivo.id === 'string') c.arquivo = x.arquivo.id;
    if (x.precisaFrete === true) c.precisaFrete = true;
  }
  return [...porChave.values()].filter(c => c.precisaFrete || ligadas.has(c.chave))
    .map(c => Object.assign(c, { valor: Math.round(c.valor * 100) / 100, materiais: c.materiais.sort((a, b) => a.localeCompare(b, 'pt-BR')) }))
    .sort((a, b) => a.data.localeCompare(b.data) || a.chave.localeCompare(b.chave));
}
/* Financeiro, aba Fretes: os fretes do DECONTO (financeiro.js dá o caminhão, o motorista e a empresa) com a compra de cada um e a
   mesma conta da aba FRETES BERTOLINI: o valor da compra, os fretes dela que não foram cancelados e o saldo */
function fretesComCompra(fretes) {
  const todos = bancos.frota ? bancos.frota.lista('fretes') : [], cent = v => Math.round((Number(v) || 0) * 100);
  const compras = new Map((bancos.estoque ? comprasFrete(bancos.estoque, bancos.financeiro, todos) : []).map(c => [c.chave, c]));
  return fretes.map(({ compraChave, ...f }) => {
    const c = compraChave && compras.get(compraChave);
    if (!c) return Object.assign(f, { compra: null });
    const soma = todos.filter(x => x.compraChave === compraChave && x.situacao !== 'cancelado').reduce((t, x) => t + cent(x.valor), 0);
    return Object.assign(f, { compra: { nf: c.nf, fornecedor: c.fornecedor, valor: c.valor, fretes: soma / 100, saldo: (cent(c.valor) - soma) / 100 || 0 } }); // || 0: sem o -0
  });
}
// Financeiro: as contas automáticas mudam quando o Controle, o DECONTO ou o Estoque gravam (financeiro.js)
const { calcularFinanceiro, fluxoDoMes, avisoPainel, mexeNoFinanceiro, operacaoRecebida } = require('./financeiro');
const { diaRecebido } = require('./financeiro'); // receita do DECONTO
const contasFinanceiro = () => {
  const de = id => (bancos[id] ? bancos[id].todos() : undefined);
  return calcularFinanceiro({ financeiro: de('financeiro'), frota: de('frota'), operacao: de('operacao'), estoque: de('estoque'), rh: de('rh') }, noFuso(new Date()).data);
};
function avisar(sisId, msg) {
  mandarAviso(sisId, msg);
  if (mexeNoEstoque(sisId, msg)) for (const id in MEXE_NO_ESTOQUE) if (ouvintes[id]) mandarAviso(id, { tipo: 'estoque' });
  if (ouvintes.financeiro && mexeNoFinanceiro(sisId, msg)) mandarAviso('financeiro', { tipo: 'financeiro' });
}
function mandarAviso(sisId, msg) {
  const linha = 'data: ' + JSON.stringify(msg) + '\n\n';
  for (const [res, chave] of ouvintes[sisId]) {
    if (!sessaoValida(chave)) { ouvintes[sisId].delete(res); res.end(); continue; } // a entrada saiu ou venceu
    try { res.write(linha); } catch (e) { ouvintes[sisId].delete(res); }
  }
}
// quem sai (ou é derrubado pela troca de senha) para de receber na hora
function fecharOuvintes(chaves) {
  for (const id in ouvintes) for (const [res, chave] of ouvintes[id]) if (chaves.has(chave)) { ouvintes[id].delete(res); res.end(); }
}
setInterval(() => { for (const id in ouvintes) for (const res of ouvintes[id].keys()) { try { res.write(': ping\n\n'); } catch (e) { ouvintes[id].delete(res); } } }, 25000).unref();

/* ---------- respostas ---------- */
const SEGURANCA = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' };
function enviar(res, status, corpo, tipo, extra) {
  res.writeHead(status, Object.assign({ 'Content-Type': tipo, 'Cache-Control': 'no-store' }, SEGURANCA, extra || {}));
  res.end(corpo);
}
const json = (res, status, obj, extra) => enviar(res, status, JSON.stringify(obj), 'application/json; charset=utf-8', extra);
const redirecionar = (res, para, status = 302) => { res.writeHead(status, Object.assign({ Location: para, 'Cache-Control': 'no-store' }, SEGURANCA)); res.end(); };
const html = (res, status, corpo) => enviar(res, status, corpo, 'text/html; charset=utf-8');
function lerBruto(req, limite) {
  return new Promise((ok, falha) => {
    let tam = 0, parou = false;
    const partes = [];
    req.on('data', c => { if (parou) return; tam += c.length; if (tam > limite) { parou = true; falha({ status: 413 }); } else partes.push(c); });
    req.on('end', () => { if (!parou) ok(Buffer.concat(partes)); });
    req.on('error', () => { if (!parou) falha({ status: 400 }); });
  });
}
async function lerJSONCorpo(req, limite) {
  const buf = await lerBruto(req, limite);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch (e) { throw { status: 400 }; }
}
// O arquivo só ganha o cabeçalho 200 depois de aberto e conferido; se der erro antes disso
// (apagado nesse meio tempo, pasta no lugar), é 404; se der no meio do envio, corta a resposta.
function mandarArquivo(res, a) {
  const leitor = fs.createReadStream(a.caminho);
  leitor.on('error', () => { if (!res.headersSent) json(res, 404, { erro: 'Arquivo não encontrado.' }); else res.destroy(); });
  leitor.on('open', fd => fs.fstat(fd, (e, info) => {
    if (leitor.destroyed || res.headersSent) return;
    if (e || !info.isFile()) return leitor.destroy(e || new Error('não é um arquivo'));
    res.writeHead(200, Object.assign({ 'Content-Type': a.tipo, 'Content-Length': info.size, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(a.nome)}`, 'Cache-Control': 'private, max-age=86400' }, SEGURANCA));
    leitor.pipe(res);
  }));
  res.on('close', () => leitor.destroy());
}
const PAGINA_404 = '<!doctype html><meta charset="utf-8"><title>Não encontrado</title><p style="font-family:system-ui;padding:24px">Não encontrado. <a href="/">Voltar ao Painel Deconto</a></p>';

// Só responde 200 depois que os dados estão no disco. Se a gravação falhar (o banco já escreveu o
// erro no log), a memória já voltou ao que está no disco.
const NAO_GRAVOU = { erro: 'O servidor não conseguiu gravar. Nada foi gravado; tente de novo.' };
async function gravou(banco) {
  try { await banco.salvar(); return true; } catch (e) { return false; }
}

/* ---------- RH: ponto ---------- */
// O dia e a hora do ponto são os de Xanxerê, qualquer que seja o fuso da VM.
const FUSO_PONTO = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function noFuso(d) {
  const p = Object.fromEntries(FUSO_PONTO.formatToParts(d).map(x => [x.type, x.value]));
  return { data: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}
const dataOk = s => { const d = new Date(String(s) + 'T00:00:00Z'); return /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && !isNaN(d) && d.toISOString().slice(0, 10) === s; };
const horaOk = s => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s));
const idPonto = (pre = 'pt-') => pre + crypto.randomBytes(12).toString('hex');
// o que o RH corrige: o ponto (entrada ou saída) e a marcação da jornada (a situação)
const CORRIGE = {
  pontos: { pre: 'pt-', campo: 'tipo', ok: v => v === 'entrada' || v === 'saida', erro: 'Confira se é entrada ou saída, a data e a hora.' },
  marcacoes: { pre: 'mc-', campo: 'situacao', ok: v => Object.hasOwn(jornada.SITUACOES, String(v)), erro: 'Confira a situação, a data e a hora.' },
};
/* Correção ou inclusão feita pelo RH: o original não muda; o registro novo aponta para ele (substitui)
   e guarda a justificativa, quem fez e quando. Devolve { registro } ou { status, erro }. */
function correcaoDoRH(banco, col, corpo, u) {
  const c = CORRIGE[col];
  const justificativa = String(corpo.justificativa || '').trim().slice(0, 500);
  if (!justificativa) return { status: 400, erro: 'Escreva a justificativa.' };
  let alvo = null;
  if (corpo.substitui != null) {
    alvo = banco.pegar(col, String(corpo.substitui));
    if (!alvo) return { status: 404, erro: 'Registro não encontrado.' };
    if (banco.lista(col).some(p => p.substitui === alvo.id)) return { status: 409, erro: 'Esse registro já foi corrigido. Corrija o registro mais novo.' };
  }
  const funcionarioId = alvo ? alvo.funcionarioId : String(corpo.funcionarioId || '');
  if (!banco.pegar('funcionarios', funcionarioId)) return { status: 404, erro: 'Funcionário não encontrado.' };
  const registro = { id: idPonto(c.pre), funcionarioId, origem: 'rh', justificativa, por: u.usuario, alteradoEm: new Date().toISOString() };
  if (alvo) registro.substitui = alvo.id;
  if (alvo && corpo.anulado === true) registro.anulado = true;
  else {
    if (!c.ok(corpo[c.campo]) || !dataOk(corpo.data) || !horaOk(corpo.hora)) return { status: 400, erro: c.erro };
    Object.assign(registro, { [c.campo]: corpo[c.campo], data: corpo.data, hora: corpo.hora });
    // a foto e o local continuam sendo os do toque no celular
    if (alvo) for (const k of ['foto', 'lat', 'lon', 'precisao']) if (alvo[k] != null) registro[k] = alvo[k];
  }
  return { registro };
}
// registros que valem (pontos ou marcações): sem os que foram corrigidos (outro aponta para eles) e sem os anulados
function pontosQueValem(pontos) {
  const trocados = new Set(pontos.map(p => p.substitui).filter(Boolean));
  return pontos.filter(p => !trocados.has(p.id) && !p.anulado);
}
const ordemPonto = (a, b) => (a.data + a.hora).localeCompare(b.data + b.hora) || String(a.em || a.alteradoEm).localeCompare(String(b.em || b.alteradoEm));
/* App do ponto: o funcionário entra com CPF e senha; a sessão é o cookie "ponto" (só em /ponto),
   nada a ver com a do painel. Desligado, apagado ou sem senha perde a sessão na hora. */
const DIAS_SESSAO_PONTO = 180;
const cpfLimpo = v => String(v == null ? '' : v).replace(/\D/g, '');
const cookiePonto = (req, tok, maxAge) => `ponto=${tok}; Path=/ponto; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${viaHttps(req) ? '; Secure' : ''}`;
function sessaoPonto(req) {
  const tok = cookies(req).ponto, chave = tok && chaveSessao(tok), s = chave && sessoesPonto[chave];
  if (!s || s.ate < Date.now() || !bancos.rh) return null;
  const f = bancos.rh.pegar('funcionarios', s.fid), acesso = senhasPonto[s.fid];
  return f && f.situacao !== 'desligado' && acesso ? { chave, f, acesso } : null;
}
function derrubarCelulares(fid, menos) {
  let n = 0;
  for (const [k, x] of Object.entries(sessoesPonto)) if (x.fid === fid && k !== menos) { delete sessoesPonto[k]; n++; }
  gravarJSON(ARQ_SES_PONTO, sessoesPonto);
  return n;
}
const tentativasPonto = new Map(); // 'ip …' e 'cpf …' → { n, ate }: 5 senhas erradas seguidas esperam 15 minutos
setInterval(() => { const agora = Date.now(); for (const [k, t] of tentativasPonto) if (t.ate <= agora) tentativasPonto.delete(k); }, 15 * 60000).unref();
// senha inicial: 8 letras e números, sem os que se confundem (0/o, 1/l/i), fácil de digitar no celular
const LETRAS_SENHA = 'abcdefghjkmnpqrstuvwxyz23456789';
const senhaInicial = () => Array.from({ length: 8 }, () => LETRAS_SENHA[crypto.randomInt(LETRAS_SENHA.length)]).join('');
// os arquivos do app instalável, sem login (ícones desenhados pelo Chrome a partir da MARCA de paginas.js)
const ARQS_PONTO = {
  'manifest.webmanifest': [MANIFEST_PONTO, 'application/manifest+json; charset=utf-8'],
  'sw.js': [SW_PONTO, 'text/javascript; charset=utf-8'],
  'icone-192.png': [fs.readFileSync(path.join(PASTA, 'icones', 'icone-192.png')), 'image/png'],
  'icone-512.png': [fs.readFileSync(path.join(PASTA, 'icones', 'icone-512.png')), 'image/png'],
};
const SAIU_PONTO = 'Entre de novo no app do ponto com o seu CPF e a senha.';
const PONTO_MUDOU = 'Este endereço do ponto não vale mais. Use o app do ponto em /ponto/ e entre com o seu CPF e a senha que o RH passou.';
// o botão alterna sozinho: depois de uma entrada de hoje vem a saída; esqueceu a saída ontem, hoje começa com entrada
function estadoPonto(f) {
  const hoje = noFuso(new Date()).data; // um registro do RH com data no futuro não conta
  const meus = pontosQueValem(bancos.rh.lista('pontos')).filter(p => p.funcionarioId === f.id && p.data <= hoje).sort(ordemPonto);
  const ult = meus[meus.length - 1] || null;
  const est = { nome: f.nome, ultimo: ult && { tipo: ult.tipo, data: ult.data, hora: ult.hora }, proximo: ult && ult.tipo === 'entrada' && ult.data === hoje ? 'saida' : 'entrada', agora: Date.now() };
  // motorista com controle de jornada: a situação de agora (depois da Entrada de hoje)
  if (f.controlaJornada === true) {
    const deHoje = l => l.filter(p => p.funcionarioId === f.id && p.data === hoje);
    est.controlaJornada = true;
    est.jornada = est.proximo === 'saida' ? jornada.situacaoAgora(deHoje(meus), deHoje(pontosQueValem(bancos.rh.lista('marcacoes')))) : null;
  }
  // EPI que o RH entregou e o funcionário ainda não confirmou (Recebi: confirmarEpi)
  const confirmadas = new Set(bancos.rh.lista('confirmacoesepi').map(c => c.entregaId));
  est.epis = bancos.rh.lista('entregas').filter(e => e.funcionarioId === f.id && !confirmadas.has(e.id)).sort((a, b) => String(a.data).localeCompare(String(b.data)))
    .map(e => ({ id: e.id, epi: e.epi, ca: e.ca, quantidade: e.quantidade, data: e.data, motivo: e.motivo }));
  return est;
}
// Dois toques em menos de 1 minuto (outra aba, resposta perdida no 3G) não viram entrada e saída.
// PONTO_INTERVALO_S só existe para os testes baterem entrada e saída seguidas.
const INTERVALO_PONTO = Number(process.env.PONTO_INTERVALO_S || 60) * 1000;
const PONTOS_POR_DIA = 12; // um link vazado não enche o disco com fotos
const LIMITE_FOTO = 3 * 1024 * 1024;
const PNG_INICIO = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const FOTO_OK = { 'image/jpeg': b => b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF, 'image/png': b => b.subarray(0, 8).equals(PNG_INICIO) };
const numeroAte = (v, max) => { const s = String(v == null ? '' : v).trim(), n = Number(s); return s && Number.isFinite(n) && Math.abs(n) <= max ? n : null; };
/* /ponto/...: o app do ponto. Só olha o cookie "ponto" (nunca o do painel) e só registra o ponto
   do próprio funcionário. */
async function rotaPonto(req, res, rota, metodo) {
  if (rota === '/ponto') return redirecionar(res, '/ponto/', 301);
  const qual = rota.slice('/ponto/'.length);
  if (metodo === 'GET' && Object.hasOwn(ARQS_PONTO, qual)) return enviar(res, 200, ARQS_PONTO[qual][0], ARQS_PONTO[qual][1]);
  const ses = sessaoPonto(req);
  if (qual === '' && metodo === 'GET') return html(res, 200, ses ? paginaPonto(Object.assign(estadoPonto(ses.f), { trocar: !!ses.acesso.trocar })) : paginaPontoEntrar());
  if (qual === 'checklist' && metodo === 'GET') return ses && !ses.acesso.trocar && bancos.frota ? html(res, 200, paginaChecklist(checklist.estadoChecklist(dadosChecklist(), ses.f))) : redirecionar(res, '/ponto/');
  if (qual === 'despesa' && metodo === 'GET') return ses && !ses.acesso.trocar && bancos.financeiro ? html(res, 200, paginaDespesa({ tipos: TIPOS_DESPESA })) : redirecionar(res, '/ponto/');
  const acao = metodo === 'POST' && ['entrar', 'senha', 'sair', 'registrar', 'checklist', 'marcar', 'epi', 'despesa'].includes(qual) ? qual : null;
  if (!acao) {
    req.resume();
    // o link pessoal da fase 1 (/ponto/<token>) não vale mais: manda usar o app
    return metodo === 'GET' ? html(res, 410, paginaPontoMudou()) : json(res, 410, { erro: PONTO_MUDOU });
  }
  if (acao !== 'registrar' && !String(req.headers['content-type'] || '').startsWith('application/json')) { req.resume(); return json(res, 415, { erro: 'Formato inválido.' }); }
  if (acao === 'entrar') {
    const corpo = (await lerJSONCorpo(req, 10000)) || {}, cpf = cpfLimpo(corpo.cpf), ip = ipDe(req), agora = Date.now();
    // CPF que não tem 11 números conta junto: um corpo cheio de números não vira uma chave nova a cada pedido
    const chaves = ['ip ' + ip, 'cpf ' + (cpf.length === 11 ? cpf : '?')];
    if (chaves.some(k => { const t = tentativasPonto.get(k); return t && t.ate > agora && t.n >= 5; })) return json(res, 429, { erro: 'Muitas senhas erradas. Espere 15 minutos e tente de novo.' });
    // conta já aqui, antes do scrypt: pedidos ao mesmo tempo não passam do limite
    for (const k of chaves) {
      let t = tentativasPonto.get(k);
      if (!t || t.ate <= agora) tentativasPonto.set(k, t = { n: 0, ate: 0 });
      t.n++; t.ate = agora + 15 * 60000;
    }
    let f = null;
    for (const x of cpf.length === 11 ? bancos.rh.lista('funcionarios') : []) {
      if (x.situacao !== 'desligado' && cpfLimpo(x.cpf) === cpf && senhasPonto[x.id] && await senhaConfere(senhasPonto[x.id], corpo.senha || '')) { f = x; break; }
    }
    if (!f) return json(res, 401, { erro: 'CPF ou senha errados.' });
    tentativasPonto.delete('ip ' + ip);
    tentativasPonto.delete('cpf ' + cpf);
    const tok = crypto.randomBytes(32).toString('base64url');
    for (const [k, x] of Object.entries(sessoesPonto)) if (!x || x.ate < agora) delete sessoesPonto[k];
    sessoesPonto[chaveSessao(tok)] = { fid: f.id, ate: agora + DIAS_SESSAO_PONTO * 86400000 };
    gravarJSON(ARQ_SES_PONTO, sessoesPonto);
    return json(res, 200, { ok: true, trocar: !!senhasPonto[f.id].trocar }, { 'Set-Cookie': cookiePonto(req, tok, DIAS_SESSAO_PONTO * 86400) });
  }
  if (acao === 'sair') {
    req.resume();
    const tok = cookies(req).ponto;
    if (tok && sessoesPonto[chaveSessao(tok)]) { delete sessoesPonto[chaveSessao(tok)]; gravarJSON(ARQ_SES_PONTO, sessoesPonto); }
    return json(res, 200, { ok: true }, { 'Set-Cookie': cookiePonto(req, '', 0) });
  }
  if (!ses) { req.resume(); return json(res, 401, { erro: SAIU_PONTO }); }
  if (acao === 'senha') {
    // só a troca obrigatória: quem pega um celular logado não toma a conta trocando a senha
    if (!ses.acesso.trocar) { req.resume(); return json(res, 403, { erro: 'A senha já foi trocada. Para uma senha nova, fale com o RH.' }); }
    const nova = String(((await lerJSONCorpo(req, 10000)) || {}).nova || '');
    if (nova.length < 6) return json(res, 400, { erro: 'A senha nova precisa ter pelo menos 6 letras ou números.' });
    if (await senhaConfere(ses.acesso, nova)) return json(res, 400, { erro: 'A senha nova precisa ser diferente da atual.' });
    await novaSenha(ses.acesso, nova);
    // o RH gerou outra senha ou derrubou este celular enquanto o scrypt rodava: essa vence
    if (senhasPonto[ses.f.id] !== ses.acesso || !sessoesPonto[ses.chave]) return json(res, 401, { erro: SAIU_PONTO });
    ses.acesso.trocar = false;
    gravarJSON(ARQ_SENHAS_PONTO, senhasPonto);
    derrubarCelulares(ses.f.id, ses.chave); // os outros celulares entram com a senha nova
    return json(res, 200, { ok: true });
  }
  if (ses.acesso.trocar) { req.resume(); return json(res, 403, { erro: 'Troque a senha antes de bater o ponto.' }); }
  if (acao === 'checklist') return enviarChecklist(req, res, ses.f);
  if (acao === 'marcar') return marcarJornada(req, res, ses.f);
  if (acao === 'epi') return confirmarEpi(req, res, ses.f);
  if (acao === 'despesa') return enviarDespesa(req, res, ses.f);
  const f = ses.f;
  const tipoFoto = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const lat = numeroAte(req.headers['x-lat'], 90), lon = numeroAte(req.headers['x-lon'], 180), precisao = numeroAte(req.headers['x-precisao'], 1e7);
  if (!FOTO_OK[tipoFoto]) { req.resume(); return json(res, 415, { erro: 'A foto precisa ser JPG ou PNG.' }); }
  if (Number(req.headers['content-length'] || 0) > LIMITE_FOTO) { req.resume(); return json(res, 413, { erro: 'A foto passa de 3 MB.' }); }
  if (lat == null || lon == null) { req.resume(); return json(res, 400, { erro: 'Sem a localização o ponto não é registrado. Permita a localização e tente de novo.' }); }
  const buf = await lerBruto(req, LIMITE_FOTO).catch(e => { if (e && e.status === 413) return null; throw e; });
  if (!buf) return json(res, 413, { erro: 'A foto passa de 3 MB.' });
  if (!buf.length) return json(res, 400, { erro: 'Sem a foto o ponto não é registrado. Tire a foto e tente de novo.' });
  if (!FOTO_OK[tipoFoto](buf)) return json(res, 415, { erro: 'Esse arquivo não é uma foto JPG ou PNG.' });
  // daqui até aplicar não há await: o segundo de dois toques ao mesmo tempo já vê o primeiro
  const agora = new Date(), { data, hora } = noFuso(agora), est = estadoPonto(f), tipo = est.proximo;
  const doCelular = bancos.rh.lista('pontos').filter(p => p.funcionarioId === f.id && p.origem === 'celular');
  const ult = doCelular.reduce((a, p) => (!a || p.em > a.em ? p : a), null);
  if (ult && agora - Date.parse(ult.em) < INTERVALO_PONTO) {
    return json(res, 409, { erro: `Você já registrou ${ult.tipo === 'saida' ? 'saída' : 'entrada'} às ${ult.hora}. Para registrar de novo, espere um minuto.`, ultimo: est.ultimo, proximo: est.proximo });
  }
  if (doCelular.filter(p => p.data === data).length >= PONTOS_POR_DIA) return json(res, 429, { erro: 'Hoje já são muitos registros pelo celular. Fale com o RH.' });
  const foto = arquivosDe.rh.guardar(buf, { nome: `ponto-${data}-${hora.replace(':', 'h')}.${tipoFoto === 'image/png' ? 'png' : 'jpg'}`, tipo: tipoFoto });
  const ponto = { id: idPonto(), funcionarioId: f.id, tipo, data, hora, em: agora.toISOString(), lat, lon, precisao: precisao == null || precisao < 0 ? null : Math.round(precisao), foto, origem: 'celular' };
  const op = bancos.rh.aplicar({ tipo: 'set', col: 'pontos', obj: ponto }, { quem: 'celular: ' + f.nome, origem: 'ponto' });
  if (!(await gravou(bancos.rh))) { arquivosDe.rh.apagarDeVez(foto.id); return json(res, 500, NAO_GRAVOU); }
  avisar('rh', op);
  return json(res, 200, { ok: true, tipo, data, hora, nome: f.nome, proximo: tipo === 'entrada' ? 'saida' : 'entrada' });
}

/* ---------- Jornada do motorista (app do ponto → RH) ----------
   Só quem tem "controla jornada" no cadastro, entre a Entrada de hoje e a Saída: a situação (Dirigindo,
   Espera…) com a hora do servidor e o GPS, sem foto. Mesmos limites do ponto: um toque por minuto e um
   teto por dia. A conta fica em jornada.js. */
const MARCACOES_POR_DIA = 40;
async function marcarJornada(req, res, f) {
  if (f.controlaJornada !== true) { req.resume(); return json(res, 403, { erro: 'O controle de jornada não está ligado para você. Fale com o RH.' }); }
  const corpo = (await lerJSONCorpo(req, 10000)) || {}, situacao = String(corpo.situacao || '');
  if (!Object.hasOwn(jornada.SITUACOES, situacao)) return json(res, 400, { erro: 'Situação inválida. Abra o app de novo.' });
  const lat = numeroAte(corpo.lat, 90), lon = numeroAte(corpo.lon, 180), precisao = numeroAte(corpo.precisao, 1e7);
  if (lat == null || lon == null) return json(res, 400, { erro: 'Sem a localização a situação não é marcada. Permita a localização e tente de novo.' });
  // daqui até aplicar não há await: o segundo de dois toques ao mesmo tempo já vê o primeiro
  const agora = new Date(), { data, hora } = noFuso(agora);
  if (estadoPonto(f).proximo !== 'saida') return json(res, 409, { erro: 'Registre a entrada antes de marcar a situação.' });
  const doCelular = bancos.rh.lista('marcacoes').filter(m => m.funcionarioId === f.id && m.origem === 'celular');
  const ult = doCelular.reduce((a, m) => (!a || m.em > a.em ? m : a), null);
  if (ult && agora - Date.parse(ult.em) < INTERVALO_PONTO) return json(res, 409, { erro: `Você já marcou ${jornada.SITUACOES[ult.situacao]} às ${ult.hora}. Para marcar de novo, espere um minuto.` });
  if (doCelular.filter(m => m.data === data).length >= MARCACOES_POR_DIA) return json(res, 429, { erro: 'Hoje já são muitas marcações pelo celular. Fale com o RH.' });
  const m = { id: idPonto('mc-'), funcionarioId: f.id, situacao, data, hora, em: agora.toISOString(), lat, lon, precisao: precisao == null || precisao < 0 ? null : Math.round(precisao), origem: 'celular' };
  const op = bancos.rh.aplicar({ tipo: 'set', col: 'marcacoes', obj: m }, { quem: 'celular: ' + f.nome, origem: 'jornada' });
  if (!(await gravou(bancos.rh))) return json(res, 500, NAO_GRAVOU);
  avisar('rh', op);
  return json(res, 200, { ok: true, situacao, data, hora });
}

/* ---------- EPI: o funcionário confirma no app do ponto o que o RH entregou ----------
   "Recebi" grava a hora do servidor e o GPS; com a entrada por CPF e senha, vale como assinatura na ficha
   de EPI (NR-6 aceita sistema eletrônico). Só a entrega dele, uma confirmação por entrega e um teto por dia. */
const CONFIRMACOES_EPI_POR_DIA = 30;
async function confirmarEpi(req, res, f) {
  const corpo = (await lerJSONCorpo(req, 10000)) || {};
  // daqui até aplicar não há await: dois toques ao mesmo tempo não viram duas confirmações
  const e = bancos.rh.pegar('entregas', String(corpo.entregaId || ''));
  if (!e || e.funcionarioId !== f.id) return json(res, 404, { erro: 'Essa entrega não está mais no RH. Abra o app de novo.' });
  const minhas = bancos.rh.lista('confirmacoesepi').filter(c => c.funcionarioId === f.id), ja = minhas.find(c => c.entregaId === e.id);
  if (ja) { const q = noFuso(new Date(ja.em)); return json(res, 409, { erro: `Você já confirmou essa entrega em ${q.data.split('-').reverse().join('/')} às ${q.hora}.` }); }
  const lat = numeroAte(corpo.lat, 90), lon = numeroAte(corpo.lon, 180), precisao = numeroAte(corpo.precisao, 1e7);
  if (lat == null || lon == null) return json(res, 400, { erro: 'Sem a localização o recebimento não é confirmado. Permita a localização e tente de novo.' });
  const agora = new Date(), { data, hora } = noFuso(agora);
  if (minhas.filter(c => agora - Date.parse(c.em) < 86400000).length >= CONFIRMACOES_EPI_POR_DIA) return json(res, 429, { erro: 'Hoje já são muitas confirmações pelo celular. Fale com o RH.' });
  const c = { id: idPonto('ce-'), entregaId: e.id, funcionarioId: f.id, em: agora.toISOString(), lat, lon, precisao: precisao == null || precisao < 0 ? null : Math.round(precisao) };
  const op = bancos.rh.aplicar({ tipo: 'set', col: 'confirmacoesepi', obj: c }, { quem: 'celular: ' + f.nome, origem: 'epi' });
  if (!(await gravou(bancos.rh))) return json(res, 500, NAO_GRAVOU);
  avisar('rh', op);
  return json(res, 200, { ok: true, entregaId: e.id, data, hora });
}

/* ---------- Checklist antes da operação (app do ponto → DECONTO) ----------
   O motorista manda pelo app do ponto (sessão do ponto); o servidor grava em nome dele, com a hora daqui,
   nas coleções checklists e pendencias do DECONTO (só o servidor grava). As fotos são arquivos do DECONTO.
   A tela dele só leva os caminhões ativos e os modelos (checklist.estadoChecklist). */
const LIMITE_CHECKLIST = 12 * 1024 * 1024; // o corpo inteiro, com as fotos em base64
const CHECKLISTS_POR_DIA = 10; // um celular perdido não enche o disco com fotos
const dadosChecklist = () => ({ caminhoes: bancos.frota.lista('caminhoes'), motoristas: bancos.frota.lista('motoristas'), config: bancos.frota.pegar('config', 'checklist'), caminhoesControle: bancos.operacao ? bancos.operacao.lista('caminhoes') : [] });
const comprovanteChecklist = c => ({ ok: true, id: c.id, placa: c.placa, data: c.data, hora: c.hora, pendencias: c.itens.filter(i => i.resp === 'nok').length });
async function enviarChecklist(req, res, f) {
  if (!bancos.frota) { req.resume(); return json(res, 404, { erro: 'Não encontrado.' }); }
  const corpo = (await lerJSONCorpo(req, LIMITE_CHECKLIST).catch(e => { if (e && e.status === 413) return 413; throw e; })) || {};
  if (corpo === 413) return json(res, 413, { erro: 'As fotos passam do limite de 12 MB. Tire as fotos de novo e envie.' });
  // a resposta se perdeu e o celular mandou de novo: o mesmo comprovante, sem gravar outra vez
  const ja = bancos.frota.pegar('checklists', String(corpo.id || ''));
  if (ja) return ja.funcionarioId === f.id ? json(res, 200, comprovanteChecklist(ja)) : json(res, 409, { erro: 'Envio inválido. Abra o checklist de novo.' });
  const est = checklist.estadoChecklist(dadosChecklist(), f), cam = est.caminhoes.find(c => c.id === corpo.caminhaoId);
  if (!cam) return json(res, 404, { erro: 'Esse caminhão não está mais na frota. Abra o checklist de novo.' });
  const modelos = est.modelos.filter(m => cam.modelos.includes(m.id));
  if (!modelos.length) return json(res, 400, { erro: 'Esse caminhão está sem checklist. Fale com o escritório.' });
  const lido = checklist.lerEnvio(corpo, modelos, { FOTO_OK, LIMITE_FOTO });
  if (lido.erro) return json(res, lido.status, { erro: lido.erro });
  // daqui até aplicar não há await: dois envios iguais ao mesmo tempo não viram dois
  const agora = new Date(), { data, hora } = noFuso(agora), em = agora.toISOString();
  if (bancos.frota.lista('checklists').filter(x => x.funcionarioId === f.id && x.data === data).length >= CHECKLISTS_POR_DIA) return json(res, 429, { erro: 'Hoje já são muitos checklists pelo celular. Fale com o escritório.' });
  const placa = checklist.normPlaca(bancos.frota.pegar('caminhoes', cam.id).placa);
  const quem = { funcionarioId: f.id, motorista: f.nome, motoristaId: checklist.ligarMotorista(f, bancos.frota.lista('motoristas')) };
  const fotos = [];
  const itens = lido.itens.map(it => {
    const x = { modelo: it.modelo, id: it.id, texto: it.texto, resp: it.resp };
    if (it.buf) {
      x.comentario = it.comentario;
      x.foto = arquivosDe.frota.guardar(it.buf, { nome: `checklist-${placa}-${data}-${it.id}.${it.tipo === 'image/png' ? 'png' : 'jpg'}`, tipo: it.tipo });
      fotos.push(x.foto.id);
    }
    return x;
  });
  const reg = Object.assign({ id: lido.id, caminhaoId: cam.id, placa, data, hora, em }, quem, { lat: lido.lat, lon: lido.lon, precisao: lido.precisao, km: lido.km, horimetro: lido.horimetro, modelos: modelos.map(m => m.id), itens, origem: 'celular' });
  const pendencias = itens.filter(x => x.foto).map(x => Object.assign({ id: 'pd-' + crypto.randomBytes(12).toString('hex'), checklistId: reg.id, caminhaoId: cam.id, placa, modelo: x.modelo, itemId: x.id, item: x.texto, comentario: x.comentario, foto: x.foto, data, hora, em }, quem));
  const ops = bancos.frota.aplicarLote([{ tipo: 'set', col: 'checklists', obj: reg }, ...pendencias.map(p => ({ tipo: 'set', col: 'pendencias', obj: p }))], { quem: 'celular: ' + f.nome, origem: 'checklist' });
  if (!ops || !(await gravou(bancos.frota))) { fotos.forEach(id => arquivosDe.frota.apagarDeVez(id)); return json(res, 500, NAO_GRAVOU); }
  avisar('frota', { tipo: 'lote', ops });
  return json(res, 200, comprovanteChecklist(reg));
}

/* ---------- Portal do cliente (/cliente/) ----------
   O cliente entra com usuário e senha que o admin criou no Controle de Operação; a sessão é o cookie
   "cliente" (só em /cliente), nada a ver com a do painel. Só lê, e só o que portal.js monta com o nome
   dele. Acesso desligado ou com senha nova perde a sessão na hora. */
const { portalDoCliente, bolDoPortal, bolAssinarPortal, bolTravado } = require('./portal');
const { paginaCliente } = require('./paginas');
const DIAS_SESSAO_CLIENTE = 30;
const SAIU_CLIENTE = 'Entre de novo com o seu usuário e a senha.';
const cookieCliente = (req, tok, maxAge) => `cliente=${tok}; Path=/cliente; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${viaHttps(req) ? '; Secure' : ''}`;
const acessoCliente = usuario => (Object.hasOwn(acessosCliente, usuario) ? acessosCliente[usuario] : null);
function sessaoCliente(req) {
  const tok = cookies(req).cliente, chave = tok && chaveSessao(tok), s = chave && Object.hasOwn(sessoesCliente, chave) ? sessoesCliente[chave] : null;
  const a = s && s.ate >= Date.now() ? acessoCliente(s.usuario) : null;
  return a && a.ativo ? a : null;
}
function derrubarClientes(usuario) {
  for (const [k, x] of Object.entries(sessoesCliente)) if (!x || x.usuario === usuario || x.ate < Date.now()) delete sessoesCliente[k];
  gravarJSON(ARQ_SES_CLIENTE, sessoesCliente);
}
const tentativasCliente = new Map(); // como o /api/entrar: no máximo 8 senhas erradas a cada 15 minutos por endereço
setInterval(() => { const agora = Date.now(); for (const [k, t] of tentativasCliente) if (t.ate <= agora) tentativasCliente.delete(k); }, 15 * 60000).unref();
async function rotaCliente(req, res, rota, metodo) {
  if (rota === '/cliente') return redirecionar(res, '/cliente/', 301);
  const qual = rota.slice('/cliente/'.length);
  if (qual === '' && metodo === 'GET') return html(res, 200, paginaCliente());
  if (qual === 'dados' && metodo === 'GET') {
    const a = sessaoCliente(req);
    return a ? json(res, 200, Object.assign(portalDoCliente(bancos.operacao.todos(), a.cliente, noFuso(new Date()).data), { boletins: bolDoPortal(bancos.operacao.todos(), a.cliente) })) : json(res, 401, { erro: SAIU_CLIENTE });
  }
  const bolRota = /^boletins\/([\w-]+)\/assinar$/.exec(qual);
  if (bolRota && metodo === 'POST') return bolAssinar(req, res, bolRota[1]);
  if (metodo !== 'POST' || (qual !== 'entrar' && qual !== 'sair')) { req.resume(); return json(res, 404, { erro: 'Não encontrado.' }); }
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) { req.resume(); return json(res, 415, { erro: 'Formato inválido.' }); }
  if (qual === 'sair') {
    req.resume();
    const tok = cookies(req).cliente, chave = tok && chaveSessao(tok);
    if (chave && Object.hasOwn(sessoesCliente, chave)) { delete sessoesCliente[chave]; gravarJSON(ARQ_SES_CLIENTE, sessoesCliente); }
    return json(res, 200, { ok: true }, { 'Set-Cookie': cookieCliente(req, '', 0) });
  }
  const ip = ipDe(req), agora = Date.now();
  let t = tentativasCliente.get(ip);
  if (!t || t.ate <= agora) { t = { n: 0, ate: 0 }; tentativasCliente.set(ip, t); }
  if (t.n >= 8) { req.resume(); return json(res, 429, { erro: 'Muitas tentativas erradas. Espere 15 minutos.' }); }
  // conta já aqui, antes do scrypt: pedidos ao mesmo tempo não passam do limite
  t.n++;
  t.ate = agora + 15 * 60000;
  const corpo = (await lerJSONCorpo(req, 10000)) || {}, usuario = String(corpo.usuario || '').trim().toLowerCase(), a = acessoCliente(usuario);
  // a senha conferida tem de ser a que ainda vale (o admin pode ter gerado outra enquanto o scrypt rodava)
  if (!a || !(await senhaConfere(a, corpo.senha || '')) || acessoCliente(usuario) !== a) return json(res, 401, { erro: 'Usuário ou senha errados.' });
  if (!a.ativo) return json(res, 403, { erro: 'Este acesso foi desligado. Fale com a Deconto.' });
  tentativasCliente.delete(ip);
  const tok = crypto.randomBytes(32).toString('base64url');
  for (const [k, x] of Object.entries(sessoesCliente)) if (!x || x.ate < agora) delete sessoesCliente[k];
  sessoesCliente[chaveSessao(tok)] = { usuario, ate: agora + DIAS_SESSAO_CLIENTE * 86400000 };
  gravarJSON(ARQ_SES_CLIENTE, sessoesCliente);
  return json(res, 200, { ok: true }, { 'Set-Cookie': cookieCliente(req, tok, DIAS_SESSAO_CLIENTE * 86400) });
}
/* Boletim de medição: o cliente confere e assina o dele (portal.js diz se pode). A hora e o IP são os daqui. */
const BOL_CORPO_MAX = 300 * 1024; // a assinatura (até 200 KB) e o nome
async function bolAssinar(req, res, id) {
  const a = sessaoCliente(req);
  if (!a) { req.resume(); return json(res, 401, { erro: SAIU_CLIENTE }); }
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) { req.resume(); return json(res, 415, { erro: 'Formato inválido.' }); }
  const corpo = await lerJSONCorpo(req, BOL_CORPO_MAX).catch(e => { if (e && e.status === 413) return 413; throw e; });
  if (corpo === 413) return json(res, 413, { erro: 'A assinatura passou de 200 KB. Limpe e assine de novo.' });
  // daqui até aplicar não há await: duas assinaturas ao mesmo tempo não viram duas
  const r = bolAssinarPortal(bancos.operacao.pegar('boletins', id), a.cliente, corpo || {}, new Date().toISOString(), ipDe(req));
  if (r.erro) return json(res, r.status, { erro: r.erro });
  const usuario = Object.keys(acessosCliente).find(k => acessosCliente[k] === a); // o histórico guarda quem assinou
  const op = bancos.operacao.aplicar({ tipo: 'set', col: 'boletins', obj: r.obj }, { quem: 'portal: ' + usuario, origem: 'assinatura' });
  if (!op || !(await gravou(bancos.operacao))) return json(res, 500, NAO_GRAVOU);
  avisar('operacao', op);
  return json(res, 200, { ok: true });
}
/* /operacao/api/acessos-clientes (só o admin): GET lista; POST { usuario, cliente } cria; POST /<usuario>
   { ativo } liga ou desliga; POST /<usuario>/senha gera outra. A senha o servidor gera, mostra uma vez só
   e guarda só o scrypt. */
const listaAcessosCliente = () => Object.entries(acessosCliente).map(([usuario, a]) => ({ usuario, cliente: a.cliente, ativo: !!a.ativo, em: a.em }))
  .sort((x, y) => x.cliente.localeCompare(y.cliente, 'pt-BR') || x.usuario.localeCompare(y.usuario));
async function acessosClientes(req, res, u, resto, metodo) {
  if (!u.admin) { req.resume(); return json(res, 403, { erro: 'Só o administrador mexe no acesso dos clientes.' }); }
  if (resto.length === 1 && metodo === 'GET') return json(res, 200, listaAcessosCliente());
  if (metodo !== 'POST' || resto.length > 3 || (resto.length === 3 && resto[2] !== 'senha')) { req.resume(); return json(res, 404, { erro: 'Não encontrado.' }); }
  const corpo = (await lerJSONCorpo(req, 10000)) || {};
  let usuario = resto[1], a = null;
  if (resto.length === 1) {
    usuario = String(corpo.usuario || '').trim().toLowerCase();
    const cliente = String(corpo.cliente || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    // começa com letra ou número: "__proto__" e parecidos não viram chave do arquivo
    if (!/^[a-z0-9][a-z0-9._-]{1,29}$/.test(usuario)) return json(res, 400, { erro: 'O usuário tem de 2 a 30 letras sem acento, números, ponto ou traço, começando com letra ou número.' });
    if (!cliente) return json(res, 400, { erro: 'Escreva o nome do cliente, igual ao das operações.' });
    if (acessoCliente(usuario)) return json(res, 409, { erro: 'Esse usuário já existe. Escolha outro.' });
    a = { cliente, ativo: true, em: new Date().toISOString(), por: u.usuario };
  } else {
    a = acessoCliente(usuario);
    if (!a) return json(res, 404, { erro: 'Acesso não encontrado.' });
    if (resto.length === 2) {
      if (typeof corpo.ativo !== 'boolean') return json(res, 400, { erro: 'Diga se o acesso fica ligado ou desligado.' });
      acessosCliente[usuario] = Object.assign({}, a, { ativo: corpo.ativo });
      gravarJSON(ARQ_ACESSOS_CLIENTE, acessosCliente);
      if (!corpo.ativo) derrubarClientes(usuario);
      return json(res, 200, { ok: true, acessos: listaAcessosCliente() });
    }
  }
  const senha = senhaInicial(), novo = Object.assign({}, a);
  await novaSenha(novo, senha);
  // outro pedido mexeu nesse acesso enquanto o scrypt rodava
  if (acessoCliente(usuario) !== (resto.length === 1 ? null : a)) return json(res, 409, { erro: 'Esse acesso mudou agora há pouco. Confira a lista e tente de novo.' });
  acessosCliente[usuario] = novo;
  gravarJSON(ARQ_ACESSOS_CLIENTE, acessosCliente);
  derrubarClientes(usuario);
  return json(res, 200, { ok: true, usuario, senha, acessos: listaAcessosCliente() });
}
/* ---------- Usuários e permissões (só o admin, na página inicial) ----------
   Cada um abre os sistemas da sua lista (sistemas: ids); quem não tem a lista abre todos, como antes, e o
   admin abre todos. Desligado (ativo: false) não entra. A senha o servidor gera e mostra uma vez só, como no
   Portal do cliente. Desligar ou gerar senha nova derruba as sessões; mudar os sistemas ou o admin fecha os
   avisos ao vivo (a página abre de novo só os que ainda pode). O último admin ligado fica admin e ligado. */
const usuAtivo = x => x.ativo !== false;
const usuPode = (u, s) => !!s && (s.soAdmin ? !!u.admin : !!u.admin || !Array.isArray(u.sistemas) || u.sistemas.includes(s.id));
/* A tela inicial é o painel do admin. Os cartões de cada um: os sistemas que abre, fora os ocultos; os "Em
   desenvolvimento" só o admin vê. Quem não é admin e tem um cartão só (usuSetor) não vê a tela inicial: a "/"
   manda direto para o setor. Isto só decide aonde a pessoa chega; quem abre o quê continua no usuPode. */
const usuCartoes = u => SISTEMAS.filter(x => !x.oculto && (x.pronto ? usuPode(u, x) : !!u.admin));
const usuSetor = u => { const c = u.admin ? [] : usuCartoes(u); return c.length === 1 ? c[0] : null; };
const usuEscolhiveis = () => prontos.filter(s => !s.soAdmin).map(s => s.id);
// sem a lista: todos os que não são só do admin; lista: só os que existem; outra coisa: null (erro)
const usuSistemas = v => (v === undefined ? usuEscolhiveis() : Array.isArray(v) ? usuEscolhiveis().filter(id => v.includes(id)) : null);
const usuLista = () => usuarios.map(x => ({ usuario: x.usuario, nome: x.nome || '', admin: !!x.admin, ativo: usuAtivo(x), sistemas: Array.isArray(x.sistemas) ? x.sistemas : null, criadoEm: x.criadoEm || '' }));
// fecha os avisos ao vivo da pessoa (menos os desta entrada) e, com derrubar, apaga as sessões dela
function usuFechar(usuario, derrubar, menos) {
  const chaves = new Set();
  for (const [k, x] of Object.entries(sessoes)) if (x && x.usuario === usuario && k !== menos) { chaves.add(k); if (derrubar) delete sessoes[k]; }
  if (derrubar) gravarJSON(ARQ_SES, sessoes);
  fecharOuvintes(chaves);
}
/* /api/usuarios (só o admin): GET lista; POST { usuario, nome, sistemas?, admin? } cria; POST /<usuario>
   { ativo?, admin?, sistemas? } muda; POST /<usuario>/senha gera outra. */
async function usuRota(req, res, s, resto, metodo) {
  const u = s.u;
  if (!u.admin) { req.resume(); return json(res, 403, { erro: 'Só o administrador mexe nos usuários.' }); }
  if (!resto.length && metodo === 'GET') return json(res, 200, usuLista());
  if (metodo !== 'POST' || resto.length > 2 || (resto.length === 2 && resto[1] !== 'senha')) { req.resume(); return json(res, 404, { erro: 'Não encontrado.' }); }
  const corpo = (await lerJSONCorpo(req, 10000)) || {};
  if (!resto.length) {
    const usuario = String(corpo.usuario || '').trim().toLowerCase(), nome = String(corpo.nome || '').replace(/\s+/g, ' ').trim().slice(0, 80), sistemas = usuSistemas(corpo.sistemas);
    // começa com letra ou número: "__proto__" e parecidos não passam
    if (!/^[a-z0-9][a-z0-9._-]{1,29}$/.test(usuario)) return json(res, 400, { erro: 'O usuário tem de 2 a 30 letras sem acento, números, ponto ou traço, começando com letra ou número.' });
    if (!nome) return json(res, 400, { erro: 'Escreva o nome da pessoa.' });
    // usuário novo sem sistema nenhum não cria (o formulário começa sem nenhum marcado); o admin abre todos
    if (!sistemas || (!sistemas.length && corpo.admin !== true)) return json(res, 400, { erro: 'Marque os sistemas que a pessoa abre.' });
    if (usuarios.some(x => x.usuario === usuario)) return json(res, 409, { erro: 'Esse usuário já existe. Escolha outro.' });
    const senha = senhaInicial(), novo = { usuario, nome, admin: corpo.admin === true, ativo: true, sistemas, criadoEm: new Date().toISOString(), por: u.usuario };
    await novaSenha(novo, senha);
    if (usuarios.some(x => x.usuario === usuario)) return json(res, 409, { erro: 'Esse usuário já existe. Escolha outro.' }); // criado enquanto o scrypt rodava
    usuarios.push(novo);
    gravarJSON(ARQ_USU, usuarios);
    return json(res, 200, { ok: true, usuario, senha, usuarios: usuLista() });
  }
  const alvo = usuarios.find(x => x.usuario === resto[0]);
  if (!alvo) return json(res, 404, { erro: 'Usuário não encontrado.' });
  if (resto.length === 2) {
    const senha = senhaInicial(), hash = {};
    await novaSenha(hash, senha);
    Object.assign(alvo, hash);
    gravarJSON(ARQ_USU, usuarios);
    usuFechar(alvo.usuario, true, alvo === u ? chaveSessao(s.tok) : ''); // a própria senha: esta entrada fica
    return json(res, 200, { ok: true, usuario: alvo.usuario, senha, usuarios: usuLista() });
  }
  const mud = {};
  for (const k of ['ativo', 'admin']) if (corpo[k] !== undefined) { if (typeof corpo[k] !== 'boolean') return json(res, 400, { erro: 'Pedido inválido.' }); mud[k] = corpo[k]; }
  if (corpo.sistemas !== undefined && !(mud.sistemas = usuSistemas(corpo.sistemas))) return json(res, 400, { erro: 'Marque os sistemas que a pessoa abre.' });
  if (!Object.keys(mud).length) return json(res, 400, { erro: 'Nada para mudar.' });
  const depois = Object.assign({}, alvo, mud);
  if (alvo.admin && usuAtivo(alvo) && !(depois.admin && usuAtivo(depois)) && !usuarios.some(x => x !== alvo && x.admin && usuAtivo(x))) {
    return json(res, 409, { erro: 'Este é o último admin: não deixa de ser admin nem é desligado. Torne outra pessoa admin antes.' });
  }
  Object.assign(alvo, mud);
  gravarJSON(ARQ_USU, usuarios);
  usuFechar(alvo.usuario, mud.ativo === false);
  return json(res, 200, { ok: true, usuarios: usuLista() });
}
/* ---------- Despesa de viagem (app do ponto → Financeiro) ----------
   Qualquer funcionário logado, também depois da Saída (o pedágio pode ser pago depois do ponto): tipo, valor,
   foto do recibo (obrigatória, base64 no JSON como no checklist) e observação. O servidor grava em nome dele,
   com a hora daqui e o local se o celular mandar, na coleção despesas do Financeiro (só o servidor grava).
   A foto é arquivo do Financeiro. Aprovada vira conta a pagar (financeiro.js). */
const { TIPOS_DESPESA } = require('./financeiro');
const LIMITE_DESPESA = 5 * 1024 * 1024; // o corpo inteiro, com a foto (até 3 MB) em base64
const DESPESAS_POR_DIA = 20; // um dia de estrada tem muitos pedágios; um celular perdido não enche o disco
const VALOR_MAX_DESPESA = 20000; // pega o "1250" digitado no lugar de "12,50"
const comprovanteDespesa = d => ({ ok: true, id: d.id, tipo: d.tipo, valor: d.valor, data: d.data, hora: d.hora });
async function enviarDespesa(req, res, f) {
  if (!bancos.financeiro) { req.resume(); return json(res, 404, { erro: 'Não encontrado.' }); }
  const corpo = (await lerJSONCorpo(req, LIMITE_DESPESA).catch(e => { if (e && e.status === 413) return 413; throw e; })) || {};
  if (corpo === 413) return json(res, 413, { erro: 'A foto do recibo passa de 3 MB. Tire a foto de novo e envie.' });
  if (!/^dp-[a-z0-9]{10,40}$/.test(String(corpo.id || ''))) return json(res, 400, { erro: 'Envio inválido. Abra a tela de novo.' });
  const banco = bancos.financeiro, ja = banco.pegar('despesas', corpo.id);
  // a resposta se perdeu e o celular mandou de novo: o mesmo comprovante, sem gravar outra vez
  if (ja) return ja.funcionarioId === f.id ? json(res, 200, comprovanteDespesa(ja)) : json(res, 409, { erro: 'Envio inválido. Abra a tela de novo.' });
  const tipo = String(corpo.tipo || '');
  if (!Object.hasOwn(TIPOS_DESPESA, tipo)) return json(res, 400, { erro: 'Escolha o tipo da despesa.' });
  const valor = numeroAte(corpo.valor, VALOR_MAX_DESPESA);
  if (valor == null || valor < 0.01) return json(res, 400, { erro: `Escreva o valor da despesa (até R$ ${VALOR_MAX_DESPESA.toLocaleString('pt-BR')},00). Mais que isso, fale com o escritório.` });
  const obs = String(corpo.obs == null ? '' : corpo.obs).trim().slice(0, 500);
  if (tipo === 'outro' && !obs) return json(res, 400, { erro: 'No tipo "Outro", escreva na observação o que foi a despesa.' });
  const buf = typeof corpo.foto === 'string' ? Buffer.from(corpo.foto, 'base64') : Buffer.alloc(0);
  if (!buf.length) return json(res, 400, { erro: 'Tire a foto do recibo: sem ela a despesa não é enviada.' });
  if (buf.length > LIMITE_FOTO) return json(res, 413, { erro: 'A foto do recibo passa de 3 MB.' });
  const tipoFoto = Object.keys(FOTO_OK).find(t => FOTO_OK[t](buf));
  if (!tipoFoto) return json(res, 415, { erro: 'A foto do recibo não é JPG ou PNG.' });
  // o local é opcional: sem ele (não liberado, sem GPS) a despesa vai do mesmo jeito
  let lat = numeroAte(corpo.lat, 90), lon = numeroAte(corpo.lon, 180), precisao = numeroAte(corpo.precisao, 1e7);
  if (lat == null || lon == null) lat = lon = precisao = null;
  // daqui até aplicar não há await: dois envios iguais ao mesmo tempo não viram dois
  const agora = new Date(), { data, hora } = noFuso(agora);
  if (banco.lista('despesas').filter(x => x.funcionarioId === f.id && x.data === data).length >= DESPESAS_POR_DIA) return json(res, 429, { erro: 'Hoje já são muitas despesas pelo celular. Fale com o escritório.' });
  const foto = arquivosDe.financeiro.guardar(buf, { nome: `despesa-${data}-${tipo}.${tipoFoto === 'image/png' ? 'png' : 'jpg'}`, tipo: tipoFoto });
  const reg = { id: corpo.id, funcionarioId: f.id, funcionario: f.nome, tipo, valor: Math.round(valor * 100) / 100, obs, foto, data, hora, em: agora.toISOString(),
    lat, lon, precisao: precisao == null || precisao < 0 ? null : Math.round(precisao), origem: 'celular', situacao: 'pendente' };
  const op = banco.aplicar({ tipo: 'set', col: 'despesas', obj: reg }, { quem: 'celular: ' + f.nome, origem: 'despesa' });
  if (!op || !(await gravou(banco))) { arquivosDe.financeiro.apagarDeVez(foto.id); return json(res, 500, NAO_GRAVOU); }
  avisar('financeiro', op);
  return json(res, 200, comprovanteDespesa(reg));
}
/* Aprovar ou recusar (com motivo) no Financeiro: o que o funcionário mandou não muda; vai quem e quando.
   Decidida, não muda mais. Devolve { obj } ou { status, erro }. */
function decisaoDespesa(d, acao, corpo, u) {
  if (!d) return { status: 404, erro: 'Despesa não encontrada.' };
  const motivo = String((corpo || {}).motivo == null ? '' : corpo.motivo).trim().slice(0, 500);
  if (acao === 'recusar' && !motivo) return { status: 400, erro: 'Escreva o motivo da recusa.' };
  if (d.situacao !== 'pendente') return { status: 409, erro: `Essa despesa já foi ${d.situacao}.` };
  return { obj: Object.assign({}, d, { situacao: acao === 'aprovar' ? 'aprovada' : 'recusada', decididaPor: u.usuario, decididaEm: new Date().toISOString() }, acao === 'recusar' ? { motivo } : {}) };
}

/* ---------- rotas ---------- */
async function rotear(req, res) {
  const url = new URL(req.url, 'http://x');
  const rota = url.pathname;
  const metodo = req.method;
  const ehJSON = String(req.headers['content-type'] || '').startsWith('application/json');

  if (rota === '/entrar' && metodo === 'GET') return html(res, 200, paginaEntrar());
  if (rota === '/api/entrar' && metodo === 'POST') {
    if (!ehJSON) return json(res, 415, { erro: 'Formato inválido.' });
    const ip = ipDe(req), agora = Date.now();
    let t = tentativas.get(ip);
    if (!t || t.ate <= agora) { t = { n: 0, ate: 0 }; tentativas.set(ip, t); }
    if (t.n >= 8) return json(res, 429, { erro: 'Muitas tentativas erradas. Espere 15 minutos.' });
    // a tentativa conta já aqui, antes de esperar o corpo e o scrypt: pedidos ao mesmo tempo não passam do limite
    t.n++;
    t.ate = agora + 15 * 60000;
    const corpo = await lerJSONCorpo(req, 10000);
    const u = usuarios.find(x => x.usuario === String(corpo.usuario || '').trim().toLowerCase());
    if (!u || !(await senhaConfere(u, corpo.senha || ''))) return json(res, 401, { erro: 'Usuário ou senha errados.' });
    if (!usuAtivo(u)) return json(res, 403, { erro: 'Este usuário foi desligado. Fale com o administrador.' });
    tentativas.delete(ip);
    const tok = crypto.randomBytes(32).toString('base64url');
    for (const [k, x] of Object.entries(sessoes)) if (!x || x.ate < agora) delete sessoes[k];
    sessoes[chaveSessao(tok)] = { usuario: u.usuario, ate: agora + DIAS_SESSAO * 86400000 };
    gravarJSON(ARQ_SES, sessoes);
    return json(res, 200, { ok: true, nome: u.nome }, { 'Set-Cookie': cookieSessao(req, tok, DIAS_SESSAO * 86400) });
  }

  const partes = rota.split('/').filter(Boolean);
  if (partes[0] === 'ponto' && bancos.rh) return rotaPonto(req, res, rota, metodo);
  if (partes[0] === 'cliente' && bancos.operacao) return rotaCliente(req, res, rota, metodo);
  const s = sessaoDe(req);
  const ehApi = rota.startsWith('/api/') || partes[1] === 'api';
  if (!s) {
    if (ehApi) return json(res, 401, { erro: 'Entre de novo.' });
    return redirecionar(res, '/entrar');
  }
  const u = s.u;
  // gravações só em JSON ou arquivo: um formulário de outro site não consegue mandar nenhum dos dois
  if (ehApi && (metodo === 'POST' || metodo === 'PUT') && !ehJSON && !(partes[2] === 'arquivos' && metodo === 'POST')) return json(res, 415, { erro: 'Formato inválido.' });

  // ----- painel -----
  if (rota === '/' && metodo === 'GET') {
    const setor = usuSetor(u);
    if (setor) return redirecionar(res, '/' + setor.id + '/');
    return html(res, 200, paginaInicial(u, usuCartoes(u), bancos.financeiro ? { financeiro: avisoPainel(contasFinanceiro().contas) } : {}));
  }
  if (rota === '/senha' && metodo === 'GET') return html(res, 200, paginaSenha(u));
  if (rota === '/api/sair' && metodo === 'POST') {
    const chave = chaveSessao(s.tok);
    delete sessoes[chave];
    gravarJSON(ARQ_SES, sessoes);
    fecharOuvintes(new Set([chave]));
    return json(res, 200, { ok: true }, { 'Set-Cookie': cookieSessao(req, '', 0) });
  }
  if (rota === '/api/backup-geral' && metodo === 'GET') return u.admin ? backup.mandarGeral(res, SEGURANCA, prontos.map(fonteBackup)) : json(res, 403, { erro: 'Só o administrador baixa o backup geral.' });
  if (rota === '/api/eu' && metodo === 'GET') return json(res, 200, { usuario: u.usuario, nome: u.nome, admin: !!u.admin, sistemas: prontos.filter(x => usuPode(u, x)).map(x => x.id) });
  if (rota === '/api/minha-senha' && metodo === 'POST') {
    const corpo = await lerJSONCorpo(req, 10000);
    if (!(await senhaConfere(u, corpo.atual || ''))) return json(res, 400, { erro: 'A senha atual não confere.' });
    if (String(corpo.nova || '').length < 6) return json(res, 400, { erro: 'A senha nova precisa ter pelo menos 6 letras ou números.' });
    await novaSenha(u, corpo.nova);
    gravarJSON(ARQ_USU, usuarios);
    const esta = chaveSessao(s.tok), derrubadas = new Set();
    for (const [k, x] of Object.entries(sessoes)) if (x.usuario === u.usuario && k !== esta) { delete sessoes[k]; derrubadas.add(k); }
    gravarJSON(ARQ_SES, sessoes);
    fecharOuvintes(derrubadas);
    return json(res, 200, { ok: true });
  }
  if (partes[0] === 'api' && partes[1] === 'usuarios') return usuRota(req, res, s, partes.slice(2), metodo);

  // ----- cada sistema -----
  const sis = sistemaPorId(partes[0]);
  if (!sis) return ehApi ? json(res, 404, { erro: 'Não encontrado.' }) : html(res, 404, PAGINA_404);
  if (sis.soAdmin && !u.admin) { req.resume(); return ehApi ? json(res, 403, { erro: 'Só o administrador abre esta página.' }) : redirecionar(res, '/'); }
  // a lista de sistemas do usuário vale para tudo do sistema: página, API, arquivos, backup e avisos ao vivo
  if (!usuPode(u, sis)) { req.resume(); return ehApi ? json(res, 403, { erro: 'Você não tem acesso a este sistema. Fale com o administrador.' }) : redirecionar(res, '/'); }
  if (partes.length === 1 && !rota.endsWith('/')) return redirecionar(res, '/' + sis.id + '/', 301);
  if (partes.length === 1 && metodo === 'GET') {
    return html(res, 200, paginaSistema(fs.readFileSync(path.join(PUBLICO, sis.pagina), 'utf8'), u, sis, !!usuSetor(u)));
  }
  if (partes.length === 2 && metodo === 'GET' && sis.extras.includes(partes[1])) {
    return enviar(res, 200, fs.readFileSync(path.join(PUBLICO, partes[1])), 'application/json; charset=utf-8', { 'Cache-Control': 'private, max-age=86400' });
  }
  if (partes[1] !== 'api') return html(res, 404, PAGINA_404);
  const banco = bancos[sis.id];
  const resto = partes.slice(2);
  const soServidor = col => (sis.soServidor || []).includes(col);
  const SO_SERVIDOR = { erro: 'Esses registros só o servidor grava.' };

  // senha do app do ponto: o servidor gera, mostra uma vez só e guarda só o scrypt; os celulares dele saem
  if (sis.id === 'rh' && metodo === 'POST' && (resto[0] === 'senha' || resto[0] === 'sair-celulares') && resto.length === 2) {
    req.resume();
    const fid = decodeURIComponent(resto[1]), f = banco.pegar('funcionarios', fid);
    if (!f) return json(res, 404, { erro: 'Funcionário não encontrado.' });
    if (resto[0] === 'sair-celulares') return json(res, 200, { ok: true, n: derrubarCelulares(fid) });
    if (f.situacao === 'desligado' || cpfLimpo(f.cpf).length !== 11) return json(res, 400, { erro: 'Só funcionário ativo e com o CPF cadastrado (11 números) entra no app do ponto.' });
    const senha = senhaInicial(), acesso = { trocar: true, em: new Date().toISOString() };
    await novaSenha(acesso, senha);
    senhasPonto[fid] = acesso;
    gravarJSON(ARQ_SENHAS_PONTO, senhasPonto);
    derrubarCelulares(fid);
    return json(res, 200, { ok: true, senha });
  }
  if (sis.id === 'rh' && metodo === 'POST' && (resto[0] === 'pontos' || resto[0] === 'marcacoes') && resto.length === 1) {
    const r = correcaoDoRH(banco, resto[0], await lerJSONCorpo(req, 10000), u);
    if (r.erro) return json(res, r.status, { erro: r.erro });
    const op = banco.aplicar({ tipo: 'set', col: resto[0], obj: r.registro }, { quem: u.usuario, origem: 'correção' });
    if (!(await gravou(banco))) return json(res, 500, NAO_GRAVOU);
    avisar(sis.id, op);
    return json(res, 200, { ok: true, [resto[0] === 'pontos' ? 'ponto' : 'marcacao']: r.registro });
  }
  // a tela Jornada: a conta do mês (?mes=AAAA-MM) de cada motorista, feita aqui com jornada.js
  if (sis.id === 'rh' && resto[0] === 'jornada' && resto.length === 1 && metodo === 'GET') {
    const mes = url.searchParams.get('mes') || '';
    return json(res, 200, jornada.jornadaDoMes({ funcionarios: banco.lista('funcionarios'), pontos: pontosQueValem(banco.lista('pontos')), marcacoes: pontosQueValem(banco.lista('marcacoes')), config: banco.pegar('config', 'jornada') },
      /^\d{4}-(0[1-9]|1[0-2])$/.test(mes) ? mes : noFuso(new Date()).data.slice(0, 7)));
  }

  // pendência do checklist: o que o motorista mandou não muda; "resolvido" (sem manutenção) leva o porquê, quem e quando
  if (sis.id === 'frota' && metodo === 'POST' && resto[0] === 'pendencias' && resto[2] === 'resolver' && resto.length === 3) {
    const p = banco.pegar('pendencias', decodeURIComponent(resto[1]));
    if (!p) { req.resume(); return json(res, 404, { erro: 'Pendência não encontrada.' }); }
    const obs = String(((await lerJSONCorpo(req, 10000)) || {}).obs || '').trim().slice(0, 500);
    if (!obs) return json(res, 400, { erro: 'Escreva o que foi feito (a observação).' });
    if (p.resolvida) return json(res, 409, { erro: 'Essa pendência já foi resolvida.' });
    const novo = Object.assign({}, p, { resolvida: { obs, por: u.usuario, em: new Date().toISOString() } });
    const op = banco.aplicar({ tipo: 'set', col: 'pendencias', obj: novo }, { quem: u.usuario, origem: 'resolver' });
    if (!(await gravou(banco))) return json(res, 500, NAO_GRAVOU);
    avisar(sis.id, op);
    return json(res, 200, { ok: true, pendencia: novo });
  }

  if (resto[0] === 'backup' && resto.length === 1 && metodo === 'GET') return backup.mandar(res, SEGURANCA, fonteBackup(sis));
  if (resto[0] === 'dados' && resto.length === 1 && metodo === 'GET') {
    const d = banco.todos();
    if (sis.id === 'rh') d.acessos = Object.keys(senhasPonto).map(id => ({ id, trocar: !!senhasPonto[id].trocar })); // sem hash nem sal
    if (sis.id === 'frota' && !d.config.some(x => x.id === 'checklist')) d.config.push(checklist.MODELOS_PADRAO); // até o dono salvar o dele
    return json(res, 200, d);
  }
  if (resto[0] === 'dados' && resto.length === 3) {
    const col = resto[1], id = decodeURIComponent(resto[2]);
    if ((metodo === 'PUT' || metodo === 'DELETE') && soServidor(col)) { req.resume(); return json(res, 403, SO_SERVIDOR); }
    // boletim de medição: o que foi enviado ou assinado não muda (portal.js)
    const bolErro = depois => (sis.id === 'operacao' && col === 'boletins' ? bolTravado(banco.pegar(col, id), depois) : '');
    if (metodo === 'PUT') {
      const obj = await lerJSONCorpo(req, 2e6);
      const travado = bolErro(Object.assign({}, obj, { id }));
      if (travado) return json(res, 409, { erro: travado });
      const op = banco.aplicar({ tipo: 'set', col, obj: Object.assign({}, obj, { id }) }, { quem: u.usuario, origem: 'tela' });
      if (!op) return json(res, 400, { erro: 'Registro inválido.' });
      if (!(await gravou(banco))) return json(res, 500, NAO_GRAVOU);
      avisar(sis.id, op);
      return json(res, 200, { ok: true });
    }
    if (metodo === 'DELETE') {
      const travado = bolErro(null);
      if (travado) return json(res, 409, { erro: travado });
      const op = banco.aplicar({ tipo: 'del', col, id }, { quem: u.usuario, origem: 'tela' });
      if (!op) return json(res, 400, { erro: 'Registro inválido.' });
      if (!(await gravou(banco))) return json(res, 500, NAO_GRAVOU);
      avisar(sis.id, op);
      return json(res, 200, { ok: true });
    }
  }
  if (resto[0] === 'lote' && resto.length === 1 && metodo === 'POST') {
    const corpo = await lerJSONCorpo(req, 20e6);
    const ops = Array.isArray(corpo.ops) ? corpo.ops : [];
    if (!ops.length || ops.length > 20000) return json(res, 400, { erro: 'Lote inválido.' });
    if (ops.some(o => o && soServidor(o.col))) return json(res, 403, SO_SERVIDOR);
    const feitas = banco.aplicarLote(ops, { quem: u.usuario, origem: 'lote' });
    if (!feitas) return json(res, 400, { erro: 'Algum registro do lote é inválido. Nada foi gravado.' });
    if (!(await gravou(banco))) return json(res, 500, NAO_GRAVOU);
    avisar(sis.id, { tipo: 'lote', ops: feitas });
    return json(res, 200, { ok: true, n: feitas.length });
  }
  if (resto[0] === 'eventos' && resto.length === 1 && metodo === 'GET') {
    res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' }, SEGURANCA));
    res.write('retry: 3000\n\n');
    ouvintes[sis.id].set(res, chaveSessao(s.tok));
    req.on('close', () => ouvintes[sis.id].delete(res));
    return;
  }
  // Histórico de alterações (só o admin, pelo soAdmin do sistema): filtros e páginas em historico.js
  if (sis.id === 'historico' && resto[0] === 'registros' && resto.length === 1 && metodo === 'GET') {
    const r = await historico.ler(Object.fromEntries(url.searchParams));
    if (r.erro) return json(res, 400, { erro: r.erro });
    r.sistemas = prontos.filter(x => x.cols.length).map(x => ({ id: x.id, nome: x.nome, cols: x.cols, oculto: x.oculto }));
    return json(res, 200, r);
  }
  if (resto[0] === 'arquivos') {
    const arquivos = arquivosDe[sis.id];
    if (!arquivos) return json(res, 404, { erro: 'Este sistema não guarda arquivos.' });
    if (resto.length === 1 && metodo === 'POST') {
      const tipo = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!TIPOS_ARQ[tipo]) { req.resume(); return json(res, 415, { erro: 'Esse tipo de arquivo não dá. Use foto (JPG ou PNG) ou PDF.' }); }
      if (Number(req.headers['content-length'] || 0) > LIMITE_ARQ) { req.resume(); return json(res, 413, { erro: 'O arquivo passa de 15 MB.' }); }
      let nome = 'documento';
      try { nome = decodeURIComponent(String(req.headers['x-nome-arquivo'] || 'documento')); } catch (e) { /* nome estranho: fica "documento" */ }
      const buf = await lerBruto(req, LIMITE_ARQ).catch(e => { if (e && e.status === 413) return null; throw e; });
      if (!buf) return json(res, 413, { erro: 'O arquivo passa de 15 MB.' });
      if (!buf.length) return json(res, 400, { erro: 'Arquivo vazio.' });
      return json(res, 200, arquivos.guardar(buf, { nome, tipo }));
    }
    if (resto.length === 2 && metodo === 'GET') {
      // o arquivo da NF de uma compra fica nos arquivos do sistema das compras: quem abre o Financeiro vê a conta dela,
      // então abre o arquivo por aqui também. Só abrir, e só o arquivo que está numa compra.
      const daCompra = id => (sis.id === 'financeiro' && arquivosDe.estoque && bancos.estoque.lista('movimentos').some(x => x && x.arquivo && x.arquivo.id === id) ? arquivosDe.estoque.abrir(id) : null);
      const a = arquivos.abrir(resto[1]) || daCompra(resto[1]);
      if (!a) return json(res, 404, { erro: 'Arquivo não encontrado.' });
      return mandarArquivo(res, a);
    }
    if (resto.length === 2 && metodo === 'DELETE') {
      if (!arquivos.abrir(resto[1])) return json(res, 404, { erro: 'Arquivo não encontrado.' });
      arquivos.apagar(resto[1]);
      return json(res, 200, { ok: true });
    }
  }
  // saldo do Estoque, calculado na hora com os dados dos três sistemas (que já estão na memória)
  if (sis.id === 'estoque' && resto[0] === 'saldos' && resto.length === 1 && metodo === 'GET') {
    const de = id => (bancos[id] ? bancos[id].todos() : undefined);
    const r = calcularSaldos({ estoque: banco.todos(), frota: de('frota'), operacao: de('operacao') }, new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }));
    // a empresa de cada compra é do cadastro do Financeiro, e quem lança a compra pode não abrir o Financeiro: daqui saem só o id e o nome das ativas
    r.empresas = bancos.financeiro ? bancos.financeiro.lista('empresas').filter(e => e && e.ativa !== false && typeof e.nome === 'string' && e.nome.trim()).map(e => ({ id: e.id, nome: e.nome.trim() })) : [];
    return json(res, 200, r);
  }
  // FRETES BERTOLINI: as compras que precisam de frete ou já têm um (comprasFrete); quem abre o DECONTO lê, mesmo sem o sistema Compras
  if (sis.id === 'frota' && resto[0] === 'compras-frete' && resto.length === 1 && metodo === 'GET') {
    return json(res, 200, bancos.estoque ? comprasFrete(bancos.estoque, bancos.financeiro, banco.lista('fretes')) : []);
  }
  // Financeiro: contas lançadas + automáticas, calculadas na hora, e o fluxo do mês (?mes=AAAA-MM&empresa=)
  if (sis.id === 'financeiro' && resto[0] === 'contas' && resto.length === 1 && metodo === 'GET') {
    const r = contasFinanceiro(), mes = url.searchParams.get('mes') || '';
    r.fluxo = fluxoDoMes(r.contas, /^\d{4}-(0[1-9]|1[0-2])$/.test(mes) ? mes : r.hoje.slice(0, 7), url.searchParams.get('empresa') || '');
    r.fretes = fretesComCompra(r.fretes); // a aba Fretes
    r.despesas = banco.lista('despesas'); // a aba Despesas: a lista e o acerto do mês, junto com as contas (os reembolsos)
    r.recorrentes = banco.lista('recorrentes'); // a aba Recorrentes (as contas de cada mês já estão em r.contas)
    r.contatos = banco.lista('contatos'); r.cobrancas = banco.lista('cobrancas'); // a aba Cobrança, junto com as contas vencidas
    r.maquinas = banco.lista('maquinas'); r.servicos = banco.lista('servicos'); // a aba Máquinas
    r.cadEmpresas = banco.lista('empresas'); // a aba Empresas (r.empresas são os nomes para os filtros)
    return json(res, 200, r);
  }
  // "Receber" uma operação do Controle: grava pago na própria operação, que avisa o Controle e o Financeiro
  if (sis.id === 'financeiro' && resto[0] === 'receber' && resto.length === 2 && metodo === 'POST') {
    const corpo = await lerJSONCorpo(req, 10000);
    if (!bancos.operacao) return json(res, 404, { erro: 'O Controle de Operação não está neste painel.' });
    const r = operacaoRecebida(bancos.operacao.pegar('km', decodeURIComponent(resto[1])), corpo, noFuso(new Date()).data);
    if (r.erro) return json(res, r.status, { erro: r.erro });
    const op = bancos.operacao.aplicar({ tipo: 'set', col: 'km', obj: r.obj }, { quem: u.usuario, origem: 'receber' });
    if (!(await gravou(bancos.operacao))) return json(res, 500, NAO_GRAVOU);
    avisar('operacao', op);
    return json(res, 200, { ok: true });
  }
  // "Receber" um dia do DECONTO (receita do dia): grava "recebido em" no próprio dia, que avisa o DECONTO e o Financeiro
  if (sis.id === 'financeiro' && resto[0] === 'receber-dia' && resto.length === 2 && metodo === 'POST') {
    const corpo = await lerJSONCorpo(req, 10000);
    if (!bancos.frota) return json(res, 404, { erro: 'O DECONTO não está neste painel.' });
    const r = diaRecebido(bancos.frota.pegar('dias', decodeURIComponent(resto[1])), corpo, noFuso(new Date()).data);
    if (r.erro) return json(res, r.status, { erro: r.erro });
    const op = bancos.frota.aplicar({ tipo: 'set', col: 'dias', obj: r.obj }, { quem: u.usuario, origem: 'receber' });
    if (!(await gravou(bancos.frota))) return json(res, 500, NAO_GRAVOU);
    avisar('frota', op);
    return json(res, 200, { ok: true });
  }
  // Portal do cliente: os acessos, só o admin (Controle de Operação › Cadastro)
  if (sis.id === 'operacao' && resto[0] === 'acessos-clientes') return acessosClientes(req, res, u, resto, metodo);
  // despesa de viagem: o escritório aprova (vira conta a pagar) ou recusa com o motivo
  if (sis.id === 'financeiro' && metodo === 'POST' && resto[0] === 'despesas' && (resto[2] === 'aprovar' || resto[2] === 'recusar') && resto.length === 3) {
    const corpo = await lerJSONCorpo(req, 10000); // antes de ler a despesa: entre ler e gravar não há await
    const r = decisaoDespesa(banco.pegar('despesas', decodeURIComponent(resto[1])), resto[2], corpo, u);
    if (r.erro) return json(res, r.status, { erro: r.erro });
    const op = banco.aplicar({ tipo: 'set', col: 'despesas', obj: r.obj }, { quem: u.usuario, origem: resto[2] });
    if (!(await gravou(banco))) return json(res, 500, NAO_GRAVOU);
    avisar(sis.id, op);
    return json(res, 200, { ok: true, despesa: r.obj });
  }
  return json(res, 404, { erro: 'Não encontrado.' });
}

const servidor = http.createServer((req, res) => {
  rotear(req, res).catch(e => {
    const status = e && e.status ? e.status : 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) json(res, status, { erro: status === 413 ? 'Grande demais.' : status === 400 ? 'Pedido inválido.' : 'Erro no servidor.' });
  });
});
servidor.listen(PORTA, HOST, () => console.log(`Painel Deconto em http://${HOST}:${PORTA}`));
function gravarPendentes() {
  for (const id in bancos) if (bancos[id].pendente()) { try { bancos[id].gravarAgora(); } catch (e) { console.error(e.message); } }
  historico.gravarJa();
}
function desligar() {
  gravarPendentes();
  process.exit(0);
}
process.on('SIGTERM', desligar);
process.on('SIGINT', desligar);
// erro que ninguém tratou: grava o que estiver pendente e sai com erro; o PM2 sobe o painel de novo
process.on('uncaughtException', e => {
  console.error('Erro inesperado; o painel vai reiniciar:', e);
  gravarPendentes();
  process.exit(1);
});
