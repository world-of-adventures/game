importScripts('height_field.js', 'biomes.js', 'plants.js', 'buildings.js', 'stones.js', 'graveyard.js');

let heights = null;       // HeightField (kopia workera)
let CELL = 16;            // rozmiar komórki siatki = rozmiar chunka
const AC = 128;           // rozmiar komórki siatki dla dużych obszarów (woda, lasy, użytki)

const roadGrid = new Map();      // komórka -> segmenty dróg
const waterGrid = new Map();     // komórka -> segmenty rzek/strumieni
const buildingGrid = new Map();  // komórka -> budynki (po środku)
const areaGrid = new Map();      // komórka AC -> obszary nachodzące na komórkę
const cemGrid = new Map();       // komórka AC -> cmentarze (pełny obrys, do ogrodzenia i nagrobków; graveyard.js)

const ck = (cx, cz) => cx * 65536 + cz;
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

function hash2(x, z) {
    let h = Math.imul(x, 374761393) + Math.imul(z, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

self.onmessage = function (e) {
    const m = e.data;
    switch (m.type) {
        case 'INIT':
            heights = new HeightField(m.lat, m.lon);
            CELL = m.chunkSize;
            break;
        case 'ADD_TERRAIN':
            heights.addTile(m.tx, m.ty, m.heights, m.size);
            break;
        case 'ADD_OSM':
            (m.roads || []).forEach(addRoad);
            (m.buildings || []).forEach(addBuilding);
            (m.waterways || []).forEach(addWaterway);
            (m.areas || []).forEach(addArea);
            break;
        case 'GATES':
            Graveyard.setGates(m.list);
            break;
        case 'BIOME':
            self.postMessage(Object.assign({ type: 'BIOME_RESULT' }, biomeAt(m.x, m.z)));
            break;
        case 'GENERATE_CHUNK': {
            const r = generateChunkData(m.cx, m.cz);
            self.postMessage({ type: 'CHUNK_READY', cx: m.cx, cz: m.cz, req: m.req, chunkResult: r.data }, r.transfer);
            break;
        }
    }
};

// ---------- Indeksy przestrzenne ----------
function addLine(grid, points, r, f) {
    const reach = r + f;
    for (let i = 0; i < points.length - 1; i++) {
        const a = points[i], b = points[i + 1];
        const dx = b.x - a.x, dz = b.z - a.z;
        const l2 = dx * dx + dz * dz;
        if (l2 < 1e-6) continue;
        const seg = { ax: a.x, az: a.z, dx, dz, l2, r, f, reach2: reach * reach };
        const c0x = Math.floor((Math.min(a.x, b.x) - reach) / CELL);
        const c1x = Math.floor((Math.max(a.x, b.x) + reach) / CELL);
        const c0z = Math.floor((Math.min(a.z, b.z) - reach) / CELL);
        const c1z = Math.floor((Math.max(a.z, b.z) + reach) / CELL);
        for (let cx = c0x; cx <= c1x; cx++) {
            for (let cz = c0z; cz <= c1z; cz++) {
                const k = ck(cx, cz);
                let arr = grid.get(k);
                if (!arr) { arr = []; grid.set(k, arr); }
                arr.push(seg);
            }
        }
    }
}

function addRoad(road) {
    const r = road.width * 0.5;
    addLine(roadGrid, road.points, r, r < 2.0 ? 0.6 : 1.2);   // f = miękkie przejście krawędzi
}

function addWaterway(w) {
    addLine(waterGrid, w.points, w.width * 0.5, 0);
}

let maxBuildingR = 0;           // największy promień budynku (od środka do najdalszego rogu)
function addBuilding(b) {
    if (b.pts) { let r = 0; for (let i = 0; i < b.pts.length; i += 2) r = Math.max(r, Math.hypot(b.pts[i], b.pts[i + 1])); if (r > maxBuildingR) maxBuildingR = r; }
    const k = ck(Math.floor(b.cx / CELL), Math.floor(b.cz / CELL));
    let arr = buildingGrid.get(k);
    if (!arr) { arr = []; buildingGrid.set(k, arr); }
    arr.push(b);
}

// Obszar (woda / las / użytek): wiele pierścieni, test "parzysty-nieparzysty" => dziury i wyspy działają same
function addCemetery(a) {
    const c = Graveyard.prepare(a);
    const cx0 = Math.floor(c.minx / AC), cx1 = Math.floor(c.maxx / AC), cz0 = Math.floor(c.minz / AC), cz1 = Math.floor(c.maxz / AC);
    for (let ax = cx0; ax <= cx1; ax++) for (let az = cz0; az <= cz1; az++) {
        const arr = cemGrid.get(ck(ax, az));
        if (arr && arr.some(o => Graveyard.same(o, c))) return;        // ten sam cmentarz z drugiego tagu (landuse + amenity)
    }
    for (let ax = cx0; ax <= cx1; ax++) for (let az = cz0; az <= cz1; az++) {
        const k = ck(ax, az); let arr = cemGrid.get(k);
        if (!arr) { arr = []; cemGrid.set(k, arr); }
        arr.push(c);
    }
}

function cemsNear(ox, oz) {
    const res = [], x0 = ox - 3, x1 = ox + CELL + 3, z0 = oz - 3, z1 = oz + CELL + 3;
    for (let ax = Math.floor(x0 / AC); ax <= Math.floor(x1 / AC); ax++) for (let az = Math.floor(z0 / AC); az <= Math.floor(z1 / AC); az++) {
        const arr = cemGrid.get(ck(ax, az));
        if (!arr) continue;
        for (const c of arr) if (res.indexOf(c) < 0 && !(c.maxx < x0 || c.minx > x1 || c.maxz < z0 || c.minz > z1)) res.push(c);
    }
    return res;
}

function addArea(a) {
    if (a.kind === 'cemetery') addCemetery(a);
    const edges = [];
    for (const ring of a.rings) {
        const n = ring.length / 2;
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            const z1 = ring[2 * i + 1], z2 = ring[2 * j + 1];
            if (z1 === z2) continue;   // krawędzie poziome nigdy nie przecinają promienia
            edges.push(ring[2 * i], z1, ring[2 * j], z2);
        }
    }
    if (!edges.length) return;
    const obj = {
        kind: a.kind, e: Float64Array.from(edges),
        minx: a.bbox[0], minz: a.bbox[1], maxx: a.bbox[2], maxz: a.bbox[3]
    };
    for (let ax = Math.floor(obj.minx / AC); ax <= Math.floor(obj.maxx / AC); ax++) {
        for (let az = Math.floor(obj.minz / AC); az <= Math.floor(obj.maxz / AC); az++) {
            const k = ck(ax, az);
            let arr = areaGrid.get(k);
            if (!arr) { arr = []; areaGrid.set(k, arr); }
            arr.push(obj);
        }
    }
}

// Obszary dotykające chunka, pogrupowane według rodzaju, z przefiltrowanymi krawędziami
// (tylko te, które mogą przeciąć promień w prawo od punktów chunka)
function chunkAreaLists(ox, oz) {
    const x0 = ox - 2, x1 = ox + CELL + 2, z0 = oz - 2, z1 = oz + CELL + 2;
    const res = {};
    const seen = new Set();
    for (let ax = Math.floor(x0 / AC); ax <= Math.floor(x1 / AC); ax++) {
        for (let az = Math.floor(z0 / AC); az <= Math.floor(z1 / AC); az++) {
            const arr = areaGrid.get(ck(ax, az));
            if (!arr) continue;
            for (const a of arr) {
                if (seen.has(a)) continue;
                seen.add(a);
                if (a.maxx < x0 || a.minx > x1 || a.maxz < z0 || a.minz > z1) continue;
                const E = a.e, out = [];
                for (let i = 0; i < E.length; i += 4) {
                    const za = E[i + 1], zb = E[i + 3];
                    if ((za < z0 && zb < z0) || (za > z1 && zb > z1)) continue;
                    if (E[i] < x0 && E[i + 2] < x0) continue;
                    out.push(E[i], za, E[i + 2], zb);
                }
                if (out.length) {
                    (res[a.kind] || (res[a.kind] = [])).push(
                        { e: out, minx: a.minx, minz: a.minz, maxx: a.maxx, maxz: a.maxz });
                }
            }
        }
    }
    return res;
}

function insideAny(list, gx, gz) {
    for (let k = 0; k < list.length; k++) {
        const a = list[k];
        if (gx < a.minx || gx > a.maxx || gz < a.minz || gz > a.maxz) continue;
        const e = a.e;
        let inside = false;
        for (let i = 0; i < e.length; i += 4) {
            const z1 = e[i + 1], z2 = e[i + 3];
            if ((z1 > gz) !== (z2 > gz)) {
                const x = e[i] + (gz - z1) * (e[i + 2] - e[i]) / (z2 - z1);
                if (x > gx) inside = !inside;
            }
        }
        if (inside) return true;
    }
    return false;
}

function roadBlendAt(gx, gz) {
    const segs = roadGrid.get(ck(Math.floor(gx / CELL), Math.floor(gz / CELL)));
    if (!segs) return 0;
    let best = 0;
    for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        let t = ((gx - s.ax) * s.dx + (gz - s.az) * s.dz) / s.l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = gx - (s.ax + t * s.dx);
        const ez = gz - (s.az + t * s.dz);
        const d2 = ex * ex + ez * ez;
        if (d2 > s.reach2) continue;
        const d = Math.sqrt(d2);
        const blend = 1.0 - clamp01((d - (s.r - s.f)) / (2.0 * s.f));
        if (blend > best) best = blend;
    }
    return best;
}

