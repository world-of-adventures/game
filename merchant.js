// =====================================================================
//  WĘDROWNY KUPIEC: wóz z towarami i sprzedawca stoją w białej strefie przy każdej tablicy ogłoszeń.
//  Stuknięcie w kupca (z odległości do 9 m) otwiera sklep (shop.js); ceny i zakup rozstrzyga serwer (shop.js na serwerze).
//  Model zbudowany z brył i scalony do kilku siatek (kolory w wierzchołkach); sprzedawca oddycha, rozgląda się i podaje miksturę.
// =====================================================================
const Merchant = {
    mesh: null, pos: null, placed: false, _wait: 0, _t: 0, _idle: null, _label: null,
    TAP_RANGE: 9,
    // kandydaci na miejsce względem tablicy [dx, dz] (m); z to południe (tam staje gracz)
    SPOTS: [[9, 5], [-9, 5], [10, 0], [-10, 0], [9, -5], [-9, -5], [0, 10]],

    reset(scene) {
        if (this.mesh && this.mesh.parent) this.mesh.parent.remove(this.mesh);
        this.mesh = null; this.pos = null; this.placed = false; this._wait = 0; this._idle = null; this._label = null;
    },

    // ---------- budowa modelu ----------
    _mats() {
        if (this._m) return this._m;
        const c = (v) => new THREE.Color(v);
        return (this._m = {
            dirt: c(0x7c5a3e), path: c(0xd2b88c), grass: c(0x5b8236), woodD: c(0x614027), woodM: c(0x8c5a32), woodL: c(0xb07c4f),
            iron: c(0x42464b), canvas: c(0xf0e6ce), stripe: c(0xc9603c), banner: c(0xb88f54), glass: c(0xffd27a),
            red: c(0xd64045), blue: c(0x3a86ff), green: c(0x38b000), skin: c(0xe0a985), beard: c(0xd8d2c4),
            donkey: c(0x8d8378), donkeyD: c(0x6f675e), muzzle: c(0xd9cfbf), hoof: c(0x2e2a26), strap: c(0x8a3a2a), leaf: c(0x5d7d45), leafD: c(0x48652f), plum: c(0x7a4f7d), plumD: c(0x5f3a66), straw: c(0xe0be63), crystal: c(0x8ff0e4), mush: c(0xc4453d)
        });
    },
    _solid() { return this._sm || (this._sm = new THREE.MeshLambertMaterial({ vertexColors: true })); },

    // Składa brył w grupie; każda bryła dostaje kolor (THREE.Color) - scalanie zamienia je na kolory wierzchołków
    _box(p, w, h, d, col, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d)); m.userData.col = col; m.position.set(x, y, z); m.rotation.set(rx, ry, rz); p.add(m); return m;
    },
    _cyl(p, rt, rb, h, seg, col, x = 0, y = 0, z = 0, rz = 0, ry = 0) {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg)); m.userData.col = col; m.position.set(x, y, z); m.rotation.set(0, ry, rz); p.add(m); return m;
    },
    _ball(p, r, col, x, y, z, sx = 1, sy = 1, sz = 1) {
        const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0)); m.userData.col = col; m.position.set(x, y, z); m.scale.set(sx, sy, sz); p.add(m); return m;
    },
    _crystal(p, x, y, z, r, stretch) {
        const m = new THREE.Mesh(new THREE.OctahedronGeometry(r, 0)); m.userData.col = this._mats().crystal; m.position.set(x, y, z); m.scale.set(1, stretch, 1); p.add(m);
    },
    // płyta o grubości t rozpięta na 4 górnych rogach (po obwodzie) - plandeka wozu
    _slab(p, top, t, col) {
        const v = [...top, ...top.map(([x, y, z]) => [x, y - t, z])];
        const center = [0, 1, 2].map(k => v.reduce((s, q) => s + q[k], 0) / 8), out = [];
        [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => {
            [[f[0], f[1], f[2]], [f[0], f[2], f[3]]].forEach(tri => {
                const [a, b, c] = tri.map(i => v[i]);
                const e = [0, 1, 2].map(k => b[k] - a[k]), g = [0, 1, 2].map(k => c[k] - a[k]);
                const n = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]];
                const outward = n.reduce((s, nk, k) => s + nk * (a[k] - center[k]), 0) > 0;
                (outward ? [a, b, c] : [a, c, b]).forEach(q => out.push(...q));
            });
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
        geo.computeVertexNormals();
        const m = new THREE.Mesh(geo); m.userData.col = col; p.add(m);
    },
    _wheel(p, x, z) {
        const M = this._mats(), w = new THREE.Group(); w.position.set(x, 0.42, z); p.add(w);
        const disc = (r, d, col) => { const m = this._cyl(w, r, r, d, 10, col); m.rotation.x = Math.PI / 2; };
        disc(0.42, 0.1, M.woodD); disc(0.31, 0.12, M.woodL);
        for (let i = 0; i < 4; i++) this._box(w, 0.62, 0.06, 0.15, M.woodD, 0, 0, 0, 0, 0, i * Math.PI / 4);
        disc(0.09, 0.22, M.iron);
    },
    _barrel(p, x, z, s, y) {
        const M = this._mats(), b = new THREE.Group(); b.position.set(x, y, z); b.scale.setScalar(s); p.add(b);
        this._cyl(b, 0.21, 0.19, 0.5, 7, M.woodM, 0, 0.25, 0); this._cyl(b, 0.22, 0.22, 0.045, 7, M.iron, 0, 0.39, 0); this._cyl(b, 0.205, 0.205, 0.045, 7, M.iron, 0, 0.11, 0);
    },
    _crate(p, x, z, size, y, ry) {
        const M = this._mats(), c = new THREE.Group(); c.position.set(x, y, z); c.rotation.y = ry; p.add(c);
        this._box(c, size, size, size, M.woodL, 0, size / 2, 0); this._box(c, size + 0.03, 0.06, size + 0.03, M.woodD, 0, size - 0.02, 0); this._box(c, size + 0.03, 0.06, size + 0.03, M.woodD, 0, 0.03, 0);
    },

    // Scala wszystkie bryły pod `root` (oprócz podgrup z userData.keep) w jedną siatkę z kolorami wierzchołków
    _merge(root) {
        const pos = [], nor = [], col = [], used = [];
        const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
        (function visit(o) {
            if (o !== root && o.userData.keep) return;
            if (o.isMesh && o.userData.col) {
                const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
                g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
                const P = g.attributes.position.array, N = g.attributes.normal ? g.attributes.normal.array : null, c = o.userData.col;
                for (let i = 0; i < P.length; i++) pos.push(P[i]);
                for (let i = 0; i < P.length / 3; i++) { col.push(c.r, c.g, c.b); if (N) nor.push(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]); }
                used.push(o); g.dispose();
            }
            for (const ch of o.children) visit(ch);
        })(root);
        used.forEach(m => { if (m.parent) m.parent.remove(m); m.geometry.dispose(); });
        if (!pos.length) return;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        if (nor.length === pos.length) geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); else geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, this._solid());
        mesh.matrixAutoUpdate = true;
        root.add(mesh);
    },

    _build() {
        const M = this._mats(), g = new THREE.Group();

        // --- wóz ---
        const cart = new THREE.Group(); cart.position.set(-0.9, 0.2, -0.1); g.add(cart);
        [-0.62, 0.62].forEach(x => [-0.66, 0.66].forEach(z => this._wheel(cart, x, z)));
        this._box(cart, 1.95, 0.14, 1.1, M.woodM, 0, 0.62, 0);
        [-0.54, 0.54].forEach(z => {
            this._box(cart, 1.95, 0.1, 0.08, M.woodD, 0, 0.98, z);
            [-0.93, -0.31, 0.31, 0.93].forEach(x => this._box(cart, 0.08, 0.36, 0.08, M.woodD, x, 0.82, z));
            this._box(cart, 1.85, 0.14, 0.04, M.woodL, 0, 0.78, z);
            this._box(cart, 1.0, 0.07, 0.07, M.woodD, 1.4, 0.55, z * 0.6);
        });
        this._box(cart, 0.08, 0.08, 0.76, M.woodD, 1.88, 0.55, 0);
        const arch = (i) => { const a = Math.PI * i / 6; return [Math.cos(a) * 0.6, 1.0 + Math.sin(a) * 0.72]; };
        for (let i = 0; i < 6; i++) {
            const [z0, y0] = arch(i), [z1, y1] = arch(i + 1);
            this._slab(cart, [[-1.02, y0, z0], [0.22, y0, z0], [0.22, y1, z1], [-1.02, y1, z1]], 0.06, i % 2 ? M.stripe : M.canvas);
        }
        this._crate(cart, 0.52, -0.17, 0.4, 0.69, 0.2); this._barrel(cart, 0.7, 0.24, 0.65, 0.69);
        this._ball(cart, 0.22, M.canvas, -0.15, 0.88, 0.25, 1, 1.2, 1); this._ball(cart, 0.2, M.banner, -0.55, 0.86, 0.18, 1.1, 1.1, 1);
        [[M.red, 0.38], [M.blue, 0.57], [M.green, 0.76]].forEach(([c, x]) => this._cyl(cart, 0.05, 0.09, 0.22, 6, c, x, 1.14, 0.54));
        this._box(cart, 0.05, 0.75, 0.05, M.woodD, 0.95, 1.33, 0.54); this._box(cart, 0.24, 0.05, 0.05, M.woodD, 1.06, 1.7, 0.54);
        this._box(cart, 0.16, 0.22, 0.16, M.glass, 1.16, 1.53, 0.54); this._box(cart, 0.2, 0.05, 0.2, M.iron, 1.16, 1.66, 0.54);

        // --- sprzedawca ---
        const m = new THREE.Group(); m.position.set(-2.05, 0.2, 1.55); m.rotation.y = 0.5; g.add(m);
        [-0.13, 0.13].forEach(x => { this._box(m, 0.17, 0.14, 0.28, M.woodD, x, 0.07, 0.05); this._box(m, 0.15, 0.3, 0.15, M.iron, x, 0.27, 0); });
        const torso = new THREE.Group(), head = new THREE.Group(), arm = new THREE.Group();
        head.position.set(0, 1.2, 0); arm.position.set(-0.28, 1.08, 0.02);
        [torso, head, arm].forEach(pt => { pt.userData.keep = true; });
        m.add(torso); torso.add(head); torso.add(arm);
        this._cyl(torso, 0.22, 0.37, 0.75, 7, M.leaf, 0, 0.75, 0); this._cyl(torso, 0.31, 0.31, 0.08, 7, M.woodD, 0, 0.68, 0); this._box(torso, 0.1, 0.1, 0.05, M.straw, 0, 0.68, 0.31);
        this._ball(head, 0.22, M.skin, 0, 0.11, 0); this._ball(head, 0.17, M.beard, 0, -0.04, 0.13, 1, 1.25, 0.8); this._ball(head, 0.05, M.skin, 0, 0.11, 0.22);
        [-0.08, 0.08].forEach(x => this._box(head, 0.04, 0.04, 0.03, M.iron, x, 0.17, 0.19));
        this._cyl(head, 0.43, 0.43, 0.05, 9, M.plumD, 0, 0.26, 0); this._cyl(head, 0.13, 0.25, 0.25, 8, M.plum, 0, 0.4, 0); this._cyl(head, 0.02, 0.135, 0.24, 8, M.plum, -0.07, 0.62, 0, 0.55);
        this._box(arm, 0.12, 0.48, 0.13, M.leafD, -0.06, -0.2, 0.1, -0.55, 0, -0.25); this._ball(arm, 0.08, M.skin, -0.13, -0.4, 0.25); this._cyl(arm, 0.04, 0.08, 0.18, 6, M.red, -0.13, -0.26, 0.28);
        this._box(m, 0.12, 0.48, 0.13, M.leafD, 0.36, 0.89, 0.04, -0.2, 0, 0.45); this._ball(m, 0.08, M.skin, 0.49, 0.72, 0.1);
        this._cyl(m, 0.03, 0.04, 1.75, 5, M.woodD, 0.5, 0.87, 0.11); this._crystal(m, 0.5, 1.87, 0.11, 0.1, 1.5);
        this._box(torso, 0.6, 0.72, 0.34, M.woodM, 0, 1.02, -0.38); this._cyl(torso, 0.14, 0.14, 0.78, 7, M.mush, 0, 1.5, -0.38, Math.PI / 2);
        this._box(torso, 0.2, 0.22, 0.12, M.woodL, -0.38, 0.85, -0.38);
        const pan = this._cyl(torso, 0.16, 0.16, 0.05, 8, M.iron, 0.39, 0.95, -0.4, Math.PI / 2); pan.scale.set(1.1, 1, 1);

        // --- osiołek w zaprzęgu (głową do +x); głowa, uszy i ogon to osobne części (animacja) ---
        const dk = new THREE.Group(); dk.position.set(1.95, 0.2, -0.1); g.add(dk);
        this._box(dk, 1.1, 0.5, 0.46, M.donkey, 0, 0.88, 0); this._box(dk, 0.5, 0.2, 0.44, M.muzzle, 0.15, 0.66, 0);          // tułów, jaśniejszy brzuch
        this._box(dk, 0.3, 0.52, 0.3, M.donkey, 0.52, 1.1, 0, 0, 0, -0.45);                                                   // szyja
        this._box(dk, 0.2, 0.08, 0.34, M.strap, 0.32, 0.96, 0); this._box(dk, 0.14, 0.5, 0.14, M.strap, 0.32, 0.85, 0.26, 0, 0, 0); this._box(dk, 0.14, 0.5, 0.14, M.strap, 0.32, 0.85, -0.26, 0, 0, 0);   // uprząż
        this._box(dk, 0.4, 0.06, 0.2, M.woodL, -0.15, 1.16, 0);                                                              // siodełko
        [[0.4, 0.17], [0.4, -0.17], [-0.4, 0.17], [-0.4, -0.17]].forEach(([x, z]) => {
            this._box(dk, 0.13, 0.58, 0.13, M.donkeyD, x, 0.3, z); this._box(dk, 0.15, 0.1, 0.15, M.hoof, x, 0.03, z);
        });
        // dyszle od wozu do uprzęży
        [-0.3, 0.3].forEach(z => this._box(g, 1.7, 0.06, 0.06, M.woodD, 1.15, 1.0, z));
        const dhead = new THREE.Group(); dhead.position.set(0.66, 1.3, 0); dhead.userData.keep = true; dk.add(dhead);
        this._box(dhead, 0.5, 0.26, 0.24, M.donkey, 0.24, 0, 0, 0, 0, -0.18); this._box(dhead, 0.2, 0.2, 0.2, M.muzzle, 0.5, -0.05, 0, 0, 0, -0.18);
        this._box(dhead, 0.04, 0.04, 0.02, M.hoof, 0.3, 0.07, 0.125); this._box(dhead, 0.04, 0.04, 0.02, M.hoof, 0.3, 0.07, -0.125);
        this._box(dhead, 0.4, 0.05, 0.06, M.donkeyD, 0.0, 0.16, 0);                                                           // grzywa
        const ear = (z, rx) => { const e = new THREE.Group(); e.position.set(0.05, 0.13, z); e.userData.keep = true; dhead.add(e); this._box(e, 0.06, 0.32, 0.05, M.donkeyD, 0, 0.15, 0, rx, 0, 0); return e; };
        const earL = ear(0.08, 0.25), earR = ear(-0.08, -0.25);
        const tail = new THREE.Group(); tail.position.set(-0.55, 1.05, 0); tail.userData.keep = true; dk.add(tail);
        this._box(tail, 0.05, 0.5, 0.05, M.donkeyD, 0, -0.25, 0); this._box(tail, 0.09, 0.14, 0.09, M.hoof, 0, -0.55, 0);

        g.updateMatrixWorld(true);
        [torso, head, arm, dhead, earL, earR, tail].forEach(pt => this._merge(pt));     // ruchome części osobno (najpierw, bo leżą w podgrupach)
        g.updateMatrixWorld(true);
        this._merge(g);
        this._idle = { torso, head, arm, dhead, earL, earR, tail };
        return g;
    },

    _labelSprite() {
        const c = document.createElement('canvas'); c.width = 256; c.height = 64;
        const x = c.getContext('2d'); x.font = 'bold 30px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
        x.lineWidth = 7; x.strokeStyle = 'rgba(30,20,8,.9)'; x.strokeText('Wędrowny kupiec', 128, 34); x.fillStyle = '#ffe9a8'; x.fillText('Wędrowny kupiec', 128, 34);
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
        s.scale.set(2.4, 0.6, 1); return s;
    },

    // co klatkę: gdy tablica stoi, postaw kupca w wolnym miejscu obok; animuj sprzedawcę
    update(delta, scene, hf, player) {
        const B = typeof NoticeBoard !== 'undefined' ? NoticeBoard : null;
        if (!B || !B.placed || !B.pos) return;
        if (!this.placed) {
            this._wait -= delta; if (this._wait > 0) return; this._wait = 1;
            let spot = null;
            for (const [dx, dz] of this.SPOTS) {
                const x = B.pos.x + dx, z = B.pos.z + dz;
                if ([-2.6, 0, 2.6, 3.4].every(o => B._free(x + o, z, hf)) && B._free(x - 2, z + 1.6, hf)) { spot = { x, z }; break; }
            }
            if (!spot) spot = { x: B.pos.x + this.SPOTS[0][0], z: B.pos.z + this.SPOTS[0][1] };
            const hs = [-2.6, 0, 2.6, 3.4].map(o => hf(spot.x + o, spot.z));
            const mesh = this._build();
            mesh.position.set(spot.x, hs.reduce((a, b) => a + b, 0) / hs.length - 0.22, spot.z);      // koła stoją na ziemi (brak podłoża)
            const lab = this._label = this._labelSprite(); lab.position.set(-2.0, 3.0, 1.5); mesh.add(lab);
            scene.add(mesh);
            this.mesh = mesh; this.pos = spot; this.placed = true;
            return;
        }
        this._t += delta;
        const I = this._idle, t = this._t;
        if (I) {
            I.torso.position.y = Math.sin(t * 2.2) * 0.018;
            I.torso.rotation.z = Math.sin(t * 0.9) * 0.025;
            I.head.rotation.y = Math.max(-1, Math.min(1, Math.sin(t * 0.55) * 1.8)) * 0.45;
            I.head.rotation.x = Math.sin(t * 1.7) * 0.04;
            I.arm.rotation.x = -Math.pow(Math.max(0, Math.sin(t * 0.8)), 4) * 0.75 + Math.sin(t * 2.2) * 0.03;
            I.dhead.rotation.z = -0.08 + Math.sin(t * 0.7) * 0.1 - Math.pow(Math.max(0, Math.sin(t * 0.25)), 6) * 0.35;     // kiwa głową, czasem zwiesza ją niżej
            I.earL.rotation.x = 0.25 + Math.pow(Math.max(0, Math.sin(t * 1.3)), 8) * 0.5;
            I.earR.rotation.x = -0.25 - Math.pow(Math.max(0, Math.sin(t * 1.3 + 2)), 8) * 0.5;
            I.tail.rotation.x = Math.sin(t * 1.6) * 0.3;
        }
    },

    // twarde: wóz (dwa koła kolizji) i sprzedawca; pos = pozycja gracza (zmieniana), pr = promień gracza
    collide(pos, pr) {
        if (!this.placed || !this.pos) return false;
        const P = this.pos, circles = [[-1.45, -0.1, 0.95], [-0.35, -0.1, 0.95], [1.6, -0.1, 0.5], [2.3, -0.1, 0.5], [2.95, -0.1, 0.35], [-2.05, 1.55, 0.4]];
        let hit = false;
        for (const [ox, oz, r] of circles) {
            const cx = P.x + ox, cz = P.z + oz, R = r + (pr == null ? 0.4 : pr), dx = pos.x - cx, dz = pos.z - cz, d2 = dx * dx + dz * dz;
            if (d2 >= R * R) continue;
            const d = Math.sqrt(d2);
            if (d < 1e-4) { pos.z += R; hit = true; continue; }
            pos.x = cx + dx / d * R; pos.z = cz + dz / d * R; hit = true;
        }
        return hit;
    },

    // stuknięcie w kupca (krótki dotyk bez przeciągania) otwiera sklep; dalej niż TAP_RANGE: podpowiedź
    bindTap(dom, camera, player) {
        let d = null;
        dom.addEventListener('pointerdown', (ev) => { d = d ? null : { x: ev.clientX, y: ev.clientY, t: performance.now(), id: ev.pointerId }; });
        dom.addEventListener('pointermove', (ev) => { if (d && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 14) d = null; });
        dom.addEventListener('pointercancel', () => { d = null; });
        dom.addEventListener('pointerup', (ev) => {
            if (!d || ev.pointerId !== d.id) { d = null; return; }
            const ok = performance.now() - d.t < 450; d = null;
            if (ok) this._tap(ev, dom, camera, player);
        });
    },
    _tap(ev, dom, camera, player) {
        if (!this.mesh || !this.placed || (typeof Menu !== 'undefined' && Menu.isOpen) || (typeof Shop !== 'undefined' && Shop.isOpen)) return;
        const r = dom.getBoundingClientRect(), ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
        const rc = this._rc || (this._rc = new THREE.Raycaster());
        rc.setFromCamera(ndc, camera);
        if (!rc.intersectObject(this.mesh, true).length) return;
        const dx = player.position.x - (this.pos.x - 0.5), dz = player.position.z - this.pos.z;
        if (Math.hypot(dx, dz) > this.TAP_RANGE) { if (typeof Inventory !== 'undefined') Inventory.toast('Podejdź bliżej kupca'); return; }
        if (typeof Shop !== 'undefined') Shop.open();
    }
};
if (typeof module !== 'undefined') module.exports = Merchant;
