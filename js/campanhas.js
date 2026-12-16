/* Campanhas do mês: resumo, grupos, busca e cruzamento com a carteira */
(function (global) {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = v => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const fmtN = new Intl.NumberFormat('pt-BR');
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const ROT_USO = { todos: 'Todos os canais', exclusiva: 'Exclusiva', canal: 'Canal', interno: 'Uso interno' };
  const FILTROS = [['', 'Todas'], ['todos', 'Todos os canais'], ['exclusiva', 'Exclusivas'], ['canal', 'Do canal'], ['interno', 'Uso interno'], ['ret', 'Retenção e reativação']];
  const normG = g => String(g || '').replace(/\D/g, '').replace(/^0+/, '');
  // "2252", "002252" ou "2252/123" (grupo/cota) viram o grupo 2252
  const grupoDaBusca = q => { const m = String(q || '').trim().match(/^0*(\d{3,6})(?:\s*[\/\-]\s*\d+)?$/); return m ? m[1] : ''; };

  let ctx = null, dados = null, filtro = '', busca = '';

  function abrirArquivo(a) {
    if (!a || !a.dados) return;
    const bin = atob(a.dados), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([u8], { type: a.tipo || 'application/pdf' }));
    const w = window.open(url, '_blank');
    if (!w) { const l = document.createElement('a'); l.href = url; l.download = a.arquivo || 'arquivo'; document.body.appendChild(l); l.click(); l.remove(); }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // Cotas da carteira (extrato de retenção) por tipo
  function cotasCarteira() {
    const out = [];
    for (const r of (ctx.base().registros || [])) {
      if (!r.retDet || !r.retDet.cotas) continue;
      for (const x of r.retDet.cotas) out.push({ r, x, canc: /^CANCELAD/i.test(x.situacao || ''), pesa: x.pesa });
    }
    return out;
  }

  // Parceiros da carteira citados numa campanha exclusiva (PV, nome ou bandeira)
  function parceirosCitados(c) {
    const txt = `${c.usoTexto} ${c.publico} ${c.nome}`.toUpperCase();
    const pvs = (txt.match(/PV\s*(\d{5,7})/g) || []).map(s => s.replace(/\D/g, ''));
    const chaves = ['MEGACOMBO', 'CEMPI', 'NEO X', 'SR PARTICIPA', 'REFERÊNCIA CAPITAL', 'REFERENCIA CAPITAL'].filter(k => txt.includes(k));
    if (!pvs.length && !chaves.length) return [];
    return (ctx.base().registros || []).filter(r => {
      const alvo = `${r.nome || ''} ${r.bandeira || ''} ${r.pvNome || ''}`.toUpperCase();
      return pvs.includes(String(r.pvCod || '').replace(/\D/g, '')) || chaves.some(k => alvo.includes(k));
    });
  }

  function blocoCarteira(c) {
    const rg = c.regras || {};
    if (rg.tipo === 'retencao') {
      const l = cotasCarteira().filter(o => !o.canc && o.x.parcelasAtraso > 0);
      if (!l.length) return '<p class="cp-cart muted">Sem cotas em atraso no último extrato de retenção importado.</p>';
      const pesam = l.filter(o => o.pesa), prev = l.filter(o => !o.pesa);
      const porP = agrupar(pesam);
      return `<div class="cp-cart"><b>Na sua carteira:</b> ${fmtN.format(pesam.length)} cotas em atraso pesando (${brl(soma(pesam))})${prev.length ? ` e ${fmtN.format(prev.length)} com 1 parcela, em prevenção` : ''}.${porP ? `<small>${porP}</small>` : ''}</div>`;
    }
    if (rg.tipo === 'reativacao') {
      const min = rg.creditoMinimo || 0, corte = rg.corte || '';
      const canc = cotasCarteira().filter(o => o.canc);
      if (!canc.length) return '<p class="cp-cart muted">Sem cotas canceladas no último extrato de retenção importado.</p>';
      const ok = canc.filter(o => o.x.credito >= min), fora = canc.length - ok.length;
      const a = ok.filter(o => (o.x.cancelamento || '') <= corte), b = ok.filter(o => (o.x.cancelamento || '') > corte);
      return `<div class="cp-cart"><b>Na sua carteira:</b> ${fmtN.format(ok.length)} canceladas com crédito a partir de ${brl(min)} (${brl(soma(ok))}): ${fmtN.format(a.length)} com ${esc(rg.antesCorte || 'benefício')} e ${fmtN.format(b.length)} com ${esc((rg.depoisCorte || 'parcela integral').toLowerCase())}.${fora ? ` ${fmtN.format(fora)} canceladas ficam fora pelo crédito.` : ''}<small>${agrupar(ok)}</small></div>`;
    }
    if (c.uso === 'exclusiva' || c.uso === 'canal') {
      const ps = parceirosCitados(c);
      if (ps.length) return `<div class="cp-cart"><b>Na sua carteira:</b> ${ps.length === 1 ? 'vale para' : `${ps.length} parceiros:`} ${ps.slice(0, 8).map(r => esc(r.nome)).join(', ')}${ps.length > 8 ? ` e mais ${ps.length - 8}` : ''}.</div>`;
    }
    return '';
  }
  const soma = l => l.reduce((t, o) => t + (o.x.credito || 0), 0);
  function agrupar(l) {
    const m = new Map();
    l.forEach(o => m.set(o.r.nome, (m.get(o.r.nome) || 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n, q]) => `${esc(n)} ${q}`).join(' · ');
  }

  function blocoGrupos(c, gBusca) {
    if (!c.grupos || !c.grupos.length) return c.gruposTexto ? `<p class="cp-linha"><span>Grupos</span>${esc(c.gruposTexto)}</p>` : '';
    const porRot = new Map();
    c.grupos.forEach(g => { const k = g.rotulo || ''; if (!porRot.has(k)) porRot.set(k, []); porRot.get(k).push(g); });
    const chip = g => `<span class="cp-g${gBusca && normG(g.g) === gBusca ? ' achou' : ''}" title="${g.faixa ? 'Faixa ' + esc(g.faixa.replace('F.', '')) : ''}${g.vagas ? ' · ' + g.vagas + ' vagas' : ''}">${esc(g.g)}${g.faixa ? `<i>${esc(g.faixa)}</i>` : ''}${g.vagas ? `<i>${g.vagas} vg</i>` : ''}</span>`;
    return `<div class="cp-grupos"><div class="cp-grupos-cab"><span>${c.grupos.length} ${c.grupos.length === 1 ? 'grupo' : 'grupos'}</span><button class="btn mini" type="button" data-copiar="${esc(c.chave)}">Copiar grupos</button></div>
      ${[...porRot.entries()].map(([rot, gs]) => `<div class="cp-rot">${rot ? `<b>${esc(rot)}</b>` : ''}<div class="cp-chips">${gs.map(chip).join('')}</div></div>`).join('')}
      ${(c.notasGrupos || []).map(n => `<p class="muted small">${esc(n)}</p>`).join('')}</div>`;
  }

  function cartao(c, gBusca) {
    const ac = c.acumula ? `${c.acumula.modo === 'somente' ? 'Somente com' : 'Com uma destas'}: ${c.acumula.opcoes.map(esc).join(', ')}` : '';
    return `<article class="cp-card uso-${esc(c.uso)}">
      <header><div class="cp-tags"><span class="cp-uso">${esc(c.usoTexto || ROT_USO[c.uso] || '')}</span>${c.tipo ? `<span class="tag">${esc(c.tipo)}</span>` : ''}</div>${c.id ? `<span class="cp-id">${esc(c.id)}</span>` : ''}</header>
      <h3>${esc(c.nome)}</h3>
      <p class="cp-ben">${esc(c.beneficio)}</p>
      ${c.vigencia ? `<p class="cp-linha"><span>Vigência</span>${esc(c.vigencia)}</p>` : ''}
      ${c.publico ? `<p class="cp-linha"><span>Público</span>${esc(c.publico)}</p>` : ''}
      ${c.excecoes ? `<p class="cp-linha"><span>Fora</span>${esc(c.excecoes)}</p>` : ''}
      ${ac ? `<p class="cp-linha"><span>Acumula</span>${ac}</p>` : ''}
      ${blocoGrupos(c, gBusca)}
      ${ctx ? blocoCarteira(c) : ''}
      <div class="cp-acoes">${c.regulamento ? `<button class="btn mini" type="button" data-abrir="${esc(c.chave)}">${c.regulamento.tipo === 'application/pdf' ? 'Abrir regulamento' : 'Abrir material'}</button>` : ''}
        ${c.quadro && c.quadro.length ? `<details><summary>Ver regras completas</summary><table class="tabela mini cp-quadro">${c.quadro.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table></details>` : ''}</div>
    </article>`;
  }

  function resultadoGrupo(gq, cs) {
    const naLista = cs.filter(c => (c.grupos || []).some(x => normG(x.g) === gq));
    const idsLista = new Set(naLista.map(c => c.id));
    const linhaC = (c, det, cls) => `<li class="${cls || ''} uso-${esc(c.uso)}"><div><span class="cp-uso">${esc(c.usoTexto || ROT_USO[c.uso] || '')}</span>${c.id ? ` <span class="cp-id">${esc(c.id)}</span>` : ''}</div><b>${esc(c.nome)}</b><span>${esc(c.beneficio)}</span>${det ? `<small>${det}</small>` : ''}</li>`;
    const det = c => { const x = c.grupos.find(y => normG(y.g) === gq); return [x.rotulo, x.faixa ? 'Faixa ' + x.faixa.replace('F.', '') : '', x.vagas ? x.vagas + ' vagas' : '', c.vigencia].filter(Boolean).map(esc).join(' · '); };
    const semLista = cs.filter(c => !(c.grupos || []).length);
    const vale = [], naoVale = [];
    semLista.forEach(c => {
      const rg = c.regraGrupo || { tipo: 'todos', texto: c.gruposTexto };
      if (rg.tipo === 'exceto') {
        const bate = (rg.ids || []).some(id => cs.some(o => o.id === id && (o.grupos || []).some(x => normG(x.g) === gq)));
        (bate ? naoVale : vale).push([c, bate ? `Não vale: ${esc(rg.motivo || 'grupo excluído')}.` : `Vale: o grupo não está ${esc((rg.motivo || '').replace(/^grupo está /, '')) || 'nas campanhas excluídas'}. ${esc(c.excecoes ? 'Fora: ' + c.excecoes : '')}`]);
      } else vale.push([c, esc(rg.texto || c.gruposTexto || '')]);
    });
    return `<div class="cp-res">
      <h3><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg> Grupo ${esc(gq)}</h3>
      <p class="cp-res-sub">${naLista.length ? `Está na lista de <b>${naLista.length} ${naLista.length === 1 ? 'campanha' : 'campanhas'}</b>.` : 'Não está na lista de grupos de nenhuma campanha.'} Confira sempre o produto, a faixa e as exceções no regulamento.</p>
      ${naLista.length ? `<h4>Na lista de grupos da campanha</h4><ul class="cp-res-lista">${naLista.map(c => linhaC(c, det(c))).join('')}</ul>` : ''}
      ${vale.length ? `<h4>Também podem valer (campanhas sem lista de grupos)</h4><ul class="cp-res-lista">${vale.map(([c, d]) => linhaC(c, d, 'sem')).join('')}</ul>` : ''}
      ${naoVale.length ? `<h4>Não valem para este grupo</h4><ul class="cp-res-lista">${naoVale.map(([c, d]) => linhaC(c, d, 'nao')).join('')}</ul>` : ''}
    </div>`;
  }

  function filtrar(lista) {
    const q = busca.trim().toLowerCase(), gq = grupoDaBusca(q);
    return lista.filter(c => {
      if (filtro === 'ret' ? c.familia !== 'Retenção e reativação' : filtro && c.uso !== filtro) return false;
      if (!q) return true;
      if (gq) return (c.grupos || []).some(g => normG(g.g) === gq) || (c.id || '').includes(q);
      return `${c.id} ${c.nome} ${c.beneficio} ${c.publico} ${c.usoTexto} ${c.familia}`.toLowerCase().includes(q);
    });
  }

  function render() {
    const tela = $('#campConteudo');
    if (!dados) {
      $('#campVazio').hidden = false; tela.hidden = true;
      return;
    }
    $('#campVazio').hidden = true; tela.hidden = false;
    const cs = dados.campanhas || [];
    const cont = k => cs.filter(c => k === 'ret' ? c.familia === 'Retenção e reativação' : c.uso === k).length;
    $('#campTitulo').textContent = dados.titulo || 'Campanhas do mês';
    $('#campSobre').textContent = `${dados.fonte || ''}${dados.importadoEm ? ` · atualizado em ${new Date(dados.importadoEm).toLocaleDateString('pt-BR')}` : ''}`;
    const hoje = new Date(), vigente = dados.ano === hoje.getFullYear() && dados.mes === hoje.getMonth() + 1;
    $('#campAviso').innerHTML = vigente ? '' : `<p class="cp-velho">Estas campanhas são de ${MESES[(dados.mes || 1) - 1]}/${dados.ano}. Atualize com o material do mês vigente.</p>`;
    $('#campStats').innerHTML = [[cs.length, 'campanhas'], [cont('todos'), 'todos os canais'], [cont('exclusiva'), 'exclusivas'], [cont('canal') + cont('interno'), 'do canal e uso interno']]
      .map(([n, t]) => `<div class="stat"><b>${n}</b><small>${t}</small></div>`).join('');
    $('#campAnexos').innerHTML = (dados.anexos || []).map((a, i) => `<button class="btn" type="button" data-anexo="${i}">${esc(a.nome)}</button>`).join('');

    const g = dados.guia || {};
    $('#campGuia').innerHTML = `
      ${g.comoVender ? `<div class="card"><h3>Como vender em ${MESES[(dados.mes || 1) - 1]}</h3><ul class="cp-lista">${g.comoVender.map(([p, a, t]) => `<li><b>${esc(p)}</b> <span class="tag nac">${esc(a)}</span><small>${esc(t)}</small></li>`).join('')}</ul></div>` : ''}
      ${g.acumulacao ? `<div class="card"><h3>Pode juntar?</h3><ul class="cp-lista">${g.acumulacao.map(([a, b, ok, t]) => `<li><b>${esc(a)} + ${esc(b)}</b> <span class="tag ${ok ? 'nac' : 'alerta'}">${ok ? 'pode' : 'não pode'}</span><small>${esc(t)}</small></li>`).join('')}</ul>${(g.avisos || []).map(t => `<p class="muted small">${esc(t)}</p>`).join('')}</div>` : ''}
      ${g.antesDeFechar ? `<div class="card"><h3>Antes de fechar</h3><ol class="cp-lista numerada">${g.antesDeFechar.map(([p, t]) => `<li><b>${esc(p)}</b><small>${esc(t)}</small></li>`).join('')}</ol></div>` : ''}`;

    $('#campFiltros').innerHTML = FILTROS.map(([k, t]) => `<button type="button" class="cp-f${filtro === k ? ' on' : ''}" data-filtro="${k}">${t}${k ? ` <i>${cont(k)}</i>` : ''}</button>`).join('');
    const lista = filtrar(cs);
    const q = busca.trim(), gq = grupoDaBusca(q);
    $('#campResultado').innerHTML = gq ? resultadoGrupo(gq, cs) : '';
    $('#campGuia').hidden = !!q;
    const topo = gq ? `<p class="muted small cp-abaixo">Abaixo, os quadros completos das campanhas em que o grupo ${esc(gq)} está na lista.</p>` : '';
    const familias = [...new Set(lista.map(c => c.familia || 'Outras'))];
    $('#campLista').innerHTML = topo + (lista.length ? familias.map(f => `<h2 class="cp-fam">${esc(f)}</h2><div class="cp-grade">${lista.filter(c => (c.familia || 'Outras') === f).map(c => cartao(c, gq)).join('')}</div>`).join('') : '<p class="muted" style="padding:20px 0">Nenhuma campanha com esse filtro.</p>');
    $('#campContagem').textContent = `${lista.length} de ${cs.length} campanhas`;
  }

  async function importar(arq, msg) {
    try {
      const d = JSON.parse(await arq.text());
      if (d.formato !== 'campanhas-gerencial' || !Array.isArray(d.campanhas)) throw new Error('formato');
      d.importadoEm = new Date().toISOString();
      await ctx.gravar('campanhas', d);
      dados = d; filtro = ''; busca = ''; $('#campBusca').value = '';
      render();
      msg(`Campanhas de ${MESES[d.mes - 1]}/${d.ano} carregadas: ${d.campanhas.length} campanhas. As anteriores foram substituídas.`, 'ok');
    } catch (e) {
      msg('Este arquivo não é um arquivo de campanhas do Gerencial. Use o arquivo .json de campanhas do mês.', 'erro');
    }
  }

  function iniciar(c) {
    ctx = c;
    ctx.ler('campanhas').then(d => { dados = d && Array.isArray(d.campanhas) ? d : null; if (!$('#tela-campanhas').hidden) render(); });
    const msg = (t, tipo) => { const el = $('#campMsg'); el.textContent = t; el.className = 'msg ' + (tipo || ''); };
    document.querySelectorAll('.campArquivo').forEach(inp => inp.addEventListener('change', e => { const f = e.target.files[0]; if (f) importar(f, msg); e.target.value = ''; }));
    $('#campBusca').addEventListener('input', e => { busca = e.target.value; render(); });
    $('#tela-campanhas').addEventListener('click', e => {
      const f = e.target.closest('[data-filtro]'); if (f) { filtro = f.dataset.filtro; render(); return; }
      const ab = e.target.closest('[data-abrir]'); if (ab) { const c = dados.campanhas.find(x => x.chave === ab.dataset.abrir); if (c) abrirArquivo(c.regulamento); return; }
      const an = e.target.closest('[data-anexo]'); if (an) { abrirArquivo(dados.anexos[+an.dataset.anexo]); return; }
      const cp = e.target.closest('[data-copiar]');
      if (cp) {
        const c = dados.campanhas.find(x => x.chave === cp.dataset.copiar);
        const txt = c.grupos.map(g => g.g).join(', ');
        (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).catch(() => { const t = document.createElement('textarea'); t.value = txt; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); });
        cp.textContent = 'Copiado'; setTimeout(() => { cp.textContent = 'Copiar grupos'; }, 1500);
      }
    });
  }

  // Regras de reativação vigentes (para a coluna Campanha da recuperação)
  function regraReativacao() {
    const c = dados && (dados.campanhas || []).find(x => x.regras && x.regras.tipo === 'reativacao');
    return c ? Object.assign({ nome: c.nome }, c.regras) : null;
  }

  function regraRetencao() {
    const c = dados && (dados.campanhas || []).find(x => x.regras && x.regras.tipo === 'retencao');
    return c ? Object.assign({ nome: c.nome, beneficio: c.beneficio, excecoes: c.excecoes }, c.regras) : null;
  }

  global.Campanhas = { iniciar, render, regraReativacao, regraRetencao };
})(window);
