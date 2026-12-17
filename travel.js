// =====================================================================
//  EKRAN SZYBKIEJ PODRÓŻY: na środku ekranu gracz pędzi na kapibarze (te same modele i animacje co w grze), a w tle gra wczytuje nowe miejsce.
//  show(nazwa, lk): pokazuje ekran od razu (też zaraz po przeładowaniu gry, bo podróż = przeładowanie z nowym punktem startu).
//  finish(): płynnie chowa ekran (main.js woła, gdy okolica postaci jest załadowana; jest też automatyczny limit 2 minut).
//  lk = zapisany wygląd postaci (Appearance.encode); bez niego rysujemy bieżący.
// =====================================================================
const TravelScreen = {
    active: false, MAX_MS: 120000, MIN_MS: 2500,

    show(name, lk) {
        this._logged = false;
        if (this.active || typeof document === 'undefined') return;
        this.active = true; this._t0 = performance.now();
        const css = document.createElement('style');
        css.textContent = `
            body.travel-on #main-menu-overlay { display: none !important; }
            #travel-screen { position: fixed; inset: 0; z-index: 5000; background: radial-gradient(ellipse at 50% 60%, #2b3a55 0%, #121a2b 70%, #0a0f1a 100%); color: #fff; font-family: sans-serif; transition: opacity .6s; }
            #travel-screen canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
            #travel-screen .ts-t { position: absolute; left: 0; right: 0; top: 11%; text-align: center; font-size: 26px; font-weight: bold; text-shadow: 0 2px 6px #000; }
            #travel-screen .ts-bar { position: absolute; left: 12%; right: 12%; bottom: 8%; height: 10px; border-radius: 6px; background: rgba(255,255,255,.14); border: 1px solid rgba(255,255,255,.28); overflow: hidden; }
            #travel-screen .ts-fill { height: 100%; width: 0; border-radius: 6px; background: linear-gradient(90deg, #4aa3ff, #7fd1ff); box-shadow: 0 0 8px rgba(127,209,255,.7); }
            #travel-screen .ts-n { position: absolute; left: 12px; right: 12px; bottom: 4%; text-align: center; font-size: 13px; color: #9fb0c8; text-shadow: 0 1px 3px #000; opacity: 0; transition: opacity .5s; }
            #travel-screen .ts-n.on { opacity: 1; }
            #travel-screen .ts-s { position: absolute; left: 12px; right: 12px; bottom: 14%; text-align: center; font-size: 16px; color: #cdd6e6; text-shadow: 0 1px 4px #000; }
        `;
        document.head.appendChild(css); this._css = css;
        const el = document.createElement('div'); el.id = 'travel-screen';
        el.innerHTML = '<canvas></canvas><div class="ts-t">Szybka podróż</div><div class="ts-s"></div><div class="ts-bar"><div class="ts-fill"></div></div><div class="ts-n">Trwa to dłużej niż zwykle (wolne łącze albo serwer map) - gra pracuje dalej</div>';
        this._stage = 0; this._val = 0; this._done = false;
        document.body.appendChild(el); this._el = el; document.body.classList.add('travel-on');
        this.setText(name ? 'Cel: ' + name : '');
        try { this._three(lk); } catch (e) { console.warn('[Travel]', e); }
        this._guard = setTimeout(() => this.finish(true), this.MAX_MS);
    },
    // Etapy paska: czas pobierania jest nieznany, więc pasek rośnie płynnie do końca bieżącego etapu (nigdy nie "stoi"), a skacze dalej, gdy gra przejdzie do kolejnego.
    STAGES: [0, 12, 50, 75, 95],
    STAGE_OF: { 'Łączę z serwerem…': 0, 'Pobieram mapę okolicy…': 1, 'Ładuję okolicę…': 2, 'Pobieram drogi i budynki…': 3 },
    setText(t) {
        if (!this._el) return;
        this._el.querySelector('.ts-s').textContent = t || '';
        const st = this.STAGE_OF[t];
        if (st !== undefined && st > this._stage) this._stage = st;        // etapy tylko rosną (okolica i drogi mogą się przeplatać)
    },
    _tickBar(dt, now) {
        const st = this.STAGES, lo = st[this._stage], cap = this._done ? 100 : (st[this._stage + 1] !== undefined ? st[this._stage + 1] - 1 : 98);
        const tau = this._done || this._val < lo ? 0.35 : 7;               // do początku etapu szybko, w etapie powoli (asymptotycznie do końca etapu)
        this._val += (cap - this._val) * (1 - Math.exp(-dt / tau));
        this._el.querySelector('.ts-fill').style.width = Math.min(100, this._val).toFixed(1) + '%';
        this._el.querySelector('.ts-n').classList.toggle('on', !this._done && now - this._t0 > 20000);
    },

    _three(lk) {
        const cv = this._el.querySelector('canvas');
        const r = this._r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
        r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); r.setClearColor(0x000000, 0);
        const sc = this._sc = new THREE.Scene();
        sc.add(new THREE.AmbientLight(0xffffff, 0.85));
        const dl = new THREE.DirectionalLight(0xffffff, 0.9); dl.position.set(2, 4, 5); sc.add(dl);
        const cam = this._cam = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
        cam.position.set(0.4, 1.35, 5.2); cam.lookAt(0, 1.0, 0);
        const look = (lk && Array.isArray(lk) && typeof Appearance !== 'undefined') ? Appearance.decode(lk) : (typeof Appearance !== 'undefined' ? Appearance.current : undefined);
        const av = this._av = Player.create(look), rig = this._rig = CapyModel.create();
        const g = this._g = new THREE.Group();
        g.add(rig.root); g.add(av.root);
        this._seatY = Mount.sit(av, rig);
        g.rotation.y = Math.PI / 2 - 0.35;                      // jedzie w prawo, widać go z boku (trochę z przodu)
        sc.add(g);
        // pasy na ziemi przesuwają się w lewo: wrażenie pędu
        const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16 });
        this._bars = [];
        for (let i = 0; i < 14; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(1.6 + (i % 3) * 0.8, 0.02, 0.07), mat); m.position.set(-9 + i * 1.4, 0.001, (i % 4 - 1.5) * 0.7 + 0.6); sc.add(m); this._bars.push(m); }
        this._last = performance.now();
        const loop = () => {
            if (!this.active) return;
            this._raf = requestAnimationFrame(loop);
            const now = performance.now(), dt = Math.min(0.05, (now - this._last) / 1000); this._last = now;
            const w = cv.clientWidth, h = cv.clientHeight;
            if (cv.width !== Math.round(w * r.getPixelRatio()) || cv.height !== Math.round(h * r.getPixelRatio())) { r.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
            rig.update(dt, 8.5);
            av.root.position.y = this._seatY + (rig.body.position.y - CapyModel.BODY_Y) * CapyModel.config.riderBob;
            av.update(dt, Mount._st);
            for (const b of this._bars) { b.position.x -= dt * 9; if (b.position.x < -9) b.position.x += 19.6; }
            const dots = '.'.repeat(1 + Math.floor(now / 400) % 3);
            this._el.querySelector('.ts-t').textContent = 'Szybka podróż' + dots;
            this._tickBar(dt, now);
            r.render(sc, cam);
        };
        loop();
    },

    // Chowa ekran (po minimalnym czasie pokazu, żeby animacja nie mignęła)
    finish(force) {
        if (!this.active) return;
        this._done = true;                                  // pasek dobiega do 100% podczas wygaszania
        const wait = force ? 0 : Math.max(0, this.MIN_MS - (performance.now() - this._t0));
        setTimeout(() => {
            if (!this._el) return;
            clearTimeout(this._guard);
            this._el.style.opacity = '0';
            setTimeout(() => {
                this.active = false; cancelAnimationFrame(this._raf);
                try { if (this._rig) this._rig.dispose(); if (this._r) this._r.dispose(); } catch (e) { }
                document.body.classList.remove('travel-on');
                if (this._el) this._el.remove(); if (this._css) this._css.remove();
                this._el = this._css = this._r = null;
            }, 650);
        }, wait);
    }
};
if (typeof module !== 'undefined') module.exports = TravelScreen;
