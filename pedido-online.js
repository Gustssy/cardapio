/* ============================================================================
   EDU ESPETINHOS — CHECKOUT ONLINE (PIX + CARTÃO MERCADO PAGO) PARA O CARDÁPIO
   Integra o cardápio (https://gustssy.github.io/cardapio/) às Supabase Edge
   Functions do PDV VF sem alterar o visual nem o dados/cardapio.json da TV.

   Configuração opcional antes do <script>:
     window.PDV_ONLINE_API = 'https://SEU-PROJETO.supabase.co/functions/v1';
   Por padrão aponta direto para o Supabase do PDV VF.
   ============================================================================ */
(function () {
    'use strict';

    const DEFAULT_SUPABASE_FUNCTIONS_URL = 'https://esszyrczuipzmsvkxnwn.supabase.co/functions/v1';
    const STORAGE_CART_KEY = 'edu_cardapio_cart_v1';
    const STORAGE_ORDER_KEY = 'edu_cardapio_active_order_v1';
    const STORAGE_HISTORY_KEY = 'edu_cardapio_orders_v1';
    const STORAGE_PHONE_KEY = 'edu_cardapio_phone_v1';
    const DONENESS_OPTIONS = ['Mal Passado', 'Ao Ponto', 'Bem Passado'];
    const LANCHE_REMOVALS = ['Sem Vinagrete', 'Sem Maionese', 'Sem Queijo'];

    const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
    const fmt = v => brl.format(Number(v || 0));

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }

    function norm(s) {
        return String(s || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
    }

    const LOWER_WORDS = new Set(['de', 'da', 'do', 'com', 'e']);
    /** "Lanche coração " -> "Lanche Coração" (mesma apresentação da lista do cardápio). */
    function displayName(s) {
        return String(s || '').trim().replace(/\s+/g, ' ').split(' ').map((w, i) => {
            const lw = w.toLowerCase();
            return i > 0 && LOWER_WORDS.has(lw) ? lw : lw.charAt(0).toUpperCase() + lw.slice(1);
        }).join(' ');
    }

    const API_BASE = String(window.PDV_ONLINE_API || DEFAULT_SUPABASE_FUNCTIONS_URL).replace(/\/+$/, '');

    const STATUS_REFRESH_MS = 60 * 1000;
    const TERMINAL_STATUSES = ['done', 'canceled', 'rejected_refunded', 'canceled_refunded', 'expired', 'payment_failed'];
    // pedido entregue: a barra some sozinha (sem janela por cima)
    const DONE_BAR_HIDE_MS = Number(window.PDV_ONLINE_DONE_HIDE_MS) || 6000;

    // Rótulos dos status reais (inclui os antigos dos pedidos de teste, para o histórico)
    const STATUS_LABELS = {
        awaiting_payment: 'Aguardando pagamento',
        paid_pending_accept: 'Pago · Aguardando confirmação',
        accepted: 'Em preparo',
        ready: 'Pronto · Retire no balcão',
        done: 'Entregue',
        canceled: 'Cancelado',
        rejected_refunded: 'Recusado · Estornado',
        canceled_refunded: 'Cancelado · Estornado',
        expired: 'Pix expirado',
        payment_failed: 'Pagamento não concluído',
        pending: 'Aguardando confirmação',
        waiting_payment: 'Aguardando pagamento',
        seen: 'Recebido',
        preparing: 'Em preparo'
    };
    // o servidor grava "PIX", "Crédito" ou "Débito"
    const PAYMENT_METHOD_LABELS = { pix: 'Pix', credito: 'Cartão de crédito', debito: 'Cartão de débito', credit_card: 'Cartão de crédito', debit_card: 'Cartão de débito' };
    const paymentMethodLabel = m => PAYMENT_METHOD_LABELS[norm(m).replace(/ /g, '_')] || (m ? String(m) : '');
    const PAYMENT_STATUS_LABELS = {
        approved: 'Pagamento aprovado', pending: 'Pagamento pendente', in_process: 'Pagamento em análise',
        rejected: 'Pagamento recusado', cancelled: 'Pagamento cancelado', refunded: 'Valor estornado', manual: 'Pago no balcão'
    };
    const statusLabel = st => STATUS_LABELS[st] || 'Em andamento';
    function isTerminal(st) { return TERMINAL_STATUSES.includes(st); }

    const state = {
        open: false,          // pode pedir agora (feira aberta E vendas online ativas)
        feiraOpen: false,
        pausedMessage: '',
        statusCheckedAt: 0,
        feira: null,
        mpPublicKey: '',
        pixEnabled: false,
        cardEnabled: false,
        pricing: null,        // regra de preço por forma de pagamento (vem do servidor)
        pdvProducts: [],
        cart: [],
        activeOrder: null, // { orderId, accessToken, lastData }
        pollTimer: null,
        countdownTimer: null,
        brickController: null,
        mpSdkPromise: null
    };

    try {
        const savedCart = JSON.parse(localStorage.getItem(STORAGE_CART_KEY) || '[]');
        if (Array.isArray(savedCart)) state.cart = savedCart;
    } catch (e) {}

    try {
        const savedOrder = JSON.parse(localStorage.getItem(STORAGE_ORDER_KEY) || 'null');
        if (savedOrder && savedOrder.orderId && savedOrder.accessToken) state.activeOrder = savedOrder;
    } catch (e) {}

    function saveCart() {
        try { localStorage.setItem(STORAGE_CART_KEY, JSON.stringify(state.cart)); } catch (e) {}
    }

    function saveActiveOrder() {
        try {
            if (state.activeOrder) localStorage.setItem(STORAGE_ORDER_KEY, JSON.stringify(state.activeOrder));
            else localStorage.removeItem(STORAGE_ORDER_KEY);
        } catch (e) {}
    }

    // --- Meus pedidos (neste aparelho) ---
    // Cada pedido feito aqui guarda o próprio token de acesso; a consulta continua passando pelo
    // order-status, que só responde com o token certo. Nada de pedido de terceiros.
    const HISTORY_MAX = 40;
    state.history = [];
    try {
        const savedHistory = JSON.parse(localStorage.getItem(STORAGE_HISTORY_KEY) || '[]');
        if (Array.isArray(savedHistory)) state.history = savedHistory.filter(h => h && h.orderId && h.accessToken);
    } catch (e) {}

    function saveHistory() {
        try { localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(state.history.slice(0, HISTORY_MAX))); } catch (e) {}
    }

    /** Só o necessário para exibir o histórico (o QR Code do Pix não fica guardado). */
    function historySnapshot(data) {
        if (!data) return null;
        return {
            orderId: data.orderId,
            status: data.status,
            paymentStatus: data.paymentStatus || null,
            paymentMethod: data.paymentMethod || null,
            total: Number(data.total || 0),
            items: Array.isArray(data.items) ? data.items.map(it => ({
                name: it.name, qty: it.qty, price: it.price,
                addons: (it.addons || []).map(a => ({ name: a.name, qty: a.qty, price: a.price })),
                observation: it.observation || ''
            })) : [],
            clientName: data.clientName || '',
            pagerNumber: data.pagerNumber || null,
            isViagem: Boolean(data.isViagem),
            createdAt: data.createdAt || null,
            doneAt: data.doneAt || null
        };
    }

    function rememberOrder(orderId, accessToken, data) {
        if (!orderId || !accessToken) return;
        let entry = state.history.find(h => h.orderId === orderId);
        if (!entry) {
            entry = { orderId, accessToken, savedAt: new Date().toISOString(), last: null };
            state.history.unshift(entry);
        }
        const snap = historySnapshot(data);
        if (snap && snap.status) {
            const prev = entry.last || {};
            if (!snap.items.length && prev.items) snap.items = prev.items;
            if (!snap.createdAt) snap.createdAt = prev.createdAt || entry.savedAt;
            entry.last = snap;
        }
        saveHistory();
    }

    // preços ficam ocultos até o PDV responder (no máximo 4 s; depois valem os do JSON)
    document.documentElement.classList.add('po-precos-sync');
    setTimeout(revealPrices, 4000);

    // pedido em andamento de versões anteriores entra no histórico
    if (state.activeOrder) rememberOrder(state.activeOrder.orderId, state.activeOrder.accessToken, state.activeOrder.lastData);

    const NAME_ALIASES = {
        'medalhao bovino': ['med carne', 'medalhao carne', 'medalhao bovino'],
        'medalhao de frango': ['med frango', 'medalhao frango', 'medalhao de frango'],
        'medalhao de abobrinha': ['med abobrinha', 'medalhao abobrinha', 'medalhao de abobrinha'],
        'pao de alho': ['pao d alho', 'pao de alho', 'pao alho']
    };

    function matchPdvProduct(name, pdvId) {
        if (pdvId) {
            const byId = state.pdvProducts.find(p => String(p.id) === String(pdvId));
            if (byId) return byId;
        }
        const target = norm(name);
        if (!target) return null;
        const candidates = NAME_ALIASES[target] || [target];
        for (const cand of candidates) {
            const exact = state.pdvProducts.find(p => norm(p.name) === cand);
            if (exact) return exact;
        }
        return (
            state.pdvProducts.find(p => {
                const n = norm(p.name);
                return n.endsWith(` ${target}`) || n === `espeto ${target}` || n === `espeto de ${target}`;
            }) ||
            null
        );
    }

    /**
     * Preços atuais de um produto: price = cartão (referência), pix = com desconto.
     * Os valores vêm prontos do servidor (mesma regra da cobrança); a sacola sempre usa os do
     * catálogo ao vivo, e o que foi salvo no item só vale se o produto não estiver no catálogo.
     */
    function livePrices(productId, fallback) {
        const p = state.pdvProducts.find(x => String(x.id) === String(productId));
        const card = Number(p ? p.price : (fallback && fallback.price) || 0);
        const pixRaw = p ? p.pixPrice : (fallback && fallback.pixPrice);
        const pix = Number(pixRaw != null ? pixRaw : card);
        return { card, pix: pix > 0 && pix < card ? pix : card };
    }

    const cents = v => Math.round(Number(v) * 100) / 100;

    function cartLineUnit(item) {
        const u = livePrices(item.productId, item);
        let card = u.card;
        let pix = u.pix;
        for (const a of item.addons || []) {
            const ap = livePrices(a.productId, a);
            card += ap.card * Number(a.qty || 1);
            pix += ap.pix * Number(a.qty || 1);
        }
        return { card: cents(card), pix: cents(pix) };
    }

    /** total = no cartão; pixTotal = no Pix; pixSaving = economia pagando no Pix. */
    function getCartTotals() {
        let qty = 0;
        let total = 0;
        let pixTotal = 0;
        for (const item of state.cart) {
            const u = cartLineUnit(item);
            const q = Number(item.qty || 1);
            qty += q;
            total += u.card * q;
            pixTotal += u.pix * q;
        }
        total = cents(total);
        pixTotal = cents(pixTotal);
        const pixSaving = cents(Math.max(0, total - pixTotal));
        const pixSavingPct = total > 0 && pixSaving > 0 ? Math.round((pixSaving / total) * 1000) / 10 : 0;
        return { qty, total, pixTotal, pixSaving, pixSavingPct };
    }

    function fmtPct(v) {
        return `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
    }

    /** "ou R$ X no Pix (−Y%)" — só aparece quando o Pix é realmente mais barato. */
    function pixTagHtml(card, pix, qty = 1) {
        const c = cents(card * qty);
        const p = cents(pix * qty);
        if (!(p > 0 && p < c)) return '';
        const pct = Math.round(((c - p) / c) * 1000) / 10;
        return `<p class="po-pix-tag"><strong>${fmt(p)} no Pix</strong> <span>economize ${fmt(c - p)} (−${fmtPct(pct)})</span></p>`;
    }

    // --- UI Containers ---
    let floatingWrap, modalBackdrop, modalBox;

    function ensureUiShell() {
        if (floatingWrap) return;

        floatingWrap = document.createElement('div');
        floatingWrap.className = 'po-floating-wrap';
        // Esconde a barra na tela de capa (topo da página); aparece ao rolar até os produtos
        const syncCoverVisibility = () => {
            floatingWrap.classList.toggle('na-capa', window.scrollY < window.innerHeight * 0.6);
        };
        window.addEventListener('scroll', syncCoverVisibility, { passive: true });
        window.addEventListener('resize', syncCoverVisibility);
        syncCoverVisibility();
        document.body.appendChild(floatingWrap);

        modalBackdrop = document.createElement('div');
        modalBackdrop.className = 'po-modal-backdrop';
        modalBackdrop.innerHTML = '<div class="po-modal" role="dialog" aria-modal="true"></div>';
        modalBackdrop.addEventListener('click', e => {
            if (e.target === modalBackdrop) closeModal();
        });
        document.body.appendChild(modalBackdrop);
        modalBox = modalBackdrop.querySelector('.po-modal');
    }

    function openModal(html) {
        ensureUiShell();
        unmountCardBrick();
        modalBox.innerHTML = html;
        modalBackdrop.classList.add('open');
        document.documentElement.classList.add('travado');
    }

    function closeModal() {
        unmountCardBrick();
        if (state.countdownTimer) { clearInterval(state.countdownTimer); state.countdownTimer = null; }
        if (modalBackdrop) modalBackdrop.classList.remove('open');
        document.documentElement.classList.remove('travado');
    }

    function renderFloatingBar() {
        ensureUiShell();
        const { qty, total, pixTotal, pixSaving } = getCartTotals();
        const parts = [];

        if (state.activeOrder && state.activeOrder.orderId) {
            const st = state.activeOrder.lastData ? state.activeOrder.lastData.status : 'awaiting_payment';
            parts.push(`
                <button type="button" class="po-floating-btn tracker" id="po-open-tracker">
                    <span>Pedido #${esc(state.activeOrder.orderId.slice(-6).toUpperCase())} · ${esc(statusLabel(st))}</span>
                    <span class="po-pill-count">Acompanhar</span>
                </button>
            `);
        }

        if (state.open && qty > 0) {
            parts.push(`
                <button type="button" class="po-floating-btn cart" id="po-open-cart">
                    <span>Ver sacola <span class="po-pill-count">${qty} ${qty === 1 ? 'item' : 'itens'}</span></span>
                    <span class="po-floating-total">${fmt(total)}${pixSaving > 0 ? `<small>${fmt(pixTotal)} no Pix</small>` : ''}</span>
                </button>
            `);
        }

        floatingWrap.innerHTML = parts.join('');
        const cartBtn = document.getElementById('po-open-cart');
        if (cartBtn) cartBtn.addEventListener('click', openCartModal);
        const trackBtn = document.getElementById('po-open-tracker');
        if (trackBtn) trackBtn.addEventListener('click', openTrackerModal);
    }

    /** Identificador da tentativa de compra (o servidor usa para não cobrar duas vezes). */
    function newCheckoutId() {
        const bytes = new Uint8Array(20);
        (window.crypto || window.msCrypto).getRandomValues(bytes);
        return 'chk_' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }

    const wait = ms => new Promise(r => setTimeout(r, ms));

    /** Consulta o estado ao vivo (feira aberta, vendas online pausadas, estoque). */
    async function refreshCatalogStatus() {
        try {
            const res = await fetch(`${API_BASE}/catalog-status`, { cache: 'no-store' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            const wasOpen = state.open;
            state.open = Boolean(data.open);
            state.feiraOpen = data.feiraOpen !== undefined ? Boolean(data.feiraOpen) : Boolean(data.open);
            state.pausedMessage = (data.onlineSales && data.onlineSales.message) || '';
            state.feira = data.feira || null;
            state.mpPublicKey = data.mpPublicKey || '';
            state.pixEnabled = Boolean(data.pixEnabled);
            state.cardEnabled = Boolean(data.cardEnabled);
            state.pricing = data.pricing || null;
            state.pdvProducts = Array.isArray(data.products) ? data.products : [];
            state.statusCheckedAt = Date.now();
            state.catalogFailed = false;
            document.body.classList.toggle('po-orders-off', !state.open);
            // menu na tela: reaplica preços/lanches do PDV (podem ter mudado) e os botões
            if (menuReady()) enhanceMenuDom();
            else if (wasOpen !== state.open) renderBanner();
            return true;
        } catch (e) {
            // sem resposta: mantém o último estado conhecido (o servidor bloqueia de qualquer forma)
            // e mostra os preços do JSON, se ainda não houver os do PDV
            state.catalogFailed = true;
            if (menuReady()) revealPrices();
            return false;
        }
    }

    function menuReady() {
        return document.body.classList.contains('pronto') || Boolean(document.querySelector('#conteudo li.item'));
    }

    function renderBanner() {
        const topo = document.querySelector('header.topo');
        if (!topo) return;
        let banner = document.getElementById('po-status-banner');
        const pixBanner = state.open && state.pricing && state.pricing.enabled && Number(state.pricing.theoreticalPixDiscountPct) > 0;
        if (!banner && state.open && !pixBanner) return;
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'po-status-banner';
            topo.insertAdjacentElement('afterend', banner);
        }
        if (state.open) {
            // recebendo pedidos: só o aviso da vantagem do Pix (se houver), sem "Feira aberta"
            const pct = state.pricing && state.pricing.enabled ? Number(state.pricing.theoreticalPixDiscountPct || 0) : 0;
            if (pct > 0) {
                banner.className = 'po-banner is-pix';
                banner.innerHTML = `<span>💚 Pague no <strong>Pix</strong> e economize cerca de ${fmtPct(Math.floor(pct * 10) / 10)} · os preços exibidos são no cartão</span>`;
            } else {
                banner.remove();
            }
            return;
        }
        if (state.feiraOpen) {
            banner.className = 'po-banner is-closed';
            banner.innerHTML = `<span>Pedidos online temporariamente pausados${state.pausedMessage ? ` · ${esc(state.pausedMessage)}` : ''}</span>`;
        } else {
            banner.className = 'po-banner is-closed';
            banner.innerHTML = '<span>Cardápio para consulta · Pedidos online abrem durante a feira</span>';
        }
    }

    /** Preços do PDV no cardápio + lista de lanches da categoria "Lanches" do PDV. */
    let lastLanchesSig = null;
    function syncMenuWithPdv() {
        const api = window.EduCardapio;
        if (!api || !state.pdvProducts.length) return false;
        api.aplicarPrecos(it => {
            const p = matchPdvProduct(it.nome, it.pdv_id);
            return p ? p.price : null;
        });
        const lanches = state.pdvProducts.filter(p => norm(p.category) === 'lanches');
        const sig = JSON.stringify(lanches.map(p => [p.id, p.name, p.price, p.available]));
        if (lanches.length && sig !== lastLanchesSig && api.mostrarLanches(lanches)) lastLanchesSig = sig;
        return true;
    }

    function revealPrices() { document.documentElement.classList.remove('po-precos-sync'); }

    function enhanceMenuDom() {
        renderBanner();
        renderFloatingBar();
        renderMyOrdersButton();
        if (syncMenuWithPdv() || state.catalogFailed) revealPrices();
        if (!state.open) return;

        // Injeta botões "+ Pedir" nos espetos e lanches renderizados pelo cardápio
        const cards = document.querySelectorAll('#conteudo li.item, #conteudo li.destaque, #conteudo li.lanche-item[data-pdv-id]');
        cards.forEach(card => {
            if (card.querySelector('.po-add-btn')) return;
            const nameEl = card.querySelector('.item-nome');
            if (!nameEl) return;
            const itemName = nameEl.textContent.trim();
            const pdvProd = card.classList.contains('lanche-item')
                ? state.pdvProducts.find(p => String(p.id) === card.dataset.pdvId)
                : matchPdvProduct(itemName, card.dataset.pdvId);
            if (!pdvProd) return;

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `po-add-btn${pdvProd.available ? '' : ' is-out'}`;
            btn.disabled = !pdvProd.available;
            btn.textContent = pdvProd.available ? '+ Pedir' : 'Esgotado';
            const isLancheCard = card.classList.contains('lanche-item');
            btn.addEventListener('click', e => {
                e.stopPropagation();
                if (isLancheCard && pdvProd.isCustomizable && /^lanche\b/.test(norm(pdvProd.name))) openLancheModal(pdvProd);
                else openItemModal(pdvProd);
            });

            const textWrap = card.querySelector('.li-rodape') || card.querySelector('.item-texto, .destaque-texto');
            if (textWrap) textWrap.appendChild(btn);
            else card.appendChild(btn);
        });
    }

    // --- Modal de Item (Espeto / Produto simples) ---
    function openItemModal(product) {
        let qty = 1;
        const selectedVars = new Set();

        function draw() {
            const isMeat = !/pao|queijo|mussarela|abobrinha|bebida|refri|agua|cerveja/i.test(norm(product.name));
            openModal(`
                <div class="po-modal-head">
                    <h3>${esc(product.name)}</h3>
                    <button type="button" class="po-close" id="po-m-close" aria-label="Fechar">✕</button>
                </div>
                <p style="margin:0 0 4px;color:#F6C552;font-weight:800;font-size:1.1rem;">${fmt(product.price)} <small class="po-card-note">no cartão</small></p>
                <div id="po-item-pix">${pixTagHtml(product.price, product.pixPrice ?? product.price, qty)}</div>
                ${isMeat ? `
                    <div class="po-field">
                        <label>Ponto da carne (opcional)</label>
                        <div class="po-chips" id="po-doneness-chips">
                            ${DONENESS_OPTIONS.map(opt => `<button type="button" class="po-chip${selectedVars.has(opt) ? ' active' : ''}" data-var="${esc(opt)}">${esc(opt)}</button>`).join('')}
                        </div>
                    </div>
                ` : ''}
                <div class="po-field">
                    <label>Observação do item (opcional)</label>
                    <input type="text" id="po-item-obs" class="po-input" maxlength="140" placeholder="Ex.: sem farofa, bem assado...">
                </div>
                <div class="po-qty-row">
                    <strong>Quantidade</strong>
                    <div class="po-qty-ctrl">
                        <button type="button" id="po-qty-minus">−</button>
                        <strong id="po-qty-val">${qty}</strong>
                        <button type="button" id="po-qty-plus">+</button>
                    </div>
                </div>
                <button type="button" class="po-btn-primary" id="po-confirm-item">
                    Adicionar à sacola · ${fmt(product.price * qty)}
                </button>
            `);

            document.getElementById('po-m-close').onclick = closeModal;
            document.querySelectorAll('#po-doneness-chips .po-chip').forEach(ch => {
                ch.onclick = () => {
                    const v = ch.dataset.var;
                    if (selectedVars.has(v)) selectedVars.delete(v);
                    else { DONENESS_OPTIONS.forEach(o => selectedVars.delete(o)); selectedVars.add(v); }
                    document.querySelectorAll('#po-doneness-chips .po-chip').forEach(b => b.classList.toggle('active', selectedVars.has(b.dataset.var)));
                };
            });
            document.getElementById('po-qty-minus').onclick = () => { if (qty > 1) { qty--; updateQty(); } };
            document.getElementById('po-qty-plus').onclick = () => { if (qty < Math.min(20, product.stock || 20)) { qty++; updateQty(); } };

            function updateQty() {
                document.getElementById('po-qty-val').textContent = String(qty);
                document.getElementById('po-confirm-item').textContent = `Adicionar à sacola · ${fmt(product.price * qty)}`;
                document.getElementById('po-item-pix').innerHTML = pixTagHtml(product.price, product.pixPrice ?? product.price, qty);
            }

            document.getElementById('po-confirm-item').onclick = () => {
                const obs = (document.getElementById('po-item-obs').value || '').trim();
                state.cart.push({
                    productId: product.id,
                    name: product.name,
                    price: product.price,
                    pixPrice: product.pixPrice ?? product.price,
                    qty,
                    variations: [...selectedVars],
                    addons: [],
                    observation: obs
                });
                saveCart();
                closeModal();
                renderFloatingBar();
            };
        }
        draw();
    }

    // --- Modal "Escolha seu lanche": o cliente já escolheu o lanche na lista; aqui só personaliza
    // (ponto, retirar ingredientes, +1 espeto extra). Preço e estoque são revalidados no servidor.
    function openLancheModal(product) {
        const selectedLanche = product;
        let extraEspetoId = '';
        let qty = 1;
        const selectedVars = new Set();
        const espetosDisponiveis = state.pdvProducts.filter(p =>
            p.available && norm(p.category) === 'espetos'
        );

        function calcUnit() {
            const extra = espetosDisponiveis.find(p => String(p.id) === String(extraEspetoId));
            return Number(selectedLanche.price || 0) + (extra ? Number(extra.price || 0) : 0);
        }
        function calcPixUnit() {
            const extra = espetosDisponiveis.find(p => String(p.id) === String(extraEspetoId));
            const pixOf = p => Number(p.pixPrice ?? p.price ?? 0);
            return pixOf(selectedLanche) + (extra ? pixOf(extra) : 0);
        }

        openModal(`
            <div class="po-modal-head">
                <h3>${esc(displayName(selectedLanche.name))}</h3>
                <button type="button" class="po-close" id="po-m-close" aria-label="Fechar">✕</button>
            </div>
            <p style="margin:0 0 4px;color:#F6C552;font-weight:800;font-size:1.1rem;">${fmt(selectedLanche.price)} <small class="po-card-note">no cartão</small></p>
            <div id="po-lanche-pix">${pixTagHtml(calcUnit(), calcPixUnit(), qty)}</div>
            <p style="margin:0 0 14px;font-size:0.86rem;color:rgba(245,242,237,0.72);">Pão francês, vinagrete artesanal, mussarela maçaricada e maionese de churrasco. Personalize se quiser:</p>
            <div class="po-field">
                <label>Espeto extra no lanche (opcional — até 1)</label>
                <select id="po-lanche-extra" class="po-select">
                    <option value="">Sem espeto extra</option>
                    ${espetosDisponiveis.map(p => `<option value="${esc(p.id)}">+ ${esc(p.name.trim())} (+ ${fmt(p.price)}${p.pixPrice != null && p.pixPrice < p.price ? ` · Pix ${fmt(p.pixPrice)}` : ''})</option>`).join('')}
                </select>
            </div>
            <div class="po-field">
                <label>Ponto e preferências (opcional)</label>
                <div class="po-chips" id="po-lanche-chips">
                    ${[...DONENESS_OPTIONS, ...LANCHE_REMOVALS].map(opt => `<button type="button" class="po-chip" data-var="${esc(opt)}">${esc(opt)}</button>`).join('')}
                </div>
            </div>
            <div class="po-field">
                <label>Observação (opcional)</label>
                <input type="text" id="po-lanche-obs" class="po-input" maxlength="140" placeholder="Algum detalhe no preparo?">
            </div>
            <div class="po-qty-row">
                <strong>Quantidade</strong>
                <div class="po-qty-ctrl">
                    <button type="button" id="po-qty-minus">−</button>
                    <strong id="po-qty-val">1</strong>
                    <button type="button" id="po-qty-plus">+</button>
                </div>
            </div>
            <button type="button" class="po-btn-primary" id="po-confirm-lanche" ${selectedLanche && selectedLanche.available ? '' : 'disabled'}>
                Adicionar à sacola · ${fmt(calcUnit() * qty)}
            </button>
        `);

        function refreshBtn() {
            document.getElementById('po-qty-val').textContent = String(qty);
            const btn = document.getElementById('po-confirm-lanche');
            btn.disabled = !(selectedLanche && selectedLanche.available);
            btn.textContent = `Adicionar à sacola · ${fmt(calcUnit() * qty)}`;
            const pixEl = document.getElementById('po-lanche-pix');
            if (pixEl) pixEl.innerHTML = pixTagHtml(calcUnit(), calcPixUnit(), qty);
        }

        document.getElementById('po-m-close').onclick = closeModal;
        document.getElementById('po-lanche-extra').onchange = e => {
            extraEspetoId = e.target.value;
            refreshBtn();
        };
        document.querySelectorAll('#po-lanche-chips .po-chip').forEach(ch => {
            ch.onclick = () => {
                const v = ch.dataset.var;
                if (selectedVars.has(v)) selectedVars.delete(v);
                else {
                    if (DONENESS_OPTIONS.includes(v)) DONENESS_OPTIONS.forEach(o => selectedVars.delete(o));
                    selectedVars.add(v);
                }
                document.querySelectorAll('#po-lanche-chips .po-chip').forEach(b => b.classList.toggle('active', selectedVars.has(b.dataset.var)));
            };
        });
        document.getElementById('po-qty-minus').onclick = () => { if (qty > 1) { qty--; refreshBtn(); } };
        document.getElementById('po-qty-plus').onclick = () => { if (qty < 10) { qty++; refreshBtn(); } };
        document.getElementById('po-confirm-lanche').onclick = () => {
            if (!selectedLanche || !selectedLanche.available) return;
            const extra = espetosDisponiveis.find(p => String(p.id) === String(extraEspetoId));
            const obs = (document.getElementById('po-lanche-obs').value || '').trim();

            state.cart.push({
                productId: selectedLanche.id,
                name: displayName(selectedLanche.name),
                price: selectedLanche.price,
                pixPrice: selectedLanche.pixPrice ?? selectedLanche.price,
                qty,
                variations: [...selectedVars],
                addons: extra ? [{ productId: extra.id, name: extra.name.trim(), price: extra.price, pixPrice: extra.pixPrice ?? extra.price, qty: 1 }] : [],
                observation: obs
            });
            saveCart();
            closeModal();
            renderFloatingBar();
        };
    }

    // --- Modal da Sacola + Checkout ---
    function openCartModal() {
        const { total, pixTotal, pixSaving, pixSavingPct } = getCartTotals();
        if (state.cart.length === 0) {
            closeModal();
            renderFloatingBar();
            return;
        }

        const bebidasDisponiveis = state.pdvProducts.filter(p => p.available && norm(p.category) === 'bebidas');

        openModal(`
            <div class="po-modal-head">
                <h3>Sua Sacola</h3>
                <button type="button" class="po-close" id="po-m-close" aria-label="Fechar">✕</button>
            </div>
            <div class="po-cart-list">
                ${state.cart.map((it, idx) => {
                    const sub = cartLineUnit(it).card * it.qty;
                    return `
                        <div class="po-cart-item">
                            <div>
                                <strong>${it.qty}x ${esc(it.name)}</strong>
                                ${(it.addons || []).map(a => `<small>+ ${a.qty}x ${esc(a.name)}</small>`).join('')}
                                ${(it.variations || []).length ? `<small>${esc(it.variations.join(' · '))}</small>` : ''}
                                ${it.observation ? `<small>Obs: ${esc(it.observation)}</small>` : ''}
                            </div>
                            <div style="text-align:right;flex-shrink:0;">
                                <div style="font-weight:700;">${fmt(sub)}</div>
                                <button type="button" data-rm="${idx}" style="margin-top:4px;background:none;border:none;color:#fca5a5;cursor:pointer;font-size:0.78rem;">Remover</button>
                            </div>
                        </div>
                    `;
                }).join('')}
            </div>

            ${bebidasDisponiveis.length > 0 ? `
                <div class="po-field">
                    <label>Adicionar bebida gelada</label>
                    <div class="po-chips">
                        ${bebidasDisponiveis.map(b => `<button type="button" class="po-chip" data-add-drink="${esc(b.id)}">+ ${esc(b.name.trim())} (${fmt(b.price)}${b.pixPrice != null && b.pixPrice < b.price ? ` · Pix ${fmt(b.pixPrice)}` : ''})</button>`).join('')}
                    </div>
                </div>
            ` : ''}

            <div class="po-field">
                <label>Seu nome *</label>
                <input type="text" id="po-client-name" class="po-input" placeholder="Ex.: João Silva" required>
            </div>
            <div class="po-field">
                <label>WhatsApp (com DDD) *</label>
                <input type="tel" id="po-client-phone" class="po-input" placeholder="(11) 99999-9999" required>
            </div>
            <div class="po-field">
                <label>Observação geral (opcional)</label>
                <input type="text" id="po-order-obs" class="po-input" maxlength="200" placeholder="Ex.: entregar tudo junto...">
            </div>
            <label style="display:flex;align-items:center;gap:8px;margin-bottom:14px;cursor:pointer;font-size:0.9rem;">
                <input type="checkbox" id="po-is-viagem">
                <span>Embalar para viagem</span>
            </label>

            <div id="po-checkout-error" class="po-error" style="display:none;"></div>

            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-size:1.05rem;">
                <span>Total no cartão</span>
                <strong style="font-size:1.1rem;">${fmt(total)}</strong>
            </div>
            ${pixSaving > 0 ? `
                <div class="po-pix-highlight">
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                        <span>Total no <strong>Pix</strong></span>
                        <strong style="color:#34d399;font-size:1.25rem;">${fmt(pixTotal)}</strong>
                    </div>
                    <small>Pagando no Pix você economiza ${fmt(pixSaving)} (−${fmtPct(pixSavingPct)})</small>
                </div>
            ` : ''}

            <button type="button" class="po-btn-primary" id="po-go-payment">Escolher Pagamento</button>
        `);

        document.getElementById('po-m-close').onclick = closeModal;
        modalBox.querySelectorAll('[data-rm]').forEach(btn => {
            btn.onclick = () => {
                state.cart.splice(Number(btn.dataset.rm), 1);
                saveCart();
                renderFloatingBar();
                if (state.cart.length === 0) closeModal();
                else openCartModal();
            };
        });
        modalBox.querySelectorAll('[data-add-drink]').forEach(btn => {
            btn.onclick = () => {
                const drink = bebidasDisponiveis.find(b => String(b.id) === btn.dataset.addDrink);
                if (!drink) return;
                const existing = state.cart.find(it => String(it.productId) === String(drink.id) && (!it.addons || it.addons.length === 0));
                if (existing) existing.qty += 1;
                else state.cart.push({ productId: drink.id, name: drink.name.trim(), price: drink.price, pixPrice: drink.pixPrice ?? drink.price, qty: 1, variations: [], addons: [], observation: '' });
                saveCart();
                renderFloatingBar();
                openCartModal();
            };
        });

        document.getElementById('po-go-payment').onclick = async function () {
            const clientName = document.getElementById('po-client-name').value.trim();
            const clientPhone = document.getElementById('po-client-phone').value.trim();
            try { if (clientPhone) localStorage.setItem(STORAGE_PHONE_KEY, clientPhone); } catch (e) {}
            const observation = document.getElementById('po-order-obs').value.trim();
            const isViagem = document.getElementById('po-is-viagem').checked;
            const errEl = document.getElementById('po-checkout-error');

            if (clientName.length < 2) {
                errEl.textContent = 'Informe seu nome para identificar o pedido.';
                errEl.style.display = 'block';
                return;
            }
            if (clientPhone.replace(/\D/g, '').length < 10) {
                errEl.textContent = 'Informe um WhatsApp válido com DDD.';
                errEl.style.display = 'block';
                return;
            }
            // confere ao vivo antes de ir para o pagamento (a página pode estar aberta há muito tempo)
            this.disabled = true;
            await refreshCatalogStatus();
            this.disabled = false;
            if (!state.open) {
                errEl.textContent = state.feiraOpen
                    ? (state.pausedMessage || 'Os pedidos online estão temporariamente pausados. Seu carrinho continua salvo.')
                    : 'Estamos fechados no momento. Seu carrinho continua salvo.';
                errEl.style.display = 'block';
                return;
            }
            openPaymentModal({ clientName, clientPhone, observation, isViagem });
        };
    }

    function loadMercadoPagoSdk() {
        if (window.MercadoPago) return Promise.resolve(window.MercadoPago);
        if (state.mpSdkPromise) return state.mpSdkPromise;
        state.mpSdkPromise = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'https://sdk.mercadopago.com/js/v2';
            s.onload = () => resolve(window.MercadoPago);
            s.onerror = () => reject(new Error('Não foi possível carregar o SDK do Mercado Pago.'));
            document.head.appendChild(s);
        });
        return state.mpSdkPromise;
    }

    function unmountCardBrick() {
        if (state.brickController && typeof state.brickController.unmount === 'function') {
            try { state.brickController.unmount(); } catch (e) {}
        }
        state.brickController = null;
    }

    function openPaymentModal(customer) {
        const { total, pixTotal, pixSaving, pixSavingPct } = getCartTotals();
        let method = 'pix';

        openModal(`
            <div class="po-modal-head">
                <h3 id="po-pay-title">Pagamento · ${fmt(pixTotal)}</h3>
                <button type="button" class="po-close" id="po-m-close" aria-label="Fechar">✕</button>
            </div>
            <div class="po-pay-tabs">
                <button type="button" class="po-pay-tab active" id="po-tab-pix">Pix · ${fmt(pixTotal)}${pixSaving > 0 ? ` <span class="po-tab-badge">−${fmtPct(pixSavingPct)}</span>` : ''}</button>
                <button type="button" class="po-pay-tab" id="po-tab-card" ${state.cardEnabled ? '' : 'disabled'}>Cartão · ${fmt(total)}</button>
            </div>
            <div id="po-pay-error" class="po-error" style="display:none;"></div>
            <div id="po-pay-area"></div>
        `);

        document.getElementById('po-m-close').onclick = closeModal;
        const payArea = document.getElementById('po-pay-area');
        const errEl = document.getElementById('po-pay-error');

        function showErr(msg) {
            errEl.textContent = msg;
            errEl.style.display = 'block';
        }

        // Uma tentativa de compra = um checkoutId. Reenvios (rede instável, duplo toque) usam o
        // mesmo id e o servidor devolve o mesmo pedido, sem cobrar de novo. Só uma recusa
        // definitiva gera um id novo para a próxima tentativa.
        let checkoutId = newCheckoutId();

        async function submitOrder(extra) {
            for (let attempt = 0; attempt < 3; attempt++) {
                let res;
                let data = {};
                try {
                    res = await fetch(`${API_BASE}/create-order`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        // expectedTotal: o servidor recusa (sem cobrar) se o preço mudou desde a exibição
                        body: JSON.stringify({ ...customer, ...extra, items: state.cart, checkoutId })
                    });
                    data = await res.json().catch(() => ({}));
                } catch (netErr) {
                    if (attempt < 2) { await wait(1500 * (attempt + 1)); continue; }
                    throw new Error('Sem conexão. Verifique a internet e toque de novo — você não será cobrado duas vezes.');
                }
                if (res.ok) return data;
                if (data.retryable && attempt < 2) { await wait(2000 * (attempt + 1)); continue; }
                if (data.code === 'ONLINE_PAUSED' || data.code === 'FEIRA_CLOSED') {
                    state.open = false;
                    state.feiraOpen = data.code === 'ONLINE_PAUSED';
                    state.pausedMessage = data.code === 'ONLINE_PAUSED' ? (data.error || '') : '';
                    document.body.classList.add('po-orders-off');
                    renderBanner();
                }
                if (data.code === 'PRICE_CHANGED') {
                    // preço atualizado: recarrega o catálogo e reabre o pagamento com os valores novos
                    await refreshCatalogStatus();
                    renderFloatingBar();
                    openPaymentModal(customer);
                    const e2 = document.getElementById('po-pay-error');
                    if (e2) { e2.textContent = data.error; e2.style.display = 'block'; }
                    const err = new Error(data.error);
                    err.handled = true;
                    throw err;
                }
                if (!data.retryable) checkoutId = newCheckoutId();
                throw new Error(data.error || 'Não foi possível concluir o pedido.');
            }
            throw new Error('Não foi possível concluir o pedido. Tente novamente.');
        }
        function clearErr() {
            errEl.style.display = 'none';
        }

        function renderPixTab() {
            unmountCardBrick();
            clearErr();
            document.getElementById('po-pay-title').textContent = `Pagamento · ${fmt(pixTotal)}`;
            payArea.innerHTML = `
                ${pixSaving > 0 ? `
                    <div class="po-pix-highlight">
                        <div style="display:flex;justify-content:space-between;"><span>No cartão</span><s>${fmt(total)}</s></div>
                        <div style="display:flex;justify-content:space-between;"><span>Desconto Pix (−${fmtPct(pixSavingPct)})</span><span>−${fmt(pixSaving)}</span></div>
                        <div style="display:flex;justify-content:space-between;font-size:1.1rem;"><strong>Você paga no Pix</strong><strong style="color:#34d399;">${fmt(pixTotal)}</strong></div>
                    </div>
                ` : ''}
                <p style="font-size:0.9rem;color:rgba(245,242,237,0.8);margin-top:0;">
                    Gere o código Pix e pague pelo app do seu banco. A confirmação é automática em segundos.
                </p>
                <button type="button" class="po-btn-primary" id="po-gen-pix">Gerar QR Code Pix · ${fmt(pixTotal)}</button>
            `;
            document.getElementById('po-gen-pix').onclick = async function () {
                this.disabled = true;
                this.textContent = 'Gerando Pix...';
                clearErr();
                try {
                    const data = await submitOrder({ paymentMethod: 'pix', expectedTotal: pixTotal });
                    onOrderCreated(data);
                } catch (err) {
                    if (err.handled) return;
                    showErr(err.message);
                    this.disabled = false;
                    this.textContent = `Gerar QR Code Pix · ${fmt(pixTotal)}`;
                }
            };
        }

        async function renderCardTab() {
            clearErr();
            unmountCardBrick();
            document.getElementById('po-pay-title').textContent = `Pagamento · ${fmt(total)}`;
            payArea.innerHTML = `
                ${pixSaving > 0 ? `<div class="po-pix-highlight po-pix-nudge">No cartão o total é ${fmt(total)} (à vista). <strong>No Pix sai por ${fmt(pixTotal)}</strong> — economia de ${fmt(pixSaving)}. <button type="button" class="po-link-btn" id="po-switch-pix">Pagar com Pix</button></div>` : ''}
                <div id="po-card-brick" class="po-brick-wrap">Carregando formulário seguro do Mercado Pago...</div>`;
            const sw = document.getElementById('po-switch-pix');
            if (sw) sw.onclick = () => document.getElementById('po-tab-pix').click();
            try {
                const MP = await loadMercadoPagoSdk();
                const mp = new MP(state.mpPublicKey, { locale: 'pt-BR' });
                const bricks = mp.bricks();
                document.getElementById('po-card-brick').innerHTML = '';
                state.brickController = await bricks.create('cardPayment', 'po-card-brick', {
                    initialization: { amount: total },
                    customization: {
                        paymentMethods: { maxInstallments: 1 }, // sem parcelamento: só à vista
                        visual: { style: { theme: 'default' } }
                    },
                    callbacks: {
                        onReady: () => {},
                        onError: err => showErr((err && err.message) || 'Erro no formulário de cartão.'),
                        onSubmit: async formData => {
                            clearErr();
                            const isDebit = formData && formData.payment_type_id === 'debit_card';
                            let data;
                            try {
                                data = await submitOrder({
                                    paymentMethod: isDebit ? 'debit_card' : 'credit_card',
                                    cardPaymentData: formData,
                                    expectedTotal: total
                                });
                            } catch (err) {
                                if (!err.handled) showErr(err.message || 'Pagamento não aprovado.');
                                throw err;
                            }
                            onOrderCreated(data);
                        }
                    }
                });
            } catch (err) {
                showErr(err.message);
            }
        }

        document.getElementById('po-tab-pix').onclick = () => {
            method = 'pix';
            document.getElementById('po-tab-pix').classList.add('active');
            document.getElementById('po-tab-card').classList.remove('active');
            renderPixTab();
        };
        document.getElementById('po-tab-card').onclick = () => {
            if (!state.cardEnabled) return;
            method = 'card';
            document.getElementById('po-tab-card').classList.add('active');
            document.getElementById('po-tab-pix').classList.remove('active');
            renderCardTab();
        };

        renderPixTab();
    }

    function onOrderCreated(data) {
        state.activeOrder = {
            orderId: data.orderId,
            accessToken: data.accessToken,
            lastData: data
        };
        rememberOrder(data.orderId, data.accessToken, Object.assign({ createdAt: new Date().toISOString() }, data));
        state.cart = [];
        saveCart();
        saveActiveOrder();
        renderFloatingBar();
        renderMyOrdersButton();
        startPollingActiveOrder();
        openTrackerModal();
    }

    /** Consulta um pedido com o token dele (o servidor recusa sem o token certo). */
    async function fetchOrderStatus(orderId, accessToken) {
        // token no cabeçalho (não fica em histórico/log de URL)
        let res = await fetch(`${API_BASE}/order-status?id=${encodeURIComponent(orderId)}`, {
            headers: { 'X-Order-Token': accessToken }
        });
        if (res.status === 400) {
            // backend ainda na versão anterior (só lê o token pela URL)
            res = await fetch(`${API_BASE}/order-status?id=${encodeURIComponent(orderId)}&token=${encodeURIComponent(accessToken)}`);
        }
        if (!res.ok) return null;
        return res.json();
    }

    function trackerShowing(orderId) {
        const root = modalBox && modalBackdrop.classList.contains('open') && modalBox.querySelector('#po-tracker-root');
        return root && root.dataset.orderId === orderId ? root : null;
    }

    /** Pedido entregue: sem janela por cima; a barra some sozinha e o pedido fica em "Meus pedidos". */
    function scheduleDoneBarHide() {
        if (state.doneHideTimer) return;
        const orderId = state.activeOrder && state.activeOrder.orderId;
        state.doneHideTimer = setTimeout(() => {
            state.doneHideTimer = null;
            if (!state.activeOrder || state.activeOrder.orderId !== orderId) return;
            state.activeOrder = null;
            saveActiveOrder();
            renderFloatingBar();
        }, DONE_BAR_HIDE_MS);
    }

    function startPollingActiveOrder() {
        if (state.pollTimer) clearInterval(state.pollTimer);
        state.pollTimer = null;
        if (!state.activeOrder) return;
        if (state.activeOrder.lastData && state.activeOrder.lastData.status === 'done') { scheduleDoneBarHide(); return; }

        async function poll() {
            if (!state.activeOrder) return;
            try {
                const { orderId, accessToken } = state.activeOrder;
                const data = await fetchOrderStatus(orderId, accessToken);
                if (!data || !state.activeOrder || state.activeOrder.orderId !== orderId) return;
                state.activeOrder.lastData = data;
                saveActiveOrder();
                rememberOrder(orderId, accessToken, data);
                renderFloatingBar();
                if (trackerShowing(orderId)) renderTrackerContent(data);
                if (isTerminal(data.status)) {
                    clearInterval(state.pollTimer);
                    state.pollTimer = null;
                    if (data.status === 'done') scheduleDoneBarHide();
                }
            } catch (e) {}
        }

        poll();
        state.pollTimer = setInterval(poll, 4500);
    }

    function openTrackerModal() {
        if (!state.activeOrder) return;
        openModal(`<div id="po-tracker-root" data-order-id="${esc(state.activeOrder.orderId)}">Carregando status do pedido...</div>`);
        if (state.activeOrder.lastData) renderTrackerContent(state.activeOrder.lastData);
        startPollingActiveOrder();
    }

    // --- Acompanhamento: uma ilustração animada por status (SVG + CSS, sem biblioteca) ---
    // Só transform/opacity nas animações (leve em celular simples). O desenho fica num espaço
    // próprio que NÃO é redesenhado a cada consulta: a animação só troca quando o status muda.
    // Com "reduzir movimento" ligado, fica a imagem parada (CSS).
    function artKey(st) {
        switch (st) {
            case 'awaiting_payment': case 'waiting_payment': case 'pending': return 'acendendo';
            case 'paid_pending_accept': case 'seen': return 'pago';
            case 'accepted': case 'preparing': return 'na-brasa';
            case 'ready': return 'pronto';
            case 'done': return 'servido';
            case 'rejected_refunded': case 'canceled_refunded': return 'estornado';
            case 'expired': return 'expirado';
            default: return 'cancelado'; // canceled, payment_failed
        }
    }

    const ART_TEXT = {
        acendendo: ['Acendendo a brasa', 'Assim que o pagamento cair, seu pedido vai para a churrasqueira.'],
        pago: ['Pagamento aprovado', 'A brasa já está forte. Aguardando o caixa confirmar seu pedido.'],
        'na-brasa': ['Na brasa', 'Seu pedido foi aceito e está sendo preparado na churrasqueira.'],
        pronto: ['Prontinho!', 'Retire no balcão.'],
        servido: ['Bom apetite!', 'Pedido entregue. Obrigado pela preferência!'],
        estornado: ['Pedido não seguiu', 'O valor foi estornado automaticamente no Mercado Pago.'],
        expirado: ['Pagamento não concluído', 'O Pix expirou ou o pagamento não foi aprovado. Nada foi cobrado.'],
        cancelado: ['Pedido cancelado', 'Fale com a gente no balcão ou pelo WhatsApp.']
    };

    // Peças do desenho (viewBox 0 0 240 150)
    const ART_DEFS = `<defs>
        <radialGradient id="poa-coal" cx="50%" cy="40%" r="60%"><stop offset="0" stop-color="#FFE29A"/><stop offset=".45" stop-color="#FF7A1A"/><stop offset="1" stop-color="#7A1D08"/></radialGradient>
        <radialGradient id="poa-glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#FF8A2A" stop-opacity=".75"/><stop offset="1" stop-color="#FF5A1F" stop-opacity="0"/></radialGradient>
        <linearGradient id="poa-meat" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#B9592B"/><stop offset="1" stop-color="#6E2A12"/></linearGradient>
        <linearGradient id="poa-bread" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F2B467"/><stop offset="1" stop-color="#C9792F"/></linearGradient>
    </defs>`;
    const COAL_X = [70, 92, 114, 136, 158, 180];
    const artGrill = (lit) => `
        ${lit ? '<ellipse class="poa-glow" cx="125" cy="84" rx="92" ry="26" fill="url(#poa-glow)"/>' : ''}
        <g class="poa-coals">${COAL_X.map((x, i) => `<ellipse cx="${x - 3}" cy="${86 - (i % 2) * 2}" rx="12" ry="6" fill="${lit ? 'url(#poa-coal)' : '#4A4440'}"/>`).join('')}</g>
        <path d="M50 92H200L187 122H63Z" fill="#2A2623" stroke="#4A443E" stroke-width="2" stroke-linejoin="round"/>
        <path d="M74 122 66 142M176 122 184 142" stroke="#4A443E" stroke-width="5" stroke-linecap="round"/>
        <rect x="44" y="88" width="162" height="6" rx="3" fill="#5B544D"/>`;
    const artSparks = (n) => Array.from({ length: n }, (_, i) =>
        `<circle class="poa-spark" style="--i:${i}" cx="${COAL_X[(i * 2 + 1) % COAL_X.length] - 3}" cy="80" r="${i % 2 ? 1.4 : 1.9}" fill="#FFC46B"/>`).join('');
    const artSmoke = () => [96, 125, 154].map((x, i) =>
        `<path class="poa-smoke" style="--i:${i}" d="M${x} 58c-6-7 6-13 0-20s6-13 0-20" fill="none" stroke="#E8DED2" stroke-opacity=".38" stroke-width="5" stroke-linecap="round"/>`).join('');
    const artSkewer = (cls) => `
        <g class="${cls}">
            <path d="M28 72H214" stroke="#D2BC93" stroke-width="3" stroke-linecap="round"/>
            <g class="poa-meat">${[74, 100, 126, 152].map(x => `<rect x="${x}" y="62" width="22" height="20" rx="5" fill="url(#poa-meat)"/>`).join('')}</g>
            <g class="poa-meat-hi">${[74, 100, 126, 152].map(x => `<rect x="${x + 3}" y="64" width="16" height="4" rx="2" fill="#E08A4F" opacity=".75"/>`).join('')}</g>
        </g>`;
    const artLanche = (x, y, s) => `
        <g transform="translate(${x} ${y}) scale(${s})">
            <path d="M4 34c0-9 9-14 18-14h52c9 0 18 5 18 14v4H4z" fill="url(#poa-bread)"/>
            <path d="M8 38h80c-2 6-4 10-10 10H18C12 48 10 44 8 38z" fill="#C9792F"/>
            <path d="M6 37h84c-4 5-9 3-13 7-3-4-8-1-12-5-4 4-9 2-13 6-3-5-9-2-13-6-4 4-9 2-12-1-5 2-8 0-11-1z" fill="#F4E7B8"/>
            <path d="M8 20c4-11 14-16 26-16h28c12 0 22 5 26 16z" fill="url(#poa-bread)"/>
            <path d="M30 8l4 10M56 7l-2 11" stroke="#F8D7A0" stroke-width="2.5" stroke-linecap="round" opacity=".8"/>
        </g>`;
    const artBadge = (fill, inner) => `<g class="poa-badge"><circle cx="198" cy="32" r="17" fill="${fill}"/>${inner}</g>`;
    const CHECK = '<path class="poa-check" d="M189 32l6 6 12-13" fill="none" stroke="#0B2E20" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>';

    function artSvg(key) {
        let scene = '';
        switch (key) {
            case 'acendendo':
                scene = artGrill(true) + '<path class="poa-flame" d="M125 84c-7-6-6-14 0-22 2 6 8 8 7 15-1 4-4 7-7 7z" fill="#FFB21E"/>' + artSparks(2);
                break;
            case 'pago':
                scene = artGrill(true) + artSparks(6) + artBadge('#34D399', CHECK);
                break;
            case 'na-brasa':
                scene = artGrill(true) + artSmoke() + artSkewer('poa-skewer turning') + artSparks(4);
                break;
            case 'pronto':
                scene = `<rect x="58" y="102" width="128" height="16" rx="6" fill="#8A5A33"/><rect x="62" y="104" width="120" height="3" rx="1.5" fill="#A8754A"/><circle cx="174" cy="110" r="3" fill="#5E3B20"/>
                    ${artLanche(72, 50, 1)}${artSmoke()}
                    <g class="poa-shine"><path d="M196 46l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" fill="#FFD27A"/><path d="M44 58l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#FFD27A"/></g>`;
                break;
            case 'servido':
                scene = `<ellipse cx="118" cy="110" rx="86" ry="20" fill="#E9E2D8"/><ellipse cx="118" cy="108" rx="66" ry="13" fill="#D9CFC2"/>
                    ${artLanche(76, 58, .9)}${artBadge('#34D399', CHECK)}`;
                break;
            case 'estornado':
                scene = artGrill(false) + artBadge('#F6C552', '<path d="M206 30a8 8 0 1 1-3-7M204 18v6h-6" fill="none" stroke="#3A2A05" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>');
                break;
            case 'expirado':
                scene = artGrill(false) + artBadge('#8A837B', '<circle cx="198" cy="32" r="9" fill="none" stroke="#1F1D1B" stroke-width="2.8"/><path d="M198 26v6l4 3" fill="none" stroke="#1F1D1B" stroke-width="2.8" stroke-linecap="round"/>');
                break;
            default:
                scene = artGrill(false) + artBadge('#8A837B', '<path d="M192 26l12 12M204 26l-12 12" stroke="#1F1D1B" stroke-width="3.2" stroke-linecap="round"/>');
        }
        return `<svg class="poa-svg" viewBox="0 0 240 150" role="img" aria-hidden="true" focusable="false">${ART_DEFS}${scene}</svg>`;
    }

    /** Monta o espaço fixo (ilustração) e devolve onde escrever o resto. */
    function trackerParts(root, key) {
        let art = root.querySelector(':scope > .po-art');
        let body = root.querySelector(':scope > .po-tracker-body');
        if (!body) {
            root.innerHTML = '<div class="po-tracker-head"></div><div class="po-art" aria-hidden="true"></div><div class="po-tracker-body"></div>';
            art = root.querySelector(':scope > .po-art');
            body = root.querySelector(':scope > .po-tracker-body');
        }
        if (art.dataset.key !== key) {          // status mudou: troca o desenho (e só nesse caso)
            art.dataset.key = key;
            art.className = `po-art art-${key}`;
            art.innerHTML = artSvg(key);
        }
        return { head: root.querySelector(':scope > .po-tracker-head'), body };
    }

    function renderTrackerContent(data) {
        const root = document.getElementById('po-tracker-root');
        if (!root) return;
        if (state.countdownTimer) { clearInterval(state.countdownTimer); state.countdownTimer = null; }

        const shortId = esc(String(data.orderId || '').slice(-6).toUpperCase());
        const st = data.status;
        const key = artKey(st);
        const isActive = Boolean(state.activeOrder && state.activeOrder.orderId === data.orderId);
        const isPix = st === 'awaiting_payment' && data.pix && data.pix.qrCode;
        const { head, body } = trackerParts(root, key);
        root.classList.toggle('is-pix', Boolean(isPix));

        head.innerHTML = `
            <div class="po-modal-head">
                <h3>${isPix ? `Pague com Pix · #${shortId}` : `Pedido #${shortId}`}</h3>
                <button type="button" class="po-close" id="po-m-close" aria-label="Fechar">✕</button>
            </div>`;
        head.querySelector('#po-m-close').onclick = closeModal;

        if (isPix) {
            body.innerHTML = `
                <div class="po-pix-box">
                    <div style="font-size:1.15rem;font-weight:800;color:#34d399;">${fmt(data.total)}</div>
                    ${data.pixSaving && data.pixSaving.amount > 0 ? `<div class="po-pix-saved">Você está economizando ${fmt(data.pixSaving.amount)} pagando no Pix</div>` : ''}
                    <div id="po-pix-timer" style="font-size:0.84rem;color:#fbbf24;margin-top:4px;">Aguardando pagamento...</div>
                    ${data.pix.qrCodeBase64 ? `<img class="po-pix-qr" src="${data.pix.qrCodeBase64}" alt="QR Code Pix">` : ''}
                    <textarea class="po-pix-code" rows="3" readonly id="po-pix-text">${esc(data.pix.qrCode)}</textarea>
                    <button type="button" class="po-btn-primary" id="po-copy-pix">Copiar código Pix</button>
                </div>
            `;
            document.getElementById('po-copy-pix').onclick = async function () {
                try {
                    await navigator.clipboard.writeText(data.pix.qrCode);
                    this.textContent = 'Código Pix copiado!';
                    setTimeout(() => { this.textContent = 'Copiar código Pix'; }, 2500);
                } catch (e) {
                    const ta = document.getElementById('po-pix-text');
                    ta.select();
                    document.execCommand('copy');
                }
            };
            if (data.expiresAt) {
                const expMs = new Date(data.expiresAt).getTime();
                const tick = () => {
                    const el = document.getElementById('po-pix-timer');
                    if (!el) return;
                    const left = Math.max(0, Math.floor((expMs - Date.now()) / 1000));
                    const m = String(Math.floor(left / 60)).padStart(2, '0');
                    const s = String(left % 60).padStart(2, '0');
                    el.textContent = left > 0 ? `Expira em ${m}:${s} · Confirmação automática` : 'Código Pix expirado.';
                };
                tick();
                state.countdownTimer = setInterval(tick, 1000);
            }
            return;
        }

        const flowKeys = ['pago', 'na-brasa', 'pronto', 'servido'];
        const curIdx = flowKeys.indexOf(key);
        const inFlow = curIdx >= 0 || key === 'acendendo';
        const [title, sub] = ART_TEXT[key];
        const subText = key === 'pronto' && data.pagerNumber ? `Retire no balcão · Pager ${data.pagerNumber}` : sub;
        const stepLabels = ['Pago', 'Na brasa', 'Pronto', 'Entregue'];

        body.innerHTML = `
            <div class="po-art-text" aria-live="polite">
                <strong>${esc(title)}</strong>
                <span>${esc(subText)}</span>
            </div>
            ${inFlow ? `
                <ol class="po-progress" aria-label="Andamento do pedido">
                    ${stepLabels.map((l, i) => `<li class="${i < curIdx ? 'done' : i === curIdx ? 'active' : ''}"${i === curIdx ? ' aria-current="step"' : ''}><i></i><span>${l}</span></li>`).join('')}
                </ol>
            ` : ''}
            ${key === 'estornado' && data.rejectReason ? `<p class="po-reason">Motivo: ${esc(data.rejectReason)}</p>` : ''}
            <div class="po-track-meta">
                <span>${esc(data.clientName || '')}${data.pagerNumber ? ` · <strong>Pager ${esc(data.pagerNumber)}</strong>` : ''}</span>
            </div>
            ${orderDetailsHtml(data)}
            ${isTerminal(st) && isActive ? `
                <button type="button" class="po-btn-secondary" id="po-clear-order">Fazer novo pedido</button>
            ` : ''}
            ${state.history.length > 1 || !isActive ? `
                <button type="button" class="po-btn-secondary" id="po-see-history">Ver todos os meus pedidos</button>
            ` : ''}
        `;
        const histBtn = document.getElementById('po-see-history');
        if (histBtn) histBtn.onclick = openHistoryModal;
        const clearBtn = document.getElementById('po-clear-order');
        if (clearBtn) {
            clearBtn.onclick = () => {
                state.activeOrder = null;
                saveActiveOrder();
                closeModal();
                renderFloatingBar();
            };
        }
    }

    const dateFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    function fmtDate(iso) {
        const d = iso ? new Date(iso) : null;
        return d && !isNaN(d) ? dateFmt.format(d).replace(',', ' ·') : '';
    }

    /** Data, itens, forma e situação do pagamento (somente o que o próprio pedido devolveu). */
    function orderDetailsHtml(data) {
        const items = Array.isArray(data.items) ? data.items : [];
        const method = paymentMethodLabel(data.paymentMethod);
        const payStatus = PAYMENT_STATUS_LABELS[data.paymentStatus] || '';
        return `
            <div class="po-order-details">
                ${data.createdAt ? `<div class="po-od-row"><span>Feito em</span><strong>${esc(fmtDate(data.createdAt))}</strong></div>` : ''}
                ${items.length ? `<ul class="po-od-items">${items.map(it => `
                    <li><span>${esc(it.qty)}x ${esc(it.name)}${(it.addons || []).map(a => `<small>+ ${esc(a.qty || 1)}x ${esc(a.name)}</small>`).join('')}${it.observation ? `<small>${esc(it.observation)}</small>` : ''}</span>
                    <span>${fmt((Number(it.price || 0) + (it.addons || []).reduce((t, a) => t + Number(a.price || 0) * Number(a.qty || 1), 0)) * Number(it.qty || 1))}</span></li>`).join('')}
                </ul>` : ''}
                <div class="po-od-row"><span>Total</span><strong>${fmt(data.total)}</strong></div>
                ${method || payStatus ? `<div class="po-od-row"><span>Pagamento</span><strong>${esc([method, payStatus].filter(Boolean).join(' · '))}</strong></div>` : ''}
                ${data.isViagem ? '<div class="po-od-row"><span>Embalagem</span><strong>Para viagem</strong></div>' : ''}
                ${data.observation ? `<div class="po-od-row"><span>Observação</span><strong>${esc(data.observation)}</strong></div>` : ''}
            </div>
        `;
    }

    // --- Meus pedidos ---
    function renderMyOrdersButton() {
        const topo = document.querySelector('header.topo');
        if (!topo) return;
        let btn = document.getElementById('po-my-orders');
        if (!btn) {
            btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'po-my-orders';
            btn.className = 'po-my-orders';
            btn.addEventListener('click', openHistoryModal);
            topo.appendChild(btn);
        }
        const n = state.history.length;
        btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 3h10a2 2 0 0 1 2 2v15.5l-2.5-1.5-2.5 1.5-2-1.5-2 1.5-2.5-1.5L5 20.5V5a2 2 0 0 1 2-2Zm1.5 5a.75.75 0 0 0 0 1.5h7a.75.75 0 0 0 0-1.5h-7Zm0 3.5a.75.75 0 0 0 0 1.5h7a.75.75 0 0 0 0-1.5h-7Zm0 3.5a.75.75 0 0 0 0 1.5h4a.75.75 0 0 0 0-1.5h-4Z"/></svg><span>Meus pedidos</span>${n ? `<b class="po-my-orders-n">${n}</b>` : ''}`;
        btn.setAttribute('aria-label', n ? `Meus pedidos (${n})` : 'Meus pedidos');
    }

    // Pedidos encontrados pelo telefone (orders-by-phone). Sem token: só exibição.
    state.phoneOrders = [];

    /** Lista única: pedidos deste aparelho + os do telefone que ainda não estão aqui, do mais novo ao mais antigo. */
    function historyEntries() {
        const local = state.history.map((h, idx) => ({ key: 'h' + idx, orderId: h.orderId, last: h.last || {}, savedAt: h.savedAt }));
        const known = new Set(state.history.map(h => h.orderId));
        const remote = state.phoneOrders
            .filter(o => !known.has(o.orderId))
            .map((o, idx) => ({ key: 'p' + idx, orderId: o.orderId, last: o, savedAt: o.createdAt }));
        return local.concat(remote).sort((a, b) =>
            new Date(b.last.createdAt || b.savedAt || 0) - new Date(a.last.createdAt || a.savedAt || 0));
    }

    function historyListHtml() {
        const entries = historyEntries();
        if (!entries.length) {
            return `<p class="po-history-empty">Digite seu telefone para ver seus pedidos. Os pedidos feitos neste aparelho também aparecem aqui.</p>`;
        }
        return `<ul class="po-history">${entries.map(h => {
            const idx = h.key;
            const d = h.last || {};
            const st = d.status || 'awaiting_payment';
            const items = (d.items || []).map(it => `${it.qty}x ${it.name}`).join(', ');
            return `<li><button type="button" class="po-history-item" data-h="${idx}">
                <span class="po-h-top"><strong>#${esc(h.orderId.slice(-6).toUpperCase())}</strong><span>${esc(fmtDate(d.createdAt || h.savedAt))}</span></span>
                ${items ? `<span class="po-h-items">${esc(items)}</span>` : ''}
                <span class="po-h-bottom"><span class="po-h-status st-${esc(isTerminal(st) ? st : 'live')}">${esc(statusLabel(st))}</span><strong>${fmt(d.total)}</strong></span>
            </button></li>`;
        }).join('')}</ul>`;
    }

    function openHistoryModal() {
        openModal(`
            <div class="po-modal-head">
                <h3>Meus pedidos</h3>
                <button type="button" class="po-close" id="po-m-close" aria-label="Fechar">✕</button>
            </div>
            <form class="po-phone-search" id="po-phone-form" novalidate>
                <label for="po-phone-q">Seu telefone</label>
                <div class="po-phone-row">
                    <input type="tel" id="po-phone-q" class="po-input" placeholder="(11) 99999-9999" autocomplete="tel" value="${esc(savedPhone())}">
                    <button type="submit" class="po-btn-primary" id="po-phone-go">Buscar</button>
                </div>
                <p class="po-phone-msg" id="po-phone-msg" role="status"></p>
            </form>
            <div id="po-history-root">${historyListHtml()}</div>
        `);
        document.getElementById('po-m-close').onclick = closeModal;
        document.getElementById('po-phone-form').onsubmit = ev => { ev.preventDefault(); searchByPhone(); };
        bindHistory();
        refreshHistory();
    }

    function savedPhone() {
        try { return localStorage.getItem(STORAGE_PHONE_KEY) || ''; } catch (e) { return ''; }
    }

    async function searchByPhone() {
        const input = document.getElementById('po-phone-q');
        const msg = document.getElementById('po-phone-msg');
        const btn = document.getElementById('po-phone-go');
        if (!input || !msg) return;
        const phone = input.value.trim();
        const digits = phone.replace(/\D/g, '');
        if (digits.length < 10 || digits.length > 13) {
            msg.textContent = 'Digite o telefone com DDD.';
            return;
        }
        msg.textContent = 'Buscando…';
        btn.disabled = true;
        try {
            const res = await fetch(`${API_BASE}/orders-by-phone`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ phone })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                msg.textContent = data.error || 'Não foi possível buscar agora. Tente de novo.';
                return;
            }
            try { localStorage.setItem(STORAGE_PHONE_KEY, phone); } catch (e) {}
            state.phoneOrders = Array.isArray(data.orders) ? data.orders : [];
            const n = state.phoneOrders.length;
            msg.textContent = n ? `${n} ${n === 1 ? 'pedido encontrado' : 'pedidos encontrados'}.` : 'Nenhum pedido encontrado para este telefone.';
            const root = document.getElementById('po-history-root');
            if (root) { root.innerHTML = historyListHtml(); bindHistory(); }
        } catch (e) {
            msg.textContent = 'Sem conexão. Tente de novo.';
        } finally {
            btn.disabled = false;
        }
    }

    function bindHistory() {
        modalBox.querySelectorAll('.po-history-item').forEach(b => {
            b.onclick = () => {
                const k = b.dataset.h;
                if (k[0] === 'h') openHistoryOrder(state.history[Number(k.slice(1))]);
                else openPhoneOrder(state.phoneOrders.filter(o => !state.history.some(h => h.orderId === o.orderId))[Number(k.slice(1))]);
            };
        });
    }

    /** Pedido achado pelo telefone: mostra o retrato da busca (sem token, sem atualização automática). */
    function openPhoneOrder(order) {
        if (!order) return;
        openModal(`<div id="po-tracker-root" data-order-id="${esc(order.orderId)}"></div>`);
        renderTrackerContent(order);
    }

    /** Atualiza os pedidos em andamento (os encerrados já estão guardados). */
    async function refreshHistory() {
        const pending = state.history.filter(h => !h.last || !isTerminal(h.last.status)).slice(0, 8);
        if (!pending.length) return;
        await Promise.all(pending.map(async h => {
            try {
                const data = await fetchOrderStatus(h.orderId, h.accessToken);
                if (data) rememberOrder(h.orderId, h.accessToken, data);
            } catch (e) {}
        }));
        const root = document.getElementById('po-history-root');
        if (root) { root.innerHTML = historyListHtml(); bindHistory(); }
        renderMyOrdersButton();
    }

    function openHistoryOrder(entry) {
        if (!entry) return;
        const st = entry.last && entry.last.status;
        if (!isTerminal(st)) {
            // em andamento: passa a ser o pedido acompanhado (barra + atualização automática)
            state.activeOrder = { orderId: entry.orderId, accessToken: entry.accessToken, lastData: entry.last };
            saveActiveOrder();
            renderFloatingBar();
            openTrackerModal();
            return;
        }
        openModal(`<div id="po-tracker-root" data-order-id="${esc(entry.orderId)}"></div>`);
        renderTrackerContent(Object.assign({ orderId: entry.orderId }, entry.last));
    }

    // --- Boot: aguarda cardápio renderizar e consulta status ao vivo do PDV ---
    async function boot() {
        renderMyOrdersButton();
        const ok = await refreshCatalogStatus();
        if (!ok) state.open = false; // offline/sem backend: modo vitrine, sem erro
        document.body.classList.toggle('po-orders-off', !state.open);

        // Página aberta há muito tempo: reconsulta o estado (pausa, feira, estoque)
        setInterval(() => { if (document.visibilityState !== 'hidden') refreshCatalogStatus(); }, STATUS_REFRESH_MS);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && Date.now() - state.statusCheckedAt > 15000) refreshCatalogStatus();
        });

        const applyWhenReady = () => {
            if (document.body.classList.contains('pronto') || document.querySelector('#conteudo li.item')) {
                enhanceMenuDom();
                if (state.activeOrder) startPollingActiveOrder();
                return true;
            }
            return false;
        };

        if (!applyWhenReady()) {
            const obs = new MutationObserver(() => {
                if (applyWhenReady()) obs.disconnect();
            });
            obs.observe(document.body, { attributes: true, subtree: true, childList: true });
            setTimeout(() => { obs.disconnect(); enhanceMenuDom(); }, 5000);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
