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
        this.stats = { net: 0, cache: 0, empty: 0, noRegion: 0, fail: 0, bytes: 0, ms: 0 };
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
                const res = await this._fetch(this.base + name, 'bytes=0-' + (WOAT.DIR_PREFETCH - 1));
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

    async tile(tx, ty, cache) {
        if (!this.available) throw new Error('WOAT wyłączony lub odpoczywa');
        const key = `woat1:${tx}/${ty}`;
        const t0 = performance.now();
        try {
            let gz = null, empty = false;
            const c = cache ? await cache.get(key) : null;
            if (c && Date.now() - c.t < 30 * 24 * 3600 * 1000) { this.stats.cache++; if (c.empty) empty = true; else gz = c.gz; }
            if (!empty && !gz) {
                const dir = await this._regionDir(WOAT.regionName(tx, ty));
                if (dir === null) { this.stats.noRegion++; return null; }
                const e = dir.map.get(WOAT.regionIndex(tx, ty));
                if (!e) { empty = true; this.stats.empty++; if (cache) cache.put(key, { t: Date.now(), empty: true }); }
                else {
                    if (dir.full) gz = dir.full.slice(e.offset, e.offset + e.length);
                    else {
                        const res = await this._fetch(this.base + WOAT.regionName(tx, ty), `bytes=${e.offset}-${e.offset + e.length - 1}`);
                        if (res.status === 206) gz = new Uint8Array(await res.arrayBuffer());
                        else if (res.status === 200) { const all = new Uint8Array(await res.arrayBuffer()); gz = all.slice(e.offset, e.offset + e.length); }
                        else throw new Error('WOAT HTTP ' + res.status);
                    }
                    this.stats.net++; this.stats.bytes += gz.length;
                    if (cache) cache.put(key, { t: Date.now(), gz });
                }
            }
            this.health.fails = 0;
            if (empty) return [];
            const els = WOAT.toElements(WOAT.decodeTile(await this._gunzip(gz)), tx, ty);
            this.stats.ms += performance.now() - t0;
            return els;
        } catch (e) {
            this.stats.fail++;
            this.health.fails++;
            this.health.until = Date.now() + Math.min(60000, 4000 * Math.pow(2, this.health.fails - 1));
            throw e;
        }
    }

    report() {
        const s = this.stats;
        return `WOAT (chmura): z sieci ${s.net}, z cache ${s.cache}, puste ${s.empty}, brak regionu ${s.noRegion}, błędy ${s.fail}, pobrano ${(s.bytes / 1024).toFixed(0)} KB${this.off ? ' [WYŁĄCZONY]' : ''}`;
    }
}
