class GeoService {
    constructor() {
        // UWAGA: ogranicz ten klucz w panelu MapTiler do swojej domeny (Allowed HTTP origins)
        this.MAPTILER_KEY = "YsDJQbCc4DS9kFq4a06G";
        // Punkt zerowy świata (0,0). Ustawiany przez setOrigin(); wartości poniżej to pozycja awaryjna,
        // używana, gdy nie da się ustalić pozycji GPS gracza.
        this.DEFAULT_LAT = 50.056264;
        this.DEFAULT_LON = 18.448837;
        this.START_LAT = this.DEFAULT_LAT;
        this.START_LON = this.DEFAULT_LON;

        this.m_per_lat = 111132.0;
        this.m_per_lon = 111320.0 * Math.cos(this.degToRad(this.START_LAT));

        // Wynik testu z telefonu (2026-12-17): działał tylko openstreetmap.fr; overpass-api.de dawał 502, private.coffee (= dawny kumi) XML zamiast danych,
        // maps.mail.ru/openstreetmap.ru przekraczały czas, osm.jp blokował CORS. Kolejność nie jest ważna: i tak wybieramy po stanie zdrowia (_orderedHosts).
        this.OVERPASS_HOSTS = [
            'https://overpass.openstreetmap.fr/api/interpreter',
            'https://overpass-api.de/api/interpreter',
            'https://overpass.private.coffee/api/interpreter'
        ];
        this._health = {};        // host -> { fails (z rzędu), until (do kiedy odpoczywa), ewma (średni czas ms) }
        this.hostStats = {};      // host -> { ok, fail, ms, last } (dziennik)
        this._overpassChain = Promise.resolve(); // zapytania do Overpass idą jedno po drugim
        this._dbPromise = null;
        // Mapa najpierw z chmury (kafelki WOAT na Cloudflare R2). Overpass tylko awaryjnie: gdy chmura nie ma regionu albo nie odpowiada.
        this.woat = (typeof WoatClient !== 'undefined') ? new WoatClient() : null;

        // Statystyki skąd przyszły dane (pokazywane w debugu): cache = IndexedDB, net = sieć
        this.stats = { terrainCache: 0, terrainNet: 0, osmCache: 0, osmNet: 0, db: '?' };
    }

    // Wspólny punkt zerowy regionu. Roślinność i kamienie są losowane od numeru chunka liczonego od punktu zerowego,
    // więc wszyscy gracze z tej samej okolicy MUSZĄ mieć identyczny punkt zerowy - inaczej każdy widziałby inny las.
    // Dlatego świat jest podzielony na siatkę regionów (0.2° szer., szerokość w stopniach dobrana do szerokości geograficznej: ok. 22 x 22 km),
    // a punktem zerowym jest środek regionu, w którym stoi gracz. UWAGA: te stałe i wzór muszą być takie same na serwerze.
    regionOrigin(lat, lon) {
        const LAT_STEP = 0.2;
        const i = Math.floor(lat / LAT_STEP);
        const r6 = (v) => Math.round(v * 1e6) / 1e6;
        const midLat = (i + 0.5) * LAT_STEP;
        // szerokość regionu w stopniach dobrana do szerokości geograficznej, żeby region miał wszędzie ok. 22 x 22 km
        const lonStep = Math.min(3, Math.round(LAT_STEP / Math.max(0.05, Math.cos(this.degToRad(midLat))) * 1000) / 1000);
        const j = Math.floor(lon / lonStep);
        return { lat: r6(midLat), lon: r6((j + 0.5) * lonStep), key: i + ',' + j };
    }

    // Zmienia punkt zerowy świata (wołać przed utworzeniem HeightField, workera i parsowaniem OSM)
    setOrigin(lat, lon, key) {
        this.regionKey = key || '';
        this.START_LAT = lat;
        this.START_LON = lon;
        this.m_per_lon = 111320.0 * Math.cos(this.degToRad(lat));
    }

    // Odległość w metrach między dwoma punktami (przybliżenie płaskie, wystarczające na kilkadziesiąt km)
    distanceM(lat1, lon1, lat2, lon2) {
        const dx = (lon2 - lon1) * 111320.0 * Math.cos(this.degToRad((lat1 + lat2) / 2));
        const dz = (lat2 - lat1) * 111132.0;
        return Math.hypot(dx, dz);
    }

