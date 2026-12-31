// =====================================================================
//  SAFEZONE - biała strefa bezpieczna wokół tablicy ogłoszeń (promień 20 m, bez walk i zagrożeń).
//  Serwer jest sędzią (hubs.js): to on decyduje, które tablice są potwierdzone i chroni graczy; tu tylko rysujemy
//  pulsujący biały okrąg w świecie (świetlista kurtyna + obręcz na ziemi) i podajemy listę minimapie.
//  Lista przychodzi od serwera zdarzeniem 'hubs': [{ lat, lon, r }] (tablice w promieniu 3 km od gracza).
// =====================================================================
const SafeZone = {
    list: [],                 // [{ lat, lon, r }] z serwera
    N: 96,                    // liczba odcinków okręgu
    SHOW: 250,                // [m] dalej niż tyle okręgu nie rysujemy
    _items: new Map(),        // klucz -> { group, curtain, ring, cx, cz, r, rebuild }
    _t: 0, _inside: false, _seen: false,

    // Nowa lista od serwera (walidacja kształtu)
    set(l) {
        this.list = (Array.isArray(l) ? l : []).slice(0, 40).filter(h => h && Number.isFinite(h.lat) && Number.isFinite(h.lon) && h.r > 0 && h.r <= 100)
            .map(h => ({ lat: h.lat, lon: h.lon, r: h.r }));
        this._seen = false;
    },

    // Środek w metrach świata (zależy od punktu zerowego regionu, więc liczymy za każdym razem)
    pos(h) { return (typeof geoService !== 'undefined' && geoService.latlonToM) ? geoService.latlonToM(h.lat, h.lon) : null; },

    // Zmiana miejsca (szybka podróż / przeładowanie świata)
    reset(scene) {
        for (const it of this._items.values()) { if (it.group.parent) it.group.parent.remove(it.group); it.group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); }
        this._items.clear(); this.list = []; this._inside = false;
    },

    _strip(N, colors) {
        const g = new THREE.BufferGeometry(), n = 2 * (N + 1);
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
        g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
        const idx = [];
        for (let i = 0; i < N; i++) { const a = 2 * i, b = a + 1, c = a + 2, d = a + 3; idx.push(a, b, c, b, d, c); }
        g.setIndex(idx);
        return g;
    },
    _make() {
        const N = this.N, group = new THREE.Group();
        const cc = [], rc = [];
        for (let i = 0; i <= N; i++) { cc.push(1, 1, 1, 0, 0, 0); rc.push(1, 1, 1, 1, 1, 1); }       // kurtyna: biała u dołu, wygasa ku górze (dodawanie świateł)
        const mat = () => new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
        const curtain = new THREE.Mesh(this._strip(N, cc), mat()), ring = new THREE.Mesh(this._strip(N, rc), mat());
        curtain.frustumCulled = false; ring.frustumCulled = false; curtain.renderOrder = 5; ring.renderOrder = 6;
        group.add(curtain); group.add(ring);
        return { group, curtain, ring, cx: 0, cz: 0, r: 20, rebuild: 0 };
    },
    // Układa okrąg na terenie (wysokość liczona w każdym punkcie)
    _fill(it, hf) {
        const N = this.N, cp = it.curtain.geometry.attributes.position.array, rp = it.ring.geometry.attributes.position.array;
        for (let i = 0; i <= N; i++) {
            const a = i / N * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
            const x = it.cx + ca * it.r, z = it.cz + sa * it.r, h = hf(x, z);
            cp[6 * i] = x; cp[6 * i + 1] = h - 0.2; cp[6 * i + 2] = z; cp[6 * i + 3] = x; cp[6 * i + 4] = h + 2.0; cp[6 * i + 5] = z;
            const xi = it.cx + ca * (it.r - 0.35), zi = it.cz + sa * (it.r - 0.35), xo = it.cx + ca * (it.r + 0.35), zo = it.cz + sa * (it.r + 0.35);
            rp[6 * i] = xi; rp[6 * i + 1] = hf(xi, zi) + 0.12; rp[6 * i + 2] = zi; rp[6 * i + 3] = xo; rp[6 * i + 4] = hf(xo, zo) + 0.12; rp[6 * i + 5] = zo;
        }
        it.curtain.geometry.attributes.position.needsUpdate = true; it.ring.geometry.attributes.position.needsUpdate = true;
    },

    // Co klatkę: rysuje pulsujące okręgi bliskich stref i pokazuje komunikat przy wejściu / wyjściu
    update(delta, scene, hf, player) {
        this._t += delta;
        const px = player.position.x, pz = player.position.z, keep = new Set();
        let inside = false;
        for (const h of this.list) {
            const m = this.pos(h); if (!m) continue;
            const key = h.lat.toFixed(6) + ',' + h.lon.toFixed(6), d = Math.hypot(px - m.x, pz - m.z);
            if (d <= h.r) inside = true;
            if (d > this.SHOW + h.r) continue;
            keep.add(key);
            let it = this._items.get(key);
            if (!it) { it = this._make(); this._items.set(key, it); scene.add(it.group); it.rebuild = 0; }
            it.rebuild -= delta;
            if (it.rebuild <= 0 || Math.abs(it.cx - m.x) > 0.01 || Math.abs(it.cz - m.z) > 0.01) {
                it.cx = m.x; it.cz = m.z; it.r = h.r; it.rebuild = 3; this._fill(it, hf);       // teren doładowuje się stopniowo: układamy ponownie co 3 s
            }
            const s = 0.5 + 0.5 * Math.sin(this._t * 2.4);
            it.curtain.material.opacity = 0.28 + 0.42 * s;
            it.ring.material.opacity = 0.55 + 0.45 * s;
            it.group.visible = true;
        }
        for (const [key, it] of this._items) if (!keep.has(key)) it.group.visible = false;
        if (this._seen && inside !== this._inside && typeof Inventory !== 'undefined' && Inventory.toast) Inventory.toast(inside ? 'Strefa bezpieczna' : 'Opuszczasz strefę bezpieczną');
        this._inside = inside; this._seen = true;
    },

    // Czy punkt (x, z w metrach świata) leży w białej strefie (do podpowiedzi w interfejsie)
    contains(x, z) {
        for (const h of this.list) { const m = this.pos(h); if (m && Math.hypot(x - m.x, z - m.z) <= h.r) return true; }
        return false;
    }
};
if (typeof module !== 'undefined') module.exports = SafeZone;
