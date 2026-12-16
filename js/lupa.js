/* Lupa do topo: número do grupo → campanhas do mês em que ele entra */
(function () {
  'use strict';
  const A = window.Armazenamento;
  if (!A) return;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const normG = g => String(g || '').replace(/\D/g, '').replace(/^0+/, '');
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const ROT_USO = { todos: 'Todos os canais', exclusiva: 'Exclusiva', canal: 'Canal', interno: 'Uso interno' };
  const naPrincipal = !!document.getElementById('tela-campanhas');
  const ICONE = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="m15.5 15.5 5 5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';

  let dados = null;

  /* ---------- Montagem ---------- */
  const topo = document.querySelector('.topo-in');
  if (!topo) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'lupa-btn';
  btn.setAttribute('aria-label', 'Buscar campanhas por grupo');
  btn.setAttribute('aria-expanded', 'false');
  btn.title = 'Buscar campanhas por grupo (Ctrl + K)';
  btn.innerHTML = ICONE + '<span>Grupo</span>';
  const status = topo.querySelector('.status-base');
  topo.insertBefore(btn, status || null);

  const painel = document.createElement('div');
  painel.className = 'lupa-painel';
  painel.hidden = true;
  painel.setAttribute('role', 'dialog');
  painel.setAttribute('aria-label', 'Campanhas por grupo');
  painel.innerHTML = `
    <div class="lupa-campo">${ICONE}<input type="text" inputmode="numeric" autocomplete="off" placeholder="Número do grupo (ex.: 2252)" aria-label="Número do grupo"><button type="button" class="lupa-fechar" aria-label="Fechar">&times;</button></div>
    <div class="lupa-res" aria-live="polite"></div>`;
  document.body.appendChild(painel);
  const campo = painel.querySelector('input');
  const res = painel.querySelector('.lupa-res');

  /* ---------- Busca ---------- */
  function cartao(c, x) {
    return `<li class="lupa-item">
      <div class="lupa-item-cab"><b>${esc(c.nome)}</b>${c.id ? `<span class="lupa-id">${esc(c.id)}</span>` : ''}</div>
      <div class="lupa-tags"><span class="lupa-tag uso-${esc(c.uso)}">${esc(c.usoTexto || ROT_USO[c.uso] || 'Campanha')}</span>${x && x.rotulo ? `<span class="lupa-tag">${esc(x.rotulo)}</span>` : ''}${c.tipo ? `<span class="lupa-tag">${esc(c.tipo)}</span>` : ''}</div>
      ${c.beneficio ? `<p>${esc(c.beneficio)}</p>` : ''}
      ${c.vigencia ? `<p class="lupa-sub">Vigência: ${esc(c.vigencia)}</p>` : ''}
      ${c.excecoes ? `<p class="lupa-sub">Fora: ${esc(c.excecoes)}</p>` : ''}
    </li>`;
  }

  function buscar() {
    const q = campo.value.trim();
    const gq = normG(q);
    if (!dados) {
      res.innerHTML = `<p class="lupa-vazio">Nenhuma campanha carregada neste navegador.<br>Carregue o arquivo do mês na aba <a href="index.html#campanhas">Campanhas</a>.</p>`;
      return;
    }
    const cs = dados.campanhas || [];
    const ref = `Campanhas de ${MESES[(dados.mes || 1) - 1]}/${dados.ano || ''}`;
    const hoje = new Date();
    const velho = !(dados.ano === hoje.getFullYear() && dados.mes === hoje.getMonth() + 1);
    const aviso = velho ? `<p class="lupa-velho">Atenção: estas são as campanhas de ${MESES[(dados.mes || 1) - 1]}/${dados.ano}. Atualize com o material do mês vigente.</p>` : '';
    if (gq.length < 3) {
      res.innerHTML = aviso + `<p class="lupa-vazio">Digite o número do grupo para ver em quais campanhas ele entra.<br><small>${esc(ref)} · ${cs.length} campanhas</small></p>`;
      return;
    }
    const achou = [];
    for (const c of cs) {
      const x = (c.grupos || []).find(g => normG(g.g) === gq);
      if (x) achou.push([c, x]);
    }
    const semLista = cs.filter(c => !(c.grupos && c.grupos.length));
    let html = aviso;
    html += achou.length
      ? `<p class="lupa-resumo"><b>Grupo ${esc(gq)}</b> entra em <b>${achou.length} ${achou.length === 1 ? 'campanha' : 'campanhas'}</b> <small>· ${esc(ref)}</small></p><ul class="lupa-lista">${achou.map(([c, x]) => cartao(c, x)).join('')}</ul>`
      : `<p class="lupa-resumo"><b>Grupo ${esc(gq)}</b> não aparece na lista de grupos de nenhuma campanha <small>· ${esc(ref)}</small></p>`;
    if (semLista.length) html += `<details class="lupa-sem"><summary>${semLista.length} ${semLista.length === 1 ? 'campanha não tem' : 'campanhas não têm'} lista de grupos e podem valer conforme a regra</summary><ul>${semLista.map(c => `<li>${esc(c.nome)}${c.publico ? ` <small>· ${esc(c.publico)}</small>` : ''}</li>`).join('')}</ul></details>`;
    html += `<button type="button" class="lupa-ver">Ver detalhes na aba Campanhas</button>`;
    res.innerHTML = html;
    res.querySelector('.lupa-ver').onclick = () => abrirNaAba(gq);
  }

  function abrirNaAba(gq) {
    if (naPrincipal) {
      fechar();
      location.hash = '#campanhas';
      setTimeout(() => {
        const b = document.getElementById('campBusca');
        if (b) { b.value = gq; b.dispatchEvent(new Event('input', { bubbles: true })); }
      }, 80);
    } else {
      try { sessionStorage.setItem('lupaGrupo', gq); } catch (_) {}
      location.href = 'index.html#campanhas';
    }
  }

  /* ---------- Abrir / fechar ---------- */
  async function abrir() {
    dados = await A.ler('campanhas');
    if (!dados || !Array.isArray(dados.campanhas)) dados = null;
    const r = btn.getBoundingClientRect();
    painel.style.top = Math.round(r.bottom + 10) + 'px';
    painel.style.right = Math.max(12, Math.round(window.innerWidth - r.right)) + 'px';
    painel.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    buscar();
    campo.focus();
    campo.select();
  }
  function fechar() {
    painel.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  }

  btn.addEventListener('click', () => (painel.hidden ? abrir() : fechar()));
  painel.querySelector('.lupa-fechar').addEventListener('click', fechar);
  campo.addEventListener('input', buscar);
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); painel.hidden ? abrir() : campo.focus(); }
    else if (e.key === 'Escape' && !painel.hidden) fechar();
  });
  document.addEventListener('mousedown', e => {
    if (!painel.hidden && !painel.contains(e.target) && !btn.contains(e.target)) fechar();
  });

  // Vindo de outra página com um grupo pesquisado
  if (naPrincipal) {
    let g = null;
    try { g = sessionStorage.getItem('lupaGrupo'); sessionStorage.removeItem('lupaGrupo'); } catch (_) {}
    if (g) window.addEventListener('load', () => setTimeout(() => {
      const b = document.getElementById('campBusca');
      if (b) { b.value = g; b.dispatchEvent(new Event('input', { bubbles: true })); }
    }, 300));
  }
})();
