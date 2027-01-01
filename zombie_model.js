// =====================================================================
//  ZOMBIE MODEL - pierwszy zombie: ta sama budowa i szkielet co postać gracza (player.js: kapsuły, kości, IK stóp),
//  ale blada, zgniła skóra, łachmany, świecące oczy, otwarte usta i własne animacje:
//    idle      zgarbiony, kołysze się, głowa przechylona, ręce zwisają przed sobą
//    człapanie wyprostowane ręce, noga ciągnięta po ziemi, chód w rytmie prędkości
//    atak      zamach obiema rękami nad głowę i uderzenie w dół z wychyleniem tułowia (powtarza się co config.atkGap s)
//    wstawanie wyłania się z ziemi (grób): ręce wystrzelone w górę, tułów prostuje się
//
//  Użycie (po player.js; Player.init() musi być już wywołane):
//    const z = ZombieModel.create(ziarno);       // ziarno zmienia odcień skóry i ubranie, zawsze ten sam zombie dla tego samego ziarna
//    scena.add(z.root);                          // stopy na y = 0, patrzy w stronę +Z
//    z.rise();                                   // opcjonalnie: wstaje z ziemi (czas config.riseTime)
//    co klatkę: z.update(dt, predkosc_m_s, tryb, funkcjaWysokosciTerenu);
//      tryb: 0 = spokój (idle/powolne człapanie), 1 = pościg, 2 = atak (jak stan wilka z serwera)
//    z.dispose()                                  // po usunięciu ze sceny
//  Integracja z serwerem (wrogowie, trafienia, rozmieszczanie na cmentarzu) to osobny etap; tu jest sam wygląd i ruch.
//  Nowa animacja: dopisz funkcję do ZombieModel.poses i wagę w ZombieModel.weights().
// =====================================================================
const ZombieModel = {
    config: {
        scale: 1.0,            // skala (1.0 = wzrost gracza, ok. 1,75 m)
        maxSpeed: 2.4,         // [m/s] prędkość, przy której chód jest "pełny" (pościg); wolniej = wolniejsze człapanie
        atkGap: 1.5,           // [s] odstęp między zamachami
        atkDur: 0.85,          // [s] czas jednego zamachu
        riseTime: 3.2,         // [s] wstawanie z ziemi
        riseDepth: 1.7         // [m] jak głęboko zaczyna pod ziemią
    },
    _installed: false, _eyeMat: null,

    // =================================================================
    //  POZY (pose.set(nazwa, rx, ry, rz); ujemne rx na ramieniu = ręka do przodu/góry)
    //  c: time, phase, t, speed, g (+ zmode, zatk 0..1 postęp zamachu lub -1, zrise 0..1)
    // =================================================================
    poses: {
        // zgarbiona stójka: kołysanie, drżące, ciężko zwisające ręce
        zIdle(pose, c) {
            const t = c.time, sway = Math.sin(t * 0.8), tw = Math.sin(t * 1.9 + 1);
            const e = ZombieModel._atk(c);
            pose.set('torso', 0.32 + sway * 0.04 + e.torso, Math.sin(t * 0.5) * 0.12, 0.05 + sway * 0.05);
            pose.set('head', 0.22 + Math.sin(t * 0.37) * 0.06, Math.sin(t * 0.43) * 0.35, 0.28 + tw * 0.05);
            pose.set('armUpperL', -0.55 + e.arm + tw * 0.06, 0, 0.14);
            pose.set('armUpperR', -0.35 + e.arm - tw * 0.05, 0, -0.14);
            pose.set('armLowerL', -0.55 + e.fore, 0, 0);
            pose.set('armLowerR', -0.35 + e.fore, 0, 0);
            pose.set('legUpperL', 0.06, 0, 0.02); pose.set('legUpperR', -0.06, 0, -0.02);
            pose.set('legLowerL', 0.12, 0, 0); pose.set('legLowerR', 0.18, 0, 0);
            pose.set('footL', 0, 0, 0); pose.set('footR', 0.1, 0, 0);
            pose.dy = -0.03 + Math.sin(t * 1.6) * 0.004;
        },
        // człapanie: sztywne nogi, prawa noga ciągnie się po ziemi, ręce wyciągnięte przed siebie, ciało kołysze się na boki
        zWalk(pose, c) {
            const ph = c.phase, sL = Math.sin(ph), sR = Math.sin(ph + Math.PI), cL = Math.cos(ph), cR = Math.cos(ph + Math.PI);
            const k = 0.5 + 0.5 * c.t, e = ZombieModel._atk(c);
            pose.set('legUpperL', -sL * 0.42 * k, 0, 0.03);
            pose.set('legUpperR', -sR * 0.30 * k, 0, -0.03);
            pose.set('legLowerL', 0.12 + 0.55 * Math.max(0, cL) * k, 0, 0);
            pose.set('legLowerR', 0.10 + 0.22 * Math.max(0, cR) * k, 0, 0);                    // ciągnie nogę
            pose.set('footL', 0.15 * sL, 0, 0); pose.set('footR', 0.35 + 0.1 * sR, 0.2, 0);   // stopa skręcona do środka
            const bob = Math.sin(ph * 2);
            pose.set('torso', 0.34 + 0.06 * c.t + e.torso, sL * 0.18, 0.12 * sL);              // kołysze się z boku na bok
            pose.set('hips', 0, -sL * 0.1, -0.05 * sL);
            pose.set('head', 0.15 - 0.08 * c.t, -sL * 0.15, 0.3 + 0.08 * Math.sin(ph + 1));    // głowa zwisa przechylona, telepie się
            pose.set('armUpperL', -1.28 + e.arm + 0.12 * Math.sin(ph + 0.6), 0.12, 0.1);        // ręce wyciągnięte do przodu
            pose.set('armUpperR', -1.38 + e.arm + 0.12 * Math.sin(ph + 2.4), -0.1, -0.1);
            pose.set('armLowerL', -0.25 + e.fore + 0.15 * Math.sin(ph * 2), 0, 0);
            pose.set('armLowerR', -0.35 + e.fore + 0.15 * Math.cos(ph * 2), 0, 0);
            pose.dy = -0.04 - 0.04 * (1 - Math.cos(2 * ph)) * 0.5 * k + bob * 0.0;
        },
        // wstawanie z grobu: c.zrise 0 -> 1; ręce w górę, tułów wygięty do tyłu, potem prostuje się
        zRise(pose, c) {
            const r = Math.max(0, Math.min(1, c.zrise)), u = 1 - r, t = c.time;
            pose.set('torso', -0.5 * u + 0.1, Math.sin(t * 3) * 0.12 * u, Math.sin(t * 2.3) * 0.1 * u);
            pose.set('head', -0.5 * u + 0.1, Math.sin(t * 2) * 0.3 * u, 0.3);
            pose.set('armUpperL', -2.7 * u - 0.6 * r + Math.sin(t * 5) * 0.25 * u, 0, 0.4 * u);
            pose.set('armUpperR', -2.9 * u - 0.5 * r + Math.sin(t * 5 + 2) * 0.25 * u, 0, -0.4 * u);
            pose.set('armLowerL', -0.5 * u - 0.3 * r, 0, 0); pose.set('armLowerR', -0.6 * u - 0.3 * r, 0, 0);
            pose.set('legUpperL', 0.1, 0, 0.05); pose.set('legUpperR', -0.1, 0, -0.05);
            pose.set('legLowerL', 0.2, 0, 0); pose.set('legLowerR', 0.2, 0, 0);
            pose.dy = -0.03;
        }
    },

    // Zamach: c.zatk w 0..1 (postęp), poza zamachem -1. Zwraca dodatki do pozy: arm (rx ramion), fore (rx przedramion), torso (pochylenie).
    _atk(c) {
        const p = c.zatk;
        if (p == null || p < 0) return { arm: 0, fore: 0, torso: 0 };
        const ss = (x) => x * x * (3 - 2 * x);
        let a;                                                       // 0 = poza ręki jak zwykle, -1 = zamach nad głową, +1 = uderzenie w dół
        if (p < 0.35) a = -ss(p / 0.35);                             // zamach: ręce w górę
        else if (p < 0.55) a = -1 + 2 * ss((p - 0.35) / 0.2);        // uderzenie
        else a = 1 - ss((p - 0.55) / 0.45);                          // powrót
        return { arm: a < 0 ? a * 1.85 : a * 0.6, fore: a < 0 ? a * -0.2 : a * 0.15, torso: a < 0 ? a * 0.18 : a * 0.45 };
    },

    // Wagi animacji dla stanu zombie (state.zombie = true): suma = 1
    weights(state) {
        const rise = state.zrise == null ? 1 : Math.max(0, Math.min(1, state.zrise));
        const wr = rise < 1 ? Math.pow(1 - rise, 0.6) : 0, base = 1 - wr;
        const walk = state.speed > 0.08 ? Math.min(1, 0.25 + state.speed / (state.maxSpeed || 2.4)) : 0;
        return { idle: 0, walk: 0, ride: 0, zIdle: base * (1 - walk), zWalk: base * walk, zRise: wr };
    },

    // Rejestruje animacje i wagi w Player (raz, zanim powstanie pierwszy awatar)
    install() {
        if (this._installed || typeof Player === 'undefined') return;
        this._installed = true;
        Object.assign(Player.animations, this.poses);
        const orig = Player.chooseWeights;
        Player.chooseWeights = function (state, t) { return state && state.zombie ? ZombieModel.weights(state) : orig.call(Player, state, t); };
    },

    // =================================================================
    //  BUDOWA
    // =================================================================
    _rng(seed) { let a = (seed | 0) + 0x9E3779B9; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; },

    create(seed) {
        this.install();
        const R = this._rng(seed || 1), rnd = (a, b) => a + (b - a) * R();
        const av = Player.create();
        const m = av.mats, c = new THREE.Color();
        // Player.create() bez wyglądu i tak nakłada domyślną fryzurę (kolorowe pasma hair.js) - zombie ma być łysy:
        // zdejmujemy ją razem z zasobami (przy okazji ubywa kilkaset pasm na każdego zombie)
        if (av.hairRoot) {
            for (let i = av.hairRoot.children.length - 1; i >= 0; i--) {
                const ch = av.hairRoot.children[i];
                av.hairRoot.remove(ch);
                if (ch.userData && ch.userData.ownGeometry && ch.geometry && ch.geometry.dispose) ch.geometry.dispose();
            }
        }
        if (av.hair && av.hair.material && av.hair.material.dispose) av.hair.material.dispose();
        av.hair = null;
        // odcień skóry: szaro-zielona do ziemistej, ubranie w brudnych brązach i szarościach
        m.skin.color.setRGB(rnd(0.50, 0.62), rnd(0.56, 0.66), rnd(0.42, 0.52));
        m.shirt.color.setRGB(...[[0.26, 0.21, 0.16], [0.20, 0.22, 0.24], [0.30, 0.16, 0.14], [0.17, 0.20, 0.15]][(R() * 4) | 0]);
        m.pants.color.setRGB(rnd(0.14, 0.22), rnd(0.13, 0.19), rnd(0.12, 0.17));
        m.shoes.color.setRGB(0.12, 0.09, 0.07);
        // oczy: blado świecące (własny materiał bez oświetlenia) i większe
        if (!this._eyeMat) this._eyeMat = new THREE.MeshBasicMaterial({ color: 0xe6e27a });
        for (const n of ['eyeL', 'eyeR']) { const p = av.parts[n]; if (p) { p.scale.setScalar(1.5); for (const ch of p.children) if (ch.material) ch.material = this._eyeMat; } }

        const d = Player.config.dims, head = av.parts.head, torso = av.parts.torso;
        // Ozdoby (usta, rana, strzępy koszuli, kępki włosów) scalamy w DWIE siatki z kolorami wierzchołków (głowa, tułów) i wspólny materiał:
        // wcześniej to było 13 osobnych siatek i materiałów na każdego zombie, czyli 13 dodatkowych wywołań rysowania.
        if (!ZombieModel._decorMat) ZombieModel._decorMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true, side: THREE.DoubleSide });
        const own = [];
        const parts = { head: { p: [], c: [] }, torso: { p: [], c: [] } };
        const put = (dest, geo, color, obj) => {              // dopisuje geometrię (po transformacji obiektu `obj`) do scalonej siatki
            obj.updateMatrix();
            const g = geo.index ? geo.toNonIndexed() : geo;
            g.applyMatrix4(obj.matrix);
            const pos = g.attributes.position.array, col = new THREE.Color(color);
            for (let k = 0; k < pos.length; k += 3) { dest.p.push(pos[k], pos[k + 1], pos[k + 2]); dest.c.push(col.r, col.g, col.b); }
            if (g !== geo) g.dispose(); geo.dispose();
        };
        // otwarte usta i ciemny rozdarty policzek
        const mouth = new THREE.Object3D(); mouth.scale.set(1.0, 0.75, 0.5);
        mouth.position.set(0, d.headR - d.headR * 0.52, d.headR * 0.86);
        put(parts.head, new THREE.SphereGeometry(d.headR * 0.38, 8, 6), 0x1a0707, mouth);
        // rana na piersi i brudne plamy
        const wound = new THREE.Object3D(); wound.scale.set(1.1, 0.9, 0.25);
        wound.position.set(rnd(-0.1, 0.1), 0.36, d.torsoR * d.torsoDepth * 0.95); wound.rotation.z = rnd(-0.6, 0.6);
        put(parts.torso, new THREE.SphereGeometry(0.1, 7, 5), 0x4a1212, wound);
        // postrzępione skrawki koszuli zwisające z dołu tułowia
        const ragCol = m.shirt.color.clone().multiplyScalar(0.85);
        const rag = (w, h, x, z, tilt) => { const g = new THREE.PlaneGeometry(w, h); g.translate(0, -h / 2, 0); const r = new THREE.Object3D(); r.position.set(x, 0.02, z); r.rotation.set(tilt, rnd(-0.5, 0.5), rnd(-0.15, 0.15)); put(parts.torso, g, ragCol, r); };
        for (let i = 0; i < 5; i++) rag(rnd(0.07, 0.13), rnd(0.14, 0.3), -0.18 + i * 0.09, d.torsoR * d.torsoDepth * 0.8 * (i % 2 ? 1 : -1) * (R() < 0.5 ? 1 : 0.6), (i % 2 ? 0.2 : -0.2));
        // rzadkie, posklejane kępki włosów na czaszce (reszta głowy łysa)
        const up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3();
        for (let i = 0; i < 6; i++) {
            const a = rnd(0, Math.PI * 2), el = rnd(0.55, 1.15);            // kąt wokół głowy i wysokość nad równikiem
            dir.set(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el) * 0.9 - 0.25).normalize();
            const len = rnd(0.07, 0.13), tuft = new THREE.Object3D();
            tuft.position.copy(dir).multiplyScalar(d.headR * 0.97 + len * 0.4); tuft.position.y += d.headR;
            tuft.quaternion.setFromUnitVectors(up, dir);
            tuft.rotateX(rnd(-0.5, 0.5));
            put(parts.head, new THREE.ConeGeometry(0.014, len, 4), 0x3a3228, tuft);
        }
        const decor = [];
        for (const [name, host] of [['head', head], ['torso', torso]]) {
            const dd = parts[name]; if (!dd.p.length) continue;
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.Float32BufferAttribute(dd.p, 3));
            g.setAttribute('color', new THREE.Float32BufferAttribute(dd.c, 3));
            g.computeVertexNormals();
            const mesh = new THREE.Mesh(g, ZombieModel._decorMat);
            host.add(mesh); own.push(mesh); decor.push(mesh);
        }

        const group = new THREE.Group();
        group.add(av.root);
        av.root.scale.setScalar(this.config.scale);
        const z = {
            root: group, av, parts: av.parts, mode: 0, atkT: -1, riseT: -1, _t: 0, _own: own, decor, lod: 0,
            // 0 = blisko (z ozdobami), 1 = daleko (bez ozdób: mniej wywołań rysowania)
            setLod(l) { l = l ? 1 : 0; if (l === this.lod) return; this.lod = l; for (const m of this.decor) m.visible = !l; },
            rise() { this.riseT = 0; },
            // dt [s], speed [m/s], tryb 0/1/2, ground(x,z) opcjonalnie (IK stóp)
            update(dt, speed, mode, ground) {
                const C = ZombieModel.config;
                this.mode = mode | 0;
                let zrise = 1;
                if (this.riseT >= 0) {
                    this.riseT += dt; zrise = Math.min(1, this.riseT / C.riseTime);
                    if (zrise >= 1) this.riseT = -1;
                }
                // zamach: w trybie 2 co atkGap s zaczyna się nowy
                let zatk = -1;
                if (this.mode === 2 && zrise >= 1) {
                    if (this.atkT < 0) this.atkT = 0; else this.atkT += dt;
                    if (this.atkT >= C.atkGap) this.atkT = 0;
                    if (this.atkT < C.atkDur) zatk = this.atkT / C.atkDur;
                } else this.atkT = -1;
                const ctx = av._ctx; ctx.zatk = zatk; ctx.zrise = zrise; ctx.zmode = this.mode;
                const state = { speed: zrise < 1 ? 0 : speed, maxSpeed: C.maxSpeed, zombie: true, zrise, zatk, grounded: true, groundHeight: ground };
                av.update(dt, state);
                av.root.position.y = -(1 - Math.min(1, zrise * 1.15)) * C.riseDepth * Math.max(0.2, C.scale);    // wynurza się z ziemi
                this._t += dt;
            },
            dispose() { av.dispose(); for (const o of this._own) { if (o.geometry) o.geometry.dispose(); if (o.material && o.material !== ZombieModel._decorMat) o.material.dispose(); } }
        };
        return z;
    }
};
if (typeof Player !== 'undefined') ZombieModel.install();
