// =====================================================================
//  WOAT - odchudzony format kafelka mapy (World of Adventures Tiles), wersja 1.
//  Ten plik działa i w Node (konwerter, testy), i w przeglądarce/grze (dekoder).
//
//  Kafelek = zwykły kafelek z=14 (jak w geo_service.js). Współrzędne w kafelku: liczby całkowite 0..4095 (1/4096 kafelka, ok. 0,4-0,6 m),
//  poza kafelkiem (do -MARGIN..4096+MARGIN) wolno, żeby drogi i obszary przy granicy zachodziły na sąsiada bez szwów.
//
//  Zawartość surowa (przed gzip):
//    [wersja u8=1]
//    BUDYNKI   varint n, potem n x 8 B:  x u16, y u16 (środek; budynek należy do kafelka ze swoim środkiem), hw u8 (połowa dłuższego boku, co 0,5 m),
//                                         kąt6|proporcje2 u8 (kąt dłuższego boku co 180/64 stopnia; proporcje 1 / 1,4 / 2 / 3), wysokość u8 (co 0,5 m, 0 = brak danych),
//                                         typ3|dach3|flagi2 u8
//    DROGI     varint n, potem n x: klasa u8 (bity 0-4 klasa, bit5 = jest szerokość), [szerokość u8, co 0,25 m], varint liczba punktów,
//                                    punkt 0 (zigzag varint x, y), kolejne punkty jako różnice (zigzag varint)
//    CIEKI     jak drogi (klasa = rodzaj cieku)
//    OBSZARY   varint n, potem n x: biom u8, varint liczba pierścieni, każdy: varint liczba punktów, punkt 0, różnice (pierścień domyka się sam, bez powtórzenia 1. punktu)
//  Plik regionu .woar (kafelek z=8 = 64x64 kafelków z=14): nagłówek + katalog + gzipowane kafelki; klient pobiera katalog i potem tylko potrzebne kafelki (Range).
// =====================================================================
(function (root) {
    const Z = 14, N = 1 << Z, EXT = 4096, MARGIN = 96;

    const HIGHWAY = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'pedestrian', 'track', 'cycleway', 'path', 'footway', 'bridleway', 'steps'];
    const HIGHWAY_ALIAS = { motorway_link: 'motorway', trunk_link: 'trunk', primary_link: 'primary', secondary_link: 'secondary', tertiary_link: 'tertiary', road: 'unclassified' };
    const WATERWAY = ['river', 'canal', 'stream', 'drain', 'ditch'];
    // biomy gry (biomes.js) i tag, który zwróci dokładnie ten biom z biomeFromTags()
    const BIOMES = ['forest', 'heap', 'quarry', 'rock', 'sand', 'wetland', 'scrub', 'farm', 'meadow', 'cemetery', 'park', 'industrial', 'urban', 'water'];
    const BIOME_TAG = { forest: ['landuse', 'forest'], heap: ['man_made', 'spoil_heap'], quarry: ['landuse', 'quarry'], rock: ['natural', 'bare_rock'], sand: ['natural', 'sand'], wetland: ['natural', 'wetland'], scrub: ['natural', 'scrub'], farm: ['landuse', 'farmland'], meadow: ['landuse', 'meadow'], cemetery: ['amenity', 'grave_yard'], park: ['landuse', 'grass'], industrial: ['landuse', 'industrial'], urban: ['landuse', 'residential'], water: ['natural', 'water'] };
    // Siatka gruntów w kafelku: GR x GR komórek (kod 0 = brak, 1.. = RASTER[kod-1]); kolejność = priorytet (mniejszy kod wygrywa), jak GROUND_ORDER w grze
    const RASTER = ['forest', 'wetland', 'scrub', 'farm', 'meadow', 'park', 'industrial', 'urban'];
    const GR = 64, CELLU = 4096 / GR;
    // podtypy (bity flags) rodzajów 6 i 7 -> dodatkowe tagi OSM (gra może je użyć do stylu; nieznane tagi są ignorowane)
    const SUB_TAG = { 6: [null, { amenity: 'pub' }, { craft: 'blacksmith' }, { amenity: 'marketplace' }], 7: [{ amenity: 'townhall' }, { amenity: 'school' }, { amenity: 'police' }, { amenity: 'hospital' }] };
    const KIND_TAG = ['yes', 'house', 'church', 'barn', 'commercial', 'shed', 'retail', 'civic'];   // 4 = duży publiczny (szkoła, szpital...), 6 = handel, 7 = urząd   // typ budynku -> tag building rozpoznawany przez Buildings.KINDS
    const ROOF = [null, 'flat', 'gabled', 'hipped', 'skillion', 'pyramidal', 'half-hipped'];
    const ASPECT = [1, 1.4, 2, 3];

    // ---------- współrzędne ----------
    const lonToX = (lon) => (lon + 180) / 360 * N;
    const latToY = (lat) => { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * N; };
    const xToLon = (x) => x / N * 360 - 180;
    const yToLat = (y) => 180 / Math.PI * Math.atan(Math.sinh(Math.PI - 2 * Math.PI * y / N));
    // ile metrów (rzeczywistych) ma jedna jednostka kafelka na szerokości kafelka ty
    const metersPerUnit = (ty) => 40075016.686 * Math.cos(yToLat(ty + 0.5) * Math.PI / 180) / N / EXT;

    // ---------- bajty ----------
    class Writer {
        constructor(n) { this.b = new Uint8Array(n || 256); this.n = 0; }
        _need(k) { if (this.n + k > this.b.length) { const nb = new Uint8Array(Math.max(this.b.length * 2, this.n + k)); nb.set(this.b.subarray(0, this.n)); this.b = nb; } }
        u8(v) { this._need(1); this.b[this.n++] = v; }
        u16(v) { this._need(2); this.b[this.n++] = v & 255; this.b[this.n++] = (v >> 8) & 255; }
        u32(v) { this._need(4); this.b[this.n++] = v & 255; this.b[this.n++] = (v >>> 8) & 255; this.b[this.n++] = (v >>> 16) & 255; this.b[this.n++] = (v >>> 24) & 255; }
        varint(v) { this._need(10); while (v >= 128) { this.b[this.n++] = (v % 128) | 128; v = Math.floor(v / 128); } this.b[this.n++] = v; }
        zz(v) { this.varint(v < 0 ? -2 * v - 1 : 2 * v); }
        bytes(u8) { this._need(u8.length); this.b.set(u8, this.n); this.n += u8.length; }
        out() { return this.b.subarray(0, this.n); }
    }
    class Reader {
        constructor(b) { this.b = b; this.p = 0; }
        u8() { return this.b[this.p++]; }
        u16() { const v = this.b[this.p] | (this.b[this.p + 1] << 8); this.p += 2; return v; }
        varint() { let r = 0, m = 1, x; do { x = this.b[this.p++]; r += (x & 127) * m; m *= 128; } while (x & 128); return r; }
        zz() { const v = this.varint(); return v % 2 === 0 ? v / 2 : -(v + 1) / 2; }
    }

    // linia / pierścień: liczba punktów, pierwszy punkt, różnice
    // Dokładność współrzędnych wektorowych (drogi, cieki, obszary): pełna (1/4096 kafelka) albo połowiczna (1/2048, ok. 0,8 m) - połowiczna daje krótsze liczby
    let HALF = false;
    const setHalf = (v) => { HALF = !!v; };
    function putPts(w, pts) {
        const n = pts.length / 2, k = HALF ? 0.5 : 1; w.varint(n);
        let px = 0, py = 0;
        for (let i = 0; i < n; i++) { const x = Math.round(pts[i * 2] * k), y = Math.round(pts[i * 2 + 1] * k); w.zz(x - px); w.zz(y - py); px = x; py = y; }
    }
    function getPts(r, half) {
        const n = r.varint(), pts = new Array(n * 2), m = (half === undefined ? HALF : half) ? 2 : 1;
        let px = 0, py = 0;
        for (let i = 0; i < n; i++) { px += r.zz(); py += r.zz(); pts[i * 2] = px * m; pts[i * 2 + 1] = py * m; }
        return pts;
    }

    // ---------- kodowanie / dekodowanie kafelka ----------
    // t = { buildings:[{x,y,hw,ang,asp,h,kind,roof,flags}], roads:[{cls,width,pts}], waterways:[...], areas:[{biome,rings:[pts]}] }  (wszystko liczby całkowite)
    // rekordy pojedynczo (konwerter składa kafelek z kawałków, bez trzymania obiektów w pamięci)
    function putBuilding(w, b) { w.u16(b.x); w.u16(b.y); w.u8(b.hw); w.u8((b.ang & 63) | ((b.asp & 3) << 6)); w.u8(b.h); w.u8((b.kind & 7) | ((b.roof & 7) << 3) | ((b.flags & 3) << 6)); }
    function putRoad(w, r) { const hasW = r.width > 0; w.u8((r.cls & 31) | (hasW ? 32 : 0)); if (hasW) w.u8(r.width); putPts(w, r.pts); }
    function putArea(w, a) { w.u8(a.biome); w.varint(a.rings.length); for (const ring of a.rings) putPts(w, ring); }
    // części: { nb, bw, nr, rw, nq, qw, na, aw } (liczby i Writery) -> surowy kafelek
    // Budynki: surowe rekordy 8 B (x u16, y u16, hw, kąt|proporcje, wysokość, rodzaj|dach|flagi) -> gęsty zapis w strumieniach:
    // 16 pasów po 256 jednostek w pionie (liczby), potem dla wszystkich budynków po kolei: przyrost x w pasie (varint), y w pasie (u8), hw, kąt|proporcje; mapa bitowa "ma dodatkowe dane" i dla tych: rodzaj|dach|flagi, wysokość.
    function encodeBuildings(raw) {
        const n = raw.length >> 3; if (!n) return new Uint8Array(0);
        const idx = new Array(n); for (let i = 0; i < n; i++) idx[i] = i;
        const X = (i) => raw[i * 8] | (raw[i * 8 + 1] << 8), Y = (i) => raw[i * 8 + 2] | (raw[i * 8 + 3] << 8);
        idx.sort((a, b) => (Y(a) >> 8) - (Y(b) >> 8) || X(a) - X(b) || Y(a) - Y(b));
        const counts = new Array(16).fill(0); for (let i = 0; i < n; i++) counts[Math.min(15, Y(i) >> 8)]++;
        const w = new Writer(n * 5 + 64);
        for (const c of counts) w.varint(c);
        let k = 0;
        for (let b = 0; b < 16; b++) { let px = 0; for (let j = 0; j < counts[b]; j++, k++) { const x = X(idx[k]); w.varint(x - px); px = x; } }
        for (let i = 0; i < n; i++) w.u8(Y(idx[i]) & 255);
        for (let i = 0; i < n; i++) w.u8(raw[idx[i] * 8 + 4]);
        for (let i = 0; i < n; i++) w.u8(raw[idx[i] * 8 + 5]);
        const bm = new Uint8Array((n + 7) >> 3), meta = [];
        for (let i = 0; i < n; i++) { const o = idx[i] * 8; if (raw[o + 6] || raw[o + 7]) { bm[i >> 3] |= 1 << (i & 7); meta.push(raw[o + 7], raw[o + 6]); } }
        w.bytes(bm); w.bytes(Uint8Array.from(meta));
        return w.out();
    }
    function decodeBuildings(r, n) {
        const out = [], counts = []; for (let b = 0; b < 16; b++) counts.push(r.varint());
        const xs = [], bands = [];
        for (let b = 0; b < 16; b++) { let px = 0; for (let j = 0; j < counts[b]; j++) { px += r.varint(); xs.push(px); bands.push(b); } }
        const yl = [], hw = [], aa = [];
        for (let i = 0; i < n; i++) yl.push(r.u8()); for (let i = 0; i < n; i++) hw.push(r.u8()); for (let i = 0; i < n; i++) aa.push(r.u8());
        const bm = []; for (let i = 0; i < ((n + 7) >> 3); i++) bm.push(r.u8());
        for (let i = 0; i < n; i++) {
            let tk = 0, h = 0; if (bm[i >> 3] & (1 << (i & 7))) { tk = r.u8(); h = r.u8(); }
            out.push({ x: xs[i], y: bands[i] * 256 + yl[i], hw: hw[i], ang: aa[i] & 63, asp: aa[i] >> 6, h, kind: tk & 7, roof: (tk >> 3) & 7, flags: tk >> 6 });
        }
        return out;
    }
    // tryb 0: brak; 1: cała siatka jednym kodem (+ u8 kod); 2: siatka 64x64, 3: siatka 32x32 - różnice względem komórki powyżej (mod 16), 2 komórki w bajcie
    function encodeRaster(codes) {
        const n = Math.round(Math.sqrt(codes.length));
        let uni = true; for (let i = 1; i < codes.length; i++) if (codes[i] !== codes[0]) { uni = false; break; }
        if (uni) return codes[0] === 0 ? new Uint8Array([0]) : new Uint8Array([1, codes[0]]);
        const out = new Uint8Array(1 + (codes.length >> 1)); out[0] = n === 32 ? 3 : 2;
        for (let i = 0; i < codes.length; i++) { const d = (codes[i] - (i >= n ? codes[i - n] : 0)) & 15; out[1 + (i >> 1)] |= (i & 1) ? d << 4 : d; }
        return out;
    }
    function decodeRaster(r) {
        const m = r.u8(); if (m === 0) return null;
        if (m === 1) { const c = new Uint8Array(GR * GR); c.fill(r.u8()); return c; }
        const n = m === 3 ? 32 : 64, codes = new Uint8Array(n * n);
        for (let i = 0; i < codes.length; i += 2) { const cur = r.u8(), d0 = cur & 15, d1 = cur >> 4; codes[i] = ((i >= n ? codes[i - n] : 0) + d0) & 15; codes[i + 1] = ((i + 1 >= n ? codes[i + 1 - n] : 0) + d1) & 15; }
        return codes;
    }
    // siatka (dowolny rozmiar n x n) -> prostokąty (poziome pasy łączone w pionie), współrzędne lokalne kafelka
    function rasterRects(codes) {
        const n = Math.round(Math.sqrt(codes.length)), CU = 4096 / n, out = []; let active = new Map();
        for (let row = 0; row <= n; row++) {
            const next = new Map();
            if (row < n) {
                let c = 0;
                while (c < n) {
                    const v = codes[row * n + c]; let e = c + 1; while (e < n && codes[row * n + e] === v) e++;
                    if (v) { const key = c + '_' + e + '_' + v, a = active.get(key); if (a) { active.delete(key); next.set(key, a); } else next.set(key, { code: v, x0: c, x1: e, y0: row, y1: row }); }
                    c = e;
                }
            }
            for (const a of active.values()) out.push(a);
            for (const a of next.values()) a.y1 = row + 1;
            active = next;
        }
        return out.map(a => ({ code: a.code, x0: a.x0 * CU, x1: a.x1 * CU, y0: a.y0 * CU, y1: a.y1 * CU }));
    }
    function assembleTile(p) {
        const benc = p.benc || encodeBuildings(p.bw.out());
        const renc = p.renc || (p.raster ? encodeRaster(p.raster) : new Uint8Array([0]));
        const w = new Writer(64 + benc.length + p.rw.n + p.qw.n + p.aw.n + renc.length);
        w.u8(HALF ? 4 : 3); w.varint(p.nb); w.bytes(benc); w.varint(p.nr); w.bytes(p.rw.out()); w.varint(p.nq); w.bytes(p.qw.out()); w.varint(p.na); w.bytes(p.aw.out()); w.bytes(renc);
        return w.out();
    }
    function encodeTile(t) {
        const p = { nb: t.buildings.length, bw: new Writer(), nr: t.roads.length, rw: new Writer(), nq: t.waterways.length, qw: new Writer(), na: t.areas.length, aw: new Writer(), raster: t.raster || null };
        for (const b of t.buildings) putBuilding(p.bw, b);
        for (const r of t.roads) putRoad(p.rw, r);
        for (const r of t.waterways) putRoad(p.qw, r);
        for (const a of t.areas) putArea(p.aw, a);
        return assembleTile(p);
    }
    function decodeTile(u8) {
        const r = new Reader(u8);
        const ver = r.u8(); if (ver !== 3 && ver !== 4) throw new Error('WOAT: nieznana wersja kafelka'); const half = ver === 4;
        const t = { buildings: [], roads: [], waterways: [], areas: [], raster: null };
        const nb = r.varint();
        if (nb) t.buildings = decodeBuildings(r, nb);
        for (const list of [t.roads, t.waterways]) {
            const n = r.varint();
            for (let i = 0; i < n; i++) { const c = r.u8(), width = (c & 32) ? r.u8() : 0; list.push({ cls: c & 31, width, pts: getPts(r, half) }); }
        }
        const na = r.varint();
        for (let i = 0; i < na; i++) { const biome = r.u8(), nr = r.varint(), rings = []; for (let k = 0; k < nr; k++) rings.push(getPts(r, half)); t.areas.push({ biome, rings }); }
        t.raster = decodeRaster(r);
        return t;
    }

    // czworokąt budynku (w jednostkach kafelka) z rekordu: 4 rogi w kolejności po obwodzie
    function buildingCorners(b, ty) {
        const k = metersPerUnit(ty), L = b.hw * 0.5 / k, S = L / ASPECT[b.asp];
        const th = b.ang * Math.PI / 64, c = Math.cos(th), s = Math.sin(th);   // kąt dłuższego boku w przestrzeni kafelka (y rośnie na południe)
        const ax = c * L, ay = s * L, bx = -s * S, by = c * S;
        return [b.x - ax - bx, b.y - ay - by, b.x + ax - bx, b.y + ay - by, b.x + ax + bx, b.y + ay + by, b.x - ax + bx, b.y - ay + by];
    }

    // Kafelek -> elementy w formacie Overpass (out geom), które rozumie OsmParser w grze: parser zostaje bez zmian
    // zoom (opcjonalnie): kafelek "przeglądowy" (minimapa) jest kafelkiem z=12 w tym samym układzie 0..4095
    function toElements(t, tx, ty, zoom) {
        const NZ = Math.pow(2, zoom || Z);
        const els = [], ll = (x, y) => ({ lat: 180 / Math.PI * Math.atan(Math.sinh(Math.PI - 2 * Math.PI * (ty + y / EXT) / NZ)), lon: (tx + x / EXT) / NZ * 360 - 180 });
        const idp = (zoom && zoom !== Z ? 'o' + zoom + '_' : 'w') + tx + '_' + ty + '_';
        let n = 0;
        for (const b of t.buildings) {
            const c = buildingCorners(b, ty), geo = [];
            for (let i = 0; i < 4; i++) geo.push(ll(c[i * 2], c[i * 2 + 1]));
            geo.push(geo[0]);
            const tags = { building: KIND_TAG[b.kind] || 'house' };
            const sub = SUB_TAG[b.kind] && SUB_TAG[b.kind][b.flags]; if (sub) Object.assign(tags, sub);
            if (b.h > 0) tags.height = String(b.h * 0.5);
            if (ROOF[b.roof]) tags['roof:shape'] = ROOF[b.roof];
            els.push({ type: 'way', id: idp + 'b' + (n++), tags, geometry: geo });
        }
        for (const r of t.roads) {
            const tags = { highway: HIGHWAY[r.cls] || 'residential' };
            if (r.width) tags.width = String(r.width * 0.25);
            els.push({ type: 'way', id: idp + 'r' + (n++), tags, geometry: ptsToLL(r.pts, ll) });
        }
        for (const r of t.waterways) {
            const tags = { waterway: WATERWAY[r.cls] || 'stream' };
            if (r.width) tags.width = String(r.width * 0.25);
            els.push({ type: 'way', id: idp + 'q' + (n++), tags, geometry: ptsToLL(r.pts, ll) });
        }
        for (const a of t.areas) {
            const bt = BIOME_TAG[BIOMES[a.biome]]; if (!bt) continue;
            const tags = {}; tags[bt[0]] = bt[1];
            const rings = a.rings.map(p => { const g = ptsToLL(p, ll); g.push(g[0]); return g; });
            if (rings.length === 1) els.push({ type: 'way', id: idp + 'a' + (n++), tags, geometry: rings[0] });
            else els.push({ type: 'relation', id: idp + 'a' + (n++), tags, members: rings.map(g => ({ type: 'way', role: 'outer', geometry: g })) });
        }
        if (t.raster) for (const q of rasterRects(t.raster)) {
            const bt = BIOME_TAG[RASTER[q.code - 1]]; if (!bt) continue;
            const tags = {}; tags[bt[0]] = bt[1];
            const g = [ll(q.x0, q.y0), ll(q.x1, q.y0), ll(q.x1, q.y1), ll(q.x0, q.y1)]; g.push(g[0]);
            els.push({ type: 'way', id: idp + 'g' + (n++), tags, geometry: g });
        }
        return els;
    }
    function ptsToLL(pts, ll) { const g = []; for (let i = 0; i < pts.length; i += 2) g.push(ll(pts[i], pts[i + 1])); return g; }

    // ---------- plik regionu (z=8) ----------
    // Nagłówek: 'WOAR' u8 wersja, 3 x 0, u32 liczba kafelków; katalog: n x (u16 numer kafelka w regionie, u32 offset, u32 długość); potem gzipowane kafelki.
    const DIR_ENTRY = 10, HEAD = 12;
    // Układ v2: numery 0..4095 = kafelki z14, 4096..4351 = uproszczone kafelki przeglądowe z12 (minimapa), po jednym na blok 4x4 kafelków (16x16 bloków w regionie).
    // Katalog jest zawsze posortowany po numerze, ale same dane leżą w kolejności "przestrzennej" (blok 4x4 w jednym kawałku, bloki po krzywej Mortona,
    // przeglądowe osobno na początku), więc okolica gracza to 1-3 zakresy bajtów zamiast kilkunastu.
    const OVW = 4096;
    const ovwIndex = (x12, y12) => OVW + (y12 & 15) * 16 + (x12 & 15);
    const morton = (x, y) => { let r = 0; for (let i = 0; i < 4; i++) r |= ((x >> i) & 1) << (2 * i) | ((y >> i) & 1) << (2 * i + 1); return r; };
    function layoutOrder(idx) {
        if (idx >= OVW) { const k = idx - OVW; return morton(k & 15, k >> 4); }
        const lx = idx & 63, ly = idx >> 6;
        return 1000 + morton(lx >> 2, ly >> 2) * 16 + (ly & 3) * 4 + (lx & 3);
    }
    function packRegion(entries, ver) {   // entries: [{ idx, blob }]; ver 2 = układ przestrzenny
        const dirList = entries.slice().sort((a, b) => a.idx - b.idx);
        const w = new Writer(HEAD + dirList.length * DIR_ENTRY + 1024);
        const off = new Map(); let o = HEAD + dirList.length * DIR_ENTRY;
        const dataList = ver >= 2 ? dirList.slice().sort((a, b) => layoutOrder(a.idx) - layoutOrder(b.idx)) : dirList;
        for (const e of dataList) { off.set(e.idx, o); o += e.blob.length; }
        w.u8(0x57); w.u8(0x4F); w.u8(0x41); w.u8(0x52); w.u8(ver || 1); w.u8(0); w.u8(0); w.u8(0); w.u32(dirList.length);
        for (const e of dirList) { w.u16(e.idx); w.u32(off.get(e.idx)); w.u32(e.blob.length); }
        for (const e of dataList) w.bytes(e.blob);
        return w.out();
    }
    // ile bajtów początku pliku trzeba pobrać, żeby mieć cały katalog (najwięcej 4096 kafelków + 256 przeglądowych)
    const DIR_PREFETCH = HEAD + (4096 + 256) * DIR_ENTRY;
    function readRegionDir(u8) {
        if (u8[0] !== 0x57 || u8[1] !== 0x4F || u8[2] !== 0x41 || u8[3] !== 0x52) throw new Error('WOAT: to nie plik regionu');
        const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), n = dv.getUint32(8, true), map = new Map();
        for (let i = 0; i < n; i++) { const o = HEAD + i * DIR_ENTRY; map.set(dv.getUint16(o, true), { offset: dv.getUint32(o + 2, true), length: dv.getUint32(o + 6, true) }); }
        map.ver = u8[4];
        return map;
    }
    const regionIndex = (tx, ty) => (ty & 63) * 64 + (tx & 63);
    const regionName = (tx, ty) => (tx >> 6) + '_' + (ty >> 6) + '.woar';

    const API = { Z, N, EXT, MARGIN, HIGHWAY, HIGHWAY_ALIAS, WATERWAY, BIOMES, BIOME_TAG, KIND_TAG, ROOF, ASPECT, lonToX, latToY, xToLon, yToLat, metersPerUnit, Writer, Reader, getPts, setHalf, RASTER, GR, CELLU, encodeRaster, decodeRaster, rasterRects, putBuilding, encodeBuildings, putRoad, putArea, assembleTile, encodeTile, decodeTile, buildingCorners, toElements, packRegion, readRegionDir, regionIndex, regionName, DIR_PREFETCH, OVW, ovwIndex, layoutOrder };
    if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.WOAT = API;
})(typeof self !== 'undefined' ? self : this);
