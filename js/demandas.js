/* Controle de demandas por parceiro */
{
  'use strict';
  const A = window.Armazenamento;
  const $ = s => document.querySelector(s);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const novoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const DIA = 86400000;
  const inicioDia = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
  const hoje = () => inicioDia(Date.now());
  const SEM = '__sem__';

  const estado = {
    parceiros: [],          // carteira importada no Gerencial: { id, nome, pv }
    demandas: [],
    aba: 'pendente',
    filtroParc: '',
    soUrgentes: false,         // chave do parceiro (id, nome livre ou SEM)
    busca: '',
    buscaParc: '',
    tag: null,              // parceiro escolhido na caixa de registro
    sug: [], sugIdx: -1,
    editando: null,
    desfazer: null
  };

  /* ---------- Dados ---------- */
  const chave = d => d.parceiroId ? 'id:' + d.parceiroId : d.parceiroNome ? 'nm:' + norm(d.parceiroNome) : SEM;
  const salvar = () => A.gravar('demandas', estado.demandas);

  async function carregar() {
    const dem = await A.ler('demandas');
    if (Array.isArray(dem)) estado.demandas = dem.map(migrar);
    await carregarBase();
  }

  // Lê a carteira importada no Gerencial (de novo sempre que a página volta a ficar visível)
  let assinaturaBase = '';
  async function carregarBase() {
    const base = await A.ler('base');
    const regs = base && Array.isArray(base.registros) ? base.registros : [];
    const assinatura = regs.length + '|' + (base && base.atualizadoBI || '');
    if (assinatura === assinaturaBase) return;
    assinaturaBase = assinatura;
    estado.parceiros = [];
    if (regs.length) {
      const vistos = new Set();
      for (const r of base.registros) {
        if (!r || !r.nome) continue;
        const id = String(r.id == null ? '' : r.id).trim();
        const k = id || norm(r.nome);
        if (vistos.has(k)) continue;
        vistos.add(k);
        const pvCod = r.pvCod == null ? '' : String(r.pvCod).trim();
        estado.parceiros.push({ id, nome: String(r.nome).trim(), pv: r.pvNome ? String(r.pvNome).trim() : '', pvCod, n: [r.nome, id, r.pvNome, pvCod].map(norm).join(' ') });
      }
      estado.parceiros.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    }
    if (await vincularLivres()) await salvar();
    atualizarSetores();
    $('#dlParceiros').innerHTML = estado.parceiros.map(p => `<option value="${esc(p.nome)}">${esc(p.id)}</option>`).join('');
    render();
  }

  // Garante os campos novos (dependência e histórico) em demandas antigas
  function migrar(d) {
    if (!Array.isArray(d.hist)) {
      d.hist = [{ em: d.criada, tipo: 'sis', txt: 'Demanda registrada' }];
      if (d.obs) d.hist.push({ em: d.criada, tipo: 'nota', txt: d.obs });
      if (d.finalizada) d.hist.push({ em: d.finalizada, tipo: 'sis', txt: 'Finalizada' });
    }
    d.obs = '';
    d.setor = d.setor || '';
    d.atualizada = d.atualizada || d.finalizada || d.criada;
    return d;
  }
  // Demandas registradas antes da carteira carregar: se o texto do parceiro é um código ou nome da carteira, vincula
  async function vincularLivres() {
    let mudou = false;
    for (const d of estado.demandas) {
      if (d.parceiroId || !d.parceiroNome) continue;
      const t = norm(d.parceiroNome);
      const p = estado.parceiros.find(x => norm(x.id) === t || norm(x.nome) === t || (x.pvCod && norm(x.pvCod) === t));
      if (p) { d.parceiroId = p.id; d.parceiroNome = p.nome; mudou = true; }
    }
    return mudou;
  }
  const registrar = (d, txt, tipo = 'sis') => { const em = Date.now(); d.hist.push({ em, tipo, txt }); d.atualizada = em; };
  function atualizarSetores() {
    const set = new Map();
    for (const d of estado.demandas) if (d.setor) set.set(norm(d.setor), d.setor);
    $('#dlSetores').innerHTML = [...set.values()].sort((a, b) => a.localeCompare(b, 'pt-BR')).map(v => `<option value="${esc(v)}">`).join('');
  }

  /* Encontra parceiros pelo texto digitado: todas as palavras precisam aparecer no nome, código ou ponto de venda */
  function procurar(txt, lim = 8) {
    const t = norm(txt);
    if (t.length < 2) return [];
    const partes = t.split(/\s+/);
    const achados = estado.parceiros.filter(p => partes.every(w => p.n.includes(w)));
    // nomes livres já usados em demandas anteriores
    const livres = new Map();
    for (const d of estado.demandas) if (!d.parceiroId && d.parceiroNome && partes.every(w => norm(d.parceiroNome).includes(w))) livres.set(norm(d.parceiroNome), { id: '', nome: d.parceiroNome, pv: 'fora da carteira' });
    const ini = p => norm(p.nome).startsWith(t) ? 0 : 1;
    return [...achados.sort((a, b) => ini(a) - ini(b)), ...livres.values()].slice(0, lim);
  }

  function casarExato(txt) {
    const t = norm(txt);
    if (!t) return null;
    const exato = estado.parceiros.find(p => norm(p.nome) === t || norm(p.id) === t || (p.pvCod && norm(p.pvCod) === t));
    if (exato) return exato;
    const r = procurar(txt, 3);
    return r.length === 1 ? r[0] : null;
  }

  /* ---------- Registro rápido ---------- */
  const entrada = $('#entrada'), listaSug = $('#sugestoes');

  function mostrarTag() {
    const el = $('#tagParceiro');
    if (!estado.tag) { el.hidden = true; entrada.placeholder = 'Parceiro – o que precisa ser feito'; return; }
    el.hidden = false;
    el.innerHTML = `<span title="${esc(estado.tag.nome)}">${esc(estado.tag.nome)}</span><button type="button" aria-label="Tirar parceiro">&times;</button>`;
    el.querySelector('button').onclick = () => { estado.tag = null; mostrarTag(); entrada.focus(); };
    entrada.placeholder = 'O que precisa ser feito?';
  }

  function atualizarSug() {
    estado.sug = estado.tag ? [] : procurar(entrada.value.split(/\s[-–—:]\s?|:/)[0]);
    // se já digitou o separador, não insiste com sugestões
    if (/\s[-–—]\s|:/.test(entrada.value)) estado.sug = [];
    estado.sugIdx = estado.sug.length ? 0 : -1;
    desenharSug();
  }

  function desenharSug() {
    if (!estado.sug.length) { listaSug.hidden = true; listaSug.innerHTML = ''; return; }
    listaSug.hidden = false;
    listaSug.innerHTML = estado.sug.map((p, i) => {
      const pend = estado.demandas.filter(d => d.status === 'pendente' && chave(d) === (p.id ? 'id:' + p.id : 'nm:' + norm(p.nome))).length;
      return `<li role="option" data-i="${i}" aria-selected="${i === estado.sugIdx}"><span><b>${esc(p.nome)}</b>${p.pv ? ` <small>· ${esc(p.pv)}</small>` : ''}</span><small>${[p.id ? 'cód. ' + esc(p.id) : '', p.pvCod ? 'PV ' + esc(p.pvCod) : ''].filter(Boolean).join(' · ')}${pend ? ` · ${pend} pendente${pend > 1 ? 's' : ''}` : ''}</small></li>`;
    }).join('') + '<li class="muted small" style="cursor:default;background:none">Tab ou Enter escolhe · Esc fecha</li>';
  }

  function escolher(i) {
    const p = estado.sug[i];
    if (!p) return;
    estado.tag = p;
    entrada.value = '';
    estado.sug = []; desenharSug(); mostrarTag();
    entrada.focus();
  }

  listaSug.addEventListener('mousedown', e => { const li = e.target.closest('li[data-i]'); if (li) { e.preventDefault(); escolher(+li.dataset.i); } });
  entrada.addEventListener('input', atualizarSug);
  entrada.addEventListener('keydown', e => {
    const abertas = !listaSug.hidden && estado.sug.length;
    if (abertas && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      estado.sugIdx = (estado.sugIdx + (e.key === 'ArrowDown' ? 1 : -1) + estado.sug.length) % estado.sug.length;
      desenharSug();
    } else if (abertas && (e.key === 'Tab' || e.key === 'Enter')) {
      e.preventDefault(); escolher(estado.sugIdx);
    } else if (e.key === 'Escape') {
      estado.sug = []; desenharSug();
    } else if (e.key === 'Backspace' && !entrada.value && estado.tag) {
      estado.tag = null; mostrarTag();
    }
  });
  entrada.addEventListener('blur', () => setTimeout(() => { estado.sug = []; desenharSug(); }, 120));

  $('#form').addEventListener('submit', async e => {
    e.preventDefault();
    let txt = entrada.value.trim();
    if (!txt) { entrada.focus(); return; }
    let parc = estado.tag;
    if (!parc) {
      const m = txt.match(/^(.+?)\s*(?:\s[-–—]\s|:)\s*(.+)$/);
      if (m) {
        const achado = casarExato(m[1]);
        parc = achado || { id: '', nome: m[1].trim() };
        txt = m[2].trim();
      }
    }
    let prio = 'normal';
    if (/!+\s*$/.test(txt)) { prio = 'urgente'; txt = txt.replace(/\s*!+\s*$/, ''); }
    if (!txt) return;
    txt = txt.charAt(0).toUpperCase() + txt.slice(1);
    const d = { id: novoId(), desc: txt, parceiroId: parc && parc.id ? parc.id : '', parceiroNome: parc ? parc.nome : '', status: 'pendente', prio, prazo: '', setor: '', obs: '', criada: Date.now(), finalizada: null };
    d.hist = [{ em: d.criada, tipo: 'sis', txt: 'Demanda registrada' + (prio === 'urgente' ? ' como urgente' : '') }];
    d.atualizada = d.criada;
    estado.demandas.unshift(d);
    await salvar();
    entrada.value = ''; estado.tag = null; mostrarTag(); atualizarSug();
    if (estado.aba === 'finalizada') estado.aba = 'pendente';
    render();
    aviso(`Demanda registrada${d.parceiroNome ? ' para ' + d.parceiroNome : ''}.`, async () => {
      estado.demandas = estado.demandas.filter(x => x.id !== d.id); await salvar(); render();
    });
    entrada.focus();
  });

  /* ---------- Ações ---------- */
  async function alternar(id) {
    const d = estado.demandas.find(x => x.id === id);
    if (!d) return;
    const antes = { status: d.status, finalizada: d.finalizada, atualizada: d.atualizada, n: d.hist.length };
    if (d.status === 'pendente') { d.status = 'finalizada'; d.finalizada = Date.now(); registrar(d, 'Finalizada'); }
    else { d.status = 'pendente'; d.finalizada = null; registrar(d, 'Reaberta'); }
    await salvar(); render();
    aviso(d.status === 'finalizada' ? 'Demanda finalizada.' : 'Demanda voltou para pendentes.', async () => { d.hist.length = antes.n; delete antes.n; Object.assign(d, antes); await salvar(); render(); });
  }

  function abrir(id) {
    const d = estado.demandas.find(x => x.id === id);
    if (!d) return;
    estado.editando = d;
    $('#eDesc').value = d.desc;
    $('#eParc').value = d.parceiroNome || '';
    $('#ePrazo').value = d.prazo || '';
    $('#ePrio').value = d.prio || 'normal';
    $('#eSetor').value = d.setor || '';
    $('#eObs').value = '';
    desenharHist(d);
    $('#eInfo').textContent = `Registrada em ${dataHora(d.criada)}${d.finalizada ? ' · finalizada em ' + dataHora(d.finalizada) : ''}`;
    $('#eStatus').innerHTML = d.status === 'pendente' ? '<i class="ti ti-check"></i> Finalizar' : '<i class="ti ti-arrow-back-up"></i> Reabrir';
    $('#fundo').hidden = false; $('#janela').hidden = false;
    $('#eDesc').focus();
  }
  function desenharHist(d) {
    $('#eAtual').textContent = 'Última atualização: ' + dataHora(d.atualizada);
    $('#eHist').innerHTML = d.hist.map((h, i) => ({ h, i })).reverse().map(({ h, i }) =>
      `<li class="${h.tipo === 'nota' ? 'nota' : 'sis'}"><div class="quando">${dataHora(h.em)}${h.tipo === 'nota' ? ` <button type="button" data-delh="${i}">excluir</button>` : ''}</div><div class="txt">${esc(h.txt)}</div></li>`).join('');
    $('#eHist').querySelectorAll('[data-delh]').forEach(b => b.onclick = async () => {
      d.hist.splice(+b.dataset.delh, 1); d.atualizada = Date.now();
      await salvar(); desenharHist(d); render();
    });
  }
  async function adicionarObs() {
    const d = estado.editando, txt = $('#eObs').value.trim();
    if (!d || !txt) return false;
    registrar(d, txt, 'nota');
    $('#eObs').value = '';
    await salvar(); desenharHist(d); render();
    return true;
  }
  $('#eAddObs').onclick = () => { adicionarObs(); $('#eObs').focus(); };
  $('#eObs').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); adicionarObs(); } });

  function fechar() { $('#fundo').hidden = true; $('#janela').hidden = true; estado.editando = null; }
  $('#fechar').onclick = fechar; $('#fundo').onclick = fechar;
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('#janela').hidden) fechar();
    if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') { e.preventDefault(); entrada.focus(); }
  });

  $('#formEdit').addEventListener('submit', async e => {
    e.preventDefault();
    const d = estado.editando; if (!d) return;
    await adicionarObs();
    const desc = $('#eDesc').value.trim();
    if (desc && desc !== d.desc) { d.desc = desc; registrar(d, 'Descrição alterada'); }
    const nomeP = $('#eParc').value.trim();
    if (!nomeP && d.parceiroNome) { d.parceiroId = ''; d.parceiroNome = ''; registrar(d, 'Parceiro removido'); }
    else if (nomeP && nomeP !== d.parceiroNome) { const p = casarExato(nomeP); d.parceiroId = p && p.id ? p.id : ''; d.parceiroNome = p ? p.nome : nomeP; registrar(d, 'Parceiro: ' + d.parceiroNome); }
    const setor = $('#eSetor').value.trim();
    if (setor !== d.setor) { registrar(d, setor ? 'Depende de: ' + setor : 'Dependência removida'); d.setor = setor; }
    const prazo = $('#ePrazo').value;
    if (prazo !== d.prazo) { registrar(d, prazo ? 'Prazo: ' + dataCurta(prazo) + '/' + prazo.slice(0, 4) : 'Prazo removido'); d.prazo = prazo; }
    const prio = $('#ePrio').value;
    if (prio !== d.prio) { registrar(d, prio === 'urgente' ? 'Marcada como urgente' : 'Prioridade normal'); d.prio = prio; }
    atualizarSetores();
    await salvar(); fechar(); render();
  });
  $('#eStatus').onclick = () => { const d = estado.editando; fechar(); if (d) alternar(d.id); };
  $('#eExcluir').onclick = async () => {
    const d = estado.editando; if (!d) return;
    const pos = estado.demandas.indexOf(d);
    estado.demandas.splice(pos, 1);
    await salvar(); fechar(); render();
    aviso('Demanda excluída.', async () => { estado.demandas.splice(pos, 0, d); await salvar(); render(); });
  };

  /* ---------- Aviso com desfazer ---------- */
  let tAviso;
  function aviso(msg, desfazer) {
    const t = $('#toast');
    t.innerHTML = `<span>${esc(msg)}</span>${desfazer ? '<button type="button">Desfazer</button>' : ''}`;
    t.hidden = false;
    if (desfazer) t.querySelector('button').onclick = () => { t.hidden = true; desfazer(); };
    clearTimeout(tAviso); tAviso = setTimeout(() => { t.hidden = true; }, 5000);
  }

  /* ---------- Tela ---------- */
  const dataHora = ms => new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const dataCurta = iso => { const [y, m, d] = iso.split('-'); return `${d}/${m}`; };
  function idade(ms) {
    const dias = Math.round((hoje() - inicioDia(ms)) / DIA);
    if (dias <= 0) return 'hoje ' + new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    if (dias === 1) return 'ontem';
    return `há ${dias} dias`;
  }
  const prazoMs = d => d.prazo ? new Date(d.prazo + 'T00:00:00').getTime() : null;
  const atrasada = d => d.status === 'pendente' && d.prazo && prazoMs(d) < hoje();
  const nomeChave = d => d.parceiroNome || 'Sem parceiro';

  function filtradas() {
    const b = norm(estado.busca);
    return estado.demandas.filter(d =>
      (estado.aba === 'todas' || d.status === estado.aba) &&
      (!estado.filtroParc || chave(d) === estado.filtroParc) &&
      (!estado.soUrgentes || d.prio === 'urgente') &&
      (!b || norm(d.desc + ' ' + d.parceiroNome + ' ' + d.setor + ' ' + d.hist.filter(h => h.tipo === 'nota').map(h => h.txt).join(' ')).includes(b)));
  }

  // Pendentes por ordem de registro: a mais antiga primeiro
  const ordenarPend = (a, b) => a.criada - b.criada;

  function itemHTML(d) {
    const feita = d.status === 'finalizada';
    const meta = [];
    if (!estado.filtroParc) meta.push(`<span class="parc">${esc(nomeChave(d))}</span>`);
    if (d.prio === 'urgente' && !feita) meta.push('<span class="urg"><i class="ti ti-flame"></i> urgente</span>');
    if (d.prazo && !feita) meta.push(`<span class="${atrasada(d) ? 'atraso' : ''}"><i class="ti ti-calendar"></i> ${atrasada(d) ? 'atrasada · ' : ''}prazo ${dataCurta(d.prazo)}</span>`);
    meta.push(feita ? `<span><i class="ti ti-check"></i> finalizada ${idade(d.finalizada)}</span>` : `<span><i class="ti ti-clock"></i> ${idade(d.criada)}</span>`);
    if (d.setor && !feita) meta.push(`<span class="setor"><i class="ti ti-arrow-forward-up"></i> depende de ${esc(d.setor)}</span>`);
    const notas = d.hist.filter(h => h.tipo === 'nota');
    if (notas.length) meta.push(`<span><i class="ti ti-message"></i> ${notas.length} obs.</span>`);
    if (d.atualizada && d.atualizada > d.criada + 60000 && !feita) meta.push(`<span>atualizada ${idade(d.atualizada)}</span>`);
    const ult = notas[notas.length - 1];
    return `<div class="item${feita ? ' feita' : ''}${d.prio === 'urgente' && !feita ? ' urgente' : ''}">
      <button class="check" type="button" data-alt="${d.id}" aria-label="${feita ? 'Reabrir' : 'Finalizar'}: ${esc(d.desc)}"><i class="ti ti-check"></i></button>
      <div class="item-corpo" data-abrir="${d.id}"><div class="desc">${esc(d.desc)}</div><div class="meta">${meta.join('')}</div>${ult && !feita ? `<div class="ultima" title="${esc(ult.txt)}">${esc(ult.txt)}</div>` : ''}</div>
    </div>`;
  }

  function render() {
    const pend = estado.demandas.filter(d => d.status === 'pendente');
    const fin = estado.demandas.filter(d => d.status === 'finalizada');
    const h = hoje(), semana = h - ((new Date(h).getDay() + 6) % 7) * DIA;
    const finHoje = fin.filter(d => d.finalizada >= h).length;
    const finSem = fin.filter(d => d.finalizada >= semana).length;
    const atras = pend.filter(atrasada).length;
    const urg = pend.filter(d => d.prio === 'urgente').length;

    $('#kpis').innerHTML = [
      ['pendente', pend.length, 'pendentes', '', false],
      ['pendente', urg, urg === 1 ? 'urgente' : 'urgentes', urg ? 'alerta' : '', true],
      ['pendente', atras, atras === 1 ? 'atrasada' : 'atrasadas', atras ? 'alerta' : '', false],
      ['finalizada', finHoje, 'finalizadas hoje', '', false],
      ['finalizada', finSem, 'finalizadas na semana', '', false]
    ].map(([aba, n, txt, cls, u]) => `<button class="kpi-d ${cls}" type="button" data-aba="${aba}" data-u="${u ? 1 : ''}"><b>${n}</b><span>${txt}</span></button>`).join('');
    $('#kpis').querySelectorAll('[data-aba]').forEach(b => b.onclick = () => { estado.aba = b.dataset.aba; estado.soUrgentes = !!b.dataset.u; render(); });
    $('#btnUrg').setAttribute('aria-pressed', estado.soUrgentes);
    $('#nUrg').textContent = urg;

    $('#nPend').textContent = pend.length; $('#nFin').textContent = fin.length;
    document.querySelectorAll('#abas [data-aba]').forEach(b => b.setAttribute('aria-selected', b.dataset.aba === estado.aba));
    $('#statusBase').innerHTML = estado.parceiros.length ? `${estado.parceiros.length.toLocaleString('pt-BR')} parceiros da carteira` : 'Carteira não importada · <a href="index.html#importar" style="color:#6ff0b5">importar</a>';

    renderLado(pend);

    // Filtro ativo
    const fa = $('#filtroAtivo');
    if (estado.filtroParc) {
      const ex = estado.demandas.find(d => chave(d) === estado.filtroParc);
      const nome = ex ? nomeChave(ex) : (estado.parceiros.find(p => 'id:' + p.id === estado.filtroParc) || {}).nome || 'Parceiro';
      fa.hidden = false;
      fa.innerHTML = `<span>Mostrando só <b>${esc(nome)}</b></span><button type="button">Ver todos</button>`;
      fa.querySelector('button').onclick = () => { estado.filtroParc = ''; render(); };
    } else fa.hidden = true;

    // Lista
    const itens = filtradas();
    const alvo = $('#lista');
    if (!itens.length) {
      const msg = estado.demandas.length === 0
        ? '<i class="ti ti-inbox"></i><b>Nenhuma demanda ainda.</b><br>Registre a primeira na caixa lá em cima.'
        : estado.soUrgentes && !estado.busca ? '<i class="ti ti-circle-check"></i><b>Nenhuma urgente aqui.</b>'
        : estado.aba === 'pendente' && !estado.busca ? '<i class="ti ti-circle-check"></i><b>Nada pendente aqui.</b><br>Tudo em dia.' : '<i class="ti ti-search"></i>Nenhuma demanda encontrada.';
      alvo.innerHTML = `<div class="vazio-d card">${msg}</div>`;
      return;
    }
    const grupos = new Map();
    if (estado.aba === 'pendente') {
      alvo.innerHTML = itens.sort(ordenarPend).map(itemHTML).join('');
    } else {
      // finalizadas/todas: por dia
      const ref = d => d.status === 'finalizada' ? d.finalizada : d.criada;
      for (const d of itens.sort((a, b) => ref(b) - ref(a))) {
        const dia = inicioDia(ref(d));
        const tit = dia === h ? 'Hoje' : dia === h - DIA ? 'Ontem' : new Date(dia).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' });
        if (!grupos.has(tit)) grupos.set(tit, []); grupos.get(tit).push(d);
      }
      alvo.innerHTML = [...grupos].map(([t, l]) => `<div class="grupo"><p class="grupo-tit">${esc(t)} · ${l.length}</p>${l.map(itemHTML).join('')}</div>`).join('');
    }
    alvo.querySelectorAll('[data-alt]').forEach(b => b.onclick = () => alternar(b.dataset.alt));
    alvo.querySelectorAll('[data-abrir]').forEach(b => b.onclick = () => abrir(b.dataset.abrir));
  }

  function renderLado(pend) {
    const contagem = new Map(), total = new Map(), nomes = new Map();
    for (const d of estado.demandas) {
      const k = chave(d);
      nomes.set(k, nomeChave(d));
      total.set(k, (total.get(k) || 0) + 1);
      if (d.status === 'pendente') contagem.set(k, (contagem.get(k) || 0) + 1);
    }
    const b = norm(estado.buscaParc);
    const comDemanda = [...nomes].filter(([k, n]) => !b || norm(n).includes(b))
      .sort((x, y) => (contagem.get(y[0]) || 0) - (contagem.get(x[0]) || 0) || x[1].localeCompare(y[1], 'pt-BR'));
    const linha = (k, n, c) => `<li><button type="button" data-parc="${esc(k)}" aria-pressed="${estado.filtroParc === k}"><span class="nm" title="${esc(n)}">${esc(n)}</span><span class="cont${c ? '' : ' zero'}">${c}</span></button></li>`;
    let html = `<li><button type="button" data-parc="" aria-pressed="${!estado.filtroParc}"><span class="nm">Todos os parceiros</span><span class="cont${pend.length ? '' : ' zero'}">${pend.length}</span></button></li>`;
    html += comDemanda.map(([k, n]) => linha(k, n, contagem.get(k) || 0)).join('');
    if (b) {
      const outros = procurar(estado.buscaParc, 30).filter(p => p.id && !nomes.has('id:' + p.id));
      if (outros.length) html += '<li class="lado-sep">Outros da carteira</li>' + outros.map(p => linha('id:' + p.id, p.nome, 0)).join('');
    }
    if (!comDemanda.length && !b) html += '<li class="muted small" style="padding:10px">Os parceiros aparecem aqui conforme você registra demandas. Use a busca acima para ver qualquer um da carteira.</li>';
    $('#listaParceiros').innerHTML = html;
    $('#ladoInfo').textContent = nomes.size ? `${nomes.size} com demandas` : '';
    $('#listaParceiros').querySelectorAll('[data-parc]').forEach(btn => btn.onclick = () => { estado.filtroParc = btn.dataset.parc; if (estado.aba === 'finalizada' && !btn.dataset.parc) estado.aba = 'pendente'; render(); });
  }

  /* ---------- Filtros ---------- */
  document.querySelectorAll('#abas [data-aba]').forEach(b => b.onclick = () => { estado.aba = b.dataset.aba; render(); });
  $('#btnUrg').onclick = () => { estado.soUrgentes = !estado.soUrgentes; if (estado.soUrgentes && estado.aba === 'finalizada') estado.aba = 'pendente'; render(); };
  $('#busca').addEventListener('input', e => { estado.busca = e.target.value; render(); });
  $('#buscaParceiro').addEventListener('input', e => { estado.buscaParc = e.target.value; renderLado(estado.demandas.filter(d => d.status === 'pendente')); });

  /* ---------- Exportar / restaurar ---------- */
  function baixar(nome, conteudo, tipo) {
    const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
    const a = Object.assign(document.createElement('a'), { href: url, download: nome });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const carimbo = () => new Date().toISOString().slice(0, 10);
  $('#btnCsv').onclick = () => {
    const cel = v => { const s = String(v == null ? '' : v); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const linhas = [['Parceiro', 'Código', 'Demanda', 'Status', 'Prioridade', 'Depende de', 'Prazo', 'Registrada em', 'Última atualização', 'Finalizada em', 'Observações']];
    for (const d of estado.demandas) linhas.push([d.parceiroNome || 'Sem parceiro', d.parceiroId, d.desc, d.status === 'pendente' ? 'Pendente' : 'Finalizada', d.prio === 'urgente' ? 'Urgente' : 'Normal', d.setor, d.prazo ? dataCurta(d.prazo) + '/' + d.prazo.slice(0, 4) : '', dataHora(d.criada), dataHora(d.atualizada || d.criada), d.finalizada ? dataHora(d.finalizada) : '', d.hist.filter(h => h.tipo === 'nota').map(h => dataHora(h.em) + ' – ' + h.txt).join(' | ')]);
    baixar(`demandas-${carimbo()}.csv`, '﻿' + linhas.map(l => l.map(cel).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
  };
  $('#btnBackup').onclick = () => baixar(`demandas-copia-${carimbo()}.json`, JSON.stringify({ tipo: 'demandas', versao: 1, exportado: Date.now(), demandas: estado.demandas }, null, 1), 'application/json');
  $('#arqRestaurar').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      const lista = Array.isArray(j) ? j : j.demandas;
      if (!Array.isArray(lista)) throw new Error();
      const ids = new Set(estado.demandas.map(d => d.id));
      const novas = lista.filter(d => d && d.id && d.desc && !ids.has(d.id)).map(migrar);
      estado.demandas = [...novas, ...estado.demandas];
      atualizarSetores(); await salvar(); render();
      aviso(`${novas.length} demanda${novas.length === 1 ? '' : 's'} restaurada${novas.length === 1 ? '' : 's'}.`);
    } catch (_) { aviso('Esse arquivo não é uma cópia de demandas válida.'); }
  });

  window.addEventListener('focus', carregarBase);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) carregarBase(); });
  carregar();
}
