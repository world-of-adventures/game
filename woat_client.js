// =====================================================================
//  WoatClient - pobiera odchudzone kafelki mapy (format WOAT, woat.js) z chmury Cloudflare R2.
//  Jeden plik regionu (.woar, 64x64 kafelków z14) ma na początku katalog; z niego bierzemy położenie kafelka
//  i pobieramy TYLKO ten kafelek (nagłówek Range), rozpakowujemy gzip, dekodujemy i zamieniamy na elementy w formacie Overpass,
//  które rozumie OsmParser. Dzięki temu reszta gry nie wie, skąd przyszły dane.
//
//  tile(tx, ty) zwraca:  tablicę elementów (także pustą: w regionie nic nie ma)  |  null (chmura nie ma tego regionu: wtedy gra pyta Overpass)
//  i rzuca błąd przy awarii sieci (też wtedy gra spada na Overpass). Dane z chmury są publiczne (OSM), nie wysyłamy nic o graczu poza adresem pliku.
// =====================================================================
const WOAT_BASE = 'https://pub-4e8e4deb84e14fe7ade36a2c80f97421.r2.dev/v1/';   // po podłączeniu własnej domeny zmienić tutaj (jedno miejsce)

class WoatClient {
    constructor(base) {
        this.base = base || WOAT_BASE;
        this.dirs = new Map();                       // nazwa regionu -> Promise<{ map, full } | null>
        this.health = { fails: 0, until: 0 };        // po awarii sieci chwilę nie próbujemy (od razu Overpass), żeby gracz nie czekał podwójnie
        this.stats = { req: 0, net: 0, cache: 0, empty: 0, noRegion: 0, fail: 0, bytes: 0, ms: 0 };
        let off = false;
        try { off = /[?&]nowoat=1/.test(location.search) || localStorage.getItem('woat_off') === '1'; } catch (e) { }
        this.off = off;                              // wyłącznik do testów: adres gry z ?nowoat=1 (albo localStorage woat_off=1) = tylko Overpass
    }

    get available() {
        return !this.off && typeof WOAT !== 'undefined' && typeof DecompressionStream !== 'undefined' && Date.now() >= this.health.until;
    }

