/* Cardápio digital Edu Espetinhos.
   Textos, fotos e a ordem do cardápio vêm de dados/cardapio.json (o mesmo arquivo do vídeo da TV).
   Preços e lanches: quando o PDV responde, o módulo de pedidos (pedido-online.js) aplica os
   preços cadastrados no PDV e monta a lista de lanches a partir da categoria "Lanches" do PDV,
   pela API window.EduCardapio. Sem PDV, vale o que está no JSON. */
(function () {
  'use strict';

  var brl = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function preco(v) { return '<span class="rs">R$</span><span class="valor">' + brl.format(v) + '</span>'; }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function primeiraMaiuscula(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  var ESPETO_SVG = '<svg viewBox="0 0 64 40" aria-hidden="true"><path d="M4 33 L60 7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '<rect x="17" y="17" width="10" height="12" rx="2" transform="rotate(-25 22 23)" fill="currentColor" opacity=".55"/>' +
    '<rect x="29" y="12" width="10" height="12" rx="2" transform="rotate(-25 34 18)" fill="currentColor" opacity=".55"/>' +
    '<rect x="41" y="6" width="10" height="12" rx="2" transform="rotate(-25 46 12)" fill="currentColor" opacity=".55"/></svg>';

  /* registro dos produtos com foto, para o card ampliado */
  var REG = [];
  function foto(it, cls, cat) {
    if (it.foto) {
      var id = REG.push({ it: it, cat: cat }) - 1;
      return '<button class="foto-btn" type="button" data-p="' + id + '" aria-label="Ver foto e detalhes: ' + esc(it.nome) + '">' +
        '<figure class="' + cls + '"><img src="' + esc(it.foto) + '" alt="' + esc(it.nome) + '" loading="lazy" decoding="async" width="360" height="225">' +
        '<figcaption>Imagem ilustrativa</figcaption></figure></button>';
    }
    return '<div class="' + cls + ' sem-foto" aria-hidden="true">' + ESPETO_SVG + '</div>';
  }

  function cabecalho(cat, idx, extra) {
    return '<header class="cat-cab">' +
      '<h2 class="etiqueta" style="--c1:' + cat.cor[0] + ';--c2:' + cat.cor[1] + '">' + esc(cat.titulo) + '</h2>' +
      '<span class="cat-fio" style="--c1:' + cat.cor[0] + '" aria-hidden="true"></span>' +
      '<span class="cat-idx" style="--c1:' + cat.cor[0] + '" aria-hidden="true">' + idx + '</span>' +
      '</header>' + (extra || '');
  }

  /* identificação do item na tela: data-ref (posição no JSON) e data-pdv-id (produto do PDV) */
  function refAttrs(it) {
    return ' data-ref="' + esc(it._ref) + '"' + (it.pdv_id ? ' data-pdv-id="' + esc(it.pdv_id) + '"' : '');
  }
  function precoHtml(v) {
    return '<p class="item-preco" aria-label="' + brl.format(v) + ' reais">' + preco(v) + '</p>';
  }

  function itemLinha(it, cat) {
    var desc = esc(it.descricao) + (it.porcao ? '<span class="porcao">' + esc(it.porcao) + '</span>' : '');
    return '<li class="item" style="--c1:' + cat.cor[0] + '"' + refAttrs(it) + '>' + foto(it, 'item-foto', cat) +
      '<div class="item-texto"><h3 class="item-nome">' + esc(it.nome) + '</h3>' +
      (it.selo ? '<span class="selo">' + esc(it.selo) + '</span>' : '') +
      '<p class="item-desc">' + desc + '</p></div>' +
      '<p class="item-preco" aria-label="' + brl.format(it.preco) + ' reais">' + preco(it.preco) + '</p></li>';
  }

  function itemDestaque(it, cat) {
    var desc = esc(it.descricao) + (it.porcao ? '<span class="porcao">' + esc(it.porcao) + '</span>' : '');
    return '<li class="destaque" style="--c1:' + cat.cor[0] + '"' + refAttrs(it) + '>' + foto(it, 'destaque-foto', cat) +
      '<div class="destaque-texto"><div class="destaque-topo"><h3 class="item-nome">' + esc(it.nome) + '</h3>' +
      '<p class="item-preco" aria-label="' + brl.format(it.preco) + ' reais">' + preco(it.preco) + '</p></div>' +
      (it.selo ? '<span class="selo">' + esc(it.selo) + '</span>' : '') +
      '<p class="item-desc">' + desc + '</p></div></li>';
  }

  function secaoCategoria(cat, i) {
    var idx = String(i + 1).padStart(2, '0');
    var lista = cat.destaque
      ? '<ul class="destaques">' + cat.itens.map(function (it) { return itemDestaque(it, cat); }).join('') + '</ul>'
      : '<ul class="itens">' + cat.itens.map(function (it) { return itemLinha(it, cat); }).join('') + '</ul>';
    return '<section class="categoria' + (cat.destaque ? ' categoria-destaque' : '') + '" id="' + esc(cat.id) + '" aria-labelledby="t-' + esc(cat.id) + '">' +
      cabecalho(cat, idx, cat.chamada ? '<p class="cat-chamada">' + esc(cat.chamada) + '</p>' : '').replace('<h2 class="etiqueta"', '<h2 id="t-' + esc(cat.id) + '" class="etiqueta"') +
      lista + '</section>';
  }

  function secaoLanche(l, i, cor) {
    var cat = { titulo: 'Lanches', cor: cor };
    var idx = String(i + 1).padStart(2, '0');
    var etapas = l.etapas.map(function (e, k) {
      return '<li class="etapa" data-k="' + k + '"' + (temStories(l) ? ' data-t="1" tabindex="0" role="button" aria-label="Ver no vídeo: ' + esc(e.titulo) + '"' : '') + '>' +
        (temStories(l) || l.video ? '' : '<figure class="etapa-foto"><img src="' + esc(e.imagem) + '" alt="" loading="lazy" decoding="async" width="800" height="1000"></figure>') +
        '<div class="etapa-texto"><span class="etapa-num" aria-hidden="true">' + String(k + 1).padStart(2, '0') + '</span>' +
        '<h4 class="etapa-titulo">' + esc(e.titulo) + '</h4>' +
        '<p>' + esc(primeiraMaiuscula(e.texto)) + '</p>' +
        (e.extra ? '<p class="etapa-extra"><strong>+1 espeto extra</strong>' + esc(e.extra) + '</p>' : '') +
        '</div></li>';
    }).join('');
    var ingredientes = (l.ingredientes || []).map(function (g) { return '<li>' + esc(g) + '</li>'; }).join('');
    var extra = l.etapas[0] && l.etapas[0].extra;
    return '<section class="categoria lanche" id="lanche" aria-labelledby="t-lanche">' +
      cabecalho(cat, idx, '<p class="cat-chamada">' + esc(l.chamada || 'Escolha seu lanche') + '</p>').replace('<h2 class="etiqueta"', '<h2 id="t-lanche" class="etiqueta"') +
      /* primeiro o vídeo de como é feito, depois a vitrine e a lista de lanches */
      '<div class="lanche-como">' +
      '<h3 class="pergunta">' + esc(l.pergunta) + '</h3>' +
      '<div class="lanche-corpo">' + (temStories(l) ? storiesLanche(l) : l.video ? videoLanche(l) : '<figure class="lanche-foto"><img src="' + esc(l.foto) + '" alt="Lanche artesanal de churrasco aberto" loading="lazy" decoding="async" width="900" height="1125"></figure>') +
      '<ol class="etapas">' + etapas + '</ol></div></div>' +
      '<div class="lanches-vitrine">' +
      (l.foto_lanche ? '<figure class="lanches-hero"><img src="' + esc(l.foto_lanche_grande || l.foto_lanche) + '" alt="' + esc(l.titulo) + '" loading="lazy" decoding="async" width="1080" height="996">' +
        '<figcaption>Imagem ilustrativa</figcaption></figure>' : '') +
      '<div class="lanches-intro"><h3 class="lanches-titulo">' + esc(l.titulo) + '</h3>' +
      (ingredientes ? '<ul class="ingredientes" aria-label="Ingredientes">' + ingredientes + '</ul>' : '') +
      (extra ? '<p class="lanches-extra"><strong>+1 espeto extra</strong>' + esc(extra) + '</p>' : '') +
      '</div></div>' +
      '<ul class="lanches" id="lanches-lista">' + lanchesDoJson(l) + '</ul>' +
      '</section>';
  }

  /* ------------------------------------------------------------------ lista "Escolha seu lanche"
     Com o PDV respondendo, cada lanche cadastrado na categoria "Lanches" do PDV vira uma linha
     (nome, preço e disponibilidade do PDV). Lanche novo no PDV aparece sozinho, sem mexer no código.
     A miniatura é a foto do lanche com a foto do espeto correspondente; a descrição sai do recheio.
     Ajustes opcionais por produto em "lanche.descricoes" do JSON (chave = id do produto no PDV). */
  var DADOS = null;

  function chaveEspetos() {
    var mapa = {};
    DADOS.categorias.forEach(function (c) {
      c.itens.forEach(function (it) {
        [it.nome].concat(it.apelidos || []).forEach(function (n) { mapa[normal(n)] = it; });
      });
    });
    return mapa;
  }
  function normal(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  var MINUSCULAS = { de: 1, da: 1, do: 1, com: 1, e: 1 };
  function nomeBonito(s) {
    return String(s || '').trim().replace(/\s+/g, ' ').split(' ').map(function (w, i) {
      var lw = w.toLowerCase();
      return i > 0 && MINUSCULAS[lw] ? lw : lw.charAt(0).toUpperCase() + lw.slice(1);
    }).join(' ');
  }
  function ehLanche(nome) { return /^lanche\b/.test(normal(nome)); }
  function espetoDoLanche(nome, mapa) {
    var k = normal(nome).replace(/^lanche (de |com )?/, '');
    if (mapa[k]) return mapa[k];
    var chaves = Object.keys(mapa).sort(function (a, b) { return b.length - a.length; });
    for (var i = 0; i < chaves.length; i++) if (k.indexOf(chaves[i] + ' ') === 0) return mapa[chaves[i]];
    return null;
  }

  function linhaLanche(x) {
    var l = DADOS.lanche;
    var thumb = l.foto_lanche || l.foto;
    return '<li class="lanche-item' + (x.disponivel === false ? ' esgotado' : '') + '"' + (x.id ? ' data-pdv-id="' + esc(x.id) + '"' : '') + ' style="--oc:' + esc(x.cor || '#FF5A1F') + '">' +
      '<figure class="li-foto"><img src="' + esc(thumb) + '" alt="" loading="lazy" decoding="async" width="720" height="664">' +
      (x.espetoFoto ? '<span class="li-espeto"><img src="' + esc(x.espetoFoto) + '" alt="" loading="lazy" decoding="async" width="350" height="219"></span>' : '') +
      '</figure>' +
      '<div class="li-texto"><h4 class="item-nome">' + esc(x.nome) + '</h4>' +
      (x.descricao ? '<p class="item-desc">' + esc(x.descricao) + '</p>' : '') +
      '<div class="li-rodape">' + precoHtml(x.preco) + (x.disponivel === false ? '<span class="li-esgotado">Esgotado</span>' : '') + '</div>' +
      '</div></li>';
  }

  // sem PDV: as faixas do JSON (Tradicional / Especial / Picanha), só para consulta
  function lanchesDoJson(l) {
    return (l.opcoes || []).map(function (o) {
      return linhaLanche({ nome: o.rotulo || ('Lanche com espeto ' + o.nome), preco: o.preco, cor: o.cor,
        descricao: 'Com qualquer espeto ' + (o.nome === 'Picanha' ? 'de picanha' : o.nome.toLowerCase()) });
    }).join('');
  }

  function mostrarLanches(produtos) {
    var ul = document.getElementById('lanches-lista');
    if (!ul || !DADOS || !DADOS.lanche || !Array.isArray(produtos) || !produtos.length) return false;
    var l = DADOS.lanche, mapa = chaveEspetos(), desc = l.descricoes || {};
    var linhas = produtos.filter(function (p) { return Number(p.price) > 0; }).map(function (p) {
      var esp = espetoDoLanche(p.name, mapa);
      var lanche = ehLanche(p.name);
      return {
        id: String(p.id), nome: nomeBonito(p.name), preco: Number(p.price), disponivel: p.available !== false,
        lanche: lanche, espetoFoto: esp && esp.foto,
        cor: esp ? (DADOS.categorias.filter(function (c) { return c.itens.indexOf(esp) >= 0; })[0] || { cor: ['#FF5A1F'] }).cor[0] : '#FF5A1F',
        // o que vai dentro: a descrição do espeto (os ingredientes do pão estão na vitrine acima)
        descricao: desc[String(p.id)] || (lanche && esp ? esp.descricao : '')
      };
    });
    linhas.sort(function (a, b) {
      return (b.lanche - a.lanche) || (a.preco - b.preco) || a.nome.localeCompare(b.nome, 'pt-BR');
    });
    ul.innerHTML = linhas.map(linhaLanche).join('');
    ul.classList.add('do-pdv');
    return true;
  }

  /* preços do PDV: quem cobra é o PDV, então o cardápio mostra o mesmo valor.
     precoDe(item) devolve o preço do PDV para aquele item do JSON (ou null para manter o do JSON). */
  function aplicarPrecos(precoDe) {
    if (!DADOS) return;
    DADOS.categorias.forEach(function (c) {
      c.itens.forEach(function (it) {
        var v = Number(precoDe(it));
        if (!isFinite(v) || v <= 0 || v === it.preco) return;
        it.preco = v;                                   // o card ampliado lê daqui
        var li = document.querySelector('[data-ref="' + it._ref + '"] .item-preco');
        if (li) li.outerHTML = precoHtml(v);
      });
    });
  }

  /* vídeo do preparo: roda em loop, sem som, só enquanto está na tela; mostra a etapa atual */
  /* ------------------------------------------------------------------ vídeo do lanche em formato Stories
     Cada etapa é uma fase com o próprio vídeo e o próprio tempo. Barra segmentada no topo,
     toque à direita avança, à esquerda volta, segurar pausa. Ao terminar a última fase, para
     (não fica repetindo) e oferece "Ver de novo". Só toca enquanto está na tela. */
  function temStories(l) { return l.etapas.every(function (e) { return !!e.video; }); }

  function fasesDe(l) {
    var f = l.etapas.map(function (e, k) {
      return { k: k, rotulo: 'Passo ' + (k + 1) + ' de ' + l.etapas.length, titulo: e.titulo, texto: primeiraMaiuscula(e.texto), extra: e.extra, video: e.video, capa: e.capa };
    });
    if (l.final && l.final.video) f.push({ k: f.length, rotulo: '', titulo: l.final.titulo, texto: '', video: l.final.video, capa: l.final.capa, final: true });
    return f;
  }

  function storiesLanche(l) {
    var fases = fasesDe(l);
    var barras = fases.map(function () { return '<span class="st-barra"><i></i></span>'; }).join('');
    return '<figure class="stories" tabindex="0" aria-roledescription="stories" aria-label="Como é feito o lanche, em ' + fases.length + ' partes. Use as setas para navegar e espaço para pausar.">' +
      '<video class="st-v ativo" muted playsinline preload="metadata" poster="' + esc(fases[0].capa) + '"></video>' +
      '<video class="st-v" muted playsinline preload="none"></video>' +
      '<div class="st-topo"><div class="st-barras" aria-hidden="true">' + barras + '</div></div>' +
      '<button class="st-zona st-ant" type="button" aria-label="Etapa anterior"></button>' +
      '<button class="st-zona st-prox" type="button" aria-label="Próxima etapa"></button>' +
      '<button class="video-botao st-pausa" type="button" aria-label="Pausar"><span class="ico-pausa"></span></button>' +
      '<figcaption class="st-texto" aria-live="polite"></figcaption>' +
      '<button class="st-denovo" type="button" hidden>Ver de novo</button>' +
      '</figure>';
  }

  function ativarStories(l) {
    var fig = document.querySelector('.stories');
    if (!fig) return;
    var fases = fasesDe(l);
    var vids = fig.querySelectorAll('.st-v');
    var barras = fig.querySelectorAll('.st-barra i');
    var txt = fig.querySelector('.st-texto');
    var btn = fig.querySelector('.st-pausa');
    var denovo = fig.querySelector('.st-denovo');
    var itens = document.querySelectorAll('.etapa[data-t]');
    var reduzir = matchMedia('(prefers-reduced-motion: reduce)').matches;
    var atual = 0, vAtivo = 0, visivel = false, pausadoCliente = reduzir, acabou = false, segurando = null;
    // alguns navegadores só liberam reprodução automática se 'muted' estiver no elemento E na propriedade
    vids.forEach(function (el) { el.muted = true; el.defaultMuted = true; el.setAttribute('muted', ''); el.playsInline = true; });

    function v() { return vids[vAtivo]; }
    function textoFase(f) {
      return (f.rotulo ? '<span class="st-rotulo">' + esc(f.rotulo) + '</span>' : '') +
        '<strong class="st-titulo">' + esc(f.titulo) + '</strong>' +
        (f.texto ? '<span class="st-desc">' + esc(f.texto) + '</span>' : '') +
        (f.extra ? '<span class="st-extra"><b>+1 espeto extra</b>' + esc(f.extra) + '</span>' : '');
    }
    function barrasAte(k, p) {
      for (var j = 0; j < barras.length; j++) barras[j].style.transform = 'scaleX(' + (j < k ? 1 : j > k ? 0 : p) + ')';
    }
    function tocar() {
      if (pausadoCliente || !visivel || acabou) return;
      var el = v(); el.muted = true;
      var pr = el.play(); if (pr && pr.catch) pr.catch(function () { sinc(); });
    }
    function sinc() {
      var parado = v().paused;
      fig.classList.toggle('parado', parado);
      btn.setAttribute('aria-label', parado ? 'Reproduzir' : 'Pausar');
    }
    function irPara(k, imediato) {
      k = Math.max(0, Math.min(fases.length - 1, k));
      var f = fases[k];
      acabou = false; denovo.hidden = true; fig.classList.remove('fim');
      var antigo = v();
      var novo = vids[1 - vAtivo];
      if (k === atual && !imediato) { antigo.currentTime = 0; barrasAte(k, 0); tocar(); return; }
      if (novo.getAttribute('src') !== f.video) novo.src = f.video;
      novo.poster = f.capa || ''; try { novo.currentTime = 0; } catch (e) {}
      novo.preload = 'auto';
      vAtivo = 1 - vAtivo; atual = k;
      novo.classList.add('ativo'); antigo.classList.remove('ativo');
      antigo.pause();
      txt.classList.remove('mostra'); void txt.offsetWidth;
      txt.innerHTML = textoFase(f); txt.classList.add('mostra');
      barrasAte(k, 0);
      itens.forEach(function (li) { li.classList.toggle('ativa', +li.dataset.k === k); });
      // pré-carrega a próxima fase no vídeo que ficou livre
      if (k + 1 < fases.length) { setTimeout(function () { if (!antigo.classList.contains('ativo')) { antigo.preload = 'auto'; antigo.src = fases[k + 1].video; antigo.poster = fases[k + 1].capa || ''; } }, 450); }
      tocar(); sinc();
    }
    vids.forEach(function (el, i) {
      el.addEventListener('timeupdate', function () { if (i === vAtivo && el.duration) barrasAte(atual, el.currentTime / el.duration); });
      el.addEventListener('ended', function () {
        if (i !== vAtivo) return;
        if (atual < fases.length - 1) irPara(atual + 1);
        else { acabou = true; barrasAte(atual, 1); denovo.hidden = false; fig.classList.add('fim'); sinc(); }
      });
      el.addEventListener('play', sinc); el.addEventListener('pause', sinc);
    });
    function travadoSemQuerer() {      // navegador bloqueou o início automático: o toque só dá play
      if (v().paused && !pausadoCliente && !acabou) { pausadoCliente = false; visivel = true; tocar(); return true; }
      return false;
    }
    fig.querySelector('.st-ant').addEventListener('click', function () {
      if (segurando === 'segurou' || travadoSemQuerer()) return;
      if (v().currentTime > 1.2 && !acabou) irPara(atual, true); else irPara(atual - 1);
    });
    fig.querySelector('.st-prox').addEventListener('click', function () {
      if (segurando === 'segurou' || travadoSemQuerer()) return;
      if (atual < fases.length - 1) irPara(atual + 1);
    });
    // segurar pressionado pausa (como nos Stories); soltar continua
    fig.querySelectorAll('.st-zona').forEach(function (z) {
      var tmr;
      z.addEventListener('pointerdown', function () { segurando = null; tmr = setTimeout(function () { segurando = 'segurou'; v().pause(); }, 260); });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
        z.addEventListener(ev, function () { clearTimeout(tmr); if (segurando === 'segurou') { tocar(); setTimeout(function () { segurando = null; }, 50); } });
      });
    });
    btn.addEventListener('click', function () {
      if (v().paused) { pausadoCliente = false; if (acabou) irPara(0); else tocar(); } else { pausadoCliente = true; v().pause(); }
    });
    denovo.addEventListener('click', function () { pausadoCliente = false; irPara(0, true); });
    fig.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight') { e.preventDefault(); if (atual < fases.length - 1) irPara(atual + 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); irPara(atual - 1); }
      else if (e.key === ' ') { e.preventDefault(); btn.click(); }
    });
    itens.forEach(function (li) {
      li.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); li.click(); } });
      li.addEventListener('click', function () {
        pausadoCliente = false; irPara(+li.dataset.k, true);
        var r = fig.getBoundingClientRect();
        if (r.top < 0 || r.bottom > innerHeight) fig.scrollIntoView({ block: 'center', behavior: reduzir ? 'auto' : 'smooth' });
      });
    });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (ents) {
        ents.forEach(function (e) { visivel = e.isIntersecting; if (visivel) tocar(); else v().pause(); });
      }, { threshold: 0.4 }).observe(fig);
    } else { visivel = true; }
    // primeira fase
    vids[0].src = fases[0].video;
    txt.innerHTML = textoFase(fases[0]); txt.classList.add('mostra');
    itens.forEach(function (li) { li.classList.toggle('ativa', +li.dataset.k === 0); });
    if (fases.length > 1) { vids[1].src = fases[1].video; vids[1].poster = fases[1].capa || ''; }
    barrasAte(0, 0); sinc();
  }

  /* vídeo único (usado só se as etapas não tiverem vídeo próprio) */
  function videoLanche(l) {
    return '<figure class="lanche-video">' +
      '<video muted playsinline loop preload="none" poster="' + esc(l.video_capa) + '" aria-label="Vídeo do preparo do lanche artesanal de churrasco">' +
      '<source src="' + esc(l.video) + '" type="video/mp4"></video>' +
      '<button class="video-botao" type="button" aria-label="Pausar vídeo"><span class="ico-pausa"></span></button>' +
      '</figure>';
  }

  function ativarVideo() {
    var fig = document.querySelector('.lanche-video');
    if (!fig) return;
    var v = fig.querySelector('video'), btn = fig.querySelector('.video-botao'), pausado = false;
    function sinc() { fig.classList.toggle('parado', v.paused); btn.setAttribute('aria-label', v.paused ? 'Reproduzir vídeo' : 'Pausar vídeo'); }
    v.addEventListener('play', sinc); v.addEventListener('pause', sinc);
    btn.addEventListener('click', function () { if (v.paused) { pausado = false; v.play(); } else { pausado = true; v.pause(); } });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting && !pausado) v.play().catch(function () {}); else if (!e.isIntersecting) v.pause(); }); }, { threshold: 0.35 }).observe(fig);
    }
    sinc();
  }

  function abas(d) {
    var html = d.categorias.map(function (c) {
      return '<li><a href="#' + esc(c.id) + '" style="--c1:' + c.cor[0] + ';--c2:' + c.cor[1] + '">' + esc(c.titulo) + '</a></li>';
    }).join('');
    html += '<li><a href="#lanche" style="--c1:#E8572A;--c2:#94220F">Lanches</a></li>';
    document.getElementById('abas').innerHTML = html;
  }

  function rodape(d) {
    var m = d.marca;
    document.getElementById('rodape').innerHTML =
      '<a class="whats" href="' + esc(m.whatsapp_link) + '" rel="noopener">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3Z"/></svg>' +
      '<span>Chamar no WhatsApp<strong>' + esc(m.whatsapp) + '</strong></span></a>' +
      '<p class="aviso">As fotos dos produtos são imagens ilustrativas.</p>' +
      '<p class="marca"><img src="' + esc(m.logo) + '" alt="" width="64" height="64" loading="lazy">' + esc(m.nome) + '</p>';
  }

  function ativarAbas() {
    var links = Array.prototype.slice.call(document.querySelectorAll('#abas a'));
    var mapa = {};
    links.forEach(function (a) { mapa[a.getAttribute('href').slice(1)] = a; });
    function marcar(id) {
      links.forEach(function (a) { a.removeAttribute('aria-current'); });
      var a = mapa[id];
      if (!a) return;
      a.setAttribute('aria-current', 'true');
      var ul = a.closest('ul');
      var alvo = a.offsetLeft - (ul.clientWidth - a.offsetWidth) / 2;
      ul.scrollTo({ left: alvo, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (ents) {
        ents.forEach(function (e) { if (e.isIntersecting) marcar(e.target.id); });
      }, { rootMargin: '-35% 0px -60% 0px' });
      document.querySelectorAll('main section[id]').forEach(function (s) { io.observe(s); });
    }
    links.forEach(function (a) { a.addEventListener('click', function () { marcar(a.getAttribute('href').slice(1)); }); });
  }

  /* ------------------------------------------------------------------ card ampliado (liquid glass)
     Toque na foto: o card "vira" a partir da miniatura e mostra a foto original sem compressão
     (nunca ampliada além do tamanho real, para não perder nitidez), com nome, descrição e preço. */
  function cardProduto() {
    var dlg = document.createElement('dialog');
    dlg.className = 'cartao';
    dlg.setAttribute('aria-labelledby', 'cartao-nome');
    dlg.innerHTML = '<div class="vidro">' +
      '<button class="cartao-fechar" type="button" aria-label="Fechar">&times;</button>' +
      '<figure class="cartao-foto"><img alt="" decoding="async"><figcaption>Imagem ilustrativa</figcaption></figure>' +
      '<div class="cartao-texto"><span class="cartao-cat"></span><h3 id="cartao-nome" class="cartao-nome"></h3>' +
      '<span class="cartao-selo selo" hidden></span><p class="cartao-desc"></p><p class="cartao-porcao"></p>' +
      '<p class="cartao-preco"></p></div></div>';
    document.body.appendChild(dlg);
    var vidro = dlg.querySelector('.vidro'), fig = dlg.querySelector('.cartao-foto'), img = dlg.querySelector('img');
    var reduzir = matchMedia('(prefers-reduced-motion: reduce)').matches;
    var origem = null, pedido = 0, pausados = [], anim = null;

    // fotos grandes: carregadas e decodificadas antes de aparecer (sem travar e sem "flash")
    var cache = {};
    function carregar(src) {
      if (!cache[src]) {
        var im = new Image(); im.decoding = 'async'; im.src = src;
        cache[src] = (im.decode ? im.decode() : new Promise(function (ok) { im.onload = ok; })).then(function () { return im; }, function () { return im; });
      }
      return cache[src];
    }
    // ao encostar o dedo já começa a carregar (antes do clique terminar)
    document.addEventListener('pointerdown', function (e) {
      var b = e.target.closest && e.target.closest('.foto-btn');
      if (b) { var it = REG[+b.dataset.p].it; carregar(it.foto_grande || it.foto); }
    }, { passive: true });
    // e, com a página parada, baixa as demais aos poucos (respeita economia de dados)
    var con = navigator.connection || {};
    if (!con.saveData && !/2g/.test(con.effectiveType || '')) {
      var fila = REG.map(function (r) { return r.it.foto_grande || r.it.foto; });
      var ocioso = window.requestIdleCallback || function (f) { return setTimeout(f, 300); };
      (function proximo() { if (!fila.length) return; ocioso(function () { carregar(fila.shift()).then(proximo); }); })();
    }

    function pausarVideos() {
      pausados = Array.prototype.filter.call(document.querySelectorAll('video'), function (v) { return !v.paused; });
      pausados.forEach(function (v) { v.pause(); });                 // fundo parado = vidro leve
    }
    function retomarVideos() { pausados.forEach(function (v) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }); pausados = []; }

    function abrir(btn) {
      var r = REG[+btn.dataset.p], it = r.it, cat = r.cat, src = it.foto_grande || it.foto, meu = ++pedido;
      origem = btn;
      if (anim) { anim.cancel(); anim = null; }
      dlg.style.setProperty('--cat', getComputedStyle(btn.closest('section')).getPropertyValue('--cat') || '#FF6A1A');
      // limpa a foto anterior ANTES de abrir; a miniatura certa aparece na hora como base
      img.classList.remove('pronta'); img.removeAttribute('src'); img.alt = it.nome;
      fig.style.backgroundImage = 'url("' + it.foto + '")';
      dlg.querySelector('.cartao-cat').textContent = cat.titulo;
      dlg.querySelector('.cartao-nome').textContent = it.nome;
      var selo = dlg.querySelector('.cartao-selo'); selo.hidden = !it.selo; selo.textContent = it.selo || '';
      dlg.querySelector('.cartao-desc').textContent = it.descricao;
      dlg.querySelector('.cartao-porcao').textContent = it.porcao || '';
      dlg.querySelector('.cartao-preco').innerHTML = preco(it.preco);
      pausarVideos();
      document.documentElement.classList.add('travado');
      if (!dlg.open) dlg.showModal();
      carregar(src).then(function () {
        if (meu !== pedido || !dlg.open) return;
        img.src = src;
        requestAnimationFrame(function () { img.classList.add('pronta'); });
      });
      if (!reduzir && vidro.animate) {
        // só transform e opacity (leve para a GPU); o desfoque do vidro entra no fim
        dlg.classList.add('animando');
        var a = btn.getBoundingClientRect(), b = vidro.getBoundingClientRect();
        var dx = (a.left + a.width / 2) - (b.left + b.width / 2), dy = (a.top + a.height / 2) - (b.top + b.height / 2);
        var sc = Math.max(0.2, a.width / b.width);
        anim = vidro.animate([
          { transform: 'translate3d(' + dx + 'px,' + dy + 'px,0) scale(' + sc + ')', opacity: 0.35 },
          { transform: 'translate3d(0,0,0) scale(1)', opacity: 1 }
        ], { duration: 420, easing: 'cubic-bezier(.16,1,.3,1)' });
        anim.onfinish = function () { anim = null; dlg.classList.remove('animando'); };
      }
    }
    function fechar() {
      if (!dlg.open) return;
      if (anim) { anim.cancel(); anim = null; }
      if (!reduzir && vidro.animate) {
        dlg.classList.add('animando', 'saindo');
        anim = vidro.animate([{ transform: 'none', opacity: 1 }, { transform: 'translate3d(0,14px,0) scale(.94)', opacity: 0 }],
          { duration: 200, easing: 'cubic-bezier(.4,0,1,1)' });
        anim.onfinish = function () { anim = null; dlg.close(); };
      } else dlg.close();
    }
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.foto-btn');
      if (b) { e.preventDefault(); abrir(b); }
    });
    dlg.querySelector('.cartao-fechar').addEventListener('click', fechar);
    dlg.addEventListener('click', function (e) { if (e.target === dlg) fechar(); });          // toque fora fecha
    // Esc fecha pelo próprio navegador; ao fechar (de qualquer jeito) limpa tudo e retoma os vídeos
    dlg.addEventListener('close', function () {
      pedido++;
      dlg.classList.remove('animando', 'saindo');
      img.classList.remove('pronta'); img.removeAttribute('src'); fig.style.backgroundImage = '';
      document.documentElement.classList.remove('travado');
      retomarVideos();
      if (origem) origem.focus({ preventScroll: true });
    });
  }

  function montar(d) {
    DADOS = d;
    d.categorias.forEach(function (c, ci) { c.itens.forEach(function (it, ii) { it._ref = ci + '-' + ii; }); });
    var main = document.getElementById('conteudo');
    var html = d.categorias.map(secaoCategoria).join('');
    if (d.lanche) html += secaoLanche(d.lanche, d.categorias.length, ['#E8572A', '#94220F']);
    main.innerHTML = html;
    abas(d); rodape(d); ativarAbas(); cardProduto();
    if (d.lanche && temStories(d.lanche)) ativarStories(d.lanche);
    else if (d.lanche && d.lanche.video) ativarVideo(d.lanche);
    // ponte para o módulo de pedidos (preços e lanches vindos do PDV)
    window.EduCardapio = { dados: d, aplicarPrecos: aplicarPrecos, mostrarLanches: mostrarLanches, ehLanche: ehLanche };
    document.body.classList.add('pronto');
    document.dispatchEvent(new CustomEvent('cardapio:pronto'));
  }

  // abertura: um toque pula direto para o cardápio
  var ab = document.getElementById('abertura');
  if (ab) ab.addEventListener('click', function () { ab.classList.add('fim'); document.body.classList.add('pulou'); });

  fetch('dados/cardapio.json', { cache: 'no-cache' })
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(montar)
    .catch(function () {
      document.getElementById('carregando').textContent =
        'Não foi possível carregar o cardápio. Verifique a conexão e toque aqui para tentar de novo.';
      document.getElementById('carregando').onclick = function () { location.reload(); };
    });
})();
