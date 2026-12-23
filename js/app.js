/* Interface do Simulador Qualy */
{
  'use strict';
  const M = window.Motor, I = window.Importador, A = window.Armazenamento;
  const $ = s => document.querySelector(s);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtR = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtN = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
  const fmtV = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const brl = v => v === null || v === undefined || !isFinite(v) ? '—' : fmtR.format(v);
  // Retenção exigida: arredonda para cima, para o número mostrado nunca ficar abaixo do necessário
  const pctMin = v => v === null || v === undefined || !isFinite(v) ? '—' : pct(Math.ceil(v * 10000 - 1e-7) / 10000);
  const pct = (v, d = 2) => v === null || v === undefined || !isFinite(v) ? '—' : (v * 100).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) + '%';
  const COR = { 'Qualifying': '--c-qualifying', 'Bronze': '--c-bronze', 'Prata': '--c-prata', 'Ouro': '--c-ouro', 'Diamante': '--c-diamante', 'Platinum': '--c-platinum', 'Top Team': '--c-topteam' };
  const cor = n => `var(${COR[n] || '--c-qualifying'})`;
  const selo = n => n ? `<span class="selo" style="--cor:${cor(n)}">${esc(n)}</span>` : '<span class="muted">—</span>';
  const clone = o => JSON.parse(JSON.stringify(o));

  const estado = {
    base: { registros: [], arquivo: null, importadoEm: null },
    regras: clone(M.REGRAS_PADRAO),
    historico: [],
    prefs: { gn: '' },
    recuperadas: new Set(),
    retLimite: 200,
    calc: new Map(),
    filtrados: [],
    limite: 100,
    ordem: { campo: 'qualy', dir: -1 },
    pendente: null,
    fichaId: null
  };

  const ultimo = () => estado.regras.ultimoMes || (estado.base.mesParcial ? Math.max(1, estado.base.mesParcial - 1) : M.ultimoMesBase(estado.base.registros));
  // Mês em andamento (atualizado pelos extratos diários do BI), logo após o último mês fechado
  const parcial = () => { const m = estado.base.mesParcial; return m && m === ultimo() + 1 ? m : null; };
  const fimC = c => c === 1 ? 6 : 12;
  const nomeCiclo = c => c === 1 ? '1º ciclo (jan–jun)' : '2º ciclo (jul–dez)';

  /* ---------- Carga e persistência ---------- */
  async function carregar() {
    const [base, regras, hist, prefs, recs] = await Promise.all([A.ler('base'), A.ler('regras'), A.ler('historico'), A.ler('prefs'), A.ler('recuperadas')]);
    if (Array.isArray(recs)) estado.recuperadas = new Set(recs);
    if (prefs && typeof prefs === 'object') estado.prefs = Object.assign({ gn: '' }, prefs);
    if (base && Array.isArray(base.registros)) {
      // Ajustes manuais antigos voltam ao valor do extrato: a produção da base vem só dos extratos
      let desfeitos = 0;
      for (const r of base.registros) if (r.ajuste) { if (r.ajuste.mes) r.prod[r.ajuste.mes - 1] = r.ajuste.extrato; delete r.ajuste; desfeitos++; }
      if (desfeitos) A.gravar('base', base);
      estado.base = base;
    }
    if (regras && Array.isArray(regras.categorias)) estado.regras = Object.assign(clone(M.REGRAS_PADRAO), regras);
    if (Array.isArray(hist)) estado.historico = hist;
    recalcular();
    rota();
  }

  function recalcular() {
    estado.calc.clear();
    const u = ultimo();
    for (const r of estado.base.registros) estado.calc.set(r.id, M.calcular(r, estado.regras, u));
    $('#anoTopo').textContent = estado.regras.ano;
    const n = estado.base.registros.length;
    const mp = parcial(), quando = estado.base.atualizadoBI ? new Date(estado.base.atualizadoBI) : null;
    $('#statusBase').textContent = n ? `${fmtN.format(n)} comissionados · fechado até ${M.MESES[u - 1].toLowerCase()}${mp ? ` · ${M.MESES[mp - 1].toLowerCase()} parcial${quando ? ' (' + quando.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' + quando.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + ')' : ''}` : ''}` : 'Base vazia';
    montarFiltros();
    renderPainel();
    if (!$('#tela-gerencial').hidden) renderGerencial();
  }

  /* ---------- Rotas ---------- */
  function rota() {
    const r = (location.hash || '#gerencial').slice(1);
    const tela = ['gerencial', 'painel', 'retencao', 'campanhas', 'importar', 'regras'].includes(r) ? r : 'gerencial';
    document.querySelectorAll('[data-tela]').forEach(s => { s.hidden = s.dataset.tela !== tela; });
    document.querySelectorAll('[data-rota]').forEach(a => a.removeAttribute('aria-current'));
    document.querySelectorAll('[data-rota]').forEach(a => { if (a.dataset.rota === tela) a.setAttribute('aria-current', 'page'); });
    if (tela === 'importar') renderHistorico();
    if (tela === 'retencao') renderRetencao();
    if (tela === 'gerencial') renderGerencial();
    if (tela === 'regras') renderRegras();
    if (tela === 'campanhas' && window.Campanhas) window.Campanhas.render();
    document.body.classList.toggle('tela-clara', tela === 'campanhas');
  }
  window.addEventListener('hashchange', rota);

  /* ---------- Painel ---------- */
  function montarFiltros() {
    const regs = estado.base.registros;
    const preencher = (sel, valores, rotulo) => {
      const atual = sel.value;
      const uni = Array.from(new Set(valores.filter(Boolean))).sort((a, b) => a.localeCompare(b, 'pt-BR'));
      sel.innerHTML = `<option value="">${rotulo}</option>` + uni.map(v => `<option>${esc(v)}</option>`).join('');
      if (uni.includes(atual)) sel.value = atual;
    };
    preencher($('#fGn'), regs.map(r => r.gn), 'Todos os GNs');
    preencher($('#fBandeira'), regs.map(r => r.bandeira), 'Todas as bandeiras');
    preencher($('#fCanal'), regs.map(r => r.canal), 'Todos os canais');
    const atualC = $('#fClasse').value;
    $('#fClasse').innerHTML = '<option value="">Todas as classificações</option>' + estado.regras.categorias.map(c => `<option>${esc(c.nome)}</option>`).join('');
    $('#fClasse').value = atualC;
  }

  function movimento(c) {
    if (c.indiceVigente < 0) return '';
    return c.atual.indice > c.indiceVigente ? 'sobe' : c.atual.indice < c.indiceVigente ? 'cai' : 'mantem';
  }

  function proximoNivel(r, c) {
    const cats = estado.regras.categorias;
    const alvo = c.atual.indice + 1;
    if (alvo >= cats.length) return { texto: 'Categoria máxima', valor: -1 };
    const s = M.simular(r, estado.regras, ultimo(), 'ciclo', cats[alvo].nome);
    if (!s || s.encerrado) return { texto: 'Ciclo encerrado', valor: -1, alvo: cats[alvo].nome };
    if (s.inalcancavel) return { texto: 'Retenção inalcançável', valor: Infinity, alvo: cats[alvo].nome };
    const mp = parcial();
    if (mp) {
      const feito = r.prod[mp - 1] || 0, falta = Math.max(0, s.producaoBrutaNecessaria - feito);
      return { texto: falta ? brl(falta) : 'Meta do mês feita', valor: falta, alvo: cats[alvo].nome, s, feito, falta };
    }
    return { texto: brl(s.producaoBrutaNecessaria), valor: s.producaoBrutaNecessaria, alvo: cats[alvo].nome, s };
  }

  const COLUNAS = [
    { id: 'id', t: 'Código' }, { id: 'nome', t: 'Comissionado' },
    { id: 'vigente', t: 'Vigente' }, { id: 'atual', t: 'Ciclo atual' }, { id: 'anual', t: 'Anual' },
    { id: 'qualy', t: 'Qualy média', num: true }, { id: 'ret', t: 'Retenção', num: true },
    { id: 'prox', t: 'Próximo nível · bruta/mês', num: true }, { id: 'viagem', t: 'Viagem' }
  ];

  function valorOrdem(r, campo) {
    const c = estado.calc.get(r.id);
    switch (campo) {
      case 'id': return Number(r.id) || r.id;
      case 'nome': return r.nome;
      case 'bandeira': return r.bandeira;
      case 'vigente': return M.idxCategoria(estado.regras, r.vigente);
      case 'atual': return c.atual.indice;
      case 'anual': return c.anual.indice;
      case 'qualy': return c.atual.mediaQualy || 0;
      case 'ret': return c.atual.mediaRetencao || 0;
      case 'prox': return proximoNivel(r, c).valor;
      case 'viagem': return c.viagem.total ?? -1;
    }
    return 0;
  }

  function filtrar() {
    const q = $('#fBusca').value.trim().toLowerCase();
    const gn = $('#fGn').value, ban = $('#fBandeira').value, can = $('#fCanal').value, cl = $('#fClasse').value, mov = $('#fMov').value;
    const res = estado.base.registros.filter(r => {
      const c = estado.calc.get(r.id);
      if (q && !(`${r.id} ${r.nome} ${r.pvCod} ${r.pvNome}`.toLowerCase().includes(q))) return false;
      if (gn && r.gn !== gn) return false;
      if (ban && r.bandeira !== ban) return false;
      if (can && r.canal !== can) return false;
      if (cl && c.atual.classe !== cl) return false;
      if (mov && movimento(c) !== mov) return false;
      return true;
    });
    const { campo, dir } = estado.ordem;
    res.sort((a, b) => {
      const va = valorOrdem(a, campo), vb = valorOrdem(b, campo);
      if (typeof va === 'string' || typeof vb === 'string') return String(va).localeCompare(String(vb), 'pt-BR') * dir;
      return (va - vb) * dir;
    });
    estado.filtrados = res;
  }

  function renderPainel() {
    const regs = estado.base.registros;
    $('#painelVazio').hidden = regs.length > 0;
    $('#painelConteudo').hidden = regs.length === 0;
    if (!regs.length) return;
    const u = ultimo(), ciclo = u <= 6 ? 1 : 2;
    const fim = ciclo === 1 ? 6 : 12, rest = fim - u;
    $('#resumoTitulo').textContent = `${nomeCiclo(ciclo)}: classificação no ritmo atual`;
    // Sobretítulo: programa e carteira (GN único, quando for o caso)
    const gnsBase = Array.from(new Set(regs.map(r => r.gn).filter(Boolean)));
    $('#resumoSobre').textContent = `Programa Qualy ${estado.regras.ano}${gnsBase.length === 1 ? ' · carteira de ' + gnsBase[0] : gnsBase.length > 1 ? ` · ${gnsBase.length} GNs` : ''}`;
    // Linha do tempo do ciclo: meses fechados, mês em andamento e meses a apurar
    const iniC = ciclo === 1 ? 1 : 7, mpR = parcial();
    const hoje = new Date();
    let diasTxt = '';
    if (mpR && hoje.getFullYear() === estado.regras.ano && hoje.getMonth() + 1 === mpR) {
      const fimMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate(), faltam = fimMes - hoje.getDate();
      diasTxt = faltam > 0 ? ` · ${faltam === 1 ? 'falta 1 dia' : `faltam ${faltam} dias`} para fechar ${M.MESES[mpR - 1].toLowerCase()}` : ` · último dia de ${M.MESES[mpR - 1].toLowerCase()}`;
    }
    const quandoBI = estado.base.atualizadoBI ? new Date(estado.base.atualizadoBI) : null;
    const meses = []; for (let m = iniC; m <= fimC(ciclo); m++) meses.push(m);
    $('#resumoSub').innerHTML = `<div class="tl" role="list">${meses.map(m => {
        const st = m <= u ? 'fechado' : m === mpR ? 'parcial' : 'futuro';
        return `<div class="tl-mes ${st}" role="listitem"><span>${M.MESES_CURTOS[m - 1]}</span><small>${st === 'fechado' ? 'fechado' : st === 'parcial' ? 'em andamento' : 'a apurar'}</small></div>`;
      }).join('')}</div>
      <p class="tl-txt">${u - iniC + 1 > 0 ? `${Math.min(u, fimC(ciclo)) - iniC + 1} de 6 meses fechados` : 'Ciclo começando'}${rest > 0 ? ` · ${rest === 1 ? 'falta 1 mês' : `faltam ${rest} meses`}` : ' · ciclo encerrado'}${diasTxt}${quandoBI && mpR ? ` · BI atualizado em ${quandoBI.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${quandoBI.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}</p>`;

    // Escada de categorias: quantos parceiros em cada degrau e a variação em relação à vigente
    const cats = estado.regras.categorias;
    const cont = cats.map(() => 0), vig = cats.map(() => 0), nomes = cats.map(() => []);
    let sobe = 0, cai = 0, nac = 0, int = 0, carro = 0, prodMes = 0, cred = 0, retido = 0, comDet = 0;
    const mpP = parcial();
    for (const r of regs) {
      const c = estado.calc.get(r.id);
      cont[c.atual.indice]++; nomes[c.atual.indice].push(r.nome);
      vig[Math.max(0, c.indiceVigente)]++;
      const m = movimento(c);
      if (m === 'sobe') sobe++; if (m === 'cai') cai++;
      if (c.viagem.destino === 'Internacional') int++; else if (c.viagem.destino === 'Nacional') nac++;
      if (c.carro && c.carro.elegivel) carro++;
      if (mpP) prodMes += r.prod[mpP - 1] || 0;
      if (r.retDet && r.retDet.credito) { cred += r.retDet.credito; retido += r.retDet.retido; comDet++; }
    }
    const sel = $('#fClasse').value;
    $('#escada').innerHTML = cats.map((c, i) => {
      const d = cont[i] - vig[i];
      const bom = i === 0 ? d < 0 : d > 0;
      const chip = d === 0 ? '<em class="chip eq">=</em>' : `<em class="chip ${bom ? 'up' : 'dn'}">${d > 0 ? '+' : '−'}${Math.abs(d)}</em>`;
      const altura = 30 + (70 * i) / (cats.length - 1);
      const dica = nomes[i].length ? `${c.nome}: ${nomes[i].slice(0, 12).join(', ')}${nomes[i].length > 12 ? '…' : ''}` : `${c.nome}: nenhum parceiro`;
      return `<button type="button" class="degrau${sel === c.nome ? ' ativo' : ''}" data-classe="${esc(c.nome)}" style="--cor:${cor(c.nome)};height:${altura}%" title="${esc(dica)}">
        <b>${cont[i]}</b><span class="nm-l">${esc(c.nome)}</span><span class="nm-c">${esc(({ 'Qualifying': 'Qualif.', 'Diamante': 'Diam.', 'Platinum': 'Plat.', 'Top Team': 'Top T.' })[c.nome] || c.nome)}</span>${chip}</button>`;
    }).join('');
    $('#escadaNota').textContent = 'Número de parceiros por categoria no ritmo atual. A etiqueta compara com a categoria vigente: verde é melhora, vermelho é piora. Clique num degrau para filtrar a tabela.';
    const kpi = (icone, v, t, tipo) => tipo
      ? `<button type="button" class="kpi" data-lista="${tipo}"><i class="ti ti-${icone}" aria-hidden="true"></i><b>${v}</b><span>${t}</span><em>Ver parceiros</em></button>`
      : `<div class="kpi"><i class="ti ti-${icone}" aria-hidden="true"></i><b>${v}</b><span>${t}</span></div>`;
    const stat = (icone, v, t) => `<div class="stat"><i class="ti ti-${icone}" aria-hidden="true"></i><div><b>${v}</b><span>${t}</span></div></div>`;
    $('#resumoStats').innerHTML = stat('users', fmtN.format(regs.length), 'parceiros') +
      (mpP ? `<button type="button" class="stat stat-link" data-janela="producao" title="Ver a evolução dia a dia"><i class="ti ti-cash" aria-hidden="true"></i><div><b>${brl(prodMes)}</b><span>produção de ${M.MESES[mpP - 1].toLowerCase()} até agora · dia a dia</span></div></button>` : '') +
      (comDet ? `<button type="button" class="stat stat-link" data-janela="retencao" title="Ver a evolução dia a dia"><i class="ti ti-shield-check" aria-hidden="true"></i><div><b>${pct(retido / cred)}</b><span>retenção da carteira · dia a dia</span></div></button>` : '');
    $('#kpis').innerHTML =
      kpi('trending-up', fmtN.format(sobe), 'sobem de categoria', 'sobe') + kpi('trending-down', fmtN.format(cai), 'caem de categoria', 'cai') +
      (ciclo === 2 ? kpi('plane', fmtN.format(int), 'viagem internacional', 'int') + kpi('map-pin', fmtN.format(nac), 'viagem nacional', 'nac') + kpi('car', fmtN.format(carro), 'elegíveis ao veículo', 'carro') : '');

    filtrar();
    const lista = estado.filtrados;
    $('#contagem').textContent = `${fmtN.format(lista.length)} de ${fmtN.format(regs.length)} comissionados`;
    const mpc = parcial();
    const titulo = c => c.id === 'prox' && mpc ? `Próximo nível · falta em ${M.MESES_CURTOS[mpc - 1].toLowerCase()}` : c.t;
    $('#cabecalho').innerHTML = COLUNAS.map(c => `<th data-ord="${c.id}" class="${c.num ? 'num ' : ''}${estado.ordem.campo === c.id ? (estado.ordem.dir > 0 ? 'ord-asc' : 'ord-desc') : ''}">${titulo(c)}</th>`).join('');
    $('#corpo').innerHTML = lista.slice(0, estado.limite).map(r => {
      const c = estado.calc.get(r.id), m = movimento(c), p = proximoNivel(r, c);
      const seta = m === 'sobe' ? '<span class="seta sobe" title="Sobe">▲</span>' : m === 'cai' ? '<span class="seta cai" title="Cai">▼</span>' : '';
      const v = c.viagem.destino;
      const tagV = v === 'Internacional' ? '<span class="tag int">Internacional</span>' : v === 'Nacional' ? '<span class="tag nac">Nacional</span>' : v ? '<span class="tag">Sem viagem</span>' : '<span class="muted">—</span>';
      return `<tr data-id="${esc(r.id)}" tabindex="0">
        <td class="num">${esc(r.id)}</td>
        <td class="nome">${esc(r.nome)}<small>${esc([r.gn, r.bandeira].filter(Boolean).join(' · '))}</small></td>
        <td>${selo(r.vigente)}</td>
        <td class="nowrap">${selo(c.atual.classe)}${seta}${c.atual.travaTopTeam ? ' <span class="tag alerta" title="Conversão prestamista abaixo do mínimo">trava</span>' : ''}</td>
        <td>${selo(c.anual.classe)}</td>
        <td class="num">${brl(c.atual.mediaQualy)}</td>
        <td class="num">${pct(c.atual.mediaRetencao)}</td>
        <td class="num">${p.alvo ? `<small class="muted">${esc(p.alvo)}</small> ` : ''}${esc(p.texto)}</td>
        <td>${tagV}</td></tr>`;
    }).join('') || `<tr><td colspan="${COLUNAS.length}" class="muted" style="text-align:center;padding:32px">Nenhum comissionado com esses filtros.</td></tr>`;
    $('#btnMais').hidden = lista.length <= estado.limite;
    $('#btnMais').textContent = `Mostrar mais (${fmtN.format(lista.length - estado.limite)} restantes)`;
  }

  /* ---------- Ficha ---------- */
  function abrirFicha(id) {
    const r = estado.base.registros.find(x => x.id === id);
    if (!r) return;
    estado.fichaId = id; estado.modoRecuperacao = false;
    $('#fichaVoltar').hidden = !estado.listaAberta;
    $('#fichaVoltar').textContent = 'Voltar à lista';
    $('#fichaRecuperacao').hidden = false; $('#fichaImprimir').hidden = true;
    $('#fichaCodigo').textContent = `Código ${r.id}${r.pvCod ? ' · PV ' + r.pvCod : ''}`;
    $('#fichaNome').textContent = r.nome || '(sem nome)';
    $('#fichaInfo').textContent = [r.bandeira, r.gn && 'GN ' + r.gn, r.rc && 'RC ' + r.rc, r.canal].filter(Boolean).join(' · ');
    $('#ficha').hidden = false; $('#fichaFundo').hidden = false;
    document.body.style.overflow = 'hidden';
    renderFicha(r, null);
    $('#fichaCorpo').scrollTop = 0;
    $('#fichaFechar').focus();
  }
  /* ---------- Listas detalhadas dos indicadores ---------- */
  // Meta para fechar o ciclo (ou o ano) numa categoria, já descontando o produzido no mês em andamento
  function metaPara(r, alvo, escopo) {
    if (!alvo) return null;
    const s = M.simular(r, estado.regras, ultimo(), escopo || 'ciclo', alvo);
    if (!s) return null;
    const mp = parcial(), feito = mp ? (r.prod[mp - 1] || 0) : 0;
    if (s.encerrado) return { alvo, texto: 'ciclo encerrado' };
    if (s.inalcancavel) return { alvo, texto: `retenção inalcançável (precisaria de ${pct(s.retencaoNecessaria)} nos meses restantes)`, ruim: true };
    if (s.jaAtingida) return { alvo, texto: `garantida no ritmo atual, mantendo retenção de ${pct(s.retencaoNecessaria)}`, ok: true };
    const falta = Math.max(0, s.producaoBrutaNecessaria - feito);
    const pj = M.projetar(r, estado.regras, ultimo(), s.producaoBrutaNecessaria, s.retencaoNecessaria);
    const efeito = ` → retenção média do ciclo ${pct((pj.c2 || pj.c1).mediaRetencao)} e do ano ${pct(pj.anual.mediaRetencao)}; ano fecha ${esc(pj.anual.classe)}`;
    return { alvo, s, falta, texto: `${brl(s.producaoBrutaNecessaria)} brutos/mês com retenção de <b>${pctMin(s.retencaoNecessaria)}</b> no mês${mp ? ` · ${falta ? `faltam <b>${brl(falta)}</b> em ${M.MESES[mp - 1].toLowerCase()}` : `meta de ${M.MESES[mp - 1].toLowerCase()} já feita`}` : ''}${efeito}`, ok: mp && !falta };
  }

  // Explica por que a categoria do ciclo ficou abaixo de uma referência
  function motivoQueda(r, c, refIdx) {
    const cats = estado.regras.categorias, ref = cats[refIdx], a = c.atual, m = [];
    if (a.rankProducao < refIdx) m.push(`Produção Qualy média de ${brl(a.mediaQualy)}, abaixo da meta ${esc(ref.nome)} de ${brl(ref.producao)} (falta ${brl(ref.producao - (a.mediaQualy || 0))} na média)`);
    if (a.rankRetencao < refIdx) m.push(`Retenção média de ${pct(a.mediaRetencao)}, abaixo dos ${pct(ref.retencao)} exigidos para ${esc(ref.nome)}`);
    if (a.travaTopTeam) m.push(`Conversão prestamista de ${pct(r.conv2)}, abaixo dos ${pct(estado.regras.conversaoMinimaTopTeam)} exigidos para Top Team`);
    return m;
  }

  function cartaoLista(r, c, linhas) {
    const cats = estado.regras.categorias;
    const mp = parcial();
    return `<article class="lst-item">
      <header><div><h3>${esc(r.nome)}</h3><p class="muted small">Código ${esc(r.id)} · ${esc(r.bandeira)}</p></div>
        <button class="btn" type="button" data-ver="${esc(r.id)}">Ver ficha</button></header>
      <div class="lst-classes">
        <div><span>Vigente (1º ciclo)</span>${selo(cats[c.indiceCiclo1].nome)}</div>
        <div><span>2º ciclo no ritmo atual</span>${selo(c.atual.classe)}</div>
        <div><span>Anual</span>${selo(c.anual.classe)}</div>
        <div><span>Qualy média ciclo</span><b>${brl(c.atual.mediaQualy)}</b></div>
        <div><span>Retenção média ciclo</span><b>${pct(c.atual.mediaRetencao)}</b></div>
        ${mp ? `<div><span>${M.MESES_CURTOS[mp - 1]} parcial</span><b>${brl(r.prod[mp - 1])}</b><small class="muted">ret. ${pct(r.ret[mp - 1])}</small></div>` : ''}
      </div>
      <ul class="checks">${linhas.join('')}</ul></article>`;
  }
  const li = (cls, t) => `<li class="${cls || ''}"><span>${t}</span></li>`;
  const liMeta = (rot, m) => m ? li(m.ok ? 'ok' : m.ruim ? 'nao' : '', `<b>${rot} ${esc(m.alvo)}:</b> ${m.texto}`) : '';

  function abrirLista(tipo) {
    const cats = estado.regras.categorias, regras = estado.regras;
    const itens = [];
    for (const r of estado.base.registros) {
      const c = estado.calc.get(r.id), mov = movimento(c), v = c.viagem, k = c.carro;
      const acima = i => i + 1 < cats.length ? cats[i + 1].nome : null;
      let linhas = null, ordem = 0;
      if (tipo === 'sobe' && mov === 'sobe') {
        ordem = c.atual.indice;
        linhas = [li('ok', `Sobe de <b>${esc(r.vigente)}</b> para <b>${esc(c.atual.classe)}</b> se mantiver o ritmo`), liMeta('Para garantir', metaPara(r, c.atual.classe)), acima(c.atual.indice) ? liMeta('Para subir a', metaPara(r, acima(c.atual.indice))) : li('ok', 'Já na categoria máxima')];
      } else if (tipo === 'cai' && mov === 'cai') {
        ordem = c.indiceVigente;
        linhas = [li('nao', `Cai de <b>${esc(r.vigente)}</b> para <b>${esc(c.atual.classe)}</b> no ritmo atual`),
          ...motivoQueda(r, c, c.indiceVigente).map(t => li('nao', t)),
          liMeta('Para manter', metaPara(r, r.vigente)),
          acima(c.indiceVigente) ? liMeta('Para subir a', metaPara(r, acima(c.indiceVigente))) : ''];
      } else if ((tipo === 'int' && v.destino === 'Internacional') || (tipo === 'nac' && v.destino === 'Nacional') || (tipo === 'viagem' && (v.destino === 'Internacional' || v.destino === 'Nacional'))) {
        ordem = v.total;
        const ehInt = v.destino === 'Internacional';
        const alvoManter = ehInt ? v.paraInternacional : v.paraNacional;
        linhas = [li('ok', `<b>Viagem ${ehInt ? 'internacional' : 'nacional'}</b> · ${v.pontos1} ponto(s) no 1º ciclo (${esc(v.classe1)}) + ${v.pontos2} no 2º ciclo (${esc(v.classe2)}) = <b>${v.total} pontos</b>`),
          li(v.criterioVenda ? 'ok' : 'nao', `Venda nos dois semestres ou em 4 meses do ano (${v.mesesVendaAno} meses com venda)`),
          li('', 'Ativo no programa há 12 meses consecutivos (verificar)'),
          liMeta(`Para não perder a viagem ${ehInt ? 'internacional' : 'nacional'}, fechar o 2º ciclo no mínimo em`, metaPara(r, alvoManter)),
          !ehInt ? liMeta('Para ir à internacional, fechar o 2º ciclo em', metaPara(r, v.paraInternacional)) : '',
          v.diaExtra ? li('ok', 'Top Team nos dois ciclos: 1 dia a mais') : ''];
      } else if (tipo === 'carro' && k && c.indiceCiclo1 >= M.idxCategoria(regras, 'Diamante')) {
        // Candidatos: 1º ciclo Diamante ou acima
        const n1 = cats[c.indiceCiclo1].nome;
        ordem = (k.elegivel ? 100 : 0) + c.indiceCiclo1;
        linhas = [li(k.elegivel ? 'ok' : 'nao', k.elegivel ? `<b>Elegível ao veículo ${esc(k.elegivel)}</b> no ritmo atual` : '<b>Não elegível</b> no ritmo atual')];
        if (n1 === 'Top Team') linhas.push(li(k.topTeam.ok ? 'ok' : 'nao', `Top Team nos dois ciclos e conversão prestamista anual de ${pct(regras.conversaoMinimaTopTeam, 0)} (atual ${pct(k.topTeam.conversao)})`), liMeta('Para manter', metaPara(r, 'Top Team')));
        if (n1 === 'Platinum') linhas.push(li(k.platinum.ok ? 'ok' : '', 'Veículo Platinum: Platinum nos dois ciclos'), li(k.diamante.platinumDiamante ? 'ok' : '', 'Se cair para Diamante no 2º ciclo, fica com o veículo Diamante (8.2 c)'), liMeta('Para manter o veículo Platinum, fechar o 2º ciclo em', metaPara(r, 'Platinum')));
        if (n1 === 'Diamante') {
          const falta13 = Math.max(0, k.diamante.minimo - k.diamante.somaAnual);
          linhas.push(li(k.diamante.ciclos ? 'ok' : 'nao', `Veículo Diamante: Diamante nos dois ciclos (${k.diamante.ciclos ? 'sim' : 'não'})`),
            li(falta13 ? 'nao' : 'ok', `Produção Qualy no ano: ${brl(k.diamante.somaAnual)} de ${brl(k.diamante.minimo)}${falta13 ? ` · faltam ${brl(falta13)} de Qualy` : ''}`),
            liMeta('Para manter o veículo Diamante, fechar o 2º ciclo em', metaPara(r, 'Diamante')),
            li(k.platinum.ok ? 'ok' : '', 'Veículo Platinum: Platinum no 2º ciclo e no ano (8.2 b)'), liMeta('Para chegar ao veículo Platinum, fechar o 2º ciclo em', metaPara(r, 'Platinum')));
        }
        linhas.push(li('', 'Exclusividade Rodobens (verificar)'));
      }
      if (linhas) itens.push({ r, c, linhas: linhas.filter(Boolean), ordem });
    }
    itens.sort((a, b) => b.ordem - a.ordem || (b.c.atual.mediaQualy || 0) - (a.c.atual.mediaQualy || 0));
    const titulos = { viagem: 'Viagem de congraçamento projetada', sobe: 'Sobem de categoria', cai: 'Caem de categoria', int: 'Viagem internacional projetada', nac: 'Viagem nacional projetada', carro: 'Veículo personalizado' };
    const subt = { viagem: 'Internacional com 7 pontos ou mais nos dois ciclos; nacional com 6.', sobe: 'Em relação à categoria vigente, no ritmo atual do ciclo.', cai: 'Em relação à categoria vigente: o motivo, quanto falta para manter e para subir.', int: 'Soma dos pontos dos dois ciclos de 7 ou mais.', nac: 'Soma dos pontos dos dois ciclos de 6.', carro: 'Parceiros com 1º ciclo Diamante ou acima, elegíveis primeiro.' };
    estado.fichaId = null; estado.listaAberta = tipo; estado.modoRecuperacao = false;
    $('#fichaRecuperacao').hidden = true; $('#fichaImprimir').hidden = true; $('#fichaVoltar').hidden = true;
    $('#fichaCodigo').textContent = `${itens.length} parceiro(s)`;
    $('#fichaNome').textContent = titulos[tipo];
    $('#fichaInfo').textContent = subt[tipo];
    $('#fichaCorpo').innerHTML = itens.length ? itens.map(x => cartaoLista(x.r, x.c, x.linhas)).join('') : '<div class="card muted">Nenhum parceiro nesta situação.</div>';
    $('#ficha').hidden = false; $('#fichaFundo').hidden = false; document.body.style.overflow = 'hidden';
    $('#fichaCorpo').scrollTop = 0;
    $('#fichaFechar').focus();
  }

  /* ---------- Gerencial da carteira ---------- */
  const ATIV = [
    { id: 'ok', nome: 'OK', max: 90, cor: '#2fd08a' },
    { id: 'atencao', nome: 'Atenção', max: 180, cor: '#f2c94c' },
    { id: 'alerta', nome: 'Alerta', max: 270, cor: '#e8762b' },
    { id: 'critico', nome: 'Crítico', max: 365, cor: '#ff6b6b' },
    { id: 'inativo', nome: 'Inativo', max: Infinity, cor: '#9ea6a1' }
  ];
  const hojeLocal = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  const isoParaData = iso => { const [a, m, d] = iso.split('-').map(Number); return new Date(a, m - 1, d); };

  // Última venda: data exata do extrato de produção; sem ela, aproxima pelo último mês com produção
  function atividade(r) {
    const ano = estado.regras.ano;
    let data = r.ultimaVenda ? isoParaData(r.ultimaVenda) : null, aprox = false;
    if (!data) {
      for (let m = 12; m >= 1; m--) if ((r.prod[m - 1] || 0) > 0) { data = new Date(ano, m, 0); aprox = true; break; }
    }
    const vendeuNoAno = r.prod.some(v => (v || 0) > 0) || (data && data.getFullYear() === ano);
    if (!data || !vendeuNoAno) return { nivel: ATIV[4], dias: null, data, aprox, semVendaAno: true };
    const dias = Math.max(0, Math.round((hojeLocal() - data) / 86400000));
    return { nivel: ATIV.find(a => dias < a.max), dias, data, aprox, semVendaAno: false };
  }

  function tendencia(r, u) {
    const soma = (a, b) => { let t = 0; for (let m = a; m <= b; m++) if (m >= 1) t += r.prod[m - 1] || 0; return t; };
    const rec = soma(u - 2, u), ant = soma(u - 5, u - 3);
    if (!rec && !ant) return { id: 'sem', txt: 'sem vendas', v: -Infinity };
    if (!ant) return { id: 'sobe', txt: 'retomou', v: Infinity };
    const pctv = (rec - ant) / ant;
    return { id: pctv > 0.1 ? 'sobe' : pctv < -0.1 ? 'cai' : 'estavel', txt: `${pctv > 0 ? '+' : ''}${(pctv * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`, v: pctv, rec, ant };
  }

  function sparkline(r, u, mp) {
    const vals = r.prod.map(v => v || 0), max = Math.max(1, ...vals);
    const W = 132, H = 34, bw = W / 12;
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Produção mês a mês">${vals.map((v, i) => {
      const h = v ? Math.max(2, (v / max) * (H - 4)) : 0, x = i * bw + 1.5, y = H - h;
      const fut = i + 1 > u && i + 1 !== mp;
      const cls = i + 1 === mp ? 'sp-parcial' : fut ? 'sp-fut' : i < 6 ? 'sp-s1' : 'sp-s2';
      return `<rect class="${cls}" x="${x}" y="${fut ? H - 2 : y}" width="${bw - 3}" height="${fut ? 2 : (h || 1)}" rx="1.5"><title>${M.MESES[i]}: ${brl(v)}</title></rect>`;
    }).join('')}</svg>`;
  }

  // Classificação do ciclo no fechamento de cada mês já fechado (1º ciclo jan–jun, 2º ciclo jul–dez)
  function evolucao(r) {
    const u = ultimo(), regras = estado.regras, meses = [];
    for (let m = 1; m <= u; m++) {
      const c = M.calcular(r, regras, m);
      const per = m <= 6 ? c.c1 : c.c2;
      meses.push({ mes: m, ciclo: m <= 6 ? 1 : 2, classe: per.classe, indice: per.indice, qualy: per.mediaQualy, ret: per.mediaRetencao });
    }
    // Mudanças dentro do mesmo ciclo
    const mudancas = [];
    for (let i = 1; i < meses.length; i++) {
      const a = meses[i - 1], b = meses[i];
      if (a.ciclo === b.ciclo && a.indice !== b.indice) mudancas.push({ mes: b.mes, de: a.classe, para: b.classe, sobe: b.indice > a.indice });
    }
    // Resultado do ciclo atual: primeiro mês fechado do ciclo × último
    const doCiclo = meses.filter(x => x.ciclo === (u <= 6 ? 1 : 2));
    const ini = doCiclo[0], fim = doCiclo[doCiclo.length - 1];
    return { meses, mudancas, ini, fim, saldo: ini && fim ? fim.indice - ini.indice : 0 };
  }
  function faixaEvolucao(ev) {
    const cats = estado.regras.categorias;
    return `<div class="evo" aria-label="Classificação no fechamento de cada mês">${Array.from({ length: 12 }, (_, i) => {
      const x = ev.meses[i];
      if (!x) return `<span class="evo-m evo-vazio" title="${M.MESES[i]}: a apurar"></span>`;
      const ant = ev.meses[i - 1], mudou = ant && ant.ciclo === x.ciclo && ant.indice !== x.indice;
      return `<span class="evo-m${i === 6 ? ' ciclo2' : ''}${mudou ? (x.indice > ant.indice ? ' sobe' : ' cai') : ''}" style="--cor:${cor(cats[x.indice].nome)}" title="${M.MESES[i]}: ${esc(x.classe)}"></span>`;
    }).join('')}</div>`;
  }

  function linhaGerencial(r) {
    const c = estado.calc.get(r.id), u = ultimo(), mp = parcial(), cats = estado.regras.categorias;
    const s1 = r.prod.slice(0, 6).reduce((t, v) => t + (v || 0), 0), s2 = r.prod.slice(6).reduce((t, v) => t + (v || 0), 0);
    const at = atividade(r), td = tendencia(r, u);
    const retMes = mp ? r.ret[mp - 1] : r.ret[u - 1];
    const mov = movimento(c);
    const iAtual = c.atual.indice;
    const objetivo = mov === 'cai' ? { tipo: 'manter', txt: `Manter ${r.vigente}` } : iAtual + 1 < cats.length ? { tipo: 'subir', txt: `Subir p/ ${cats[iAtual + 1].nome}` } : { tipo: 'manter', txt: 'Manter Top Team' };
    return { r, c, s1, s2, ano: s1 + s2, mes: mp ? (r.prod[mp - 1] || 0) : 0, at, td, retMes, objetivo, ev: evolucao(r) };
  }

  function renderGerencial() {
    const regs = estado.base.registros;
    $('#gerVazio').hidden = regs.length > 0; $('#gerConteudo').hidden = regs.length === 0;
    if (!regs.length) return;
    const u = ultimo(), mp = parcial(), cats = estado.regras.categorias;
    const L = regs.map(linhaGerencial);
    const gns = Array.from(new Set(regs.map(r => r.gn).filter(Boolean)));
    $('#gerSobre').textContent = `Gerencial Multiplataforma · ${estado.regras.ano}${gns.length === 1 ? ' · carteira de ' + gns[0] : ''}`;
    const quando = estado.base.atualizadoBI ? new Date(estado.base.atualizadoBI) : null;
    $('#gerData').textContent = `Fechado até ${M.MESES[u - 1].toLowerCase()}${mp ? ` · ${M.MESES[mp - 1].toLowerCase()} em andamento` : ''}${quando ? ` · BI atualizado em ${quando.toLocaleDateString('pt-BR')} às ${quando.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}`;

    // Indicadores da carteira
    const anoTot = L.reduce((t, x) => t + x.ano, 0), mesTot = L.reduce((t, x) => t + x.mes, 0);
    let C = 0, R = 0; for (const r of regs) if (r.retDet && r.retDet.credito) { C += r.retDet.credito; R += r.retDet.retido; }
    const ativos = L.filter(x => x.at.nivel.id !== 'inativo').length;
    const top3 = L.slice().sort((a, b) => b.ano - a.ano).slice(0, 3);
    const conc = anoTot ? top3.reduce((t, x) => t + x.ano, 0) / anoTot : 0;
    const k = (icone, v, t, sub) => `<div class="stat"><i class="ti ti-${icone}" aria-hidden="true"></i><div><b>${v}</b><span>${t}</span>${sub ? `<small>${sub}</small>` : ''}</div></div>`;
    $('#gerKpis').innerHTML =
      k('users', `${ativos} de ${regs.length}`, 'representantes ativos', 'venderam nos últimos 12 meses') +
      k('cash', brl(anoTot), `produção ${estado.regras.ano}`, `${M.MESES_CURTOS[0].toLowerCase()} a ${M.MESES_CURTOS[(mp || u) - 1].toLowerCase()}`) +
      (mp ? k('calendar', brl(mesTot), `produção de ${M.MESES[mp - 1].toLowerCase()}`, 'até agora') : '') +
      (C ? k('shield-check', pct(R / C), 'retenção da carteira', 'extrato de retenção atual') : '') +
      k('chart-pie', pct(conc), 'concentração nos 3 maiores', top3.map(x => esc(x.r.nome.split(' ')[0])).join(', '));

    // Atividade: régua por tempo sem venda
    const fAt = $('#gAtiv').value;
    const contAt = ATIV.map(a => L.filter(x => x.at.nivel.id === a.id).length);
    const faixas = ['menos de 3 meses', '3 a 6 meses', '6 a 9 meses', '9 a 12 meses', '12 meses ou mais'];
    $('#gerAtividade').innerHTML = ATIV.map((a, i) => `<button type="button" class="ativ-item${fAt === a.id ? ' ativo' : ''}" data-ativ="${a.id}" style="--cor:${a.cor}"><b>${contAt[i]}</b><span>${a.nome}</span><small>${faixas[i]} sem venda</small></button>`).join('');

    // Alertas
    const al = [];
    const semVenda3 = L.filter(x => ['atencao', 'alerta', 'critico'].includes(x.at.nivel.id)).length;
    if (semVenda3) al.push(`<button type="button" data-alerta="semvenda"><i class="ti ti-clock-exclamation" aria-hidden="true"></i>${semVenda3} sem venda há 3 meses ou mais</button>`);
    const ret70 = L.filter(x => x.retMes !== null && x.retMes !== undefined && x.retMes < 0.70 && x.ano > 0).length;
    if (ret70) al.push(`<button type="button" data-alerta="ret70"><i class="ti ti-shield-x" aria-hidden="true"></i>${ret70} com retenção do mês abaixo de 70%</button>`);
    const caindo = L.filter(x => movimento(x.c) === 'cai').length;
    if (caindo) al.push(`<button type="button" data-alerta="caiqualy"><i class="ti ti-trending-down" aria-hidden="true"></i>${caindo} caindo de categoria no Qualy</button>`);
    const tendCai = L.filter(x => x.td.id === 'cai').length;
    if (tendCai) al.push(`<button type="button" data-alerta="tendcai"><i class="ti ti-arrow-down-right" aria-hidden="true"></i>${tendCai} com produção caindo</button>`);
    const evoluiram = L.filter(x => x.ev.saldo > 0), regrediram = L.filter(x => x.ev.saldo < 0);
    if (evoluiram.length) al.unshift(`<button type="button" class="al-bom" data-alerta="evoluiu"><i class="ti ti-trending-up" aria-hidden="true"></i>${evoluiram.length} ${evoluiram.length === 1 ? "subiu" : "subiram"} de categoria ao longo do ciclo</button>`);
    if (regrediram.length) al.push(`<button type="button" data-alerta="regrediu"><i class="ti ti-arrow-down" aria-hidden="true"></i>${regrediram.length} ${regrediram.length === 1 ? "caiu" : "caíram"} de categoria ao longo do ciclo</button>`);
    $('#gerAlertas').innerHTML = al.length ? al.join('') : '<span class="muted small">Nenhum alerta na carteira.</span>';
    if (!$('#gAtiv').options.length || $('#gAtiv').options.length < 2) $('#gAtiv').innerHTML = '<option value="">Qualquer atividade</option>' + ATIV.map(a => `<option value="${a.id}">${a.nome}</option>`).join('');

    // Filtros e ordenação
    const q = $('#gBusca').value.trim().toLowerCase(), ft = $('#gTend').value, ord = $('#gOrdem').value, fa = estado.gerAlerta;
    let lista = L.filter(x => {
      if (q && !`${x.r.nome} ${x.r.id} ${x.r.pvNome}`.toLowerCase().includes(q)) return false;
      if (fAt && x.at.nivel.id !== fAt) return false;
      if (ft && x.td.id !== ft) return false;
      if (fa === 'semvenda' && !['atencao', 'alerta', 'critico'].includes(x.at.nivel.id)) return false;
      if (fa === 'ret70' && !(x.retMes !== null && x.retMes !== undefined && x.retMes < 0.70 && x.ano > 0)) return false;
      if (fa === 'caiqualy' && movimento(x.c) !== 'cai') return false;
      if (fa === 'tendcai' && x.td.id !== 'cai') return false;
      if (fa === 'evoluiu' && !(x.ev.saldo > 0)) return false;
      if (fa === 'regrediu' && !(x.ev.saldo < 0)) return false;
      return true;
    });
    const chave = { ano: x => x.ano, mes: x => x.mes, tend: x => x.td.v, dias: x => x.at.dias === null ? Infinity : x.at.dias, ret: x => x.retMes ?? -1 };
    if (ord === 'nome') lista.sort((a, b) => a.r.nome.localeCompare(b.r.nome, 'pt-BR'));
    else lista.sort((a, b) => chave[ord](b) - chave[ord](a));
    $('#gContagem').innerHTML = `${lista.length} de ${L.length} representantes${fa ? ` · filtro de alerta ativo <button type="button" class="link" id="gLimparAlerta">limpar</button>` : ''}`;
    const dataBR = d => d ? d.toLocaleDateString('pt-BR') : '—';
    $('#gerTabela').innerHTML = `<thead><tr><th>Representante</th><th>Última venda</th><th>Produção mês a mês</th><th class="num">Produção</th><th class="num">Retenção</th><th>Tendência</th><th>Qualy</th></tr></thead><tbody>` +
      lista.map(x => {
        const r = x.r, c = x.c, at = x.at;
        const kv = (rot, v, forte) => `<div class="kv${forte ? ' forte' : ''}"><span>${rot}</span><b>${v}</b></div>`;
        const td = x.td;
        const seta = td.id === 'sobe' ? '<i class="ti ti-trending-up" aria-hidden="true"></i>' : td.id === 'cai' ? '<i class="ti ti-trending-down" aria-hidden="true"></i>' : td.id === 'estavel' ? '<i class="ti ti-arrows-right" aria-hidden="true"></i>' : '';
        return `<tr data-id="${esc(r.id)}" tabindex="0">
          <td class="nome">${esc(r.nome)}<small>Código ${esc(r.id)}${r.bandeira ? ' · ' + esc(r.bandeira.toLowerCase()) : ''}</small></td>
          <td><span class="pill-ativ" style="--cor:${at.nivel.cor}">${at.nivel.nome}</span><small class="muted" style="display:block;margin-top:4px;white-space:nowrap">${at.semVendaAno ? `sem venda em ${estado.regras.ano}` : `${at.aprox ? 'aprox. ' : ''}${at.dias === 0 ? 'hoje' : at.dias === 1 ? 'há 1 dia' : `há ${at.dias} dias`} · ${dataBR(at.data)}`}</small></td>
          <td>${sparkline(r, u, mp)}${mp ? `<small class="muted" style="display:block">${M.MESES_CURTOS[mp - 1].toLowerCase()}: ${brl(r.prod[mp - 1] || 0)}</small>` : ''}</td>
          <td class="num">${kv('1º sem', brl(x.s1))}${kv('2º sem', brl(x.s2))}${kv('Ano', brl(x.ano), true)}</td>
          <td class="num">${kv(mp ? M.MESES_CURTOS[mp - 1].toLowerCase() : 'mês', pct(x.retMes))}${kv('1º sem', pct(c.c1.mediaRetencao))}${kv('2º sem', pct(c.c2 ? c.c2.mediaRetencao : null))}${kv('Ano', pct(c.anual.mediaRetencao), true)}</td>
          <td><span class="tend tend-${td.id}">${seta}${esc(td.id === 'sobe' ? 'Progredindo' : td.id === 'cai' ? 'Caindo' : td.id === 'estavel' ? 'Estável' : 'Sem vendas')}</span><small class="muted" style="display:block;margin-top:4px">${esc(td.txt)}</small></td>
          <td><div class="qualy-mini">${selo(cats[c.indiceCiclo1].nome)}<i class="ti ti-arrow-right" aria-hidden="true"></i>${selo(c.atual.classe)}</div>${faixaEvolucao(x.ev)}${x.ev.saldo ? `<small class="evo-txt ${x.ev.saldo > 0 ? 'sobe' : 'cai'}">${x.ev.saldo > 0 ? '▲' : '▼'} ${esc(x.ev.ini.classe)} → ${esc(x.ev.fim.classe)} (${M.MESES_CURTOS[x.ev.ini.mes - 1].toLowerCase()}–${M.MESES_CURTOS[x.ev.fim.mes - 1].toLowerCase()})</small>` : ''}<span class="obj obj-${x.objetivo.tipo}">${esc(x.objetivo.txt)}</span></td>
        </tr>`;
      }).join('') + '</tbody>';
  }

  /* ---------- Janelas de acompanhamento diário ---------- */
  const diaSemana = data => { const [a, m, d] = data.split('-').map(Number); const dt = new Date(a, m - 1, d); return dt.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '') + ', ' + dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }); };
  async function abrirJanela(tipo, dataBase) {
    const fotos = (await A.ler('diario')) || [];
    const corpo = $('#janelaCorpo');
    $('#janelaTitulo').textContent = tipo === 'producao' ? 'Produção dia a dia' : 'Retenção dia a dia';
    $('#janela').hidden = false; $('#janelaFundo').hidden = false;
    if (fotos.length < 2) {
      corpo.innerHTML = `<p class="muted">O comparativo aparece a partir da próxima importação dos extratos do BI. A cada dia importado, o site guarda uma foto da produção e da retenção para comparar com o dia anterior.</p>${tipo === 'retencao' ? '<p><a class="btn" href="#retencao">Abrir página de retenção</a></p>' : ''}`;
      return;
    }
    const atual = fotos[fotos.length - 1];
    const anteriores = fotos.slice(0, -1).reverse();
    const ant = anteriores.find(f => f.data === dataBase) || anteriores[0];
    const seletor = `<label class="campo-linha" style="margin:0 0 12px">Comparar ${diaSemana(atual.data)} com
      <select id="janelaBase">${anteriores.map(f => `<option value="${f.data}" ${f.data === ant.data ? 'selected' : ''}>${diaSemana(f.data)}</option>`).join('')}</select></label>`;
    const mesmoMes = ant.mes === atual.mes;
    const aviso = mesmoMes ? '' : `<p class="nota alerta">Os dois dias são de meses diferentes (${M.MESES[ant.mes - 1]} e ${M.MESES[atual.mes - 1]}): a comparação de produção não é direta.</p>`;
    const ids = Array.from(new Set([...Object.keys(ant.parceiros), ...Object.keys(atual.parceiros)]));
    const nome = id => (atual.parceiros[id] || ant.parceiros[id]).nome;
    const dif = (v, fmt) => v > 1e-9 ? `<span class="seta sobe">+${fmt(v)}</span>` : v < -1e-9 ? `<span class="seta cai">−${fmt(-v)}</span>` : '<span class="muted">=</span>';
    if (tipo === 'producao') {
      const tot = f => Object.values(f.parceiros).reduce((t, p) => t + (p.p || 0), 0);
      const totQ = f => Object.values(f.parceiros).some(p => p.q === null) ? null : Object.values(f.parceiros).reduce((t, p) => t + (p.q || 0), 0);
      const ta = tot(ant), tb = tot(atual), qa = totQ(ant), qb = totQ(atual);
      const linhas = ids.map(id => { const a = ant.parceiros[id] || { p: 0, q: 0 }, b = atual.parceiros[id] || { p: 0, q: 0 }; return { id, a, b, d: (b.p || 0) - (a.p || 0), dq: a.q === null || b.q === null ? null : (b.q || 0) - (a.q || 0) }; }).filter(x => Math.abs(x.d) > 1e-6 || (x.dq || 0) !== 0).sort((x, y) => y.d - x.d);
      corpo.innerHTML = seletor + aviso + `<div class="dia-comp">
          <div><span>${diaSemana(ant.data)}</span><b>${brl(ta)}</b>${qa !== null ? `<small>${fmtN.format(qa)} cotas</small>` : ''}</div>
          <i class="ti ti-arrow-right" aria-hidden="true"></i>
          <div><span>${diaSemana(atual.data)}</span><b>${brl(tb)}</b>${qb !== null ? `<small>${fmtN.format(qb)} cotas</small>` : ''}</div>
          <div class="dia-delta"><span>Diferença</span><b>${dif(tb - ta, brl)}</b>${qa !== null && qb !== null ? `<small>${qb - qa >= 0 ? '+' : '−'}${Math.abs(qb - qa)} cotas</small>` : ''}</div></div>
        <h4>${linhas.length ? 'Quem mudou a produção' : 'Nenhum parceiro mudou a produção entre os dois dias.'}</h4>
        ${linhas.length ? `<div class="scroll"><table class="tabela mini"><thead><tr><th>Parceiro</th><th class="num">${diaSemana(ant.data)}</th><th class="num">${diaSemana(atual.data)}</th><th class="num">Diferença</th><th class="num">Cotas</th></tr></thead><tbody>
          ${linhas.map(x => `<tr><td>${esc(nome(x.id))}</td><td class="num">${brl(x.a.p)}</td><td class="num">${brl(x.b.p)}</td><td class="num">${dif(x.d, brl)}</td><td class="num">${x.dq === null ? '—' : (x.dq > 0 ? '+' : x.dq < 0 ? '−' : '') + Math.abs(x.dq)}</td></tr>`).join('')}</tbody></table></div>` : ''}
        ${qa === null ? '<p class="nota">A quantidade de cotas aparece a partir das próximas importações.</p>' : ''}`;
    } else {
      const ret = f => { let c = 0, r = 0; for (const p of Object.values(f.parceiros)) if (p.c) { c += p.c; r += p.r; } return c ? { c, r, i: r / c } : null; };
      const ra = ret(ant), rb = ret(atual);
      const pp = v => (v * 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' p.p.';
      const linhas = ids.map(id => { const a = ant.parceiros[id], b = atual.parceiros[id]; const ia = a && a.c ? a.r / a.c : null, ib = b && b.c ? b.r / b.c : null; return { id, ia, ib, d: ia !== null && ib !== null ? ib - ia : null }; }).filter(x => x.d !== null && Math.abs(x.d) > 1e-9).sort((x, y) => y.d - x.d);
      const saiu = [], entrou = [];
      for (const id of ids) {
        const a = ant.parceiros[id], b = atual.parceiros[id];
        if (!a || !b || !a.pes || !b.pes) continue;
        const ka = new Set(a.pes.map(x => x.k)), kb = new Set(b.pes.map(x => x.k));
        a.pes.filter(x => !kb.has(x.k)).forEach(x => saiu.push({ id, ...x }));
        b.pes.filter(x => !ka.has(x.k)).forEach(x => entrou.push({ id, ...x }));
      }
      const tabCotas = (lista, titulo, vazio) => `<h4>${titulo} · ${lista.length}${lista.length ? ` (${brl(lista.reduce((t, x) => t + x.cr, 0))})` : ''}</h4>` + (lista.length ? `<div class="scroll"><table class="tabela mini"><thead><tr><th>Parceiro</th><th>Grupo/cota</th><th>Cliente</th><th>Tipo</th><th class="num">Crédito</th></tr></thead><tbody>${lista.sort((x, y) => y.cr - x.cr).map(x => `<tr><td>${esc(nome(x.id))}</td><td class="nowrap">${esc(x.g)}</td><td>${esc(x.cli)}</td><td>${x.t === 'c' ? 'cancelada' : 'atraso'}</td><td class="num">${brl(x.cr)}</td></tr>`).join('')}</tbody></table></div>` : `<p class="muted small">${vazio}</p>`);
      const temPes = ids.some(id => ant.parceiros[id] && ant.parceiros[id].pes);
      corpo.innerHTML = seletor + `<div class="dia-comp">
          <div><span>${diaSemana(ant.data)}</span><b>${ra ? pct(ra.i) : '—'}</b></div>
          <i class="ti ti-arrow-right" aria-hidden="true"></i>
          <div><span>${diaSemana(atual.data)}</span><b>${rb ? pct(rb.i) : '—'}</b></div>
          <div class="dia-delta"><span>Diferença</span><b>${ra && rb ? dif(rb.i - ra.i, pp) : '—'}</b></div></div>
        <h4>${linhas.length ? 'Retenção por parceiro que mudou' : 'Nenhum parceiro mudou a retenção entre os dois dias.'}</h4>
        ${linhas.length ? `<div class="scroll"><table class="tabela mini"><thead><tr><th>Parceiro</th><th class="num">${diaSemana(ant.data)}</th><th class="num">${diaSemana(atual.data)}</th><th class="num">Diferença</th></tr></thead><tbody>${linhas.map(x => `<tr><td>${esc(nome(x.id))}</td><td class="num">${pct(x.ia)}</td><td class="num">${pct(x.ib)}</td><td class="num">${dif(x.d, pp)}</td></tr>`).join('')}</tbody></table></div>` : ''}
        ${temPes ? tabCotas(saiu, 'Cotas recuperadas (saíram do pesando)', 'Nenhuma cota saiu do pesando.') + tabCotas(entrou, 'Cotas que passaram a pesar', 'Nenhuma cota nova pesando.') : '<p class="nota">A lista de cotas recuperadas aparece quando os dois dias tiverem o extrato de retenção com as cotas.</p>'}
        <p style="margin-top:14px"><a class="btn" href="#retencao">Abrir página de retenção</a></p>`;
    }
    const sel = $('#janelaBase'); if (sel) sel.onchange = () => abrirJanela(tipo, sel.value);
  }
  function fecharJanela() { $('#janela').hidden = true; $('#janelaFundo').hidden = true; }

  /* ---------- Página de retenção da carteira ---------- */
  const chaveCota = (r, x) => r.id + '|' + (x.idCota || `${x.grupo}/${x.cota}/${x.versao}`);
  const tipoCota = x => !x.pesa ? 'prevencao' : /^CANCELAD/i.test(x.situacao) ? 'cancelada' : 'atraso';
  const ROTULO_TIPO = { atraso: 'Em atraso', cancelada: 'Cancelada', prevencao: 'Prevenção' };

  function dadosRetencao() {
    const parceiros = [], cotas = [];
    let C = 0, R = 0;
    for (const r of estado.base.registros) {
      if (!r.retDet || !r.retDet.credito) continue;
      const d = r.retDet;
      const p = { r, credito: d.credito, retido: d.retido, atraso: 0, atrasoQ: 0, canc: 0, cancQ: 0, prev: 0, prevQ: 0, recup: 0, recupQ: 0 };
      for (const x of d.cotas) {
        const tipo = tipoCota(x), chave = chaveCota(r, x), rec = estado.recuperadas.has(chave) && x.pesa;
        cotas.push({ r, x, tipo, chave, rec });
        if (tipo === 'atraso') { p.atraso += x.credito; p.atrasoQ++; }
        if (tipo === 'cancelada') { p.canc += x.credito; p.cancQ++; }
        if (tipo === 'prevencao') { p.prev += x.credito; p.prevQ++; }
        if (rec) { p.recup += x.credito; p.recupQ++; }
      }
      C += d.credito; R += d.retido;
      parceiros.push(p);
    }
    return { parceiros, cotas, C, R };
  }

  function renderRetencao() {
    const D = dadosRetencao();
    $('#retVazio').hidden = D.parceiros.length > 0;
    $('#retConteudo').hidden = D.parceiros.length === 0;
    if (!D.parceiros.length) return;
    const { C, R } = D;
    const soma = (k) => D.parceiros.reduce((t, p) => t + p[k], 0);
    const atraso = soma('atraso'), canc = soma('canc'), prev = soma('prev'), recup = soma('recup');
    const atrasoQ = soma('atrasoQ'), cancQ = soma('cancQ'), prevQ = soma('prevQ'), recupQ = soma('recupQ');
    const gns = Array.from(new Set(D.parceiros.map(p => p.r.gn).filter(Boolean)));
    $('#retSobre').textContent = `Programa Qualy ${estado.regras.ano}${gns.length === 1 ? ' · carteira de ' + gns[0] : ''}`;
    const datas = D.parceiros.map(p => p.r.retDet.em).sort();
    const ult = datas.length ? new Date(datas[datas.length - 1]) : null;
    $('#retData').textContent = `${fmtN.format(D.parceiros.length)} parceiros · ${fmtN.format(D.parceiros.reduce((t, p) => t + p.r.retDet.cotasJanela, 0))} cotas na janela${ult ? ` · extrato de ${ult.toLocaleDateString('pt-BR')} às ${ult.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}`;
    const k = (icone, v, t, sub, cls) => `<div class="stat ${cls || ''}"><i class="ti ti-${icone}" aria-hidden="true"></i><div><b>${v}</b><span>${t}</span>${sub ? `<small>${sub}</small>` : ''}</div></div>`;
    $('#retKpis').innerHTML =
      k('shield-check', pct(R / C), 'retenção da carteira', `${brl(R)} retidos de ${brl(C)}`) +
      k('clock-exclamation', brl(atraso), 'em atraso pesando', `${atrasoQ} cotas · ${pct(atraso / C)} da carteira`) +
      k('circle-x', brl(canc), 'cancelado pesando', `${cancQ} cotas · ${pct(canc / C)} da carteira`) +
      k('alert-triangle', brl(prev), 'prevenção (1 parcela)', `${prevQ} cotas · ainda não pesam`) +
      k('circle-check', pct((R + recup) / C), 'retenção com as recuperadas', `${recupQ} cotas · +${brl(recup)}`, recupQ ? 'stat-destaque' : '');
    // Barra: retido | recuperado | atraso pendente | cancelado pendente
    const recAtr = D.cotas.filter(c => c.rec && c.tipo === 'atraso').reduce((t, c) => t + c.x.credito, 0);
    const recCan = recup - recAtr;
    const seg = (v, cls, t) => v > 0 ? `<div class="seg ${cls}" style="flex:${v}" title="${t}: ${brl(v)} (${pct(v / C)})"></div>` : '';
    $('#retBarra').innerHTML = `<div class="segs">${seg(R, 'retido', 'Retido')}${seg(recup, 'recup', 'Recuperado')}${seg(atraso - recAtr, 'atr', 'Atraso pendente')}${seg(canc - recCan, 'can', 'Cancelado pendente')}</div>
      <div class="legenda-ret"><span><i class="retido"></i>Retido ${pct(R / C)}</span><span><i class="recup"></i>Recuperado ${pct(recup / C)}</span><span><i class="atr"></i>Atraso pendente ${pct((atraso - recAtr) / C)}</span><span><i class="can"></i>Cancelado pendente ${pct((canc - recCan) / C)}</span></div>`;

    // Por parceiro
    const parcs = D.parceiros.slice().sort((a, b) => (b.atraso + b.canc) - (a.atraso + a.canc));
    const selP = $('#rParceiro').value;
    $('#retParceiros').innerHTML = `<thead><tr><th>Parceiro</th><th class="num">Retenção</th><th class="num">Em atraso</th><th class="num">Cancelado</th><th class="num">Recuperado</th><th class="num">Retenção c/ recuperadas</th></tr></thead><tbody>` +
      parcs.map(p => `<tr data-parc="${esc(p.r.id)}" class="${selP === p.r.id ? 'sel' : ''}"><td class="nome">${esc(p.r.nome)}<small>Código ${esc(p.r.id)}</small></td>
        <td class="num"><b>${pct(p.retido / p.credito)}</b></td>
        <td class="num">${p.atrasoQ ? `${brl(p.atraso)}<small class="muted" style="display:block">${p.atrasoQ} cotas</small>` : '—'}</td>
        <td class="num">${p.cancQ ? `${brl(p.canc)}<small class="muted" style="display:block">${p.cancQ} cotas</small>` : '—'}</td>
        <td class="num">${p.recupQ ? `${brl(p.recup)}<small class="muted" style="display:block">${p.recupQ} cotas</small>` : '—'}</td>
        <td class="num">${p.recupQ ? `<b class="bom">${pct((p.retido + p.recup) / p.credito)}</b>` : pct(p.retido / p.credito)}</td></tr>`).join('') + '</tbody>';

    // Filtros
    const opts = (sel, vals, rot) => { const a = sel.value; sel.innerHTML = `<option value="">${rot}</option>` + vals.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join(''); if (vals.some(([v]) => v === a)) sel.value = a; };
    opts($('#rParceiro'), parcs.slice().sort((a, b) => a.r.nome.localeCompare(b.r.nome, 'pt-BR')).map(p => [p.r.id, p.r.nome]), 'Todos os parceiros');
    opts($('#rProduto'), Array.from(new Set(D.cotas.map(c => c.x.produto).filter(Boolean))).sort().map(v => [v, v]), 'Todos os produtos');

    const q = $('#rBusca').value.trim().toLowerCase(), fp = $('#rParceiro').value, ft = $('#rTipo').value, fn = $('#rParcelas').value, fpr = $('#rProduto').value, fs = $('#rStatus').value;
    const lista = D.cotas.filter(c => {
      if (ft === 'pesando' && c.tipo === 'prevencao') return false;
      if (ft !== 'pesando' && ft !== 'todas' && c.tipo !== ft) return false;
      if (fp && c.r.id !== fp) return false;
      if (fpr && c.x.produto !== fpr) return false;
      if (fn === '1' && c.x.parcelasAtraso !== 1) return false;
      if (fn === '2' && c.x.parcelasAtraso !== 2) return false;
      if (fn === '3' && c.x.parcelasAtraso < 3) return false;
      if (fs === 'pend' && c.rec) return false;
      if (fs === 'rec' && !c.rec) return false;
      if (q && !`${c.x.consorciado} ${c.x.grupo}/${c.x.cota} ${c.r.nome} ${c.r.id}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const ordemTipo = { atraso: 0, cancelada: 1, prevencao: 2 };
    lista.sort((a, b) => ordemTipo[a.tipo] - ordemTipo[b.tipo] || b.x.parcelasAtraso - a.x.parcelasAtraso || b.x.diasAtraso - a.x.diasAtraso || (b.x.cancelamento || '').localeCompare(a.x.cancelamento || '') || b.x.credito - a.x.credito);
    estado.retFiltradas = lista;
    const credPend = lista.filter(c => c.tipo !== 'prevencao' && !c.rec).reduce((t, c) => t + c.x.credito, 0);
    $('#rContagem').textContent = `${fmtN.format(lista.length)} cotas · ${brl(credPend)} pendentes pesando nesta lista · recuperar todas as pendentes leva a carteira de ${pct((R + recup) / C)} para ${pct((R + recup + credPend) / C)}`;
    const dataBR = d => d ? d.split('-').reverse().join('/') : '—';
    const linhaCota = c => `<tr class="${c.rec ? 'rec-ok' : ''}">
        <td class="no-print">${c.tipo === 'prevencao' ? '' : `<label class="tick"><input type="checkbox" data-rec="${esc(c.chave)}" ${c.rec ? 'checked' : ''} aria-label="Marcar cota ${esc(c.x.grupo)}/${esc(c.x.cota)} como recuperada"></label>`}</td>
        <td><span class="tag ${c.tipo === 'atraso' ? 'alerta' : c.tipo === 'cancelada' ? 'canc' : ''}">${ROTULO_TIPO[c.tipo]}</span></td>
        <td class="small">${esc(c.r.nome)}</td>
        <td class="nowrap">${esc(c.x.grupo)}/${esc(c.x.cota)}<small class="muted" style="display:block">${esc((c.x.produto || '').toLowerCase())}</small></td>
        <td>${esc(c.x.consorciado)}${c.x.situacao && !/^NORMAL$|^CANCELADO$/i.test(c.x.situacao) ? ` <span class="tag">${esc(c.x.situacao.toLowerCase())}</span>` : ''}</td>
        <td class="num">${c.x.parcelasPagas ?? '—'}</td>
        <td class="num nowrap">${c.tipo === 'cancelada' ? `cancelada em ${dataBR(c.x.cancelamento)}` : `${c.x.parcelasAtraso} parc. · ${c.x.diasAtraso} dias`}</td>
        <td class="num nowrap">${brl(c.x.credito)}</td>
        <td class="num nowrap">${c.tipo === 'prevencao' ? '<span class="muted">não pesa</span>' : `+${pct(c.x.credito / C)} · +${pct(c.x.credito / c.r.retDet.credito)}`}</td></tr>`;
    // Separado por tipo: em atraso (pesando), canceladas (pesando) e prevenção (1 parcela, não pesa)
    const TITULO_GRUPO = { atraso: 'Em atraso · pesando na retenção', cancelada: 'Canceladas · pesando na retenção', prevencao: 'Prevenção · 1 parcela em atraso, ainda não pesa' };
    const visiveis = lista.slice(0, estado.retLimite);
    let corpo = '';
    ['atraso', 'cancelada', 'prevencao'].forEach(t => {
      const doTipo = lista.filter(c => c.tipo === t), vis = visiveis.filter(c => c.tipo === t);
      if (!vis.length) return;
      corpo += `<tbody class="grupo-${t}"><tr class="grupo-tipo"><th colspan="9">${TITULO_GRUPO[t]} <span>${fmtN.format(doTipo.length)} ${doTipo.length === 1 ? 'cota' : 'cotas'} · ${brl(doTipo.reduce((a, c) => a + c.x.credito, 0))}</span></th></tr>${vis.map(linhaCota).join('')}</tbody>`;
    });
    $('#retCotas').innerHTML = `<thead><tr><th class="no-print">Recuperada</th><th>Tipo</th><th>Parceiro</th><th>Grupo/cota</th><th>Cliente</th><th class="num">Parc. pagas</th><th class="num">Atraso / cancelamento</th><th class="num">Crédito</th><th class="num">Impacto carteira · parceiro</th></tr></thead>` +
      (corpo || '<tbody><tr><td colspan="9" class="muted" style="text-align:center;padding:28px">Nenhuma cota com esses filtros.</td></tr></tbody>');
    $('#rMais').hidden = lista.length <= estado.retLimite;
    $('#rMais').textContent = `Mostrar mais (${fmtN.format(lista.length - estado.retLimite)} restantes)`;
  }

  function exportarRetencao() {
    if (!window.XLSX) return;
    const linhas = (estado.retFiltradas || []).map(c => ({
      'Recuperada': c.rec ? 'Sim' : '', 'Tipo': ROTULO_TIPO[c.tipo], 'Cód. parceiro': c.r.id, 'Parceiro': c.r.nome, 'Grupo': c.x.grupo, 'Cota': c.x.cota, 'Cliente': c.x.consorciado,
      'Produto': c.x.produto, 'Situação': c.x.situacao, 'Parcelas pagas': c.x.parcelasPagas, 'Parcelas em atraso': c.x.parcelasAtraso, 'Dias em atraso': c.x.diasAtraso,
      'Cancelada em': c.x.cancelamento ? c.x.cancelamento.split('-').reverse().join('/') : '', 'Crédito': c.x.credito
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linhas), 'Retencao');
    XLSX.writeFile(wb, `Retencao-carteira-${new Date().toLocaleDateString('pt-BR').replace(/\//g, '-')}.xlsx`);
  }

  /* ---------- Mensagem para o parceiro (WhatsApp) ---------- */
  function planoRetencao(r, cat) {
    const det = r.retDet, u = ultimo();
    const rest = (u <= 6 ? 6 : 12) - u;
    if (!det) return null;
    const retAtual = det.credito ? det.retido / det.credito : 1;
    const pesam = det.cotas.filter(x => x.pesa);
    const atraso = pesam.filter(x => !/^CANCELAD/i.test(x.situacao)).sort((a, b) => b.parcelasAtraso - a.parcelasAtraso || b.diasAtraso - a.diasAtraso || b.credito - a.credito);
    const canceladas = pesam.filter(x => /^CANCELAD/i.test(x.situacao)).sort((a, b) => (b.cancelamento || '').localeCompare(a.cancelamento || '') || b.credito - a.credito);
    const fila = [...atraso, ...canceladas];
    const needMes = rest > 0 ? M.retencaoMinima(r, u, 'ciclo', cat.retencao) : null;
    let rec = null;
    if (needMes !== null && needMes <= 1 + 1e-9) {
      const valor = Math.max(0, needMes * det.credito - det.retido);
      let soma = 0, n = 0;
      while (n < fila.length && soma < valor - 1e-6) soma += fila[n++].credito;
      if (soma >= valor - 1e-6) rec = { valor, n, nAtraso: Math.min(n, atraso.length), soma };
    }
    return { det, retAtual, needMes, atraso, canceladas, rec };
  }

  function textoMensagem(r, alvoNome) {
    const regras = estado.regras, cats = regras.categorias, u = ultimo(), mp = parcial();
    const c = estado.calc.get(r.id) || M.calcular(r, regras, u);
    const rest = (u <= 6 ? 6 : 12) - u;
    const ciclo = (mp || u + 1) <= 6 ? 1 : 2;
    const sem = ciclo === 2 ? '2º semestre' : '1º semestre';
    const mesAlvo = mp || u + 1;
    const mesNome = M.MESES[Math.min(mesAlvo, 12) - 1].toLowerCase();
    const quando = rest > 1 ? 'por mês até o fim do semestre' : 'no mês';
    const mov = movimento(c);
    const padrao = mov === 'cai' ? r.vigente : cats[Math.min(c.atual.indice + 1, cats.length - 1)].nome;
    const cat = cats[Math.max(1, M.idxCategoria(regras, alvoNome || padrao))];
    const alvo = cat.nome, iAlvo = M.idxCategoria(regras, alvo);
    const L = [];
    L.push('Pessoal, passando para atualizar sobre o Qualy.');
    if (rest <= 0) {
      L.push(`O ${sem} fechou como ${c.atual.classe}.`);
      return L.join('\n');
    }

    // Retenção
    const pr = planoRetencao(r, cat);
    const precisaRet = pr && pr.needMes !== null && pr.needMes > pr.retAtual + 1e-9;
    const retImpossivel = precisaRet && !pr.rec;
    // Produção
    const s = M.simular(r, regras, u, 'ciclo', alvo);
    const feito = mp ? (r.prod[mp - 1] || 0) : 0;
    const prodOk = !s || s.encerrado || s.jaAtingida || s.inalcancavel ? null : s.producaoBrutaNecessaria;
    const faltaProd = prodOk !== null ? Math.max(0, prodOk - (rest === 1 ? feito : 0)) : 0;
    const precisaProd = faltaProd > 0;
    const foco = precisaRet ? 'a retenção' : precisaProd ? 'a produção' : '';

    // Abertura
    const cl1 = c.c1 ? c.c1.classe : null;
    let abre = ciclo === 2 && cl1 ? `Vocês fecharam o 1º semestre como ${cl1}, e o 2º hoje está fechando como ${c.atual.classe}.` : `O ${sem} hoje está fechando como ${c.atual.classe}.`;
    const quandoVirar = rest > 1 ? 'até o fim do semestre' : `em ${mesNome}`;
    if (iAlvo > c.atual.indice) {
      abre += mov === 'cai' && alvo === r.vigente ? ` Dá pra virar esse jogo ${quandoVirar}` : ` Dá pra subir para ${alvo} ${quandoVirar}`;
      abre += foco ? `, e o ponto principal é ${foco}.` : '.';
    } else {
      abre += ` O objetivo agora é manter ${alvo}${foco ? `, e o ponto de atenção é ${foco}` : ''}.`;
    }
    L.push(abre);

    if (pr) {
      const nA = pr.atraso.length, totA = pr.atraso.reduce((t, x) => t + x.credito, 0);
      const retOk = pr.needMes === null || pr.needMes <= 1e-4 ? `A retenção de ${mesNome} está em ${pct(pr.retAtual)} e já garante a média de ${alvo} no semestre.` : `A retenção de ${mesNome} está em ${pct(pr.retAtual)}, acima dos ${pctMin(pr.needMes)} necessários para ${alvo}.`;
      if (precisaRet && !retImpossivel) {
        const q = pr.rec, nc = q.n - q.nAtraso;
        let como;
        if (!nc) como = q.n === nA ? `recuperando todas elas` : `recuperando ${q.n} delas`;
        else como = `recuperando todas elas e reativando ${nc} cancelada${nc > 1 ? 's' : ''}`;
        L.push(`Pra fechar ${alvo}, a retenção de ${mesNome} precisa chegar a ${pctMin(pr.needMes)}. Hoje está em ${pct(pr.retAtual)}. ${nA ? `Tem ${nA} cota${nA > 1 ? 's' : ''} em atraso pesando na carteira (${brl(totA)}), e ${como} (cerca de ${brl(q.valor)} em crédito) batemos essa meta.` : `Não há cotas em atraso pesando, então o caminho é reativar ${nc} cancelada${nc > 1 ? 's' : ''} (cerca de ${brl(q.valor)} em crédito).`}`);
      } else if (retImpossivel) {
        L.push(`Pra fechar ${alvo}, a retenção de ${mesNome} precisaria chegar a ${pctMin(pr.needMes)}, e hoje está em ${pct(pr.retAtual)}. Mesmo recuperando todas as cotas em atraso e canceladas não chegamos lá neste ciclo, mas cada cota recuperada melhora a média do ano.`);
      } else if (nA) {
        L.push(`${retOk} Mesmo assim tem ${nA} cota${nA > 1 ? 's' : ''} em atraso pesando na carteira (${brl(totA)}), e vale recuperar para não correr risco.`);
      } else {
        L.push(retOk);
      }
      const temC = pr.canceladas.length;
      if (nA || temC) {
        const lista = nA && temC ? 'das cotas em atraso e também das canceladas' : nA ? 'das cotas em atraso' : 'das cotas canceladas';
        let t = `Vou encaminhar também, em PDF, a listagem completa ${lista}.`;
        if (pr.atraso.some(x => /PASSIVEL|PASSÍVEL/i.test(x.situacao || ''))) t += '\nAs primeiras da lista já estão como passível de cancelamento, então vale começar por elas.';
        L.push(t);
        if ((regras.textoCampanhas || '').trim()) L.push(regras.textoCampanhas.trim());
      }
    }

    // Produção
    if (s && !s.encerrado) {
      const sa = ciclo === 2 ? M.simular(r, regras, u, 'anual', alvo) : null;
      const pj = prodOk !== null ? M.projetar(r, regras, u, prodOk, precisaRet ? pr.needMes : (pr ? pr.retAtual : 1)) : null;
      const fechaAno = ciclo === 2 && pj && M.idxCategoria(regras, pj.anual.classe) >= iAlvo;
      const junto = precisaRet && !retImpossivel ? ', junto com a recuperação das cotas,' : '';
      const resultado = `vocês fecham o semestre${fechaAno ? ' e o ano' : ''} como ${alvo}`;
      let t = '';
      if (s.inalcancavel) t = '';
      else if (s.jaAtingida) t = `Na produção, a média do semestre já garante ${alvo}.`;
      else if (!precisaProd) t = `Na produção, a meta de ${mesNome} (${brl(prodOk)} brutos) já foi batida.`;
      else if (rest === 1 && !feito) t = `Na produção, ${mesNome} ainda está zerado. Com ${brl(prodOk)} brutos no mês${junto} ${resultado}.`;
      else if (rest === 1) t = `Na produção, ${mesNome} já tem ${brl(feito)} brutos. Faltam ${brl(faltaProd)} para chegar aos ${brl(prodOk)} do mês, e com isso${junto} ${resultado}.`;
      else t = `Na produção, a meta é de ${brl(prodOk)} brutos ${quando}${junto ? junto.replace(/,$/, '') + ',' : ''} e com isso ${resultado}.`.replace(' brutos por mês até o fim do semestre, junto', ' brutos por mês até o fim do semestre. Com isso, junto');
      if (t && sa && !sa.encerrado && !sa.inalcancavel && !sa.jaAtingida && precisaProd && sa.producaoBrutaNecessaria < prodOk - 1) t += ` Só pra garantir o ano, são ${brl(Math.max(0, sa.producaoBrutaNecessaria - (rest === 1 ? feito : 0)))}${rest > 1 ? ' por mês' : ''}.`;
      if (t) L.push(t);
    }

    // Resumo
    const R = [];
    if (pr && precisaRet && !retImpossivel) {
      const q = pr.rec, nc = q.n - q.nAtraso;
      if (q.nAtraso) R.push(`✔️ Recuperar ${q.nAtraso === pr.atraso.length ? `as ${q.nAtraso}` : `${q.nAtraso} das ${pr.atraso.length}`} cotas em atraso`.replace('as 1 cotas', 'a cota').replace(/(\d+) das (\d+) cotas/, (m, a, b) => `${a} das ${b} cotas`));
      if (nc) R.push(`✔️ Reativar ${nc} cota${nc > 1 ? 's' : ''} cancelada${nc > 1 ? 's' : ''}`);
    } else if (pr && pr.atraso.length) R.push(`✔️ Recuperar as cotas em atraso`);
    if (pr && pr.canceladas.some(x => x.credito >= (regras.reativacaoCreditoMinimo || 0)) && !(precisaRet && pr.rec && pr.rec.n > pr.rec.nAtraso)) R.push('✔️ Reativar as canceladas que se encaixam na campanha');
    if (precisaProd) R.push(`✔️ Produzir ${brl(faltaProd)} brutos${rest > 1 ? ' por mês' : ''}`);
    if (R.length && !retImpossivel) {
      const pjF = prodOk !== null ? M.projetar(r, regras, u, prodOk, precisaRet ? pr.needMes : (pr ? pr.retAtual : 1)) : null;
      const ano = ciclo === 2 && pjF && M.idxCategoria(regras, pjF.anual.classe) >= iAlvo;
      L.push(`Resumo pra ${rest > 1 ? 'o semestre' : mesNome}\n${R.join('\n')}\n🏆 ${alvo} no semestre${ano ? ' e no ano' : ''}`);
    }
    return L.join('\n\n');
  }

  function abrirMensagem(r, alvoNome) {
    const regras = estado.regras, cats = regras.categorias;
    const c = estado.calc.get(r.id) || M.calcular(r, regras, ultimo());
    const padrao = movimento(c) === 'cai' ? r.vigente : cats[Math.min(c.atual.indice + 1, cats.length - 1)].nome;
    const alvo = cats[Math.max(1, M.idxCategoria(regras, alvoNome || padrao))].nome;
    $('#janelaTitulo').textContent = `Mensagem · ${r.nome}`;
    $('#janelaCorpo').innerHTML = `
      <div class="msg-cab"><label class="campo-linha">Meta<select id="msgAlvo">${cats.slice(1).map(k => `<option ${k.nome === alvo ? 'selected' : ''}>${esc(k.nome)}</option>`).join('')}</select></label>
        <span class="muted small">${r.retDet ? `Retenção do extrato de ${new Date(r.retDet.em).toLocaleDateString('pt-BR')}` : 'Sem extrato de retenção importado'}</span></div>
      <textarea id="msgTexto" class="msg-texto" spellcheck="false"></textarea>
      <p class="muted small">Pode editar o texto antes de enviar. O trecho das campanhas é alterado na aba Regras.</p>
      <div class="msg-acoes"><button class="btn" type="button" id="msgCopiar">Copiar</button><button class="btn primario" type="button" id="msgWpp">Abrir no WhatsApp</button><span class="msg" id="msgOk" role="status"></span></div>`;
    const ta = $('#msgTexto');
    ta.value = textoMensagem(r, alvo);
    ta.rows = Math.min(24, ta.value.split('\n').length + 2);
    $('#msgAlvo').addEventListener('change', e => abrirMensagem(r, e.target.value));
    $('#msgCopiar').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(ta.value); } catch (e) { ta.select(); document.execCommand('copy'); }
      $('#msgOk').textContent = 'Copiado. É só colar no WhatsApp.';
    });
    $('#msgWpp').addEventListener('click', () => window.open('https://wa.me/?text=' + encodeURIComponent(ta.value), '_blank', 'noopener'));
    $('#janela').hidden = false; $('#janelaFundo').hidden = false;
  }

  /* ---------- Recuperação de retenção ---------- */
  function renderRecuperacao(r, alvoNome) {
    const regras = estado.regras, cats = regras.categorias, u = ultimo(), mp = parcial();
    const c = estado.calc.get(r.id) || M.calcular(r, regras, u);
    estado.modoRecuperacao = true;
    $('#fichaRecuperacao').hidden = true; $('#fichaImprimir').hidden = false;
    $('#fichaVoltar').hidden = false; $('#fichaVoltar').textContent = 'Voltar à ficha';
    const det = r.retDet;
    if (!det) {
      $('#fichaCorpo').innerHTML = '<div class="card"><h3>Recuperação de retenção</h3><p class="muted">Importe o extrato de <b>Retenção</b> do BI para ver as cotas em atraso e canceladas deste parceiro.</p></div>';
      return;
    }
    // Categoria alvo: se está caindo, a vigente; senão, a próxima acima da atual
    const padrao = movimento(c) === 'cai' ? r.vigente : cats[Math.min(c.atual.indice + 1, cats.length - 1)].nome;
    const alvo = alvoNome || padrao;
    const cat = cats[Math.max(1, M.idxCategoria(regras, alvo))];
    const mesRef = det.mes, retAtual = det.credito ? det.retido / det.credito : 1;
    const rest = (u <= 6 ? 6 : 12) - u;
    const needMes = rest > 0 ? M.retencaoMinima(r, u, 'ciclo', cat.retencao) : null;
    const needAno = rest > 0 ? M.retencaoMinima(r, u, 'anual', cat.retencao) : null;
    const pj = rest > 0 ? M.projetar(r, regras, u, mp ? (r.prod[mp - 1] || 0) : 0, retAtual) : null;
    const cicloHoje = c.atual.mediaRetencao, cicloCom = pj ? (pj.c2 || pj.c1).mediaRetencao : cicloHoje;
    const anoHoje = c.anual.mediaRetencao, anoCom = pj ? pj.anual.mediaRetencao : anoHoje;
    const gap = v => v > 1e-9 ? `<b class="ruim">faltam ${(Math.ceil(v * 10000 - 1e-7) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} p.p.</b>` : '<b class="bom">atingida</b>';
    const creditoRecuperar = needMes !== null ? Math.max(0, needMes * det.credito - det.retido) : 0;
    const nomeMes = M.MESES[mesRef - 1].toLowerCase();
    const quando = new Date(det.em);

    // Ordem de recuperação: em atraso (mais parcelas primeiro), depois canceladas (mais recentes primeiro)
    const pesam = det.cotas.filter(x => x.pesa);
    const atraso = pesam.filter(x => !/^CANCELAD/i.test(x.situacao)).sort((a, b) => b.parcelasAtraso - a.parcelasAtraso || b.diasAtraso - a.diasAtraso || b.credito - a.credito);
    const canceladas = pesam.filter(x => /^CANCELAD/i.test(x.situacao)).sort((a, b) => (b.cancelamento || '').localeCompare(a.cancelamento || '') || b.credito - a.credito);
    const prevencao = det.cotas.filter(x => !x.pesa && x.parcelasAtraso > 0).sort((a, b) => b.diasAtraso - a.diasAtraso);
    // Quanto recuperar (em crédito e em cotas, na ordem da lista) para chegar a uma retenção do mês
    const fila = [...atraso, ...canceladas];
    const quantoRecuperar = need => {
      if (need === null || need > 1 + 1e-9) return null;
      const valor = Math.max(0, need * det.credito - det.retido);
      if (valor <= 1e-6) return { valor: 0, n: 0, nAtraso: 0, soma: 0 };
      let soma = 0, n = 0;
      while (n < fila.length && soma < valor - 1e-6) soma += fila[n++].credito;
      return soma >= valor - 1e-6 ? { valor, n, nAtraso: Math.min(n, atraso.length), soma } : null;
    };
    const recMes = quantoRecuperar(needMes), recAno = quantoRecuperar(needAno);
    const txtRec = q => {
      if (!q || !q.valor) return '<span class="muted">—</span>';
      const nc = q.n - q.nAtraso;
      const cotas = !nc ? `${q.nAtraso} de ${atraso.length} cota${atraso.length > 1 ? 's' : ''} em atraso` : `${q.nAtraso ? `${q.nAtraso} em atraso + ` : ''}${nc} cancelada${nc > 1 ? 's' : ''}`;
      return `<b class="rec-valor">${brl(q.valor)}</b><small class="rec-cotas">${cotas}</small>`;
    };
    let acumulado = det.retido, marcou = needMes === null || retAtual >= needMes - 1e-9;
    let acumSolo = det.retido, marcouSolo = marcou;
    // Campanhas do mês (aba Campanhas): reativação para canceladas e retenção para atrasadas
    const hojeISO = new Date().toISOString().slice(0, 10);
    const vale = g => g && (!g.validade || g.validade >= hojeISO) ? g : null;
    const reat = vale(window.Campanhas && window.Campanhas.regraReativacao()), retc = vale(window.Campanhas && window.Campanhas.regraRetencao());
    const campCota = x => {
      if (!reat) return null;
      if ((x.credito || 0) < (reat.creditoMinimo || 0)) return { t: `fora · abaixo de R$ ${fmtN.format(Math.round((reat.creditoMinimo || 0) / 1000))} mil`, cls: '' };
      return (x.cancelamento || '') <= (reat.corte || '') ? { t: reat.antesCorte || 'elegível', cls: 'nac' } : { t: reat.depoisCorte || 'elegível', cls: 'int' };
    };
    const dataBR = d => d ? d.split('-').reverse().join('/') : '—';
    // tipo: 'atraso' | 'cancelada' | 'prevencao'
    const linha = (x, i, tipo) => {
      let extra = '';
      if (tipo !== 'prevencao') {
        acumulado += x.credito;
        const nova = acumulado / det.credito;
        const bate = !marcou && nova >= needMes - 1e-9;
        if (bate) marcou = true;
        extra = `<td class="num"><b>${pct(nova)}</b>${bate ? ' <span class="tag nac">meta</span>' : ''}</td>`;
        if (tipo === 'cancelada') {
          acumSolo += x.credito;
          const solo = acumSolo / det.credito, bateS = !marcouSolo && solo >= needMes - 1e-9;
          if (bateS) marcouSolo = true;
          extra = `<td class="num"><span class="ac-seq"><b>${pct(nova)}</b>${bate ? ' <span class="tag nac">meta</span>' : ''}</span><span class="ac-solo"><b>${pct(solo)}</b>${bateS ? ' <span class="tag nac">meta</span>' : ''}</span></td>`;
          if (reat) { const cc = campCota(x); extra = `<td><span class="tag ${cc.cls}">${esc(cc.t)}</span></td>` + extra; }
        }
      }
      const sit = x.situacao && !/^NORMAL$|^CANCELADO$/i.test(x.situacao) ? ` <span class="tag">${esc(x.situacao.toLowerCase())}</span>` : '';
      const num = tipo === 'cancelada' ? `<span class="ac-seq">${i + 1}</span><span class="ac-solo">${i + 1 - atraso.length}</span>` : i + 1;
      return `<tr><td class="num">${num}</td><td class="nowrap">${esc(x.grupo)}/${esc(x.cota)}<small class="muted" style="display:block">${esc(x.produto.toLowerCase())}</small></td><td>${esc(x.consorciado)}${sit}</td>
        <td class="num">${x.parcelasPagas ?? '—'}</td>
        ${tipo === 'cancelada' ? `<td class="num">${dataBR(x.cancelamento)}</td>` : `${tipo === 'atraso' ? `<td class="num">${x.parcelasAtraso}</td>` : ''}<td class="num">${x.diasAtraso || '—'}</td>`}
        <td class="num">${brl(x.credito)}</td>${extra}</tr>`;
    };
    const cab = tipo => `<thead><tr><th class="num">#</th><th>Grupo/cota</th><th>Consorciado</th><th class="num">Parc. pagas</th>${tipo === 'cancelada' ? '<th class="num">Cancelada em</th>' : `${tipo === 'atraso' ? '<th class="num">Parc. em atraso</th>' : ''}<th class="num">Dias em atraso</th>`}<th class="num">Crédito</th>${tipo === 'cancelada' && reat ? '<th>Campanha</th>' : ''}${tipo !== 'prevencao' ? `<th class="num">Ret. acumulada</th>` : ''}</tr></thead>`;
    const credA = atraso.reduce((t, x) => t + x.credito, 0), credC = canceladas.reduce((t, x) => t + x.credito, 0);
    const elegC = reat ? canceladas.filter(x => (x.credito || 0) >= (reat.creditoMinimo || 0)) : [];
    const tabAtraso = atraso.map((x, i) => linha(x, i, 'atraso')).join('');
    const tabCanc = canceladas.map((x, i) => linha(x, atraso.length + i, 'cancelada')).join('');

    $('#fichaCorpo').innerHTML = `
      <div class="card rec-topo">
        <div class="rec-cab"><div><h3>Recuperação de retenção</h3><p class="muted small">Extrato de retenção de ${quando.toLocaleDateString('pt-BR')} · ${fmtN.format(det.cotasJanela)} cotas na janela · crédito total ${brl(det.credito)}</p></div>
          <label class="campo-linha no-print">Meta<select id="recAlvo">${cats.slice(1).map(k => `<option ${k.nome === cat.nome ? 'selected' : ''}>${esc(k.nome)}</option>`).join('')}</select></label></div>
        <p class="rec-meta">Meta: <b>${esc(cat.nome)}</b>, retenção média de ${pct(cat.retencao)} no ciclo e no ano.</p>
        <div class="scroll"><table class="tabela rec-resumo"><thead><tr><th></th><th class="num">Hoje</th><th class="num">Necessária</th><th class="num">Diferença</th><th class="num">A recuperar (crédito)</th></tr></thead><tbody>
          <tr><th>Retenção do mês (${nomeMes})</th><td class="num"><b>${pct(retAtual)}</b></td><td class="num">${needMes === null ? '—' : needMes > 1 ? '<span class="tag alerta">acima de 100%</span>' : `<b>${pctMin(Math.max(0, needMes))}</b>`}</td><td class="num">${needMes === null ? '—' : gap(needMes - retAtual)}</td><td class="num">${txtRec(recMes)}</td></tr>
          <tr><th>Média do ciclo${mp ? ` (com ${nomeMes} em ${pct(retAtual)})` : ''}</th><td class="num"><b>${pct(cicloCom)}</b><small class="muted" style="display:block">até ${M.MESES_CURTOS[u - 1].toLowerCase()}: ${pct(cicloHoje)}</small></td><td class="num">${pct(cat.retencao)}</td><td class="num">${gap(cat.retencao - cicloCom)}</td><td class="num">${cat.retencao - cicloCom > 1e-9 && recMes && recMes.valor ? '<small class="rec-cotas">o mesmo do mês</small>' : '<span class="muted">—</span>'}</td></tr>
          <tr><th>Média do ano${mp ? ` (com ${nomeMes} em ${pct(retAtual)})` : ''}</th><td class="num"><b>${pct(anoCom)}</b><small class="muted" style="display:block">até ${M.MESES_CURTOS[u - 1].toLowerCase()}: ${pct(anoHoje)}</small></td><td class="num">${pct(cat.retencao)}</td><td class="num">${gap(cat.retencao - anoCom)}${needAno !== null && needAno - retAtual > 1e-9 ? `<small class="muted" style="display:block">precisa de ${pctMin(needAno)} em ${nomeMes}</small>` : ''}</td><td class="num">${needAno !== null && needAno - retAtual > 1e-9 ? txtRec(recAno) : '<span class="muted">—</span>'}</td></tr>
        </tbody></table></div>
        ${needMes !== null && needMes <= 1 && creditoRecuperar > 0 ? `<p class="rec-alvo">Para chegar a <b>${pctMin(needMes)}</b> em ${nomeMes}, é preciso tirar do "pesando" <b>${brl(creditoRecuperar)}</b> em crédito${recMes && recMes.n ? `: recuperando as <b>${recMes.n}</b> primeiras cotas da lista abaixo (${recMes.nAtraso === recMes.n ? `${recMes.n} de ${atraso.length} em atraso` : `todas as ${atraso.length} em atraso e ${recMes.n - recMes.nAtraso} cancelada${recMes.n - recMes.nAtraso > 1 ? 's' : ''}`}), que somam ${brl(recMes.soma)}` : ', regularizando atrasos ou reativando canceladas'}.</p>` : needMes !== null && needMes > 1 ? '<p class="rec-alvo ruim">Mesmo recuperando todas as cotas, a meta de retenção do ciclo não é alcançável neste mês.</p>' : '<p class="rec-alvo bom">A retenção atual já atende a meta escolhida.</p>'}
        <p class="nota">Regra considerada: cota cancelada pesa; cota em atraso pesa a partir de 2 parcelas. Recuperar uma cota tira o crédito dela do "pesando".</p>
      </div>
      <div class="card rec-sec rec-sec-atraso"><h3>1. Cotas em atraso · ${atraso.length} (${brl(credA)})</h3>
        <p class="muted small">Da maior quantidade de parcelas em atraso para a menor. A última coluna mostra a retenção de ${nomeMes} se as cotas forem recuperadas até aquela linha.${atraso.length ? ` Recuperando todas, a retenção vai de <b>${pct(retAtual)}</b> para <b>${pct((det.retido + credA) / det.credito)}</b>.` : ''}</p>
        ${retc && atraso.length ? `<p class="rec-camp"><b>Campanha ${esc(retc.nome.replace(/\s*–.*$/, ''))}${retc.validade ? ` (até ${dataBR(retc.validade)})` : ''}:</b> ${esc(retc.beneficio)}. Vale para clientes não contemplados; fora: ${esc(retc.excecoes || 'Pontual, Pra Já e Simplificar')}.</p>` : ''}
        ${atraso.length ? `<div class="scroll"><table class="tabela rec">${cab('atraso')}<tbody>${tabAtraso}</tbody></table></div>` : '<p class="muted">Nenhuma cota em atraso pesando.</p>'}</div>
      <div class="card rec-sec rec-sec-cancelada"><h3>2. Cotas canceladas · ${canceladas.length} (${brl(credC)})</h3>
        <p class="muted small">Cancelamentos mais recentes primeiro. <span class="ac-seq">A coluna Ret. acumulada continua a soma depois das cotas em atraso.</span><span class="ac-solo">A coluna Ret. acumulada parte da retenção de hoje.</span>${canceladas.length ? ` Reativando todas, a retenção vai de <b>${pct(retAtual)}</b> para <b>${pct((det.retido + credC) / det.credito)}</b>.` : ''}</p>
        ${reat && canceladas.length ? `<p class="rec-camp"><b>Campanha ${esc(reat.nome.replace(/\s*–.*$/, ''))}${reat.validade ? ` (até ${dataBR(reat.validade)})` : ''}:</b> ${elegC.length} de ${canceladas.length} canceladas têm crédito a partir de ${brl(reat.creditoMinimo)} (${brl(elegC.reduce((t, x) => t + x.credito, 0))}): ${elegC.filter(x => (x.cancelamento || '') <= reat.corte).length} com ${esc((reat.antesCorte || '').toLowerCase())} e ${elegC.filter(x => (x.cancelamento || '') > reat.corte).length} com ${esc((reat.depoisCorte || '').toLowerCase())}. Confirme se a cota não é ${esc(reat.fora || 'Pontual, Pra Já ou Simplificar')} e se há vaga no grupo.</p>` : ''}
        ${canceladas.length ? `<div class="scroll"><table class="tabela rec">${cab('cancelada')}<tbody>${tabCanc}</tbody></table></div>` : '<p class="muted">Nenhuma cota cancelada na janela.</p>'}</div>
      ${prevencao.length ? `<div class="card rec-sec rec-sec-prevencao"><h3>3. Prevenção · ${prevencao.length} ${prevencao.length === 1 ? 'cota' : 'cotas'} com 1 parcela em atraso (${brl(prevencao.reduce((t, x) => t + x.credito, 0))})</h3><p class="muted small">Ainda não pesam, mas passam a pesar se chegarem a 2 parcelas.</p>
        <div class="scroll"><table class="tabela rec">${cab('prevencao')}<tbody>${prevencao.map((x, i) => linha(x, i, 'prevencao')).join('')}</tbody></table></div></div>` : ''}`;
    estado.recContagem = { atraso: atraso.length, cancelada: canceladas.length, prevencao: prevencao.length };
    document.querySelectorAll('#menuImp [data-imp]').forEach(b => { const k = b.dataset.imp; if (k !== 'tudo') { b.disabled = !estado.recContagem[k]; b.querySelector('i').textContent = estado.recContagem[k]; } });
    $('#recAlvo').addEventListener('change', e => renderRecuperacao(r, e.target.value));
    $('#fichaCorpo').scrollTop = 0;
  }

  function fecharFicha() {
    $('#ficha').hidden = true; $('#fichaFundo').hidden = true; document.body.style.overflow = ''; estado.fichaId = null; estado.listaAberta = null; estado.modoRecuperacao = false; estado.simProd = null; $('#fichaVoltar').hidden = true; $('#fichaRecuperacao').hidden = true; $('#fichaImprimir').hidden = true;
  }

  // Quanto falta no mês em andamento para uma categoria (ciclo ou ano), com a produção total e a retenção do mês informadas
  function faltaCategoria(r, escopo, nome, total, t) {
    const regras = estado.regras, u = ultimo();
    const s = M.simular(r, regras, u, escopo, nome);
    if (!s || s.encerrado) return null;
    if (s.inalcancavel) return { imp: true, retMin: s.retencaoNecessaria };
    const retMin = Math.max(0, M.retencaoMinima(r, u, escopo, regras.categorias[M.idxCategoria(regras, nome)].retencao));
    // Produção calculada com a retenção do mês informada ou, se ela ainda não basta, com a retenção mínima necessária
    const tEf = Math.max(t, retMin);
    const prodNec = tEf > 0 ? Math.ceil(s.qualyMensalNecessaria / tEf - 1e-9) : Infinity;
    const conv = escopo === 'anual' ? r.convA : (u < 6 ? r.conv1 : r.conv2);
    const trava = nome === 'Top Team' && (conv === null || conv === undefined || conv < regras.conversaoMinimaTopTeam);
    const falta = Math.max(0, prodNec - total), retOk = t >= retMin - 1e-9;
    return { falta, prodNec, retMin, retOk, tEf, trava, ok: falta <= 0 && retOk && !trava };
  }
  function juntarFaltas(l) {
    l = l.filter(Boolean);
    if (!l.length) return null;
    if (l.some(x => x.imp)) return { imp: true, retMin: Math.max(...l.map(x => x.retMin || 0)) };
    const falta = Math.max(...l.map(x => x.falta)), retMin = Math.max(...l.map(x => x.retMin)), trava = l.some(x => x.trava), retOk = l.every(x => x.retOk);
    return { falta, retMin, retOk, trava, tEf: Math.max(...l.map(x => x.tEf || 0)), ok: falta <= 0 && retOk && !trava };
  }
  function celulaFalta(f, t) {
    if (!f) return '<span class="muted">—</span>';
    if (f.imp) return `<span class="qf-nao">inalcançável</span><small>a retenção do mês precisaria de ${pctMin(f.retMin)}</small>`;
    if (f.ok) return '<span class="qf-ok">✔ garantido</span>';
    const p = f.falta > 0 ? `<b>faltam ${brl(f.falta)}</b>${!f.retOk && f.tEf ? ` <small>com a retenção em ${pctMin(f.tEf)}</small>` : ''}` : '<span class="qf-ok">✔ produção ok</span>';
    const rt = f.retOk ? `<small class="qf-ok">✔ retenção ok${f.retMin > 1e-4 ? ` (precisa ${pctMin(f.retMin)})` : ''}</small>` : `<small class="qf-nao">retenção do mês precisa chegar a ${pctMin(f.retMin)} (hoje ${pct(t)})</small>`;
    return `${p}${rt}${f.trava ? '<small class="qf-nao">conversão prestamista abaixo de 60%</small>' : ''}`;
  }
  function tabelaQuantoFalta(r, mp, total, t, simulado) {
    const regras = estado.regras, cats = regras.categorias, u = ultimo(), ciclo = u < 6 ? 1 : 2;
    const linhas = cats.slice(1).map(k => `<tr><th>${esc(k.nome)}</th><td>${celulaFalta(faltaCategoria(r, 'ciclo', k.nome, total, t), t)}</td><td>${celulaFalta(faltaCategoria(r, 'anual', k.nome, total, t), t)}</td></tr>`).join('');
    let carro = '';
    if (ciclo === 2) {
      const c = estado.calc.get(r.id) || M.calcular(r, regras, u), n1 = c.c1 ? c.c1.classe : '';
      const F = (e, nm) => faltaCategoria(r, e, nm, total, t);
      const nao = txt => `<span class="muted">${txt}</span>`;
      // Veículo Diamante com Diamante nos dois ciclos exige também R$ 13,2 mi de Qualy no ano
      let somaQ = 0; for (let m = 1; m <= u; m++) somaQ += M.qualyMes(r, m - 1) || 0;
      const qFalta = Math.max(0, regras.carroDiamanteProducaoAnual - somaQ), pAnual = t > 0 ? Math.ceil(qFalta / t - 1e-9) : Infinity;
      const anualQ = { falta: Math.max(0, pAnual - total), retMin: 0, retOk: true, trava: false };
      const ic = nm => M.idxCategoria(regras, nm), a1 = ic(n1), iD = ic('Diamante'), iP = ic('Platinum'), iT = ic('Top Team');
      const convOk = !(r.convA === null || r.convA === undefined || r.convA < regras.conversaoMinimaTopTeam);
      const reg = [
        ['Veículo Top Team', a1 >= iT ? (() => { const f = F('ciclo', 'Top Team'); return f && !f.imp ? Object.assign({}, f, { trava: f.trava || !convOk, ok: f.ok && convOk }) : f; })() : null, a1 >= iT ? '2º ciclo Top Team e conversão anual de 60%' : `não dá: o 1º ciclo foi ${esc(n1)} (precisa Top Team)`],
        ['Veículo Platinum', a1 >= iP ? F('ciclo', 'Platinum') : a1 === iD ? juntarFaltas([F('ciclo', 'Platinum'), F('anual', 'Platinum')]) : null, a1 >= iP ? '2º ciclo Platinum ou acima' : a1 === iD ? '2º ciclo e ano Platinum ou acima' : `não dá: o 1º ciclo foi ${esc(n1)} (precisa Diamante ou acima)`],
        ['Veículo Diamante', a1 >= iP ? F('ciclo', 'Diamante') : a1 === iD ? juntarFaltas([F('ciclo', 'Diamante'), anualQ]) : null, a1 >= iP ? '2º ciclo Diamante ou acima' : a1 === iD ? `2º ciclo Diamante ou acima e ${brl(regras.carroDiamanteProducaoAnual)} de Qualy no ano` : `não dá: o 1º ciclo foi ${esc(n1)} (precisa Diamante ou acima)`]
      ];
      carro = `<table class="tabela mini qf"><thead><tr><th>Veículo</th><th>O que precisa</th><th>Quanto falta em ${M.MESES[mp - 1].toLowerCase()}</th></tr></thead><tbody>${reg.map(([n, f, req]) => `<tr><th>${n}</th><td class="small">${req}</td><td>${f ? celulaFalta(f, t) : nao('—')}</td></tr>`).join('')}</tbody></table>
        <p class="muted small">Exclusividade Rodobens não entra na conta: verificar.</p>`;
    }
    return `<div class="qf-bloco"><h4>Quanto falta em ${M.MESES[mp - 1].toLowerCase()} para cada categoria</h4>
      <p class="muted small">Considerando a produção do mês de <b>${brl(total)}</b>${simulado ? ' (extrato + simulação)' : ' (extrato)'} e a retenção do mês de <b>${pct(t)}</b>. Valores em produção bruta.</p>
      <table class="tabela mini qf"><thead><tr><th>Categoria</th><th>${ciclo === 2 ? '2º' : '1º'} ciclo</th><th>Ano</th></tr></thead><tbody>${linhas}</tbody></table>${carro}</div>`;
  }

  function cardClasse(rot, per, extra) {
    if (!per) return `<div class="classe-card" style="--cor:var(--line)"><div class="rot">${rot}</div><div class="val muted">—</div><p class="nota">Ainda não iniciado.</p></div>`;
    const cats = estado.regras.categorias;
    return `<div class="classe-card" style="--cor:${cor(per.classe)}">
      <div class="rot">${rot}</div><div class="val">${esc(per.classe)}</div>
      <dl>
        <dt>Qualy média (ritmo atual)</dt><dd>${brl(per.mediaQualy)}</dd>
        <dt>Retenção média</dt><dd>${pct(per.mediaRetencao)}</dd>
        <dt>Nível por produção</dt><dd>${esc(cats[per.rankProducao].nome)}</dd>
        <dt>Nível por retenção</dt><dd>${esc(cats[per.rankRetencao].nome)}</dd>
        <dt>Média ÷ ${per.fim - per.inicio + 1} até agora</dt><dd>${brl(per.somaQualy / (per.fim - per.inicio + 1))}</dd>
        <dt>Meses apurados</dt><dd>${per.apurados} de ${per.fim - per.inicio + 1}</dd>
      </dl>${per.travaTopTeam ? '<p class="nota alerta">Atinge Top Team, mas a conversão prestamista está abaixo do mínimo: fica Platinum.</p>' : ''}${extra || ''}</div>`;
  }

  function renderFicha(r, simulado) {
    const regras = estado.regras, cats = regras.categorias, u = ultimo();
    const c = M.calcular(r, regras, u);
    const ciclo = c.cicloAtual, fimC = ciclo === 1 ? 6 : 12, rest = fimC - u;
    const mp = parcial(), feito = mp ? (r.prod[mp - 1] || 0) : 0;
    let h = '';

    // Classificações
    const extra1 = ciclo === 2 && c.indiceVigente >= 0
      ? `<p class="nota">Vigente importada: <b>${esc(r.vigente)}</b>${c.c1.classe !== r.vigente ? ` (pelos dados de jan–jun daria ${esc(c.c1.classe)})` : ''}.</p>` : '';
    const c1 = ciclo === 2 && c.indiceVigente >= 0 ? Object.assign({}, c.c1, { classe: r.vigente }) : c.c1;
    h += `<div class="classes">
      ${cardClasse('1º ciclo · jan–jun' + (ciclo === 1 ? ' (em andamento)' : ''), c1, extra1)}
      ${cardClasse('2º ciclo · jul–dez' + (ciclo === 2 && rest > 0 ? ' (em andamento)' : ''), c.c2)}
      ${cardClasse('Anual' + (u < 12 ? ' (em andamento)' : ''), c.anual, `<p class="nota">Conversão prestamista anual: <b>${pct(r.convA)}</b></p>`)}
    </div>`;

    // Mês em andamento (extratos diários do BI)
    if (mp) {
      const pn = proximoNivel(r, c), qParc = M.qualyMes(r, mp - 1);
      // Simulação da produção do mês (só nesta ficha, não é salva e não altera a base)
      const simP = estado.simProd && estado.simProd.id === r.id ? estado.simProd : null;
      let sim = null;
      if (simP) {
        const rs = clone(r); rs.prod[mp - 1] = (r.prod[mp - 1] || 0) + simP.adicional; if (simP.ret !== null && simP.ret !== undefined) rs.ret[mp - 1] = simP.ret;
        const base0 = M.calcular(r, estado.regras, mp), cs = M.calcular(rs, estado.regras, mp);
        sim = { valor: rs.prod[mp - 1], adicional: simP.adicional, ret: rs.ret[mp - 1], retSim: simP.ret !== null && simP.ret !== undefined, qParc: M.qualyMes(rs, mp - 1), falta: pn.s ? Math.max(0, pn.s.producaoBrutaNecessaria - rs.prod[mp - 1]) : null, antes: base0, depois: cs };
      }
      const semNum = x => String(x).replace(/<small[^]*?<\/small>/g, '').trim();
      const linhaSim = (rot, a, b) => { const m = semNum(a) !== semNum(b); return `<tr><th>${rot}</th><td>${a}</td><td class="${m ? 'mudou' : ''}">${b}${m ? ' <span class="tag int">muda</span>' : ''}</td></tr>`; };
      const fCiclo = x => esc((mp <= 6 ? x.c1 : x.c2) ? (mp <= 6 ? x.c1 : x.c2).classe : '—');
      const fViagem = x => !x.viagem || x.viagem.total === undefined ? '—' : `${x.viagem.total} pontos · ${esc(x.viagem.destino)}${x.viagem.destino !== 'Sem viagem' && !x.viagem.criterioVenda ? ' (falta critério de venda)' : ''}${x.viagem.diaExtra ? ' · +1 dia' : ''}`;
      const fNivel = (x, k) => { const per = mp <= 6 ? x.c1 : x.c2; if (!per || per[k] === undefined) return '—'; const v = k === 'rankProducao' ? `Qualy média ${brl(per.mediaQualy ?? per.media ?? 0)}` : `retenção média ${pct(per.mediaRetencao ?? per.retencaoMedia ?? 0)}`; return `${esc(estado.regras.categorias[per[k]].nome)} <small class="muted">(${v})</small>`; };
      const fCarro = x => !x.carro ? '—' : x.carro.elegivel ? `Veículo ${esc(x.carro.elegivel)}` : 'Não elegível';
      const fReg = x => x.regularidade ? `${x.regularidade.atingidos} de 6 meses · fator ${pct(x.regularidade.fator)}` : '—';
      const box = (t, v, sub) => `<div><span>${t}</span><b>${v}</b>${sub ? `<small class="muted" style="display:block">${sub}</small>` : ''}</div>`;
      h += `<div class="card"><h3>${M.MESES[mp - 1]} em andamento</h3>
        <p class="muted small">Produção acumulada no mês e retenção atual, pelo último extrato do BI. O mês entra na classificação quando fechar.</p>
        <div class="sim-res">
          <div class="aj-box"><span>Produção no mês (extrato)</span><b>${brl(feito)}</b>
            <button class="btn mini" type="button" data-ajuste="abrir">${sim ? 'Alterar simulação' : 'Simular produção'}</button></div>
          ${box('Retenção atual', pct(r.ret[mp - 1]))}
          ${box('Qualy parcial', brl(qParc))}
          ${pn.s ? box(`Para fechar o ciclo como ${esc(pn.alvo)}`, pn.falta ? `faltam ${brl(pn.falta)}` : 'meta do mês feita', `meta de ${brl(pn.s.producaoBrutaNecessaria)} brutos com ${pctMin(pn.s.retencaoNecessaria)} de retenção`) : box('Próximo nível', esc(pn.texto))}
        </div>
        ${sim ? `<div class="sim-mes">
          <div class="sim-mes-cab"><b>Simulação</b><span>não é salva e não altera a base · o extrato continua valendo</span><button class="btn mini" type="button" data-ajuste="limpar">Limpar simulação</button></div>
          <div class="sim-res">
            ${box('Produção simulada no mês', brl(sim.valor), `extrato ${brl(feito)} + ${brl(sim.adicional)} a somar`)}
            ${box('Qualy parcial simulado', brl(sim.qParc), sim.retSim ? `com retenção simulada de ${pct(sim.ret)}` : `com a retenção atual de ${pct(r.ret[mp - 1])}`)}
            ${pn.s ? box(`Para fechar o ciclo como ${esc(pn.alvo)}`, sim.falta ? `faltam ${brl(sim.falta)}` : sim.ret < pn.s.retencaoNecessaria - 1e-9 ? 'produção feita, falta retenção' : 'meta do mês feita', sim.falta || sim.ret >= pn.s.retencaoNecessaria - 1e-9 ? `meta de ${brl(pn.s.producaoBrutaNecessaria)} brutos com ${pctMin(pn.s.retencaoNecessaria)} de retenção` : `a retenção de ${M.MESES[mp - 1].toLowerCase()} precisa chegar a ${pctMin(pn.s.retencaoNecessaria)} (simulada: ${pct(sim.ret)})`) : ''}
          </div>
          <table class="tabela mini sim-comp"><thead><tr><th>Se ${M.MESES[mp - 1].toLowerCase()} fechasse…</th><th>pelo extrato (${brl(feito)} · ${pct(r.ret[mp - 1])})</th><th>com a simulação (${brl(sim.valor)} · ${pct(sim.ret)})</th></tr></thead><tbody>
            ${linhaSim(`${mp <= 6 ? '1º' : '2º'} ciclo`, fCiclo(sim.antes), fCiclo(sim.depois))}
            ${linhaSim('· nível por produção', fNivel(sim.antes, 'rankProducao'), fNivel(sim.depois, 'rankProducao'))}
            ${linhaSim('· nível por retenção', fNivel(sim.antes, 'rankRetencao'), fNivel(sim.depois, 'rankRetencao'))}
            ${linhaSim('Ano', esc(sim.antes.anual ? sim.antes.anual.classe : '—'), esc(sim.depois.anual ? sim.depois.anual.classe : '—'))}
            ${mp > 6 ? linhaSim('Viagem', fViagem(sim.antes), fViagem(sim.depois)) : ''}
            ${mp > 6 ? linhaSim('Veículo', fCarro(sim.antes), fCarro(sim.depois)) : ''}
            ${linhaSim('Regularidade', fReg(sim.antes), fReg(sim.depois))}
          </tbody></table>
          ${(() => { const per = mp <= 6 ? sim.depois.c1 : sim.depois.c2; if (!per) return ''; const cats = estado.regras.categorias, rp = per.rankProducao, rr = per.rankRetencao; if (rp === rr) return ''; const segura = rp < rr ? 'produção' : 'retenção', prox = cats[Math.min(rp, rr) + 1]; return `<p class="sim-segura">A categoria fica no menor dos dois níveis: <b>quem está segurando é a ${segura}</b>${prox ? ` (para ${esc(prox.nome)}, ${segura === 'retenção' ? `a retenção média do ciclo precisa chegar a ${pct(prox.retencao)}` : `a Qualy média do ciclo precisa chegar a ${brl(prox.producao)}`})` : ''}.${per.travaTopTeam ? ' Top Team travado pela conversão prestamista.' : ''}</p>`; })()}
          <p class="muted small">Considera ${M.MESES[mp - 1].toLowerCase()} fechado com esses valores. Veículo: a exclusividade Rodobens não entra na conta e precisa ser verificada.</p></div>` : ''}
        ${tabelaQuantoFalta(r, mp, sim ? sim.valor : feito, sim ? sim.ret : (r.ret[mp - 1] || 0), !!sim)}
        <form class="aj-form" id="ajForm" hidden>
          <label>Produção a somar ao extrato (bruta, vendas que ainda não apareceram)<input type="text" id="ajValor" inputmode="decimal" autocomplete="off" placeholder="R$ 0,00" value="${sim ? fmtV.format(sim.adicional) : ''}"></label>
          <p class="muted small" style="margin:0">O extrato de ${M.MESES[mp - 1].toLowerCase()} tem ${brl(feito)}. O valor digitado é somado a ele.</p>
          <label>Retenção do mês para simular (opcional)<input type="text" id="ajRet" inputmode="decimal" autocomplete="off" placeholder="${pct(r.ret[mp - 1])} (atual)" value="${sim && sim.retSim ? pct(sim.ret) : ''}"></label>
          <p class="muted small">Só para simulação: use para incluir vendas que ainda não estão no extrato do BI (D+1). O resultado aparece apenas aqui na ficha, não é salvo e não muda a base, o Gerencial nem a mensagem. Some ao fechar a ficha.</p>
          <div class="acoes-imp"><button class="btn primario" type="submit">Simular</button><button class="btn" type="button" data-ajuste="cancelar">Cancelar</button></div>
        </form></div>`;
    }

    // Evolução da classificação mês a mês
    const ev = evolucao(r);
    if (ev.meses.length) {
      h += `<div class="card"><h3>Evolução da classificação</h3>
        <p class="muted small">Classificação do ciclo no fechamento de cada mês, pelas médias acumuladas até aquele mês. Em julho começa o 2º ciclo.</p>
        <div class="evo-linha">${ev.meses.map((x, i) => { const ant = ev.meses[i - 1], mud = ant && ant.ciclo === x.ciclo && ant.indice !== x.indice; return `<div class="evo-cel${i === 6 ? ' ciclo2' : ''}" style="--cor:${cor(x.classe)}"><span>${M.MESES_CURTOS[x.mes - 1]}</span><b>${esc(x.classe)}</b>${mud ? `<em class="${x.indice > ant.indice ? 'sobe' : 'cai'}">${x.indice > ant.indice ? '▲ subiu' : '▼ caiu'}</em>` : ''}</div>`; }).join('')}</div>
        ${ev.mudancas.length ? `<ul class="checks">${ev.mudancas.map(m => `<li class="${m.sobe ? 'ok' : 'nao'}"><span>${M.MESES[m.mes - 1]}: ${m.sobe ? 'subiu' : 'caiu'} de <b>${esc(m.de)}</b> para <b>${esc(m.para)}</b></span></li>`).join('')}</ul>` : '<p class="muted small">Sem mudança de categoria dentro dos ciclos.</p>'}
      </div>`;
    }

    // Gráfico mensal
    const metaAtual = cats[c.atual.indice].producao, prox = cats[Math.min(c.atual.indice + 1, cats.length - 1)];
    h += `<div class="card"><h3>Produção Qualy por mês</h3>
      <div class="fig" id="figMensal"><svg></svg></div>
      <div class="legenda-fig"><span><i class="bar"></i>Produção Qualy (bruta × retenção)</span>
      ${metaAtual ? `<span style="color:${cor(c.atual.classe)}"><i></i>Meta ${esc(c.atual.classe)} ${brl(metaAtual)}</span>` : ''}
      ${prox.nome !== c.atual.classe ? `<span style="color:${cor(prox.nome)}"><i></i>Meta ${esc(prox.nome)} ${brl(prox.producao)}</span>` : ''}</div>
      <div class="scroll"><table class="tabela mensal"><thead><tr><th></th>${M.MESES_CURTOS.map((m, i) => `<th class="num">${m}${mp === i + 1 ? '*' : ''}</th>`).join('')}</tr></thead><tbody>
        <tr><th>Bruta</th>${r.prod.map((v, m) => `<td class="num ${m >= u && m !== mp - 1 ? 'futuro' : ''}">${v === null ? '—' : fmtV.format(v)}</td>`).join('')}</tr>
        <tr><th>Retenção</th>${r.ret.map((v, m) => `<td class="num ${m >= u && m !== mp - 1 ? 'futuro' : ''}">${pct(v)}</td>`).join('')}</tr>
        <tr><th>Qualy</th>${r.prod.map((_, m) => { const q = M.qualyMes(r, m); return `<td class="num ${m >= u && m !== mp - 1 ? 'futuro' : ''}">${q === null ? '—' : fmtV.format(q)}</td>`; }).join('')}</tr>
      </tbody></table></div>${mp ? `<p class="nota">* ${M.MESES[mp - 1]} parcial, até o último extrato do BI.</p>` : ''}</div>`;

    // Metas por categoria: o que fazer nos meses restantes e como ficam as médias do ciclo e do ano
    const nomeMes = rest === 1 ? M.MESES[u].toLowerCase() : null;
    const quando = nomeMes ? `em ${nomeMes}` : `por mês (${rest} meses)`;
    const linhaPlano = (cat, i, escopo) => {
      const s = M.simular(r, regras, u, escopo, cat.nome);
      const atual = i === c.atual.indice && escopo === 'ciclo';
      const cls = atual ? ' class="atual"' : '';
      if (!s || s.encerrado) return `<tr${cls}><td>${selo(cat.nome)}</td><td colspan="7" class="muted">ciclo encerrado</td></tr>`;
      const minCiclo = M.retencaoMinima(r, u, 'ciclo', cat.retencao), minAno = M.retencaoMinima(r, u, 'anual', cat.retencao);
      const minRet = escopo === 'anual' ? minAno : minCiclo;
      if (s.inalcancavel) return `<tr${cls}><td>${selo(cat.nome)}</td><td colspan="7"><span class="tag alerta">Retenção inalcançável</span> <span class="muted small">precisaria de ${pctMin(minRet)} ${quando}</span></td></tr>`;
      // Meta de produção já garantida: o que importa é a retenção mínima do mês para não perder a média
      const retPlano = s.jaAtingida ? Math.max(0, minRet) : s.retencaoNecessaria;
      const prodPlano = s.jaAtingida ? (mp ? feito : 0) : s.producaoBrutaNecessaria;
      const pj = M.projetar(r, regras, u, prodPlano, retPlano);
      const falta = Math.max(0, s.producaoBrutaNecessaria - feito);
      const notaMin = !s.jaAtingida && minRet !== null && minRet < s.retencaoNecessaria - 1e-9 ? `<small class="muted" style="display:block">mín. ${pctMin(Math.max(0, minRet))} para a média</small>` : '';
      const attrs = `${cls} data-plano-prod="${prodPlano}" data-plano-ret="${retPlano}" title="Clique para levar este plano ao simulador"`;
      return `<tr${attrs}><td>${selo(cat.nome)}</td>
        <td class="num">${s.jaAtingida ? '<span class="tag nac">Já atingida</span>' : `<b>${brl(s.producaoBrutaNecessaria)}</b>`}</td>
        ${mp ? `<td class="num">${s.jaAtingida ? '' : (falta ? brl(falta) : '<span class="tag nac">Feita</span>')}</td>` : ''}
        <td class="num">${s.jaAtingida ? `mín. <b>${pctMin(retPlano)}</b>` : `<b>${pctMin(s.retencaoNecessaria)}</b>`}${notaMin}</td>
        <td class="num">${pct(pj.c2 ? pj.c2.mediaRetencao : pj.c1.mediaRetencao)}</td>
        <td class="num">${pct(pj.anual.mediaRetencao)}</td>
        <td>${selo((pj.c2 || pj.c1).classe)}</td>
        <td>${selo(pj.anual.classe)}</td></tr>`;
    };
    const tabelaPlano = (escopo, titulo, texto) => `<div class="card"><h3>${titulo}</h3><p class="muted small">${texto}</p>
      <div class="scroll"><table class="tabela metas"><thead><tr><th>Meta</th><th class="num">Bruta ${quando}</th>${mp ? `<th class="num">Falta em ${M.MESES_CURTOS[mp - 1].toLowerCase()}</th>` : ''}<th class="num">Retenção ${quando}</th><th class="num">Ret. média ciclo</th><th class="num">Ret. média ano</th><th>Ciclo fecha</th><th>Ano fecha</th></tr></thead>
      <tbody>${cats.slice(1).map((cat, i) => linhaPlano(cat, i + 1, escopo)).join('')}</tbody></table></div></div>`;
    if (rest > 0) {
      h += tabelaPlano('ciclo', `Para fechar o ${ciclo === 2 ? '2º ciclo' : '1º ciclo'} em cada categoria`,
        `O que o parceiro precisa fazer ${quando}: produção <b>bruta</b> e retenção do mês. As colunas seguintes mostram como ficam as médias de retenção do ciclo e do ano e em que categoria cada um fecha, se ele cumprir o plano. Top Team exige também conversão prestamista de ${pct(regras.conversaoMinimaTopTeam, 0)}.`);
      if (ciclo === 2) h += tabelaPlano('anual', 'Para fechar o ano em cada categoria', `Mesmo cálculo olhando a média anual (janeiro a dezembro). Útil para a regra do veículo, que pede a categoria também no ano.`);
    } else {
      h += `<div class="card"><h3>Metas</h3><p class="muted small">Ciclo encerrado: não há meses restantes para simular.</p></div>`;
    }

    // Simulador "e se"
    if (rest > 0) {
      const meses = []; for (let m = u + 1; m <= fimC; m++) meses.push(m);
      const retPadrao = c.atual.mediaRetencao;
      const retTxt = v => v === null || v === undefined ? '' : (v * 100).toFixed(2).replace('.', ',') + '%';
      h += `<div class="card" id="simCard"><h3>Simular os meses restantes</h3>
        <p class="muted small">Informe a produção bruta e a retenção previstas para o mês inteiro, ou clique numa linha das tabelas de metas para trazer o plano. ${mp ? `${M.MESES[mp - 1]} já vem com o produzido até agora e a retenção atual do BI.` : 'A retenção começa com a média atual do ciclo.'}</p>
        <div class="sim-inputs">${meses.map(m => `<div class="sim-linha"><b>${M.MESES[m - 1]}</b>
          <input type="text" inputmode="decimal" data-sim-prod="${m}" placeholder="Produção bruta (R$)" aria-label="Produção bruta de ${M.MESES[m - 1]}" value="${simulado ? (simulado.prod[m - 1] !== null ? fmtV.format(simulado.prod[m - 1]) : '') : (m === mp && r.prod[m - 1] !== null ? fmtV.format(r.prod[m - 1]) : '')}">
          <input type="text" inputmode="decimal" data-sim-ret="${m}" aria-label="Retenção de ${M.MESES[m - 1]} (%)" value="${retTxt(simulado ? simulado.ret[m - 1] : (m === mp && r.ret[m - 1] !== null ? r.ret[m - 1] : retPadrao))}"></div>`).join('')}</div>
        <div class="acoes-imp"><button class="btn primario" type="button" id="btnSimular">Simular</button><button class="btn" type="button" id="btnSimLimpar">Limpar</button></div>
        <div id="simResultado"></div></div>`;
    }

    // Regularidade, viagem e veículo
    const reg = c.regularidade;
    const blocoReg = reg ? `<div class="card"><h3>Regularidade · ${nomeCiclo(ciclo)}</h3>
        <p class="muted small">Mês conta quando a Produção Qualy chega a ${pct(regras.regularidadePercentualMeta, 0)} da meta da categoria vigente (${esc(r.vigente)}): ${brl(reg.meta)}.</p>
        <div class="grande">${pct(reg.fator, 0)}</div><p class="muted small" style="margin:0">${reg.atingidos} ${reg.atingidos === 1 ? 'mês atingido' : 'meses atingidos'}${reg.restantes ? ` · pode chegar a ${pct(reg.fatorMaximo, 0)} se atingir nos meses restantes` : ''}</p>
        <div class="reg-meses">${reg.meses.map(m => `<div class="${m.apurado ? (m.atingiu ? 'sim' : 'nao') : ''}"><b>${M.MESES_CURTOS[m.mes - 1]}</b>${m.apurado ? (m.atingiu ? 'atingiu' : 'não') : 'a apurar'}</div>`).join('')}</div></div>`
      : `<div class="card"><h3>Regularidade</h3><p class="muted small">Sem categoria vigente com meta (Qualifying ou não informada), não há fator de regularidade a calcular.</p></div>`;

    const v = c.viagem;
    const blocoViagem = v.total !== undefined ? `<div class="card"><h3>Viagem de congraçamento</h3>
        <div class="grande">${esc(v.destino)}</div><p class="muted small" style="margin:0">${v.pontos1} ponto(s) no 1º ciclo (${esc(v.classe1)}) + ${v.pontos2} no 2º ciclo (${esc(v.classe2)}) = <b>${v.total}</b>. Nacional a partir de ${regras.viagemNacional}, internacional a partir de ${regras.viagemInternacional}.</p>
        <ul class="checks">
          <li class="${v.total >= regras.viagemInternacional ? 'ok' : ''}">Para internacional: ${v.paraInternacional ? `ser <b>${esc(v.paraInternacional)}</b> ou acima no 2º ciclo` : 'não alcançável com o 1º ciclo atual'}</li>
          <li class="${v.total >= regras.viagemNacional ? 'ok' : ''}">Para nacional: ${v.paraNacional ? `ser <b>${esc(v.paraNacional)}</b> ou acima no 2º ciclo` : 'não alcançável com o 1º ciclo atual'}</li>
          <li class="${v.criterioVenda ? 'ok' : 'nao'}">Ao menos 1 venda em cada semestre ou vendas em 4 meses do ano (${v.mesesVendaAno} ${v.mesesVendaAno === 1 ? 'mês' : 'meses'} com venda)</li>
          <li>Ativo no programa há 12 meses consecutivos (verificar)</li>
          ${v.diaExtra ? '<li class="ok">Top Team nos dois ciclos: 1 dia a mais na viagem internacional</li>' : ''}
        </ul></div>`
      : `<div class="card"><h3>Viagem de congraçamento</h3><p class="muted small">Calculada quando o 2º ciclo estiver em andamento (soma dos pontos dos dois ciclos).</p></div>`;

    const k = c.carro;
    const blocoCarro = k ? `<div class="card"><h3>Veículo personalizado</h3>
        <div class="grande">${k.elegivel ? esc(k.elegivel) : 'Não elegível'}</div><p class="muted small" style="margin:0">No ritmo atual. Em todos os casos é obrigatório ser exclusivo Rodobens.</p>
        <ul class="checks">
          <li class="${k.diamante.ok ? 'ok' : 'nao'}">Diamante: Diamante nos dois ciclos (${k.diamante.ciclos ? 'sim' : 'não'}) e Produção Qualy no ano de ${brl(k.diamante.minimo)} (${brl(k.diamante.somaAnual)} até agora), ou Platinum no 1º ciclo e Diamante no 2º${k.diamante.platinumDiamante ? ' (sim)' : ''}</li>
          <li class="${k.platinum.ok ? 'ok' : 'nao'}">Platinum: Platinum nos dois ciclos, ou Diamante no 1º ciclo e Platinum no 2º, sendo Platinum no ano</li>
          <li class="${k.topTeam.ok ? 'ok' : 'nao'}">Top Team: Top Team nos dois ciclos e conversão prestamista anual de ${pct(regras.conversaoMinimaTopTeam, 0)} (atual ${pct(k.topTeam.conversao)})</li>
          <li>Exclusividade Rodobens (verificar)</li>
        </ul></div>`
      : `<div class="card"><h3>Veículo personalizado</h3><p class="muted small">Avaliado com os dois ciclos do ano.</p></div>`;

    h += `<div class="duas">${blocoReg}${blocoViagem}</div>${blocoCarro}`;
    $('#fichaCorpo').innerHTML = h;
    desenharMensal(r, c, u);
    if (simulado) mostrarSimulacao(r, simulado);
  }

  let roMensal = null;
  function desenharMensal(r, c, u) {
    const box = $('#figMensal'); if (!box) return;
    const svg = box.querySelector('svg');
    const cats = estado.regras.categorias;
    const metas = [cats[c.atual.indice], cats[Math.min(c.atual.indice + 1, cats.length - 1)]].filter((x, i, a) => x.producao > 0 && a.indexOf(x) === i);
    const qs = r.prod.map((_, m) => M.qualyMes(r, m) || 0);
    const mpD = parcial();
    const draw = () => {
      const W = box.clientWidth, H = box.clientHeight; if (!W) return;
      const pl = W < 520 ? 44 : 64, pb = 24, pt = 10;
      const max = Math.max(1, ...qs, ...metas.map(m => m.producao)) * 1.08;
      const y = v => pt + (H - pt - pb) * (1 - v / max);
      const bw = (W - pl) / 12;
      const fmtC = v => v >= 1e6 ? (v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi' : v >= 1e3 ? Math.round(v / 1e3) + ' mil' : String(Math.round(v));
      let s = '';
      for (let i = 0; i <= 4; i++) { const v = max / 1.08 * i / 4, yy = y(v); s += `<line x1="${pl}" x2="${W}" y1="${yy}" y2="${yy}" stroke="var(--line)"/><text x="${pl - 8}" y="${yy + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${fmtC(v)}</text>`; }
      qs.forEach((q, m) => {
        const x = pl + m * bw + bw * 0.18, w = bw * 0.64, yy = y(q);
        const fut = m >= u && m !== mpD - 1;
        if (m === mpD - 1) { s += `<rect x="${x}" y="${yy}" width="${w}" height="${Math.max(0, y(0) - yy)}" rx="3" fill="var(--green-2)" opacity=".3" stroke="var(--green-2)" stroke-dasharray="4 3"><title>${M.MESES[m]} (parcial): ${brl(q)}</title></rect>`; }
        else s += fut ? `<rect x="${x}" y="${y(0) - 2}" width="${w}" height="2" fill="var(--line)"/>` : `<rect x="${x}" y="${yy}" width="${w}" height="${Math.max(0, y(0) - yy)}" rx="3" fill="var(--green-2)" opacity="${m < 6 ? 0.55 : 1}"><title>${M.MESES[m]}: ${brl(q)}</title></rect>`;
        s += `<text x="${x + w / 2}" y="${H - 6}" text-anchor="middle" font-size="11" fill="var(--muted)">${W < 420 ? M.MESES_CURTOS[m][0] : M.MESES_CURTOS[m]}</text>`;
      });
      metas.forEach(mt => { const yy = y(mt.producao); s += `<line x1="${pl}" x2="${W}" y1="${yy}" y2="${yy}" stroke="${cor(mt.nome)}" stroke-width="2" stroke-dasharray="6 4"/>`; });
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.innerHTML = s;
    };
    if (roMensal) roMensal.disconnect();
    roMensal = new ResizeObserver(draw); roMensal.observe(box);
  }

  function lerSimulacao(r) {
    const sim = clone(r);
    document.querySelectorAll('[data-sim-prod]').forEach(inp => { const m = +inp.dataset.simProd; sim.prod[m - 1] = I.numero(inp.value); });
    document.querySelectorAll('[data-sim-ret]').forEach(inp => {
      const m = +inp.dataset.simRet; let v = I.numero(inp.value);
      if (v !== null && v > 1.5) v = v / 100;
      sim.ret[m - 1] = v;
      if (sim.prod[m - 1] === null) sim.ret[m - 1] = null;
    });
    return sim;
  }

  function mostrarSimulacao(r, sim) {
    const u = ultimo(), fimC = u <= 6 ? 6 : 12;
    const algum = sim.prod.some((v, m) => m >= u && m < fimC && v !== null);
    const alvo = $('#simResultado'); if (!alvo) return;
    if (!algum) { alvo.innerHTML = '<p class="nota">Preencha a produção de ao menos um mês.</p>'; return; }
    const cs = M.calcular(sim, estado.regras, fimC);
    const atual = estado.calc.get(r.id) || M.calcular(r, estado.regras, u);
    const per = cs.cicloAtual === 2 ? cs.c2 : cs.c1;
    const it = (t, v) => `<div><span>${t}</span><b>${v}</b></div>`;
    alvo.innerHTML = `<div class="sim-res">
      ${it('Ciclo fecharia em', selo(per.classe) + (per.indice !== atual.atual.indice ? (per.indice > atual.atual.indice ? ' <span class="seta sobe">▲</span>' : ' <span class="seta cai">▼</span>') : ''))}
      ${it('Qualy média do ciclo', brl(per.mediaQualy))}
      ${it('Retenção média do ciclo', pct(per.mediaRetencao))}
      ${fimC === 12 ? it('Ano fecharia em', selo(cs.anual.classe)) + it('Retenção média do ano', pct(cs.anual.mediaRetencao)) + it('Qualy média do ano', brl(cs.anual.mediaQualy)) : ''}
      ${cs.viagem.destino ? it('Viagem', esc(cs.viagem.destino) + ` (${cs.viagem.total} pts)`) : ''}
      ${cs.carro ? it('Veículo', cs.carro.elegivel ? esc(cs.carro.elegivel) : 'Não elegível') : ''}
      ${cs.regularidade ? it('Regularidade', pct(cs.regularidade.fator, 0)) : ''}
    </div>${per.travaTopTeam ? '<p class="nota alerta">Top Team travado pela conversão prestamista: fica Platinum.</p>' : ''}`;
  }

  /* ---------- Exportação ---------- */
  function linhaExport(r) {
    const c = estado.calc.get(r.id), p = proximoNivel(r, c);
    return {
      'Código': r.id, 'Comissionado': r.nome, 'Cód. PV': r.pvCod, 'Ponto de venda': r.pvNome, 'Bandeira': r.bandeira, 'GN': r.gn, 'RC': r.rc, 'Canal': r.canal,
      'Vigente': r.vigente, 'Ciclo atual': c.atual.classe, 'Movimento': ({ sobe: 'Sobe', cai: 'Cai', mantem: 'Mantém' })[movimento(c)] || '',
      'Qualy média ciclo': c.atual.mediaQualy === null ? '' : c.atual.mediaQualy, 'Retenção média ciclo': c.atual.mediaRetencao,
      'Anual': c.anual.classe, 'Qualy média anual': c.anual.mediaQualy === null ? '' : c.anual.mediaQualy, 'Retenção média anual': c.anual.mediaRetencao,
      'Próximo nível': p.alvo || '', 'Produção bruta/mês necessária': p.s ? p.s.producaoBrutaNecessaria : p.texto, 'Retenção necessária': p.s ? p.s.retencaoNecessaria : '',
      ...(parcial() ? { ['Produção ' + M.MESES_CURTOS[parcial() - 1] + ' (parcial)']: r.prod[parcial() - 1] ?? '', ['Retenção ' + M.MESES_CURTOS[parcial() - 1] + ' (atual)']: r.ret[parcial() - 1] ?? '', 'Falta no mês p/ próximo nível': p.falta ?? '' } : {}),
      'Regularidade': c.regularidade ? c.regularidade.fator : '', 'Pontos viagem': c.viagem.total ?? '', 'Viagem': c.viagem.destino || '', 'Veículo': c.carro ? (c.carro.elegivel || 'Não elegível') : ''
    };
  }

  function exportar(agrupar) {
    if (!window.XLSX) { alertaMsg('A biblioteca de planilhas não carregou. Verifique a conexão e recarregue a página.'); return; }
    const lista = estado.filtrados;
    if (!lista.length) return;
    const wb = XLSX.utils.book_new();
    const fmtPct = ws => { const rg = XLSX.utils.decode_range(ws['!ref']); const cab = []; for (let C = rg.s.c; C <= rg.e.c; C++) cab.push((ws[XLSX.utils.encode_cell({ r: 0, c: C })] || {}).v); cab.forEach((h, C) => { if (/Qualy média|Produção|Falta/.test(h)) for (let R = 1; R <= rg.e.r; R++) { const cell = ws[XLSX.utils.encode_cell({ r: R, c: C })]; if (cell && typeof cell.v === 'number') cell.z = '#,##0.00'; } if (/Retenção|Regularidade/.test(h)) for (let R = 1; R <= rg.e.r; R++) { const cell = ws[XLSX.utils.encode_cell({ r: R, c: C })]; if (cell && typeof cell.v === 'number') cell.z = '0.00%'; } }); ws['!cols'] = cab.map(h => ({ wch: Math.max(10, Math.min(40, String(h).length + 2)) })); return ws; };
    if (!agrupar) XLSX.utils.book_append_sheet(wb, fmtPct(XLSX.utils.json_to_sheet(lista.map(linhaExport))), 'Comissionados');
    else {
      const grupos = new Map();
      for (const r of lista) { const k = r[agrupar] || '(sem ' + (agrupar === 'gn' ? 'GN' : 'canal') + ')'; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(r); }
      const usados = new Set();
      for (const [k, rs] of grupos) {
        let nome = String(k).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || 'Grupo';
        let n = 2; while (usados.has(nome)) nome = nome.slice(0, 28) + ' ' + n++;
        usados.add(nome);
        XLSX.utils.book_append_sheet(wb, fmtPct(XLSX.utils.json_to_sheet(rs.map(linhaExport))), nome);
      }
    }
    const sufixo = agrupar === 'gn' ? '-por-GN' : agrupar === 'canal' ? '-por-Canal' : '';
    XLSX.writeFile(wb, `Qualy-${estado.regras.ano}-${M.MESES_CURTOS[ultimo() - 1]}${sufixo}.xlsx`);
  }

  function baixarModelo() {
    if (!window.XLSX) { alertaMsg('A biblioteca de planilhas não carregou. Verifique a conexão e recarregue a página.'); return; }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([I.COLUNAS_MODELO]), 'Importacao');
    const instr = [
      ['Coluna', 'Como preencher'],
      ['CD_Comissionado', 'Código do comissionado (obrigatório, uma linha por comissionado)'],
      ['Classificacao_Vigente', 'Qualifying, Bronze, Prata, Ouro, Diamante, Platinum ou Top Team'],
      ['Producao_01 a Producao_12', 'Produção bruta do mês em R$ (deixe vazio os meses ainda não apurados)'],
      ['Retencao_01 a Retencao_12', 'Índice de retenção do mês (0,79 ou 79%)'],
      ['Conversao_Prestamista_*', 'Conversão de cobertura prestamista (0,60 ou 60%)']
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(instr), 'Instrucoes');
    XLSX.writeFile(wb, 'Modelo-importacao-Qualy.xlsx');
  }

  /* ---------- Importação ---------- */
  const msg = (el, t, tipo) => { el.textContent = t; el.className = 'msg ' + (tipo || ''); };
  const alertaMsg = t => msg($('#impMsg'), t, 'erro');

  async function lerAbas(arq) {
    const buf = await arq.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array', cellDates: false });
    const abas = {};
    for (const n of wb.SheetNames) abas[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: true });
    return abas;
  }

  async function lerArquivos(lista) {
    const arquivos = Array.from(lista || []);
    if (!arquivos.length) return;
    $('#impDiff').hidden = true;
    msg($('#impMsg'), arquivos.length > 1 ? `Lendo ${arquivos.length} planilhas…` : 'Lendo planilha…');
    if (!window.XLSX) { alertaMsg('A biblioteca de planilhas não carregou. Verifique a conexão e recarregue a página.'); return; }
    const bi = { producao: null, retencao: null, arquivos: [] };
    let base = null, falhas = [];
    for (const arq of arquivos) {
      try {
        const abas = await lerAbas(arq);
        const x = I.interpretarBI(abas);
        if (x) { bi[x.tipo] = x; x.arquivo = arq.name; bi.arquivos.push(arq.name); continue; }
        const res = I.interpretar(abas);
        if (res.erro) falhas.push(arq.name); else if (!base) { res.arquivo = arq.name; base = res; }
      } catch (e) { falhas.push(arq.name); }
    }
    if (bi.producao || bi.retencao) { estado.pendente = Object.assign({ tipo: 'bi' }, bi); mostrarPreviaBI(estado.pendente); }
    else if (base) { estado.pendente = base; mostrarPrevia(base); }
    else { $('#previa').hidden = true; alertaMsg('Não reconheci o arquivo. Envie os extratos de Produção/Retenção do BI, a planilha do simulador (aba Tabela Resumo) ou o modelo de importação.'); return; }
    msg($('#impMsg'), falhas.length ? `Ignorado(s), formato não reconhecido: ${falhas.join(', ')}` : '', falhas.length ? 'erro' : '');
  }

  // Aplica os extratos do BI sobre uma cópia da base e devolve o resultado com as diferenças
  function aplicarBI(pend, gnFiltro, mes) {
    const ano = estado.regras.ano;
    const regs = clone(estado.base.registros);
    const porId = new Map(regs.map(r => [r.id, r]));
    const cad = new Map();
    for (const x of [pend.retencao, pend.producao]) if (x) for (const [id, c] of x.cadastro) cad.set(id, Object.assign({}, cad.get(id), c));
    const dentro = c => !gnFiltro || (c && c.gn === gnFiltro);
    const gnsArquivo = new Set(Array.from(cad.values()).map(c => c.gn).filter(Boolean));
    const novos = [];
    for (const [id, c] of cad) {
      if (!dentro(c)) continue;
      if (!porId.has(id)) {
        const r = Object.assign({ pvCod: '', pvNome: '', bandeira: '', rc: '', area: '', canal: '', vigente: '' }, c, { prod: Array(12).fill(null), ret: Array(12).fill(null), conv1: null, conv2: null, convA: null });
        regs.push(r); porId.set(id, r); novos.push(id);
      } else {
        const r = porId.get(id);
        for (const k of ['nome', 'pvCod', 'pvNome', 'bandeira', 'rc', 'area', 'canal']) if (!r[k] && c[k]) r[k] = c[k];
      }
    }
    // Comissionados da base cobertos pelos extratos: mesmo GN do arquivo (e do filtro escolhido)
    const coberto = r => gnsArquivo.has(r.gn) && (!gnFiltro || r.gn === gnFiltro);
    const antes = new Map(), mudancas = [];
    for (const r of regs) if (coberto(r)) antes.set(r.id, { p: r.prod[mes - 1], t: r.ret[mes - 1] });
    if (pend.producao) {
      for (const r of regs) {
        if (!coberto(r)) continue;
        r.prod[mes - 1] = pend.producao.soma.get(r.id + '|' + ano + '|' + mes) || 0;
        delete r.ajuste; // o extrato é sempre a fonte da produção
        if (!Array.isArray(r.qtd)) r.qtd = Array(12).fill(null);
        r.qtd[mes - 1] = pend.producao.qtd.get(r.id + '|' + ano + '|' + mes) || 0;
        const uv = pend.producao.ultimaVenda.get(r.id);
        if (uv && (!r.ultimaVenda || uv > r.ultimaVenda)) r.ultimaVenda = uv;
        // Meses fechados: só preenche o que estiver vazio (nunca altera um valor já existente)
        for (let m = 1; m < mes; m++) {
          const k = r.id + '|' + ano + '|' + m;
          if (!pend.producao.soma.has(k)) continue;
          if (r.prod[m - 1] === null) { r.prod[m - 1] = pend.producao.soma.get(k); r.qtd[m - 1] = pend.producao.qtd.get(k) || 0; }
          else if (r.qtd[m - 1] === null) r.qtd[m - 1] = pend.producao.qtd.get(k) || 0;
        }
      }
    }
    if (pend.retencao) {
      for (const r of regs) {
        if (!coberto(r)) continue;
        const ix = pend.retencao.indice.get(r.id);
        r.ret[mes - 1] = ix === undefined ? 1 : ix;
        const a = pend.retencao.acum.get(r.id);
        r.retDet = { mes, credito: a ? a.credito : 0, retido: a ? a.retido : 0, cotasJanela: a ? a.cotas : 0, cotas: pend.retencao.cotas.get(r.id) || [], em: new Date().toISOString() };
      }
    }
    for (const r of regs) {
      const a = antes.get(r.id); if (!a) continue;
      const p = r.prod[mes - 1], t = r.ret[mes - 1];
      if (a.p !== p || (a.t !== t && !(a.t !== null && t !== null && Math.abs(a.t - t) < 1e-9))) mudancas.push({ id: r.id, nome: r.nome, pAntes: a.p, p, tAntes: a.t, t, novo: novos.includes(r.id) });
    }
    mudancas.sort((x, y) => ((y.p || 0) - (y.pAntes || 0)) - ((x.p || 0) - (x.pAntes || 0)));
    return { regs, novos, mudancas, cobertos: antes.size };
  }

  function mostrarPreviaBI(pend) {
    const ano = estado.regras.ano;
    const mesesProd = pend.producao ? pend.producao.meses : [];
    const mesSug = pend.producao && pend.producao.anos.includes(ano) && mesesProd.length ? Math.max(...mesesProd) : (new Date().getFullYear() === ano ? new Date().getMonth() + 1 : (estado.base.mesParcial || 12));
    const cad = new Map();
    for (const x of [pend.retencao, pend.producao]) if (x) for (const [id, c] of x.cadastro) cad.set(id, c);
    const gns = Array.from(new Set(Array.from(cad.values()).map(c => c.gn).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    $('#impGn').innerHTML = '<option value="">Todos os GNs do extrato</option>' + gns.map(g => `<option>${esc(g)}</option>`).join('');
    $('#impGn').value = gns.includes(estado.prefs.gn) ? estado.prefs.gn : (gns.length === 1 ? gns[0] : '');
    $('#impMes').innerHTML = M.MESES.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
    $('#impMes').value = String(mesSug);
    $('#impModo').hidden = true; $('#impUltimoLinha').hidden = true; $('#impMesLinha').hidden = false;
    $('#previaTitulo').textContent = `Extratos do BI · ${pend.arquivos.join(' + ')}`;
    const fatos = [
      ['Produção', pend.producao ? `${fmtN.format(pend.producao.linhas)} cotas` : 'não enviado'],
      ['Retenção', pend.retencao ? `${fmtN.format(pend.retencao.linhas)} cotas na janela` : 'não enviado'],
      ['Comissionados no extrato', fmtN.format(cad.size)]
    ];
    if (pend.producao) fatos.push(['Mês pela data de pagamento', pend.producao.meses.map(m => M.MESES_CURTOS[m - 1]).join(', ')]);
    $('#previaFatos').innerHTML = fatos.map(([t, v]) => `<div><dt>${t}</dt><dd>${esc(v)}</dd></div>`).join('');
    const avisos = [];
    const comHistorico = estado.base.registros.filter(r => r.prod.some((v, i) => v !== null && i < 11)).length;
    if (!comHistorico) avisos.push('A base está sem histórico (janeiro a novembro). Sem ele, todos aparecem como Qualifying. Importe antes a base completa (planilha do simulador ou modelo) e depois os extratos.');
    if (!pend.producao) avisos.push('Só a retenção foi enviada: a produção do mês fica como está.');
    if (!pend.retencao) avisos.push('Só a produção foi enviada: a retenção do mês fica como está.');
    if (pend.producao && pend.producao.criterio !== 'pagamento') avisos.push('O extrato de produção não tem a coluna DATA PAGAMENTO: o mês foi definido pela data de contabilização.');
    if (pend.producao) {
      const mesSel = +$('#impMes').value || mesSug;
      let fora = 0, foraQ = 0;
      for (const [k, v] of pend.producao.soma) { const [, a, m] = k.split('|'); if (+a !== ano || +m !== mesSel) { fora += v; foraQ += pend.producao.qtd.get(k) || 0; } }
      if (foraQ) avisos.push(`${foraQ} cota(s) do extrato (${brl(fora)}) foram pagas em outro mês e não entram em ${M.MESES[mesSel - 1].toLowerCase()}: os meses fechados não são alterados.`);
    }
    if (pend.producao && pend.producao.semData) avisos.push(`${pend.producao.semData} linha(s) de produção sem data de contabilização foram ignoradas.`);
    if (pend.producao && !pend.producao.anos.includes(ano)) avisos.push(`A produção não tem lançamentos de ${ano}, ano configurado em Regras.`);
    $('#previaAvisos').innerHTML = avisos.length ? `<div class="avisos"><ul>${avisos.map(a => `<li>${esc(a)}</li>`).join('')}</ul></div>` : '';
    const atualizarTabela = () => {
      const r = aplicarBI(pend, $('#impGn').value, +$('#impMes').value);
      const m = +$('#impMes').value;
      $('#previaTabela').innerHTML = `<caption class="muted small" style="text-align:left;padding-bottom:6px">${r.cobertos} comissionados atualizados em ${M.MESES[m - 1].toLowerCase()}${r.novos.length ? ` · ${r.novos.length} novo(s) na base` : ''} · ${r.mudancas.length} com alteração</caption>
        <thead><tr><th>Comissionado</th><th class="num">Produção ${M.MESES_CURTOS[m - 1]}</th><th class="num">Retenção ${M.MESES_CURTOS[m - 1]}</th></tr></thead><tbody>` +
        (r.mudancas.slice(0, 12).map(x => `<tr><td>${esc(x.nome || x.id)}${x.novo ? ' <span class="tag nac">novo</span>' : ''}</td><td class="num">${brl(x.p)}</td><td class="num">${pct(x.t)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Nenhuma alteração em relação à base.</td></tr>') + '</tbody>';
    };
    $('#impGn').onchange = atualizarTabela; $('#impMes').onchange = atualizarTabela;
    atualizarTabela();
    $('#previa').hidden = false;
  }

  /* ---------- Fotos diárias (comparativo de um dia para o outro) ---------- */
  const diaLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  function fotoDaBase(base, quando) {
    const mes = base.mesParcial;
    if (!mes) return null;
    const parceiros = {};
    for (const r of base.registros) {
      const p = r.prod[mes - 1], d = r.retDet;
      if (p === null && !d) continue;
      parceiros[r.id] = {
        nome: r.nome, p: p || 0, q: Array.isArray(r.qtd) ? r.qtd[mes - 1] : null,
        c: d ? d.credito : null, r: d ? d.retido : null,
        pes: d ? d.cotas.filter(x => x.pesa).map(x => ({ k: x.idCota || `${x.grupo}/${x.cota}/${x.versao}`, g: `${x.grupo}/${x.cota}`, cli: x.consorciado, cr: x.credito, t: /^CANCELAD/i.test(x.situacao) ? 'c' : 'a' })) : null
      };
    }
    return { data: diaLocal(quando), em: quando.toISOString(), mes, parceiros };
  }
  async function gravarFotos(baseAntes, baseDepois, agora) {
    let fotos = (await A.ler('diario')) || [];
    if (baseAntes.atualizadoBI && baseAntes.mesParcial) {
      const dAntes = new Date(baseAntes.atualizadoBI);
      if (!fotos.some(f => f.data === diaLocal(dAntes))) { const f = fotoDaBase(baseAntes, dAntes); if (f) fotos.push(f); }
    }
    const nova = fotoDaBase(baseDepois, agora);
    if (nova) fotos = fotos.filter(f => f.data !== nova.data).concat(nova);
    fotos.sort((a, b) => a.data.localeCompare(b.data));
    fotos = fotos.slice(-90);
    await A.gravar('diario', fotos);
  }

  async function confirmarBI(pend) {
    const gn = $('#impGn').value, mes = +$('#impMes').value;
    const r = aplicarBI(pend, gn, mes);
    const agora = new Date();
    const baseAntes = estado.base;
    estado.base = Object.assign({}, estado.base, { registros: r.regs, arquivo: pend.arquivos.join(' + '), importadoEm: agora.toISOString(), mesParcial: mes, atualizadoBI: agora.toISOString() });
    estado.prefs.gn = gn;
    estado.historico.unshift({ quando: agora.toISOString(), arquivo: pend.arquivos.join(' + '), linhas: r.cobertos, modo: 'bi', total: r.regs.length, gn, mes });
    estado.historico = estado.historico.slice(0, 30);
    await Promise.all([A.gravar('base', estado.base), A.gravar('historico', estado.historico), A.gravar('prefs', estado.prefs)]);
    try { await gravarFotos(baseAntes, estado.base, agora); } catch (e) { /* o comparativo diário é opcional */ }
    estado.pendente = null; $('#previa').hidden = true; $('#arquivo').value = '';
    recalcular(); renderHistorico();
    msg($('#impMsg'), `Mês de ${M.MESES[mes - 1].toLowerCase()} atualizado: ${fmtN.format(r.cobertos)} comissionados${r.novos.length ? `, ${r.novos.length} novo(s)` : ''}.`, 'ok');
    mostrarDiff(r, mes);
  }

  function mostrarDiff(r, mes) {
    const el = $('#impDiff');
    if (!r.mudancas.length) { el.hidden = true; return; }
    const d = (a, b) => { const x = (b || 0) - (a || 0); return x ? `<span class="seta ${x > 0 ? 'sobe' : 'cai'}">${x > 0 ? '+' : '−'}${brl(Math.abs(x))}</span>` : ''; };
    const dt = (a, b) => (a === null || a === undefined || b === null || Math.abs(a - b) < 1e-9) ? '' : `<span class="seta ${b > a ? 'sobe' : 'cai'}">${b > a ? '▲' : '▼'} ${pct(Math.abs(b - a))}</span>`;
    el.innerHTML = `<h3>O que mudou em ${M.MESES[mes - 1].toLowerCase()}</h3><div class="scroll"><table class="tabela mini">
      <thead><tr><th>Comissionado</th><th class="num">Produção antes</th><th class="num">Produção agora</th><th class="num">Retenção antes</th><th class="num">Retenção agora</th></tr></thead><tbody>` +
      r.mudancas.map(x => `<tr><td>${esc(x.nome || x.id)}${x.novo ? ' <span class="tag nac">novo</span>' : ''}</td><td class="num">${brl(x.pAntes)}</td><td class="num">${brl(x.p)} ${d(x.pAntes, x.p)}</td><td class="num">${pct(x.tAntes)}</td><td class="num">${pct(x.t)} ${dt(x.tAntes, x.t)}</td></tr>`).join('') + '</tbody></table></div>';
    el.hidden = false;
  }

  function mostrarPrevia(res) {
    $('#impModo').hidden = false; $('#impUltimoLinha').hidden = false; $('#impMesLinha').hidden = true;
    document.querySelector(`input[name=modo][value=${estado.base.mesParcial ? 'atualizar' : 'substituir'}]`).checked = true;
    $('#impGn').onchange = null;
    const ultDados = M.ultimoMesBase(res.registros);
    const sugerido = res.ultimoMes || ultDados;
    const cont = {}; res.registros.forEach(r => { const k = r.vigente || '(vazio)'; cont[k] = (cont[k] || 0) + 1; });
    $('#previaTitulo').textContent = `Pré-visualização · ${res.arquivo}`;
    $('#previaFatos').innerHTML = [
      ['Formato', res.formato], ['Aba', res.aba], ['Comissionados', fmtN.format(res.registros.length)],
      ['Meses com dados', `até ${M.MESES[ultDados - 1]}`], ['GNs', new Set(res.registros.map(r => r.gn).filter(Boolean)).size]
    ].map(([t, v]) => `<div><dt>${t}</dt><dd>${esc(v)}</dd></div>`).join('');
    $('#previaAvisos').innerHTML = res.avisos.length ? `<div class="avisos"><b>${res.avisos.length} aviso(s)</b><ul>${res.avisos.slice(0, 50).map(a => `<li>${esc(a)}</li>`).join('')}</ul></div>` : '';
    const amostra = res.registros.slice(0, 5);
    $('#previaTabela').innerHTML = `<thead><tr><th>Código</th><th>Comissionado</th><th>GN</th><th>Vigente</th><th class="num">Produção ${M.MESES_CURTOS[ultDados - 1]}</th><th class="num">Retenção ${M.MESES_CURTOS[ultDados - 1]}</th></tr></thead><tbody>` +
      amostra.map(r => `<tr><td>${esc(r.id)}</td><td>${esc(r.nome)}</td><td>${esc(r.gn)}</td><td>${selo(r.vigente)}</td><td class="num">${brl(r.prod[ultDados - 1])}</td><td class="num">${pct(r.ret[ultDados - 1])}</td></tr>`).join('') + '</tbody>';
    const gns = Array.from(new Set(res.registros.map(r => r.gn).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    $('#impGn').innerHTML = '<option value="">Todos os GNs</option>' + gns.map(g => `<option>${esc(g)}</option>`).join('');
    $('#impGn').value = gns.includes(estado.prefs.gn) ? estado.prefs.gn : '';
    $('#impUltimo').innerHTML = `<option value="auto">Automático (último mês com dados: ${M.MESES[ultDados - 1]})</option>` + M.MESES.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
    $('#impUltimo').value = res.ultimoMes && res.ultimoMes !== ultDados ? String(res.ultimoMes) : 'auto';
    $('#previa').hidden = false;
  }

  async function confirmarImportacao() {
    const res = estado.pendente; if (!res) return;
    if (res.tipo === 'bi') return confirmarBI(res);
    const modo = document.querySelector('input[name=modo]:checked').value;
    const gn = $('#impGn').value;
    const novos = gn ? res.registros.filter(r => r.gn === gn) : res.registros;
    estado.prefs.gn = gn;
    let regs;
    if (modo === 'substituir') regs = novos;
    else {
      // Mescla mês a mês: o que vem vazio no arquivo não apaga o que já existe (ex.: mês em andamento do BI)
      const mapa = new Map(estado.base.registros.map(r => [r.id, r]));
      novos.forEach(r => {
        const atual = mapa.get(r.id);
        if (!atual) { mapa.set(r.id, r); return; }
        const m = Object.assign({}, atual, r);
        m.prod = r.prod.map((v, i) => v === null ? atual.prod[i] : v);
        m.ret = r.ret.map((v, i) => v === null ? atual.ret[i] : v);
        for (const k of ['conv1', 'conv2', 'convA']) if (r[k] === null) m[k] = atual[k];
        for (const k of ['nome', 'pvCod', 'pvNome', 'bandeira', 'gn', 'rc', 'area', 'canal', 'vigente']) if (!r[k]) m[k] = atual[k];
        mapa.set(r.id, m);
      });
      regs = Array.from(mapa.values());
    }
    const agora = new Date();
    estado.base = { registros: regs, arquivo: res.arquivo, importadoEm: agora.toISOString(), mesParcial: modo === 'substituir' ? null : (estado.base.mesParcial || null), atualizadoBI: modo === 'substituir' ? null : (estado.base.atualizadoBI || null) };
    const ult = $('#impUltimo').value;
    estado.regras.ultimoMes = ult === 'auto' ? null : Number(ult);
    estado.historico.unshift({ quando: agora.toISOString(), arquivo: res.arquivo, linhas: novos.length, modo, total: regs.length, gn });
    estado.historico = estado.historico.slice(0, 30);
    await Promise.all([A.gravar('base', estado.base), A.gravar('regras', estado.regras), A.gravar('historico', estado.historico), A.gravar('prefs', estado.prefs)]);
    estado.pendente = null; $('#previa').hidden = true; $('#arquivo').value = '';
    recalcular(); renderHistorico();
    msg($('#impMsg'), `Base atualizada: ${fmtN.format(regs.length)} comissionados.`, 'ok');
  }

  function renderHistorico() {
    const el = $('#historico');
    el.innerHTML = estado.historico.length ? estado.historico.map(h => `<li>${esc(h.arquivo)}<span>${new Date(h.quando).toLocaleString('pt-BR')} · ${fmtN.format(h.linhas)} ${h.modo === 'bi' ? 'comissionados' : 'linhas'}${h.gn ? ' (GN ' + esc(h.gn) + ')' : ''} · ${h.modo === 'bi' ? 'extrato do BI, ' + esc(M.MESES[(h.mes || 1) - 1].toLowerCase()) : h.modo === 'substituir' ? 'substituiu a base' : 'atualizou a base'} · total ${fmtN.format(h.total)}</span></li>`).join('')
      : '<li class="muted" style="border:0;padding:0">Nenhuma importação ainda.</li>';
  }

  /* ---------- Regras ---------- */
  function renderRegras() {
    const R = estado.regras;
    $('#tabRegras').innerHTML = `<thead><tr><th>Categoria</th><th class="num">Produção Qualy média (R$)</th><th class="num">Retenção média (%)</th><th class="num">Pontos viagem</th><th class="num">Meta regularidade</th></tr></thead><tbody>` +
      R.categorias.map((c, i) => `<tr><td>${selo(c.nome)}</td>
        <td><input type="text" inputmode="numeric" data-cat="${i}" data-campo="producao" value="${fmtN.format(c.producao)}" ${i === 0 ? 'disabled' : ''} aria-label="Produção ${esc(c.nome)}"></td>
        <td><input type="text" inputmode="decimal" data-cat="${i}" data-campo="retencao" value="${(c.retencao * 100).toLocaleString('pt-BR')}" ${i === 0 ? 'disabled' : ''} aria-label="Retenção ${esc(c.nome)}"></td>
        <td><input type="text" inputmode="numeric" data-cat="${i}" data-campo="pontos" value="${c.pontos}" aria-label="Pontos ${esc(c.nome)}"></td>
        <td class="num muted">${i ? brl(c.producao * R.regularidadePercentualMeta) : '—'}</td></tr>`).join('') + '</tbody>';
    const p = (id, rot, val) => `<label>${rot}<input type="text" inputmode="decimal" id="${id}" value="${val}"></label>`;
    $('#params').innerHTML =
      `<label>Ano do programa<input type="text" inputmode="numeric" id="pAno" value="${R.ano}"></label>
       <label>Último mês apurado<select id="pUltimo"><option value="auto">Automático</option>${M.MESES.map((m, i) => `<option value="${i + 1}" ${R.ultimoMes === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select></label>` +
      p('pConv', 'Conversão prestamista mínima Top Team (%)', (R.conversaoMinimaTopTeam * 100).toLocaleString('pt-BR')) +
      p('pNac', 'Pontos mínimos viagem nacional', R.viagemNacional) +
      p('pInt', 'Pontos mínimos viagem internacional', R.viagemInternacional) +
      p('pCarro', 'Produção Qualy anual mínima: veículo Diamante (R$)', fmtN.format(R.carroDiamanteProducaoAnual)) +
      p('pReg', 'Regularidade: % da meta vigente no mês', (R.regularidadePercentualMeta * 100).toLocaleString('pt-BR'));
    $('#pCampanhas').value = R.textoCampanhas || '';
    if (!R.ultimoMes) $('#pUltimo').value = 'auto';
    $('#tabRegularidade').innerHTML = `<thead><tr><th>Meses com produção mínima</th><th class="num">Fator (%)</th></tr></thead><tbody>` +
      [6, 5, 4, 3, 2, 1, 0].map(n => `<tr><td>${n} ${n === 1 ? 'mês' : 'meses'}</td><td><input type="text" inputmode="decimal" data-reg="${n}" value="${(R.fatorRegularidade[n] * 100).toLocaleString('pt-BR')}" aria-label="Fator para ${n} meses"></td></tr>`).join('') + '</tbody>';
  }

  async function salvarRegras() {
    const R = clone(estado.regras);
    const n = v => I.numero(v);
    let erro = '';
    document.querySelectorAll('[data-cat]').forEach(inp => {
      const i = +inp.dataset.cat, campo = inp.dataset.campo; let v = n(inp.value);
      if (v === null) { erro = 'Preencha todos os valores da tabela.'; return; }
      if (campo === 'retencao') v = v > 1.5 ? v / 100 : v;
      R.categorias[i][campo] = v;
    });
    for (let i = 2; i < R.categorias.length; i++) if (R.categorias[i].producao < R.categorias[i - 1].producao || R.categorias[i].retencao < R.categorias[i - 1].retencao) erro = 'As faixas precisam ser crescentes de Bronze até Top Team.';
    const frac = v => { const x = n(v); return x === null ? null : (x > 1.5 ? x / 100 : x); };
    R.ano = n($('#pAno').value) || R.ano;
    R.ultimoMes = $('#pUltimo').value === 'auto' ? null : +$('#pUltimo').value;
    R.conversaoMinimaTopTeam = frac($('#pConv').value) ?? R.conversaoMinimaTopTeam;
    R.viagemNacional = n($('#pNac').value) ?? R.viagemNacional;
    R.viagemInternacional = n($('#pInt').value) ?? R.viagemInternacional;
    R.carroDiamanteProducaoAnual = n($('#pCarro').value) ?? R.carroDiamanteProducaoAnual;
    R.regularidadePercentualMeta = frac($('#pReg').value) ?? R.regularidadePercentualMeta;
    R.textoCampanhas = $('#pCampanhas').value;
    document.querySelectorAll('[data-reg]').forEach(inp => { const x = frac(inp.value); if (x !== null) R.fatorRegularidade[+inp.dataset.reg] = x; });
    if (erro) { msg($('#regrasMsg'), erro, 'erro'); return; }
    estado.regras = R;
    await A.gravar('regras', R);
    recalcular(); renderRegras();
    msg($('#regrasMsg'), 'Regras salvas. Todos os cálculos foram atualizados.', 'ok');
  }

  /* ---------- Cópia de segurança ---------- */
  function baixarJSON(obj, nome) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(obj)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  // Cópia completa: tudo o que o site guarda neste navegador, num arquivo só
  const CHAVES_COPIA = ['base', 'regras', 'historico', 'recuperadas', 'diario', 'prefs', 'campanhas', 'demandas'];
  async function exportarCopia() {
    const d = { tipo: 'copia-completa-gerencial', versao: 2, exportadoEm: new Date().toISOString() };
    for (const k of CHAVES_COPIA) { const v = await A.ler(k); if (v != null) d[k] = v; }
    if (!d.base) d.base = estado.base;
    baixarJSON(d, `copia-completa-gerencial-${new Date().toLocaleDateString('pt-BR').replace(/\//g, '-')}.json`);
    const partes = [`${fmtN.format((d.base.registros || []).length)} comissionados`];
    if (d.diario) { const n = Object.keys(d.diario).length; partes.push(`${n} ${n === 1 ? 'dia' : 'dias'} do comparativo`); }
    if (d.recuperadas) { const n = Object.keys(d.recuperadas).length; partes.push(`${n} ${n === 1 ? 'cota marcada' : 'cotas marcadas'} como recuperada${n === 1 ? '' : 's'}`); }
    if (d.campanhas) partes.push(`campanhas de ${M.MESES[(d.campanhas.mes || 1) - 1].toLowerCase()}/${d.campanhas.ano}`);
    if (Array.isArray(d.demandas)) partes.push(`${d.demandas.length} ${d.demandas.length === 1 ? 'demanda' : 'demandas'}`);
    msg($('#impMsg'), `Cópia completa exportada: ${partes.join(', ')}.`, 'ok');
  }
  async function restaurar(arq) {
    try {
      const d = JSON.parse(await arq.text());
      if (d.tipo === 'copia-completa-gerencial') {
        if (!d.base || !Array.isArray(d.base.registros)) throw new Error();
        if (!confirm(`Restaurar a cópia completa de ${new Date(d.exportadoEm).toLocaleString('pt-BR')}? Tudo o que está salvo neste navegador (base, regras, histórico, recuperadas, comparativo, campanhas e demandas) será substituído.`)) return;
        for (const k of CHAVES_COPIA) if (d[k] != null) await A.gravar(k, k === 'regras' ? Object.assign(clone(M.REGRAS_PADRAO), d[k]) : d[k]);
        alert(`Cópia completa restaurada: ${fmtN.format(d.base.registros.length)} comissionados. A página vai recarregar.`);
        location.reload();
        return;
      }
      if (!d.base || !Array.isArray(d.base.registros)) throw new Error();
      estado.base = d.base; if (d.regras) estado.regras = Object.assign(clone(M.REGRAS_PADRAO), d.regras); if (Array.isArray(d.historico)) estado.historico = d.historico;
      await Promise.all([A.gravar('base', estado.base), A.gravar('regras', estado.regras), A.gravar('historico', estado.historico)]);
      recalcular(); renderHistorico();
      msg($('#impMsg'), `Cópia restaurada: ${fmtN.format(estado.base.registros.length)} comissionados.`, 'ok');
    } catch (e) { alertaMsg('Arquivo de cópia inválido.'); }
  }

  /* ---------- Eventos ---------- */
  ['#fBusca', '#fGn', '#fBandeira', '#fCanal', '#fClasse', '#fMov'].forEach(s => $(s).addEventListener(s === '#fBusca' ? 'input' : 'change', () => { estado.limite = 100; renderPainel(); }));
  $('#btnLimpar').addEventListener('click', () => { ['#fBusca', '#fGn', '#fBandeira', '#fCanal', '#fClasse', '#fMov'].forEach(s => { $(s).value = ''; }); estado.limite = 100; renderPainel(); });
  $('#escada').addEventListener('click', e => { const b = e.target.closest('button[data-classe]'); if (!b) return; $('#fClasse').value = $('#fClasse').value === b.dataset.classe ? '' : b.dataset.classe; renderPainel(); });
  $('#cabecalho').addEventListener('click', e => { const th = e.target.closest('th[data-ord]'); if (!th) return; const c = th.dataset.ord; estado.ordem = { campo: c, dir: estado.ordem.campo === c ? -estado.ordem.dir : (['nome', 'bandeira', 'id'].includes(c) ? 1 : -1) }; renderPainel(); });
  $('#corpo').addEventListener('click', e => { const tr = e.target.closest('tr[data-id]'); if (tr) abrirFicha(tr.dataset.id); });
  $('#corpo').addEventListener('keydown', e => { if (e.key === 'Enter') { const tr = e.target.closest('tr[data-id]'); if (tr) abrirFicha(tr.dataset.id); } });
  $('#btnMais').addEventListener('click', () => { estado.limite += 200; renderPainel(); });
  $('#btnExpLista').addEventListener('click', () => exportar(null));
  $('#btnExpGn').addEventListener('click', () => exportar('gn'));
  $('#btnExpCanal').addEventListener('click', () => exportar('canal'));

  $('#fichaFechar').addEventListener('click', fecharFicha);
  $('#fichaFundo').addEventListener('click', fecharFicha);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#ficha').hidden) fecharFicha(); });
  ['#rBusca', '#rParceiro', '#rTipo', '#rParcelas', '#rProduto', '#rStatus'].forEach(x => $(x).addEventListener(x === '#rBusca' ? 'input' : 'change', () => { estado.retLimite = 200; renderRetencao(); }));
  $('#rLimpar').addEventListener('click', () => { ['#rBusca', '#rParceiro', '#rParcelas', '#rProduto', '#rStatus'].forEach(x => { $(x).value = ''; }); $('#rTipo').value = 'pesando'; renderRetencao(); });
  $('#rMais').addEventListener('click', () => { estado.retLimite += 300; renderRetencao(); });
  $('#retParceiros').addEventListener('click', e => { const tr = e.target.closest('tr[data-parc]'); if (!tr) return; $('#rParceiro').value = $('#rParceiro').value === tr.dataset.parc ? '' : tr.dataset.parc; renderRetencao(); $('#retCotas').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $('#retCotas').addEventListener('change', async e => {
    const cb = e.target.closest('input[data-rec]'); if (!cb) return;
    if (cb.checked) estado.recuperadas.add(cb.dataset.rec); else estado.recuperadas.delete(cb.dataset.rec);
    await A.gravar('recuperadas', Array.from(estado.recuperadas));
    renderRetencao();
  });
  $('#retExportar').addEventListener('click', exportarRetencao);
  // Impressão: página inteira ou só a lista filtrada (sempre com todas as linhas, não só as visíveis)
  function imprimirRetencao(soLista) {
    const limiteAntes = estado.retLimite;
    estado.retLimite = Infinity;
    renderRetencao();
    if (soLista) {
      const D = dadosRetencao();
      const fp = $('#rParceiro').value, p = D.parceiros.find(x => x.r.id === fp);
      const lista = estado.retFiltradas || [];
      const cred = lista.filter(c => c.tipo !== 'prevencao').reduce((t, c) => t + c.x.credito, 0);
      const filtros = [$('#rTipo').selectedOptions[0].textContent, $('#rParcelas').value && $('#rParcelas').selectedOptions[0].textContent, $('#rProduto').value && $('#rProduto').value, $('#rStatus').value && $('#rStatus').selectedOptions[0].textContent, $('#rBusca').value.trim() && `busca "${$('#rBusca').value.trim()}"`].filter(Boolean).join(' · ');
      const dataExt = p ? new Date(p.r.retDet.em) : null;
      $('#retImpCab').innerHTML = `<h2>${p ? esc(p.r.nome) : 'Cotas da carteira'}</h2>
        <p>${p ? `Código ${esc(p.r.id)} · retenção atual <b>${pct(p.retido / p.credito)}</b> · ` : ''}${esc(filtros)}</p>
        <p>${fmtN.format(lista.length)} cotas · ${brl(cred)} pesando${dataExt ? ` · extrato de ${dataExt.toLocaleDateString('pt-BR')}` : ''}</p>`;
    }
    document.body.classList.add(soLista ? 'imprimindo-lista' : 'imprimindo-ret');
    if (soLista && $('#rParceiro').value) document.body.classList.add('lista-um-parceiro');
    try { window.print(); } catch (e) { /* sem impressão */ }
    setTimeout(() => { document.body.classList.remove('imprimindo-ret', 'imprimindo-lista', 'lista-um-parceiro'); estado.retLimite = limiteAntes; renderRetencao(); }, 500);
  }
  $('#retImprimir').addEventListener('click', () => imprimirRetencao(false));
  $('#rImprimirLista').addEventListener('click', () => imprimirRetencao(true));
  ['#gBusca', '#gAtiv', '#gTend', '#gOrdem'].forEach(x => $(x).addEventListener(x === '#gBusca' ? 'input' : 'change', renderGerencial));
  $('#gerAtividade').addEventListener('click', e => { const b = e.target.closest('[data-ativ]'); if (!b) return; $('#gAtiv').value = $('#gAtiv').value === b.dataset.ativ ? '' : b.dataset.ativ; renderGerencial(); });
  $('#gerAlertas').addEventListener('click', e => { const b = e.target.closest('[data-alerta]'); if (!b) return; estado.gerAlerta = estado.gerAlerta === b.dataset.alerta ? null : b.dataset.alerta; renderGerencial(); });
  $('#gContagem').addEventListener('click', e => { if (e.target.id === 'gLimparAlerta') { estado.gerAlerta = null; renderGerencial(); } });
  $('#gerTabela').addEventListener('click', e => { const tr = e.target.closest('tr[data-id]'); if (tr) abrirFicha(tr.dataset.id); });
  $('#gerTabela').addEventListener('keydown', e => { if (e.key === 'Enter') { const tr = e.target.closest('tr[data-id]'); if (tr) abrirFicha(tr.dataset.id); } });
  $('#resumoStats').addEventListener('click', e => { const b = e.target.closest('[data-janela]'); if (b) abrirJanela(b.dataset.janela); });
  $('#janelaFechar').addEventListener('click', fecharJanela);
  $('#janelaFundo').addEventListener('click', fecharJanela);
  $('#janelaCorpo').addEventListener('click', e => { if (e.target.closest('a[href="#retencao"]')) fecharJanela(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#janela').hidden) fecharJanela(); });
  $('#kpis').addEventListener('click', e => { const b = e.target.closest('[data-lista]'); if (b) abrirLista(b.dataset.lista); });
  $('#fichaVoltar').addEventListener('click', () => {
    if (estado.modoRecuperacao && estado.fichaId) { const id = estado.fichaId; abrirFicha(id); return; }
    const t = estado.listaAberta; if (t) { $('#fichaVoltar').hidden = true; abrirLista(t); }
  });
  $('#fichaRecuperacao').addEventListener('click', () => { const r = estado.base.registros.find(x => x.id === estado.fichaId); if (r) renderRecuperacao(r); });
  $('#fichaMensagem').addEventListener('click', () => { const r = estado.base.registros.find(x => x.id === estado.fichaId); if (r) abrirMensagem(r); });
  $('#fichaImprimir').addEventListener('click', e => {
    if (!estado.modoRecuperacao) { try { window.print(); } catch (_) { /* impressão indisponível */ } return; }
    e.stopPropagation(); $('#menuImp').hidden = !$('#menuImp').hidden;
  });
  $('#menuImp').addEventListener('click', e => {
    const b = e.target.closest('[data-imp]'); if (!b || b.disabled) return;
    $('#menuImp').hidden = true;
    const t = b.dataset.imp, cls = t === 'tudo' ? [] : ['imp-rec-so', 'imp-rec-' + t];
    document.body.classList.add(...cls);
    try { window.print(); } catch (_) { /* impressão indisponível */ }
    setTimeout(() => document.body.classList.remove('imp-rec-so', 'imp-rec-atraso', 'imp-rec-cancelada', 'imp-rec-prevencao'), 600);
  });
  document.addEventListener('click', e => { if (!e.target.closest('#menuImp')) $('#menuImp').hidden = true; });
  $('#fichaCorpo').addEventListener('click', e => {
    const ver = e.target.closest('[data-ver]'); if (ver) { abrirFicha(ver.dataset.ver); return; }
    const plano = e.target.closest('tr[data-plano-prod]');
    if (plano && $('#simCard')) {
      const p = +plano.dataset.planoProd, t = +plano.dataset.planoRet;
      document.querySelectorAll('[data-sim-prod]').forEach(i => { i.value = fmtV.format(p); });
      document.querySelectorAll('[data-sim-ret]').forEach(i => { i.value = (Math.ceil(t * 1e6 - 1e-6) / 1e4).toFixed(4).replace('.', ',') + '%'; });
      const rr = estado.base.registros.find(x => x.id === estado.fichaId);
      if (rr) mostrarSimulacao(rr, lerSimulacao(rr));
      $('#simCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const aj = e.target.closest('[data-ajuste]');
    if (aj) {
      const f = $('#ajForm'), rr = estado.base.registros.find(x => x.id === estado.fichaId);
      if (aj.dataset.ajuste === 'abrir') { f.hidden = false; const i = $('#ajValor'); i.focus(); i.select(); }
      else if (aj.dataset.ajuste === 'cancelar') f.hidden = true;
      else if (aj.dataset.ajuste === 'limpar' && rr) salvarAjuste(rr, null);
      return;
    }
    const r = estado.base.registros.find(x => x.id === estado.fichaId); if (!r) return;
    if (e.target.id === 'btnSimular') mostrarSimulacao(r, lerSimulacao(r));
    if (e.target.id === 'btnSimLimpar') renderFicha(r, null);
  });
  $('#fichaCorpo').addEventListener('submit', e => {
    if (e.target.id !== 'ajForm') return;
    e.preventDefault();
    const r = estado.base.registros.find(x => x.id === estado.fichaId); if (!r) return;
    const v = I.numero($('#ajValor').value);
    if (v === null || v < 0) { $('#ajValor').setCustomValidity('Informe um valor em reais, por exemplo 250.000,00'); $('#ajValor').reportValidity(); $('#ajValor').setCustomValidity(''); return; }
    let t = $('#ajRet').value.trim() ? I.numero($('#ajRet').value) : null;
    if (t !== null && t > 1.5) t = t / 100;
    if (t !== null && (t < 0 || t > 1)) { $('#ajRet').setCustomValidity('Informe a retenção em %, por exemplo 85,13%'); $('#ajRet').reportValidity(); $('#ajRet').setCustomValidity(''); return; }
    salvarAjuste(r, v, t);
  });
  function salvarAjuste(r, valor, ret) {
    estado.simProd = valor === null ? null : { id: r.id, adicional: valor, ret: ret ?? null };
    abrirFicha(r.id);
    if (valor !== null) { const el = document.querySelector('.sim-mes'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  }
  $('#fichaCorpo').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-sim-prod],[data-sim-ret]')) { const r = estado.base.registros.find(x => x.id === estado.fichaId); if (r) mostrarSimulacao(r, lerSimulacao(r)); } });

  const zona = $('#soltar');
  ['dragenter', 'dragover'].forEach(ev => zona.addEventListener(ev, e => { e.preventDefault(); zona.classList.add('sobre'); }));
  ['dragleave', 'drop'].forEach(ev => zona.addEventListener(ev, e => { e.preventDefault(); zona.classList.remove('sobre'); }));
  zona.addEventListener('drop', e => lerArquivos(e.dataTransfer.files));
  $('#arquivo').addEventListener('change', e => lerArquivos(e.target.files));
  $('#btnConfirmar').addEventListener('click', confirmarImportacao);
  $('#btnCancelar').addEventListener('click', () => { estado.pendente = null; $('#previa').hidden = true; $('#arquivo').value = ''; });
  $('#btnModelo').addEventListener('click', baixarModelo);
  $('#btnBackup').addEventListener('click', () => exportarCopia());
  $('#restaurar').addEventListener('change', e => { const f = e.target.files[0]; if (f) restaurar(f); e.target.value = ''; });
  let confirmaApagar = false;
  $('#btnApagar').addEventListener('click', async () => {
    if (!confirmaApagar) { confirmaApagar = true; $('#btnApagar').textContent = 'Clique de novo para apagar'; setTimeout(() => { confirmaApagar = false; $('#btnApagar').textContent = 'Apagar base'; }, 4000); return; }
    confirmaApagar = false; $('#btnApagar').textContent = 'Apagar base';
    estado.base = { registros: [], arquivo: null, importadoEm: null }; estado.historico = [];
    await Promise.all([A.gravar('base', null), A.gravar('historico', null)]);
    recalcular(); renderHistorico(); msg($('#impMsg'), 'Base apagada deste navegador.', 'ok');
  });
  $('#btnSalvarRegras').addEventListener('click', salvarRegras);
  $('#btnPadrao').addEventListener('click', () => { const u = estado.regras.ultimoMes; estado.regras = clone(M.REGRAS_PADRAO); estado.regras.ultimoMes = u; renderRegras(); msg($('#regrasMsg'), 'Valores padrão carregados. Clique em Salvar regras para aplicar.'); });

  if (window.Campanhas) window.Campanhas.iniciar({ ler: A.ler, gravar: A.gravar, base: () => estado.base });
  carregar();
}
