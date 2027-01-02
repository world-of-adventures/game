// =====================================================================
//  KARTA POSTACI - okno z zakładkami: Postać (nick, życie, mana, broń), Umiejętności, Pancerz.
//  Przycisk funkcyjny dodaje się do #side-btns. Zawartość rozbudowuj tu:
//   - umiejętności: dopisz wpisy do Sheet.skills ({ id, name, level, desc })
//   - bonusy pancerza: przedmiot w inventory.js może mieć pole armor: { def: 2, ... } - karta sumuje je ze wszystkich założonych slotów
//  Dane bierze z Multiplayer (nick), Hud (życie/mana) i Inventory (założone przedmioty).
// =====================================================================
const Sheet = {
    isOpen: false,
    tab: 'char',
    skills: {},            // stan od serwera: { id: { name, level, xp, need } } (exp liczy serwer)
    ORDER: ['adventurer', 'spear', 'sword', 'axe'],
    ICON: '<svg viewBox="0 0 32 32" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">' +
        '<circle cx="16" cy="10" r="4.5" fill="rgba(255,255,255,.18)"/><path d="M7 27 C7 19 25 19 25 27 Z" fill="rgba(255,255,255,.18)"/></svg>',

    init() {
        if (typeof document === 'undefined' || this._el) return;
        const css = document.createElement('style');
        css.textContent = `
            body.menu-open #sheet-win { display: none !important; }
            #sheet-win { position: fixed; inset: 0; z-index: 30; display: none; align-items: center; justify-content: center; background: rgba(0,0,0,.55); font-family: sans-serif; color: #fff; }
            #sheet-win.open { display: flex; }
            #sheet-win .sh-card { width: min(94vw, 520px); height: min(84vh, 560px); box-sizing: border-box; display: flex; flex-direction: column; border-radius: 12px; background: rgba(20,28,34,.96); border: 2px solid rgba(255,255,255,.3); }
            #sheet-win .sh-head { display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; font-weight: bold; border-bottom: 1px solid rgba(255,255,255,.2); }
            #sheet-win .sh-x { width: 36px; height: 36px; font-size: 22px; border-radius: 8px; border: 2px solid rgba(255,255,255,.35); background: transparent; color: #fff; cursor: pointer; }
            #sheet-win .sh-tabs { display: flex; gap: 6px; padding: 8px 10px 0; }
            #sheet-win .sh-tabs button { flex: 1; padding: 8px 0; font-size: 13px; border-radius: 8px 8px 0 0; border: 2px solid rgba(255,255,255,.25); border-bottom: 0; background: rgba(255,255,255,.06); color: #cfd8e0; cursor: pointer; touch-action: manipulation; }
            #sheet-win .sh-tabs button.on { background: rgba(95,224,138,.18); border-color: #5fe08a; color: #fff; }
            #sheet-win .sh-body { flex: 1; overflow-y: auto; padding: 12px 14px; font-size: 14px; }
            #sheet-win .sh-row { display: flex; justify-content: space-between; padding: 7px 0; border-bottom: 1px solid rgba(255,255,255,.1); }
            #sheet-win .sh-row span:first-child { color: #9fb0c0; }
            #sheet-win .sh-empty { color: #9fb0c0; text-align: center; padding: 30px 10px; }
            #sheet-win .sh-nick { font-size: 20px; font-weight: bold; margin-bottom: 6px; }
        `;
        document.head.appendChild(css);

        let side = document.getElementById('side-btns');
        if (!side) { side = document.createElement('div'); side.id = 'side-btns'; document.body.appendChild(side); }
        const b = document.createElement('button');
        b.id = 'sheet-btn'; b.className = 'side-btn'; b.setAttribute('aria-label', 'Karta postaci');
        b.innerHTML = this.ICON;
        b.addEventListener('click', () => this.toggle());
        side.appendChild(b);

        const el = document.createElement('div');
        el.id = 'sheet-win';
        el.innerHTML = '<div class="sh-card"><div class="sh-head"><span>Karta postaci</span><button class="sh-x" aria-label="Zamknij">×</button></div>' +
            '<div class="sh-tabs"></div><div class="sh-body"></div></div>';
        document.body.appendChild(el);
        el.addEventListener('click', (e) => { if (e.target === el) this.close(); });
        el.querySelector('.sh-x').addEventListener('click', () => this.close());
        const tabs = el.querySelector('.sh-tabs');
        for (const [id, label] of [['char', 'Postać'], ['skills', 'Umiejętności'], ['armor', 'Pancerz']]) {
            const t = document.createElement('button'); t.textContent = label; t.dataset.tab = id;
            t.addEventListener('click', () => { this.tab = id; this.render(); });
            tabs.appendChild(t);
        }
        this._el = el; this._body = el.querySelector('.sh-body'); this._tabs = tabs;
    },

    // Serwer przysłał stan umiejętności (przy wejściu) albo exp za zabicie potwora (gain) i ewentualne awanse (up)
    onSkills(m) {
        if (!m || !m.skills) return;
        this.skills = m.skills;
        const inv = typeof Inventory !== 'undefined' ? Inventory : null;
        if (inv && inv.toast) {
            if (m.gain) inv.toast('+' + m.gain + ' exp');
            for (const u of (m.up || [])) inv.toast('Awans: ' + ((m.skills[u.id] && m.skills[u.id].name) || u.id) + ' - poziom ' + u.level + '!');
        }
        if (this.isOpen && this.tab === 'skills') this.render();
    },

    toggle() { this.isOpen ? this.close() : this.open(); },
    open() {
        if (!this._el) return;
        for (const w of [typeof Inventory !== 'undefined' && Inventory, typeof Crafting !== 'undefined' && Crafting, typeof Hud !== 'undefined' && Hud, typeof MapWin !== 'undefined' && MapWin]) if (w && w.isOpen) w.close();
        this.isOpen = true; this._el.classList.add('open'); this.render();
    },
    close() { this.isOpen = false; if (this._el) this._el.classList.remove('open'); },

    // Suma bonusów pancerza ze wszystkich założonych przedmiotów: { def: 3, ... }
    armorBonuses() {
        const sum = {}, inv = typeof Inventory !== 'undefined' ? Inventory : null;
        if (!inv || !inv.equip) return sum;
        for (const slot of Object.keys(inv.equip)) {
            const it = inv.equip[slot] && inv.items[inv.equip[slot]];
            if (it && it.armor) for (const k of Object.keys(it.armor)) sum[k] = (sum[k] || 0) + it.armor[k];
        }
        return sum;
    },

    render() {
        if (!this._body) return;
        for (const t of this._tabs.children) t.classList.toggle('on', t.dataset.tab === this.tab);
        const b = this._body, row = (a, v) => '<div class="sh-row"><span>' + a + '</span><span>' + v + '</span></div>';
        const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        const inv = typeof Inventory !== 'undefined' ? Inventory : null;
        let h = '';
        if (this.tab === 'char') {
            const nick = (typeof Multiplayer !== 'undefined' && Multiplayer.nick) || '—', hud = typeof Hud !== 'undefined' ? Hud : {};
            const w = inv && inv.getWeapon && inv.getWeapon(), it = w && inv.items[w.id];
            h += '<div class="sh-nick">' + esc(nick) + '</div>' + row('Życie', Math.round(hud.hp == null ? 100 : hud.hp) + ' / ' + (hud.hpMax || 100)) + row('Mana', Math.round(hud.mana == null ? 100 : hud.mana) + ' / ' + (hud.manaMax || 100));
            h += row('Broń', w ? esc((it && it.name) || w.id) : 'brak (pięści)') + row('Obrażenia', w ? w.damage : 1) + row('Zasięg', w ? (w.ranged || w.reach) + ' m' + (w.ranged ? ' (dystansowa)' : '') : '—');
            const def = inv ? Object.values(inv.equip || {}).reduce((sum, id) => sum + ((id && inv.items[id] && inv.items[id].defense) || 0), 0) : 0;
            h += row('Obrona', def ? '+' + def : '0');
            if (w && w.tool) h += row('Narzędzie', w.tool === 'tree' ? 'drzewa (podwójny zbiór)' : 'kamienie (podwójny zbiór)');
        } else if (this.tab === 'skills') {
            const list = this.ORDER.filter((id) => this.skills[id]);
            h = list.length ? list.map((id) => {
                const s = this.skills[id], pct = s.need ? Math.round(100 * s.xp / s.need) : 100;
                return '<div style="padding:8px 0;border-bottom:1px solid rgba(255,255,255,.1)"><div style="display:flex;justify-content:space-between"><span>' + esc(s.name) + '</span><span>poz. ' + s.level + '</span></div>' +
                    '<div style="height:8px;margin-top:5px;border-radius:4px;background:rgba(255,255,255,.12);overflow:hidden"><div style="height:100%;width:' + pct + '%;background:#5fe08a"></div></div>' +
                    '<div style="font-size:11px;color:#9fb0c0;margin-top:2px">' + (s.need ? s.xp + ' / ' + s.need + ' exp' : 'poziom maksymalny') + '</div></div>';
            }).join('') : '<div class="sh-empty">Umiejętności wczytają się po wejściu do gry.</div>';
        } else {
            const bon = this.armorBonuses(), keys = Object.keys(bon), names = { def: 'Obrona' };
            h = keys.length ? keys.map((k) => row(names[k] || esc(k), '+' + bon[k])).join('') : '<div class="sh-empty">Brak bonusów z pancerza.<br>Załóż zbroję, aby zobaczyć tu jej premie.</div>';
            if (inv && inv.slots) h += '<div style="margin-top:10px">' + inv.slots.map((s) => { const id = inv.equip[s.id], it = id && inv.items[id]; return row(esc(s.label), it ? esc(it.name || id) : '—'); }).join('') + '</div>';
        }
        b.innerHTML = h;
    }
};
if (typeof module !== 'undefined') module.exports = Sheet;
