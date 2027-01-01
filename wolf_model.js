// =====================================================================
//  WOLF MODEL - wilk z Meshy (siatka w wolf_data.js) z kośćmi i animacjami proceduralnymi:
//  idle (oddech, uszy, mruganie, węszenie), chód, bieg, GRYZIENIE (zamach, skok do przodu, trzask szczęką).
//  Użycie: const w = WolfModel.create(); scena.add(w.root); co klatkę w.update(dt, predkosc_m_s, stan);
//    stan serwera: 0 = spokój, 1 = pościg/powrót, 2 = atak (gryzienie powtarza się co WolfModel.config.biteGap s).
//  Siatka i materiał są wspólne dla wszystkich wilków, kości i szkielet osobne dla każdego.
//  Układ: przód = +Z, stopy na y = 0, wysokość w kłębie ok. 0,8 m (po skali config.scale).
//  Nowa animacja: dopisz do update() (np. wycie) i pole w konfiguracji; kości: body, neck, head, jaw, ears, tail, legs.
// =====================================================================
const WolfModel = {
    config: { scale: 0.85, biteGap: 1.2, biteDur: 0.5, walkSpeed: 1.0, runSpeed: 3.2 },
    _shared: null,

    _dec(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; },

    // Geometria z wagami skinningu z danych (Q, CB, IX) jednego poziomu szczegółowości (wagi liczone z położenia wierzchołków)
    _makeGeo(dQ, dCB, dIX) {
        const Q = new Int16Array(this._dec(dQ)), CB = new Uint8Array(this._dec(dCB)), IX = new Uint16Array(this._dec(dIX));
        const N = Q.length / 3, pos = new Float32Array(N * 3), col = new Float32Array(N * 3), cc = new THREE.Color();
        for (let i = 0; i < N * 3; i++) pos[i] = Q[i] / 32767 * 0.96;
        for (let i = 0; i < N; i++) { cc.setRGB(CB[i * 3] / 255, CB[i * 3 + 1] / 255, CB[i * 3 + 2] / 255); col[i * 3] = cc.r; col[i * 3 + 1] = cc.g; col[i * 3 + 2] = cc.b; }
        const ss = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
        const T = this.TAIL, dy = T[3][1] - T[0][1], dz = T[3][2] - T[0][2], L = Math.hypot(dy, dz), ay = dy / L, az = dz / L;
        const NB = 18, si = new Uint16Array(N * 4), sw = new Float32Array(N * 4), w = new Array(NB);
        for (let i = 0; i < N; i++) {
            const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
            const yy = ss(.14, .30, y);
            let wh = ss(.54, .68, z) * yy;
            const wn = Math.max(0, ss(.30, .48, z) * yy - wh);
            const we = wh * ss(.50, .56, y) * ss(.03, .06, Math.abs(x));
            wh -= we;
            const ry = y - T[0][1], rz = z - T[0][2], dot = ry * ay + rz * az, t = dot / L;
            const perp = Math.hypot(x, ry - dot * ay, rz - dot * az);
            const tm = ss(-.05, .15, t) * (1 - ss(.10, .17, perp)) * ss(-.28, -.42, z);
            const k = 1 - tm;
            w.fill(0);
            w[1] = wn * k; w[2] = wh * k; w[x > 0 ? 3 : 4] = we * k;
            const tt = Math.min(Math.max(t, 0), 1) * 3;
            for (let j = 0; j < 4; j++) w[5 + j] = tm * Math.max(0, 1 - Math.abs(tt - j));
            const sx = ss(.035, .075, Math.abs(x)), sd = x > 0 ? 1 : 0;
            const mF = ss(.22, .32, z) * (1 - ss(.66, .75, z)) * sx * ss(.12, -.08, y) * k, lF = ss(-.15, -.32, y);
            w[9 + 2 * sd] = mF * (1 - lF); w[10 + 2 * sd] = mF * lF;
            const mH = ss(-.12, -.22, z) * (1 - ss(-.62, -.70, z)) * sx * ss(.15, -.10, y) * k, lH = ss(-.12, -.30, y);
            w[13 + 2 * sd] = mH * (1 - lH); w[14 + 2 * sd] = mH * lH;
            // żuchwa: dolna część pyska poniżej linii ust (linia ust unosi się ku nosowi)
            const mouthY = 0.292 + Math.max(0, z - 0.78) * 0.2;
            const jf = ss(0.74, 0.80, z) * ss(0.012, -0.008, y - mouthY);
            w[17] = w[2] * jf; w[2] *= 1 - jf;
            w[0] = Math.max(0, 1 - w.reduce((a, b) => a + b, 0));
            const ord = w.map((v, j) => [v, j]).sort((a, b) => b[0] - a[0]).slice(0, 4);
            const s = ord.reduce((a, o) => a + o[0], 0) || 1;
            for (let j = 0; j < 4; j++) { si[i * 4 + j] = ord[j][1]; sw[i * 4 + j] = ord[j][0] / s; }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
        geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
        geo.setIndex(new THREE.BufferAttribute(IX, 1));
        geo.computeVertexNormals();
        return geo;
    },

    // Wspólne zasoby wszystkich wilków (liczone raz): geometria bliska i daleka, materiały
    _build() {
        if (this._shared) return this._shared;
        this._shared = {
            geo: this._makeGeo(WolfData.Q, WolfData.CB, WolfData.IX),                                  // blisko (ok. 4 tys. trójkątów)
            geo1: WolfData.Q1 ? this._makeGeo(WolfData.Q1, WolfData.CB1, WolfData.IX1) : null,         // daleko (ok. 1 tys.)
            mat: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, skinning: true }),   // jak reszta gry: bez konwersji sRGB (renderer gry jest liniowy)
            iris: new THREE.MeshStandardMaterial({ color: 0xd9a21b, emissive: 0x4a2e00, roughness: 0.25 }),
            pup: new THREE.MeshStandardMaterial({ color: 0x050403, roughness: 0.2 }),
            irisGeo: new THREE.SphereGeometry(0.014, 8, 6), pupGeo: new THREE.SphereGeometry(0.0085, 8, 6)
        };
        return this._shared;
    },
    TAIL: [[0, .12, -.45], [0, -.02, -.60], [0, -.17, -.75], [0, -.32, -.88]],
    BODY_Y: -0.62,

    create() {
        const sh = this._build(), bones = [], bw = [];
        const B = (parent, x, y, z) => {
            const b = new THREE.Bone(), p = parent ? bw[bones.indexOf(parent)] : [0, 0, 0];
            b.position.set(x - p[0], y - p[1], z - p[2]);
            if (parent) parent.add(b);
            bones.push(b); bw.push([x, y, z]); return b;
        };
        const body = B(null, 0, this.BODY_Y, 0.15), neck = B(body, 0, 0.30, 0.42), head = B(neck, 0, 0.42, 0.60);
        const earL = B(head, 0.07, 0.52, 0.66), earR = B(head, -0.07, 0.52, 0.66);
        const tl = []; { let par = body; for (const p of this.TAIL) { par = B(par, p[0], p[1], p[2]); tl.push(par); } }
        const legs = [];
        for (const [s, u, l] of [[-1, [.12, .12, .45], [.12, -.25, .45]], [1, [.12, .12, .45], [.12, -.25, .45]], [-1, [.12, .15, -.30], [.15, -.28, -.40]], [1, [.12, .15, -.30], [.15, -.28, -.40]]]) {
            const up = B(body, s * u[0], u[1], u[2]), lo = B(up, s * l[0], l[1], l[2]); legs.push({ up, lo });
        }
        const jaw = B(head, 0, 0.30, 0.74);       // kość 17 (musi być ostatnia: zgodnie z wagami)

        const root = new THREE.Group(), holder = new THREE.Group();
        const mesh = new THREE.SkinnedMesh(sh.geo, sh.mat);
        mesh.position.y = 0.62; mesh.add(body); mesh.castShadow = true; mesh.frustumCulled = false;
        holder.scale.setScalar(this.config.scale); holder.add(mesh); root.add(holder);
        root.updateMatrixWorld(true);              // skala i pozycje rodziców muszą być aktualne w chwili bind
        mesh.bind(new THREE.Skeleton(bones));

        const eyes = [];
        for (const s of [-1, 1]) {
            const g = new THREE.Group();
            g.position.set(s * 0.044, 0.387 - 0.42, 0.806 - 0.60); g.rotation.y = s * 0.4;
            const iris = new THREE.Mesh(sh.irisGeo, sh.iris); iris.scale.set(1, 0.85, 0.7);
            const pup = new THREE.Mesh(sh.pupGeo, sh.pup); pup.position.z = 0.007; pup.scale.set(1, 1, 0.45);
            g.add(iris, pup); head.add(g); eyes.push(g);
        }
        return new WolfRig({ root, mesh, geoNear: sh.geo, geoFar: sh.geo1, body, neck, head, jaw, earL, earR, tl, legs, eyes }, this.config);
    }
};

