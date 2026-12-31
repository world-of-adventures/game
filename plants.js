// =====================================================================
//  PLANTS - roślinność: kępy trawy i drzewa.
//  Wszystko o roślinach jest tutaj: gdzie rosną (generowanie) i jak wyglądają (materiały, geometria).
//
//  Plik ładowany w DWÓCH miejscach:
//   - terrain_worker.js (importScripts)  -> używa tylko Plants.generate()
//   - index.html (główny wątek)          -> używa Plants.init(), build(), update()
//  Dlatego część "generowanie" NIE WOLNO używać THREE (worker go nie ma),
//  a obiekty THREE powstają dopiero w init().
//
//  Kontrakt danych (generate -> build), Float32Array:
//    drzewa (5 liczb):  [x, y, z, obrót, skala]            (x,z względem rogu chunka, y = wysokość terenu)
//    trawa  (8 liczb):  [x, y, z, obrót, skala, r, g, b]   (r,g,b = kolor terenu pod kępą, z BIOMES)
//    krzaki (6 liczb):  [x, y, z, obrót, skala, typ (0 = niski, 1 = wysoki)]
//    kwiaty (6 liczb):  [x, y, z, obrót, skala, numer koloru z config.flowerColors]
// =====================================================================
const Plants = {

    config: {
        grassPerChunk: 260,     // ile prób posadzenia kępy trawy na chunk (biom decyduje, ile przejdzie)
        grassBlades: 8,         // źdźbeł w jednej kępie (koszt: 3 trójkąty na źdźbło)
        grassBladeWidth: [0.04, 0.07], // [m] szerokość źdźbła przy nasadzie (szersze = kępa lepiej widoczna z daleka)
        grassHeight: 0.30,      // [m] wysokość najwyższego źdźbła przy skali 1 (skala kępy 0.6-1.0)
        grassFadeStart: 14,     // [m] od tej odległości od gracza trawa zaczyna się zmniejszać...
        grassFadeEnd: 26,       // [m] ...a tu znika całkiem (chunki dalej niż to + pół przekątnej nie są rysowane)
        grassBendRadius: 1.3,   // [m] promień, w którym gracz rozchyla i kładzie trawę
        flowerSpots: 60,        // ile prób posadzenia kępy kwiatów na chunk (biom: pole `flower` w biomes.js)
        flowerCluster: [2, 5],  // ile kwiatów w kępie (min, max)
        flowerHeight: 0.24,     // [m] wysokość łodygi przy skali 1 (skala 0.75-1.25)
        flowerFadeStart: 10,    // [m] kwiaty zmniejszają się od tej odległości od gracza...
        flowerFadeEnd: 20,      // [m] ...i znikają tutaj
        flowerColors: [         // paleta kwiatów [r,g,b]; kępa ma zwykle jeden kolor, czasem wpada inny
            [0.96, 0.96, 0.90],  // biały
            [0.98, 0.82, 0.20],  // żółty
            [0.66, 0.42, 0.88],  // fiolet
            [0.96, 0.50, 0.70],  // róż
            [0.38, 0.58, 0.96],  // niebieski
            [0.97, 0.52, 0.18]   // pomarańcz
        ],
        bushCell: 4,            // [m] siatka sadzenia krzaków (jedna próba na komórkę; szansa: pole `bush` w biomes.js)
        bushTallShare: 0.4,     // jaka część krzaków to wysokie (reszta: niskie)
        bushTallHeight: 1.8,    // [m] wysokie: wzrostu człowieka (skala 0.9-1.15)
        harvest: {              // co daje uderzenie kamieniem; capacity = ile razy można zebrać, regrowMin = odrost [min]
            tree: { capacity: 4, regrowMin: 15, drops: [{ id: 'stick', chance: 0.7 }] },
            bush: { capacity: 5, regrowMin: 15, drops: [{ id: 'fibre', chance: 0.8 }, { id: 'stick', chance: 0.25 }] }
        },
        bushCollide: 0.45,      // promień kolizji krzaka = ten ułamek promienia korony
        treeCollide: 0.3,       // [m] promień kolizji pnia (x skala drzewa)
        playerRadius: 0.28,     // [m] promień gracza przy kolizjach
        bushLowHeight: 0.95,    // [m] niskie: do brzucha
        bushStemShare: 0.33,    // jaka dolna część wysokości to widoczne łodygi (powyżej: korona z liści)
        bushRange: 36,          // [m] krzaki dalej od gracza niż to (+ pół przekątnej chunka) nie są rysowane
        bushBuildingMargin: 2.0,
        bushTreeDistance: 1.4,  // [m] minimalny odstęp krzaka od drzewa
        grassTrail: 1.6,        // [s] jak długo trawa wstaje po przejściu gracza
        treeCell: 4,            // [m] siatka sadzenia drzew (jedna próba na komórkę)
        grassMaxSlope: 0.7,     // nachylenie (rise/run), powyżej którego nie ma trawy (~35°)
        treeMaxSlope: 1.0,      // j.w. dla drzew (~45°)
        grassBuildingMargin: 1.0,
        treeBuildingMargin: 2.0
    },

    // =================================================================
    //  CZĘŚĆ 1: GENEROWANIE (worker, bez THREE)
    //
    //  ctx - pytania o teren, które podaje worker:
    //    cx, cz, ox, oz, size       położenie chunka (ox,oz = róg w metrach, size = bok)
    //    groundAt(gx,gz)            biom w punkcie (wpis z BIOMES: grass, tree, ...)
    //    isWaterAt(gx,gz)           czy punkt jest w wodzie
    //    roadBlendAt(gx,gz)         0..1, jak bardzo punkt jest drogą
    //    blockedByBuilding(gx,gz,m) czy budynek (z marginesem m) zajmuje punkt
    //    slopeAt(gx,gz)             nachylenie terenu (rise/run)
    //    heightAt(gx,gz)            wysokość terenu
    //  Zwraca { foliage: Float32Array, trees: Float32Array }
    // =================================================================
    generate(ctx) {
        const trees = this._generateTrees(ctx);
        return {
            foliage: this._generateGrass(ctx),
            trees,
            flowers: this._generateFlowers(ctx),
            bushes: this._generateBushes(ctx, trees)
        };
    },

    // Deterministyczny generator liczb losowych (ten sam chunk zawsze wygląda tak samo)
    rng(seed) {
        let a = seed >>> 0;
        return function () {
            a |= 0; a = a + 0x6D2B79F5 | 0;
            let t = Math.imul(a ^ a >>> 15, 1 | a);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    },

    // Trawa: losowe punkty w chunku, gęstość zależy od biomu
    _generateGrass(ctx) {
        const { cx, cz, ox, oz, size: C } = ctx;
        const cfg = this.config;
        const rng = this.rng((Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) >>> 0);
        const out = [];
        for (let n = 0; n < cfg.grassPerChunk; n++) {
            const tx = 1.0 + rng() * (C - 2);
            const tz = 1.0 + rng() * (C - 2);
            const rotY = rng() * Math.PI * 2;
            const scale = 0.6 + rng() * 0.4;
            const keep = rng();
            const gx = ox + tx, gz = oz + tz;

            if (ctx.roadBlendAt(gx, gz) > 0.02) continue;
            if (ctx.isWaterAt(gx, gz)) continue;
            const biome = ctx.groundAt(gx, gz);
            if (keep > biome.grass) continue;
            if (ctx.blockedByBuilding(gx, gz, cfg.grassBuildingMargin)) continue;
            if (ctx.slopeAt(gx, gz) > cfg.grassMaxSlope) continue;

            const col = biome.col || [0.33, 0.47, 0.16];
            out.push(tx, ctx.heightAt(gx, gz), tz, rotY, scale, col[0], col[1], col[2]);
        }
        return new Float32Array(out);
    },

    // Krzaki: siatka co bushCell metrów z jitterem; szansa zależy od biomu (BIOMES[..].bush), typ losowany
    _generateBushes(ctx, trees) {
        const { cx, cz, ox, oz, size: C } = ctx;
        const cfg = this.config;
        const rng = this.rng(((Math.imul(cx, 1274126177) ^ Math.imul(cz, 2654435761)) + 4242) >>> 0);
        const out = [];
        const cells = Math.max(1, Math.floor(C / cfg.bushCell));
        const cellSize = C / cells;
        const td2 = cfg.bushTreeDistance * cfg.bushTreeDistance;
        for (let iz = 0; iz < cells; iz++) {
            for (let ix = 0; ix < cells; ix++) {
                const jx = rng(), jz = rng(), pr = rng(), rot = rng(), sc = rng(), ty = rng();
                const tx = (ix + 0.15 + jx * 0.7) * cellSize;
                const tz = (iz + 0.15 + jz * 0.7) * cellSize;
                const gx = ox + tx, gz = oz + tz;

                if (pr > (ctx.groundAt(gx, gz).bush || 0)) continue;
                if (ctx.roadBlendAt(gx, gz) > 0.0) continue;
                if (ctx.isWaterAt(gx, gz)) continue;
                if (ctx.blockedByBuilding(gx, gz, cfg.bushBuildingMargin)) continue;
                if (ctx.slopeAt(gx, gz) > cfg.treeMaxSlope) continue;
                let nearTree = false;
                for (let i = 0; i < trees.length; i += 6) {
                    const dx = trees[i] - tx, dz = trees[i + 2] - tz;
                    if (dx * dx + dz * dz < td2) { nearTree = true; break; }
                }
                if (nearTree) continue;

                out.push(tx, ctx.heightAt(gx, gz), tz, rot * Math.PI * 2, 0.9 + sc * 0.25, ty < cfg.bushTallShare ? 1 : 0);
            }
        }
        return new Float32Array(out);
    },

    // Kwiaty: kępy 2-5 kwiatów w jednym kolorze, tylko tam, gdzie biom na to pozwala (BIOMES[..].flower)
    _generateFlowers(ctx) {
        const { cx, cz, ox, oz, size: C } = ctx;
        const cfg = this.config;
        const rng = this.rng(((Math.imul(cx, 668265263) ^ Math.imul(cz, 374761393)) + 777) >>> 0);
        const nCol = cfg.flowerColors.length;
        const out = [];
        for (let n = 0; n < cfg.flowerSpots; n++) {
            const tx = 1.0 + rng() * (C - 2), tz = 1.0 + rng() * (C - 2);
            const keep = rng(), colId = Math.floor(rng() * nCol);
            const gx = ox + tx, gz = oz + tz;
            const cnt = cfg.flowerCluster[0] + Math.floor(rng() * (cfg.flowerCluster[1] - cfg.flowerCluster[0] + 1));
            if (ctx.roadBlendAt(gx, gz) > 0.02) continue;
            if (ctx.isWaterAt(gx, gz)) continue;
            if (keep > (ctx.groundAt(gx, gz).flower || 0)) continue;
            if (ctx.blockedByBuilding(gx, gz, cfg.grassBuildingMargin)) continue;
            if (ctx.slopeAt(gx, gz) > cfg.grassMaxSlope) continue;
            for (let i = 0; i < cnt; i++) {
                const fx = tx + (rng() * 2 - 1) * 0.35, fz = tz + (rng() * 2 - 1) * 0.35;
                const c = rng() < 0.15 ? Math.floor(rng() * nCol) : colId;
                out.push(fx, ctx.heightAt(ox + fx, oz + fz), fz, rng() * Math.PI * 2, 0.75 + rng() * 0.5, c);
            }
        }
        return new Float32Array(out);
    },

    // Drzewa: siatka co treeCell metrów z jitterem; szansa zależy od biomu
    _generateTrees(ctx) {
        const { cx, cz, ox, oz, size: C } = ctx;
        const cfg = this.config;
        const rng = this.rng(((Math.imul(cx, 83492791) ^ Math.imul(cz, 297121507)) + 12345) >>> 0);
        const out = [];
        const cells = Math.max(1, Math.floor(C / cfg.treeCell));
        const cellSize = C / cells;
        for (let iz = 0; iz < cells; iz++) {
            for (let ix = 0; ix < cells; ix++) {
                const jx = rng(), jz = rng(), pr = rng(), rot = rng(), sc = rng(), spr = rng();
                const tx = (ix + 0.1 + jx * 0.8) * cellSize;
                const tz = (iz + 0.1 + jz * 0.8) * cellSize;
                const gx = ox + tx, gz = oz + tz;

                const biome = ctx.groundAt(gx, gz);
                if (pr > biome.tree) continue;
                if (ctx.roadBlendAt(gx, gz) > 0.0) continue;
                if (ctx.isWaterAt(gx, gz)) continue;
                if (ctx.blockedByBuilding(gx, gz, cfg.treeBuildingMargin)) continue;
                if (ctx.slopeAt(gx, gz) > cfg.treeMaxSlope) continue;

                out.push(tx, ctx.heightAt(gx, gz), tz, rot * Math.PI * 2, 0.9 + sc * 0.8, pickTreeSpecies(biome, spr));   // [x,y,z,obrót,skala,gatunek]
            }
        }
        return new Float32Array(out);
    },

    // =================================================================
    //  CZĘŚĆ 2: WYGLĄD (główny wątek, THREE)
    // =================================================================

    // Tworzy współdzielone materiały i geometrie. Wywołać raz, po załadowaniu THREE.
    init() {
        this.treeGeometries = TreeModels.buildAll();      // trees.js: po jednej geometrii na gatunek (kolejność jak TREE_SPECIES)
        this.treeMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
        // krzaki: namalowane (generowane kodem na canvasie) tekstury kory i liści; grupa 0 = łodygi, grupa 1 = korona
        this.bushMaterials = [
            new THREE.MeshStandardMaterial({ map: this._paintBarkTexture(128), vertexColors: true, roughness: 0.95 }),
            new THREE.MeshStandardMaterial({ map: this._paintLeafTexture(128), vertexColors: true, roughness: 0.9 })
        ];
        this.bushGeometries = [
            this._buildBushGeometry(this.config.bushLowHeight, false),    // typ 0: niski
            this._buildBushGeometry(this.config.bushTallHeight, true)     // typ 1: wysoki
        ];

        this.grassBaseGeometry = this._buildGrassBladeGeometry();
        this._grassMeshes = [];
        this._obsGroups = [];      // grupy chunków z przeszkodami (kolizje, zbieranie)
        this._shakes = [];         // aktywne drgania roślin po uderzeniu
        this.harvest = new Map();  // klucz przeszkody -> {left, regrowAt} (przeżywa przeładowanie chunka)
        this._trail = [];            // ostatnie pozycje gracza: { x, z, t }
        this._trailTimer = 0;
        const TRAIL_N = 6;
        // odepchnięcie i przyklepanie rośliny wokół punktu c (xz) z siłą str (0..1); wspólne dla trawy i kwiatów
        const BEND_GLSL = `
                void bendFrom(vec2 c, float str, vec2 root, float h, inout vec3 p) {
                    vec2 d = root - c;
                    float dist = length(d);
                    float f = (1.0 - smoothstep(uBend * 0.3, uBend, dist)) * str;
                    vec2 dir = d / max(dist, 0.001);
                    float w = aT * aT;
                    p.xz += dir * f * w * h * 1.4;
                    p.y  -= f * w * h * 0.55;
                }`;
        const cfg = this.config;
        // Plamy koloru i fale wiatru muszą być takie same jak na terenie (ground.js), żeby kępy wtapiały się w podłoże.
        // Jeśli ground.js nie jest załadowany, trawa dostaje neutralną teksturę (brak plam).
        const G = (typeof Ground !== 'undefined' && Ground.uniforms) ? Ground.uniforms : null;
        const neutral = new THREE.DataTexture(new Uint8Array([128, 128, 128, 128]), 1, 1, THREE.RGBAFormat);
        neutral.needsUpdate = true;
        this.grassMaterial = new THREE.ShaderMaterial({
            uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
                uPatchTex:   G ? G.uDetail :     { value: neutral },
                uPatchScale: G ? G.uPatchScale : { value: 41 },
                uPatchAmp:   G ? G.uPatchAmp :   { value: 0 },
                uWaveAmp:    G ? G.uWaveAmp :    { value: 0 },
                uTime: { value: 0 },
                uPlayer: { value: new THREE.Vector3(1e6, 0, 1e6) },
                uTrail: { value: Array.from({ length: TRAIL_N }, () => new THREE.Vector3(1e6, 1e6, 0)) },   // x, z, siła
                uBend: { value: cfg.grassBendRadius },
                uFade: { value: new THREE.Vector2(cfg.grassFadeStart, cfg.grassFadeEnd) }
            }]),
            fog: true,
            side: THREE.DoubleSide,
            vertexShader: `
                uniform float uTime;
                uniform vec3 uPlayer;
                uniform vec3 uTrail[${TRAIL_N}];
                uniform float uBend;
                uniform vec2 uFade;
                attribute vec3 instanceOffset;
                attribute vec2 instanceScaleRot;
                attribute float aT;          // 0 u nasady źdźbła, 1 na czubku
                attribute vec3 aGroundCol;   // kolor terenu pod kępą (biom)
                varying float vT;
                varying float vTone;
                varying vec3 vGroundCol;
                varying vec2 vBase;
                varying float vWave;
                #include <fog_pars_vertex>

                ${BEND_GLSL}

                void main() {
                    float c = cos(instanceScaleRot.y);
                    float s = sin(instanceScaleRot.y);
                    vec3 loc = position * instanceScaleRot.x;
                    loc.xz = mat2(c, -s, s, c) * loc.xz;

                    vec3 base = (modelMatrix * vec4(instanceOffset, 1.0)).xyz;   // nasada kępy w świecie
                    vec3 p = base + loc;
                    float h = instanceScaleRot.x * ${cfg.grassHeight.toFixed(3)};

                    // odległość od gracza: kępy na skraju zasięgu zmniejszają się do zera
                    float dp = distance(base.xz, uPlayer.xz);
                    float fade = 1.0 - smoothstep(uFade.x, uFade.y, dp);
                    p = base + (p - base) * vec3(1.0, fade, 1.0);

                    // wiatr: dwie fale zależne od miejsca w świecie (kępy kołyszą się falami, nie razem)
                    float wv = sin(uTime * 1.8 + base.x * 0.35 + base.z * 0.22) * 0.6
                             + sin(uTime * 2.9 + base.x * 0.9 - base.z * 0.7) * 0.4;
                    vBase = base.xz;
                    vWave = wv;
                    vGroundCol = aGroundCol;
                    float w2 = aT * aT;
                    p.x += wv * 0.07 * w2 * h * 3.0;
                    p.z += wv * 0.035 * w2 * h * 3.0;

                    // gracz i jego ślad (trawa wstaje z opóźnieniem)
                    vec2 root = base.xz;
                    bendFrom(uPlayer.xz, 1.0, root, h, p);
                    for (int i = 0; i < ${TRAIL_N}; i++) bendFrom(uTrail[i].xy, uTrail[i].z, root, h, p);

                    vT = aT;
                    vTone = fract(sin(dot(instanceOffset.xz, vec2(12.9898, 78.233))) * 43758.5453);
                    vec4 mvPosition = viewMatrix * vec4(p, 1.0);
                    gl_Position = projectionMatrix * mvPosition;
                    #include <fog_vertex>
                }
            `,
            fragmentShader: `
                uniform sampler2D uPatchTex;
                uniform float uPatchScale;
                uniform float uPatchAmp;
                uniform float uWaveAmp;
                varying float vT;
                varying float vTone;
                varying vec3 vGroundCol;
                varying vec2 vBase;
                varying float vWave;
                #include <fog_pars_fragment>
                void main() {
                    // od koloru terenu pod kępą: ciemna nasada -> jasny czubek
                    vec3 dark = vGroundCol * 0.62;
                    vec3 light = vGroundCol * 1.30 + vec3(0.03, 0.05, 0.0);
                    vec3 col = mix(dark, light, smoothstep(0.0, 1.0, vT)) * (0.92 + 0.16 * vTone);

                    // te same duże plamy koloru co na terenie (ground.js)
                    float P = (texture2D(uPatchTex, vBase / uPatchScale + vec2(0.3, 0.7)).r - 0.5) * 2.0 * uPatchAmp;
                    col = col * (1.0 + P) + vec3(0.07, 0.035, -0.035) * P;
                    col *= 1.0 + uWaveAmp * vWave;           // fala wiatru: rozjaśnienie i przyciemnienie
                    gl_FragColor = vec4(col, 1.0);
                    #include <fog_fragment>
                }
            `
        });

        // --- kwiaty: ten sam wiatr, uginanie i ślad co trawa (wspólne uniformy), własna geometria i kolory ---
        const gu = this.grassMaterial.uniforms;
        this.flowerGeometry = this._buildFlowerGeometry();
        this.flowerMaterial = new THREE.ShaderMaterial({
            uniforms: Object.assign(THREE.UniformsUtils.merge([THREE.UniformsLib.fog]), {
                uTime: gu.uTime, uPlayer: gu.uPlayer, uTrail: gu.uTrail, uBend: gu.uBend,
                uFade: { value: new THREE.Vector2(cfg.flowerFadeStart, cfg.flowerFadeEnd) }
            }),
            fog: true,
            side: THREE.DoubleSide,
            vertexShader: `
                uniform float uTime;
                uniform vec3 uPlayer;
                uniform vec3 uTrail[${TRAIL_N}];
                uniform float uBend;
                uniform vec2 uFade;
                attribute vec3 instanceOffset;
                attribute vec2 instanceScaleRot;
                attribute vec3 aFlowerCol;
                attribute float aT;          // 0 u nasady łodygi, 1 na kwiecie
                attribute float aPart;       // 0 łodyga, 1 płatki, 2 środek
                varying float vT;
                varying float vPart;
                varying vec3 vFlowerCol;
                #include <fog_pars_vertex>
                ${BEND_GLSL}
                void main() {
                    float c = cos(instanceScaleRot.y);
                    float s = sin(instanceScaleRot.y);
                    vec3 loc = position * instanceScaleRot.x;
                    loc.xz = mat2(c, -s, s, c) * loc.xz;
                    vec3 base = (modelMatrix * vec4(instanceOffset, 1.0)).xyz;
                    vec3 p = base + loc;
                    float h = instanceScaleRot.x * ${cfg.flowerHeight.toFixed(3)};

                    float dp = distance(base.xz, uPlayer.xz);
                    float fade = 1.0 - smoothstep(uFade.x, uFade.y, dp);
                    p = base + (p - base) * fade;                       // kwiaty znikają, zmniejszając się w całości

                    float wv = sin(uTime * 1.8 + base.x * 0.35 + base.z * 0.22) * 0.6
                             + sin(uTime * 2.9 + base.x * 0.9 - base.z * 0.7) * 0.4;
                    float w2 = aT * aT;
                    p.x += wv * 0.07 * w2 * h * 3.0;
                    p.z += wv * 0.035 * w2 * h * 3.0;

                    vec2 root = base.xz;
                    bendFrom(uPlayer.xz, 1.0, root, h, p);
                    for (int i = 0; i < ${TRAIL_N}; i++) bendFrom(uTrail[i].xy, uTrail[i].z, root, h, p);

                    vT = aT; vPart = aPart; vFlowerCol = aFlowerCol;
                    vec4 mvPosition = viewMatrix * vec4(p, 1.0);
                    gl_Position = projectionMatrix * mvPosition;
                    #include <fog_vertex>
                }
            `,
            fragmentShader: `
                varying float vT;
                varying float vPart;
                varying vec3 vFlowerCol;
                #include <fog_pars_fragment>
                void main() {
                    vec3 stem = mix(vec3(0.10, 0.28, 0.07), vec3(0.28, 0.50, 0.14), vT);
                    vec3 petal = vFlowerCol;
                    vec3 centre = vec3(0.95, 0.72, 0.12);
                    vec3 col = vPart < 0.5 ? stem : (vPart < 1.5 ? petal : centre);
                    gl_FragColor = vec4(col, 1.0);
                    #include <fog_fragment>
                }
            `
        });
    },

    // Wywoływać co klatkę: wiatr, uginanie trawy pod graczem, odległość rysowania
    //  playerPos - pozycja gracza w świecie (Vector3), opcjonalna
    update(timeSeconds, playerPos) {
        const dt = this._lastT == null ? 0 : Math.min(0.1, timeSeconds - this._lastT);
        this._lastT = timeSeconds;
        this._updateShakes(dt);
        const u = this.grassMaterial.uniforms;
        u.uTime.value = timeSeconds;
        if (!playerPos) return;
        const cfg = this.config;
        u.uPlayer.value.set(playerPos.x, playerPos.y, playerPos.z);

        // ślad: co ~0.15 s i co najmniej 0.25 m dalej zapamiętujemy pozycję gracza
        const tr = this._trail, last = tr[tr.length - 1];
        if (!last || (timeSeconds - last.t > 0.15 && Math.hypot(playerPos.x - last.x, playerPos.z - last.z) > 0.25)) {
            tr.push({ x: playerPos.x, z: playerPos.z, t: timeSeconds });
            if (tr.length > u.uTrail.value.length) tr.shift();
        }
        const slots = u.uTrail.value;
        for (let i = 0; i < slots.length; i++) {
            const p = tr[tr.length - 1 - i];
            const str = p ? Math.max(0, 1 - (timeSeconds - p.t) / cfg.grassTrail) : 0;
            if (str > 0) slots[i].set(p.x, p.z, str * 0.8); else slots[i].set(1e6, 1e6, 0);
        }

        // chunki trawy poza zasięgiem nie są rysowane; usunięte chunki wypadają z listy
        const list = this._grassMeshes;
        for (let i = list.length - 1; i >= 0; i--) {
            const m = list[i];
            if (!m.parent || !m.parent.parent) { list.splice(i, 1); continue; }
            const dx = m.userData.cx - playerPos.x, dz = m.userData.cz - playerPos.z;
            m.visible = dx * dx + dz * dz < m.userData.range2;
        }
    },

    // Dodaje trawę i drzewa chunka do grupy. data = wynik generate(), chunkSize = bok chunka
    build(data, group, chunkSize) {
        this._buildGrass(data.foliage, group, chunkSize);
        this._buildFlowers(data.flowers, group, chunkSize);
        this._chunkHalf = chunkSize / 2;
        this._buildBushes(data.bushes, group);
        this._buildTrees(data.trees, group);
    },

    _buildGrass(foliage, group, chunkSize) {
        const STRIDE = 8;
        const count = foliage ? foliage.length / STRIDE : 0;
        if (count === 0) return;

        const offsets = new Float32Array(count * 3);
        const scaleRots = new Float32Array(count * 2);
        const colors = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            const s = i * STRIDE;
            colors[i * 3] = foliage[s + 5];
            colors[i * 3 + 1] = foliage[s + 6];
            colors[i * 3 + 2] = foliage[s + 7];
            offsets[i * 3] = foliage[s];
            offsets[i * 3 + 1] = foliage[s + 1];
            offsets[i * 3 + 2] = foliage[s + 2];
            scaleRots[i * 2] = foliage[s + 4];      // skala
            scaleRots[i * 2 + 1] = foliage[s + 3];  // obrót
        }
        const base = this.grassBaseGeometry;
        const inst = new THREE.InstancedBufferGeometry();
        // kopie atrybutów, żeby dispose() jednego chunka nie ruszał buforów wspólnych dla wszystkich
        inst.index = base.index.clone();
        inst.setAttribute('position', base.attributes.position.clone());
        inst.setAttribute('aT', base.attributes.aT.clone());
        inst.setAttribute('instanceOffset', new THREE.InstancedBufferAttribute(offsets, 3));
        inst.setAttribute('instanceScaleRot', new THREE.InstancedBufferAttribute(scaleRots, 2));
        inst.setAttribute('aGroundCol', new THREE.InstancedBufferAttribute(colors, 3));
        inst.instanceCount = count;
        inst.boundingSphere = new THREE.Sphere(new THREE.Vector3(chunkSize / 2, 0, chunkSize / 2), chunkSize);
        const mesh = new THREE.Mesh(inst, this.grassMaterial);
        mesh.frustumCulled = false;      // kula otaczająca ma środek na y=0, a teren leży wyżej: przy niższym kącie kamery chunk znikał. Zasięg i tak ogranicza `visible` (poniżej).
        mesh.userData.cx = group.position.x + chunkSize / 2;     // środek chunka w świecie (do odległości rysowania)
        mesh.userData.cz = group.position.z + chunkSize / 2;
        mesh.userData.range2 = Math.pow(this.config.grassFadeEnd + 12, 2);
        group.add(mesh);
        this._grassMeshes.push(mesh);
    },

    _buildFlowers(flowers, group, chunkSize) {
        const STRIDE = 6;
        const count = flowers ? flowers.length / STRIDE : 0;
        if (count === 0) return;
        const pal = this.config.flowerColors;
        const offsets = new Float32Array(count * 3), scaleRots = new Float32Array(count * 2), cols = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            const s = i * STRIDE, c = pal[flowers[s + 5] % pal.length];
            offsets.set([flowers[s], flowers[s + 1], flowers[s + 2]], i * 3);
            scaleRots.set([flowers[s + 4], flowers[s + 3]], i * 2);
            cols.set(c, i * 3);
        }
        const base = this.flowerGeometry;
        const inst = new THREE.InstancedBufferGeometry();
        inst.index = base.index.clone();
        inst.setAttribute('position', base.attributes.position.clone());
        inst.setAttribute('aT', base.attributes.aT.clone());
        inst.setAttribute('aPart', base.attributes.aPart.clone());
        inst.setAttribute('instanceOffset', new THREE.InstancedBufferAttribute(offsets, 3));
        inst.setAttribute('instanceScaleRot', new THREE.InstancedBufferAttribute(scaleRots, 2));
        inst.setAttribute('aFlowerCol', new THREE.InstancedBufferAttribute(cols, 3));
        inst.instanceCount = count;
        inst.boundingSphere = new THREE.Sphere(new THREE.Vector3(chunkSize / 2, 0, chunkSize / 2), chunkSize);
        const mesh = new THREE.Mesh(inst, this.flowerMaterial);
        mesh.frustumCulled = false;      // kula otaczająca ma środek na y=0, a teren leży wyżej: przy niższym kącie kamery chunk znikał. Zasięg i tak ogranicza `visible` (poniżej).
        mesh.userData.cx = group.position.x + chunkSize / 2;
        mesh.userData.cz = group.position.z + chunkSize / 2;
        mesh.userData.range2 = Math.pow(this.config.flowerFadeEnd + 12, 2);
        group.add(mesh);
        this._grassMeshes.push(mesh);
    },

    // ---------------------------------------------------------------
    //  Przeszkody: kolizje, zbieranie, drganie po uderzeniu
    // ---------------------------------------------------------------
    _register(group, o) {
        const list = group.userData.obstacles || (group.userData.obstacles = []);
        list.push(o);
        if (this._obsGroups.indexOf(group) < 0) this._obsGroups.push(group);
    },

    _liveGroups() {
        const g = this._obsGroups;
        for (let i = g.length - 1; i >= 0; i--) if (!g[i].parent) g.splice(i, 1);   // chunk usunięty ze sceny
        return g;
    },

    // Wypycha pozycję gracza (obiekt z x,z) poza pnie i krzaki. Zwraca true, gdy coś przesunęło.
    resolveCollision(pos, radius) {
        const pr = radius == null ? this.config.playerRadius : radius;
        let moved = false;
        const groups = this._liveGroups();
        for (let gi = 0; gi < groups.length; gi++) {
            const gp = groups[gi].position, half = this._chunkHalf || 8;
            if (Math.abs(pos.x - gp.x - half) > half + 3 || Math.abs(pos.z - gp.z - half) > half + 3) continue;
            const list = groups[gi].userData.obstacles;
            for (let i = 0; i < list.length; i++) {
                const o = list[i];
                const dx = pos.x - o.x, dz = pos.z - o.z, R = o.r + pr;
                const d2 = dx * dx + dz * dz;
                if (d2 >= R * R) continue;
                const d = Math.sqrt(d2);
                if (d < 1e-4) { pos.x += R; moved = true; continue; }
                pos.x = o.x + dx / d * R;
                pos.z = o.z + dz / d * R;
                moved = true;
            }
        }
        return moved;
    },

    // --- Tryb sieciowy: stan roślin wspólny dla wszystkich graczy (serwer decyduje, patrz multiplayer.js) ---
    remoteDead: new Map(),          // eid -> kiedy odrasta [ms]

    // Identyfikator rośliny wspólny dla wszystkich graczy: region + rodzaj + pozycja w cm od środka regionu
    eidOf(o) {
        return geoService.regionKey + '|' + (o.kind === 'tree' ? 't' : 'b') + '|' + Math.round(o.x * 100) + '|' + Math.round(o.z * 100);
    },
    isRemoteDead(o) { const t = this.remoteDead.get(this.eidOf(o)); return !!t && Date.now() < t; },
    applyRemote(eid, dead, ms, shake) {
        if (dead) this.remoteDead.set(eid, Date.now() + (ms || 0)); else this.remoteDead.delete(eid);
        if (shake) {                                  // ktoś inny uderza roślinę: pokaż drżenie
            for (const g of this._liveGroups()) for (const o of g.userData.obstacles) if (this.eidOf(o) === eid) { this.shake(o); return; }
        }
    },

    // Najbliższa roślina, którą da się uderzyć (w zasięgu reach od pozycji gracza, liczone do brzegu przeszkody).
    // facing = kąt (rotation.y gracza); w stożku przed postacią ma pierwszeństwo.
    nearestHittable(pos, reach, facing) {
        let best = null, bestScore = Infinity;
        const groups = this._liveGroups();
        const fx = Math.sin(facing), fz = Math.cos(facing);
        for (let gi = 0; gi < groups.length; gi++) {
            const list = groups[gi].userData.obstacles;
            for (let i = 0; i < list.length; i++) {
                const o = list[i];
                const dx = o.x - pos.x, dz = o.z - pos.z;
                const d = Math.sqrt(dx * dx + dz * dz) - o.r;
                if (d > reach) continue;
                const st = this.harvest.get(o.key);
                if (st && st.left <= 0 && Date.now() < st.regrowAt) continue;   // wyczerpana
                if (this.isRemoteDead(o)) continue;                              // wyczerpana (wg serwera)
                const len = Math.sqrt(dx * dx + dz * dz) || 1;
                const dot = (dx * fx + dz * fz) / len;                          // 1 = dokładnie przed postacią
                const score = d + (1 - dot) * 1.5;
                if (score < bestScore) { bestScore = score; best = o; }
            }
        }
        return best;
    },

    // Uderzenie rośliny. Zwraca listę {id, n} zdobytych przedmiotów (może być pusta).
    hit(o, rng) {
        rng = rng || Math.random;
        const cfg = Object.assign({}, this.config.harvest[o.kind]);
        if (o.drops) cfg.drops = o.drops;     // nagrody zależne od gatunku (trees.js)
        let st = this.harvest.get(o.key);
        const now = Date.now();
        if (!st || (st.left <= 0 && now >= st.regrowAt)) {
            st = { left: cfg.capacity, regrowAt: 0 };
            this.harvest.set(o.key, st);
        }
        this.shake(o);
        if (st.left <= 0) return [];
        const out = [];
        for (let i = 0; i < cfg.drops.length; i++) {
            const d = cfg.drops[i];
            if (rng() < d.chance) out.push({ id: d.id, n: 1 });
        }
        if (out.length) {
            st.left--;
            if (st.left <= 0) st.regrowAt = now + cfg.regrowMin * 60000;
        }
        return out;
    },

    shake(o) {
        for (let i = 0; i < this._shakes.length; i++) if (this._shakes[i].o === o) { this._shakes[i].t = 0; return; }
        this._shakes.push({ o: o, t: 0 });
    },

    _updateShakes(dt) {
        const list = this._shakes;
        if (!list.length) return;
        const mat = new THREE.Matrix4(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
        const q = new THREE.Quaternion(), qy = new THREE.Quaternion(), qt = new THREE.Quaternion();
        const up = new THREE.Vector3(0, 1, 0), ax = new THREE.Vector3(1, 0, 0);
        for (let i = list.length - 1; i >= 0; i--) {
            const s = list[i], o = s.o;
            s.t += dt;
            const dur = 0.45, k = Math.max(0, 1 - s.t / dur);
            const tilt = Math.sin(s.t * 38) * 0.07 * k * k * (o.kind === 'tree' ? 0.4 : 1);
            pos.set(o.px, o.py, o.pz);
            qy.setFromAxisAngle(up, o.rot);
            qt.setFromAxisAngle(ax, tilt);
            q.copy(qy).multiply(qt);
            const sq = 1 + (o.kind === 'bush' ? 0.04 * Math.sin(s.t * 38) * k : 0);
            scl.set(o.sc * sq, o.sc * (2 - sq), o.sc * sq);
            mat.compose(pos, q, scl);
            o.im.setMatrixAt(o.k, mat);
            o.im.instanceMatrix.needsUpdate = true;
            if (s.t >= dur) list.splice(i, 1);
        }
    },

    // Krzaki: po jednym InstancedMesh na typ w chunku (wspólna geometria, jak drzewa)
    _buildBushes(bushes, group) {
        const STRIDE = 6;
        const total = bushes ? bushes.length / STRIDE : 0;
        if (total === 0) return;
        const mat = new THREE.Matrix4();
        const pos = new THREE.Vector3(), scl = new THREE.Vector3();
        const quat = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
        for (let type = 0; type < 2; type++) {
            let n = 0;
            for (let i = 0; i < total; i++) if (bushes[i * STRIDE + 5] === type) n++;
            if (n === 0) continue;
            const im = new THREE.InstancedMesh(this.bushGeometries[type], this.bushMaterials, n);
            let k = 0;
            for (let i = 0; i < total; i++) {
                const s = i * STRIDE;
                if (bushes[s + 5] !== type) continue;
                pos.set(bushes[s], bushes[s + 1], bushes[s + 2]);
                quat.setFromAxisAngle(up, bushes[s + 3]);
                const sc = bushes[s + 4];
                scl.set(sc, sc, sc);
                mat.compose(pos, quat, scl);
                im.setMatrixAt(k, mat);
                const rr = (type ? 0.56 : 0.62) * sc * this.config.bushCollide;
                this._register(group, {
                    kind: 'bush', type: type, key: group.position.x + ',' + group.position.z + ':b' + i,
                    x: group.position.x + bushes[s], z: group.position.z + bushes[s + 2], y: bushes[s + 1],
                    r: rr, h: (type ? this.config.bushTallHeight : this.config.bushLowHeight) * sc,
                    im: im, k: k, px: bushes[s], py: bushes[s + 1], pz: bushes[s + 2], rot: bushes[s + 3], sc: sc
                });
                k++;
            }
            im.instanceMatrix.needsUpdate = true;
            im.frustumCulled = false;
            im.userData.sharedGeometry = true;     // wspólnej geometrii krzaka nie wolno zwalniać przy usuwaniu chunka
            im.userData.cx = group.position.x + this._chunkHalf;    // środek chunka (odległość rysowania)
            im.userData.cz = group.position.z + this._chunkHalf;
            im.userData.range2 = Math.pow(this.config.bushRange + 12, 2);
            group.add(im);
            this._grassMeshes.push(im);
        }
    },

    _buildTrees(trees, group) {
        const count = trees ? trees.length / 6 : 0;
        if (count === 0) return;

        // indeksy drzew pogrupowane według gatunku: jedna InstancedMesh na gatunek
        const bySpecies = [];
        for (let i = 0; i < count; i++) {
            const sp = trees[i * 6 + 5] | 0;
            (bySpecies[sp] || (bySpecies[sp] = [])).push(i);
        }
        const mat = new THREE.Matrix4();
        const pos = new THREE.Vector3(), scl = new THREE.Vector3();
        const quat = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
        for (let sp = 0; sp < bySpecies.length; sp++) {
            const list = bySpecies[sp];
            if (!list) continue;
            const id = TREE_SPECIES[sp], info = TreeModels.species[id];
            const im = new THREE.InstancedMesh(this.treeGeometries[sp], this.treeMaterial, list.length);
            for (let k = 0; k < list.length; k++) {
                const i = list[k], s = i * 6;
                pos.set(trees[s], trees[s + 1], trees[s + 2]);
                quat.setFromAxisAngle(up, trees[s + 3]);
                const sc = trees[s + 4];
                scl.set(sc, sc, sc);
                mat.compose(pos, quat, scl);
                im.setMatrixAt(k, mat);
                this._register(group, {
                    kind: 'tree', species: id, drops: info.drops, key: group.position.x + ',' + group.position.z + ':t' + i,
                    x: group.position.x + trees[s], z: group.position.z + trees[s + 2], y: trees[s + 1],
                    r: info.r * sc, h: info.h * sc,
                    im: im, k: k, px: trees[s], py: trees[s + 1], pz: trees[s + 2], rot: trees[s + 3], sc: sc
                });
            }
            im.instanceMatrix.needsUpdate = true;
            im.frustumCulled = false;            // bounding sphere dotyczy jednego drzewa, nie całego chunka
            im.userData.sharedGeometry = true;   // przy usuwaniu chunka NIE wolno zwalniać wspólnych geometrii drzew
            group.add(im);
        }
    },

    // Kępa trawy: kilka zwężających się, zagiętych źdźbeł (każde: 2 trójkąty u podstawy + 1 czubek).
    // Wysokości w jednostkach "1 = grassHeight" (skala kępy mnoży całość w shaderze).
    _buildGrassBladeGeometry() {
        const cfg = this.config, H = cfg.grassHeight;
        const rng = this.rng(4242);
        const pos = [], tt = [], idx = [];
        for (let b = 0; b < cfg.grassBlades; b++) {
            const place = rng() * Math.PI * 2, r = 0.03 + rng() * 0.16;
            const root = [Math.cos(place) * r, Math.sin(place) * r];
            const yaw = rng() * Math.PI * 2;                       // w którą stronę źdźbło się pochyla
            const d = [Math.sin(yaw), Math.cos(yaw)], p = [Math.cos(yaw), -Math.sin(yaw)];
            const h = H * (0.6 + 0.4 * rng());
            const w = cfg.grassBladeWidth[0] + rng() * (cfg.grassBladeWidth[1] - cfg.grassBladeWidth[0]);
            const lean = h * (0.25 + 0.35 * rng());                // przechył czubka
            const base = pos.length / 3;
            const row = (t, width, y, off) => {
                for (const sgn of width > 0 ? [-1, 1] : [0]) {
                    pos.push(root[0] + d[0] * off + p[0] * sgn * width * 0.5, y,
                             root[1] + d[1] * off + p[1] * sgn * width * 0.5);
                    tt.push(t);
                }
            };
            row(0.0, w, 0, 0);
            row(0.5, w * 0.75, h * 0.5, lean * 0.3);
            row(1.0, 0, h, lean);
            idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
        }
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
        geom.setAttribute('aT', new THREE.BufferAttribute(new Float32Array(tt), 1));
        geom.setIndex(idx);
        return geom;
    },

    // Krzak: regularna struktura - kilka drewnianych łodyg wyrastających z ziemi (widocznych do bushStemShare wysokości)
    // i spuchnięta, falista korona z liści od tej wysokości aż do samej góry.
    // Zwraca geometrię z dwiema grupami: 0 = łodygi (kora), 1 = korona (liście).
    // height - wysokość całości [m]; tall - wysoki (węższy, 5 łodyg) lub niski (szerszy, 6 łodyg).
    _buildBushGeometry(height, tall) {
        const cfg = this.config, rng = this.rng(tall ? 9001 : 9002);
        const pos = [], uv = [], col = [], idx = [];
        const y0 = height * cfg.bushStemShare;               // dół korony
        const R = tall ? 0.56 : 0.62;                        // promień korony w najszerszym miejscu [m]
        const tint = tall ? [0.92, 1.0, 0.92] : [1.1, 1.05, 0.78];   // niski jest bardziej żółtawy

        // --- łodygi: wygięte rurki (3 pierścienie x 4 boki), rozchylone od środka, kończą się w koronie ---
        const stems = tall ? 5 : 6, SIDES = 4, RINGS = 3;
        for (let s = 0; s < stems; s++) {
            const ang = (s / stems) * Math.PI * 2 + rng() * 0.5;
            const rBase = 0.04 + rng() * 0.06, rTop = R * (0.25 + 0.2 * rng());
            const topY = y0 + height * 0.12;                 // łodyga wchodzi w koronę
            const r0 = tall ? 0.035 : 0.04, r1 = r0 * 0.6;
            const first = pos.length / 3;
            for (let k = 0; k < RINGS; k++) {
                const t = k / (RINGS - 1);
                const rad = rBase + (rTop - rBase) * t * t;          // wygięcie: najpierw pionowo, potem na zewnątrz
                const cx = Math.cos(ang) * rad, cz = Math.sin(ang) * rad, cy = topY * t;
                const w = r0 + (r1 - r0) * t;
                for (let i = 0; i <= SIDES; i++) {
                    const a = (i / SIDES) * Math.PI * 2;
                    pos.push(cx + Math.cos(a) * w, cy, cz + Math.sin(a) * w);
                    uv.push(i / SIDES, t * 2 + s * 0.37);
                    const sh = 0.7 + 0.3 * t;
                    col.push(sh, sh, sh);
                }
            }
            for (let k = 0; k < RINGS - 1; k++) {
                for (let i = 0; i < SIDES; i++) {
                    const a = first + k * (SIDES + 1) + i, b = a + 1, c = a + SIDES + 1, d = c + 1;
                    idx.push(a, c, b, b, c, d);
                }
            }
        }
        const stemIndexCount = idx.length;

        // --- korona: spuchnięty, falisty elipsoid od y0 do height ---
        const SX = 10, SY = 6;
        const yc = (y0 + height) / 2, ry = (height - y0) / 2;
        const first = pos.length / 3;
        for (let j = 0; j <= SY; j++) {
            const lat = -Math.PI / 2 + (j / SY) * Math.PI;           // od dołu do góry
            const cl = Math.cos(lat), sl = Math.sin(lat);
            for (let i = 0; i <= SX; i++) {
                const lon = (i / SX) * Math.PI * 2;
                // regularne "kępy" listowia: fale wzdłuż obwodu i wysokości
                const lobe = 1 + 0.11 * Math.sin(lon * 4 + 0.6) * Math.cos(lat * 2.5) + 0.05 * Math.sin(lon * 7 + lat * 3);
                const hr = R * Math.pow(Math.max(cl, 0), 0.75) * lobe;        // pow < 1: "spuchnięta" (grubsza przy biegunach niż elipsa)
                pos.push(Math.cos(lon) * hr, yc + ry * sl * (0.96 + 0.04 * lobe), Math.sin(lon) * hr);
                uv.push((i / SX) * 3, (j / SY) * 2);
                const t = (sl + 1) / 2;
                const sh = 0.55 + 0.5 * t + (lobe - 1) * 0.8;               // ciemniej na dole i we wgłębieniach
                col.push(sh * tint[0], sh * tint[1], sh * tint[2]);
            }
        }
        for (let j = 0; j < SY; j++) {
            for (let i = 0; i < SX; i++) {
                const a = first + j * (SX + 1) + i, b = a + 1, c = a + SX + 1, d = c + 1;
                idx.push(a, c, b, b, c, d);      // kolejność wierzchołków: ściany korony patrzą na zewnątrz
            }
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
        geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
        geo.setIndex(idx);
        geo.addGroup(0, stemIndexCount, 0);
        geo.addGroup(stemIndexCount, idx.length - stemIndexCount, 1);
        geo.computeVertexNormals();
        return geo;
    },

    // Namalowana tekstura liści (kafelkowana): ciemne tło i setki liści z żyłką i jaśniejszą połową
    _paintLeafTexture(size) {
        const cv = document.createElement('canvas');
        cv.width = cv.height = size;
        const g = cv.getContext('2d');
        const rng = this.rng(31337);
        g.fillStyle = '#1d3d12';
        g.fillRect(0, 0, size, size);
        const greens = ['#2f6a1c', '#3d8024', '#4f9a2c', '#2a5c18', '#5aa832'];
        const leaf = (x, y, rot, len, wid, colr) => {
            g.save();
            g.translate(x, y); g.rotate(rot);
            g.beginPath();
            g.moveTo(-len / 2, 0);
            g.quadraticCurveTo(0, -wid, len / 2, 0);
            g.quadraticCurveTo(0, wid, -len / 2, 0);
            g.fillStyle = colr; g.fill();
            g.lineWidth = 1; g.strokeStyle = '#143009'; g.stroke();
            g.beginPath();                                   // jaśniejsza połowa blaszki
            g.moveTo(-len / 2, 0); g.quadraticCurveTo(0, -wid, len / 2, 0); g.lineTo(-len / 2, 0);
            g.fillStyle = 'rgba(190,230,110,0.22)'; g.fill();
            g.beginPath(); g.moveTo(-len / 2, 0); g.lineTo(len / 2, 0);   // żyłka
            g.strokeStyle = 'rgba(20,48,9,0.75)'; g.stroke();
            g.restore();
        };
        const N = Math.round(size * size / 230);
        for (let n = 0; n < N; n++) {
            const x = rng() * size, y = rng() * size, rot = rng() * Math.PI * 2;
            const len = size * (0.11 + rng() * 0.08), wid = len * 0.42;
            const colr = greens[Math.floor(rng() * greens.length)];
            for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) leaf(x + dx * size, y + dy * size, rot, len, wid, colr);
        }
        const tex = new THREE.CanvasTexture(cv);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = 4;
        return tex;
    },

    // Namalowana tekstura kory: brązowe tło, pionowe żyłki i sęki (kafelkowana)
    _paintBarkTexture(size) {
        const cv = document.createElement('canvas');
        cv.width = cv.height = size;
        const g = cv.getContext('2d');
        const rng = this.rng(777);
        g.fillStyle = '#5b4026';
        g.fillRect(0, 0, size, size);
        for (let n = 0; n < size / 2.5; n++) {
            const x = rng() * size, w = 1 + rng() * 3, dark = rng() < 0.55;
            const y0 = rng() * size, h = size * (0.25 + rng() * 0.6);
            g.fillStyle = dark ? 'rgba(30,18,8,0.55)' : 'rgba(150,110,70,0.38)';
            for (const dy of [-size, 0, size]) g.fillRect(x, y0 + dy, w, h);
        }
        for (let n = 0; n < 4; n++) {                        // sęki
            const x = rng() * size, y = rng() * size;
            g.beginPath(); g.ellipse(x, y, 3 + rng() * 3, 5 + rng() * 4, 0, 0, Math.PI * 2);
            g.fillStyle = 'rgba(35,20,9,0.7)'; g.fill();
        }
        const tex = new THREE.CanvasTexture(cv);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = 4;
        return tex;
    },

    // Pojedynczy kwiat: łodyga (2 trójkąty) + 5 płatków w kształcie lekkiej miseczki + 5 trójkątów środka.
    _buildFlowerGeometry() {
        const H = this.config.flowerHeight, lean = 0.02;
        const pos = [], aT = [], part = [], idx = [];
        const v = (x, y, z, t, pt) => { pos.push(x, y, z); aT.push(t); part.push(pt); return pos.length / 3 - 1; };
        // łodyga
        const a = v(-0.006, 0, 0, 0, 0), b = v(0.006, 0, 0, 0, 0);
        const c = v(-0.005 + lean, H, 0, 1, 0), d = v(0.005 + lean, H, 0, 1, 0);
        idx.push(a, b, c, b, d, c);
        // główka
        const hx = lean, hy = H;
        const R = 0.045, N = 5;
        for (let i = 0; i < N; i++) {
            const a0 = i / N * Math.PI * 2, a1 = (i + 0.85) / N * Math.PI * 2;
            const ctr = v(hx, hy + 0.004, 0, 1, 1);
            const p0 = v(hx + Math.cos(a0) * R, hy + 0.016, Math.sin(a0) * R, 1, 1);
            const p1 = v(hx + Math.cos(a1) * R, hy + 0.016, Math.sin(a1) * R, 1, 1);
            idx.push(ctr, p0, p1);
        }
        const r2 = 0.014;
        for (let i = 0; i < N; i++) {
            const a0 = i / N * Math.PI * 2, a1 = (i + 1) / N * Math.PI * 2;
            const ctr = v(hx, hy + 0.012, 0, 1, 2);
            const p0 = v(hx + Math.cos(a0) * r2, hy + 0.009, Math.sin(a0) * r2, 1, 2);
            const p1 = v(hx + Math.cos(a1) * r2, hy + 0.009, Math.sin(a1) * r2, 1, 2);
            idx.push(ctr, p0, p1);
        }
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
        geom.setAttribute('aT', new THREE.BufferAttribute(new Float32Array(aT), 1));
        geom.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(part), 1));
        geom.setIndex(idx);
        return geom;
    }
};