    // Ustala pozycję gracza: GPS -> ostatnia zapamiętana -> pozycja domyślna.
    // Zawsze się rozstrzyga (nigdy nie odrzuca): { lat, lon, accuracy, source: 'gps'|'saved'|'default', note }
    locate(timeoutMs = 12000) {
        const LAST_KEY = 'geo_lastpos_v1';
        const fallback = (note) => {
            try {
                const v = JSON.parse(localStorage.getItem(LAST_KEY));
                if (v && isFinite(v.lat) && isFinite(v.lon)) return { lat: v.lat, lon: v.lon, accuracy: null, source: 'saved', note };
            } catch (e) {}
            return { lat: this.DEFAULT_LAT, lon: this.DEFAULT_LON, accuracy: null, source: 'default', note };
        };
        return new Promise((resolve) => {
            if (!('geolocation' in navigator)) return resolve(fallback('brak obsługi GPS w przeglądarce'));
            let done = false;
            const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
            const timer = setTimeout(() => finish(fallback('przekroczono czas oczekiwania na GPS')), timeoutMs + 2000);
            navigator.geolocation.getCurrentPosition(
                (p) => {
                    const r = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, source: 'gps', note: '' };
                    try { localStorage.setItem(LAST_KEY, JSON.stringify({ lat: r.lat, lon: r.lon })); } catch (e) {}
                    finish(r);
                },
                (err) => finish(fallback(err && err.code === 1 ? 'brak zgody na lokalizację' : (err && err.message) || 'błąd GPS')),
                { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30000 }
            );
        });
    }

    degToRad(deg) { return deg * Math.PI / 180.0; }
    radToDeg(rad) { return rad * 180.0 / Math.PI; }

    latlonToM(lat, lon) {
        return {
            x: (lon - this.START_LON) * this.m_per_lon,
            z: (this.START_LAT - lat) * this.m_per_lat
        };
    }

    // Odwrotność latlonToM: metry świata -> współrzędne geograficzne (do wymiany pozycji w multiplayerze)
    mToLatLon(x, z) {
        return {
            lat: this.START_LAT - z / this.m_per_lat,
            lon: this.START_LON + x / this.m_per_lon
        };
    }

    // Granice kafelka (lat/lon)
    tileBounds(tx, ty, zoom = 14) {
        const n = Math.pow(2, zoom);
        const lon = x => x / n * 360 - 180;
        const lat = y => this.radToDeg(Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))));
        return { north: lat(ty), south: lat(ty + 1), west: lon(tx), east: lon(tx + 1) };
    }

    // ---------- Cache w IndexedDB (kafelki i OSM nie pobierają się drugi raz) ----------
    _db() {
        if (!this._dbPromise) {
            this._dbPromise = new Promise(resolve => {
                try {
                    const rq = indexedDB.open('geo-cache', 1);
                    rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
                    rq.onsuccess = () => { this.stats.db = 'ok'; resolve(rq.result); };
                    rq.onerror = () => { this.stats.db = 'BŁĄD'; resolve(null); };
                } catch (e) { this.stats.db = 'BRAK'; resolve(null); }
            });
        }
        return this._dbPromise;
    }

    async cacheGet(key) {
        const db = await this._db();
        if (!db) return null;
        return new Promise(resolve => {
            try {
                const rq = db.transaction('kv').objectStore('kv').get(key);
                rq.onsuccess = () => resolve(rq.result === undefined ? null : rq.result);
                rq.onerror = () => resolve(null);
            } catch (e) { resolve(null); }
        });
    }

    async cachePut(key, value) {
        const db = await this._db();
        if (!db) return;
        try { db.transaction('kv', 'readwrite').objectStore('kv').put(value, key); } catch (e) { /* cache jest opcjonalny */ }
    }

    async _fetch(url, options = {}, timeoutMs = 30000) {
        const ctrl = new AbortController();
        const id = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
            return await fetch(url, { ...options, signal: ctrl.signal });
        } finally {
            clearTimeout(id);
        }
    }

    // ---------- Teren (MapTiler terrain-rgb-v2) ----------
    async fetchTerrainTile(tx, ty, zoom = 14) {
        const cacheKey = `terrain:${zoom}/${tx}/${ty}`;
        let blob = await this.cacheGet(cacheKey);

        if (!(blob instanceof Blob)) {
            const url = `https://api.maptiler.com/tiles/terrain-rgb-v2/${zoom}/${tx}/${ty}.webp?key=${this.MAPTILER_KEY}`;
            const res = await this._fetch(url, {}, 20000);
            if (!res.ok) throw new Error(`MapTiler HTTP ${res.status} (${zoom}/${tx}/${ty})`);
            blob = await res.blob();
            this.cachePut(cacheKey, blob);
            this.stats.terrainNet++;
            console.log(`[GeoService] teren ${zoom}/${tx}/${ty}: z SIECI`);
        } else {
            this.stats.terrainCache++;
            console.log(`[GeoService] teren ${zoom}/${tx}/${ty}: z CACHE`);
        }

        let bmp;
        try {
            bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
        } catch (e) {
            bmp = await createImageBitmap(blob);
        }

        const canvas = new OffscreenCanvas(bmp.width, bmp.height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bmp, 0, 0);
        const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data;

        const heights = new Float32Array(bmp.width * bmp.height);
        for (let i = 0; i < heights.length; i++) {
            heights[i] = -10000.0 + (d[i * 4] * 65536.0 + d[i * 4 + 1] * 256.0 + d[i * 4 + 2]) * 0.1;
        }
        const size = bmp.width;
        if (bmp.close) bmp.close();
        return { tx, ty, size, heights };
    }

    // ---------- OSM (Overpass) dla całego kafelka ----------
    async fetchOsmForTile(tx, ty, zoom = 14) {
        // 1) chmura Cloudflare (szybka, bez limitów Overpass); null = region nieobsłużony, wyjątek = awaria: wtedy stara ścieżka poniżej
        if (this.woat && zoom === 14 && this.woat.available) {
            try {
                const els = await this.woat.tile(tx, ty, { get: k => this.cacheGet(k), put: (k, v) => this.cachePut(k, v) });
                if (els) { this.stats.osmWoat = (this.stats.osmWoat || 0) + 1; return els; }
            } catch (e) { console.warn('[GeoService] WOAT', tx, ty, e && e.message || e); }
        }
        const cacheKey = `osm3:${zoom}/${tx}/${ty}`;   // osm3 = zapytanie z użytkami (stary cache pominięty)
        const cached = await this.cacheGet(cacheKey);
        if (cached && cached.elements && Date.now() - cached.t < 7 * 24 * 3600 * 1000) {
            this.stats.osmCache++;
            console.log(`[GeoService] OSM ${zoom}/${tx}/${ty}: z CACHE`);
            return cached.elements;
        }

        const b = this.tileBounds(tx, ty, zoom);
        const bbox = `${b.south},${b.west},${b.north},${b.east}`;
        // Zapytanie dzielone na 3 części (drogi / budynki / reszta: wody, lasy, użytki): mniejsze rzadziej kończą się przekroczeniem czasu
        // i mogą iść równolegle do różnych serwerów. Relacje (multipolygony) potrzebne dla dużych jezior i lasów - ich krawędzie są w członkach relacji.
        const wrap = (inner) => `[out:json][timeout:90];(` + inner + `);out geom;`;
        const roads = wrap(`way["highway"](${bbox});`), buildings = wrap(`way["building"](${bbox});`);
        const rest = wrap(
            `way["waterway"~"^(river|stream|canal|drain|ditch)$"](${bbox});` +
            `way["natural"="water"](${bbox});` +
            `way["landuse"="reservoir"](${bbox});` +
            `way["waterway"="riverbank"](${bbox});` +
            `way["natural"="wood"](${bbox});` +
            `way["landuse"="forest"](${bbox});` +
            `relation["natural"="water"](${bbox});` +
            `relation["natural"="wood"](${bbox});` +
            `relation["landuse"="forest"](${bbox});` +
            // pokrycie terenu: hałdy, użytki, zabudowa, krzaki, bagna, skały, piasek
            `way["man_made"="spoil_heap"](${bbox});` +
            `way["landuse"~"^(landfill|quarry|farmland|farmyard|meadow|grass|village_green|recreation_ground|cemetery|orchard|vineyard|allotments|residential|industrial|commercial|retail|brownfield)$"](${bbox});way["amenity"="grave_yard"](${bbox});relation["amenity"="grave_yard"](${bbox});relation["landuse"="cemetery"](${bbox});` +
            `way["natural"~"^(scrub|heath|grassland|wetland|bare_rock|scree|sand|beach)$"](${bbox});` +
            `relation["man_made"="spoil_heap"](${bbox});` +
            `relation["landuse"~"^(landfill|quarry|farmland|meadow|residential|industrial)$"](${bbox});` +
            `relation["natural"~"^(scrub|heath|grassland|wetland|bare_rock|sand)$"](${bbox});`
        );

        const elements = await this._overpassQueued(() => this._overpassParts([roads, buildings, rest]));
        this.cachePut(cacheKey, { t: Date.now(), elements });
        this.stats.osmNet++;
        console.log(`[GeoService] OSM ${zoom}/${tx}/${ty}: z SIECI`);
        return elements;
    }

    // Wkłada do cache gotowe dane OSM kafelków (np. paczka od serwera dla szybkiej podróży) - fetchOsmForTile weźmie je zamiast pytać Overpass
    async primeOsm(zoom, tiles) {
        for (const t of tiles || []) if (t && Number.isFinite(t.tx) && Number.isFinite(t.ty) && Array.isArray(t.elements)) await this.cachePut(`osm3:${zoom}/${t.tx}/${t.ty}`, { t: Date.now(), elements: t.elements });
    }

    // Jak primeOsm, ale dla minimapy (ovw1, z12) i miejscowości (plc1, z11): paczka od serwera zawiera i je, żeby mapa nie czekała na Overpass
    async primeExtra(prefix, part) {
        if (!part || !Number.isFinite(part.z)) return;
        for (const t of part.tiles || []) if (t && Number.isFinite(t.tx) && Number.isFinite(t.ty) && Array.isArray(t.elements)) await this.cachePut(`${prefix}:${part.z}/${t.tx}/${t.ty}`, { t: Date.now(), elements: t.elements });
    }

    // ---------- Uproszczony OSM dla mapy (duży kafelek, tylko woda, lasy, osiedla i główne drogi) ----------
    // Mapa z chmury: kafelek z12 to 4x4 kafelków z14. Bierzemy z nich tylko to, co rysuje minimapa (główne drogi, rzeki, woda, lasy, zabudowa, przemysł, pola).
    // null = chmura nie ma któregoś regionu (wtedy Overpass), wyjątek = awaria sieci.
    async _overviewFromWoat(tx, ty, zoom) {
        if (zoom !== 12 || !this.woat || !this.woat.available) return null;
        const cache0 = { get: k => this.cacheGet(k), put: (k, v) => this.cachePut(k, v) };
        // najpierw gotowy, uproszczony kafelek przeglądowy (1 mały blob); 'stary' = region w starym układzie: składamy z 16 kafelków poniżej
        const ov = await this.woat.overview(tx, ty, cache0);
        if (ov === null) return null;
        if (ov !== 'stary') return ov;
        const ck = `ovw2:${zoom}/${tx}/${ty}`, cached = await this.cacheGet(ck);
        if (cached && cached.elements && Date.now() - cached.t < 14 * 24 * 3600 * 1000) return cached.elements;
        const ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']), LAND = new Set(['forest', 'residential', 'industrial', 'farmland']);
        const keep = (e) => { const g = e.tags || {};
            if (g.highway) return ROADS.has(g.highway);
            if (g.waterway) return g.waterway === 'river' || g.waterway === 'canal';
            return g.natural === 'water' || LAND.has(g.landuse); };
        const jobs = []; for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 4; dx++) jobs.push([tx * 4 + dx, ty * 4 + dy]);
        const cache = { get: k => this.cacheGet(k), put: (k, v) => this.cachePut(k, v) };
        const all = await this.woat.tiles(jobs, cache);       // 16 kafelków: sąsiedzi z jednego wiersza idą jednym żądaniem
        if (all.some(x => x === null)) return null;
        const out = [];
        for (const els of all) for (const e of els) if (e.id.indexOf('_g') < 0 && keep(e)) out.push(e);
        this.cachePut(ck, { t: Date.now(), elements: out });
        return out;
    }

    async fetchOverviewForTile(tx, ty, zoom = 12) {
        try { const w = await this._overviewFromWoat(tx, ty, zoom); if (w) return w; } catch (e) { console.warn('[GeoService] WOAT minimapa', tx, ty, e && e.message || e); }
        const cacheKey = `ovw1:${zoom}/${tx}/${ty}`;
        const cached = await this.cacheGet(cacheKey);
        if (cached && cached.elements && Date.now() - cached.t < 14 * 24 * 3600 * 1000) return cached.elements;
        const b = this.tileBounds(tx, ty, zoom);
        const bbox = `${b.south},${b.west},${b.north},${b.east}`;
        const query = `[out:json][timeout:120];(` +
            `way["highway"~"^(motorway|trunk|primary|secondary|tertiary)$"](${bbox});` +
            `way["waterway"~"^(river|canal)$"](${bbox});` +
            `way["natural"="water"](${bbox});` +
            `way["waterway"="riverbank"](${bbox});` +
            `way["natural"="wood"](${bbox});` +
            `way["landuse"~"^(forest|residential|industrial|farmland)$"](${bbox});` +
            `relation["natural"="water"](${bbox});` +
            `relation["natural"="wood"](${bbox});` +
            `relation["landuse"="forest"](${bbox});` +
            `);out geom;`;
        const elements = await this._overpassQueued(query);
        this.cachePut(cacheKey, { t: Date.now(), elements });
        return elements;
    }

    // Miejscowości (węzły place z nazwą) w kafelku - lekkie zapytanie, cache 30 dni
    async fetchPlacesForTile(tx, ty, zoom = 11) {
        const cacheKey = `plc1:${zoom}/${tx}/${ty}`;
        const cached = await this.cacheGet(cacheKey);
        if (cached && cached.elements && Date.now() - cached.t < 30 * 24 * 3600 * 1000) return cached.elements;
        const b = this.tileBounds(tx, ty, zoom);
        const bbox = `${b.south},${b.west},${b.north},${b.east}`;
        const query = `[out:json][timeout:60];node["place"~"^(city|town|village|hamlet|suburb)$"]["name"](${bbox});out;`;
        const elements = await this._overpassQueued(query);
        this.cachePut(cacheKey, { t: Date.now(), elements });
        return elements;
    }

    _overpassQueued(query) {
        const run = this._overpassChain.then(() => typeof query === 'function' ? query() : this._overpassTry(query));
        const pause = () => new Promise(r => setTimeout(r, 600));
        this._overpassChain = run.then(pause, pause);
        return run;
    }

    // Zamienia błąd zapytania na krótki, zrozumiały powód (do dziennika i do testu serwerów)
    _overpassReason(e) {
        const m = String((e && e.message) || e || '');
        if (e && e.name === 'AbortError') return 'przekroczony czas';
        if (/^Overpass HTTP (\d+)/.test(m)) return m.replace('Overpass ', '');
        if (/XML/.test(m)) return 'XML zamiast danych (serwer zajęty albo limit)';
        if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'brak połączenia albo CORS (serwer nie zezwala przeglądarce)';
        return m.slice(0, 80);
    }
    // Jedno zapytanie do jednego serwera; zwraca { elements, base } (base = czas danych serwera) albo rzuca błąd z czytelnym powodem
    async _overpassOne(host, query, timeoutMs) {
        const res = await this._fetch(host, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'data=' + encodeURIComponent(query)
        }, timeoutMs || 100000);
        if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
        const text = await res.text();
        if (/^\s*</.test(text)) throw new Error('Overpass: odpowiedź XML');       // serwer zajęty/limit: zamiast JSON dał stronę błędu
        const data = JSON.parse(text);
        if (data.remark && /timed out|out of memory/i.test(data.remark)) throw new Error('Overpass: ' + data.remark);
        return { elements: data.elements || [], base: data.osm3s && data.osm3s.timestamp_osm_base };
    }
    // Statystyki serwerów z tej sesji (do dziennika): ile udanych, ile błędnych, średni czas, ostatni błąd
    _hostNote(host, ok, ms, reason) {
        const h = (this.hostStats[host] = this.hostStats[host] || { ok: 0, fail: 0, ms: 0, last: '' });
        if (ok) { h.ok++; h.ms += ms; } else { h.fail++; h.last = reason; }
    }
    hostReport() {
        return this.OVERPASS_HOSTS.concat(Object.keys(this.hostStats).filter(h => !this.OVERPASS_HOSTS.includes(h))).map(h => {
            const s = this.hostStats[h] || { ok: 0, fail: 0, ms: 0, last: '' };
            return `${h.replace(/^https:\/\//, '').replace(/\/api\/interpreter$|\/interpreter$/, '')}: udane ${s.ok}, błędy ${s.fail}` + (s.ok ? `, średnio ${Math.round(s.ms / s.ok)} ms` : '') + (s.last ? `, ostatni błąd: ${s.last}` : '');
        });
    }

    // Serwery w kolejności prób: zdrowe najpierw (od najszybszego; bez historii - losowo, żeby obciążenie się rozkładało), a te, które niedawno zawiodły
    // i odpoczywają (przerwa rośnie: 30 s, 60 s, ... do 10 min), na końcu - ostatnia deska ratunku
    _orderedHosts() {
        const now = Date.now(), ok = [], rest = [];
        for (const h of this.OVERPASS_HOSTS) { const st = this._health[h]; ((st && st.until > now) ? rest : ok).push(h); }
        const score = (h) => (this._health[h] && this._health[h].ewma) || 1500 + Math.random() * 500;
        ok.sort((a, b) => score(a) - score(b));
        rest.sort((a, b) => this._health[a].until - this._health[b].until);
        return { healthy: ok, order: ok.concat(rest) };
    }
    _hostHealth(host, ok, ms) {
        const st = (this._health[host] = this._health[host] || { fails: 0, until: 0, ewma: 0 });
        if (ok) { st.fails = 0; st.until = 0; st.ewma = st.ewma ? st.ewma * 0.6 + ms * 0.4 : ms; }
        else { st.fails++; st.until = Date.now() + Math.min(600000, 30000 * Math.pow(2, st.fails - 1)); }
    }

    // Jedno zapytanie: próbuje serwerów po kolei od pozycji `start` w kolejności zdrowia (kolejne części zapytania zaczynają od różnych serwerów)
    async _overpassTry(query, start, fixedOrder) {
        let lastErr = null;
        const order = fixedOrder || this._orderedHosts().order, n = order.length, off = n ? (start || 0) % n : 0;
        for (let k = 0; k < n; k++) {
            const host = order[(off + k) % n];
            const t0 = performance.now();
            try {
                const r = await this._overpassOne(host, query, 100000);
                this._hostNote(host, true, performance.now() - t0); this._hostHealth(host, true, performance.now() - t0);
                return r.elements;
            } catch (e) {
                lastErr = e;
                const why = this._overpassReason(e);
                this._hostNote(host, false, 0, why); this._hostHealth(host, false, 0);
                console.warn('[GeoService] Overpass', host, why);
            }
        }
        throw lastErr || new Error('Overpass niedostępny');
    }

    // Kilka części jednego zapytania: równolegle do różnych zdrowych serwerów (tyle naraz, ile jest zdrowych, najwyżej 3), a gdy zdrowy jest tylko jeden - po kolei,
    // żeby go nie przeciążać. Część, która padnie na jednym serwerze, idzie na następny; wynik to suma elementów bez powtórzeń.
    async _overpassParts(queries) {
        const { healthy, order } = this._orderedHosts(), par = Math.max(1, Math.min(3, healthy.length, queries.length));
        const out = new Array(queries.length);
        let next = 0;
        const worker = async () => { while (next < queries.length) { const i = next++; out[i] = await this._overpassTry(queries[i], i, order); } };
        await Promise.all(Array.from({ length: par }, worker));
        const seen = new Set(), all = [];
        for (const els of out) for (const el of els) { const k = el.type + el.id; if (!seen.has(k)) { seen.add(k); all.push(el); } }
        return all;
    }

    // Test serwerów: malutkie zapytanie do każdego kandydata (równolegle). Zwraca [{ host, ok, ms, ageH, reason }]
    get OVERPASS_CANDIDATES() {
        return [
            'https://overpass-api.de/api/interpreter',
            'https://overpass.private.coffee/api/interpreter',
            'https://overpass.kumi.systems/api/interpreter',
            'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
            'https://overpass.osm.jp/api/interpreter',
            'https://overpass.openstreetmap.fr/api/interpreter',
            'https://overpass.openstreetmap.ru/api/interpreter'
        ];
    }
    async testOverpassHosts(hosts) {
        const q = '[out:json][timeout:10];node(50.0,18.0,50.002,18.002);out 1;';
        return Promise.all((hosts || this.OVERPASS_CANDIDATES).map(async (host) => {
            const t0 = performance.now();
            try {
                const r = await this._overpassOne(host, q, 15000), ms = Math.round(performance.now() - t0);
                const t = r.base ? Date.parse(r.base) : NaN, ageH = Number.isFinite(t) ? Math.round((Date.now() - t) / 3600e3) : null;
                return { host, ok: true, ms, ageH };
            } catch (e) { return { host, ok: false, ms: Math.round(performance.now() - t0), reason: this._overpassReason(e) }; }
        }));
    }
}