// Czy punkt leży w korycie rzeki/strumienia
function lineNear(gx, gz) {
    const segs = waterGrid.get(ck(Math.floor(gx / CELL), Math.floor(gz / CELL)));
    if (!segs) return false;
    for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        let t = ((gx - s.ax) * s.dx + (gz - s.az) * s.dz) / s.l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = gx - (s.ax + t * s.dx);
        const ez = gz - (s.az + t * s.dz);
        if (ex * ex + ez * ez <= s.r * s.r) return true;
    }
    return false;
}

// Co jest w danym punkcie (do debugu): rodzaj terenu, woda, rzeka, droga, nachylenie.
// Zwraca też wszystkie nakładające się rodzaje (np. forest+scrub), żeby było widać konflikty danych.
function biomeAt(gx, gz) {
    const found = new Set();
    const arr = areaGrid.get(ck(Math.floor(gx / AC), Math.floor(gz / AC)));
    if (arr) {
        for (const a of arr) {
            if (gx < a.minx || gx > a.maxx || gz < a.minz || gz > a.maxz) continue;
            if (insideAny([a], gx, gz)) found.add(a.kind);
        }
    }
    let ground = 'default';
    for (const k of GROUND_ORDER) if (found.has(k)) { ground = k; break; }

    const sx = (heights.sample(gx + 1, gz) - heights.sample(gx - 1, gz)) * 0.5;
    const sz = (heights.sample(gx, gz + 1) - heights.sample(gx, gz - 1)) * 0.5;
    return {
        ground,
        all: Array.from(found),
        water: found.has('water'),
        river: lineNear(gx, gz),
        road: roadBlendAt(gx, gz) > 0.5,
        slopeDeg: Math.atan(Math.sqrt(sx * sx + sz * sz)) * 180 / Math.PI
    };
}

