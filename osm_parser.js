// =====================================================================
//  OsmParser - zamienia surowe elementy z Overpass (tagi + punkty lat/lon)
//  na obiekty, które rozumie gra (metry od punktu startu, szerokości, wysokości, biomy).
//
//  Wejście:  tablica elementów OSM (wynik GeoService.fetchOsmForTile)
//  Wyjście:  { roads, buildings, waterways, areas } - gotowe do wysłania do terrain_worker.js
//
//  Pobieraniem danych zajmuje się geo_service.js, a rodzaje terenów są w biomes.js.
// =====================================================================

const ROAD_WIDTH = {
    motorway: 12, trunk: 11, primary: 10, secondary: 9, tertiary: 8,
    unclassified: 6, residential: 6, living_street: 5, service: 4,
    pedestrian: 4, track: 3.5, cycleway: 2.5, path: 1.8, footway: 1.8,
    bridleway: 2, steps: 1.5
};
const SKIP_HIGHWAY = new Set(['proposed', 'construction', 'abandoned', 'razed']);
const WATERWAY_WIDTH = { river: 10, canal: 7, stream: 3, drain: 2.5, ditch: 2.5 };

class OsmParser {
    // geo - obiekt z metodą latlonToM(lat, lon) -> {x, z} (GeoService)
    constructor(geo) {
        this.geo = geo;
        this.seenWays = new Set();    // deduplikacja dróg/budynków przecinających granice kafelków
        this.seenAreas = new Set();   // to samo dla obszarów i cieków
    }

    // Nowy świat (szybka podróż): bez tego element widziany wcześniej byłby pominięty, więc po powrocie w to samo miejsce nie byłoby w nim dróg, budynków ani wody
    reset() { this.seenWays.clear(); this.seenAreas.clear(); }

    static clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
    static samePt(a, b) { return a.lat === b.lat && a.lon === b.lon; }

    parse(elements) {
        const res = this._roadsAndBuildings(elements);
        res.areas = [];
        res.waterways = [];

        for (const el of elements) {
            const tags = el.tags || {};
            const biome = biomeFromTags(tags);
            const isWaterway = el.type === 'way' && !biome && !!WATERWAY_WIDTH[tags.waterway];
            if (!biome && !isWaterway) continue;

            const id = el.type + el.id;
            if (this.seenAreas.has(id)) continue;
            this.seenAreas.add(id);

            if (el.type === 'relation') {
                if (!el.members) continue;
                const outer = [], inner = [];
                for (const m of el.members) {
                    if (m.type !== 'way' || !m.geometry || m.geometry.length < 2) continue;
                    (m.role === 'inner' ? inner : outer).push(m.geometry);
                }
                // wszystkie pierścienie w jednym obszarze: reguła parzysty-nieparzysty robi z inner dziury
                const a = this._makeArea(biome, [...OsmParser.stitchRings(outer), ...OsmParser.stitchRings(inner)]);
                if (a) res.areas.push(a);

            } else if (el.type === 'way' && el.geometry && el.geometry.length >= 2) {
                if (biome) {
                    const g = el.geometry;
                    if (g.length >= 4 && OsmParser.samePt(g[0], g[g.length - 1])) {
                        const a = this._makeArea(biome, [g]);
                        if (a) res.areas.push(a);
                    }
                } else {
                    if (tags.tunnel === 'yes' || tags.tunnel === 'culvert' || tags.covered === 'yes') continue;
                    const w = parseFloat(tags.width);
                    const width = w > 0 ? OsmParser.clamp(w, 2, 40) : WATERWAY_WIDTH[tags.waterway];
                    const points = el.geometry.map(p => this.geo.latlonToM(p.lat, p.lon));
                    res.waterways.push({ points, width });
                }
            }
        }
        return res;
    }

    // ---------- Szerokość drogi z tagów ----------
    static roadWidth(tags) {
        const w = parseFloat(tags.width);
        if (w > 0) return OsmParser.clamp(w, 1.5, 25);
        const lanes = parseInt(tags.lanes, 10);
        if (lanes > 0) return OsmParser.clamp(lanes * 3.2, 3, 25);
        return ROAD_WIDTH[tags.highway] || 5;
    }

