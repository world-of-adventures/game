// =====================================================================
//  HUD - górny pasek przycisków i okno ustawień/informacji.
//  Górny rząd (od lewej): koło zębate, plecak, crafting (plecak i crafting dodają się w inventory.js do #side-btns).
//  Koło zębate otwiera okno: tu są wszystkie informacje diagnostyczne (trójkąty, chunki, pozycja - tekst z #debug-info,
//  który ustawia main.js), stan połączenia z serwerem i przycisk "Powrót do menu".
//  Nowa informacja do okna: dopisz element w _buildPanel (albo użyj Hud.addInfo(el)).
// =====================================================================
const Hud = {
    config: { portraitYaw: 0.5, portraitDist: 1.1 },        // obrót głowy [rad] i odległość kamery [m] w ikonie gracza
    isOpen: false,
    _dom: null,
    _status: '',

    ICON_COMPASS: '<svg viewBox="0 0 32 32" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"><circle cx="16" cy="16" r="12.5" fill="rgba(255,255,255,.12)"/>' +
        '<path d="M16 5.5 L19.5 16 L12.5 16 Z" fill="#ff5a4a" stroke="none"/><path d="M16 26.5 L19.5 16 L12.5 16 Z" fill="rgba(255,255,255,.75)" stroke="none"/></svg>',
    ICON_GEAR: '<svg viewBox="0 0 32 32" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">' +
        '<circle cx="16" cy="16" r="4.5"/>' +
        '<path d="M14 3.5h4l.7 3.3 2.2.9 2.8-1.9 2.8 2.8-1.9 2.8.9 2.2 3.3.7v4l-3.3.7-.9 2.2 1.9 2.8-2.8 2.8-2.8-1.9-2.2.9-.7 3.3h-4l-.7-3.3-2.2-.9-2.8 1.9-2.8-2.8 1.9-2.8-.9-2.2-3.3-.7v-4l3.3-.7.9-2.2-1.9-2.8 2.8-2.8 2.8 1.9 2.2-.9z" fill="rgba(255,255,255,.14)"/></svg>',

    init() {
        if (typeof document === 'undefined' || this._dom) return;
        this._buildStyle();
        this._buildButton();
        this._buildPanel();
        this._buildCard();
        this.setStatus(this._status);
        if (typeof Appearance !== 'undefined') Appearance.onChange(() => this.refreshPortrait());
        if (typeof Auth !== 'undefined') Auth.onChange(() => this.refreshPortrait());
        this.refreshPortrait();
    },

    _buildStyle() {
        const css = document.createElement('style');
        css.textContent = `
            #gear-btn { position: relative; }
            /* przyciski funkcyjne: siatka od prawej; kółko zębate (1. rząd) i kompas (2. rząd) w skrajnej prawej kolumnie, reszta zawija się do drugiego rzędu (w pionie) */
            #side-btns { display: grid !important; direction: rtl; grid-template-columns: repeat(auto-fill, 40px); grid-auto-rows: 40px; gap: 8px; justify-content: start; max-width: calc(100vw - 205px); }
            @media (min-aspect-ratio: 1/1) { #side-btns { max-width: calc(100vw - 260px); } }
            #side-btns > * { direction: ltr; }
            #gear-btn { grid-row: 1; grid-column: 1; }
            #sheet-btn { }
            #map-btn { grid-row: 2; grid-column: 1; border-radius: 50% !important; }
            #gear-btn .dot { position: absolute; right: 3px; top: 3px; width: 9px; height: 9px; border-radius: 50%; background: #888; border: 1px solid rgba(0,0,0,.6); display: none; }
            #gear-btn.ok .dot { display: block; background: #5fe08a; }
            #gear-btn.warn .dot { display: block; background: #ffb54a; }
            #hud-panel { position: fixed; inset: 0; z-index: 45; display: none; align-items: center; justify-content: center; background: rgba(0,0,0,.45); }
            #hud-panel.open { display: flex; }
            #hud-panel .hp-card { width: min(92vw, 420px); max-height: 86vh; overflow-y: auto; box-sizing: border-box; padding: 14px; border-radius: 12px;
                background: rgba(20,28,34,.94); border: 2px solid rgba(255,255,255,.3); color: #fff; font: 14px sans-serif; }
            #hud-panel .hp-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; font-size: 17px; font-weight: bold; }
            #hud-panel .hp-x { width: 36px; height: 36px; border-radius: 10px; border: 2px solid rgba(255,255,255,.4); background: rgba(255,255,255,.08); color: #fff; font-size: 22px; touch-action: manipulation; }
            #hud-panel .hp-sec { margin: 10px 0 4px; font-size: 12px; color: #9fb0c0; text-transform: uppercase; letter-spacing: .5px; }
            #hud-panel .hp-box { padding: 8px 10px; border-radius: 8px; background: rgba(255,255,255,.07); font-size: 13px; line-height: 1.45; word-break: break-word; }
            #hud-panel #debug-info { position: static; max-width: none; padding: 0; background: none; border-radius: 0; color: #fff; font-size: 13px; white-space: pre-line; pointer-events: auto; }
            #hud-panel .hp-btn { display: block; width: 100%; margin-top: 14px; padding: 12px; border-radius: 10px; border: 2px solid #5fe08a; background: rgba(95,224,138,.15); color: #fff; font-size: 15px; touch-action: manipulation; cursor: pointer; }
            body.menu-open #hud-panel, body.menu-open #player-card { display: none !important; }
            #player-card { position: fixed; left: 8px; top: 10px; z-index: 19; display: flex; align-items: center; gap: 8px; pointer-events: none; }
            #player-card .pc-face { width: 54px; height: 54px; border-radius: 50%; box-sizing: border-box; border: 2px solid rgba(255,255,255,.55); background: rgba(20,28,34,.72) center / cover no-repeat; flex: none; }
            #player-card .pc-bars { width: 108px; display: flex; flex-direction: column; gap: 5px; }
            #player-card .pc-nick { font: bold 13px/14px sans-serif; color: #fff; text-shadow: 0 1px 3px #000, 0 0 3px #000; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: -1px; }
            #player-card .pc-bar { position: relative; height: 15px; box-sizing: border-box; border: 2px solid rgba(255,255,255,.6); border-radius: 8px; background: rgba(0,0,0,.55); overflow: hidden; }
            #player-card .pc-bar.mana { height: 11px; }
            #player-card .pc-fill { height: 100%; width: 100%; transition: width .25s; }
            #player-card .hp .pc-fill { background: linear-gradient(#ea5a45, #b32a1a); }
            #player-card .mana .pc-fill { background: linear-gradient(#5aa8ff, #2a63c9); }
            #player-card .pc-txt { position: absolute; inset: 0; text-align: center; font: bold 10px/11px sans-serif; color: #fff; text-shadow: 0 0 3px #000; }
            /* wąski ekran w pionie: karta pod rzędem przycisków funkcyjnych, żeby paski ich nie zasłaniały */
            @media (max-width: 330px) { #player-card { top: 58px; } }
        `;
        document.head.appendChild(css);
    },

    // Przycisk jako pierwszy w górnym rzędzie (#side-btns tworzy inventory.js; przy braku - własny rząd)
    _buildButton() {
        let side = document.getElementById('side-btns');
        if (!side) { side = document.createElement('div'); side.id = 'side-btns'; document.body.appendChild(side); }
        const b = document.createElement('button');
        b.id = 'gear-btn';
        b.className = 'side-btn';
        b.setAttribute('aria-label', 'Ustawienia i informacje');
        b.innerHTML = this.ICON_GEAR + '<span class="dot"></span>';
        b.addEventListener('click', () => this.toggle());
        side.insertBefore(b, side.firstChild);
        this._btn = b;
        // kompas (minimapa): jedyny okrągły przycisk funkcyjny, tuż pod kołem zębatym; klik otwiera okno mapy
        const m = document.createElement('button');
        m.id = 'map-btn';
        m.className = 'side-btn';
        m.setAttribute('aria-label', 'Mapa');
        m.innerHTML = this.ICON_COMPASS;
        m.addEventListener('click', () => MapWin.toggle());
        side.appendChild(m);
    },

    _buildPanel() {
        const p = document.createElement('div');
        p.id = 'hud-panel';
        p.innerHTML = '<div class="hp-card">' +
            '<div class="hp-head"><span>Ustawienia i informacje</span><button class="hp-x" aria-label="Zamknij">×</button></div>' +
            '<div class="hp-sec">Serwer</div><div class="hp-box hp-status"></div>' +
            '<button class="hp-btn hp-log" style="display:none">Kopiuj logi</button>' +
            '<button class="hp-btn hp-ovt">Test serwerów map</button><div class="hp-box hp-ovr" style="display:none;font-size:12px;line-height:1.5;white-space:pre-wrap"></div>' +
            '<div class="hp-sec">Informacje o grze</div><div class="hp-box hp-info"></div>' +
            '<div style="font-size:11px;opacity:.7;margin:6px 2px">Dane map: © autorzy OpenStreetMap (licencja ODbL).</div>' +
            '<button class="hp-btn hp-full">Pełny ekran</button>' +
            '<button class="hp-btn hp-menu">Powrót do menu</button></div>';
        document.body.appendChild(p);
        p.addEventListener('click', (e) => { if (e.target === p) this.close(); });
        p.querySelector('.hp-x').addEventListener('click', () => this.close());
        p.querySelector('.hp-menu').addEventListener('click', () => this.toMenu());
        const lg = p.querySelector('.hp-log');        // dziennik do diagnozy: widzi go tylko wskazane konto (debuglog.js)
        lg.addEventListener('click', async () => {
            const ok = await DebugLog.copy(); lg.textContent = ok ? 'Skopiowano (' + DebugLog._buf.length + ' wpisów)' : 'Nie udało się skopiować';
            setTimeout(() => { lg.textContent = 'Kopiuj logi'; }, 2500);
        });
        const ot = p.querySelector('.hp-ovt'), orr = p.querySelector('.hp-ovr');      // test serwerów map: które Overpass odpowiadają z tego telefonu
        ot.addEventListener('click', async () => {
            if (ot.disabled) return;
            ot.disabled = true; ot.textContent = 'Testuję serwery…'; orr.style.display = 'block'; orr.textContent = 'Wysyłam małe zapytanie do każdego serwera…';
            try {
                const res = await geoService.testOverpassHosts();
                const lines = res.map(r => (r.ok ? '✓ ' : '✗ ') + r.host.replace(/^https:\/\//, '').replace(/\/api\/interpreter$|\/interpreter$/, '') + ' - ' + (r.ok ? r.ms + ' ms' + (r.ageH !== null ? ', dane sprzed ' + r.ageH + ' h' : '') : r.reason + ' (' + r.ms + ' ms)'));
                orr.textContent = lines.join('\n');
                DebugLog.mark('test serwerów', lines.join(' | '));
            } catch (e) { orr.textContent = 'Test nie wyszedł: ' + (e && e.message || e); }
            ot.disabled = false; ot.textContent = 'Test serwerów map';
        });
        const fs = p.querySelector('.hp-full'), root = document.documentElement;
        const paint = () => { fs.textContent = document.fullscreenElement ? 'Wyjdź z pełnego ekranu' : 'Pełny ekran'; };
        if (!root.requestFullscreen) fs.style.display = 'none';      // np. iPhone/Safari nie wspiera
        fs.addEventListener('click', () => {
            if (!document.fullscreenElement) root.requestFullscreen().catch((e) => console.warn('Pełny ekran:', e));
            else if (document.exitFullscreen) document.exitFullscreen();
        });
        document.addEventListener('fullscreenchange', paint);
        this._dom = { panel: p, status: p.querySelector('.hp-status'), info: p.querySelector('.hp-info'), log: lg };
        const dbg = document.getElementById('debug-info');       // tekst z main.js (trójkąty, chunki...) przenosimy do okna
        if (dbg) this._dom.info.appendChild(dbg);
    },

    // ---- Karta gracza (lewy górny róg): głowa z wyglądu postaci, pasek życia i many ----
    _buildCard() {
        const c = document.createElement('div');
        c.id = 'player-card';
        c.innerHTML = '<div class="pc-face"></div><div class="pc-bars"><div class="pc-nick"></div>' +
            '<div class="pc-bar hp"><div class="pc-fill"></div><div class="pc-txt"></div></div>' +
            '<div class="pc-bar mana"><div class="pc-fill"></div></div></div>';
        document.body.appendChild(c);
        this._card = { root: c, face: c.querySelector('.pc-face'), hp: c.querySelector('.hp .pc-fill'), hpTxt: c.querySelector('.pc-txt'), nick: c.querySelector('.pc-nick'), mana: c.querySelector('.mana .pc-fill') };
        this.setHp(100, 100);
        this.setMana(100, 100);       // many jeszcze nic nie zużywa; pasek czeka na czary
    },
    setHp(v, max) {
        if (!this._card) return;
        const m = max || 100, p = Math.max(0, Math.min(1, v / m));
        this.hp = v; this.hpMax = m;
        this._card.hp.style.width = (p * 100) + '%';
        this._card.hpTxt.textContent = Math.round(v) + ' / ' + m;
    },
    setMana(v, max) {
        this.mana = v; this.manaMax = max || 100;
        if (!this._card) return;
        this._card.mana.style.width = Math.max(0, Math.min(100, v / (max || 100) * 100)) + '%';
    },

    // Zdjęcie głowy postaci (od przodu, lekko obróconej w prawo): jednorazowy render poza ekranem, bez stałego drugiego kontekstu WebGL
    refreshPortrait() {
        if (this._card && this._card.nick) this._card.nick.textContent = (typeof Multiplayer !== 'undefined' && Multiplayer.nick) || '';
        if (!this._card || typeof THREE === 'undefined' || typeof Player === 'undefined') return;
        clearTimeout(this._pt);
        this._pt = setTimeout(() => this._renderPortrait(), 50);
    },
    _renderPortrait() {
        let renderer = null, av = null;
        try {
            const S = 128;
            renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
            renderer.setClearColor(0x000000, 0);
            renderer.setPixelRatio(1);
            renderer.setSize(S, S);
            const scene = new THREE.Scene();
            scene.add(new THREE.AmbientLight(0xffffff, 0.85));
            const dl = new THREE.DirectionalLight(0xffffff, 0.9);
            dl.position.set(1.5, 3, 4);
            scene.add(dl);
            av = Player.create(typeof Appearance !== 'undefined' ? Appearance.current : undefined);
            av.root.rotation.y = this.config.portraitYaw;       // twarz skręcona w prawo patrzącego
            scene.add(av.root);
            av.root.updateWorldMatrix(true, true);
            const hp = new THREE.Vector3();
            av.parts.head.getWorldPosition(hp);           // przegub szyi; środek głowy jest o promień wyżej
            hp.y += Player.config.dims.headR * Player.config.scale;
            const cam = new THREE.PerspectiveCamera(30, 1, 0.05, 10);
            cam.position.set(hp.x, hp.y + 0.02, hp.z + this.config.portraitDist);
            cam.lookAt(hp.x, hp.y - 0.015, hp.z);
            renderer.render(scene, cam);
            this._card.face.style.backgroundImage = 'url(' + renderer.domElement.toDataURL('image/png') + ')';
        } catch (e) { console.warn('Portret gracza:', e && e.message); }
        if (av && av.dispose) av.dispose();
        if (renderer) { if (renderer.dispose) renderer.dispose(); if (renderer.forceContextLoss) renderer.forceContextLoss(); }
    },

    // Dowolny element informacyjny do okna
    addInfo(el) { if (this._dom) this._dom.info.appendChild(el); },

    // Komunikat o serwerze (z multiplayer.js): wskaźnik na kole zębatym + wiersz w oknie
    setStatus(text) {
        this._status = text || '';
        if (!this._dom) return;
        const t = this._status;
        this._dom.status.textContent = t || 'Gra jednoosobowa (brak połączenia z serwerem)';
        this._btn.classList.toggle('ok', /^Online/.test(t));
        this._btn.classList.toggle('warn', !!t && !/^Online/.test(t));
    },

    toggle() { this.isOpen ? this.close() : this.open(); },
    open() {
        if (!this._dom) return;
        if (typeof Inventory !== 'undefined' && Inventory.isOpen) Inventory.close();
        if (typeof Crafting !== 'undefined' && Crafting.isOpen) Crafting.close();
        if (typeof Sheet !== 'undefined' && Sheet.isOpen) Sheet.close();
        this.isOpen = true; this._dom.panel.classList.add('open');
        if (this._dom.log) this._dom.log.style.display = (typeof DebugLog !== 'undefined' && DebugLog.allowed()) ? '' : 'none';
    },
    close() { this.isOpen = false; if (this._dom) this._dom.panel.classList.remove('open'); },

    toMenu() {
        this.close();
        if (typeof MapWin !== 'undefined') MapWin.close();
        if (typeof Multiplayer !== 'undefined' && Multiplayer.leaveChar) Multiplayer.leaveChar();
        if (typeof Menu !== 'undefined') Menu.open('chars');
    }
};

if (typeof module !== 'undefined') module.exports = Hud;
