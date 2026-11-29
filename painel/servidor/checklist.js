'use strict';
/* Checklist antes da operação: as regras, sem servidor (testadas em checklist-servidor.test.js).
   O motorista preenche no app do ponto; os modelos e "que modelo cada caminhão usa" ficam no
   documento config/checklist do DECONTO, que o dono edita na aba Checklist. */

const itens = (...lista) => lista.map(([id, texto]) => ({ id, texto }));
// enquanto o dono não salvar o dele, vale este
const MODELOS_PADRAO = {
  id: 'checklist',
  modelos: [
    { id: 'caminhao', nome: 'Caminhão', itens: itens(
      ['pneus', 'Pneus (calibragem, cortes e desgaste)'],
      ['luzes', 'Luzes (faróis, setas, freio e ré)'],
      ['freios', 'Freios (pedal e freio de mão)'],
      ['vazamentos', 'Vazamentos (óleo, água, combustível e ar)'],
      ['extintor', 'Extintor (carga e validade)'],
      ['documentos', 'Documentos do veículo (CRLV)'],
      ['cinto', 'Cinto de segurança'],
      ['retrovisores', 'Retrovisores e para-brisa'],
      ['buzina', 'Buzina e alarme de ré'],
      ['oleo-agua', 'Nível de óleo e de água'],
      ['painel', 'Painel sem luz de alerta'],
    ) },
    { id: 'munck', nome: 'Munck', itens: itens(
      ['patolas', 'Patolas (sapatas e travas)'],
      ['cabo', 'Cabo de aço'],
      ['gancho', 'Gancho e trava de segurança'],
      ['mangueiras', 'Mangueiras hidráulicas (vazamentos)'],
      ['comandos', 'Comandos (alavancas e controle remoto)'],
      ['limitador', 'Limitador de carga'],
      ['sinalizacao', 'Sinalização (cones, giroflex e faixas)'],
      ['oleo-hidraulico', 'Nível do óleo hidráulico'],
      ['lanca', 'Lança e pinos (trincas e folgas)'],
      ['acessorios', 'Cintas, correntes e acessórios de içamento'],
    ) },
  ],
  porCaminhao: {},
};

const ehObjeto = v => !!v && typeof v === 'object' && !Array.isArray(v);
const texto = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
function limparModelo(m) {
  if (!ehObjeto(m) || !texto(m.id, 40) || !Array.isArray(m.itens)) return null;
  const lista = m.itens.filter(ehObjeto).map(i => ({ id: texto(i.id, 60), texto: texto(i.texto, 200) })).filter(i => i.id && i.texto);
  return { id: texto(m.id, 40), nome: texto(m.nome, 60) || texto(m.id, 40), itens: lista };
}
// o documento salvo pelo dono, conferido; com defeito ou ainda não salvo, o padrão
function configChecklist(doc) {
  const modelos = ehObjeto(doc) && Array.isArray(doc.modelos) ? doc.modelos.map(limparModelo).filter(Boolean) : [];
  return { modelos: modelos.length ? modelos : MODELOS_PADRAO.modelos, porCaminhao: ehObjeto(doc) && ehObjeto(doc.porCaminhao) ? doc.porCaminhao : {} };
}
const normPlaca = p => String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const mostraPlaca = p => (/^[A-Z]{3}\d{4}$/.test(p) ? p.slice(0, 3) + '-' + p.slice(3) : p);
// caminhão munck = a placa está no Controle de Operação (fora da frota lá não conta)
const placasMunck = caminhoesControle => new Set((caminhoesControle || []).filter(c => ehObjeto(c) && c.situacao !== 'fora').map(c => normPlaca(c.placa)).filter(Boolean));
// o que o dono marcou vence; sem marcação: Caminhão, e Munck também se for munck
function modelosDe(cfg, cam, ehMunck) {
  const marcados = cfg.porCaminhao[cam.id];
  const ids = Array.isArray(marcados) ? marcados : ['caminhao', ...(ehMunck ? ['munck'] : [])];
  return cfg.modelos.filter(m => ids.includes(m.id));
}

const semAcento = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const soNumeros = s => String(s || '').replace(/\D/g, '');
// funcionário do RH → motorista do DECONTO: pelo CPF (se o motorista tiver) ou pelo nome
function ligarMotorista(f, motoristas) {
  const ativos = (motoristas || []).filter(m => ehObjeto(m) && m.situacao !== 'desligado');
  const cpf = soNumeros(f.cpf), nome = semAcento(f.nome);
  const m = (cpf.length === 11 && ativos.find(x => soNumeros(x.cpf) === cpf)) || (nome && ativos.find(x => semAcento(x.nome) === nome));
  return m ? m.id : '';
}

