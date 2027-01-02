// =====================================================================
//  ENEMIES (klient) - wilki rysowane na podstawie danych z serwera, pasek życia gracza, ekran porażki.
//  Serwer decyduje o wszystkim (ruch wilków, trafienia, życie); tu jest tylko wygląd i płynne poruszanie.
//  Nowy typ wroga: dopisz model w _makeWolf (albo podobną funkcję) i wybierz go po polu `type` z serwera.
// =====================================================================
const Enemies = {
    config: { interp: 10, follow: 8, extrapolate: 0.3, maxWolves: 60, hurtFlash: 0.35, barSeconds: 6, zombieBarY: 2.2, lodWolf: 28, lodZombie: 38, lodSlow: 70 },      // lod*: [m] od tej odległości uproszczony model; lodSlow: dalej animacja ok. 15 razy na sekundę      // maxWolves: ile wrogów (wilki + zombie) naraz

    _scene: null, _player: null, _wolves: new Map(), _arrows: [],
    hp: 100, maxHp: 100, _hurtT: -99, _t: 0, _shown: false,

    init(scene, player) {
        this._scene = scene; this._player = player;
        this._mat = {
            fur: new THREE.MeshLambertMaterial({ color: 0x6f6a62 }),
            dark: new THREE.MeshLambertMaterial({ color: 0x3b3833 }),
            light: new THREE.MeshLambertMaterial({ color: 0xa7a196 }),
            eye: new THREE.MeshBasicMaterial({ color: 0xffc34a })
        };
        this._geo = { box: new THREE.BoxGeometry(1, 1, 1), cone: new THREE.ConeGeometry(0.5, 1, 4) };
        if (typeof document !== 'undefined') this._buildHud();
    },

    // ---------- model wilka z prostych brył (układ: przód = +Z, Y w górę, wysokość w kłębie ok. 0.75 m) ----------
    _part(parent, geo, mat, sx, sy, sz, x, y, z) {
        const m = new THREE.Mesh(geo, mat);
        m.scale.set(sx, sy, sz); m.position.set(x, y, z);
        parent.add(m); return m;
    },
    // Wilk z Meshy (wolf_model.js, kości + animacje idle / chód / bieg / gryzienie); gdy brak SkinnedMesh (np. testy z atrapą THREE) - prosty model z brył
    _makeWolf() {
        if (typeof WolfModel !== 'undefined' && THREE.SkinnedMesh) {
            const rig = WolfModel.create();
            rig.root.userData = { rig };
            return rig.root;
        }
        return this._makeWolfBasic();
    },
    // Zombie (pole type 'z' z serwera) modelem z zombie_model.js (bez fryzury); gdy brak SkinnedMesh (testy z atrapą THREE) - prosty model z brył
    _makeZombie(id) {
        if (typeof ZombieModel !== 'undefined' && typeof Player !== 'undefined' && Player.config && THREE.SkinnedMesh) {
            let h = 7; for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0;
            const z = ZombieModel.create(Math.abs(h) + 1);
            z.root.userData = { rig: z, zombie: true };
            return z.root;
        }
        const g = this._makeWolfBasic(); g.userData.zombie = true; return g;
    },
    _makeWolfBasic() {
        const g = new THREE.Group(), body = new THREE.Group(), M = this._mat, B = this._geo.box;
        g.add(body);
        this._part(body, B, M.fur, 0.42, 0.40, 0.95, 0, 0.62, 0);            // tułów
        this._part(body, B, M.light, 0.30, 0.18, 0.55, 0, 0.48, 0.1);        // jaśniejszy brzuch
        const head = new THREE.Group(); head.position.set(0, 0.74, 0.55); body.add(head);
        this._part(head, B, M.fur, 0.30, 0.28, 0.32, 0, 0, 0.05);           // głowa
        this._part(head, B, M.dark, 0.16, 0.14, 0.28, 0, -0.04, 0.28);      // pysk
        this._part(head, this._geo.cone, M.dark, 0.10, 0.16, 0.10, -0.1, 0.2, 0);   // uszy
        this._part(head, this._geo.cone, M.dark, 0.10, 0.16, 0.10, 0.1, 0.2, 0);
        this._part(head, B, M.eye, 0.05, 0.04, 0.02, -0.08, 0.05, 0.215);   // oczy
        this._part(head, B, M.eye, 0.05, 0.04, 0.02, 0.08, 0.05, 0.215);
        const tail = new THREE.Group(); tail.position.set(0, 0.7, -0.5); tail.rotation.x = -0.9; body.add(tail);
        this._part(tail, B, M.dark, 0.12, 0.12, 0.5, 0, 0, -0.22);
        const legs = [];
        for (const [x, z] of [[-0.14, 0.38], [0.14, 0.38], [-0.14, -0.38], [0.14, -0.38]]) {
            const l = new THREE.Group(); l.position.set(x, 0.46, z); body.add(l);
            this._part(l, B, M.dark, 0.11, 0.46, 0.11, 0, -0.23, 0);
            legs.push(l);
        }
        g.userData = { body, head, tail, legs, phase: Math.random() * 6 };
        return g;
    },
    _makeBar() {
        const c = document.createElement('canvas'); c.width = 64; c.height = 8;
        const tex = new THREE.CanvasTexture(c);
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
        sp.scale.set(0.9, 0.11, 1); sp.position.y = 1.25; sp.renderOrder = 10;
        sp.userData = { c, tex, last: -1 };
        return sp;
    },
    _drawBar(sp, hp, mx) {
        const u = sp.userData; if (u.last === hp) return; u.last = hp;
        const x = u.c.getContext('2d'); x.clearRect(0, 0, 64, 8);
        x.fillStyle = '#1b1b1b'; x.fillRect(0, 0, 64, 8);
        x.fillStyle = '#d9412f'; x.fillRect(1, 1, Math.max(0, 62 * hp / mx), 6);
        u.tex.needsUpdate = true;
    },

    // ---------- dane z serwera ----------
    apply(list) {
        if (!this._scene || !Array.isArray(list)) return;
        const seen = new Set(), nowS = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
        for (const e of list.slice(0, this.config.maxWolves)) {
            if (!e || typeof e.id !== 'string' || !Number.isFinite(e.lat) || !Number.isFinite(e.lon)) continue;
            seen.add(e.id);
            const m = geoService.latlonToM(e.lat, e.lon);
            let w = this._wolves.get(e.id);
            if (!w) {
                const isZ = e.type === 'z';
                const group = isZ ? this._makeZombie(e.id) : this._makeWolf(), bar = this._makeBar();
                if (isZ) { bar.position.y = this.config.zombieBarY; if (group.userData.rig && e.st === 0) group.userData.rig.rise(); }       // zombie wstaje z grobu, gdy pojawia się spokojny
                group.add(bar); group.position.set(m.x, 0, m.z); group.rotation.y = e.rot || 0;
                this._scene.add(group);
                w = { id: e.id, group, bar, type: isZ ? 'z' : 'w', tx: m.x, tz: m.z, rot: e.rot || 0, hp: e.hp, mx: e.mx || (isZ ? 30 : 20), st: e.st || 0, flash: 0, moveV: 0, y: null, px: m.x, pz: m.z, vx: 0, vz: 0, ts: nowS, age: 0 };
                this._wolves.set(e.id, w);
            }
            if (e.hp < w.hp) w.flash = this.config.hurtFlash;
            // prędkość z dwóch ostatnich pakietów (serwer wysyła 5 razy na sekundę): między pakietami wróg jedzie dalej z tą prędkością,
            // dzięki temu ruch jest ciągły, a nie "skokami co 0,2 s"
            const dtS = nowS - w.ts;
            if (dtS > 0.05 && dtS < 1) {
                const dn = dtS > 0.12 && dtS < 0.32 ? 0.2 : dtS,          // serwer wysyła co 0,2 s: drgania sieci nie psują prędkości
                    vx = (m.x - w.px) / dn, vz = (m.z - w.pz) / dn, sp = Math.hypot(vx, vz), cap = sp > 12 ? 12 / sp : 1;
                w.vx = w.vx * 0.3 + vx * cap * 0.7; w.vz = w.vz * 0.3 + vz * cap * 0.7;
            } else if (dtS >= 1) { w.vx = 0; w.vz = 0; }
            w.px = m.x; w.pz = m.z; w.ts = nowS; w.age = 0;
            w.tx = m.x; w.tz = m.z; w.rot = Number.isFinite(e.rot) ? e.rot : w.rot; w.hp = e.hp; w.mx = e.mx || w.mx; w.st = e.st || 0;
            this._drawBar(w.bar, w.hp, w.mx);
        }
        for (const id of Array.from(this._wolves.keys())) if (!seen.has(id)) this._remove(id);
    },

    _remove(id) {
        const w = this._wolves.get(id); if (!w) return;
        this._scene.remove(w.group);
        const u = w.bar.userData; if (u.tex) u.tex.dispose(); w.bar.material.dispose();
        if (w.type === 'z' && w.group.userData && w.group.userData.rig && w.group.userData.rig.dispose) { try { w.group.userData.rig.dispose(); } catch (err) { } }
        this._wolves.delete(id);
    },
    clear() { for (const id of Array.from(this._wolves.keys())) this._remove(id); },

    // Najbliższy wilk w zasięgu (do obrotu gracza w stronę celu): { x, z, r, kind:'wolf' } albo null
    // rot + cone (opcjonalnie): tylko wilki w stożku przed graczem (łuk)
    targetNear(pos, range, rot, cone) {
        let best = null, bd = range;
        for (const w of this._wolves.values()) {
            const dx = w.group.position.x - pos.x, dz = w.group.position.z - pos.z, d = Math.hypot(dx, dz);
            if (cone && d > 0.5) {
                const ang = Math.acos(Math.max(-1, Math.min(1, (dx * Math.sin(rot) + dz * Math.cos(rot)) / d)));
                if (ang > cone) continue;
            }
            if (d < bd) { bd = d; best = { x: w.group.position.x, z: w.group.position.z, r: 0, kind: 'wolf' }; }
        }
        return best;
    },

    // Strzała z łuku (tylko wygląd - trafienie liczy serwer): leci przed siebie ok. 15 m
    spawnArrow(pos, rot, range) {
        if (!this._scene) return;
        const m = new THREE.Mesh(this._geo.box, this._mat.light);
        m.scale.set(0.03, 0.03, 0.6);
        m.position.set(pos.x, pos.y + 1.1, pos.z);
        m.rotation.y = rot;
        this._scene.add(m);
        this._arrows.push({ m, vx: Math.sin(rot) * 45, vz: Math.cos(rot) * 45, left: (range || 15) / 45 });
    },

    // ---------- życie gracza ----------
    setHp(h) {
        if (!h || !Number.isFinite(h.hp)) return;
        if (h.hurt || h.hp < this.hp) { this._hurtT = this._t; this._flash(); }
        if (Number.isFinite(h.mx)) this.maxHp = h.mx;
        this.hp = h.hp; this._drawHud();
    },
    onDeath() {
        this._hurtT = this._t;
        if (this._death) { this._death.style.opacity = '1'; setTimeout(() => { if (this._death) this._death.style.opacity = '0'; }, 2600); }
        if (typeof Inventory !== 'undefined') Inventory.toast('Zostałeś pokonany - wracasz na miejsce startu');
    },
    onLoot(l) {
        if (!l || typeof Inventory === 'undefined') return;
        if (l.drops && l.drops.length) Inventory.toast('Zdobyto: ' + l.drops.map(d => (Inventory.items[d.id] ? Inventory.items[d.id].name : d.id)).join(', '));
        else if (l.full) Inventory.toast('Plecak pełny - łup przepadł');
    },

    _buildHud() {
        const st = document.createElement('style');
        st.textContent = '#hurt-flash{position:fixed;inset:0;background:radial-gradient(transparent 45%,rgba(200,20,10,.55));opacity:0;transition:opacity .35s;pointer-events:none;z-index:29}' +
            '#death-screen{position:fixed;inset:0;background:rgba(120,0,0,.6);opacity:0;transition:opacity .5s;pointer-events:none;z-index:60;display:flex;align-items:center;justify-content:center;color:#fff;font:bold 24px sans-serif;text-align:center;padding:20px}';
        document.head.appendChild(st);
        const mk = (id, parent) => { const d = document.createElement('div'); d.id = id; (parent || document.body).appendChild(d); return d; };
        this._hf = mk('hurt-flash'); this._death = mk('death-screen'); this._death.textContent = 'Zostałeś pokonany';
    },
    _flash() { if (this._hf) { this._hf.style.opacity = '1'; setTimeout(() => { if (this._hf) this._hf.style.opacity = '0'; }, 220); } },
    _drawHud() { if (typeof Hud !== 'undefined') Hud.setHp(this.hp, this.maxHp); },      // pasek życia jest w karcie gracza (hud.js)

    // ---------- co klatkę ----------
    update(delta, getHeight, playerPos) {
        this._t += delta;
        for (let i = this._arrows.length - 1; i >= 0; i--) {
            const a = this._arrows[i];
            a.m.position.x += a.vx * delta; a.m.position.z += a.vz * delta; a.left -= delta;
            if (a.left <= 0) { this._scene.remove(a.m); this._arrows.splice(i, 1); }
        }
        const k = Math.min(1, delta * this.config.interp), kf = Math.min(1, delta * this.config.follow);
        for (const w of this._wolves.values()) {
            const g = w.group, u = g.userData;
            // cel = ostatni pakiet przesunięty o prędkość * czas od pakietu (krótko, żeby nie odjechać, gdy pakiety nie dochodzą)
            w.age += delta;
            const ex = Math.min(w.age, this.config.extrapolate), ptx = w.px + w.vx * ex, ptz = w.pz + w.vz * ex;
            const ox = g.position.x, oz = g.position.z, dx = ptx - ox, dz = ptz - oz;
            if (Math.hypot(dx, dz) > 20) { g.position.x = ptx; g.position.z = ptz; w.vx = 0; w.vz = 0; } else { g.position.x += dx * kf; g.position.z += dz * kf; }
            // lekka kolizja kosmetyczna z drzewami/krzakami (serwer nie zna mapy)
            if (typeof Plants !== 'undefined' && Plants.resolveCollision) { try { Plants.resolveCollision(g.position, 0.3); } catch (e) {} }
            if (typeof Buildings !== 'undefined' && Buildings.resolveCollision) { try { Buildings.resolveCollision(g.position, 0.5); } catch (e) {} }
            const h = getHeight ? getHeight(g.position.x, g.position.z) : 0;
            g.position.y = w.y === null ? h : g.position.y + (h - g.position.y) * Math.min(1, delta * 12); w.y = g.position.y;
            let dr = w.rot - g.rotation.y; dr = Math.atan2(Math.sin(dr), Math.cos(dr)); g.rotation.y += dr * k;
            // prędkość animacji nóg z faktycznego ruchu na ekranie (wygładzona), a nie z odległości do ostatniego pakietu (która pulsowała)
            const inst = delta > 0 ? Math.hypot(g.position.x - ox, g.position.z - oz) / delta : 0;
            w.moveV += (Math.min(8, inst) - w.moveV) * Math.min(1, delta * 8);
            const speed = w.moveV < 0.15 ? 0 : Math.min(6, w.moveV);
            if (u.rig) {
                // poziom szczegółowości wg odległości od gracza (z histerezą 3 m): daleko uproszczona siatka wilka / zombie bez ozdób
                const C = this.config, dist = playerPos ? Math.hypot(g.position.x - playerPos.x, g.position.z - playerPos.z) : 0, lodAt = w.type === 'z' ? C.lodZombie : C.lodWolf;
                const far = w.far ? dist > lodAt - 3 : dist > lodAt + 3;
                if (far !== w.far) { w.far = far; if (u.rig.setLod) u.rig.setLod(far ? 1 : 0); }
                // bardzo daleko animujemy rzadziej (z nazbieranym czasem), co oszczędza procesor
                w.acc = (w.acc || 0) + delta;
                if (dist <= C.lodSlow || w.acc >= 0.066) { u.rig.update(w.acc, speed, w.st, w.type === 'z' ? getHeight : undefined); w.acc = 0; }
            }
            if (u.rig) { if (w.flash > 0) { w.flash -= delta; const f = 1 + Math.max(0, w.flash) * 0.35; g.scale.set(f, f, f); } else if (g.scale.x !== 1) g.scale.set(1, 1, 1); w.bar.visible = w.hp < w.mx; continue; }
            u.phase += delta * (4 + speed * 2.2);
            const sw = Math.min(1, speed / 3) * 0.7;
            u.legs[0].rotation.x = Math.sin(u.phase) * sw; u.legs[3].rotation.x = Math.sin(u.phase) * sw;
            u.legs[1].rotation.x = -Math.sin(u.phase) * sw; u.legs[2].rotation.x = -Math.sin(u.phase) * sw;
            u.body.position.y = Math.abs(Math.sin(u.phase)) * 0.03 * Math.min(1, speed / 3);
            u.tail.rotation.z = Math.sin(u.phase * 0.7) * 0.25;
            u.head.rotation.x = w.st === 2 ? 0.45 + Math.sin(this._t * 18) * 0.15 : (w.st === 0 ? 0.25 : 0);   // atak: głowa w dół, spokój: nisko
            if (w.flash > 0) { w.flash -= delta; const s = 1 + Math.max(0, w.flash) * 0.35; g.scale.set(s, s, s); } else if (g.scale.x !== 1) g.scale.set(1, 1, 1);
            w.bar.visible = w.hp < w.mx;
        }
    }
};
if (typeof module !== 'undefined') module.exports = Enemies;
