/* Cardápio digital Edu Espetinhos.
   Todo o conteúdo vem de dados/cardapio.json (o mesmo arquivo que alimenta o vídeo da TV).
   Para atualizar preços, descrições, fotos ou produtos, edite só o JSON. */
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

  function foto(it, cls) {
    if (it.foto) {
      return '<figure class="' + cls + '"><img src="' + esc(it.foto) + '" alt="' + esc(it.nome) + '" loading="lazy" decoding="async" width="360" height="225">' +
        '<figcaption>Imagem ilustrativa</figcaption></figure>';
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

  function itemLinha(it, cat) {
    var desc = esc(it.descricao) + (it.porcao ? '<span class="porcao">' + esc(it.porcao) + '</span>' : '');
    return '<li class="item" style="--c1:' + cat.cor[0] + '">' + foto(it, 'item-foto') +
      '<div class="item-texto"><h3 class="item-nome">' + esc(it.nome) + '</h3>' +
      (it.selo ? '<span class="selo">' + esc(it.selo) + '</span>' : '') +
      '<p class="item-desc">' + desc + '</p></div>' +
      '<p class="item-preco" aria-label="' + brl.format(it.preco) + ' reais">' + preco(it.preco) + '</p></li>';
  }

  function itemDestaque(it, cat) {
    var desc = esc(it.descricao) + (it.porcao ? '<span class="porcao">' + esc(it.porcao) + '</span>' : '');
    return '<li class="destaque" style="--c1:' + cat.cor[0] + '">' + foto(it, 'destaque-foto') +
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
    var cat = { titulo: 'Lanche', cor: cor };
    var idx = String(i + 1).padStart(2, '0');
    var etapas = l.etapas.map(function (e, k) {
      return '<li class="etapa" data-k="' + k + '"' + (e.video_inicio != null ? ' data-t="' + e.video_inicio + '" tabindex="0" role="button" aria-label="Ver no vídeo: ' + esc(e.titulo) + '"' : '') + '>' +
        (l.video ? '' : '<figure class="etapa-foto"><img src="' + esc(e.imagem) + '" alt="" loading="lazy" decoding="async" width="800" height="1000"></figure>') +
        '<div class="etapa-texto"><span class="etapa-num" aria-hidden="true">' + String(k + 1).padStart(2, '0') + '</span>' +
        '<h4 class="etapa-titulo">' + esc(e.titulo) + '</h4>' +
        '<p>' + esc(primeiraMaiuscula(e.texto)) + '</p>' +
        (e.extra ? '<p class="etapa-extra"><strong>+1 espeto extra</strong>' + esc(e.extra) + '</p>' : '') +
        '</div></li>';
    }).join('');
    var opcoes = l.opcoes.map(function (o) {
      return '<li class="opcao" style="--oc:' + o.cor + '"><span class="opcao-rotulo">Lanche com espeto</span>' +
        '<span class="opcao-nome">' + esc(o.nome === 'Picanha' ? 'de Picanha' : o.nome) + '</span>' +
        '<span class="opcao-preco" aria-label="' + brl.format(o.preco) + ' reais">' + preco(o.preco) + '</span></li>';
    }).join('');
    return '<section class="categoria lanche" id="lanche" aria-labelledby="t-lanche">' +
      cabecalho(cat, idx).replace('<h2 class="etiqueta"', '<h2 id="t-lanche" class="etiqueta"') +
      '<h3 class="pergunta">' + esc(l.pergunta) + '</h3>' +
      '<div class="lanche-corpo">' + (l.video ? videoLanche(l) : '<figure class="lanche-foto"><img src="' + esc(l.foto) + '" alt="Lanche artesanal de churrasco aberto" loading="lazy" decoding="async" width="900" height="1125"></figure>') +
      '<ol class="etapas">' + etapas + '</ol></div>' +
      '<h3 class="opcoes-titulo">Escolha o seu</h3><ul class="opcoes">' + opcoes + '</ul>' +
      '</section>';
  }

  /* vídeo do preparo: roda em loop, sem som, só enquanto está na tela; mostra a etapa atual */
  function temSinc(l) { return l.etapas.some(function (e) { return e.video_inicio != null; }); }

  function videoLanche(l) {
    var sinc = temSinc(l);
    var marcas = l.etapas.map(function (e, k) {
      return '<span class="vp-seg" data-k="' + k + '"><i></i></span>';
    }).join('');
    return '<figure class="lanche-video">' +
      '<video muted playsinline loop preload="none" poster="' + esc(l.video_capa) + '" aria-label="Vídeo do preparo do lanche artesanal de churrasco">' +
      '<source src="' + esc(l.video) + '" type="video/mp4"></video>' +
      (sinc ? '<figcaption class="video-etapa" aria-live="off"><span class="ve-num">01</span><span class="ve-tit">' + esc(l.etapas[0].titulo) + '</span></figcaption>' +
      '<div class="video-prog" aria-hidden="true">' + marcas + '</div>' : '') +
      '<button class="video-botao" type="button" aria-label="Pausar vídeo"><span class="ico-pausa"></span></button>' +
      '</figure>';
  }

  function ativarVideo(l) {
    var fig = document.querySelector('.lanche-video');
    if (!fig) return;
    var v = fig.querySelector('video'), btn = fig.querySelector('.video-botao');
    var num = fig.querySelector('.ve-num'), tit = fig.querySelector('.ve-tit');
    var segs = fig.querySelectorAll('.vp-seg i');
    var itens = document.querySelectorAll('.etapa[data-t]');
    var ini = l.etapas.map(function (e) { return e.video_inicio; });
    var fim = l.video_final ? l.video_final.inicio : null;
    var reduzir = matchMedia('(prefers-reduced-motion: reduce)').matches;
    var pausadoPeloCliente = reduzir, atual = -2;

    function etapaEm(t) {
      if (fim != null && t >= fim) return ini.length;
      for (var k = ini.length - 1; k >= 0; k--) if (t >= ini[k]) return k;
      return 0;
    }
    function atualizar() {
      var t = v.currentTime, k = etapaEm(t);
      for (var j = 0; j < segs.length; j++) {
        var a = ini[j], b = j + 1 < ini.length ? ini[j + 1] : (fim != null ? fim : v.duration);
        segs[j].style.transform = 'scaleX(' + Math.max(0, Math.min(1, (t - a) / (b - a))) + ')';
      }
      if (k === atual) return;
      atual = k;
      if (k < ini.length) { num.textContent = String(k + 1).padStart(2, '0'); tit.textContent = l.etapas[k].titulo; fig.classList.remove('final'); }
      else { num.textContent = ''; tit.textContent = l.video_final.titulo; fig.classList.add('final'); }
      itens.forEach(function (li) { li.classList.toggle('ativa', +li.dataset.k === k); });
    }
    var sinc = temSinc(l);
    if (sinc) v.addEventListener('timeupdate', atualizar);
    function tocar() { var p = v.play(); if (p && p.catch) p.catch(function () { fig.classList.add('parado'); }); }
    function sincBotao() {
      var parado = v.paused;
      fig.classList.toggle('parado', parado);
      btn.setAttribute('aria-label', parado ? 'Reproduzir vídeo' : 'Pausar vídeo');
    }
    v.addEventListener('play', sincBotao); v.addEventListener('pause', sincBotao);
    btn.addEventListener('click', function () {
      if (v.paused) { pausadoPeloCliente = false; tocar(); } else { pausadoPeloCliente = true; v.pause(); }
    });
    itens.forEach(function (li) {
      li.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); li.click(); } });
      li.addEventListener('click', function () {
        v.currentTime = +li.dataset.t + 0.05; pausadoPeloCliente = false; tocar();
        if (fig.getBoundingClientRect().top < 0 || fig.getBoundingClientRect().bottom > innerHeight) fig.scrollIntoView({ block: 'center', behavior: reduzir ? 'auto' : 'smooth' });
      });
    });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (ents) {
        ents.forEach(function (e) {
          if (e.isIntersecting) { if (!pausadoPeloCliente) tocar(); } else if (!v.paused) v.pause();
        });
      }, { threshold: 0.35 }).observe(fig);
    } else if (!reduzir) { tocar(); }
    sincBotao(); if (sinc) atualizar();
  }

  function abas(d) {
    var html = d.categorias.map(function (c) {
      return '<li><a href="#' + esc(c.id) + '" style="--c1:' + c.cor[0] + ';--c2:' + c.cor[1] + '">' + esc(c.titulo) + '</a></li>';
    }).join('');
    html += '<li><a href="#lanche" style="--c1:#E8572A;--c2:#94220F">Lanche</a></li>';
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

  function montar(d) {
    var main = document.getElementById('conteudo');
    var html = d.categorias.map(secaoCategoria).join('');
    if (d.lanche) html += secaoLanche(d.lanche, d.categorias.length, ['#E8572A', '#94220F']);
    main.innerHTML = html;
    abas(d); rodape(d); ativarAbas();
    if (d.lanche && d.lanche.video) ativarVideo(d.lanche);
    document.body.classList.add('pronto');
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