    // ---------- Drogi i budynki ----------
    _roadsAndBuildings(elements) {
        const roads = [];
        const buildings = [];

        for (const el of elements) {
            if (!el.geometry || el.geometry.length < 2) continue;
            const id = el.type + el.id;
            if (this.seenWays.has(id)) continue;
            this.seenWays.add(id);
            const tags = el.tags || {};

            if (tags.building && tags.building !== 'no') {
                const poly = el.geometry.map(p => this.geo.latlonToM(p.lat, p.lon));
                const a = poly[0], b = poly[poly.length - 1];
                if (poly.length > 1 && Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.z - b.z) < 1e-6) poly.pop();
                if (poly.length < 3) continue;

                let cx = 0, cz = 0;
                for (const p of poly) { cx += p.x; cz += p.z; }
                cx /= poly.length;
                cz /= poly.length;

                const pts = [];
                let r = 0;
                for (const p of poly) {
                    const lx = p.x - cx, lz = p.z - cz;
                    pts.push(lx, lz);
                    r = Math.max(r, Math.hypot(lx, lz));
                }
                if (r < 1.0) continue;

                let h = parseFloat(tags.height);
                if (!(h > 0)) {
                    const levels = parseFloat(tags['building:levels']);
                    h = levels > 0 ? levels * 3 + 1 : 7;
                }
                buildings.push({ cx, cz, pts, h: OsmParser.clamp(h, 3, 120), r, k: tags.building, rs: tags['roof:shape'], bc: tags['building:colour'] });

            } else if (tags.highway) {
                if (SKIP_HIGHWAY.has(tags.highway) || tags.tunnel === 'yes') continue;
                const points = el.geometry.map(p => this.geo.latlonToM(p.lat, p.lon));
                roads.push({ points, width: OsmParser.roadWidth(tags) });
            }
        }
        return { roads, buildings };
    }

    // ---------- Obszary (woda, las, użytki) ----------

    // Skleja kawałki linii (członkowie relacji multipolygon) w zamknięte pierścienie.
    // Pierścienie niedomknięte (dane przycięte przez OSM) są pomijane.
    static stitchRings(segments) {
        const same = OsmParser.samePt;
        const pool = segments.map(s => s.slice());
        const rings = [];
        while (pool.length) {
            let cur = pool.pop();
            let guard = 0;
            while (!same(cur[0], cur[cur.length - 1]) && pool.length && guard++ < 100000) {
                const end = cur[cur.length - 1];
                let idx = -1, rev = false;
                for (let i = 0; i < pool.length; i++) {
                    const s = pool[i];
                    if (same(s[0], end)) { idx = i; break; }
                    if (same(s[s.length - 1], end)) { idx = i; rev = true; break; }
                }
                if (idx < 0) break;
                const s = pool.splice(idx, 1)[0];
                if (rev) s.reverse();
                cur = cur.concat(s.slice(1));
            }
            if (cur.length >= 4 && same(cur[0], cur[cur.length - 1])) rings.push(cur);
        }
        return rings;
    }

    // Pierścienie (lat/lon) -> obszar w metrach z obwiednią
    _makeArea(kind, ringsLL) {
        const rings = [];
        let minx = Infinity, minz = Infinity, maxx = -Infinity, maxz = -Infinity;
        for (const ring of ringsLL) {
            if (ring.length < 4) continue;
            const flat = new Float32Array(ring.length * 2);
            for (let i = 0; i < ring.length; i++) {
                const m = this.geo.latlonToM(ring[i].lat, ring[i].lon);
                flat[i * 2] = m.x;
                flat[i * 2 + 1] = m.z;
                if (m.x < minx) minx = m.x;
                if (m.x > maxx) maxx = m.x;
                if (m.z < minz) minz = m.z;
                if (m.z > maxz) maxz = m.z;
            }
            rings.push(flat);
        }
        if (!rings.length) return null;
        return { kind, rings, bbox: [minx, minz, maxx, maxz] };
    }
}