class WolfRig {
    constructor(p, cfg) {
        Object.assign(this, p);
        this.cfg = cfg; this.t = Math.random() * 20; this.state = 0; this.phi = Math.random() * 6; this.blinkAt = 1 + Math.random() * 3; this.blinkT = -1;
        this.sniff = 0; this.nextSniff = 3 + Math.random() * 6; this.biteT = -1; this.biteWait = 0; this.ears = [{ g: p.earL, s: 1, tw: 0 }, { g: p.earR, s: -1, tw: 0 }];
        this.lastSt = 0; this.lod = 0;
    }

    // Poziom szczegółowości: 0 = blisko (pełna siatka i oczy), 1 = daleko (uproszczona siatka, bez oczu: mniej trójkątów i wywołań rysowania)
    setLod(l) {
        l = l ? 1 : 0;
        if (l === this.lod) return;
        this.lod = l;
        this.mesh.geometry = (l && this.geoFar) ? this.geoFar : this.geoNear;
        for (const e of this.eyes) e.visible = !l;
    }

    // dt [s]; speed = prędkość ruchu wilka [m/s]; st = stan z serwera (0 spokój, 1 pościg, 2 atak)
    update(dt, speed, st) {
        const c = this.cfg, t = (this.t += dt);
        const target = speed < 0.25 ? 0 : speed < c.walkSpeed * 2 ? Math.min(1, speed / (c.walkSpeed * 1.6)) : 1 + Math.min(1, (speed - c.walkSpeed * 2) / (c.runSpeed - c.walkSpeed * 2));
        this.state += (target - this.state) * Math.min(1, dt * 4);
        const state = this.state, wa = Math.min(state, 1), wr = Math.max(0, state - 1);
        this.phi += dt * Math.PI * 2 * (1.5 + 1.5 * wr) * Math.min(1, state * 4);
        const phi = this.phi, b = Math.sin(t * 1.5);

        // gryzienie: zaczyna się, gdy wchodzimy w stan ataku, i powtarza co biteGap
        if (st === 2) { this.biteWait -= dt; if (this.biteWait <= 0 && this.biteT < 0) { this.biteT = 0; this.biteWait = c.biteGap; } } else { this.biteWait = 0; }
        let lunge = 0, jawOpen = 0, headDown = 0, neckDown = 0, rise = 0;
        if (this.biteT >= 0) {
            this.biteT += dt; const u = this.biteT / c.biteDur;
            if (u >= 1) this.biteT = -1;
            else {
                const sm = (a, bb, x) => { x = Math.min(1, Math.max(0, (x - a) / (bb - a))); return x * x * (3 - 2 * x); };
                const wind = sm(0, 0.25, u) * (1 - sm(0.25, 0.32, u));        // zamach: głowa w górę, paszcza otwarta
                const strike = sm(0.25, 0.42, u) * (1 - sm(0.55, 1, u));      // skok do przodu
                lunge = strike; rise = wind;
                jawOpen = Math.max(sm(0.05, 0.25, u) * (1 - sm(0.40, 0.48, u)), 0.15 * sm(0.55, 0.65, u) * (1 - sm(0.7, 0.8, u)));
                headDown = strike * 0.35; neckDown = strike * 0.3;
            }
        }
        this.body.scale.set(1 + 0.006 * b, 1 + 0.014 * b, 1 + 0.006 * b);
        this.body.rotation.z = Math.sin(t * 0.37) * 0.008;
        const amp = 0.40 * wa + 0.28 * wr, fold = 0.55 * wa + 0.5 * wr;
        const P = [0, Math.PI * (1 - wr) + 0.4 * wr, (1 - wr) * Math.PI + wr * (Math.PI + 0.4), wr * Math.PI];
        for (let i = 0; i < 4; i++) {
            const l = this.legs[i], ph = phi + P[i];
            l.up.rotation.x = -Math.sin(ph) * amp * (i < 2 ? 1 : 0.85) - (i < 2 ? lunge * 0.25 : -lunge * 0.15);
            l.lo.rotation.x = Math.max(0, Math.cos(ph)) * fold;
        }
        this.body.position.y = WolfModel.BODY_Y + (0.012 * wa + 0.03 * wr) * Math.sin(2 * phi);
        this.body.position.z = 0.15 + lunge * 0.24 - rise * 0.05;
        this.body.rotation.x = Math.sin(phi - 0.6) * 0.05 * wr + Math.sin(2 * phi) * 0.01 * wa - lunge * 0.06 - rise * 0.05;
        const gaitNeck = 0.05 * wa + 0.1 * wr + Math.sin(2 * phi + 1) * 0.02 * (wa + wr), tailLift = 0.1 * wa + 0.4 * wr + lunge * 0.25;

        this.nextSniff -= dt; if (this.nextSniff < 0) { this.sniff = 1; this.nextSniff = 7 + Math.random() * 7; }
        this.sniff = Math.max(0, this.sniff - dt * 0.45);
        const sp2 = this.sniff > 0 ? Math.sin((1 - this.sniff) * Math.PI) : 0, sn = sp2 * (0.5 + 0.5 * Math.sin(t * 14));
        const calm = 1 - 0.8 * Math.min(state, 1);
        this.neck.rotation.y = (Math.sin(t * 0.31) * 0.22 + Math.sin(t * 0.13 + 1) * 0.14) * calm * (1 - Math.min(1, lunge + rise));
        this.neck.rotation.z = Math.sin(t * 0.23) * 0.03;
        this.neck.rotation.x = 0.015 * b - sp2 * 0.1 + gaitNeck + neckDown - rise * 0.12;
        this.head.rotation.x = Math.sin(t * 0.27) * 0.05 - sp2 * 0.14 + sn * 0.03 + headDown - rise * 0.15;
        this.head.rotation.y = Math.sin(t * 0.31 - 0.6) * 0.08 * calm;
        this.jaw.rotation.x = jawOpen * 0.8 + (st === 2 ? 0.04 : 0);
        for (let i = 0; i < 2; i++) {
            const e = this.ears[i];
            if (Math.random() < 0.0035) e.tw = 0.4 + Math.random() * 0.5;
            e.tw = Math.max(0, e.tw - dt * 2.2);
            const f = Math.sin(e.tw * Math.PI * 6) * e.tw, back = st === 2 ? 0.5 : 0;     // w ataku uszy przylegają do głowy
            e.g.rotation.z = -e.s * (Math.sin(t * 0.5 + i) * 0.06 + f * 0.3 + back * 0.5);
            e.g.rotation.x = Math.sin(t * 0.35 + i * 2) * 0.1 + Math.abs(f) * 0.2 - back * 0.4;
        }
        this.blinkAt -= dt;
        if (this.blinkAt < 0 && this.blinkT < 0) { this.blinkT = 0; this.blinkAt = 2.5 + Math.random() * 4.5; }
        let bl = 0;
        if (this.blinkT >= 0) { this.blinkT += dt; bl = Math.sin(Math.min(this.blinkT / 0.22, 1) * Math.PI); if (this.blinkT > 0.22) this.blinkT = -1; }
        for (const e of this.eyes) e.scale.y = 1 - 0.9 * bl;
        for (let i = 0; i < this.tl.length; i++) {
            const s = this.tl[i];
            s.rotation.x = Math.sin(t * 0.5 - i * 0.7) * 0.035 + (i === 0 ? tailLift : 0);
            s.rotation.z = Math.sin(t * 0.8 - i * 0.8) * (i ? 0.1 : 0.07);
        }
    }

    dispose() { this.root.traverse((o) => { if (o.skeleton) o.skeleton.dispose && o.skeleton.dispose(); }); }
}
if (typeof module !== 'undefined') module.exports = { WolfModel, WolfRig };
