// =====================================================================
//  GROUND - wygląd podłoża: tekstury detalu i shader terenu.
//
//  Jak to działa:
//   - terrain_worker.js nadal decyduje, CO leży gdzie (biom, skała na stoku, droga, błoto przy wodzie),
//     ale zamiast "wypalać" ostateczny kolor w wierzchołkach przekazuje:
//       color (atrybut)  - kolor bazowy biomu (łagodny, jak dotąd)
//       aMat  (atrybut)  - wagi: x = skała, y = droga, z = błoto, w = "trawiastość" (0 = ziemia/żwir, 1 = trawa)
//   - shader (tu) przy każdym pikselu bierze teksturę detalu (kafelkowaną, generowaną w kodzie poniżej),
//     zaburza nią granice (ostre, poszarpane krawędzie dróg i skał zamiast rozmytego gradientu)
//     i nakłada na kolory ziarno: źdźbła, kamyki, pęknięcia skał, asfalt.
//   - jedna tekstura RGBA: kanały to 4 różne wzory: R trawa, G ziemia i żwir, B skała, A droga.
//     Próbkowana dwa razy (duża i drobna skala), żeby kafelki nie rzucały się w oczy.
//
//  Plik ładowany tylko w głównym wątku (index.html), po THREE i przed main.js.
//  Żeby zmienić wygląd: kolory i skale w Ground.config, a wzory tekstur w _makeDetail().
// =====================================================================
const Ground = {

    config: {
        texSize: 256,               // bok tekstury detalu [px] (potęga dwójki)
        scaleLarge: 6.0,            // [m] ile metrów świata zajmuje jeden kafelek (duża skala)
        scaleFine: 1.7,             // [m] to samo dla drobnej skali
        detail: 0.9,                // siła ziarna nałożonego na kolory (0 = brak tekstury)
        edgeNoise: 0.45,            // jak mocno tekstura "rwie" granice dróg / skał / błota
        edgeSharp: 0.09,            // połowa szerokości przejścia skał i błota (mniej = ostrzejsza krawędź)
        roadSharp: 0.26,            // to samo dla dróg: większa wartość = miększe, zblendowane pobocze
        toon: 0.45,                 // 0..1 stylizacja: jak mocno wzory są zaokrąglane do plam kolorów
        patchScale: 41,             // [m] skala dużych plam koloru na trawie (plamy mają ok. 1/6 tego)
        patchAmp: 0.5,              // siła plam (0 = brak); jaśniejsze, żółtawe i ciemniejsze, wilgotne miejsca
        waveAmp: 0.05,              // siła fal wiatru przesuwających się po łące (0 = brak)
        grassShade: 0.10,           // o ile ciemniejsza jest ziemia pod trawą (cień między źdźbłami)
        seed: 7,

        // Kolory materiałów nakładanych na teren (biomy mają swoje w biomes.js)
        rock: [0.46, 0.43, 0.39],
        road: [0.48, 0.38, 0.25],   // ubita ziemia, średniowieczny trakt (kolor dopasowany do trawy)
        mud:  [0.36, 0.31, 0.22]
    },

    // =================================================================
    //  TEKSTURA DETALU (generowana w kodzie, bez plików obrazków)
    // =================================================================

    _hash(x, y, s) {
        let n = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(s | 0, 0x9E3779B9);
        n = Math.imul(n ^ n >>> 15, 0x85EBCA6B); n ^= n >>> 13;
        n = Math.imul(n, 0xC2B2AE35); n ^= n >>> 16;
        return (n >>> 0) / 4294967296;
    },

    // Szum wartościowy, który się zapętla co (px, py) komórek - dzięki temu tekstura jest kafelkowana
    _vnoise(u, v, px, py, s) {
        const x = u * px, y = v * py;
        const x0 = Math.floor(x), y0 = Math.floor(y);
        let fx = x - x0, fy = y - y0;
        fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
        const xa = ((x0 % px) + px) % px, xb = (xa + 1) % px;
        const ya = ((y0 % py) + py) % py, yb = (ya + 1) % py;
        const a = this._hash(xa, ya, s), b = this._hash(xb, ya, s);
        const c = this._hash(xa, yb, s), d = this._hash(xb, yb, s);
        return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
    },

    _fbm(u, v, period, oct, s) {
        let sum = 0, amp = 0.5, norm = 0, p = period;
        for (let o = 0; o < oct; o++) {
            sum += amp * this._vnoise(u, v, p, p, s + o * 17);
            norm += amp; amp *= 0.5; p *= 2;
        }
        return sum / norm;
    },

    // Komórki Voronoia (zapętlone): [odległość do najbliższego punktu, do drugiego, losowa wartość komórki]
    _voronoi(u, v, cells, s, out) {
        const x = u * cells, y = v * cells;
        const x0 = Math.floor(x), y0 = Math.floor(y);
        let f1 = 9, f2 = 9, id = 0;
        for (let j = -1; j <= 1; j++) {
            for (let i = -1; i <= 1; i++) {
                const cx = x0 + i, cy = y0 + j;
                const wx = ((cx % cells) + cells) % cells, wy = ((cy % cells) + cells) % cells;
                const px = cx + this._hash(wx, wy, s), py = cy + this._hash(wx, wy, s + 5);
                const dx = px - x, dy = py - y;
                const d = Math.sqrt(dx * dx + dy * dy);
                if (d < f1) { f2 = f1; f1 = d; id = this._hash(wx, wy, s + 9); }
                else if (d < f2) f2 = d;
            }
        }
        out[0] = f1; out[1] = f2; out[2] = id;
        return out;
    },

    _makeDetail() {
        const C = this.config, N = C.texSize, S = C.seed;
        const data = new Uint8Array(N * N * 4);
        const vo = [0, 0, 0];
        const clamp = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
        const sm = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
        // stylizacja: wartość częściowo zaokrąglona do kilku "plam" jasności
        const toon = (x) => { const q = Math.floor(x * 4 + 0.5) / 4; return x + (q - x) * C.toon; };

        for (let y = 0; y < N; y++) {
            for (let x = 0; x < N; x++) {
                const u = x / N, v = y / N;

                // R - trawa: plamy kęp + drobny szum. Dawne pionowe smugi (48x6 komórek) usunięte: tekstura jest próbkowana w dwóch
                // obróconych układach, więc smugi składały się w kratę i migotały przy obrocie kamery. Teraz szum jest izotropowy.
                this._voronoi(u, v, 12, S + 1, vo);
                const tuft = 1 - clamp(vo[0] * 1.35);
                const fine = this._vnoise(u, v, 24, 24, S + 3);
                const grass = 0.5 * this._fbm(u, v, 6, 4, S + 2) + 0.3 * tuft + 0.2 * fine;

                // G - ziemia / żwir: ziarno + jasne kamyczki
                this._voronoi(u, v, 22, S + 11, vo);
                const pebble = sm(0.30, 0.12, vo[0]) * (0.4 + 0.6 * vo[2]);
                const dirt = 0.75 * this._fbm(u, v, 16, 4, S + 12) + 0.25 * pebble;

                // B - skała: płyty z ciemnymi pęknięciami na styku
                this._voronoi(u, v, 6, S + 21, vo);
                const edge = vo[1] - vo[0];
                const plate = 0.4 + 0.2 * vo[2];
                const crack = sm(0.0, 0.14, edge);
                const rock = (plate + 0.25 * this._fbm(u, v, 12, 3, S + 22)) * (0.55 + 0.45 * crack);

                // A - droga: drobne ziarno, łaty i pojedyncze kamyki
                this._voronoi(u, v, 30, S + 31, vo);
                const chip = sm(0.2, 0.08, vo[0]) * vo[2];
                const road = 0.5 * this._fbm(u, v, 40, 3, S + 32) + 0.3 * this._fbm(u, v, 4, 2, S + 33) + 0.2 * chip;

                const i = (y * N + x) * 4;
                data[i]     = Math.round(clamp(toon(grass)) * 255);
                data[i + 1] = Math.round(clamp(toon(dirt)) * 255);
                data[i + 2] = Math.round(clamp(toon(rock)) * 255);
                data[i + 3] = Math.round(clamp(toon(road)) * 255);
            }
        }
        // wyśrodkowanie: każdy kanał ma średnią 0.5, żeby ziarno w shaderze rozjaśniało i ściemniało po równo
        for (let c = 0; c < 4; c++) {
            let sum = 0;
            for (let i = c; i < data.length; i += 4) sum += data[i];
            const shift = 128 - sum / (N * N);
            for (let i = c; i < data.length; i += 4) data[i] = Math.max(0, Math.min(255, Math.round(data[i] + shift)));
        }
        const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.magFilter = THREE.LinearFilter;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.generateMipmaps = true;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        return tex;
    },

    // =================================================================
    //  MATERIAŁ TERENU
    //  Standardowy materiał three.js (światło, mgła, flatShading działają jak dotąd),
    //  tylko z podmienionym obliczaniem koloru w fragment shaderze.
    // =================================================================
    init() {
        const C = this.config;
        this.uniforms = {
            uDetail:  { value: this._makeDetail() },
            uScaleL:  { value: C.scaleLarge },
            uScaleF:  { value: C.scaleFine },
            uStrength:{ value: C.detail },
            uNoise:   { value: C.edgeNoise },
            uSharp:   { value: C.edgeSharp },
            uRoadSharp: { value: C.roadSharp },
            uTime:    { value: 0 },
            uPatchScale: { value: C.patchScale },
            uPatchAmp:   { value: C.patchAmp },
            uWaveAmp:    { value: C.waveAmp },
            uGrassShade: { value: C.grassShade },
            uRock:    { value: new THREE.Vector3(C.rock[0], C.rock[1], C.rock[2]) },
            uRoad:    { value: new THREE.Vector3(C.road[0], C.road[1], C.road[2]) },
            uMud:     { value: new THREE.Vector3(C.mud[0], C.mud[1], C.mud[2]) }
        };
        const U = this.uniforms;

        const mat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.95,
            flatShading: true,
            vertexColors: true
        });

        mat.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, U);

            shader.vertexShader = shader.vertexShader
                .replace('#include <common>',
                    '#include <common>\n' +
                    'attribute vec4 aMat;\n' +
                    'varying vec4 vMat;\n' +
                    'varying vec2 vGP;\n')
                .replace('#include <begin_vertex>',
                    '#include <begin_vertex>\n' +
                    'vMat = aMat;\n' +
                    'vGP = (modelMatrix * vec4(position, 1.0)).xz;\n');

            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>',
                    '#include <common>\n' +
                    'uniform sampler2D uDetail;\n' +
                    'uniform float uScaleL;\n' +
                    'uniform float uScaleF;\n' +
                    'uniform float uStrength;\n' +
                    'uniform float uNoise;\n' +
                    'uniform float uSharp;\n' +
                    'uniform float uRoadSharp;\n' +
                    'uniform float uTime;\n' +
                    'uniform float uPatchScale;\n' +
                    'uniform float uPatchAmp;\n' +
                    'uniform float uWaveAmp;\n' +
                    'uniform float uGrassShade;\n' +
                    'uniform vec3 uRock;\n' +
                    'uniform vec3 uRoad;\n' +
                    'uniform vec3 uMud;\n' +
                    'varying vec4 vMat;\n' +
                    'varying vec2 vGP;\n')
                .replace('#include <color_fragment>', `
                    vec4 dA = texture2D(uDetail, vGP / uScaleL);
                    vec4 dB = texture2D(uDetail, vGP.yx / uScaleF + vec2(0.37, 0.11));
                    vec4 dd = mix(dA, dB, 0.45);

                    // zaburzenie granic: tekstura rwie krawędzie, zamiast gładkiego gradientu z wierzchołków
                    float nz = (dB.g - 0.5) * uNoise;
                    float mRock = smoothstep(0.5 - uSharp, 0.5 + uSharp, vMat.x + nz);
                    float mMud  = smoothstep(0.5 - uSharp, 0.5 + uSharp, vMat.z + nz);
                    float mRoad = smoothstep(0.5 - uRoadSharp, 0.5 + uRoadSharp, vMat.y + nz * 0.5);

                    float k = uStrength * 2.0;
                    float gd = mix(dd.g, dd.r, vMat.w);
                    vec3 gcol = vColor.rgb * (1.0 + (gd - 0.5) * k);

                    // trawa: duże plamy koloru, cień pod źdźbłami i fale wiatru (ten sam wzór co w kępach w plants.js)
                    float gw = vMat.w;
                    float P = (texture2D(uDetail, vGP / uPatchScale + vec2(0.3, 0.7)).r - 0.5) * 2.0 * uPatchAmp * gw;
                    gcol = gcol * (1.0 + P) + vec3(0.07, 0.035, -0.035) * P;
                    gcol *= 1.0 - uGrassShade * gw;
                    float wv = sin(uTime * 1.8 + vGP.x * 0.35 + vGP.y * 0.22) * 0.6
                             + sin(uTime * 2.9 + vGP.x * 0.9 - vGP.y * 0.7) * 0.4;
                    gcol *= 1.0 + uWaveAmp * wv * gw;
                    vec3 col = gcol;
                    col = mix(col, uMud  * (1.0 + (dd.g - 0.5) * k), mMud);
                    col = mix(col, uRock * (1.0 + (dd.b - 0.5) * k * 1.3), mRock);
                    float rt = mix(dd.a, dd.g, 0.5);                       // ubita ziemia: ziarno drogi + kamyczki ziemi
                    vec3 rcol = uRoad * (1.0 + (rt - 0.5) * k * 1.1);
                    rcol *= 1.0 - 0.18 * (1.0 - smoothstep(0.5, 1.0, vMat.y));   // ciemniejsze, wilgotne pobocze
                    col = mix(col, rcol, mRoad);
                    diffuseColor.rgb *= col;
                `);
        };

        this.material = mat;
        return mat;
    },

    // Wywoływać co klatkę (fale wiatru na trawie)
    update(timeSeconds) {
        if (this.uniforms) this.uniforms.uTime.value = timeSeconds;
    }
};
