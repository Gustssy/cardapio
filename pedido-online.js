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

    const API_BASE = String(window.PDV_ONLINE_API || DEFAULT_SUPABASE_FUNCTIONS_URL).replace(/\/+$/, '');

    const state = {
        open: false,
        feira: null,
        mpPublicKey: '',
        pixEnabled: false,
        cardEnabled: false,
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

    function getCartTotals() {
        let qty = 0;
        let total = 0;
        for (const item of state.cart) {
            const addonsUnit = (item.addons || []).reduce((s, a) => s + Number(a.price || 0) * Number(a.qty || 1), 0);
            qty += Number(item.qty || 1);
            total += (Number(item.price || 0) + addonsUnit) * Number(item.qty || 1);
        }
        return { qty, total: Math.round(total * 100) / 100 };
    }

    // --- UI Containers ---
    let floatingWrap, modalBackdrop, modalBox;

    function ensureUiShell() {
        if (floatingWrap) return;

        floatingWrap = document.createElement('div');
        floatingWrap.className = 'po-floating-wrap';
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
        const { qty, total } = getCartTotals();
        const parts = [];

        if (state.activeOrder && state.activeOrder.orderId) {
            const st = state.activeOrder.lastData ? state.activeOrder.lastData.status : 'awaiting_payment';
            const labels = {
                awaiting_payment: 'Aguardando pagamento',
                paid_pending_accept: 'Pago · Aguardando caixa',
                accepted: 'Em preparo',
                ready: 'PRONTO! Retire no balcão',
                done: 'Pedido entregue',
                rejected_refunded: 'Recusado · Estornado',
                canceled_refunded: 'Cancelado · Estornado',
                expired: 'Pix expirado'
            };
            parts.push(`
                <button type="button" class="po-floating-btn tracker" id="po-open-tracker">
                    <span>Pedido #${esc(state.activeOrder.orderId.slice(-6).toUpperCase())} · ${esc(labels[st] || st)}</span>
                    <span class="po-pill-count">Acompanhar</span>
                </button>
            `);
        }

        if (state.open && qty > 0) {
            parts.push(`
                <button type="button" class="po-floating-btn cart" id="po-open-cart">
                    <span>Ver sacola <span class="po-pill-count">${qty} ${qty === 1 ? 'item' : 'itens'}</span></span>
                    <span>${fmt(total)}</span>
                </button>
            `);
        }

        floatingWrap.innerHTML = parts.join('');
        const cartBtn = document.getElementById('po-open-cart');
        if (cartBtn) cartBtn.addEventListener('click', openCartModal);
        const trackBtn = document.getElementById('po-open-tracker');
        if (trackBtn) trackBtn.addEventListener('click', openTrackerModal);
    }

    function renderBanner() {
        const topo = document.querySelector('header.topo');
        if (!topo) return;
        let banner = document.getElementById('po-status-banner');
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'po-status-banner';
            topo.insertAdjacentElement('afterend', banner);
        }
        if (state.open) {
            const loc = state.feira && state.feira.location ? ` em ${state.feira.location}` : '';
            banner.className = 'po-banner is-open';
            banner.innerHTML = `<span class="po-dot"></span><span>Feira aberta${esc(loc)} · Peça e pague pelo celular (Pix ou Cartão)</span>`;
        } else {
            banner.className = 'po-banner is-closed';
            banner.innerHTML = '<span>Cardápio para consulta · Pedidos online abrem durante a feira</span>';
        }
    }

    function enhanceMenuDom() {
        renderBanner();
        renderFloatingBar();
        if (!state.open) return;

        // Injeta botões "+ Pedir" nos espetos renderizados pelo cardápio atual
        const cards = document.querySelectorAll('#conteudo li.item, #conteudo li.destaque');
        cards.forEach(card => {
            if (card.querySelector('.po-add-btn')) return;
            const nameEl = card.querySelector('.item-nome');
            if (!nameEl) return;
            const itemName = nameEl.textContent.trim();
            const pdvProd = matchPdvProduct(itemName, card.dataset.pdvId);
            if (!pdvProd) return;

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `po-add-btn${pdvProd.available ? '' : ' is-out'}`;
            btn.disabled = !pdvProd.available;
            btn.textContent = pdvProd.available ? '+ Pedir' : 'Esgotado';
            btn.addEventListener('click', e => {
                e.stopPropagation();
                openItemModal(pdvProd);
            });

            const textWrap = card.querySelector('.item-texto, .destaque-texto');
            if (textWrap) textWrap.appendChild(btn);
            else card.appendChild(btn);
        });

        // Seção do Lanche Artesanal
        const lancheSection = document.querySelector('#conteudo section.lanche, #conteudo #lanche');
        if (lancheSection && !lancheSection.querySelector('.po-lanche-cta')) {
            const lancheProducts = state.pdvProducts.filter(p => /lanche/i.test(p.name) || /lanche/i.test(p.category));
            if (lancheProducts.length > 0) {
                const wrap = document.createElement('div');
                wrap.className = 'po-lanche-cta';
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'po-add-btn';
                btn.textContent = '+ Montar Lanche Artesanal';
                btn.addEventListener('click', () => openLancheModal(lancheProducts));
                wrap.appendChild(btn);
                lancheSection.appendChild(wrap);
            }
        }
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
                <p style="margin:0 0 12px;color:#F6C552;font-weight:800;font-size:1.1rem;">${fmt(product.price)}</p>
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
            }

            document.getElementById('po-confirm-item').onclick = () => {
                const obs = (document.getElementById('po-item-obs').value || '').trim();
                state.cart.push({
                    productId: product.id,
                    name: product.name,
                    price: product.price,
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

    // --- Modal de Lanche Artesanal (produtos compostos reais por sabor + até 1 espeto extra) ---
    function openLancheModal(lancheProducts) {
        const sortedLanches = [...lancheProducts].sort((a, b) => Number(a.price) - Number(b.price) || a.name.localeCompare(b.name));
        let selectedLanche = sortedLanches.find(p => p.available) || sortedLanches[0];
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

        openModal(`
            <div class="po-modal-head">
                <h3>Montar Lanche Artesanal</h3>
                <button type="button" class="po-close" id="po-m-close" aria-label="Fechar">✕</button>
            </div>
            <div class="po-field">
                <label>Escolha o sabor do lanche *</label>
                <select id="po-lanche-base" class="po-select">
                    ${sortedLanches.map(p => `<option value="${esc(p.id)}" ${p.id === selectedLanche.id ? 'selected' : ''} ${p.available ? '' : 'disabled'}>${esc(p.name.trim())} — ${fmt(p.price)}${p.available ? '' : ' (Esgotado)'}</option>`).join('')}
                </select>
            </div>
            <div class="po-field">
                <label>Espeto extra no lanche (opcional — até 1)</label>
                <select id="po-lanche-extra" class="po-select">
                    <option value="">Sem espeto extra</option>
                    ${espetosDisponiveis.map(p => `<option value="${esc(p.id)}">+ ${esc(p.name.trim())} (+ ${fmt(p.price)})</option>`).join('')}
                </select>
            </div>
            <div class="po-field">
                <label>Ponto & Preferências</label>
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
        }

        document.getElementById('po-m-close').onclick = closeModal;
        document.getElementById('po-lanche-base').onchange = e => {
            selectedLanche = sortedLanches.find(p => String(p.id) === e.target.value) || selectedLanche;
            refreshBtn();
        };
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
                name: selectedLanche.name.trim(),
                price: selectedLanche.price,
                qty,
                variations: [...selectedVars],
                addons: extra ? [{ productId: extra.id, name: extra.name.trim(), price: extra.price, qty: 1 }] : [],
                observation: obs
            });
            saveCart();
            closeModal();
            renderFloatingBar();
        };
    }

    // --- Modal da Sacola + Checkout ---
    function openCartModal() {
        const { total } = getCartTotals();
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
                    const addonsSum = (it.addons || []).reduce((s, a) => s + a.price * a.qty, 0);
                    const sub = (it.price + addonsSum) * it.qty;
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
                        ${bebidasDisponiveis.map(b => `<button type="button" class="po-chip" data-add-drink="${esc(b.id)}">+ ${esc(b.name.trim())} (${fmt(b.price)})</button>`).join('')}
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

            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;font-size:1.05rem;">
                <span>Total do pedido</span>
                <strong style="color:#34d399;font-size:1.25rem;">${fmt(total)}</strong>
            </div>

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
                else state.cart.push({ productId: drink.id, name: drink.name.trim(), price: drink.price, qty: 1, variations: [], addons: [], observation: '' });
                saveCart();
                renderFloatingBar();
                openCartModal();
            };
        });

        document.getElementById('po-go-payment').onclick = () => {
            const clientName = document.getElementById('po-client-name').value.trim();
            const clientPhone = document.getElementById('po-client-phone').value.trim();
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
        const { total } = getCartTotals();
        let method = 'pix';

        openModal(`
            <div class="po-modal-head">
                <h3>Pagamento · ${fmt(total)}</h3>
                <button type="button" class="po-close" id="po-m-close" aria-label="Fechar">✕</button>
            </div>
            <div class="po-pay-tabs">
                <button type="button" class="po-pay-tab active" id="po-tab-pix">Pix (Na hora)</button>
                <button type="button" class="po-pay-tab" id="po-tab-card" ${state.cardEnabled ? '' : 'disabled'}>Cartão (Crédito/Débito)</button>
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
        function clearErr() {
            errEl.style.display = 'none';
        }

        function renderPixTab() {
            unmountCardBrick();
            clearErr();
            payArea.innerHTML = `
                <p style="font-size:0.9rem;color:rgba(245,242,237,0.8);margin-top:0;">
                    Gere o código Pix e pague pelo app do seu banco. A confirmação é automática em segundos.
                </p>
                <button type="button" class="po-btn-primary" id="po-gen-pix">Gerar QR Code Pix · ${fmt(total)}</button>
            `;
            document.getElementById('po-gen-pix').onclick = async function () {
                this.disabled = true;
                this.textContent = 'Gerando Pix...';
                clearErr();
                try {
                    const res = await fetch(`${API_BASE}/create-order`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            ...customer,
                            paymentMethod: 'pix',
                            items: state.cart
                        })
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'Falha ao gerar Pix.');
                    onOrderCreated(data);
                } catch (err) {
                    showErr(err.message);
                    this.disabled = false;
                    this.textContent = `Gerar QR Code Pix · ${fmt(total)}`;
                }
            };
        }

        async function renderCardTab() {
            clearErr();
            unmountCardBrick();
            payArea.innerHTML = '<div id="po-card-brick" class="po-brick-wrap">Carregando formulário seguro do Mercado Pago...</div>';
            try {
                const MP = await loadMercadoPagoSdk();
                const mp = new MP(state.mpPublicKey, { locale: 'pt-BR' });
                const bricks = mp.bricks();
                document.getElementById('po-card-brick').innerHTML = '';
                state.brickController = await bricks.create('cardPayment', 'po-card-brick', {
                    initialization: { amount: total },
                    customization: {
                        paymentMethods: { maxInstallments: 3 },
                        visual: { style: { theme: 'default' } }
                    },
                    callbacks: {
                        onReady: () => {},
                        onError: err => showErr((err && err.message) || 'Erro no formulário de cartão.'),
                        onSubmit: async formData => {
                            clearErr();
                            const isDebit = formData && formData.payment_type_id === 'debit_card';
                            const res = await fetch(`${API_BASE}/create-order`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                    ...customer,
                                    paymentMethod: isDebit ? 'debit_card' : 'credit_card',
                                    cardPaymentData: formData,
                                    items: state.cart
                                })
                            });
                            const data = await res.json();
                            if (!res.ok) {
                                showErr(data.error || 'Pagamento não aprovado.');
                                throw new Error(data.error || 'Pagamento recusado');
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
        state.cart = [];
        saveCart();
        saveActiveOrder();
        renderFloatingBar();
        startPollingActiveOrder();
        openTrackerModal();
    }

    function startPollingActiveOrder() {
        if (state.pollTimer) clearInterval(state.pollTimer);
        if (!state.activeOrder) return;

        async function poll() {
            if (!state.activeOrder) return;
            try {
                const { orderId, accessToken } = state.activeOrder;
                const res = await fetch(`${API_BASE}/order-status?id=${encodeURIComponent(orderId)}&token=${encodeURIComponent(accessToken)}`);
                if (!res.ok) return;
                const data = await res.json();
                state.activeOrder.lastData = data;
                saveActiveOrder();
                renderFloatingBar();
                if (modalBackdrop && modalBackdrop.classList.contains('open') && modalBox.querySelector('#po-tracker-root')) {
                    renderTrackerContent(data);
                }
                if (['done', 'rejected_refunded', 'canceled_refunded', 'expired', 'payment_failed'].includes(data.status)) {
                    clearInterval(state.pollTimer);
                    state.pollTimer = null;
                }
            } catch (e) {}
        }

        poll();
        state.pollTimer = setInterval(poll, 4500);
    }

    function openTrackerModal() {
        if (!state.activeOrder) return;
        openModal('<div id="po-tracker-root">Carregando status do pedido...</div>');
        if (state.activeOrder.lastData) renderTrackerContent(state.activeOrder.lastData);
        startPollingActiveOrder();
    }

    function renderTrackerContent(data) {
        const root = document.getElementById('po-tracker-root');
        if (!root) return;
        if (state.countdownTimer) { clearInterval(state.countdownTimer); state.countdownTimer = null; }

        const shortId = esc(String(data.orderId || '').slice(-6).toUpperCase());
        const st = data.status;

        if (st === 'awaiting_payment' && data.pix && data.pix.qrCode) {
            root.innerHTML = `
                <div class="po-modal-head">
                    <h3>Pague com Pix · #${shortId}</h3>
                    <button type="button" class="po-close" id="po-m-close" aria-label="Fechar">✕</button>
                </div>
                <div class="po-pix-box">
                    <div style="font-size:1.15rem;font-weight:800;color:#34d399;">${fmt(data.total)}</div>
                    <div id="po-pix-timer" style="font-size:0.84rem;color:#fbbf24;margin-top:4px;">Aguardando pagamento...</div>
                    ${data.pix.qrCodeBase64 ? `<img class="po-pix-qr" src="${data.pix.qrCodeBase64}" alt="QR Code Pix">` : ''}
                    <textarea class="po-pix-code" rows="3" readonly id="po-pix-text">${esc(data.pix.qrCode)}</textarea>
                    <button type="button" class="po-btn-primary" id="po-copy-pix">Copiar código Pix</button>
                </div>
            `;
            document.getElementById('po-m-close').onclick = closeModal;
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

        const isRefunded = st === 'rejected_refunded' || st === 'canceled_refunded';
        const isExpired = st === 'expired' || st === 'payment_failed';

        const stepOrder = ['paid_pending_accept', 'accepted', 'ready', 'done'];
        const curIdx = stepOrder.indexOf(st);

        function stepCls(idx) {
            if (isRefunded || isExpired) return '';
            if (curIdx > idx) return 'done';
            if (curIdx === idx) return 'active';
            return '';
        }

        root.innerHTML = `
            <div class="po-modal-head">
                <h3>Pedido #${shortId}</h3>
                <button type="button" class="po-close" id="po-m-close" aria-label="Fechar">✕</button>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                <span>${esc(data.clientName || '')}${data.pagerNumber ? ` · <strong>Pager ${esc(data.pagerNumber)}</strong>` : ''}</span>
                <strong style="color:#34d399;">${fmt(data.total)}</strong>
            </div>
            ${isRefunded ? `
                <div class="po-steps">
                    <div class="po-step refunded">
                        <strong>Pedido ${st === 'rejected_refunded' ? 'recusado' : 'cancelado'} · Estorno solicitado automaticamente no Mercado Pago.</strong>
                    </div>
                </div>
                ${data.rejectReason ? `<p style="font-size:0.86rem;color:rgba(245,242,237,0.75);">Motivo: ${esc(data.rejectReason)}</p>` : ''}
            ` : isExpired ? `
                <div class="po-steps">
                    <div class="po-step refunded"><strong>Pagamento não concluído ou Pix expirado.</strong></div>
                </div>
            ` : `
                <div class="po-steps">
                    <div class="po-step ${stepCls(0)}">1. Pagamento aprovado · Aguardando aceite do caixa</div>
                    <div class="po-step ${stepCls(1)}">2. Pedido aceito · Em preparo na churrasqueira</div>
                    <div class="po-step ${stepCls(2)}">3. Pronto! Retire no balcão${data.pagerNumber ? ` (Pager ${esc(data.pagerNumber)})` : ''}</div>
                    <div class="po-step ${stepCls(3)}">4. Entregue · Bom apetite!</div>
                </div>
            `}
            ${['done', 'rejected_refunded', 'canceled_refunded', 'expired', 'payment_failed'].includes(st) ? `
                <button type="button" class="po-btn-secondary" id="po-clear-order">Fazer novo pedido</button>
            ` : ''}
        `;
        document.getElementById('po-m-close').onclick = closeModal;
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

    // --- Boot: aguarda cardápio renderizar e consulta status ao vivo do PDV ---
    async function boot() {
        try {
            const res = await fetch(`${API_BASE}/catalog-status`, { cache: 'no-store' });
            if (res.ok) {
                const data = await res.json();
                state.open = Boolean(data.open);
                state.feira = data.feira || null;
                state.mpPublicKey = data.mpPublicKey || '';
                state.pixEnabled = Boolean(data.pixEnabled);
                state.cardEnabled = Boolean(data.cardEnabled);
                state.pdvProducts = Array.isArray(data.products) ? data.products : [];
            }
        } catch (e) {
            // Se offline ou sem backend configurado, mantém o cardápio em modo vitrine sem erro
            state.open = false;
        }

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