// a tela do motorista: só os caminhões ativos (id, placa e apelido) e os modelos, nada de mais ninguém
function estadoChecklist({ caminhoes, motoristas, config, caminhoesControle }, f) {
  const cfg = configChecklist(config), munck = placasMunck(caminhoesControle), mot = ligarMotorista(f, motoristas);
  const ativos = (caminhoes || []).filter(c => ehObjeto(c) && c.situacao !== 'fora').sort((a, b) => String(a.placa || '').localeCompare(String(b.placa || '')));
  const meu = mot && ativos.find(c => c.motoristaId === mot);
  return {
    nome: f.nome,
    caminhoes: ativos.map(c => ({ id: c.id, rotulo: [mostraPlaca(normPlaca(c.placa)), texto(c.apelido, 60)].filter(Boolean).join(' · '), modelos: modelosDe(cfg, c, munck.has(normPlaca(c.placa))).map(m => m.id) })),
    modelos: cfg.modelos,
    sugerido: meu ? meu.id : '',
  };
}

const numero = (v, min, max) => {
  const s = typeof v === 'number' ? String(v) : texto(v, 30).replace(',', '.'), n = Number(s);
  return s !== '' && Number.isFinite(n) && n >= min && n <= max ? n : null;
};
const recusa = (status, erro) => ({ status, erro });
/* Confere o envio do motorista contra os modelos do caminhão. Cada item do modelo precisa de resposta;
   Não OK precisa de comentário e de foto (JPG ou PNG pelos bytes, até 3 MB). Devolve { status, erro } ou
   o que gravar (buf/tipo: a foto do Não OK, que o servidor guarda). */
function lerEnvio(corpo, modelos, { FOTO_OK, LIMITE_FOTO }) {
  const c = ehObjeto(corpo) ? corpo : {};
  if (!/^ck-[a-z0-9]{10,40}$/.test(String(c.id || ''))) return recusa(400, 'Envio inválido. Abra o checklist de novo.');
  const km = numero(c.km, 0, 9999999);
  if (km == null) return recusa(400, 'Escreva o km atual do caminhão (só números).');
  const munck = modelos.some(m => m.id === 'munck'), horimetro = munck ? numero(c.horimetro, 0, 1e6) : null;
  if (munck && horimetro == null) return recusa(400, 'Escreva o horímetro do munck (só números).');
  const lat = numero(c.lat, -90, 90), lon = numero(c.lon, -180, 180), precisao = numero(c.precisao, 0, 1e7);
  if (lat == null || lon == null) return recusa(400, 'Sem a localização o checklist não é enviado. Permita a localização e tente de novo.');
  const respostas = new Map((Array.isArray(c.itens) ? c.itens : []).filter(ehObjeto).map(x => [x.modelo + ':' + x.id, x]));
  const saida = [];
  for (const m of modelos) for (const it of m.itens) {
    const r = respostas.get(m.id + ':' + it.id);
    if (!r || !['ok', 'nok', 'na'].includes(r.resp)) return recusa(400, `Falta responder "${it.texto}". Responda todos os itens (se a lista mudou, abra o checklist de novo).`);
    const item = { modelo: m.id, id: it.id, texto: it.texto, resp: r.resp };
    if (r.resp === 'nok') {
      item.comentario = texto(r.comentario, 500);
      if (!item.comentario) return recusa(400, `"${it.texto}" está Não OK: escreva o comentário.`);
      const buf = typeof r.foto === 'string' ? Buffer.from(r.foto, 'base64') : Buffer.alloc(0);
      if (!buf.length) return recusa(400, `"${it.texto}" está Não OK: tire a foto.`);
      if (buf.length > LIMITE_FOTO) return recusa(413, `A foto de "${it.texto}" passa de 3 MB.`);
      item.tipo = Object.keys(FOTO_OK).find(t => FOTO_OK[t](buf));
      if (!item.tipo) return recusa(415, `A foto de "${it.texto}" não é JPG ou PNG.`);
      item.buf = buf;
    }
    saida.push(item);
  }
  return { id: c.id, km: Math.round(km), horimetro, lat, lon, precisao: precisao == null ? null : Math.round(precisao), itens: saida };
}

module.exports = { MODELOS_PADRAO, configChecklist, normPlaca, mostraPlaca, placasMunck, modelosDe, ligarMotorista, estadoChecklist, lerEnvio };
