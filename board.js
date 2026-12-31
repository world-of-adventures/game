// =====================================================================
//  TABLICA OGŁOSZEŃ + MIEJSCE STARTU
//  Po zalogowaniu gracz nie pojawia się w swojej prawdziwej lokalizacji, tylko w miejscowości najbliższej jego GPS,
//  przed tablicą ogłoszeń. Prawdziwy GPS służy wyłącznie do wyboru tej miejscowości i nie jest nigdzie wysyłany;
//  serwer widzi dopiero pozycję w świecie gry (w miejscowości).
//  Każda miejscowość (miasto, miasteczko, wieś, osada) ma jedną tablicę. Punkt tablicy = punkt miejscowości z OSM,
//  przesunięty na najbliższe wolne miejsce (bez budynków, na w miarę równym terenie).
//  Później: lepsze środki (rynek, plac, ratusz), miejscowości bez punktu w OSM (środek zabudowy przy drodze), zadania na tablicy.
// =====================================================================
const NoticeBoard = {
    KINDS: { city: 1, town: 1, village: 1, hamlet: 1 },
    SEARCH_TIMEOUT: 8000,
    hub: null, placed: false, mesh: null, _wait: 0,

    // Wybiera najbliższą miejscowość od pozycji GPS (lat/lon). Zawsze się rozstrzyga: przy błędzie sieci zwraca null (start w pozycji GPS).
    // geo: GeoService (potrzebuje tylko kafelków i odległości, jeszcze przed ustaleniem początku świata)
    async pick(geo, lat, lon) {
        const Z = 11, n = Math.pow(2, Z);
        const cx = Math.floor((lon + 180) / 360 * n), cy = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
        const got = [];
        const jobs = [];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            jobs.push(geo.fetchPlacesForTile(cx + dx, cy + dy, Z).then(el => { for (const e of el || []) got.push(e); }).catch(() => { }));
        }
        await Promise.race([Promise.all(jobs), new Promise(r => setTimeout(r, this.SEARCH_TIMEOUT))]);
        let best = null, bd = 60000;
        for (const e of got) {
            const t = e.tags || {};
            if (e.type !== 'node' || !t.name || !this.KINDS[t.place] || !Number.isFinite(e.lat) || !Number.isFinite(e.lon)) continue;
            const d = geo.distanceM(lat, lon, e.lat, e.lon);
            if (d < bd) { bd = d; best = { id: e.id, name: String(t.name).slice(0, 40), kind: t.place, lat: e.lat, lon: e.lon, dist: d }; }
        }
        return best;
    },

    // Zmiana miejsca (szybka podróż): stara tablica zostaje w poprzednim regionie, tu jej nie ma
    reset(scene) { if (this.mesh && this.mesh.parent) this.mesh.parent.remove(this.mesh); this.hub = null; this.placed = false; this.pos = null; this._wait = 0; },

    // Po startWorld: zapamiętaj miejscowość (x, z w metrach świata); tablica stanie, gdy załadują się chunki wokół
    setHub(h, x, z) { this.hub = { name: h.name, kind: h.kind, x, z }; this.placed = false; this._wait = 0; },

    _build() {
        const g = new THREE.Group();
        const wood = new THREE.MeshLambertMaterial({ color: 0x6b4a2b }), dark = new THREE.MeshLambertMaterial({ color: 0x4a3220 });
        const paper = new THREE.MeshLambertMaterial({ color: 0xe9dfc4 }), roofM = new THREE.MeshLambertMaterial({ color: 0x7a3b2a });
        const box = (w, h, d, m, x, y, z, ry) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); if (ry) b.rotation.z = ry; g.add(b); return b; };
        box(0.18, 2.95, 0.18, dark, -1.25, 1.475, 0); box(0.18, 2.95, 0.18, dark, 1.25, 1.475, 0);                  // słupy
        box(2.7, 1.5, 0.1, wood, 0, 1.55, 0);                                                                   // deska
        box(2.5, 0.1, 0.14, dark, 0, 0.78, 0.04); box(2.5, 0.1, 0.14, dark, 0, 2.32, 0.04);                     // listwy
        const rf = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.1, 0.85), roofM); rf.position.set(0, 2.87, 0.12); rf.rotation.x = 0.3; g.add(rf);   // daszek
        const notes = [[-0.85, 1.85, 0.5, 0.65, 0.04], [-0.1, 1.7, 0.6, 0.8, -0.03], [0.7, 1.9, 0.55, 0.6, 0.05], [0.55, 1.35, 0.5, 0.45, -0.04], [-0.8, 1.25, 0.4, 0.4, 0.03]];
        for (const [x, y, w, h, r] of notes) { const p = box(w, h, 0.02, paper, x, y, 0.07); p.rotation.z = r; }   // kartki
        g.traverse(o => { if (o.isMesh) o.castShadow = false; });
        const hit = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.6, 1.8), new THREE.MeshBasicMaterial({ visible: false }));   // niewidzialny, hojny obszar do stuknięcia palcem
        hit.position.set(0, 1.7, 0.2); g.add(hit);
        return g;
    },

    // wolne miejsce na tablicę: poza budynkami (>= 4 m), na w miarę płaskim terenie, bez pni
    _free(x, z, hf) {
        for (const ent of Buildings._live) for (const c of ent.cols) {
            const bb = c.bb; if (x < bb[0] - 9 || x > bb[2] + 9 || z < bb[1] - 9 || z > bb[3] + 9) continue;
            if (Buildings.padDist(c.pts, x, z) < 4.5) return false;
        }
        const h0 = hf(x, z);
        for (const [dx, dz] of [[1.8, 0], [-1.8, 0], [0, 1.8], [0, -1.8]]) if (Math.abs(hf(x + dx, z + dz) - h0) > 0.6) return false;
        const t = { x, z }; if (typeof Plants !== 'undefined' && Plants.resolveCollision(t, 1.6)) return false;
        return true;
    },

    // Zgłasza serwerowi pozycję tablicy (raz na miejsce; serwer wiąże ją po potwierdzeniu przez inne konto, patrz hubs.js)
    _claimTick(delta) {
        const c = this._claim; if (!c || c.done || !this.pos || !this.hub) return;
        c.t -= delta; if (c.t > 0) return; c.t = 3;
        if (typeof Multiplayer === 'undefined' || !Multiplayer.claimHub || typeof geoService === 'undefined') return;
        if (++c.n > 12) { c.done = true; return; }
        const ll = geoService.mToLatLon(this.pos.x, this.pos.z);
        Multiplayer.claimHub(ll.lat, ll.lon, this.hub.kind).then((r) => { if (r && (r.status === 'known' || r.status === 'confirmed' || r.status === 'pending')) c.done = true; }).catch(() => { });
    },

    // Żółty wykrzyknik nad tablicą (jest nowe zadanie, którego jeszcze nie otwarto)
    setMark(on) { this.mark = !!on; this._markTick(0); },
    _markTick(delta) {
        if (!this.mesh) return;
        if (this.mark) {
            if (!this._sprite) {
                const c = document.createElement('canvas'); c.width = 64; c.height = 96;
                const g = c.getContext('2d'); g.font = 'bold 84px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
                g.lineWidth = 9; g.strokeStyle = '#5a3d00'; g.strokeText('!', 32, 50); g.fillStyle = '#ffd23a'; g.fillText('!', 32, 50);
                const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true }));
                s.scale.set(0.9, 1.35, 1); this.mesh.add(s); this._sprite = s; this._mt = 0;
            }
            this._sprite.visible = true; this._mt += delta;
            this._sprite.position.set(0, 4.2 + Math.sin(this._mt * 3) * 0.12, 0.1);
        } else if (this._sprite) this._sprite.visible = false;
    },

    // Kolizja: słupy i deska tablicy to odcinek (poziomy, wzdłuż osi x) o grubości 0,25 m; postać (promień pr) nie wchodzi w tablicę
    collide(pos, pr) {
        if (!this.placed || !this.pos) return false;
        const R = 0.25 + (pr == null ? 0.4 : pr), ax = this.pos.x - 1.3, bx = this.pos.x + 1.3;
        const qx = Math.max(ax, Math.min(bx, pos.x)), qz = this.pos.z, dx = pos.x - qx, dz = pos.z - qz, d2 = dx * dx + dz * dz;
        if (d2 >= R * R) return false;
        const d = Math.sqrt(d2);
        if (d < 1e-4) { pos.z += R; return true; }
        pos.x = qx + dx / d * R; pos.z = qz + dz / d * R;
        return true;
    },

    // Stuknięcie palcem w tablicę otwiera okno zadań (krótki dotyk bez przeciągania; dalej niż 10 m: podpowiedź)
    bindTap(dom, camera, player) {
        let d = null;
        dom.addEventListener('pointerdown', (ev) => { d = d ? null : { x: ev.clientX, y: ev.clientY, t: performance.now(), id: ev.pointerId }; });   // drugi palec (szczypanie) anuluje
        dom.addEventListener('pointermove', (ev) => { if (d && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 14) d = null; });
        dom.addEventListener('pointercancel', () => { d = null; });
        dom.addEventListener('pointerup', (ev) => {
            if (!d || ev.pointerId !== d.id) { d = null; return; }
            const ok = performance.now() - d.t < 450; d = null;
            if (ok) this._tap(ev, dom, camera, player);
        });
    },
    _tap(ev, dom, camera, player) {
        if (!this.mesh || !this.placed || (typeof Menu !== 'undefined' && Menu.isOpen)) return;
        const r = dom.getBoundingClientRect(), ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
        const rc = this._rc || (this._rc = new THREE.Raycaster());
        rc.setFromCamera(ndc, camera);
        if (!rc.intersectObject(this.mesh, true).length) return;
        const dx = player.position.x - this.pos.x, dz = player.position.z - this.pos.z;
        if (Math.hypot(dx, dz) > 10) { if (typeof Inventory !== 'undefined') Inventory.toast('Podejdź bliżej tablicy ogłoszeń'); return; }
        if (typeof Quests !== 'undefined') Quests.open();
    },

    // co klatkę: gdy chunki wokół miejscowości są gotowe, ustaw tablicę i gracza (tylko jeśli jeszcze nie ruszył)
    // ready(x,z) -> czy chunk w tym punkcie ma już siatkę; hf = wysokość terenu; player = playerGroup; cam = kontroler kamery
    update(delta, scene, ready, hf, player, cam) {
        const H = this.hub; if (!H) return;
        if (this.placed) { this._markTick(delta); this._claimTick(delta); return; }
        this._wait -= delta; if (this._wait > 0) return; this._wait = 0.5;
        for (const [dx, dz] of [[0, 0], [16, 0], [-16, 0], [0, 16], [0, -16], [16, 16], [-16, -16], [16, -16], [-16, 16]]) if (!ready(H.x + dx, H.z + dz)) return;
        let bx = H.x, bz = H.z, ok = false;
        // spirala: coraz większy promień, aż znajdziemy miejsce na tablicę i 3 m przed nią na gracza
        for (let r = 0; r <= 60 && !ok; r += 2.5) {
            const steps = r === 0 ? 1 : Math.ceil(r * 0.9);
            for (let i = 0; i < steps && !ok; i++) {
                const a = i / steps * Math.PI * 2, x = H.x + Math.cos(a) * r, z = H.z + Math.sin(a) * r;
                if (this._free(x, z, hf) && this._free(x, z + 3.2, hf)) { bx = x; bz = z; ok = true; }
            }
        }
        const m = this.mesh || (this.mesh = this._build());
        m.position.set(bx, hf(bx, bz), bz);
        m.rotation.y = 0;            // przód tablicy patrzy na +z (gracz stoi od południa)
        if (!m.parent) scene.add(m);
        this.placed = true; this.pos = { x: bx, z: bz }; this._markTick(0);
        this._claim = { n: 0, t: 2, done: false };         // zgłoszenie tablicy serwerowi (strefa biała): kilka prób, aż serwer odpowie
        // gracz: 3,2 m przed tablicą, twarzą do niej (tylko jeśli jeszcze stoi w miejscu startu)
        const d = Math.hypot(player.position.x - H.x, player.position.z - H.z);
        if (d < 6) {
            player.position.set(bx, hf(bx, bz + 3.2), bz + 3.2);
            player.rotation.y = Math.PI;       // przód postaci = -z, czyli w stronę tablicy
            if (cam) cam.azimuth = 0;          // kamera za plecami
        }
    }
};
if (typeof module !== 'undefined') module.exports = NoticeBoard;