    async _fetch(url, range, timeoutMs) {
        const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), timeoutMs || 20000);
        try { return await fetch(url, { headers: range ? { Range: range } : {}, signal: ctl.signal }); }
        finally { clearTimeout(to); }
    }

    // katalog regionu (pobierany raz na sesję); null = chmura nie ma takiego regionu
    _regionDir(name) {
        let p = this.dirs.get(name);
        if (!p) {
            p = (async () => {
                const res = await this._fetch(this.base + name, 'bytes=0-' + (WOAT.DIR_PREFETCH - 1)); this.stats.req++;
                if (res.status === 404 || res.status === 403) return null;
                if (!(res.status === 200 || res.status === 206)) throw new Error('WOAT HTTP ' + res.status);
                const buf = new Uint8Array(await res.arrayBuffer());
                this.stats.bytes += buf.length;
                return { map: WOAT.readRegionDir(buf), full: res.status === 200 ? buf : null };   // 200 = serwer zignorował Range i dał cały plik
            })();
            p.catch(() => this.dirs.delete(name));    // błąd sieci nie zostaje w pamięci: następna próba pobierze katalog od nowa
            this.dirs.set(name, p);
        }
        return p;
    }

    async _gunzip(u8) {
        const ab = await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
        return new Uint8Array(ab);
    }

    // Pojedynczy kafelek / kafelek przeglądowy: żądania z tej samej chwili (kilkanaście ms) łączymy w jedną paczkę, żeby na starcie poszło jak najmniej żądań
    tile(tx, ty, cache) { return this._batch('tiles', [tx, ty], cache); }
    overview(x, y, cache) { return this._batch('overviews', [x, y], cache); }
    _batch(kind, c, cache) {
        this._pend = this._pend || { tiles: [], overviews: [] }; this._pendT = this._pendT || {};
        return new Promise((resolve, reject) => {
            this._pend[kind].push({ c, cache, resolve, reject });
            if (!this._pendT[kind]) this._pendT[kind] = setTimeout(() => {
                const list = this._pend[kind]; this._pend[kind] = []; this._pendT[kind] = 0;
                this[kind](list.map(x => x.c), list[0].cache).then(r => list.forEach((x, i) => x.resolve(r[i])), e => list.forEach(x => x.reject(e)));
            }, 15);
        });
    }

    // Kafelki z14: tablica elementów (też pusta) albo null (chmura nie ma regionu)
    async tiles(coords, cache) {
        const blobs = await this._blobs(coords.map(([tx, ty]) => ({ name: WOAT.regionName(tx, ty), idx: WOAT.regionIndex(tx, ty), key: `woat1:${tx}/${ty}` })), cache);
        return Promise.all(blobs.map(async (b, i) => b === null ? null : (b === 'empty' ? [] : WOAT.toElements(WOAT.decodeTile(await this._gunzip(b)), coords[i][0], coords[i][1]))));
    }

    // Kafelki przeglądowe z12 (minimapa): gotowe, małe, jeden na blok. 'stary' = plik regionu w starym układzie (bez nich): wtedy gra składa minimapę z kafelków z14.
    async overviews(coords, cache) {
        const blobs = await this._blobs(coords.map(([x, y]) => ({ name: WOAT.regionName(x * 4, y * 4), idx: WOAT.ovwIndex(x, y), key: `woat2:${x}/${y}`, ovw: true })), cache);
        return Promise.all(blobs.map(async (b, i) => b === null ? null : b === 'old' ? 'stary' : (b === 'empty' ? [] : WOAT.toElements(WOAT.decodeTile(await this._gunzip(b)), coords[i][0], coords[i][1], 12))));
    }

    // Wspólne pobieranie: items [{name, idx, key, ovw}] -> dla każdego: Uint8Array (gzip) | 'empty' | null (brak regionu) | 'old' (region w starym układzie, tylko dla ovw).
    // Zakresy bajtów leżące blisko siebie (do GAP bajtów przerwy) idą jednym żądaniem.
    async _blobs(items, cache) {
        if (!this.available) throw new Error('WOAT wyłączony lub odpoczywa');
        const GAP = 32 * 1024, t0 = performance.now(), res = new Array(items.length).fill(undefined);
        try {
            await Promise.all(items.map(async (it, i) => {
                const c = cache ? await cache.get(it.key) : null;
                if (c && Date.now() - c.t < 30 * 24 * 3600 * 1000) { this.stats.cache++; res[i] = c.empty ? 'empty' : c.gz; }
            }));
            const need = items.map((c, i) => i).filter(i => res[i] === undefined);
            const names = [...new Set(need.map(i => items[i].name))];
            const dirs = new Map(await Promise.all(names.map(async n => [n, await this._regionDir(n)])));
            const byRegion = new Map();
            for (const i of need) {
                const it = items[i], dir = dirs.get(it.name);
                if (dir === null) { this.stats.noRegion++; res[i] = null; continue; }
                if (it.ovw && !(dir.map.ver >= 2)) { res[i] = 'old'; continue; }
                const e = dir.map.get(it.idx);
                if (!e) { this.stats.empty++; res[i] = 'empty'; if (cache) cache.put(it.key, { t: Date.now(), empty: true }); continue; }
                if (!byRegion.has(it.name)) byRegion.set(it.name, []);
                byRegion.get(it.name).push({ i, offset: e.offset, end: e.offset + e.length });
            }
            const jobs = [];
            for (const [name, list] of byRegion) {
                list.sort((a, b) => a.offset - b.offset);
                let grp = null;
                for (const it of list) { if (grp && it.offset - grp.end <= GAP) { grp.items.push(it); grp.end = it.end; } else { grp = { name, start: it.offset, end: it.end, items: [it] }; jobs.push(grp); } }
            }
            await Promise.all(jobs.map(async g => {
                const dir = dirs.get(g.name); let buf, base = g.start;
                if (dir.full) { buf = dir.full; base = 0; }
                else {
                    const r = await this._fetch(this.base + g.name, `bytes=${g.start}-${g.end - 1}`);
                    this.stats.req++;
                    if (r.status === 206) buf = new Uint8Array(await r.arrayBuffer());
                    else if (r.status === 200) { buf = new Uint8Array(await r.arrayBuffer()); base = 0; }
                    else throw new Error('WOAT HTTP ' + r.status);
                }
                for (const it of g.items) {
                    res[it.i] = buf.slice(it.offset - base, it.end - base);
                    this.stats.net++; this.stats.bytes += it.end - it.offset;
                    if (cache) cache.put(items[it.i].key, { t: Date.now(), gz: res[it.i] });
                }
            }));
            this.health.fails = 0;
            this.stats.ms += performance.now() - t0;
            return res;
        } catch (e) {
            this.stats.fail++;
            this.health.fails++;
            this.health.until = Date.now() + Math.min(60000, 4000 * Math.pow(2, this.health.fails - 1));
            throw e;
        }
    }

    report() {
        const s = this.stats;
        return `WOAT (chmura): żądań ${s.req}, kafelków z sieci ${s.net}, z cache ${s.cache}, puste ${s.empty}, brak regionu ${s.noRegion}, błędy ${s.fail}, pobrano ${(s.bytes / 1024).toFixed(0)} KB${this.off ? ' [WYŁĄCZONY]' : ''}`;
    }
}
