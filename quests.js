// =====================================================================
//  TABLICA OGŁOSZEŃ: okno z zadaniami (osobiste i publiczne). Otwiera się po stuknięciu w tablicę (board.js).
//  Zadania publiczne: na razie jedno - "Oczyść cmentarz z nieumarłych" z przyciskiem "Szybka podróż",
//  który przenosi gracza przed wejście na cmentarz z Europy wylosowany przez serwer. Nieumarłych jeszcze nie ma w grze - to na razie tylko lista i podróż.
//  Szybka podróż = zapamiętanie celu i przeładowanie gry (nowy region świata, nowe chunki), potem postać wchodzi do gry sama.
//  Nowe zadanie: dopisz do _publicList(). Zadania osobiste: _personalList() (puste, na później).
//  Cmentarz losuje SERWER (zbiera próbkę cmentarzy Europy w tle, zadanie zmienia się co godzinę i jest wspólne dla wszystkich graczy).
// =====================================================================
const Quests = {
    isOpen: false, _tab: 'public', _quest: null, _timer: null,
    // _quest = { id, name, where, ent, exp (kiedy wygasa, czas lokalny), seen } albo null (serwer jeszcze nie ma gotowego zadania - tablica pusta, bez wykrzyknika)

    // Start (main.js): odczyt zapisanego zadania (jeśli jeszcze nie wygasło), żeby tablica działała zaraz po przeładowaniu; resztę dostarcza serwer (zdarzenie 'quest')
    start() {
        if (this._timer) return;
        if (!this._quest) {
            try {
                const s = JSON.parse(localStorage.getItem('woa_quest') || 'null');
                if (s && s.id && s.ent && s.exp > Date.now()) this._quest = s;
            } catch (e) { }
        }
        this._sync();
        this._timer = setInterval(() => {            // wygaśnięcie: do czasu nowego zadania z serwera tablica jest pusta
            if (this._quest && Date.now() >= this._quest.exp) { this._quest = null; this._save(); this._sync(); if (this.isOpen) this._render(); }
        }, 30000);
    },
    // Zadanie z serwera: q = { id, name, where, left (ms do końca), ent:{lat,lon,faceLat,faceLon} } albo null
    setQuest(q) {
        if (!q || !q.id || !q.ent || !Number.isFinite(q.ent.lat)) { if (this._quest) { this._quest = null; this._save(); this._sync(); if (this.isOpen) this._render(); } return; }
        const same = this._quest && this._quest.id === q.id;
        let seen = same ? this._quest.seen : false;
        if (!same) { try { const o = JSON.parse(localStorage.getItem('woa_quest') || 'null'); if (o && o.id === q.id) seen = !!o.seen; } catch (e) { } }       // po przeładowaniu ten sam wykrzyknik nie wraca
        this._quest = { id: q.id, name: q.name || '', where: q.where || '', ent: q.ent, exp: Date.now() + Math.max(0, +q.left || 0), seen, ready: q.ready !== false, pack: q.pack !== undefined ? !!q.pack : q.ready !== false, goal: Math.max(1, +q.goal || 20), kills: Math.max(0, +q.kills || 0), done: !!q.done };      // pack: serwer ma gotową paczkę mapy celu (bez niej gra pobierze dane sama)
        DebugLog.mark('zadanie', `od serwera: ${q.id} gotowe=${q.ready !== false} paczka=${q.pack !== undefined ? !!q.pack : '?'} zombie=${q.kills || 0}/${q.goal || '?'} zostało ${Math.round((+q.left || 0) / 60000)} min`);
        this._save(); this._sync(); if (this.isOpen) this._render();
        if (typeof postGates === 'function') postGates();
    },
    _save() { try { if (this._quest) localStorage.setItem('woa_quest', JSON.stringify(this._quest)); else localStorage.removeItem('woa_quest'); } catch (e) { } },
    // wykrzyknik nad tablicą: gdy zadanie jest gotowe i jeszcze go nie otwarto
    _sync() { if (typeof NoticeBoard !== 'undefined') NoticeBoard.setMark(!!(this._quest && this._quest.ready !== false && !this._quest.seen)); },

    _build() {
        if (this._el) return;
        const css = document.createElement('style');
        css.textContent = `
            body.menu-open #quest-win { display: none !important; }
            #quest-win { position: fixed; inset: 0; z-index: 35; display: none; align-items: center; justify-content: center; background: rgba(0,0,0,.55); font-family: sans-serif; color: #fff; }
            #quest-win.open { display: flex; }
            #quest-win .qw-card { width: min(94vw, 520px); max-height: 86vh; box-sizing: border-box; display: flex; flex-direction: column; border-radius: 12px; background: rgba(32,24,16,.97); border: 2px solid #8a6a3a; box-shadow: 0 6px 24px rgba(0,0,0,.6); }
            #quest-win .qw-head { display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; font-weight: bold; font-size: 18px; border-bottom: 1px solid rgba(255,255,255,.2); }
            #quest-win .qw-x { width: 36px; height: 36px; font-size: 22px; border-radius: 8px; border: 2px solid rgba(255,255,255,.35); background: transparent; color: #fff; cursor: pointer; }
            #quest-win .qw-tabs { display: flex; gap: 6px; padding: 8px 12px 0; }
            #quest-win .qw-tab { flex: 1; padding: 9px 6px; font-size: 15px; font-weight: bold; border-radius: 8px 8px 0 0; border: 2px solid #8a6a3a; border-bottom: none; background: rgba(255,255,255,.06); color: #ddd; cursor: pointer; }
            #quest-win .qw-tab.on { background: #8a6a3a; color: #fff; }
            #quest-win .qw-body { padding: 12px; overflow: auto; border-top: 2px solid #8a6a3a; }
            #quest-win .qw-q { background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.18); border-radius: 10px; padding: 12px; margin-bottom: 10px; }
            #quest-win .qw-q h3 { margin: 0 0 6px; font-size: 17px; color: #ffd98a; }
            #quest-win .qw-q p { margin: 4px 0; font-size: 14px; line-height: 1.35; color: #eee; }
            #quest-win .qw-q .qw-dim { color: #b8b0a0; font-size: 13px; }
            #quest-win .qw-q .qw-prog { color: #e8d9a8; font-size: 14px; font-weight: 600; }
            #quest-win .qw-row { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
            #quest-win .qw-btn { flex: 1 1 140px; min-height: 44px; padding: 8px 12px; font-size: 15px; font-weight: bold; border-radius: 10px; border: 2px solid #5fd08a; background: #1f5a3a; color: #fff; cursor: pointer; }
            #quest-win .qw-btn.sec { border-color: rgba(255,255,255,.4); background: rgba(255,255,255,.08); font-weight: normal; }
            #quest-win .qw-btn:disabled { opacity: .5; cursor: default; }
            #quest-win .qw-empty { text-align: center; color: #b8b0a0; padding: 24px 8px; font-size: 14px; }
        `;
        document.head.appendChild(css);
        const e = document.createElement('div');
        e.id = 'quest-win';
        e.innerHTML = '<div class="qw-card"><div class="qw-head"><span>Tablica ogłoszeń</span><button class="qw-x" aria-label="Zamknij">×</button></div>' +
            '<div class="qw-tabs"><button class="qw-tab" data-t="personal">Osobiste</button><button class="qw-tab" data-t="public">Publiczne</button></div><div class="qw-body"></div></div>';
        document.body.appendChild(e);
        e.addEventListener('click', (ev) => { if (ev.target === e) this.close(); });
        e.querySelector('.qw-x').addEventListener('click', () => this.close());
        e.querySelector('.qw-tabs').addEventListener('click', (ev) => { const t = ev.target.dataset && ev.target.dataset.t; if (t) { this._tab = t; this._render(); } });
        this._el = e; this._body = e.querySelector('.qw-body');
    },

    toggle() { this.isOpen ? this.close() : this.open(); },
    open() {
        if (this._quest && typeof prewarmQuest === 'function') prewarmQuest(this._quest);        // dane celu do cache, zanim gracz stuknie "Szybka podróż"
        this._build();
        for (const w of [typeof Inventory !== 'undefined' && Inventory, typeof Crafting !== 'undefined' && Crafting, typeof Hud !== 'undefined' && Hud, typeof Sheet !== 'undefined' && Sheet, typeof MapWin !== 'undefined' && MapWin]) if (w && w.isOpen) w.close();
        this.isOpen = true; this._el.classList.add('open');
        if (this._quest && !this._quest.seen) { this._quest.seen = true; this._save(); this._sync(); }      // wykrzyknik znika po otwarciu tablicy
        this._render();
    },
    close() { this.isOpen = false; if (this._el) this._el.classList.remove('open'); },

    _fmtKm(m) { return m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(m < 10000 ? 1 : 0).replace('.', ',') + ' km'; },
    _mk(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; },

    // Stan zadań osobistych i złota z serwera: { gold, q: { id: { name, goal, exp, gold, on, n } } }
    onProg(m) {
        if (!m) return;
        this._prog = m;
        if (typeof Inventory !== 'undefined' && Inventory.setGold) Inventory.setGold(m.gold);
        this._markPersonal();
        if (this.isOpen) this._render();
    },
    _markPersonal() { /* miejsce na wykrzyknik nad zadaniem osobistym (później) */ },
    _personalList() {
        const P = this._prog, out = [];
        if (!P || !P.q) return out;
        const descr = { wolves: 'Wilków w okolicy jest za dużo. Zabij 10 wilków poza strefą bezpieczną.' };
        for (const id of Object.keys(P.q)) {
            const d = P.q[id], done = d.on && d.n >= d.goal;
            const box = this._mk('div', 'qw-q');
            box.appendChild(this._mk('h3', '', d.name));
            box.appendChild(this._mk('p', '', descr[id] || ''));
            if (d.on) box.appendChild(this._mk('p', 'qw-prog', 'Postęp: ' + d.n + ' / ' + d.goal));
            box.appendChild(this._mk('p', 'qw-dim', 'Nagroda: ' + d.exp + ' exp i ' + d.gold + ' złota.'));
            const row = this._mk('div', 'qw-row');
            const b = this._mk('button', 'qw-btn', done ? 'Odbierz nagrodę' : d.on ? 'W trakcie…' : 'Przyjmij zadanie');
            if (d.on && !done) b.disabled = true;
            b.addEventListener('click', async () => {
                b.disabled = true;
                const r = typeof Multiplayer !== 'undefined' ? await Multiplayer.pquest(done ? 'claim' : 'accept', id) : null;
                if (!r || !r.ok) { if (typeof Inventory !== 'undefined') Inventory.toast(r ? 'Nie udało się (' + r.reason + ')' : 'Brak odpowiedzi serwera'); this._render(); return; }
                if (done && typeof Inventory !== 'undefined') Inventory.toast('Nagroda: ' + r.exp + ' exp i ' + r.gold + ' złota');
            });
            row.appendChild(b); box.appendChild(row);
            out.push(box);
        }
        return out;
    },
    _publicList() {
        const Q = this._quest; if (!Q) return [];
        const left = Math.max(0, Q.exp - Date.now()), mins = Math.ceil(left / 60000);
        const q = this._mk('div', 'qw-q');
        q.appendChild(this._mk('h3', '', 'Oczyść cmentarz z nieumarłych'));
        q.appendChild(this._mk('p', '', 'Nieumarli zalegli na starym cmentarzu. Zbierz drużynę i przepędź ich, zanim wyjdą poza jego mury.'));
        q.appendChild(this._mk('p', 'qw-prog', Q.done ? 'Cmentarz oczyszczony! Dziękujemy wszystkim, którzy pomogli.' : 'Pokonani nieumarli (razem z innymi graczami): ' + Q.kills + ' / ' + Q.goal));
        q.appendChild(this._mk('p', 'qw-dim', 'Miejsce: ' + (Q.name || 'cmentarz') + (Q.where ? ' (okolice: ' + Q.where + ')' : '')));
        q.appendChild(this._mk('p', 'qw-dim', 'Nagroda: wkrótce. Ogłoszenie wisi jeszcze ok. ' + (mins >= 60 ? '1 godz.' : mins + ' min') + '.'));
        const row = this._mk('div', 'qw-row');
        const ready = Q.ready !== false;
        const go = this._mk('button', 'qw-btn', ready ? 'Szybka podróż' : 'Przygotowuję miejsce…');
        if (!ready) go.disabled = true;                                    // serwer pobiera mapę celu; gdy skończy, okno odświeży się samo (nowe 'quest' z ready=true)
        go.addEventListener('click', () => { if (this._quest && this._quest.ready !== false) this._travel(); });
        row.appendChild(go);
        q.appendChild(row);
        if (!ready) q.appendChild(this._mk('p', 'qw-dim', 'Mapa okolicy cmentarza jeszcze się przygotowuje, to potrwa do kilku minut. Przycisk włączy się sam.'));
        q.appendChild(this._mk('p', 'qw-dim', 'Podróż przeniesie Cię przed wejście na cmentarz. W razie śmierci wrócisz tam, gdzie się pojawiłeś.'));
        return [q];
    },

    _render() {
        if (!this._el) return;
        for (const b of this._el.querySelectorAll('.qw-tab')) b.classList.toggle('on', b.dataset.t === this._tab);
        this._body.textContent = '';
        const list = this._tab === 'personal' ? this._personalList() : this._publicList();
        if (!list.length) this._body.appendChild(this._mk('div', 'qw-empty', this._tab === 'personal' ? 'Brak zadań osobistych (wczytują się po wejściu do gry).' : 'Brak ogłoszeń. Zajrzyj tu później.'));
        for (const x of list) this._body.appendChild(x);
    },

    _travel() {
        const Q = this._quest; if (!Q) return;
        let lk = null; try { if (typeof Appearance !== 'undefined' && Appearance.current) lk = Appearance.encode(Appearance.current); } catch (e) { }
        if (typeof travelTo === 'function' && typeof playerGroup !== 'undefined' && playerGroup && !(typeof Menu !== 'undefined' && Menu.isOpen)) {
            this.close();
            if (typeof TravelScreen !== 'undefined') TravelScreen.show(Q.name || 'cmentarz', lk);        // animacja jazdy na kapibarze; w tym czasie świat przestawia się w miejscu (bez przeładowania gry i bez ponownego logowania)
            travelTo({ qid: Q.id, name: Q.name || 'cmentarz', lat: Q.ent.lat, lon: Q.ent.lon, face: { lat: Q.ent.faceLat, lon: Q.ent.faceLon } });
            return;
        }
        const t = { lat: Q.ent.lat, lon: Q.ent.lon, face: { lat: Q.ent.faceLat, lon: Q.ent.faceLon }, name: Q.name || 'cmentarz', charId: (typeof Multiplayer !== 'undefined' && Multiplayer.charId) || '', lk, t: Date.now() };
        try { localStorage.setItem('woa_travel', JSON.stringify(t)); } catch (e) { if (typeof Inventory !== 'undefined') Inventory.toast('Nie mogę zapisać celu podróży'); return; }
        this.close();
        if (typeof TravelScreen !== 'undefined') TravelScreen.show(t.name, lk);       // animacja jazdy na środku ekranu; w tym czasie gra przeładowuje się z nowym miejscem
        setTimeout(() => location.reload(), 900);
    }
};
if (typeof module !== 'undefined') module.exports = Quests;