// Rodzaje terenu (BIOMES, GROUND_ORDER) są zdefiniowane w biomes.js

// Kolory skały, drogi i błota są w ground.js (shader nakłada je na teren z teksturą).
// Worker przekazuje tylko wagi: skała na stoku, droga, błoto przy wodzie, "trawiastość" podłoża.
const BED = [0.30, 0.31, 0.26];     // dno zbiornika (widoczne przez wodę)

const DEPTH_DEEP = 0.7;             // o tyle obniżamy dno względem DEM
const DEPTH_SHORE = 0.35;           // przy brzegu woda jest płytsza
const BANK_DROP = 0.25;             // brzeg lekko opada do wody

function generateChunkData(cx, cz) {
    const C = CELL;
    const ox = cx * C, oz = cz * C;
    const vpr = C + 1;

    // Siatka wysokości z marginesem 1 (nachylenie, wygładzanie wody, sąsiedzi wody), indeksy x,z ∈ [-1 .. C+1]
    const G = C + 3;
    const hg = new Float32Array(G * G);
    for (let z = -1; z <= C + 1; z++) {
        for (let x = -1; x <= C + 1; x++) {
            hg[(z + 1) * G + (x + 1)] = heights.sample(ox + x, oz + z);
        }
    }

    // Budynki z sąsiedztwa: teren pod nimi (i metr wokół) wyrównujemy do podłogi, żeby trawa nie wystawała przez deski
    const nearB = [];
    const nr = Math.min(8, Math.max(1, Math.ceil((maxBuildingR + 3) / CELL) + 1));     // duże budynki sięgają dalej niż sąsiednie chunki
    for (let dx = -nr; dx <= nr; dx++) for (let dz = -nr; dz <= nr; dz++) { const arr = buildingGrid.get(ck(cx + dx, cz + dz)); if (arr) for (const b of arr) nearB.push(b); }
    if (nearB.length) Buildings.flattenGrid(hg, G, ox, oz, C, nearB, (gx, gz) => heights.sample(gx, gz));

    const lists = chunkAreaLists(ox, oz);
    const waterAreas = lists.water || [];
    const groundKinds = GROUND_ORDER.filter(k => lists[k]);

    const groundAt = (gx, gz) => {
        for (let i = 0; i < groundKinds.length; i++) {
            const k = groundKinds[i];
            if (insideAny(lists[k], gx, gz)) return BIOMES[k];
        }
        return BIOMES.default;
    };
    const isWaterAt = (gx, gz) =>
        (waterAreas.length > 0 && insideAny(waterAreas, gx, gz)) || lineNear(gx, gz);

    // Mapa wody (z marginesem): droga nad wodą (most) wygrywa z wodą
    const wfl = new Uint8Array(G * G);
    for (let z = -1; z <= C + 1; z++) {
        for (let x = -1; x <= C + 1; x++) {
            const gx = ox + x, gz = oz + z;
            if (roadBlendAt(gx, gz) < 0.5 && isWaterAt(gx, gz)) wfl[(z + 1) * G + (x + 1)] = 1;
        }
    }

    const vertices = new Float32Array(vpr * vpr * 3);
    const colors = new Float32Array(vpr * vpr * 3);
    const mats = new Float32Array(vpr * vpr * 4);     // wagi dla ground.js: skała, droga, błoto, trawiastość
    const waterFlag = new Uint8Array(vpr * vpr);
    let anyWater = false;
    let vi = 0;

    for (let z = 0; z <= C; z++) {
        for (let x = 0; x <= C; x++) {
            const gx = ox + x, gz = oz + z;
            const i = (z + 1) * G + (x + 1);
            const h = hg[i];
            const sx = (hg[i + 1] - hg[i - 1]) * 0.5;
            const sz = (hg[i + G] - hg[i - G]) * 0.5;
            const slope = Math.sqrt(sx * sx + sz * sz);

            const w = wfl[i] === 1;
            const nW = wfl[i - 1] + wfl[i + 1] + wfl[i - G] + wfl[i + G];
            const shore = w && nW < 4;          // woda przy brzegu
            const bank = !w && nW > 0;          // ląd przy wodzie

            const k = 0.9 + 0.2 * hash2(gx, gz);
            let r, g, b, y = h;

            if (w) {
                r = BED[0] * k; g = BED[1] * k; b = BED[2] * k;
                mats[(z * vpr + x) * 4 + 3] = 0;                // dno: wzór ziemi
                y = h - (shore ? DEPTH_SHORE : DEPTH_DEEP);
                waterFlag[z * vpr + x] = 1;
                anyWater = true;
            } else {
                const kd = groundAt(gx, gz);
                let kk = k;
                if (kd.stripes) kk *= 0.93 + 0.07 * Math.sin(gx * 0.9 + gz * 0.35);   // bruzdy pola
                r = kd.col[0] * kk;
                g = kd.col[1] * kk;
                b = kd.col[2] * kk;

                const mi = (z * vpr + x) * 4;
                mats[mi]     = smoothstep(0.45, 0.85, slope);   // skała na stoku
                mats[mi + 1] = roadBlendAt(gx, gz);             // droga
                mats[mi + 2] = bank ? 0.62 : 0;                 // błoto przy wodzie
                mats[mi + 3] = kd.soil === undefined ? 1 : kd.soil;
                if (bank) y = h - BANK_DROP;
            }

            vertices[vi] = x; vertices[vi + 1] = y; vertices[vi + 2] = z;
            colors[vi] = r; colors[vi + 1] = g; colors[vi + 2] = b;
            vi += 3;
        }
    }

    // Trójkąty skierowane normalną w górę (+Y)
    const indices = new Uint32Array(C * C * 6);
    let ii = 0;
    for (let z = 0; z < C; z++) {
        for (let x = 0; x < C; x++) {
            const i0 = z * vpr + x;
            const i1 = i0 + 1;
            const i2 = (z + 1) * vpr + x;
            const i3 = i2 + 1;
            indices[ii++] = i0; indices[ii++] = i2; indices[ii++] = i1;
            indices[ii++] = i1; indices[ii++] = i2; indices[ii++] = i3;
        }
    }

    // Powierzchnia wody: osobna siatka, tylko trójkąty dotykające wody.
    // Nad wodą: wygładzone DEM nad dnem; na lądzie zawsze pod terenem (niewidoczna).
    let waterVertices = null, waterIndices = null;
    if (anyWater) {
        const wi = [];
        for (let z = 0; z < C; z++) {
            for (let x = 0; x < C; x++) {
                const i0 = z * vpr + x, i1 = i0 + 1, i2 = (z + 1) * vpr + x, i3 = i2 + 1;
                if (waterFlag[i0] | waterFlag[i2] | waterFlag[i1]) wi.push(i0, i2, i1);
                if (waterFlag[i1] | waterFlag[i2] | waterFlag[i3]) wi.push(i1, i2, i3);
            }
        }
        if (wi.length > 0) {
            waterVertices = new Float32Array(vpr * vpr * 3);
            let wv = 0;
            for (let z = 0; z <= C; z++) {
                for (let x = 0; x <= C; x++) {
                    const i = (z + 1) * G + (x + 1);
                    const h = hg[i];
                    const avg = (hg[i - G - 1] + hg[i - G] + hg[i - G + 1] +
                                 hg[i - 1] + h + hg[i + 1] +
                                 hg[i + G - 1] + hg[i + G] + hg[i + G + 1]) / 9;
                    const terrainY = vertices[(z * vpr + x) * 3 + 1];
                    const sy = waterFlag[z * vpr + x]
                        ? Math.max(avg - 0.2, terrainY + 0.25)
                        : Math.min(avg - 0.2, terrainY - 0.05);
                    waterVertices[wv++] = x;
                    waterVertices[wv++] = sy;
                    waterVertices[wv++] = z;
                }
            }
            waterIndices = Uint32Array.from(wi);
        }
    }

    // Budynki z sąsiedztwa (omijane przy sadzeniu roślin i drzew)
    const near = [];
    for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
            const arr = buildingGrid.get(ck(cx + dx, cz + dz));
            if (arr) for (const b of arr) near.push(b);
        }
    }

    // Pytania o teren, na których opierają się moduły plants.js i buildings.js
    const ctx = {
        cx, cz, ox, oz, size: C,
        groundAt, isWaterAt, roadBlendAt,
        blockedByBuilding: (gx, gz, margin) => Buildings.isBlocked(near, gx, gz, margin),
        slopeAt: (gx, gz) => {
            const sx = (heights.sample(gx + 1, gz) - heights.sample(gx - 1, gz)) * 0.5;
            const sz = (heights.sample(gx, gz + 1) - heights.sample(gx, gz - 1)) * 0.5;
            return Math.sqrt(sx * sx + sz * sz);
        },
        heightAt: (gx, gz) => heights.sample(gx, gz),
        hasWater: anyWater,
        // wysokość NARYSOWANEJ powierzchni terenu (z dnem rzeki i opadającym brzegiem), z tych samych trójkątów co siatka
        terrainYAt: (gx, gz) => {
            const x = Math.min(C - 1e-4, Math.max(0, gx - ox)), z = Math.min(C - 1e-4, Math.max(0, gz - oz));
            const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
            const Y = (a, b) => vertices[(b * vpr + a) * 3 + 1];
            const y00 = Y(ix, iz), y10 = Y(ix + 1, iz), y01 = Y(ix, iz + 1), y11 = Y(ix + 1, iz + 1);
            return fx + fz <= 1 ? y00 + fx * (y10 - y00) + fz * (y01 - y00)
                                : y11 + (1 - fx) * (y01 - y11) + (1 - fz) * (y10 - y11);
        },
        ownBuildings: buildingGrid.get(ck(cx, cz)) || []     // budynki, których środek leży w tym chunku
    };

    const buildingsData = Buildings.generate(ctx);               // buildings.js
    const { foliage, trees: treeArr, flowers, bushes } = Plants.generate(ctx);    // plants.js
    const stones = Stones.generate(ctx);                                          // stones.js
    const cems = cemsNear(ox, oz);
    const graveyard = cems.length ? Graveyard.generate(ctx, cems) : null;         // graveyard.js

    const transfer = [vertices.buffer, colors.buffer, mats.buffer, indices.buffer, foliage.buffer, treeArr.buffer, flowers.buffer, bushes.buffer, stones.buffer].concat(Buildings.transferList(buildingsData));
    if (waterVertices) { transfer.push(waterVertices.buffer, waterIndices.buffer); }
    if (graveyard) transfer.push(graveyard.objs.buffer, graveyard.obs.buffer, graveyard.segs.buffer);

    return {
        data: {
            vertices, colors, mats, indices, foliage, trees: treeArr, flowers, bushes, stones, graveyard,
            waterVertices, waterIndices,
            buildings: buildingsData
        },
        transfer
    };
}
