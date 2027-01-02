// =====================================================================
//  SKLEP KUPCA: okno z towarami i cenami w złocie. Otwiera je stuknięcie w kupca (merchant.js).
//  Ceny i zakup rozstrzyga SERWER (shop.js na serwerze); tu tylko lista, przyciski i komunikaty.
//  Nowy towar: dopisz go w PRICES/ORDER na serwerze (shop.js) i jako przedmiot w Inventory.items.
// =====================================================================
const Shop = {
    isOpen: false, _el: null, _items: [], _busy: false,

    open() {
        if (this.isOpen) return;
        this._build();
        this.isOpen = true; this._el.style.display = 'flex';
        this._items = []; this._render();
        if (typeof Multiplayer !== 'undefined' && Multiplayer.shopList) {
            Multiplayer.shopList().then((r) => {
                if (!this.isOpen) return;
                if (r && r.ok) { this._items = r.items || []; if (typeof Inventory !== 'undefined') Inventory.setGold(r.gold); }
                else if (typeof Inventory !== 'undefined') Inventory.toast('Brak połączenia z serwerem');
                this._render();
            });
        }
    },
    close() { this.isOpen = false; if (this._el) this._el.style.display = 'none'; },

    _css() {
        if (document.getElementById('shop-css')) return;
        const s = document.createElement('style'); s.id = 'shop-css';
        s.textContent = `
        #shop-win { position: fixed; inset: 0; z-index: 60; display: none; align-items: center; justify-content: center; background: rgba(0,0,0,.45); }
        #shop-win .sp { width: min(94vw, 460px); max-height: 86vh; display: flex; flex-direction: column; background: #1f2630; color: #eef2f6; border: 2px solid #6b5a3a; border-radius: 14px; box-shadow: 0 10px 40px rgba(0,0,0,.6); font-family: sans-serif; }
        #shop-win .hd { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; border-bottom: 1px solid rgba(255,255,255,.12); font-weight: bold; font-size: 17px; }
        #shop-win .gold { display: flex; align-items: center; gap: 5px; color: #ffd54a; font-size: 16px; }
        #shop-win .x { margin-left: 10px; width: 34px; height: 34px; border-radius: 8px; border: 2px solid #5b6672; background: transparent; color: #fff; font-size: 18px; }
        #shop-win .ls { overflow-y: auto; padding: 8px; -webkit-overflow-scrolling: touch; }
        #shop-win .it { display: flex; align-items: center; gap: 10px; padding: 8px; margin-bottom: 6px; border-radius: 10px; background: rgba(255,255,255,.06); }
        #shop-win .ic { width: 46px; height: 46px; flex: none; border-radius: 8px; background: rgba(0,0,0,.3); padding: 3px; }
        #shop-win .ic svg { width: 100%; height: 100%; }
        #shop-win .tx { flex: 1; min-width: 0; font-size: 13px; }
        #shop-win .tx b { font-size: 15px; } #shop-win .tx .d { color: #aeb9c4; font-size: 12px; margin-top: 2px; }
        #shop-win .pr { display: flex; flex-direction: column; gap: 5px; align-items: stretch; flex: none; }
        #shop-win .pr button { padding: 7px 10px; border-radius: 8px; border: 2px solid #e0be63; background: rgba(224,190,99,.15); color: #ffe9a8; font-size: 13px; white-space: nowrap; display: flex; align-items: center; justify-content: center; gap: 4px; }
        #shop-win .pr button:disabled { opacity: .4; }
        #shop-win .em { padding: 20px; text-align: center; color: #aeb9c4; }`;
        document.head.appendChild(s);
    },
    _build() {
        if (this._el) return;
        this._css();
        const el = document.createElement('div'); el.id = 'shop-win';
        el.innerHTML = '<div class="sp"><div class="hd"><span>Wędrowny kupiec</span><span style="display:flex;align-items:center"><span class="gold"><span class="gn">0</span></span><button class="x" type="button">✕</button></span></div><div class="ls"></div></div>';
        el.addEventListener('pointerdown', (e) => { if (e.target === el) this.close(); });
        el.querySelector('.x').addEventListener('click', () => this.close());
        document.body.appendChild(el);
        this._el = el;
    },

    _render() {
        const el = this._el; if (!el) return;
        const icon = (typeof Inventory !== 'undefined' && Inventory.ICON_GOLD) ? Inventory.ICON_GOLD.replace('width="26" height="26"', 'width="20" height="20"') : '';
        const gold = typeof Inventory !== 'undefined' ? Inventory.gold : 0;
        el.querySelector('.gold').innerHTML = '<span class="gn">' + String(gold).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + '</span>' + icon;
        const ls = el.querySelector('.ls'); ls.innerHTML = '';
        if (!this._items.length) { ls.innerHTML = '<div class="em">Wczytuję towary…</div>'; return; }
        for (const t of this._items) {
            const def = Inventory.items[t.id]; if (!def) continue;
            const stack = def.stack > 1, row = document.createElement('div'); row.className = 'it';
            row.innerHTML = '<div class="ic">' + def.icon + '</div><div class="tx"><b></b><div class="d"></div></div><div class="pr"></div>';
            row.querySelector('b').textContent = def.name;
            row.querySelector('.d').textContent = def.desc;
            const pr = row.querySelector('.pr');
            const mk = (n) => {
                const b = document.createElement('button'); b.type = 'button';
                b.innerHTML = (n > 1 ? n + ' x ' : 'Kup ') + (t.price * n) + icon;
                b.disabled = gold < t.price * n;
                b.addEventListener('click', () => this._buy(t.id, n));
                pr.appendChild(b);
            };
            mk(1); if (stack) mk(5);
            ls.appendChild(row);
        }
    },

    _buy(id, n) {
        if (this._busy) return;
        this._busy = true;
        Multiplayer.shopBuy(id, n).then((r) => {
            this._busy = false;
            const name = Inventory.items[id] ? Inventory.items[id].name : id;
            if (!r) Inventory.toast('Brak odpowiedzi serwera');
            else if (r.ok) Inventory.toast('Kupiono: ' + name + (n > 1 ? ' x' + n : ''));
            else Inventory.toast(r.reason === 'gold' ? 'Za mało złota' : r.reason === 'full' ? 'Plecak pełny' : r.reason === 'far' ? 'Podejdź bliżej kupca przy tablicy' : 'Nie udało się kupić');
            if (r && Number.isFinite(r.gold)) Inventory.setGold(r.gold);
            if (this.isOpen) this._render();
        });
    }
};
if (typeof module !== 'undefined') module.exports = Shop;
