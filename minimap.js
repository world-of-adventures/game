// =====================================================================
//  MAPA (kompas w prawym górnym rogu otwiera okno z mapą okolicy)
//  Widok z góry, północ u góry, środek = nasza postać (można przesunąć palcem, przycisk ◎ wraca na środek).
//  Rysuje to, co klient i tak zna z OSM: obszary (las, woda, pola...), cieki, drogi, budynki,
//  oraz wilki i innych graczy, którzy są w zasięgu gry (nic poza tym, żadnego śledzenia).
//  Dane: main.js woła MapWin.addOsm(parsed) po każdym kafelku OSM i MapWin.tick(x, z, rot, azymut) co klatkę.
//  Igła kompasu na przycisku obraca się razem z kamerą (zawsze wskazuje północ).
//  Nowa warstwa (np. punkty zainteresowania): dopisz rysowanie w _draw().
// =====================================================================
const MapWin = {
    isOpen: false,
    cfg: { zoomMin: 0.04, zoomMax: 6, zoom: 1.6, redrawMs: 250 },
    _ovAreas: [], _areas: [], _roads: [], _waterways: [], _buildings: [],
    _px: 0, _pz: 0, _rot: 0, _panX: 0, _panZ: 0, _needle: -999,

    // Zmiana miejsca (szybka podróż): stara geometria leży we współrzędnych poprzedniego regionu
    reset() { this._ovAreas = []; this._areas = []; this._roads = []; this._waterways = []; this._buildings = []; this._panX = 0; this._panZ = 0; },

    // overview = uproszczone dane z szerszej okolicy: obszary leżą pod szczegółowymi, bez budynków
    addOsm(parsed, overview) {
        if (!parsed) return;
        for (const a of parsed.areas || []) (overview ? this._ovAreas : this._areas).push(a);
        for (const r of parsed.roads || []) this._roads.push(r);
        for (const w of parsed.waterways || []) this._waterways.push(w);
        if (!overview) for (const b of parsed.buildings || []) this._buildings.push(b);
        this._roads.sort((a, b) => a.width - b.width);
    },

    // co klatkę: pozycja gracza, jego obrót i azymut kamery (igła kompasu)
    tick(x, z, rot, azimuth) {
        this._px = x; this._pz = z; this._rot = rot || 0;
        if (typeof azimuth === 'number' && Math.abs(azimuth - this._needle) > 0.01) {
            this._needle = azimuth;
            const svg = document.querySelector('#map-btn svg');
            if (svg) svg.style.transform = 'rotate(' + (azimuth * 180 / Math.PI).toFixed(1) + 'deg)';
        }
    },

    _build() {
        if (this._el) return;
        const css = document.createElement('style');
        css.textContent = `
            body.menu-open #map-win { display: none !important; }
            #map-win { position: fixed; inset: 0; z-index: 30; display: none; align-items: center; justify-content: center; background: rgba(0,0,0,.55); font-family: sans-serif; color: #fff; }
            #map-win.open { display: flex; }
            #map-win .mw-card { width: min(96vw, 640px); height: min(88vh, 640px); box-sizing: border-box; display: flex; flex-direction: column; border-radius: 12px; background: rgba(20,28,34,.96); border: 2px solid rgba(255,255,255,.3); }
            #map-win .mw-head { display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; font-weight: bold; border-bottom: 1px solid rgba(255,255,255,.2); }
            #map-win .mw-home { margin-left: 10px; padding: 4px 10px; font-size: 14px; font-weight: bold; color: #fff; background: rgba(70,110,170,.9); border: 1px solid rgba(255,255,255,.35); border-radius: 8px; cursor: pointer; }
            #map-win .mw-home.armed { background: #c0392b; }
            #map-win .mw-zl { display: flex; align-items: center; gap: 6px; font-weight: normal; font-size: 14px; margin-left: auto; margin-right: 10px; cursor: pointer; }
            #map-win .mw-zl input { width: 20px; height: 20px; margin: 0; accent-color: #4ade80; }
            #map-win .mw-x { width: 36px; height: 36px; font-size: 22px; border-radius: 8px; border: 2px solid rgba(255,255,255,.35); background: transparent; color: #fff; cursor: pointer; }
            #map-win .mw-view { position: relative; flex: 1; min-height: 0; overflow: hidden; border-radius: 0 0 10px 10px; }
            #map-win canvas { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; cursor: grab; }
            #map-win .mw-tools { position: absolute; right: 8px; bottom: 8px; display: flex; flex-direction: column; gap: 6px; }
            #map-win .mw-tools button { width: 42px; height: 42px; font-size: 22px; font-weight: bold; padding: 0; border-radius: 10px; border: 2px solid rgba(255,255,255,.45); background: rgba(20,28,34,.8); color: #fff; touch-action: manipulation; cursor: pointer; }
            #map-win .mw-note { position: absolute; left: 8px; bottom: 8px; font-size: 12px; color: #fff; text-shadow: 0 1px 3px #000, 0 0 3px #000; pointer-events: none; }
            #map-win .mw-terr { position: absolute; left: 84px; bottom: 6px; display: flex; align-items: center; gap: 8px; max-width: calc(100% - 84px - 60px); padding: 4px 12px 4px 6px; border-radius: 10px; background: rgba(20,28,34,.82); border: 1px solid rgba(255,255,255,.3); pointer-events: none; }
            #map-win .mw-terr canvas { position: static; inset: auto; width: 33px; height: 39px; flex: none; cursor: default; touch-action: auto; }
            #map-win .mw-terr span { font-weight: bold; font-size: 14px; line-height: 1.2; text-shadow: 0 1px 2px #000; }
            #map-win .mw-n { position: absolute; top: 8px; left: 50%; transform: translateX(-50%); font-weight: bold; font-size: 15px; text-shadow: 0 1px 3px #000, 0 0 3px #000; pointer-events: none; }
        `;
        document.head.appendChild(css);
        const e = document.createElement('div');
        e.id = 'map-win';
        e.innerHTML = '<div class="mw-card"><div class="mw-head"><span>Mapa</span><button class="mw-home" type="button">⌂ Powrót</button><label class="mw-zl"><input type="checkbox" class="mw-zc"> Podgląd stref</label><button class="mw-x" aria-label="Zamknij">×</button></div>' +
            '<div class="mw-view"><canvas></canvas><div class="mw-n">N</div><div class="mw-note"></div>' +
            '<div class="mw-terr"><canvas width="44" height="52"></canvas><span></span></div>' +
            '<div class="mw-tools"><button data-a="in" aria-label="Przybliż">+</button><button data-a="out" aria-label="Oddal">−</button><button data-a="c" aria-label="Na środek">◎</button></div></div></div>';
        document.body.appendChild(e);
        const zc = e.querySelector('.mw-zc');
        try { zc.checked = localStorage.getItem('woa_zone_preview') === '1'; } catch (err) { }
        zc.addEventListener('change', () => { this._zones = zc.checked; try { localStorage.setItem('woa_zone_preview', zc.checked ? '1' : '0'); } catch (err) { } this._draw(); });
        this._zones = zc.checked;
        // powrót do miasta początkowego: dwa stuknięcia (pierwsze prosi o potwierdzenie), żeby nie teleportować się przez przypadek
        const hb = e.querySelector('.mw-home'); let hbT = 0;
        hb.addEventListener('click', () => {
            if (!hb.classList.contains('armed')) { hb.classList.add('armed'); hb.textContent = 'Na pewno?'; hbT = setTimeout(() => { hb.classList.remove('armed'); hb.textContent = '⌂ Powrót'; }, 3000); return; }
            clearTimeout(hbT); hb.classList.remove('armed'); hb.textContent = '⌂ Powrót';
            if (typeof returnHome === 'function') returnHome();
        });
        e.addEventListener('click', (ev) => { if (ev.target === e) this.close(); });
        e.querySelector('.mw-x').addEventListener('click', () => this.close());
        e.querySelector('.mw-tools').addEventListener('click', (ev) => {
            const a = ev.target.dataset && ev.target.dataset.a; if (!a) return;
            if (a === 'c') { this._panX = this._panZ = 0; } else this._zoomBy(a === 'in' ? 1.6 : 1 / 1.6);
            this._draw();
        });
        const cv = this._cv = e.querySelector('canvas');
        // jeden palec przesuwa mapę, dwa palce (szczypanie / rozsuwanie) zmieniają skalę
        const ptrs = new Map();
        let pinch = 0;
        const dist = () => { const [a, b] = [...ptrs.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
        cv.addEventListener('pointerdown', (ev) => {
            ptrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); cv.setPointerCapture(ev.pointerId);
            if (ptrs.size === 2) pinch = dist();
        });
        cv.addEventListener('pointermove', (ev) => {
            const p = ptrs.get(ev.pointerId); if (!p) return;
            if (ptrs.size === 2) {
                p.x = ev.clientX; p.y = ev.clientY;
                const d = dist();
                if (pinch > 0 && d > 0) { this._zoomBy(d / pinch); this._draw(); }
                pinch = d;
            } else if (ptrs.size === 1) {
                this._panX -= (ev.clientX - p.x) / this.cfg.zoom; this._panZ -= (ev.clientY - p.y) / this.cfg.zoom;
                p.x = ev.clientX; p.y = ev.clientY; this._draw();
            }
        });
        const end = (ev) => { ptrs.delete(ev.pointerId); pinch = 0; };
        cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
        cv.addEventListener('wheel', (ev) => { ev.preventDefault(); this._zoomBy(ev.deltaY < 0 ? 1.15 : 1 / 1.15); this._draw(); }, { passive: false });
        this._el = e;
    },
    _zoomBy(k) { this.cfg.zoom = Math.max(this.cfg.zoomMin, Math.min(this.cfg.zoomMax, this.cfg.zoom * k)); },

    toggle() { this.isOpen ? this.close() : this.open(); },
    open() {
        this._build();
        for (const w of [typeof Inventory !== 'undefined' && Inventory, typeof Crafting !== 'undefined' && Crafting, typeof Hud !== 'undefined' && Hud, typeof Sheet !== 'undefined' && Sheet]) if (w && w.isOpen) w.close();
        this.isOpen = true; this._panX = this._panZ = 0;
        this._el.classList.add('open');
        if (this.onOpen) this.onOpen();
        this._draw();
        this._timer = setInterval(() => this._draw(), this.cfg.redrawMs);
    },
    close() {
        this.isOpen = false; clearInterval(this._timer);
        if (this._el) this._el.classList.remove('open');
    },

    _css(c) { return 'rgb(' + Math.round(c[0] * 255) + ',' + Math.round(c[1] * 255) + ',' + Math.round(c[2] * 255) + ')'; },

    _draw() {
        const cv = this._cv; if (!cv || !this.isOpen) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
        if (!W || !H) return;
        if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
        const g = cv.getContext('2d'), s = this.cfg.zoom;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        const cx = this._px + this._panX, cz = this._pz + this._panZ;
        const X = (x) => W / 2 + (x - cx) * s, Z = (z) => H / 2 + (z - cz) * s;
        const vx0 = cx - W / 2 / s, vx1 = cx + W / 2 / s, vz0 = cz - H / 2 / s, vz1 = cz + H / 2 / s;
        const inView = (b) => b[2] >= vx0 && b[0] <= vx1 && b[3] >= vz0 && b[1] <= vz1;

        g.fillStyle = this._css(BIOMES.default.col); g.fillRect(0, 0, W, H);

        // obszary: od najmniej do najbardziej ważnych (GROUND_ORDER od końca), woda na wierzchu
        const ring = (a) => {
            g.beginPath();
            for (const r of a.rings) {
                for (let i = 0; i < r.length; i += 2) { if (i === 0) g.moveTo(X(r[0]), Z(r[1])); else g.lineTo(X(r[i]), Z(r[i + 1])); }
                g.closePath();
            }
            g.fill('evenodd');
        };
        const order = GROUND_ORDER.slice().reverse().concat(['water']);
        for (const list of [this._ovAreas, this._areas]) for (const kind of order) {
            g.fillStyle = kind === 'water' ? '#3f7fbf' : this._css(BIOMES[kind].col);
            for (const a of list) if (a.kind === kind && inView(a.bbox)) ring(a);
        }
        g.lineCap = g.lineJoin = 'round';
        g.strokeStyle = '#3f7fbf';
        for (const w of this._waterways) this._line(g, w.points, Math.max(1.5, w.width * s), X, Z, vx0, vx1, vz0, vz1);
        const roads = this._roads;
        for (const r of roads) { g.strokeStyle = '#6b5d4a'; this._line(g, r.points, Math.max(2.2, r.width * s + 1.6), X, Z, vx0, vx1, vz0, vz1); }
        for (const r of roads) { g.strokeStyle = r.width >= 6 ? '#e2d3b0' : '#cbb98f'; this._line(g, r.points, Math.max(1.2, r.width * s), X, Z, vx0, vx1, vz0, vz1); }
        g.fillStyle = '#5b4a45'; g.strokeStyle = '#2d2420'; g.lineWidth = 1;
        for (const b of this._buildings) {
            if (b.cx + b.r < vx0 || b.cx - b.r > vx1 || b.cz + b.r < vz0 || b.cz - b.r > vz1) continue;
            g.beginPath();
            for (let i = 0; i < b.pts.length; i += 2) { const x = X(b.cx + b.pts[i]), z = Z(b.cz + b.pts[i + 1]); if (i === 0) g.moveTo(x, z); else g.lineTo(x, z); }
            g.closePath(); g.fill(); g.stroke();
        }

        // podgląd stref (tylko podgląd - gra ich jeszcze nie egzekwuje): półprzezroczysta nakładka niebieska / żółta / czerwona
        if (this._zones && typeof Places !== 'undefined') {
            const Z = Places.ZONE, maxR = 5000 * 1.0, list = [];
            for (const p of Places.hubs()) { const R = Z.R[p.kind]; if (R && p.x > vx0 - R && p.x < vx1 + R && p.z > vz0 - R && p.z < vz1 + R) list.push(p); }
            const cell = 10, cols = ['rgba(59,130,246,.34)', 'rgba(250,204,21,.38)', 'rgba(220,38,38,.38)'];
            for (let py = 0; py < H; py += cell) for (let pxx = 0; pxx < W; pxx += cell) {
                const wx = cx + (pxx + cell / 2 - W / 2) / s, wz = cz + (py + cell / 2 - H / 2) / s;
                g.fillStyle = cols[Places.zoneAt(wx, wz, list).z]; g.fillRect(pxx, py, cell, cell);
            }
        }

        // biała strefa bezpieczna wokół tablicy (lista od serwera): jasny, półprzezroczysty krąg z obwódką
        if (typeof SafeZone !== 'undefined' && SafeZone.list.length) {
            for (const h of SafeZone.list) {
                const m = SafeZone.pos(h); if (!m) continue;
                const hx = X(m.x), hz = Z(m.z), hr = Math.max(7, h.r * s); if (hx < -hr || hz < -hr || hx > W + hr || hz > H + hr) continue;
                g.beginPath(); g.arc(hx, hz, hr, 0, 6.2832); g.fillStyle = 'rgba(255,255,255,.28)'; g.fill(); g.lineWidth = 2.5; g.strokeStyle = 'rgba(255,255,255,.95)'; g.stroke();
            }
        }

        // miejscowości: nazwa (prawdziwa z OSM), a przy odwiedzonych także herb
        if (typeof Places !== 'undefined') {
            g.textAlign = 'center'; g.lineJoin = 'round';
            for (const p of Places.visible(s)) {
                const px = X(p.x), pz = Z(p.z); if (px < -80 || pz < -40 || px > W + 80 || pz > H + 40) continue;
                const k = Places.KIND[p.kind], vis = Places.isVisited(p);
                let ty = pz;
                if (vis) { const hs = k.s * 2, im = Places.herb(p); try { g.drawImage(im, px - hs * 0.42, pz - hs * 0.5, hs * 0.84, hs); } catch (e) { } ty = pz + hs * 0.5 + k.s; }
                g.font = (p.kind === 'city' || p.kind === 'town' ? 'bold ' : '') + k.s + 'px sans-serif';
                g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.8)'; g.strokeText(p.name, px, ty);
                g.fillStyle = vis ? '#fff' : 'rgba(225,225,225,.7)'; g.fillText(p.name, px, ty);
            }
        }

        // inni gracze i wilki (tylko to, co gra już pokazuje w świecie)
        const dot = (x, z, col, r, label) => {
            const px = X(x), pz = Z(z); if (px < -20 || pz < -20 || px > W + 20 || pz > H + 20) return;
            g.beginPath(); g.arc(px, pz, r, 0, 6.2832); g.fillStyle = col; g.fill(); g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke();
            if (label) { g.font = 'bold 11px sans-serif'; g.textAlign = 'center'; g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(label, px, pz - r - 4); g.fillStyle = '#fff'; g.fillText(label, px, pz - r - 4); }
        };
        if (typeof Multiplayer !== 'undefined' && Multiplayer._remote) for (const r of Multiplayer._remote.values()) dot(r.group.position.x, r.group.position.z, '#4aa3ff', 6, r.name);
        if (typeof Enemies !== 'undefined' && Enemies._wolves) for (const w of Enemies._wolves.values()) dot(w.group.position.x, w.group.position.z, '#e0412f', 5);

        // nasza postać: strzałka w kierunku patrzenia
        const px = X(this._px), pz = Z(this._pz), a = this._rot;
        g.save(); g.translate(px, pz); g.rotate(Math.PI - a);   // strzałka rysowana "do góry", obrót wg kierunku (sin a, cos a) w osiach mapy
        g.beginPath(); g.moveTo(0, -11); g.lineTo(7.5, 8); g.lineTo(0, 4); g.lineTo(-7.5, 8); g.closePath();
        g.fillStyle = '#ffd23f'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#1b1b1b'; g.stroke(); g.restore();

        // pasek terenu: "Teren miasta X" + herb (według pozycji gracza, nie przesunięcia mapy)
        if (typeof Places !== 'undefined') {
            const bar = this._el.querySelector('.mw-terr'), p = Places.current(this._px, this._pz), im = p ? Places.herb(p) : null;
            const zn = this._zones ? Places.zoneAt(this._px, this._pz) : null, key = (p ? p.id : 0) + '|' + (zn ? zn.z : -1);
            if (this._terrKey !== key || this._terrIm !== im) {
                this._terrKey = key; this._terrIm = im;
                const c = bar.querySelector('canvas'), cg = c.getContext('2d'); cg.clearRect(0, 0, c.width, c.height);
                if (im) { const iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height, k = Math.min(c.width / iw, c.height / ih); try { cg.drawImage(im, (c.width - iw * k) / 2, (c.height - ih * k) / 2, iw * k, ih * k); } catch (e) { } }
                bar.querySelector('span').textContent = (p ? 'Teren ' + Places.KIND[p.kind].of + ' ' + (p.name || '(bez nazwy)') : 'Tereny niczyje') + (zn ? ' · strefa ' + Places.ZONE.names[zn.z] : '');
                c.style.display = im ? '' : 'none';
            }
        }

        // podziałka: okrągła liczba metrów o szerokości ok. 80 px
        const nice = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]; let m = nice[0];
        for (const n of nice) { if (n * s <= 110) m = n; }
        const note = this._el.querySelector('.mw-note');
        note.textContent = '▬ ' + (m >= 1000 ? m / 1000 + ' km' : m + ' m') + ((this._panX || this._panZ) ? '  (przesunięto: ◎ wraca)' : '') + (this._zones && typeof Places !== 'undefined' ? '  · miejscowości: ' + Places._all.size + ' (+' + Places._imp.length + ' bez nazwy)' : '');
    },

    _line(g, pts, w, X, Z, vx0, vx1, vz0, vz1) {
        if (!pts || pts.length < 2) return;
        let ok = false;
        for (const p of pts) if (p.x >= vx0 - 40 && p.x <= vx1 + 40 && p.z >= vz0 - 40 && p.z <= vz1 + 40) { ok = true; break; }
        if (!ok) { const a = pts[0], b = pts[pts.length - 1]; if (!((a.x < vx0 && b.x > vx1) || (a.z < vz0 && b.z > vz1) || (b.x < vx0 && a.x > vx1) || (b.z < vz0 && a.z > vz1))) return; }
        g.lineWidth = w; g.beginPath();
        pts.forEach((p, i) => { if (i === 0) g.moveTo(X(p.x), Z(p.z)); else g.lineTo(X(p.x), Z(p.z)); });
        g.stroke();
    }
};
if (typeof module !== 'undefined') module.exports = MapWin;
