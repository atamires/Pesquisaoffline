'use strict';
/* ===== CONFIGURAÇÃO INICIAL (pode editar antes de publicar) ===== */
const CONFIG = { PIN_ACESSO: '0607', PIN_ADMIN: '8109', CIDADE: 'Lagarto' };
/* ================================================================ */

const FAIXAS_IDADE = ['16-24', '25-34', '35-44', '45-59', '60 ou mais'];
const GENEROS = ['Feminino', 'Masculino', 'Outro', 'Prefiro não informar'];
const OUTRO = 'Outro (digitar)';

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtData = iso => (iso ? new Date(iso).toLocaleString('pt-BR') : '—');
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const fmtDur = ms => { const s = Math.floor(ms / 1000); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };

function toast(msg) {
  const t = $('#toast'); if (!t) return;
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2800);
}

/* ===== Banco local (IndexedDB) ===== */
let _db;
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('pesquise-offline', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('kv');
      d.createObjectStore('entrevistas', { keyPath: 'id' });
      d.createObjectStore('audios', { keyPath: 'id' });
      d.createObjectStore('chunks', { keyPath: 'k' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(store, mode, fn) {
  if (!_db) _db = await openDB();
  return new Promise((res, rej) => {
    const t = _db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => res(r && r.result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
const kvGet = k => tx('kv', 'readonly', s => s.get(k));
const kvSet = (k, v) => tx('kv', 'readwrite', s => s.put(v, k));
const put = (st, v) => tx(st, 'readwrite', s => s.put(v));
const getAll = st => tx(st, 'readonly', s => s.getAll());
const getOne = (st, id) => tx(st, 'readonly', s => s.get(id));
const del = (st, id) => tx(st, 'readwrite', s => s.delete(id));
const clearStore = st => tx(st, 'readwrite', s => s.clear());

/* ===== Estado ===== */
const S = { view: 'boot', cfg: null, nome: '', unlocked: false, admin: false, iv: null, adminTab: 'painel', filtros: {}, edit: null, editNew: false, msg: '', installEv: null, wl: null, lastStatus: '' };

function defaultConfig() {
  return {
    pinAcesso: CONFIG.PIN_ACESSO, pinAdmin: CONFIG.PIN_ADMIN, cidade: CONFIG.CIDADE,
    bairros: ['Centro', 'Zona Norte', 'Zona Sul'],
    tarefas: [{ id: uid(), texto: 'Meta: 20 entrevistas no Centro' }],
    pesquisas: [{
      id: 'p-exemplo', titulo: 'Prefeito 2028',
      perguntas: [
        { id: 'q-triagem', texto: 'Você é eleitor de ' + CONFIG.CIDADE + '?', opcoes: ['Sim', 'Não'], obrigatoria: true, encerraSe: 'Não' },
        { id: 'q-prefeito', texto: 'Se as eleições de 2028 fossem hoje, em quem você votaria para prefeito?', opcoes: ['Candidato A', 'Candidato B', 'Candidato C', 'Branco/Nulo', 'Não sei'], obrigatoria: true, encerraSe: '' }
      ]
    }]
  };
}

async function boot() {
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { }
  let cfg = await kvGet('cfg');
  if (!cfg) { cfg = defaultConfig(); await kvSet('cfg', cfg); }
  S.cfg = cfg;
  S.unlocked = !!(await kvGet('unlocked'));
  S.nome = (await kvGet('nome')) || '';
  await recoverOrphans();
  S.view = !S.unlocked ? 'pin' : (S.nome ? 'home' : 'nome');
  draw();
}

/* ===== Navegação / desenho ===== */
async function draw() {
  const f = VIEWS[S.view]; if (!f) return;
  const html = await f();
  $('#app').innerHTML = html;
  updateNet();
}
function go(v) { S.view = v; S.msg = ''; draw(); window.scrollTo(0, 0); }
function updateNet() {
  document.querySelectorAll('.net').forEach(el => {
    const on = navigator.onLine;
    el.textContent = on ? '● online' : '● offline';
    el.className = 'chip net ' + (on ? 'on' : 'off');
  });
}
const topBar = t => `<div class="top"><b>${esc(t)}</b><span class="chip net"></span></div>`;
const backBtn = (act = 'home', txt = '← Início') => `<button class="btn ghost" data-act="${act}">${txt}</button>`;

/* ===== Telas ===== */
function vPin() {
  return `<div class="card center"><h1>Pesquise Offline</h1><p class="mut">Digite o PIN de acesso</p>
  <input id="pin" class="big" type="password" inputmode="numeric" autocomplete="off" maxlength="12">
  <button class="btn" data-act="pinOk">Entrar</button><p class="err">${esc(S.msg)}</p></div>`;
}
function vNome() {
  return `${topBar('Quem é você?')}<div class="card"><p>Digite seu nome. Ele ficará registrado em todas as suas coletas.</p>
  <label>Nome do pesquisador<input id="nome" value="${esc(S.nome)}" autocomplete="name"></label>
  <button class="btn" data-act="salvarNome">Continuar</button><p class="err">${esc(S.msg)}</p></div>`;
}
async function vHome() {
  const list = await getAll('entrevistas');
  const pend = list.filter(e => !e.exportada).length;
  const hoje = new Date().toDateString();
  const hojeN = list.filter(e => e.pesquisador === S.nome && new Date(e.inicio).toDateString() === hoje).length;
  const feitas = (await kvGet('tarefasFeitas')) || {};
  const tarefas = S.cfg.tarefas.map(t => `<label class="task"><input type="checkbox" data-change="tarefa" data-id="${t.id}" ${feitas[t.id] ? 'checked' : ''}><span>${esc(t.texto)}</span></label>`).join('') || '<p class="mut">Nenhuma tarefa cadastrada.</p>';
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.navigator.standalone;
  const inst = S.installEv ? `<button class="btn sec" data-act="instalar">📲 Instalar o app no celular</button>` : (ios ? `<div class="card mut">Para instalar no iPhone: toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>.</div>` : '');
  return `${topBar('Pesquise Offline')}
  <div class="card"><p>Olá, <b>${esc(S.nome)}</b> 👋</p><button class="btn big" data-act="nova">＋ Nova entrevista</button></div>
  <div class="card"><div class="stats"><div><b>${hojeN}</b><span>hoje</span></div><div><b>${list.length}</b><span>no aparelho</span></div><div class="${pend ? 'warn' : ''}"><b>${pend}</b><span>não exportadas</span></div></div>
  ${pend ? '<p class="mut">Use "Dados / enviar" para exportar e mandar as coletas ao administrador.</p>' : ''}</div>
  <div class="card"><h3>Tarefas</h3>${tarefas}</div>
  <div class="grid2"><button class="btn sec" data-act="goLista">Minhas coletas</button><button class="btn sec" data-act="goDados">Dados / enviar</button></div>
  ${inst}
  <div class="grid2"><button class="btn ghost" data-act="irAdmin">Administrador</button><button class="btn ghost" data-act="trocar">Trocar pesquisador</button></div>`;
}
function vEscolher() {
  return `${topBar('Escolha a pesquisa')}${S.cfg.pesquisas.map(p => `<div class="card"><h3>${esc(p.titulo)}</h3><button class="btn" data-act="startIv" data-id="${p.id}">Aplicar esta pesquisa</button></div>`).join('')}${backBtn()}`;
}

/* --- GPS --- */
function gpsMsg(e) {
  if (e && e.code === 1) return 'Permissão de localização negada. Ative o GPS/localização para este app nas configurações do celular.';
  if (e && e.code === 3) return 'Demorou demais para achar o GPS. Vá para um lugar aberto e tente de novo.';
  return 'Não foi possível obter a localização.';
}
function gpsHtml(iv) {
  if (iv.gpsBusy) return '📍 Buscando localização por GPS...';
  if (iv.gps) {
    const g = iv.gps;
    return `📍 <b>${g.lat.toFixed(5)}, ${g.lng.toFixed(5)}</b> (±${Math.round(g.acc)} m) · <a href="https://www.google.com/maps?q=${g.lat},${g.lng}" target="_blank" rel="noopener">ver no mapa (precisa de internet)</a>`;
  }
  return `📍 <span class="err">${esc(iv.gpsErr || 'Localização ainda não obtida.')}</span> <button class="mini" data-act="gpsRetry">Tentar de novo</button>`;
}
function setGpsBox() { document.querySelectorAll('#gpsbox,#gpsbox2').forEach(el => { if (S.iv) el.innerHTML = gpsHtml(S.iv); }); }
function getGps() {
  const iv = S.iv; if (!iv) return;
  iv.gpsErr = ''; iv.gpsBusy = true; setGpsBox();
  if (!navigator.geolocation) { iv.gpsErr = 'Este aparelho não oferece GPS no navegador.'; iv.gpsBusy = false; setGpsBox(); return; }
  navigator.geolocation.getCurrentPosition(
    p => { iv.gps = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, ts: new Date().toISOString() }; iv.gpsBusy = false; setGpsBox(); },
    e => { iv.gpsErr = gpsMsg(e); iv.gpsBusy = false; setGpsBox(); },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
  );
}

/* --- Gravação --- */
function recElapsed() { const iv = S.iv; return iv.recAcc + (iv.recState === 'gravando' ? Date.now() - iv.recStart : 0); }
const extFor = mime => (/mp4/.test(mime || '') ? 'm4a' : /ogg/.test(mime || '') ? 'ogg' : 'webm');
async function startRec() {
  const iv = S.iv;
  try {
    if (!window.MediaRecorder || !navigator.mediaDevices) throw new Error('Este navegador não grava áudio.');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(m => MediaRecorder.isTypeSupported(m)) || '';
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : {});
    iv.mime = rec.mimeType || mime || 'audio/webm';
    rec.ondataavailable = e => {
      if (!e.data || !e.data.size) return;
      iv.chunks.push(e.data);
      iv.pend.push(put('chunks', { k: iv.id + ':' + String(iv.chunkN).padStart(5, '0'), id: iv.id, n: iv.chunkN++, blob: e.data, mime: iv.mime, t: Date.now() }).catch(() => { }));
    };
    rec.start(5000);
    iv.rec = rec; iv.stream = stream; iv.recState = 'gravando'; iv.recStart = Date.now(); iv.recErr = '';
  } catch (e) {
    iv.recState = 'erro'; iv.recErr = e && e.message ? e.message : 'Permissão de microfone negada.';
  }
}
function stopRec() {
  const iv = S.iv;
  return new Promise(res => {
    if (!iv.rec) { res(null); return; }
    const r = iv.rec;
    const done = async () => {
      try { iv.stream && iv.stream.getTracks().forEach(t => t.stop()); } catch (e) { }
      await Promise.all(iv.pend);
      iv.recState = 'parado';
      res(iv.chunks.length ? new Blob(iv.chunks, { type: iv.mime || 'audio/webm' }) : null);
    };
    if (r.state === 'inactive') { done(); return; }
    r.onstop = done;
    try { r.stop(); } catch (e) { done(); }
  });
}
async function clearChunks(id) {
  const all = await getAll('chunks');
  for (const c of all) if (c.id === id) await del('chunks', c.k);
}
async function recoverOrphans() {
  const ch = await getAll('chunks'); if (!ch.length) return;
  const by = {};
  ch.forEach(c => (by[c.id] = by[c.id] || []).push(c));
  for (const id in by) {
    const arr = by[id].sort((a, b) => a.n - b.n);
    const mime = arr[0].mime || 'audio/webm';
    if (!(await getOne('entrevistas', id))) {
      await put('audios', { id, blob: new Blob(arr.map(c => c.blob), { type: mime }), mime });
      await put('entrevistas', { id, pesquisaId: '', pesquisaTitulo: '(entrevista interrompida)', pesquisador: S.nome || '', inicio: new Date(arr[0].t || Date.now()).toISOString(), fim: null, status: 'interrompida', gps: null, perfil: {}, respostas: {}, temAudio: true, audioExt: extFor(mime), pausas: 0, exportada: false });
    }
    for (const c of arr) await del('chunks', c.k);
  }
}
async function wake() { try { if ('wakeLock' in navigator) S.wl = await navigator.wakeLock.request('screen'); } catch (e) { } }
function unwake() { try { S.wl && S.wl.release(); } catch (e) { } S.wl = null; }

/* --- Entrevista --- */
function buildSteps(p) {
  const tri = p.perguntas.filter(q => q.encerraSe);
  const resto = p.perguntas.filter(q => !q.encerraSe);
  const perfil = [
    { id: '_idade', perfil: 'idade', texto: 'Qual a sua faixa de idade?', opcoes: FAIXAS_IDADE, obrigatoria: true },
    { id: '_genero', perfil: 'genero', texto: 'Qual o seu gênero?', opcoes: GENEROS, obrigatoria: true },
    { id: '_bairro', perfil: 'bairro', texto: 'Em qual bairro você mora?', opcoes: [...S.cfg.bairros, OUTRO], obrigatoria: true }
  ];
  return [...tri, ...perfil, ...resto];
}
function startIv(id) {
  const p = S.cfg.pesquisas.find(x => x.id === id); if (!p) return;
  S.iv = { id: uid(), pesquisaId: p.id, pesquisaTitulo: p.titulo, steps: buildSteps(p), idx: 0, sel: {}, outro: {}, inicio: new Date().toISOString(), gps: null, gpsErr: '', gpsBusy: false, recState: 'parado', recAcc: 0, recStart: 0, pausas: 0, chunks: [], pend: [], chunkN: 0, mime: '', begun: false };
  go('ivstart'); getGps();
}
function vIvStart() {
  const iv = S.iv;
  return `${topBar('Nova entrevista')}<div class="card"><h3>${esc(iv.pesquisaTitulo)}</h3>
  <p><b>Localização (GPS)</b></p><div id="gpsbox">${gpsHtml(iv)}</div>
  <p class="mut" style="margin-top:14px">🎙 O áudio é gravado durante toda a entrevista. Use o botão <b>Pausar</b> se o entrevistado precisar atender algo. Dica: avise o entrevistado que a conversa está sendo gravada.</p>
  <button class="btn big" data-act="ivBegin">Começar entrevista</button>
  <button class="btn ghost" data-act="cancelIv">Cancelar</button></div>`;
}
function ivBar() {
  const iv = S.iv; let rec;
  if (iv.recState === 'gravando') rec = `<span class="rec">● Gravando <b id="rectime">${fmtDur(recElapsed())}</b></span><button class="mini" data-act="recPause">⏸ Pausar</button>`;
  else if (iv.recState === 'pausada') rec = `<span class="rec pause">⏸ Gravação pausada <b id="rectime">${fmtDur(recElapsed())}</b></span><button class="mini ok" data-act="recResume">▶ Retomar</button>`;
  else rec = `<span class="rec off">🎙 Sem gravação${iv.recErr ? ' (' + esc(iv.recErr) + ')' : ''}</span>`;
  return `<div class="ivbar ${iv.recState === 'pausada' ? 'paused' : ''}"><div class="gps" id="gpsbox2">${gpsHtml(iv)}</div><div class="recrow">${rec}</div></div>`;
}
const curQ = () => S.iv.steps[S.iv.idx];
function saveOutro() { const el = $('#outro'); if (el && S.iv) S.iv.outro[curQ().id] = el.value; }
function vIvStep() {
  const iv = S.iv, q = curQ(), sel = iv.sel[q.id], last = iv.idx === iv.steps.length - 1;
  const ops = q.opcoes.map((o, i) => `<label class="opt ${sel === o ? 'sel' : ''}"><input type="radio" name="op" ${sel === o ? 'checked' : ''} data-act="pick" data-i="${i}"><span>${esc(o)}</span></label>`).join('');
  const outro = sel === OUTRO ? `<input id="outro" placeholder="Digite aqui" value="${esc(iv.outro[q.id] || '')}">` : '';
  return `${ivBar()}<div class="card"><div class="prog">Pergunta ${iv.idx + 1} de ${iv.steps.length}${q.obrigatoria ? '' : ' · opcional'}</div>
  <h2>${esc(q.texto)}</h2>${ops}${outro}
  <div class="nav">${iv.idx > 0 ? '<button class="btn sec" data-act="prev">Voltar</button>' : '<span></span>'}<button class="btn" data-act="next">${last ? 'Finalizar entrevista' : 'Próxima'}</button></div></div>
  <button class="btn ghost" data-act="cancelIv">Cancelar entrevista</button>`;
}
async function finishIv(status) {
  const iv = S.iv;
  const blob = await stopRec();
  unwake();
  const respostas = {}, perfil = {};
  iv.steps.forEach(q => {
    const sel = iv.sel[q.id]; if (sel === undefined) return;
    const val = sel === OUTRO ? (iv.outro[q.id] || '').trim() : sel;
    if (q.perfil) perfil[q.perfil] = val; else respostas[q.id] = { pergunta: q.texto, resposta: val };
  });
  const rec = { id: iv.id, pesquisaId: iv.pesquisaId, pesquisaTitulo: iv.pesquisaTitulo, pesquisador: S.nome, inicio: iv.inicio, fim: new Date().toISOString(), status, gps: iv.gps, perfil, respostas, temAudio: false, audioExt: '', pausas: iv.pausas, exportada: false };
  if (status === 'completa' && blob) { await put('audios', { id: iv.id, blob, mime: iv.mime }); rec.temAudio = true; rec.audioExt = extFor(iv.mime); }
  await put('entrevistas', rec);
  await clearChunks(iv.id);
  S.iv = null; S.lastStatus = status; go('ivend');
}
async function vIvEnd() {
  const pend = (await getAll('entrevistas')).filter(e => !e.exportada).length;
  const ok = S.lastStatus === 'completa';
  return `${topBar(ok ? 'Entrevista salva' : 'Pesquisa encerrada')}<div class="card center" style="margin-top:4vh">
  <h1>${ok ? '✅' : '⛔'}</h1>
  <p>${ok ? 'A entrevista foi salva neste aparelho.' : 'A pessoa não é eleitora de ' + esc(S.cfg.cidade) + '. A pesquisa foi encerrada e o áudio descartado.'}</p>
  <p class="mut">${pend} coleta(s) ainda não exportada(s).</p>
  <button class="btn big" data-act="nova">＋ Nova entrevista</button>${backBtn()}</div>`;
}
const STATUS = { completa: ['Completa', 'ok'], encerrada_triagem: ['Encerrada (não eleitor)', 'no'], interrompida: ['Interrompida', 'no'] };
async function vLista() {
  const l = (await getAll('entrevistas')).filter(e => S.admin || e.pesquisador === S.nome).sort((a, b) => b.inicio.localeCompare(a.inicio));
  const rows = l.map(e => { const st = STATUS[e.status] || [e.status, '']; return `<div class="list-item"><span class="tag ${st[1]}">${st[0]}</span><span class="tag">${e.exportada ? 'exportada' : 'pendente'}</span><br><b>${esc(e.pesquisaTitulo)}</b><br><span class="mut">${fmtData(e.inicio)} · ${esc(e.pesquisador)}${e.perfil && e.perfil.bairro ? ' · ' + esc(e.perfil.bairro) : ''}</span>${e.temAudio ? `<div id="au-${e.id}"><button class="mini ok" data-act="play" data-id="${e.id}">▶ Ouvir áudio</button></div>` : ''}</div>`; }).join('') || '<p class="mut">Nenhuma coleta ainda.</p>';
  return `${topBar('Coletas')}<div class="card">${rows}</div>${backBtn(S.admin && S.fromAdmin ? 'admin' : 'home', '← Voltar')}`;
}

/* --- Dados / exportação --- */
function csvEsc(v) { v = v == null ? '' : String(v); return /[";\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function buildCsv(list) {
  const perguntas = [...new Set(list.flatMap(e => Object.values(e.respostas || {}).map(r => r.pergunta)))];
  const head = ['id', 'pesquisa', 'pesquisador', 'inicio', 'fim', 'status', 'latitude', 'longitude', 'precisao_m', 'idade', 'genero', 'bairro', ...perguntas, 'audio'];
  const rows = list.map(e => {
    const byQ = {}; Object.values(e.respostas || {}).forEach(r => { byQ[r.pergunta] = r.resposta; });
    const g = e.gps, p = e.perfil || {};
    return [e.id, e.pesquisaTitulo, e.pesquisador, e.inicio, e.fim, e.status, g ? g.lat : '', g ? g.lng : '', g ? Math.round(g.acc) : '', p.idade || '', p.genero || '', p.bairro || '', ...perguntas.map(q => (byQ[q] == null ? '' : byQ[q])), e.temAudio ? e.id + '.' + (e.audioExt || 'webm') : ''].map(csvEsc).join(';');
  });
  return '\ufeff' + [head.map(csvEsc).join(';'), ...rows].join('\r\n');
}
const crcT = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = crcT[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
async function makeZip(files) {
  const enc = new TextEncoder(), parts = [], central = []; let off = 0, cdSize = 0;
  for (const f of files) {
    const data = new Uint8Array(await f.blob.arrayBuffer()), name = enc.encode(f.name), crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true); lh.setUint16(10, 0, true); lh.setUint16(12, 0x21, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, 0, true); ch.setUint16(14, 0x21, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
    central.push(ch.buffer, name); cdSize += 46 + name.length;
    off += 30 + name.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}
async function saveFile(name, blob, share) {
  if (share && navigator.canShare) {
    const f = new File([blob], name, { type: blob.type });
    if (navigator.canShare({ files: [f] })) {
      try { await navigator.share({ files: [f], title: name }); return true; } catch (e) { if (e && e.name === 'AbortError') return false; }
    }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
  return true;
}
async function markExported(list) { for (const e of list) { if (!e.exportada) { e.exportada = true; await put('entrevistas', e); } } }
async function dadosBody() {
  const l = await getAll('entrevistas');
  const pend = l.filter(e => !e.exportada).length, aud = l.filter(e => e.temAudio).length;
  const admin = S.admin ? `
  <div class="card"><h3>Importar coletas (administrador)</h3><p class="mut">Escolha o arquivo de backup (.json) enviado pelos pesquisadores.</p>
  <input type="file" accept=".json,application/json" data-change="impBackup"></div>
  <div class="card"><h3>Configuração das pesquisas</h3><p class="mut">Gere um arquivo com as pesquisas, bairros e tarefas para enviar aos pesquisadores.</p>
  <button class="btn sec" data-act="expConfig">Exportar configuração</button>
  <button class="btn danger" data-act="apagarTudo">Apagar todas as coletas deste aparelho</button></div>` : '';
  return `<div class="card"><h3>Exportar coletas</h3><p class="mut">${l.length} coleta(s) · ${pend} ainda não exportada(s) · ${aud} com áudio</p>
  <button class="btn" data-act="expCsv">📄 Planilha (CSV)</button>
  <button class="btn sec" data-act="expBackup">💾 Backup (.json)</button>
  <button class="btn sec" data-act="expBackupShare">📤 Compartilhar backup (WhatsApp, e-mail...)</button>
  <button class="btn sec" data-act="expAudios">🎙 Áudios (.zip)</button>
  <button class="btn sec" data-act="expAudiosShare">📤 Compartilhar áudios</button></div>
  <div class="card"><h3>Receber configuração</h3><p class="mut">Importe o arquivo de configuração enviado pelo administrador (pesquisas, bairros e tarefas).</p>
  <input type="file" accept=".json,application/json" data-change="impConfig"></div>${admin}`;
}
async function vDados() { return `${topBar('Dados / enviar')}${await dadosBody()}${backBtn()}`; }

/* --- Administrador --- */
function vAdminPin() {
  return `${topBar('Administrador')}<div class="card center" style="margin-top:6vh"><p>Digite o PIN do administrador</p>
  <input id="apin" class="big" type="password" inputmode="numeric" autocomplete="off" maxlength="12">
  <button class="btn" data-act="adminOk">Entrar</button><p class="err">${esc(S.msg)}</p>${backBtn()}</div>`;
}
const optSel = (k, label, opts, cur) => `<label>${label}<select data-change="filtro" data-k="${k}"><option value="">Todos</option>${opts.map(o => `<option value="${esc(o.v)}" ${cur === o.v ? 'selected' : ''}>${esc(o.t)}</option>`).join('')}</select></label>`;
async function aPainel() {
  const all = await getAll('entrevistas'), f = S.filtros;
  const base = all.filter(e => (!f.pesquisa || e.pesquisaId === f.pesquisa) && (!f.idade || (e.perfil || {}).idade === f.idade) && (!f.genero || (e.perfil || {}).genero === f.genero) && (!f.bairro || (e.perfil || {}).bairro === f.bairro));
  const comp = base.filter(e => e.status === 'completa');
  const enc = base.filter(e => e.status === 'encerrada_triagem').length;
  const count = (arr, fn) => { const m = {}; arr.forEach(e => { const k = fn(e) || '(sem informação)'; m[k] = (m[k] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
  const bars = (ent, total) => ent.map(([k, n]) => { const pct = total ? Math.round(n * 100 / total) : 0; return `<div class="bar"><div class="fill" style="width:${pct}%"></div><span>${esc(k)}</span><b>${n} · ${pct}%</b></div>`; }).join('') || '<p class="mut">Sem dados.</p>';
  const porQ = {};
  comp.forEach(e => Object.values(e.respostas || {}).forEach(r => { (porQ[r.pergunta] = porQ[r.pergunta] || []).push(r.resposta); }));
  const perguntasHtml = Object.entries(porQ).map(([q, arr]) => { const m = {}; arr.forEach(a => { m[a] = (m[a] || 0) + 1; }); return `<div class="card"><h3>${esc(q)}</h3>${bars(Object.entries(m).sort((a, b) => b[1] - a[1]), arr.length)}<p class="mut">${arr.length} resposta(s)</p></div>`; }).join('');
  const bairros = [...new Set([...S.cfg.bairros, ...all.map(e => (e.perfil || {}).bairro).filter(Boolean)])];
  return `<div class="card"><h3>Filtros</h3><div class="filters">
  ${optSel('pesquisa', 'Pesquisa', S.cfg.pesquisas.map(p => ({ v: p.id, t: p.titulo })), f.pesquisa)}
  ${optSel('idade', 'Idade', FAIXAS_IDADE.map(x => ({ v: x, t: x })), f.idade)}
  ${optSel('genero', 'Gênero', GENEROS.map(x => ({ v: x, t: x })), f.genero)}
  ${optSel('bairro', 'Bairro', bairros.map(x => ({ v: x, t: x })), f.bairro)}</div></div>
  <div class="card"><div class="stats"><div><b>${base.length}</b><span>coletas</span></div><div><b>${comp.length}</b><span>completas</span></div><div><b>${enc}</b><span>não eleitores</span></div></div></div>
  <div class="card"><h3>Coletas por pesquisador</h3>${bars(count(base, e => e.pesquisador), base.length)}</div>
  <div class="card"><h3>Coletas por bairro</h3>${bars(count(comp, e => (e.perfil || {}).bairro), comp.length)}</div>
  ${perguntasHtml}`;
}
function aPesquisas() {
  return `<button class="btn" data-act="newP">＋ Nova pesquisa</button>${S.cfg.pesquisas.map(p => `<div class="card"><h3>${esc(p.titulo)}</h3><p class="mut">${p.perguntas.length} pergunta(s)</p><div class="grid2"><button class="btn sec" data-act="editP" data-id="${p.id}">Editar</button><button class="btn danger" data-act="delP" data-id="${p.id}">Excluir</button></div></div>`).join('')}`;
}
function aConfig() {
  const c = S.cfg;
  return `<div class="card"><label>Cidade da pesquisa<input id="c-cidade" value="${esc(c.cidade)}"></label>
  <label>PIN de acesso (pesquisadores)<input id="c-pin" value="${esc(c.pinAcesso)}" inputmode="numeric"></label>
  <label>PIN do administrador<input id="c-apin" value="${esc(c.pinAdmin)}" inputmode="numeric"></label>
  <label>Bairros (um por linha)<textarea id="c-bairros" rows="6">${esc(c.bairros.join('\n'))}</textarea></label>
  <label>Tarefas dos pesquisadores (uma por linha)<textarea id="c-tarefas" rows="5">${esc(c.tarefas.map(t => t.texto).join('\n'))}</textarea></label>
  <button class="btn" data-act="saveCfg">Salvar configuração</button></div>`;
}
async function vAdmin() {
  const tabs = [['painel', 'Painel'], ['pesquisas', 'Pesquisas'], ['coletas', 'Coletas'], ['config', 'Config'], ['dados', 'Dados']];
  let body = '';
  if (S.adminTab === 'painel') body = await aPainel();
  else if (S.adminTab === 'pesquisas') body = aPesquisas();
  else if (S.adminTab === 'config') body = aConfig();
  else if (S.adminTab === 'dados') body = await dadosBody();
  else if (S.adminTab === 'coletas') { S.fromAdmin = true; body = (await vLista()).replace(/<div class="top">.*?<\/div>/, '').replace(/<button class="btn ghost"[^>]*>.*?<\/button>$/, ''); }
  return `${topBar('Administrador')}<div class="tabs">${tabs.map(([k, t]) => `<button class="${S.adminTab === k ? 'act' : ''}" data-act="tab" data-k="${k}">${t}</button>`).join('')}</div>${body}
  <button class="btn ghost" data-act="sairAdmin">Sair do modo administrador</button>`;
}
function qCard(q, i) {
  return `<div class="card qcard" data-id="${q.id}"><b>Pergunta ${i + 1}</b>
  <label>Texto<textarea class="q-tx" rows="2">${esc(q.texto)}</textarea></label>
  <label>Opções de resposta (uma por linha)<textarea class="q-op" rows="4">${esc(q.opcoes.join('\n'))}</textarea></label>
  <label>Encerrar a pesquisa se a resposta for (opcional — igual a uma das opções)<input class="q-enc" value="${esc(q.encerraSe || '')}"></label>
  <label class="chk"><input type="checkbox" class="q-ob" ${q.obrigatoria ? 'checked' : ''}> Obrigatória</label>
  <button class="btn ghost" data-act="delQ" data-i="${i}">Excluir pergunta</button></div>`;
}
function vEditSurvey() {
  const p = S.edit;
  return `${topBar('Editar pesquisa')}<div class="card"><label>Título da pesquisa<input id="s-titulo" value="${esc(p.titulo)}"></label>
  <p class="mut">Perguntas com "Encerrar se..." são feitas primeiro (triagem). Depois vêm idade, gênero e bairro, e então as demais.</p></div>
  ${p.perguntas.map(qCard).join('')}
  <button class="btn sec" data-act="addQ">＋ Adicionar pergunta</button>
  <div class="grid2"><button class="btn" data-act="saveSurvey">Salvar</button><button class="btn ghost" data-act="cancelEdit">Cancelar</button></div>`;
}
function readEdit() {
  const p = S.edit; const t = $('#s-titulo'); if (t) p.titulo = t.value.trim();
  p.perguntas = [...document.querySelectorAll('.qcard')].map(c => {
    const opcoes = c.querySelector('.q-op').value.split('\n').map(s => s.trim()).filter(Boolean);
    return { id: c.dataset.id, texto: c.querySelector('.q-tx').value.trim(), opcoes, obrigatoria: c.querySelector('.q-ob').checked, encerraSe: c.querySelector('.q-enc').value.trim() };
  });
  return p;
}

const VIEWS = { pin: vPin, nome: vNome, home: vHome, escolher: vEscolher, ivstart: vIvStart, ivstep: vIvStep, ivend: vIvEnd, lista: vLista, dados: vDados, adminpin: vAdminPin, admin: vAdmin, editsurvey: vEditSurvey };

/* ===== Ações ===== */
const ACTS = {
  async pinOk() {
    if ($('#pin').value === S.cfg.pinAcesso) { S.unlocked = true; await kvSet('unlocked', true); go(S.nome ? 'home' : 'nome'); }
    else { S.msg = 'PIN incorreto.'; draw(); }
  },
  async salvarNome() {
    const n = $('#nome').value.trim();
    if (n.length < 2) { S.msg = 'Digite seu nome.'; draw(); return; }
    S.nome = n; await kvSet('nome', n); go('home');
  },
  trocar() { go('nome'); },
  home() { S.fromAdmin = false; go('home'); },
  goLista() { S.fromAdmin = false; go('lista'); },
  goDados() { go('dados'); },
  async instalar() { if (S.installEv) { S.installEv.prompt(); S.installEv = null; draw(); } },
  nova() {
    if (!S.cfg.pesquisas.length) { toast('Nenhuma pesquisa cadastrada. Peça ao administrador.'); return; }
    if (S.cfg.pesquisas.length === 1) startIv(S.cfg.pesquisas[0].id); else go('escolher');
  },
  startIv(d) { startIv(d.id); },
  gpsRetry() { getGps(); },
  async ivBegin() {
    const iv = S.iv; if (iv.begun) return;
    if (!iv.gps && !iv.gpsBusy && !confirm('Sem localização GPS. Continuar mesmo assim?')) return;
    iv.begun = true;
    await startRec();
    if (iv.recState === 'erro') {
      if (!confirm('Não foi possível gravar o áudio: ' + iv.recErr + '\n\nContinuar a entrevista sem gravar?')) { iv.begun = false; return; }
    }
    await wake();
    iv.idx = 0; go('ivstep');
  },
  pick(d) { saveOutro(); const q = curQ(); S.iv.sel[q.id] = q.opcoes[+d.i]; draw(); },
  prev() { saveOutro(); S.iv.idx--; draw(); window.scrollTo(0, 0); },
  async next() {
    const iv = S.iv, q = curQ(); saveOutro();
    const sel = iv.sel[q.id];
    if (q.obrigatoria && !sel) { toast('Marque uma resposta para continuar.'); return; }
    if (sel === OUTRO && !(iv.outro[q.id] || '').trim()) { toast('Digite a resposta.'); return; }
    if (q.encerraSe && sel === q.encerraSe) {
      if (!confirm('Resposta "' + sel + '". A pesquisa será encerrada. Confirmar?')) return;
      await finishIv('encerrada_triagem'); return;
    }
    if (iv.idx < iv.steps.length - 1) { iv.idx++; draw(); window.scrollTo(0, 0); } else await finishIv('completa');
  },
  recPause() { const iv = S.iv; if (iv.rec && iv.rec.state === 'recording') { iv.rec.pause(); iv.recAcc += Date.now() - iv.recStart; iv.recState = 'pausada'; iv.pausas++; draw(); } },
  recResume() { const iv = S.iv; if (iv.rec && iv.rec.state === 'paused') { iv.rec.resume(); iv.recStart = Date.now(); iv.recState = 'gravando'; draw(); } },
  async cancelIv() {
    if (!confirm('Cancelar esta entrevista? O que foi respondido e gravado será descartado.')) return;
    const iv = S.iv;
    if (iv && iv.rec) { await stopRec(); await clearChunks(iv.id); }
    unwake(); S.iv = null; go('home');
  },
  async play(d) {
    const a = await getOne('audios', d.id); if (!a) { toast('Áudio não encontrado.'); return; }
    $('#au-' + d.id).innerHTML = `<audio controls autoplay src="${URL.createObjectURL(a.blob)}"></audio>`;
  },
  /* exportações */
  async expCsv() {
    const l = await getAll('entrevistas'); if (!l.length) { toast('Nada para exportar.'); return; }
    await saveFile('coletas-' + stamp() + '.csv', new Blob([buildCsv(l)], { type: 'text/csv;charset=utf-8' }));
    await markExported(l); toast('Planilha gerada.'); draw();
  },
  async expBackup() { await backup(false); },
  async expBackupShare() { await backup(true); },
  async expAudios() { await audios(false); },
  async expAudiosShare() { await audios(true); },
  async expConfig() {
    const c = S.cfg;
    const j = { app: 'pesquise-offline', tipo: 'config', versao: 1, config: { cidade: c.cidade, pinAcesso: c.pinAcesso, bairros: c.bairros, tarefas: c.tarefas, pesquisas: c.pesquisas } };
    await saveFile('config-pesquisa-' + stamp() + '.json', new Blob([JSON.stringify(j)], { type: 'application/json' }), true);
  },
  async apagarTudo() {
    if (!confirm('Apagar TODAS as coletas e áudios deste aparelho? Isso não pode ser desfeito.')) return;
    if (!confirm('Tem certeza? Exporte antes se ainda não exportou.')) return;
    await clearStore('entrevistas'); await clearStore('audios'); await clearStore('chunks'); toast('Dados apagados.'); draw();
  },
  /* administrador */
  irAdmin() { S.msg = ''; S.view = 'adminpin'; draw(); },
  adminOk() {
    if ($('#apin').value === S.cfg.pinAdmin) { S.admin = true; S.adminTab = 'painel'; go('admin'); }
    else { S.msg = 'PIN incorreto.'; draw(); }
  },
  sairAdmin() { S.admin = false; S.fromAdmin = false; go('home'); },
  tab(d) { S.adminTab = d.k; S.fromAdmin = d.k === 'coletas'; draw(); },
  newP() { S.edit = { id: uid(), titulo: '', perguntas: [{ id: uid(), texto: '', opcoes: ['Sim', 'Não'], obrigatoria: true, encerraSe: '' }] }; S.editNew = true; go('editsurvey'); },
  editP(d) { S.edit = JSON.parse(JSON.stringify(S.cfg.pesquisas.find(p => p.id === d.id))); S.editNew = false; go('editsurvey'); },
  async delP(d) {
    if (!confirm('Excluir esta pesquisa? As coletas já feitas continuam salvas.')) return;
    S.cfg.pesquisas = S.cfg.pesquisas.filter(p => p.id !== d.id); await kvSet('cfg', S.cfg); draw();
  },
  addQ() { readEdit(); S.edit.perguntas.push({ id: uid(), texto: '', opcoes: ['Sim', 'Não'], obrigatoria: true, encerraSe: '' }); draw(); },
  delQ(d) { readEdit(); S.edit.perguntas.splice(+d.i, 1); draw(); },
  cancelEdit() { S.adminTab = 'pesquisas'; go('admin'); },
  async saveSurvey() {
    const p = readEdit();
    if (!p.titulo) { toast('Dê um título à pesquisa.'); return; }
    if (!p.perguntas.length) { toast('Adicione ao menos uma pergunta.'); return; }
    for (const q of p.perguntas) {
      if (!q.texto) { toast('Toda pergunta precisa de texto.'); return; }
      if (q.opcoes.length < 2) { toast('Cada pergunta precisa de pelo menos 2 opções.'); return; }
      if (q.encerraSe && !q.opcoes.includes(q.encerraSe)) { toast('"Encerrar se" precisa ser igual a uma das opções.'); return; }
    }
    const i = S.cfg.pesquisas.findIndex(x => x.id === p.id);
    if (i >= 0) S.cfg.pesquisas[i] = p; else S.cfg.pesquisas.push(p);
    await kvSet('cfg', S.cfg); toast('Pesquisa salva.'); S.adminTab = 'pesquisas'; go('admin');
  },
  async saveCfg() {
    const c = S.cfg, lines = id => $(id).value.split('\n').map(s => s.trim()).filter(Boolean);
    const pin = $('#c-pin').value.trim(), apin = $('#c-apin').value.trim();
    if (pin.length < 4 || apin.length < 4) { toast('Os PINs precisam ter pelo menos 4 números.'); return; }
    c.cidade = $('#c-cidade').value.trim() || c.cidade; c.pinAcesso = pin; c.pinAdmin = apin; c.bairros = lines('#c-bairros');
    const antigas = c.tarefas; c.tarefas = lines('#c-tarefas').map(t => { const o = antigas.find(a => a.texto === t); return o || { id: uid(), texto: t }; });
    await kvSet('cfg', c); toast('Configuração salva.'); draw();
  }
};
async function backup(share) {
  const l = await getAll('entrevistas'); if (!l.length) { toast('Nada para exportar.'); return; }
  const j = { app: 'pesquise-offline', tipo: 'coletas', versao: 1, exportadoEm: new Date().toISOString(), entrevistas: l };
  const ok = await saveFile('backup-coletas-' + stamp() + '.json', new Blob([JSON.stringify(j)], { type: 'application/json' }), share);
  if (ok) { await markExported(l); toast('Backup gerado.'); draw(); }
}
async function audios(share) {
  const l = (await getAll('entrevistas')).filter(e => e.temAudio); if (!l.length) { toast('Nenhum áudio para exportar.'); return; }
  toast('Gerando arquivo de áudios...');
  const files = [];
  for (const e of l) { const a = await getOne('audios', e.id); if (a) files.push({ name: e.id + '.' + (e.audioExt || 'webm'), blob: a.blob }); }
  const zip = await makeZip(files);
  await saveFile('audios-' + stamp() + '.zip', zip, share);
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const fn = ACTS[el.dataset.act]; if (fn) fn(el.dataset, el, e);
});
document.addEventListener('change', async e => {
  const el = e.target.closest('[data-change]'); if (!el) return;
  const k = el.dataset.change;
  if (k === 'tarefa') { const f = (await kvGet('tarefasFeitas')) || {}; f[el.dataset.id] = el.checked; await kvSet('tarefasFeitas', f); }
  else if (k === 'filtro') { S.filtros[el.dataset.k] = el.value; draw(); }
  else if (k === 'impBackup') {
    const f = el.files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text()); if (!Array.isArray(j.entrevistas)) throw new Error('x');
      let n = 0;
      for (const x of j.entrevistas) { if (!x || !x.id || (await getOne('entrevistas', x.id))) continue; x.exportada = true; x.importada = true; await put('entrevistas', x); n++; }
      toast(n + ' coleta(s) importada(s).'); draw();
    } catch (err) { toast('Arquivo inválido.'); }
  } else if (k === 'impConfig') {
    const f = el.files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text()); const c = j.config; if (!c || !Array.isArray(c.pesquisas)) throw new Error('x');
      S.cfg = { ...S.cfg, cidade: c.cidade || S.cfg.cidade, pinAcesso: c.pinAcesso || S.cfg.pinAcesso, bairros: c.bairros || S.cfg.bairros, tarefas: c.tarefas || S.cfg.tarefas, pesquisas: c.pesquisas };
      await kvSet('cfg', S.cfg); toast('Configuração importada.'); draw();
    } catch (err) { toast('Arquivo inválido.'); }
  }
});
setInterval(() => { const el = $('#rectime'); if (el && S.iv && S.iv.recState !== 'parado' && S.iv.recState !== 'erro') el.textContent = fmtDur(recElapsed()); }, 1000);
window.addEventListener('online', updateNet);
window.addEventListener('offline', updateNet);
window.addEventListener('beforeunload', e => { if (S.iv && S.iv.begun) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.iv && S.view === 'ivstep') wake(); });
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.installEv = e; if (S.view === 'home') draw(); });
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { }));
boot();
