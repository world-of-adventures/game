// =====================================================================
//  GRAVEYARD ASSETS - elementy cmentarza (tylko główny wątek, wymaga THREE i trees.js).
//
//  Styl jak w trees.js: niskopoligonowe geometrie z kolorami wierzchołków i płaskimi ścianami, stopy/podstawa na y = 0, jednostki w metrach.
//  Każdy element to osobna geometria (BufferGeometry) do rysowania instancjami (InstancedMesh) albo zwykłym Mesh z GraveyardAssets.material().
//
//  Zawartość:
//    fence(wariant, ziarno)   segment płotu 2,4 m wzdłuż osi X (słupek na początku, x = -1,2); warianty: 'iron' (kute, powyginane żelazo z ostrzami)
//                             i 'wood' (spróchniałe, krzywe sztachety). GraveyardAssets.fenceEnd() = ostatni słupek ogrodzenia.
//                             Punkty na kruka (miejsca na słupkach/sztachetach): GraveyardAssets.meta.fencePerch[wariant]
//    raven()                  kruk siedzący: { body, head, headPivot } - głowa osobno, żeby mogła się obracać i kiwać
//    deadTree(wariant 0..3)   powyginane martwe drzewo z resztkami liści i korzeniami przy ziemi (3,5-5 m)
//    gravestone(typ, ziarno)  nagrobki: 'arch' (łukowa płyta), 'cross', 'celtic', 'obelisk', 'angel', 'broken', 'slab' (płyta na kopczyku), 'tall' (wysoka płyta ze szczytem)
//    candle(wariant)          znicz: { glass, flame, flamePos } - szkło z kolorami wierzchołków i płomień do osobnego, świecącego materiału
//
//  Rozmiary orientacyjne: nagrobki 0,6-1,8 m, płot 1,5-1,9 m, kruk 0,45 m, znicz 0,18 m.
//  Użycie:
//    GraveyardAssets.init();                                   // raz, po THREE i trees.js
//    const m = new THREE.Mesh(GraveyardAssets.gravestone('cross', 3), GraveyardAssets.material());
//    const c = GraveyardAssets.candle(0); flame.material = GraveyardAssets.flameMaterial();
//  Nowy element: dopisz funkcję budującą przez this._B() (limb/blob/strand z trees.js + box/cone/ball stąd) i opis powyżej.
// =====================================================================
const GraveyardAssets = {
    _mat: null, _flameMat: null,
    meta: { fencePerch: {} },

    init() {
        if (this._mat) return;
        this._mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0.0 });
        this._flameMat = new THREE.MeshBasicMaterial({ color: 0xffa23a });
    },
    material() { this.init(); return this._mat; },
    flameMaterial() { this.init(); return this._flameMat; },

    // Wyznacza obrót (tiltX, tiltZ dla limb) tak, by oś Y wskazywała kierunek d
    _tilt(d) { const l = Math.hypot(d[0], d[1], d[2]) || 1, x = d[0] / l, y = d[1] / l, z = d[2] / l; return [Math.atan2(z, y), Math.asin(Math.max(-1, Math.min(1, -x)))]; },

    // Rozszerzony builder z trees.js: dochodzą bryły (box, stożek, kula, łuk), kolory z mchem i zacieraniem
    _B(seed) {
        const b = TreeModels._B();
        b.rng = TreeModels._rng(seed || 1);
        const base = b.push.bind(b);
        const mat = (x, y, z, rx, ry, rz) => {
            const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0));
            m.setPosition(x, y, z);
            return m;
        };
        // kolor z odcieniem (jaśniejsze wierzchy), losową ścianą i plamami mchu; moss = 0..1 siła mchu
        b.shade = (color, moss, mossCol) => (t, r) => {
            const k = 0.78 + 0.28 * t + 0.22 * r;
            const mc = mossCol || [0.20, 0.30, 0.12];
            const m = (moss || 0) * Math.max(0, r - 0.45) * 2 * (0.4 + 0.6 * (1 - t));
            return [(color[0] * (1 - m) + mc[0] * m) * k, (color[1] * (1 - m) + mc[1] * m) * k, (color[2] * (1 - m) + mc[2] * m) * k];
        };
        // prostopadłościan o środku podstawy (x,y,z)
        b.box = (w, h, d, x, y, z, rx, ry, rz, colorFn, seed2) => {
            const g = new THREE.BoxGeometry(w, h, d); g.translate(0, h / 2, 0);
            base(g, mat(x, y, z, rx, ry, rz), colorFn, seed2 || 2);
        };
        // stożek / ścięty stożek: promienie dół/góra, wysokość, środek podstawy
        b.cone = (rb, rt, h, x, y, z, rx, ry, rz, colorFn, seg, seed2) => {
            const g = new THREE.CylinderGeometry(rt, rb, h, seg || 5, 1, false); g.translate(0, h / 2, 0);
            base(g, mat(x, y, z, rx, ry, rz), colorFn, seed2 || 3);
        };
        // kula (spłaszczona elipsoida) o środku (x,y,z)
        b.ball = (rx2, ry2, rz2, x, y, z, colorFn, detail, seed2) => {
            const g = new THREE.IcosahedronGeometry(1, detail == null ? 1 : detail); g.scale(rx2, ry2, rz2);
            base(g, mat(x, y, z), colorFn, seed2 || 4);
        };
        // półwalec (łuk szczytu płyty): płaska strona na dole, średnica w osi X, grubość w osi Z
        b.arch = (r, thick, x, y, z, rx, ry, rz, colorFn, seed2) => {
            const g = new THREE.CylinderGeometry(r, r, thick, 9, 1, false, Math.PI / 2, Math.PI);   // połowa koła po stronie -Z
            g.rotateX(Math.PI / 2);                                                                 // oś walca wzdłuż Z, połowa koła w górę (+Y)
            base(g, mat(x, y, z, rx, ry, rz), colorFn, seed2 || 5);
        };
        return b;
    },

    // =================================================================
    //  PŁOTY
    // =================================================================
    fence(variant, seed) {
        variant = variant === 'wood' ? 'wood' : 'iron';
        const b = this._B((seed || 1) * 7919 + (variant === 'wood' ? 11 : 3)), R = () => b.rng(), L = 2.4, perches = [];
        const rnd = (a, c) => a + (c - a) * R();
        if (variant === 'iron') {
            const iron = [0.085, 0.085, 0.10], rust = [0.30, 0.15, 0.08];
            const fn = (t, r) => { const k = 0.8 + 0.4 * r; const c = r > 0.82 ? rust : iron; return [c[0] * k, c[1] * k, c[2] * k]; };
            // dwie poprzeczki: uginają się i lekko opadają w jedną stronę
            const sag = rnd(-0.05, 0.05);
            b.box(L, 0.05, 0.045, -L / 2, 0.30, 0, 0, 0, sag * 0.6, fn, 6);
            b.box(L, 0.05, 0.045, -L / 2 + 0.02, 1.02, 0, 0, 0, -sag, fn, 7);
            // pręty z ostrzami; część wygięta, jeden-dwa wyłamane
            const n = 14, gap = L / (n + 1);
            for (let i = 1; i <= n; i++) {
                const x = -L / 2 + i * gap + rnd(-0.015, 0.015);
                if (R() < 0.09) { b.box(0.03, rnd(0.15, 0.4), 0.03, x, 0.0, 0, 0, 0, rnd(-0.5, 0.5), fn, 8); continue; }      // wyłamany ułamek
                const h = rnd(1.25, 1.48), bend = R() < 0.3 ? rnd(-0.28, 0.28) : rnd(-0.06, 0.06), bz = rnd(-0.1, 0.1);
                b.cone(0.016, 0.013, h * 0.7, x, 0, 0, bz * 0.5, 0, bend * 0.5, fn, 4, 9);
                const tx = x - Math.sin(bend * 0.5) * h * 0.7, ty = Math.cos(bend * 0.5) * h * 0.7;
                b.cone(0.013, 0.011, h * 0.3, tx, ty, 0, bz * 0.5, 0, bend, fn, 4, 10);
                const ex = tx - Math.sin(bend) * h * 0.3, ey = ty + Math.cos(bend) * h * 0.3;
                b.cone(0.034, 0.001, 0.17, ex, ey, 0, bz * 0.5, 0, bend, fn, 4, 11);        // ostrze
                if (i === 7 && R() < 0.8) perches.push([ex, ey + 0.02, 0]);
            }
            // słupek początkowy: kamienny, krzywy, z ostrą kulą
            this._post(b, -L / 2, 'iron', rnd(-0.07, 0.07), rnd(-0.05, 0.05), perches);
        } else {
            const wood = [0.30, 0.26, 0.21], dark = [0.17, 0.13, 0.10];
            const fn = (t, r) => { const c = r > 0.55 ? wood : dark; const k = 0.75 + 0.5 * r; return [c[0] * k, c[1] * k, c[2] * k]; };
            b.box(L, 0.07, 0.05, -L / 2, 0.28, -0.05, 0, 0, rnd(-0.04, 0.04), fn, 6);
            b.box(L, 0.07, 0.05, -L / 2, 0.85, -0.05, 0, 0, rnd(-0.06, 0.06), fn, 7);
            const n = 12, gap = L / (n + 1);
            for (let i = 1; i <= n; i++) {
                const x = -L / 2 + i * gap + rnd(-0.02, 0.02);
                if (R() < 0.12) continue;                                                       // brakująca sztacheta
                const h = rnd(0.95, 1.35), tilt = rnd(-0.16, 0.16), tiltX = rnd(-0.08, 0.08), w = rnd(0.085, 0.12);
                b.box(w, h, 0.03, x, 0.0, 0, tiltX, 0, tilt, fn, 8);
                const tx = x - Math.sin(tilt) * h, ty = Math.cos(tilt) * h;
                b.cone(w * 0.72, 0.004, 0.14, tx, ty - 0.01, 0, tiltX, Math.PI / 4, tilt, fn, 4, 9);      // zaostrzony czubek
                if (R() < 0.1) perches.push([tx, ty + 0.1, 0]);
            }
            this._post(b, -L / 2, 'wood', rnd(-0.08, 0.08), rnd(-0.06, 0.06), perches);
        }
        this.meta.fencePerch[variant] = perches;
        const geo = b.done(); geo.userData = { length: L, perches };
        return geo;
    },
    fenceEnd(variant) {
        variant = variant === 'wood' ? 'wood' : 'iron';
        const b = this._B(5), perches = [];
        this._post(b, 0, variant, -0.05, 0.04, perches);
        const geo = b.done(); geo.userData = { perches };
        return geo;
    },
    _post(b, x, variant, tx, tz, perches) {
        if (variant === 'iron') {
            const stone = (t, r) => { const k = 0.72 + 0.3 * t + 0.25 * r; return [0.26 * k, 0.26 * k, 0.28 * k]; };
            b.box(0.26, 1.7, 0.26, x, 0, 0, tz, 0, tx, stone, 12);
            b.box(0.32, 0.1, 0.32, x - Math.sin(tx) * 1.7, Math.cos(tx) * 1.7, 0, tz, 0, tx, stone, 13);
            const px = x - Math.sin(tx) * 1.8, py = Math.cos(tx) * 1.8;
            b.ball(0.13, 0.13, 0.13, px, py + 0.12, 0, b.shade([0.17, 0.17, 0.19], 0.5), 1, 14);
            perches.push([px, py + 0.27, 0]);
        } else {
            const wood = (t, r) => { const k = 0.7 + 0.5 * r; return [0.24 * k, 0.19 * k, 0.15 * k]; };
            b.box(0.15, 1.55, 0.15, x, 0, 0, tz, 0, tx, wood, 12);
            const px = x - Math.sin(tx) * 1.55, py = Math.cos(tx) * 1.55;
            b.cone(0.1, 0.01, 0.22, px, py, 0, tz, Math.PI / 4, tx, wood, 4, 13);
            perches.push([px, py + 0.18, 0]);
        }
    },

    // =================================================================
    //  KRUK (siedzący; głowa osobno do animacji)
    // =================================================================
    raven() {
        const dark = (t, r) => { const k = 0.7 + 0.5 * t + 0.4 * r; return [0.05 * k, 0.05 * k, 0.07 * k + 0.02 * r]; };
        const sheen = (t, r) => { const k = 0.8 + 0.6 * r; return [0.07 * k, 0.08 * k, 0.13 * k]; };
        const body = this._B(21), head = this._B(22);
        // korpus pochylony do przodu, ogon do tyłu (oś Z = przód), stopy na y = 0
        body.ball(0.085, 0.10, 0.17, 0, 0.21, 0, dark, 1, 1);                              // tułów
        body.ball(0.065, 0.045, 0.13, 0.065, 0.22, -0.03, sheen, 1, 2);                    // skrzydła złożone
        body.ball(0.065, 0.045, 0.13, -0.065, 0.22, -0.03, sheen, 1, 3);
        body.cone(0.05, 0.03, 0.22, 0, 0.19, -0.13, Math.PI / 2 + 0.25, 0, 0, dark, 4, 4);     // ogon
        body.cone(0.012, 0.009, 0.15, 0.03, 0.0, 0.01, 0, 0, 0, dark, 4, 5);                   // nogi
        body.cone(0.012, 0.009, 0.15, -0.03, 0.0, 0.01, 0, 0, 0, dark, 4, 6);
        body.box(0.05, 0.012, 0.07, 0.03, 0, 0.04, 0, 0, 0, dark, 7);                        // stopy
        body.box(0.05, 0.012, 0.07, -0.03, 0, 0.04, 0, 0, 0, dark, 8);
        // głowa w układzie szyi (punkt obrotu headPivot): kula + dziób + oczy
        head.ball(0.055, 0.055, 0.06, 0, 0.04, 0.03, dark, 1, 9);
        head.cone(0.026, 0.004, 0.13, 0, 0.035, 0.07, Math.PI / 2 - 0.1, 0, 0, (t, r) => [0.11 + 0.05 * r, 0.10 + 0.04 * r, 0.10], 4, 10);   // dziób
        head.ball(0.012, 0.012, 0.012, 0.035, 0.055, 0.065, () => [0.9, 0.85, 0.6], 0, 11);
        head.ball(0.012, 0.012, 0.012, -0.035, 0.055, 0.065, () => [0.9, 0.85, 0.6], 0, 12);
        body.cone(0.05, 0.04, 0.07, 0, 0.27, 0.12, 0.5, 0, 0, dark, 5, 13);                  // szyja
        return { body: body.done(), head: head.done(), headPivot: [0, 0.29, 0.13] };
    },

    // =================================================================
    //  MARTWE DRZEWA
    // =================================================================
    deadTree(variant) {
        variant = (variant | 0) & 3;
        const b = this._B(300 + variant * 37), R = () => b.rng(), rnd = (a, c) => a + (c - a) * R();
        const barkCols = [[0.17, 0.13, 0.10], [0.21, 0.17, 0.13], [0.14, 0.11, 0.10], [0.24, 0.19, 0.15]];
        const bark = barkCols[variant];
        const barkFn = (t, r) => { const k = 0.75 + 0.5 * r; const c = r > 0.8 ? [0.28, 0.30, 0.22] : bark; return [c[0] * k, c[1] * k, c[2] * k]; };
        const leaves = [[0.42, 0.30, 0.10], [0.30, 0.28, 0.08], [0.50, 0.24, 0.09], [0.36, 0.30, 0.14]];
        const lc = leaves[variant];
        const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

        // jeden konar jako łamana: segmenty zmieniają kierunek, zwężają się; w stawach "sęki"; na końcach rzadkie liście
        const bough = (p, d, len, r0, depth, droop) => {
            const segs = Math.max(2, Math.round(len / 0.55));
            let [x, y, z] = p, dir = norm(d);
            for (let i = 0; i < segs; i++) {
                const t0 = i / segs, t1 = (i + 1) / segs, r = r0 * (1 - t0 * 0.7), rEnd = r0 * (1 - t1 * 0.7), sl = len / segs;
                const [tx, tz] = this._tilt(dir);
                b.limb(rEnd, r, sl * 1.04, x, y, z, tx, tz, null, 5, 1, barkFn);
                x += dir[0] * sl; y += dir[1] * sl; z += dir[2] * sl;
                b.ball(rEnd * 1.25, rEnd * 1.2, rEnd * 1.25, x, y, z, b.shade(bark, 0.2), 0, 14 + i);                // sęk w stawie
                // kierunek wygina się losowo, gałęzie opadają
                dir = norm([dir[0] + rnd(-0.55, 0.55), dir[1] + rnd(-0.35, 0.35) - droop, dir[2] + rnd(-0.55, 0.55)]);
                if (depth > 0 && i >= 1 && R() < 0.5) {
                    const side = norm([dir[0] + rnd(-1, 1), dir[1] + rnd(-0.2, 0.7), dir[2] + rnd(-1, 1)]);
                    bough([x, y, z], side, len * rnd(0.45, 0.7), rEnd * 0.8, depth - 1, droop + 0.12);
                }
                if (R() < 0.12) b.strand(x, y, z, rnd(0.25, 0.6), 0.02, [0.40, 0.40, 0.34], rnd(-0.2, 0.2));      // zwisająca kora / porosty
            }
            // rzadkie resztki liści tylko przy końcówkach
            if (R() < 0.75) for (let k = 0; k < 1 + (R() * 3 | 0); k++) b.blob(rnd(0.12, 0.22), rnd(0.04, 0.07), rnd(0.12, 0.22), x + rnd(-0.18, 0.18), y + rnd(-0.1, 0.12), z + rnd(-0.18, 0.18), 0, lc, 0.3);
        };

        // pień: łamana z mocnym skrętem, zgrubienie przy ziemi, korzenie
        const H = [3.6, 4.4, 4.9, 4.0][variant], r0 = [0.30, 0.36, 0.40, 0.33][variant];
        const lean = [[0.22, 0.05], [-0.18, 0.12], [0.05, -0.25], [-0.12, -0.1]][variant];
        let px = 0, py = 0, pz = 0, dir = norm([lean[0], 1, lean[1]]);
        const nSeg = 6;
        for (let i = 0; i < nSeg; i++) {
            const t0 = i / nSeg, r = r0 * (1 - t0 * 0.62), rEnd = r0 * (1 - (i + 1) / nSeg * 0.62), sl = H / nSeg;
            const [tx, tz] = this._tilt(dir);
            b.limb(rEnd, r, sl * 1.04, px, py, pz, tx, tz, null, 6, 1, barkFn);
            px += dir[0] * sl; py += dir[1] * sl; pz += dir[2] * sl;
            b.ball(rEnd * 1.2, rEnd * 1.15, rEnd * 1.2, px, py, pz, b.shade(bark, 0.15), 0, 40 + i);
            if (i >= 2) {                                                                  // konary od połowy pnia w górę
                const n = 1 + (R() < 0.7 ? 1 : 0);
                for (let k = 0; k < n; k++) {
                    const a = R() * Math.PI * 2;
                    bough([px, py, pz], [Math.cos(a), rnd(0.25, 0.9), Math.sin(a)], rnd(1.0, 2.0) * (1.15 - t0 * 0.4), rEnd * 0.7, 1, 0.05);
                }
            }
            dir = norm([dir[0] + rnd(-0.38, 0.38), 1 + rnd(-0.05, 0.1), dir[2] + rnd(-0.38, 0.38)]);
        }
        bough([px, py, pz], [rnd(-0.3, 0.3), 1, rnd(-0.3, 0.3)], 1.0, r0 * 0.3, 1, 0.1);      // wierzchołek
        // korzenie: grube łapy wychodzące z ziemi
        for (let i = 0; i < 5; i++) {
            const a = i / 5 * Math.PI * 2 + rnd(-0.3, 0.3), tx = Math.cos(a), tz = Math.sin(a);
            const [rx, rz] = this._tilt(norm([tx * 1.2, -0.45, tz * 1.2]));
            b.limb(r0 * 0.12, r0 * 0.38, rnd(0.6, 1.0), tx * r0 * 0.5, 0.18, tz * r0 * 0.5, rx, rz, null, 5, 1, barkFn);
        }
        return b.done();
    },

    // =================================================================
    //  NAGROBKI
    // =================================================================
    gravestone(type, seed) {
        const b = this._B((seed || 1) * 104729 + 17), R = () => b.rng(), rnd = (a, c) => a + (c - a) * R();
        const stones = [[0.42, 0.42, 0.44], [0.36, 0.37, 0.36], [0.48, 0.46, 0.42], [0.30, 0.31, 0.34]];
        const st = stones[(seed || 0) & 3], moss = 0.55 + 0.4 * R();
        const S = b.shade(st, moss), Sd = b.shade([st[0] * 0.55, st[1] * 0.55, st[2] * 0.58], moss * 0.8);
        const dark = () => [0.07, 0.07, 0.08];
        const lean = rnd(-0.07, 0.07), leanX = rnd(-0.05, 0.05);
        // podstawa wkopana w ziemię + inskrypcja (ciemne rowki na froncie, front = +Z)
        const engrave = (cx, cy, w, z, lines) => { for (let i = 0; i < lines; i++) b.box(w * rnd(0.55, 1) * (1 - i * 0.12), 0.022, 0.012, cx, cy - i * 0.085, z, 0, 0, 0, dark, 30 + i); };
        const t = type || 'arch';
        if (t === 'arch') {
            const w = rnd(0.62, 0.8), h = rnd(0.8, 1.05), d = 0.16;
            b.box(w + 0.14, 0.14, d + 0.12, 0, -0.03, 0, 0, 0, 0, Sd, 20);
            b.box(w, h, d, 0, 0.1, 0, leanX, 0, lean, S, 21);
            b.arch(w / 2, d, 0, 0.1 + h, 0, leanX, 0, lean, S, 22);
            engrave(0, 0.1 + h * 0.62, w * 0.6, d / 2 + 0.004, 3);
        } else if (t === 'tall') {
            const w = rnd(0.5, 0.62), h = rnd(1.15, 1.45), d = 0.16;
            b.box(w + 0.16, 0.18, d + 0.16, 0, -0.04, 0, 0, 0, 0, Sd, 20);
            b.box(w, h, d, 0, 0.14, 0, leanX, 0, lean, S, 21);
            b.cone(w * 0.72, 0.04, 0.25, 0, 0.14 + h, 0, leanX, Math.PI / 4, lean, S, 4, 22);
            engrave(0, 0.14 + h * 0.7, w * 0.6, d / 2 + 0.004, 2);
        } else if (t === 'cross') {
            const h = rnd(1.05, 1.35);
            b.box(0.62, 0.2, 0.4, 0, -0.04, 0, 0, 0, 0, Sd, 20);
            b.box(0.3, 0.16, 0.24, 0, 0.12, 0, 0, 0, 0, Sd, 21);
            b.box(0.16, h, 0.14, 0, 0.26, 0, leanX, 0, lean, S, 22);
            b.box(0.62, 0.15, 0.14, 0, 0.26 + h * 0.62, 0, leanX, 0, lean, S, 23);
        } else if (t === 'celtic') {
            const h = rnd(1.15, 1.45), y0 = 0.3;
            b.box(0.6, 0.18, 0.4, 0, -0.04, 0, 0, 0, 0, Sd, 20);
            b.box(0.2, h, 0.14, 0, y0 - 0.1, 0, leanX, 0, lean, S, 21);
            const cy = y0 + h * 0.62, ringR = 0.3;
            b.box(0.76, 0.15, 0.14, 0, cy - 0.075, 0, leanX, 0, lean, S, 22);
            // pierścień celtycki: ośmiokąt z cienkich belek wokół skrzyżowania
            for (let i = 0; i < 8; i++) {
                const a = i / 8 * Math.PI * 2 + Math.PI / 8;
                b.box(0.07, 0.25, 0.1, Math.cos(a) * ringR, cy + Math.sin(a) * ringR - 0.12, 0, leanX, 0, a - Math.PI / 2 * 0 + (lean), S, 24 + i);
            }
        } else if (t === 'obelisk') {
            const h = rnd(1.5, 1.9);
            b.box(0.7, 0.14, 0.7, 0, -0.04, 0, 0, 0, 0, Sd, 20);
            b.box(0.54, 0.26, 0.54, 0, 0.1, 0, 0, 0, 0, Sd, 21);
            b.cone(0.23, 0.12, h, 0, 0.36, 0, leanX * 0.6, Math.PI / 4, lean * 0.6, S, 4, 22);
            b.cone(0.12, 0.001, 0.22, -Math.sin(lean * 0.6) * h * 0.98, 0.36 + h * 0.98, 0, leanX * 0.6, Math.PI / 4, lean * 0.6, S, 4, 23);
        } else if (t === 'angel') {
            const rob = b.shade([st[0] * 1.08, st[1] * 1.08, st[2] * 1.08], moss * 0.7);
            b.box(0.7, 0.14, 0.55, 0, -0.04, 0, 0, 0, 0, Sd, 20);
            b.box(0.5, 0.55, 0.36, 0, 0.1, 0, 0, 0, 0, S, 21);
            b.box(0.56, 0.08, 0.42, 0, 0.65, 0, 0, 0, 0, Sd, 22);
            b.cone(0.22, 0.09, 0.75, 0, 0.73, 0, 0.08, 0, 0, rob, 7, 23);                   // szata
            b.ball(0.09, 0.1, 0.09, 0, 1.58, 0.05, rob, 1, 24);                              // głowa pochylona
            b.ball(0.06, 0.07, 0.06, 0, 1.12, 0.14, rob, 1, 25);                             // złożone dłonie
            b.box(0.34, 0.12, 0.05, 0.19, 1.3, -0.1, 0, 0.3, -0.5, rob, 26);                 // skrzydła
            b.box(0.34, 0.12, 0.05, -0.19, 1.3, -0.1, 0, -0.3, 0.5, rob, 27);
            b.box(0.12, 0.62, 0.05, 0.1, 0.95, -0.14, 0, 0.1, -0.18, rob, 28);
            b.box(0.12, 0.62, 0.05, -0.1, 0.95, -0.14, 0, -0.1, 0.18, rob, 29);
        } else if (t === 'broken') {
            const w = rnd(0.55, 0.7), h = rnd(0.55, 0.75), d = 0.15, tl = rnd(0.22, 0.32) * (R() < 0.5 ? -1 : 1);
            b.box(w + 0.14, 0.12, d + 0.12, 0, -0.04, 0, 0, 0, 0.05, Sd, 20);
            b.box(w, h, d, 0, 0.05, 0, 0.1, 0, tl, S, 21);
            // złamana górna część leży obok, kilka odłamków
            b.box(w * 0.9, 0.3, d, 0.55 * Math.sign(tl) * -1, 0.0, 0.3, 0.15, rnd(-0.5, 0.5), 1.35 * Math.sign(tl), S, 22);
            for (let i = 0; i < 3; i++) b.box(rnd(0.08, 0.15), rnd(0.06, 0.1), rnd(0.08, 0.12), rnd(-0.6, 0.6), 0, rnd(0.15, 0.55), rnd(-0.4, 0.4), rnd(-1, 1), rnd(-0.6, 0.6), S, 23 + i);
        } else {                                                                            // 'slab': płyta nagrobna na zarośniętym kopczyku
            const mound = (t2, r) => { const k = 0.55 + 0.5 * t2 + 0.2 * r; return [0.16 * k, 0.15 * k, 0.09 * k]; };
            b.ball(0.55, 0.16, 1.05, 0, 0.0, -0.05, mound, 1, 20);
            b.box(0.5, 0.07, 0.95, 0, 0.1, -0.05, -0.05, 0, rnd(-0.05, 0.05), S, 21);
            b.box(0.46, 0.5, 0.1, 0, 0.0, 0.5, 0.06, 0, rnd(-0.06, 0.06), S, 22);          // wezgłowie
            engrave(0, 0.38, 0.28, 0.555, 2);
        }
        return b.done();
    },

    // =================================================================
    //  ZNICZE (szklany znicz z płomieniem; płomień ma własny, świecący materiał i migocze przez skalę)
    // =================================================================
    candle(variant) {
        variant = (variant | 0) % 3;
        const b = this._B(900 + variant);
        const cols = [[0.55, 0.05, 0.05], [0.65, 0.40, 0.05], [0.75, 0.72, 0.62]];       // czerwony, bursztynowy, biały
        const gc = cols[variant];
        const glass = (t, r) => { const k = 0.7 + 0.5 * t + 0.2 * r; return [gc[0] * k, gc[1] * k, gc[2] * k]; };
        const metal = () => [0.12, 0.12, 0.12];
        b.cone(0.052, 0.065, 0.14, 0, 0, 0, 0, 0, 0, glass, 8, 1);                         // szklany słoik
        b.cone(0.058, 0.058, 0.02, 0, 0.14, 0, 0, 0, 0, metal, 8, 2);                      // pokrywka-obręcz
        b.cone(0.045, 0.045, 0.012, 0, 0, 0, 0, 0, 0, metal, 8, 3);                        // podstawka
        const f = this._B(950 + variant);
        f.ball(0.016, 0.034, 0.016, 0, 0, 0, () => [1, 0.75, 0.3], 1, 1);                 // płomień (środek w (0,0,0), ustaw w flamePos)
        return { glass: b.done(), flame: f.done(), flamePos: [0, 0.13, 0] };
    }
};
