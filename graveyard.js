// =====================================================================
//  GRAVEYARD - cmentarz z OSM (landuse=cemetery / amenity=grave_yard): ogrodzenie z bramami, nagrobki w rzędach, martwe drzewa, znicze, kruki.
//  Elementy (kształty) są w graveyard_assets.js; tu jest tylko ROZMIESZCZENIE i budowa chunków.
//
//  Plik ładowany w DWÓCH miejscach (jak stones.js):
//   - terrain_worker.js (importScripts)  -> Graveyard.generate() (bez THREE)
//   - index.html (główny wątek)          -> init(), build(), update(), resolveCollision()
//
//  Kontrakt danych (worker -> główny wątek), wszystko względem rogu chunka:
//    objs  Float32Array po 8 liczb: [rodzaj, x, y, z, obrót Y, skala X, ziarno, skala Y]
//          rodzaj: 0-7 nagrobki (arch tall cross celtic obelisk angel broken slab), 10 płot żelazny, 11 płot drewniany, 20-23 drzewo, 30-32 znicz
//    obs   Float32Array po 3: [x, z, promień] - okrągłe przeszkody (nagrobki, pnie)
//    segs  Float32Array po 4: [ax, az, bx, bz] - odcinki ogrodzenia (kolizja)
//
//  Układ: rzędy nagrobków są zgodne z najdłuższym bokiem cmentarza. W ogrodzeniu jest zawsze brama (środek najdłuższego boku),
//  przerwy tam, gdzie przecina je droga, oraz przy wejściu z zadania (setGates).
//  Wszystko jest deterministyczne (hash współrzędnych), więc odświeżony chunk wygląda tak samo.
// =====================================================================
const Graveyard = {
    config: {
        rowStep: 2.6,            // [m] odstęp nagrobków w rzędzie
        rowGap: 3.7,             // [m] odstęp między rzędami
        stoneChance: 0.80,       // szansa, że miejsce w rzędzie ma nagrobek
        edgeMargin: 2.4,         // [m] od ogrodzenia do pierwszych grobów
        candleChance: 0.10,
        treeCell: 11,            // [m] siatka kandydatów na drzewa
        treeChance: 0.5,
        fenceLen: 2.4,           // musi zgadzać się z GraveyardAssets.fence
        fenceSkip: 0.05,         // szansa na całkiem brakujący segment płotu
        gateHalf: 1.7,           // [m] połowa szerokości bramy
        maxSlope: 0.55,
        stoneR: [0.45, 0.4, 0.3, 0.5, 0.3, 0.55, 0.4, 0.7],   // promienie kolizji nagrobków wg rodzaju
        ravenChance: 0.06,       // szansa kruka na segmencie płotu (żelazny ma dwa razy mniej miejsc, drewniany więcej)
        ravenFlee: 3.2,          // [m] kruk odlatuje, gdy podejdziesz bliżej
        range: 45                // [m] kruki dalej od gracza stoją bez animacji
    },

    _gates: [], _gv: 0,

    // =================================================================
    //  CZĘŚĆ 1: GENEROWANIE (worker, bez THREE)
    // =================================================================
    h(a, b, s) {
        let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(s | 0, 1442695041);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    },

    // Z obszaru z OSM ({kind, rings (Float32Array x,z), bbox}) robi cmentarz z pełnym zestawem krawędzi, kierunkiem rzędów i bramą
    prepare(a) {
        const rings = a.rings.map(r => Float64Array.from(r));
        const E = [];
        let best = -1, bx = 0, bz = 0, bdx = 1, bdz = 0, cx = 0, cz = 0, n = 0;
        rings.forEach((r, ri) => {
            const m = r.length / 2;
            for (let i = 0; i < m; i++) {
                const j = (i + 1) % m, x1 = r[2 * i], z1 = r[2 * i + 1], x2 = r[2 * j], z2 = r[2 * j + 1];
                if (z1 !== z2) E.push(x1, z1, x2, z2);
                const l = Math.hypot(x2 - x1, z2 - z1);
                if (ri === 0) { cx += x1; cz += z1; n++; if (l > best) { best = l; bx = (x1 + x2) / 2; bz = (z1 + z2) / 2; bdx = (x2 - x1) / (l || 1); bdz = (z2 - z1) / (l || 1); } }
            }
        });
        return {
            rings, e: Float64Array.from(E), minx: a.bbox[0], minz: a.bbox[1], maxx: a.bbox[2], maxz: a.bbox[3],
            ux: bdx, uz: bdz, ox: a.bbox[0], oz: a.bbox[1], gate: [bx, bz], gv: -1, gp: [],
            cx: n ? cx / n : 0, cz: n ? cz / n : 0
        };
    },

    // Czy to ten sam cmentarz (np. landuse=cemetery i amenity=grave_yard na tym samym obrysie)
    same(a, b) { return Math.abs(a.minx - b.minx) < 4 && Math.abs(a.maxx - b.maxx) < 4 && Math.abs(a.minz - b.minz) < 4 && Math.abs(a.maxz - b.maxz) < 4; },

    // Wejścia z zadania (metry świata): ogrodzenie ma w ich pobliżu bramę
    setGates(list) { this._gates = list || []; this._gv++; },

    inside(c, x, z) {
        if (x < c.minx || x > c.maxx || z < c.minz || z > c.maxz) return false;
        const e = c.e; let ins = false;
        for (let i = 0; i < e.length; i += 4) {
            const z1 = e[i + 1], z2 = e[i + 3];
            if ((z1 > z) !== (z2 > z)) { const xx = e[i] + (z - z1) * (e[i + 2] - e[i]) / (z2 - z1); if (xx > x) ins = !ins; }
        }
        return ins;
    },

    // Odległość do najbliższej krawędzi (z wczesnym wyjściem poniżej limitu)
    edgeDist(c, x, z, lim) {
        let best = Infinity;
        for (const r of c.rings) {
            const m = r.length / 2;
            for (let i = 0; i < m; i++) {
                const j = (i + 1) % m, ax = r[2 * i], az = r[2 * i + 1], dx = r[2 * j] - ax, dz = r[2 * j + 1] - az, l2 = dx * dx + dz * dz || 1e-9;
                let t = ((x - ax) * dx + (z - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
                const d = Math.hypot(x - ax - t * dx, z - az - t * dz);
                if (d < best) { best = d; if (best < lim) return best; }
            }
        }
        return best;
    },

    // Punkty bramy (środek najdłuższego boku + najbliższe punkty ogrodzenia przy wejściach z zadania)
    gatePts(c) {
        if (c.gv === this._gv) return c.gp;
        c.gv = this._gv;
        const pts = [c.gate];
        for (const g of this._gates) {
            let best = Infinity, bp = null;
            for (const r of c.rings) {
                const m = r.length / 2;
                for (let i = 0; i < m; i++) {
                    const j = (i + 1) % m, ax = r[2 * i], az = r[2 * i + 1], dx = r[2 * j] - ax, dz = r[2 * j + 1] - az, l2 = dx * dx + dz * dz || 1e-9;
                    let t = ((g[0] - ax) * dx + (g[1] - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
                    const px = ax + t * dx, pz = az + t * dz, d = Math.hypot(g[0] - px, g[1] - pz);
                    if (d < best) { best = d; bp = [px, pz]; }
                }
            }
            if (bp && best < 30) pts.push(bp);
        }
        return (c.gp = pts);
    },

    // ctx: patrz terrain_worker.js; cems - cmentarze dotykające chunka. Zwraca null, gdy nic do postawienia.
    generate(ctx, cems) {
        const cfg = this.config, { cx, cz, ox, oz, size: C } = ctx;
        const objs = [], obs = [], segs = [];
        const x0 = ox, x1 = ox + C, z0 = oz, z1 = oz + C;
        const mine = (x, z) => x >= x0 && x < x1 && z >= z0 && z < z1;
        const bad = (x, z, mr) => ctx.isWaterAt(x, z) || ctx.roadBlendAt(x, z) > 0.15 || ctx.blockedByBuilding(x, z, mr);
        const push = (k, x, z, rot, sx, seed, sy, dy) => objs.push(k, x - ox, ctx.terrainYAt(x, z) + (dy || 0), z - oz, rot, sx, seed, sy == null ? sx : sy);
        const L = cfg.fenceLen;

        for (const c of cems) {
            if (c.maxx < x0 - 3 || c.minx > x1 + 3 || c.maxz < z0 - 3 || c.minz > z1 + 3) continue;
            const gates = this.gatePts(c);
            const nearGate = (x, z) => { for (const g of gates) if (Math.hypot(x - g[0], z - g[1]) < cfg.gateHalf + 1.2) return true; return false; };

            // ---- ogrodzenie ----
            for (const r of c.rings) {
                const m = r.length / 2;
                for (let i = 0; i < m; i++) {
                    const j = (i + 1) % m, ax = r[2 * i], az = r[2 * i + 1], bx = r[2 * j], bz = r[2 * j + 1];
                    const len = Math.hypot(bx - ax, bz - az);
                    if (len < 0.5) continue;
                    const n = Math.min(400, Math.max(1, Math.round(len / L))), sl = len / n;
                    const dx = (bx - ax) / len, dz = (bz - az) / len;
                    for (let s = 0; s < n; s++) {
                        const sx = ax + dx * sl * s, sz = az + dz * sl * s, ex = sx + dx * sl, ez = sz + dz * sl;
                        if (!mine(sx, sz)) continue;                                    // segment należy do chunka z jego początkiem
                        const mx = (sx + ex) / 2, mz = (sz + ez) / 2;
                        if (nearGate(mx, mz) || nearGate(sx, sz) || nearGate(ex, ez)) continue;
                        if (ctx.roadBlendAt(mx, mz) > 0.2 || ctx.roadBlendAt(sx, sz) > 0.2 || ctx.roadBlendAt(ex, ez) > 0.2 || ctx.isWaterAt(mx, mz)) continue;
                        if (ctx.blockedByBuilding(mx, mz, 0.3)) continue;
                        const hk = this.h(Math.round(sx * 10), Math.round(sz * 10), 7);
                        if (hk < cfg.fenceSkip) continue;                              // wyłamany kawałek płotu (też bez kolizji)
                        const iron = this.h(Math.round(sx), Math.round(sz), 8) < 0.55;
                        const seed = 1 + ((hk * 4000) | 0) % 4;
                        push(iron ? 10 : 11, mx, mz, Math.atan2(-dz, dx), sl / L, seed, 1, -0.04);
                        segs.push(sx - ox, sz - oz, ex - ox, ez - oz);
                    }
                }
            }

            // ---- drzewa: siatka kandydatów z jitterem ----
            const T = cfg.treeCell;
            const memo = new Map();
            const treeAt = (ti, tj) => {
                const key = ti * 100003 + tj;
                if (memo.has(key)) return memo.get(key);
                let res = null;
                if (this.h(ti, tj, 21) <= cfg.treeChance) {
                    const x = (ti + 0.15 + 0.7 * this.h(ti, tj, 22)) * T, z = (tj + 0.15 + 0.7 * this.h(ti, tj, 23)) * T;
                    if (this.inside(c, x, z) && this.edgeDist(c, x, z, 1.8) >= 1.8) res = [x, z];
                }
                memo.set(key, res);
                return res;
            };
            for (let ti = Math.floor(x0 / T); ti <= Math.floor((x1 - 1e-6) / T); ti++) {
                for (let tj = Math.floor(z0 / T); tj <= Math.floor((z1 - 1e-6) / T); tj++) {
                    const p = treeAt(ti, tj); if (!p || !mine(p[0], p[1])) continue;
                    if (bad(p[0], p[1], 2.5) || ctx.slopeAt(p[0], p[1]) > 0.7) continue;
                    const v = (this.h(ti, tj, 24) * 4) | 0, sc = 0.9 + 0.4 * this.h(ti, tj, 25);
                    push(20 + v, p[0], p[1], this.h(ti, tj, 26) * 6.283, sc, 1, sc, -0.15);
                    obs.push(p[0] - ox, p[1] - oz, 0.42);
                }
            }
            const nearTree = (x, z) => {
                const ti = Math.floor(x / T), tj = Math.floor(z / T);
                for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const p = treeAt(ti + a, tj + b); if (p && Math.hypot(p[0] - x, p[1] - z) < 2.0) return true; }
                return false;
            };

            // ---- nagrobki: rzędy zgodne z kierunkiem cmentarza ----
            const ux = c.ux, uz = c.uz, vx = -uz, vz = ux;                    // u wzdłuż rzędu, v między rzędami
            const proj = (x, z) => [((x - c.ox) * ux + (z - c.oz) * uz), ((x - c.ox) * vx + (z - c.oz) * vz)];
            let imin = Infinity, imax = -Infinity, jmin = Infinity, jmax = -Infinity;
            for (const [px, pz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) { const q = proj(px, pz); imin = Math.min(imin, q[0]); imax = Math.max(imax, q[0]); jmin = Math.min(jmin, q[1]); jmax = Math.max(jmax, q[1]); }
            const i0 = Math.floor(imin / cfg.rowStep) - 1, i1 = Math.ceil(imax / cfg.rowStep) + 1, j0 = Math.floor(jmin / cfg.rowGap) - 1, j1 = Math.ceil(jmax / cfg.rowGap) + 1;
            const bi = Math.round(c.minx), bj = Math.round(c.minz);
            for (let j = j0; j <= j1; j++) {
                for (let i = i0; i <= i1; i++) {
                    const k1 = this.h(i + bi, j + bj, 31);
                    if (k1 > cfg.stoneChance) continue;
                    const u = (i + 0.5 + (this.h(i + bi, j + bj, 32) - 0.5) * 0.3) * cfg.rowStep, v = (j + 0.5 + (this.h(i + bi, j + bj, 33) - 0.5) * 0.18) * cfg.rowGap;
                    const x = c.ox + u * ux + v * vx, z = c.oz + u * uz + v * vz;
                    if (!mine(x, z)) continue;
                    if (!this.inside(c, x, z) || this.edgeDist(c, x, z, cfg.edgeMargin) < cfg.edgeMargin) continue;
                    if (bad(x, z, 1.0) || ctx.slopeAt(x, z) > cfg.maxSlope || nearTree(x, z)) continue;
                    // rodzaj: część rzędu ma ten sam typ (rodziny), reszta losowo
                    const rr = this.h(Math.floor(i / 3) + bi, j + bj, 34) < 0.35 ? this.h(Math.floor(i / 3) + bi, j + bj, 35) : this.h(i + bi, j + bj, 36);
                    const kind = rr < 0.24 ? 0 : rr < 0.40 ? 7 : rr < 0.57 ? 2 : rr < 0.70 ? 1 : rr < 0.75 ? 3 : rr < 0.80 ? 4 : rr < 0.84 ? 5 : 6;
                    // twarz nagrobka w stronę -v (do przejścia między rzędami) + lekkie przekrzywienie, czasem mocno
                    const crooked = this.h(i + bi, j + bj, 37) < 0.08;
                    const rot = Math.atan2(-vx, -vz) + (this.h(i + bi, j + bj, 38) - 0.5) * (crooked ? 1.0 : 0.25);
                    const seed = 1 + ((this.h(i + bi, j + bj, 39) * 1000) | 0) % 4;
                    push(kind, x, z, rot, 1, seed, 1, -0.03);
                    obs.push(x - ox, z - oz, cfg.stoneR[kind]);
                    if (this.h(i + bi, j + bj, 40) < cfg.candleChance) {
                        const fx = -vx, fz = -vz, sx = x + fx * 0.75 + ux * (this.h(i + bi, j + bj, 41) - 0.5) * 0.4, sz = z + fz * 0.75 + uz * (this.h(i + bi, j + bj, 41) - 0.5) * 0.4;
                        if (mine(sx, sz) && !bad(sx, sz, 0.3)) push(30 + (((this.h(i + bi, j + bj, 42) * 3) | 0) % 3), sx, sz, 0, 1, 1, 1, 0);
                    }
                }
            }
        }
        if (!objs.length) return null;
        return { objs: Float32Array.from(objs), obs: Float32Array.from(obs), segs: Float32Array.from(segs) };
    },

    // =================================================================
    //  CZĘŚĆ 2: BUDOWA (główny wątek, wymaga THREE i GraveyardAssets)
    // =================================================================
    _tpl: new Map(), _groups: [], _ravens: [], _t: 0, _flame: null,

    init() {
        if (typeof GraveyardAssets === 'undefined') return;
        GraveyardAssets.init();
        this._mat = GraveyardAssets.material();
        this._flameMat = GraveyardAssets.flameMaterial();
    },

    // Szablon geometrii (kształt + kolory) wg rodzaju i ziarna, budowany raz
    _template(kind, seed) {
        const key = kind * 8 + seed, hit = this._tpl.get(key);
        if (hit) return hit;
        const G = GraveyardAssets;
        const types = ['arch', 'tall', 'cross', 'celtic', 'obelisk', 'angel', 'broken', 'slab'];
        let t;
        if (kind < 8) t = { g: G.gravestone(types[kind], seed) };
        else if (kind < 12) { const g = G.fence(kind === 10 ? 'iron' : 'wood', seed); t = { g, perches: g.userData.perches || [] }; }
        else if (kind < 30) t = { g: G.deadTree(kind - 20) };
        else { const c = G.candle(kind - 30); t = { g: c.glass, flame: c.flame, fp: c.flamePos }; }
        this._tpl.set(key, t);
        return t;
    },

    // Dopisuje geometrię szablonu (obrót Y, skala, przesunięcie) do tablic position/color
    _emit(out, g, x, y, z, rot, sx, sy) {
        const p = g.attributes.position.array, c = g.attributes.color.array, co = Math.cos(rot), si = Math.sin(rot);
        for (let i = 0; i < p.length; i += 3) {
            const px = p[i] * sx, py = p[i + 1] * sy, pz = p[i + 2] * sx;
            out.pos.push(x + px * co + pz * si, y + py, z - px * si + pz * co);
        }
        for (let i = 0; i < c.length; i++) out.col.push(c[i]);
    },

    _geo(out) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(out.pos), 3));
        g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(out.col), 3));
        g.computeBoundingSphere();
        return g;
    },

    build(data, group, chunkSize) {
        if (!data || !this._mat) return;
        const cfg = this.config, body = { pos: [], col: [] }, flames = { pos: [], col: [] }, o = data.objs;
        const ravens = [];
        for (let i = 0; i < o.length; i += 8) {
            const kind = o[i] | 0, x = o[i + 1], y = o[i + 2], z = o[i + 3], rot = o[i + 4], sx = o[i + 5], seed = o[i + 6] | 0, sy = o[i + 7];
            const t = this._template(kind, seed);
            this._emit(body, t.g, x, y, z, rot, sx, sy);
            if (t.flame) this._emit(flames, t.flame, x, y + t.fp[1], z, 0, 1, 1);
            if (t.perches && t.perches.length && this.h(Math.round(x * 10 + group.position.x), Math.round(z * 10 + group.position.z), 51) < cfg.ravenChance) {
                const p = t.perches[((this.h(Math.round(x * 7), Math.round(z * 7), 52) * 97) | 0) % t.perches.length], co = Math.cos(rot), si = Math.sin(rot);
                ravens.push({ x: x + p[0] * sx * co + p[2] * si, y: y + p[1], z: z - p[0] * sx * si + p[2] * co });
            }
        }
        const root = new THREE.Group(); root.name = 'graveyard';
        const mesh = new THREE.Mesh(this._geo(body), this._mat); mesh.frustumCulled = true; root.add(mesh);
        if (flames.pos.length) { const f = new THREE.Mesh(this._geo(flames), this._flameMat); root.add(f); }
        for (const r of ravens) {
            const rv = GraveyardAssets.raven();
            const grp = new THREE.Group(); grp.position.set(r.x, r.y, r.z);
            grp.rotation.y = this.h(Math.round(r.x * 13), Math.round(r.z * 13), 53) * 6.283;
            grp.add(new THREE.Mesh(rv.body, this._mat));
            const hp = new THREE.Group(); hp.position.set(rv.headPivot[0], rv.headPivot[1], rv.headPivot[2]); hp.add(new THREE.Mesh(rv.head, this._mat)); grp.add(hp);
            root.add(grp);
            this._ravens.push({ grp, hp, home: grp.position.clone(), world: group, ph: this.h(Math.round(r.x * 5), Math.round(r.z * 5), 54) * 6.283, state: 0, t: 0, dir: 0 });
        }
        group.add(root);
        // przeszkody w układzie świata
        const gp = group.position;
        group.userData.gyObs = { gx: gp.x, gz: gp.z, circles: data.obs, segs: data.segs };
        if (this._groups.indexOf(group) < 0) this._groups.push(group);
    },

    _live() {
        const g = this._groups;
        for (let i = g.length - 1; i >= 0; i--) if (!g[i].parent) g.splice(i, 1);
        const r = this._ravens;
        for (let i = r.length - 1; i >= 0; i--) if (!r[i].world.parent) r.splice(i, 1);
        return g;
    },

    // Wypycha pozycję (obiekt z x,z) poza nagrobki, pnie i ogrodzenie. true, gdy coś przesunęło.
    resolveCollision(pos, radius) {
        const pr = radius == null ? 0.3 : radius;
        let moved = false;
        const groups = this._live();
        for (let gi = 0; gi < groups.length; gi++) {
            const d = groups[gi].userData.gyObs, gp = groups[gi].position;
            if (!d || Math.abs(pos.x - gp.x - 8) > 11 || Math.abs(pos.z - gp.z - 8) > 11) continue;
            const lx = pos.x - gp.x, lz = pos.z - gp.z;
            let px = lx, pz = lz;
            const c = d.circles;
            for (let i = 0; i < c.length; i += 3) {
                const dx = px - c[i], dz = pz - c[i + 1], R = c[i + 2] + pr, d2 = dx * dx + dz * dz;
                if (d2 >= R * R) continue;
                const dd = Math.sqrt(d2);
                if (dd < 1e-4) { px += R; moved = true; continue; }
                px = c[i] + dx / dd * R; pz = c[i + 1] + dz / dd * R; moved = true;
            }
            const s = d.segs, fr = 0.12 + pr;
            for (let i = 0; i < s.length; i += 4) {
                const ax = s[i], az = s[i + 1], dx = s[i + 2] - ax, dz = s[i + 3] - az, l2 = dx * dx + dz * dz || 1e-9;
                let t = ((px - ax) * dx + (pz - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
                const qx = ax + t * dx, qz = az + t * dz, ex = px - qx, ez = pz - qz, d2 = ex * ex + ez * ez;
                if (d2 >= fr * fr) continue;
                const dd = Math.sqrt(d2);
                if (dd < 1e-4) { const nl = Math.sqrt(l2); px += -dz / nl * fr; pz += dx / nl * fr; moved = true; continue; }
                px = qx + ex / dd * fr; pz = qz + ez / dd * fr; moved = true;
            }
            pos.x = px + gp.x; pos.z = pz + gp.z;
        }
        return moved;
    },

    // Animacja: kruki kiwają głową, przy zbliżeniu odlatują (wracają po ~40 s); płomienie migoczą (jeden wspólny materiał)
    update(dt, playerPos) {
        this._t += dt;
        const t = this._t, cfg = this.config;
        if (this._flameMat) { const k = 0.82 + 0.18 * Math.sin(t * 11) * Math.sin(t * 7.3); this._flameMat.color.setRGB(1.0 * k, 0.64 * k, 0.23 * k); }
        this._live();
        const rs = this._ravens;
        for (let i = 0; i < rs.length; i++) {
            const r = rs[i], w = r.world.position;
            const wx = w.x + r.home.x, wz = w.z + r.home.z;
            const dist = playerPos ? Math.hypot(playerPos.x - wx, playerPos.z - wz) : 999;
            if (r.state === 0) {
                if (dist > cfg.range) continue;
                r.hp.rotation.y = Math.sin(t * 0.7 + r.ph) * 0.9;
                r.hp.rotation.x = Math.max(0, Math.sin(t * 2.1 + r.ph * 3)) * 0.35;
                if (dist < cfg.ravenFlee) { r.state = 1; r.t = 0; r.dir = Math.atan2(wx - playerPos.x, wz - playerPos.z); }
            } else if (r.state === 1) {
                r.t += dt;
                const sp = 4 + r.t * 3;
                r.grp.position.x += Math.sin(r.dir) * sp * dt; r.grp.position.z += Math.cos(r.dir) * sp * dt; r.grp.position.y += (2.2 + r.t * 1.5) * dt;
                r.grp.rotation.y = r.dir; r.grp.rotation.x = -0.5; r.hp.rotation.set(0, 0, 0);
                if (r.t > 2.5) { r.grp.visible = false; r.state = 2; r.t = 0; }
            } else {
                r.t += dt;
                if (r.t > 40 && dist > 12) { r.grp.position.copy(r.home); r.grp.rotation.x = 0; r.grp.visible = true; r.state = 0; }
            }
        }
    }
};
