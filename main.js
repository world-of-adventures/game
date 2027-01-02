// --- KONFIGURACJA GŁÓWNA ---
const CHUNK_SIZE = 16;
// Parametry w adresie strony do testów wydajności na telefonie, np. index.html?pr=1&aa=0&r=3
//   pr - maksymalny współczynnik pikseli (domyślnie 1.5; 2 = ostrzej, ale wolniej)
//   aa - antyaliasing: 1 włączony (domyślnie), 0 wyłączony
//   r  - promień widoczności w chunkach (domyślnie 4)
const URL_PARAMS = new URLSearchParams(location.search);
const urlNum = (name, def) => { const v = parseFloat(URL_PARAMS.get(name)); return isFinite(v) ? v : def; };
const VIEW_RADIUS = Math.max(1, Math.min(8, Math.round(urlNum('r', 4))));   // promień widoczności w chunkach
const PIXEL_RATIO = Math.max(0.5, Math.min(window.devicePixelRatio || 1, urlNum('pr', 1.5)));
const ANTIALIAS = urlNum('aa', 1) !== 0;
const ZOOM = 14;            // zoom kafelków MapTiler / OSM (~1,5 km na kafelek)
const PREFETCH = 300;       // [m] ile przed krawędzią kafelka zaczynamy pobierać następny
const MAX_INFLIGHT = 8;     // maks. liczba chunków naraz w workerze

const geoService = new GeoService();
const osmParser = new OsmParser(geoService);
// Punkt zerowy świata, pole wysokości i worker powstają dopiero po ustaleniu pozycji GPS (startWorld)
let heightField = null;
let worker = null;
let spawn = { x: 0, z: 0, info: null };      // pozycja startowa gracza we współrzędnych świata + opis źródła pozycji
const getTerrainHeight = (gx, gz) => Buildings.padTerrain(gx, gz, heightField.sample(gx, gz));   // teren z wyrównaniem pod budynkami
const playerHeight = (gx, gz) => { const t = getTerrainHeight(gx, gz), f = Buildings.heightAt(gx, gz, t); return f != null ? f : t; };   // w budynku: podłoga, na stopniu przed drzwiami: stopień

// Punkt zerowy świata = środek regionu (siatka ok. 22 x 22 km), w którym jest gracz - patrz geoService.regionOrigin.
// Dzięki temu wszyscy gracze z tej okolicy dostają ten sam las, te same kamienie i te same chunki,
// a ich pozycje (wymieniane jako szerokość/długość geograficzna) nakładają się dokładnie.
function pickOrigin(loc) {
    return geoService.regionOrigin(loc.lat, loc.lon);
}

// live = true: szybka podróż w trakcie gry (świat został już wyczyszczony przez teardownWorld). Ekwipunek zostaje taki, jaki jest (prowadzi go serwer).
function startWorld(loc, live) {
    const origin = pickOrigin(loc);
    geoService.setOrigin(origin.lat, origin.lon, origin.key);
    if (live) Stones.collected = new Set();       // zebrane kamienie liczą się tylko w swoim regionie; wyczerpane w nowym przyjdą z serwera
    else Inventory._load();     // dopiero teraz znamy region: wczytaj ponownie zapis (zebrane kamienie są przypisane do regionu)
    const p = geoService.latlonToM(loc.lat, loc.lon);
    spawn = { x: p.x, z: p.z, info: loc };

    heightField = new HeightField(geoService.START_LAT, geoService.START_LON, ZOOM);
    worker = new Worker('terrain_worker.js');
    worker.postMessage({
        type: 'INIT',
        lat: geoService.START_LAT,
        lon: geoService.START_LON,
        chunkSize: CHUNK_SIZE
    });
    worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'CHUNK_READY') createChunkMesh(m.cx, m.cz, m.req, m.chunkResult);
        else if (m.type === 'BIOME_RESULT') { lastBiome = m; biomePending = false; }
    };
    worker.onerror = (e) => console.error('[Worker]', e.message);
    postGates(loc);

    // Najpierw kafelek punktu zerowego (z niego liczona jest wysokość bazowa), potem kafelek pod graczem
    const o = heightField.originTile, s = heightField.worldToTile(spawn.x, spawn.z);
    // Kafelek punktu zerowego regionu daje tylko wysokość bazową, więc bierzemy z niego sam teren (OSM dopiero, gdy gracz podejdzie bliżej): po szybkiej podróży leży on kilka km od celu,
    // a jego OSM potrafił blokować ekran podróży przez ~30 s
    const first = requestTile(o.tx, o.ty, !(s.tx === o.tx && s.ty === o.ty)).promise;
    return first.then(() => (s.tx === o.tx && s.ty === o.ty) ? null : requestTile(s.tx, s.ty).promise);
}

// =====================================================================
//  SZYBKA PODRÓŻ BEZ PRZEŁADOWANIA GRY
//  Czyścimy stary świat (chunki, worker, kafelki, mapa, miejscowości, tablica, wrogowie, inni gracze), ustawiamy nowy punkt zerowy regionu,
//  pobieramy kafelki celu (OSM dostajemy gotowe od serwera) i stawiamy postać przed wejściem. Logowanie i połączenie z serwerem zostają.
// =====================================================================
let worldSwitching = false;

// Ekran podróży znika dopiero, gdy kafelek pod graczem ma już dane OSM (drogi, budynki, woda); najdłużej czekamy 60 s, potem gra dociąga je w tle
function spawnOsmOk() {
    const p = playerGroup.position, tt = heightField.worldToTile(p.x, p.z), t = tiles.get(tt.tx + ',' + tt.ty);
    return !!t && (t.osmState === 'ok' || performance.now() - (TravelScreen._t0 || 0) > 60000);
}

// Kafelki zoom ZOOM pod punktem i sąsiednie w promieniu PREFETCH (tak samo jak ładuje je gra)
function tilesNear(lat, lon) {
    const n = Math.pow(2, ZOOM), dLat = PREFETCH / 111132, dLon = PREFETCH / (111320 * Math.cos(lat * Math.PI / 180)), out = new Map();
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) {
        const la = lat + a * dLat, lo = lon + b * dLon;
        const tx = Math.floor((lo + 180) / 360 * n), ty = Math.floor((1 - Math.asinh(Math.tan(la * Math.PI / 180)) / Math.PI) / 2 * n);
        out.set(tx + ',' + ty, { tx, ty });
    }
    return [...out.values()];
}

// Dane celu do cache telefonu: paczka OSM od serwera (jeśli ją ma) i kafelki terenu. Zwraca true, gdy paczka była.
const prewarmed = new Set();
let prewarmedSelf = false;
async function prewarmTarget(qid, lat, lon, osmSelf) {
    let had = false, self = false;
    try {
        const job = [(async () => { const pack = qid ? await Multiplayer.fetchQuestOsm(qid) : null; if (pack) { await geoService.primeOsm(pack.z, pack.tiles); await geoService.primeExtra('ovw1', pack.ovw); await geoService.primeExtra('plc1', pack.plc); had = true; } })()];
        for (const t of tilesNear(lat, lon)) job.push(geoService.fetchTerrainTile(t.tx, t.ty, ZOOM).catch(() => { }));
        await Promise.all(job);
        // serwer nie ma paczki (np. Overpass mu odmawia): kafelek wejścia pobieramy sami, gdy gracz ogląda zadanie, więc po podróży jest już w cache
        if (!had && osmSelf) { const nn = Math.pow(2, ZOOM), ctx = Math.floor((lon + 180) / 360 * nn), cty = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * nn); await geoService.fetchOsmForTile(ctx, cty, ZOOM); self = true; }
    } catch (e) { }
    if (self) prewarmedSelf = true;
    return had;
}
// Wołane, gdy gracz otwiera okno zadania: dane celu pobierają się w tle, więc po stuknięciu "Szybka podróż" są już na miejscu
function prewarmQuest(q) {
    if (!q || !q.id || !q.ent || prewarmed.has(q.id) || worldSwitching) return;
    prewarmTarget(q.id, q.ent.lat, q.ent.lon, true).then((had) => { if (had || prewarmedSelf) prewarmed.add(q.id); prewarmedSelf = false; });
}
let worldGen = 0;        // numer "wcielenia" świata: spóźnione odpowiedzi ze starego miejsca (kafelki, OSM) są ignorowane po szybkiej podróży

// Wejście na cmentarz z zadania (i miejsce docelowe podróży) -> brama w ogrodzeniu najbliższego cmentarza
function postGates(loc) {
    if (!worker || typeof geoService === 'undefined') return;
    const list = [];
    try {
        const q = typeof Quests !== 'undefined' && Quests._quest;
        if (q && q.ent && Number.isFinite(q.ent.lat)) { const p = geoService.latlonToM(q.ent.lat, q.ent.lon); list.push([p.x, p.z]); }
        if (loc && Number.isFinite(loc.lat)) { const p = geoService.latlonToM(loc.lat, loc.lon); list.push([p.x, p.z]); }
    } catch (e) { }
    worker.postMessage({ type: 'GATES', list });
}

function teardownWorld() {
    worldGen++;
    osmParser.reset(); overviewParser.reset();       // parsery pamiętają już widziane drogi/budynki/obszary (deduplikacja na granicach kafelków): nowy świat musi je wczytać od nowa
    geoService._overpassChain = Promise.resolve();      // kolejka Overpass starego miejsca nie blokuje nowego
    for (const key of Array.from(loadedChunks.keys())) removeChunk(key);
    loadedChunks.clear(); inflight = 0;
    if (worker) { worker.onmessage = null; worker.terminate(); worker = null; }
    tiles.clear(); overview.clear();
    lastBiome = null; biomePending = false;
    MapWin.reset(); Places.reset(); NoticeBoard.reset(scene); if (typeof Merchant !== 'undefined') Merchant.reset(scene); if (typeof SafeZone !== 'undefined') SafeZone.reset(scene);
    if (typeof Plants !== 'undefined' && Plants.remoteDead) Plants.remoteDead.clear();
    if (typeof Stones !== 'undefined') Stones.clearRemote();
    if (typeof Buildings !== 'undefined') Buildings._in = null;
}

// Postać twarzą do punktu (lat/lon), kamera za jej plecami
function facePlayer(ll) {
    const f = geoService.latlonToM(ll.lat, ll.lon), r = Math.atan2(f.x - playerGroup.position.x, f.z - playerGroup.position.z);
    playerGroup.rotation.y = r; cameraController.azimuth = r + Math.PI;
}

// t = { qid, name, lat, lon, face:{lat,lon} }. Ekran podróży pokazuje wywołujący (quests.js). Zwraca true, gdy się udało (false: zadanie wygasło, zostajemy na miejscu).
async function travelTo(t) {
    if (worldSwitching) return false;
    worldSwitching = true;
    let dest = null; const tt0 = performance.now(), ms = () => Math.round(performance.now() - tt0);
    try {
        DebugLog.mark('podróż', `start: ${t.home ? 'powrót' : 'zadanie ' + t.qid}, cel ${t.name}`);
        TravelScreen.setText('Łączę z serwerem…');
        const warm = prewarmTarget(t.home ? null : t.qid, t.lat, t.lon); warm.then(had => DebugLog.mark('podróż', `paczka OSM z serwera: ${had ? 'JEST' : 'BRAK (gra pobierze sama z Overpass)'} po ${ms()} ms`));                 // równolegle z odpowiedzią serwera: paczka OSM i kafelki terenu celu do cache
        const r = await Multiplayer.travel(t.home ? 'home' : t.qid, { lat: t.lat, lon: t.lon, faceLat: t.face.lat, faceLon: t.face.lon, name: t.name });
        DebugLog.mark('podróż', `serwer odpowiedział: ${r.ok ? 'OK' : 'ODMOWA ' + r.reason} po ${ms()} ms`);
        if (!r.ok) {
            TravelScreen.finish(true);
            Inventory.toast(r.reason === 'expired' ? 'To ogłoszenie już wygasło' : 'Nie udało się wyruszyć w podróż');
            return false;
        }
        dest = { lat: r.lat, lon: r.lon, accuracy: 0, source: 'travel', note: r.name || t.name, face: Number.isFinite(r.faceLat) ? { lat: r.faceLat, lon: r.faceLon } : null };
        Multiplayer.paused = true;                       // serwer już wie, że jesteśmy w nowym miejscu; stary stan nie może iść do nowego regionu
        TravelScreen.setText('Pobieram mapę okolicy…');
        // paczkę gotową na serwerze (pack) czekamy do 60 s (jest duża: kafelki, minimapa, miejscowości), inaczej po 20 s idziemy dalej i gra dociąga sama
        const q0 = typeof Quests !== 'undefined' && Quests._quest, wait = (!t.home && q0 && q0.id === t.qid && (q0.pack !== undefined ? q0.pack : q0.ready !== false)) ? 60000 : 20000;
        await Promise.race([warm, new Promise(res => setTimeout(res, wait))]);
        DebugLog.mark('podróż', `koniec czekania na dane celu po ${ms()} ms (limit ${wait / 1000} s), przestawiam świat`);
        teardownWorld();
        await startWorld(dest, true);
        DebugLog.mark('podróż', `świat przestawiony po ${ms()} ms, pierwsze kafelki terenu gotowe`);
        playerGroup.position.set(spawn.x, playerHeight(spawn.x, spawn.z), spawn.z);
        if (dest.face) facePlayer(dest.face);
        Multiplayer.afterTravel();
        TravelScreen.setText('Ładuję okolicę…');
        return true;
    } catch (e) {
        console.error('[Travel]', e);
        // awaria w połowie przestawiania: stara droga (zapamiętaj cel i przeładuj grę), postać wejdzie sama
        if (dest) {
            try { localStorage.setItem('woa_travel', JSON.stringify({ lat: dest.lat, lon: dest.lon, face: dest.face || { lat: dest.lat, lon: dest.lon }, name: dest.note, charId: Multiplayer.charId || '', lk: null, t: Date.now() })); } catch (e2) { }
            location.reload();
        } else { TravelScreen.finish(true); }
        return false;
    } finally { worldSwitching = false; }
}

// Powrót do miasta początkowego (przycisk w oknie mapy): ta sama podróż w miejscu, cel zna serwer (miejsce, w którym stanąłeś po wejściu do gry)
async function returnHome() {
    if (worldSwitching || TravelScreen.active) return false;
    if (!startHub) { Inventory.toast('Nie ma miasta początkowego (start w pozycji GPS)'); return false; }
    const here = geoService.mToLatLon(playerGroup.position.x, playerGroup.position.z);
    if (geoService.distanceM(here.lat, here.lon, startHub.lat, startHub.lon) < 400) { Inventory.toast('Jesteś już w mieście początkowym'); return false; }
    MapWin.close();
    let lk = null; try { if (typeof Appearance !== 'undefined' && Appearance.current) lk = Appearance.encode(Appearance.current); } catch (e) { }
    TravelScreen.show(startHub.name || 'miasto początkowe', lk);
    const ok = await travelTo({ home: true, name: startHub.name || 'miasto początkowe', lat: startHub.lat, lon: startHub.lon, face: { lat: startHub.lat, lon: startHub.lon } });
    if (ok) { const m = geoService.latlonToM(startHub.lat, startHub.lon); NoticeBoard.setHub(startHub, m.x, m.z); }      // tablica staje znów w mieście, gdy załadują się kafelki
    return ok;
}

// --- Biom pod graczem (debug) ---
let lastBiome = null;
let biomePending = false;

function gpsText() {
    const i = spawn.info;
    if (!i) return 'GPS: ...';
    if (i.source === 'travel') return `Szybka podróż: przed wejściem na ${i.note}`;
    if (i.source === 'hub') return `Start: tablica w miejscowości ${i.note} (GPS tylko do wyboru miejscowości)`;
    if (i.source === 'gps') return `GPS: start ${i.lat.toFixed(5)}, ${i.lon.toFixed(5)} (±${Math.round(i.accuracy)} m)`;
    return `GPS: ${i.source === 'saved' ? 'ostatnia znana pozycja' : 'pozycja domyślna'} (${i.note})`;
}

function biomeText(px, pz) {
    const tile = tiles.get(heightField.worldToTile(px, pz).tx + ',' + heightField.worldToTile(px, pz).ty);
    const osm = !tile ? 'brak' : tile.osmState === 'ok' ? 'ok' : tile.osmState === 'failed' ? 'BŁĄD' : 'ładuje';
    if (!lastBiome) return `biom: ...  | OSM: ${osm}`;
    const b = lastBiome;
    let s = `biom: ${biomeName(b.ground)}`;
    if (b.water) s += ' | w wodzie';
    else if (b.river) s += ' | w rzece/potoku';
    if (b.road) s += ' | na drodze';
    s += ` | stok: ${b.slopeDeg.toFixed(0)}° | OSM: ${osm}`;
    const extra = b.all.filter(k => k !== b.ground && k !== 'water');
    if (extra.length) s += ` | nakłada się: ${extra.map(k => biomeName(k)).join(', ')}`;
    return s;
}
const debugEl = document.getElementById('debug-info');

let scene, camera, renderer;
let playerGroup;
let cameraController, playerController, avatar;

// key "cx,cz" -> { req: numer żądania, group: THREE.Group | null }
const loadedChunks = new Map();
let reqCounter = 0;
let inflight = 0;

// =====================================================================
//  KAFELKI: teren (MapTiler) + OSM, pobierane razem, z ponawianiem
// =====================================================================
const tiles = new Map();        // "tx,ty" -> stan kafelka

function requestTile(tx, ty, terrainOnly) {
    const key = `${tx},${ty}`;
    let t = tiles.get(key);
    if (!t) {
        t = { tx, ty, state: 'idle', fails: 0, retryAt: 0, osmState: 'none', osmFails: 0, osmRetryAt: 0, promise: null };
        tiles.set(key, t);
    }
    const now = performance.now();
    if (t.state === 'idle' || (t.state === 'failed' && now >= t.retryAt)) {
        loadTile(t, terrainOnly);
    } else if (t.state === 'ready' && !terrainOnly && ((t.osmState === 'failed' && now >= t.osmRetryAt) || t.osmState === 'none')) {
        loadOsmOnly(t);        // 'none' = kafelek wzięty wcześniej tylko dla terenu
    }
    return t;
}

function loadTile(t, terrainOnly) {
    const gen = worldGen;
    t.state = 'loading';
    const tk = performance.now(), tn = `${t.tx},${t.ty}`;
    const terrainP = geoService.fetchTerrainTile(t.tx, t.ty, ZOOM).then(r => { DebugLog.mark('kafelek', `${tn} teren OK po ${Math.round(performance.now() - tk)} ms`); return r; });
    // Błąd OSM nie blokuje terenu - tylko oznaczamy go do ponowienia
    const osmP = terrainOnly ? Promise.resolve({ el: null, skipped: true }) : geoService.fetchOsmForTile(t.tx, t.ty, ZOOM).then(el => { DebugLog.mark('kafelek', `${tn} OSM OK po ${Math.round(performance.now() - tk)} ms (${el ? el.length : 0} elementów)`); return { el }; }, (err) => { DebugLog.mark('kafelek', `${tn} OSM BŁĄD po ${Math.round(performance.now() - tk)} ms: ${err && err.message || err}`); return { el: null }; });

    t.promise = Promise.all([terrainP, osmP]).then(([terrain, osm]) => {
        if (gen !== worldGen) return;        // kafelek ze starego miejsca (szybka podróż w międzyczasie)
        heightField.addTile(t.tx, t.ty, terrain.heights, terrain.size);
        const copy = terrain.heights.slice();
        worker.postMessage(
            { type: 'ADD_TERRAIN', tx: t.tx, ty: t.ty, size: terrain.size, heights: copy },
            [copy.buffer]
        );

        if (osm.skipped) {
            DebugLog.mark('kafelek', `${tn} tylko teren (OSM dopiero, gdy będzie potrzebny)`);
        } else if (osm.el) {
            sendOsm(osm.el);
            t.osmState = 'ok';
        } else {
            t.osmState = 'failed';
            t.osmFails = 1;
            t.osmRetryAt = performance.now() + (TravelScreen.active ? 4000 : 15000);     // podczas podróży ponawiamy szybciej: ekran czeka na drogi i budynki
        }
        t.state = 'ready';
    }).catch(err => {
        if (gen !== worldGen) return;
        t.fails++;
        t.state = 'failed';
        t.retryAt = performance.now() + Math.min(60000, 3000 * Math.pow(2, t.fails));
        console.warn(`[Main] Kafelek ${t.tx},${t.ty} nieudany:`, err.message || err);
    });
    return t.promise;
}

function loadOsmOnly(t) {
    const gen = worldGen;
    t.osmState = 'loading';
    const tk = performance.now(), tn = `${t.tx},${t.ty}`;
    geoService.fetchOsmForTile(t.tx, t.ty, ZOOM).then(el => {
        if (gen !== worldGen) return;
        DebugLog.mark('kafelek', `${tn} OSM (ponowienie ${t.osmFails + 1}) OK po ${Math.round(performance.now() - tk)} ms`);
        sendOsm(el);
        t.osmState = 'ok';
        invalidateTileChunks(t);   // chunki wygenerowane bez dróg/budynków zostaną zrobione od nowa
    }).catch((err) => {
        if (gen !== worldGen) return;
        DebugLog.mark('kafelek', `${tn} OSM (ponowienie ${t.osmFails + 1}) BŁĄD po ${Math.round(performance.now() - tk)} ms: ${err && err.message || err}`);
        t.osmFails++;
        t.osmState = 'failed';
        t.osmRetryAt = performance.now() + Math.min(120000, (TravelScreen.active ? 4000 : 15000) * t.osmFails);
    });
}

function sendOsm(elements) {
    const parsed = osmParser.parse(elements);
    console.log(`[Main] OSM: ${parsed.roads.length} dróg, ${parsed.buildings.length} budynków, ` +
        `${parsed.waterways.length} cieków, ${parsed.areas.length} obszarów (woda/las).`);
    MapWin.addOsm(parsed);             // minimap.js: ta sama geometria rysowana na mapie
    Places.addAreas(parsed.areas);     // tereny zabudowy bez punktu miejscowości w OSM też dostają tablicę i strefy (places.js)
    worker.postMessage({
        type: 'ADD_OSM',
        roads: parsed.roads, buildings: parsed.buildings,
        waterways: parsed.waterways, areas: parsed.areas
    });
}

// Mapa (minimap.js): po otwarciu dociągamy uproszczone dane z szerszej okolicy (kafelki zoom 12, ~6 km), od najbliższego
const OVERVIEW_ZOOM = 12;
const overview = new Map();     // "tx,ty" -> 'loading' | 'ok' | czas ponowienia po błędzie
const overviewParser = new OsmParser(geoService);   // osobny parser, żeby nie zabierał elementów zwykłym kafelkom
function loadOverview() {
    const ll = geoService.mToLatLon(playerGroup.position.x, playerGroup.position.z);
    const n = Math.pow(2, OVERVIEW_ZOOM);
    const cx = Math.floor((ll.lon + 180) / 360 * n);
    const cy = Math.floor((1 - Math.asinh(Math.tan(ll.lat * Math.PI / 180)) / Math.PI) / 2 * n);
    const list = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) list.push([cx + dx, cy + dy, Math.abs(dx) + Math.abs(dy)]);
    list.sort((a, b) => a[2] - b[2]);
    for (const [tx, ty] of list) {
        const key = tx + ',' + ty, st = overview.get(key);
        if (st === 'loading' || st === 'ok' || (typeof st === 'number' && performance.now() < st)) continue;
        overview.set(key, 'loading'); const gen = worldGen, ok0 = performance.now();
        geoService.fetchOverviewForTile(tx, ty, OVERVIEW_ZOOM).then(el => {
            if (gen !== worldGen) return;
            DebugLog.mark('minimapa', `${key} OK po ${Math.round(performance.now() - ok0)} ms (${el ? el.length : 0} elementów)`);
            { const op = overviewParser.parse(el); MapWin.addOsm(op, true); Places.addAreas(op && op.areas); }
            overview.set(key, 'ok');
        }).catch((err) => { DebugLog.mark('minimapa', `${key} BŁĄD po ${Math.round(performance.now() - ok0)} ms: ${err && err.message || err}`); if (gen === worldGen) overview.set(key, performance.now() + 60000); });
    }
}
MapWin.onOpen = loadOverview;

// Granice kafelka we współrzędnych świata
function tileBoundsWorld(t) {
    const b = geoService.tileBounds(t.tx, t.ty, ZOOM);
    const nw = geoService.latlonToM(b.north, b.west);
    const se = geoService.latlonToM(b.south, b.east);
    return { x0: nw.x, z0: nw.z, x1: se.x, z1: se.z };
}

function invalidateTileChunks(t) {
    const bw = tileBoundsWorld(t);
    const m = 8;
    for (const key of Array.from(loadedChunks.keys())) {
        const [cx, cz] = key.split(',').map(Number);
        const x0 = cx * CHUNK_SIZE, z0 = cz * CHUNK_SIZE;
        if (x0 + CHUNK_SIZE >= bw.x0 - m && x0 <= bw.x1 + m && z0 + CHUNK_SIZE >= bw.z0 - m && z0 <= bw.z1 + m) {
            removeChunk(key);
        }
    }
}

// Chunk można generować dopiero, gdy kafelki pod jego rogami (z marginesem) są gotowe
function chunkTilesReady(cx, cz) {
    if (heightField.base === null) return false;
    const m = 4;
    const x0 = cx * CHUNK_SIZE - m, x1 = cx * CHUNK_SIZE + CHUNK_SIZE + m;
    const z0 = cz * CHUNK_SIZE - m, z1 = cz * CHUNK_SIZE + CHUNK_SIZE + m;
    let ok = true;
    for (const gx of [x0, x1]) {
        for (const gz of [z0, z1]) {
            const { tx, ty } = heightField.worldToTile(gx, gz);
            if (requestTile(tx, ty).state !== 'ready') ok = false;
        }
    }
    return ok;
}

// =====================================================================
//  START: najpierw kafelek startowy, potem silnik
// =====================================================================
function initGame() {
    debugEl.innerText = "Ładowanie świata...";

    const container = document.getElementById('canvas-container');
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x87ceeb);
    scene.fog = new THREE.FogExp2(0x87ceeb, 0.015);

    camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 1000);
    renderer = new THREE.WebGLRenderer({ antialias: ANTIALIAS, powerPreference: "high-performance" });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(PIXEL_RATIO);
    container.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 0.7));
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight.position.set(50, 100, 50);
    scene.add(dirLight);

    playerGroup = new THREE.Group();
    avatar = Player.create(Appearance.current);   // model ciała i animacje: player.js; wygląd z kreatora (appearance.js)
    Appearance.onChange((a) => Player.applyAppearance(avatar, a));
    playerGroup.add(avatar.root);
    Gather.bind(avatar, playerGroup);
    Inventory.bindAvatar(avatar);      // przedmioty z rąk (np. kamień) pojawiają się w dłoniach postaci
    playerGroup.position.set(spawn.x, getTerrainHeight(spawn.x, spawn.z), spawn.z);   // realna pozycja GPS gracza
    scene.add(playerGroup);
    Enemies.init(scene, playerGroup);
    Multiplayer.init(scene, playerGroup, geoService);   // inni gracze (połączenie dopiero po START)

    cameraController = new OrbitCameraController(camera, playerGroup.position, renderer.domElement, getTerrainHeight);
    playerController = new PlayerController(playerGroup, cameraController, renderer.domElement);
    Mount.init(avatar, playerGroup, playerController, cameraController);   // wierzchowiec: przycisk, siodło, jazda (mount.js)
    Merchant.bindTap(renderer.domElement, camera, playerGroup);
    NoticeBoard.bindTap(renderer.domElement, camera, playerGroup);           // stuknięcie w tablicę ogłoszeń otwiera zadania (board.js, quests.js)
    if (spawn.info && spawn.info.face) facePlayer(spawn.info.face);       // po szybkiej podróży (przez przeładowanie): postać patrzy na cmentarz, kamera za jej plecami

    animate();
}

// =====================================================================
//  MATERIAŁY I GEOMETRIE
// =====================================================================
Ground.init();                       // ground.js: tekstury detalu i shader terenu
const terrainMaterial = Ground.material;

// Woda: półprzezroczysta, z delikatnie poruszającymi się falami i połyskiem (shader, z mgłą sceny)
const waterMaterial = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
    fog: true,
    transparent: true,
    depthWrite: false,
    vertexShader: `
        uniform float uTime;
        varying vec3 vWorld;
        #include <fog_pars_vertex>
        void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            wp.y += sin(wp.x * 0.9 + uTime * 1.4) * sin(wp.z * 0.8 + uTime * 1.1) * 0.03;
            vWorld = wp.xyz;
            vec4 mvPosition = viewMatrix * wp;
            gl_Position = projectionMatrix * mvPosition;
            #include <fog_vertex>
        }
    `,
    fragmentShader: `
        uniform float uTime;
        varying vec3 vWorld;
        #include <fog_pars_fragment>
        void main() {
            float w1 = sin(vWorld.x * 1.7 + uTime * 1.3) * sin(vWorld.z * 1.9 - uTime * 1.1);
            float w2 = sin(vWorld.x * 4.1 - uTime * 2.0 + vWorld.z * 3.3);
            float s = 0.5 + 0.5 * (w1 * 0.7 + w2 * 0.3);
            vec3 deep = vec3(0.14, 0.38, 0.58);
            vec3 light = vec3(0.30, 0.58, 0.76);
            vec3 col = mix(deep, light, s * 0.55);
            col += vec3(0.5) * smoothstep(0.93, 1.0, s) * 0.35;      // połysk na grzbietach fal
            gl_FragColor = vec4(col, 0.78);
            #include <fog_fragment>
        }
    `
});

// Rośliny i budynki: materiały i geometrie tworzą ich własne moduły (plants.js, buildings.js)
Plants.init();
Buildings.init();
Places.init(geoService);
Stones.init();
Graveyard.init();                // cmentarze: ogrodzenie, nagrobki, drzewa, kruki (graveyard.js)
Player.init();
Auth.init(); Appearance.init();                       // auth.js: zapamiętane logowanie Google (zapis ekwipunku jest per konto)
Inventory.init();
Crafting.init();                   // crafting.js: menu wytwarzania (młotek)
Hud.init();                        // hud.js: koło zębate (informacje, powrót do menu) jako pierwszy przycisk górnego rzędu
SocialUI.init();                   // social_ui.js: znajomi, drużyna, szukanie (przycisk funkcyjny)
ChatUI.init();                     // chat_ui.js: czat (przycisk funkcyjny)
Sheet.init();                      // charsheet.js: karta postaci (przycisk funkcyjny)
Gather.init();                     // gather.js: przycisk ataku, zamach kamieniem, zbieranie z drzew i krzaków

// =====================================================================
//  CHUNKI
// =====================================================================
function updateChunks() {
    const px = playerGroup.position.x, pz = playerGroup.position.z;
    const ccx = Math.floor(px / CHUNK_SIZE), ccz = Math.floor(pz / CHUNK_SIZE);

    // Wyprzedzające pobieranie sąsiednich kafelków, gdy gracz zbliża się do krawędzi
    for (const dx of [-PREFETCH, 0, PREFETCH]) {
        for (const dz of [-PREFETCH, 0, PREFETCH]) {
            const { tx, ty } = heightField.worldToTile(px + dx, pz + dz);
            requestTile(tx, ty);
        }
    }

    // Brakujące chunki, od najbliższych
    const wanted = [];
    for (let x = ccx - VIEW_RADIUS; x <= ccx + VIEW_RADIUS; x++) {
        for (let z = ccz - VIEW_RADIUS; z <= ccz + VIEW_RADIUS; z++) {
            if (!loadedChunks.has(`${x},${z}`)) {
                wanted.push({ x, z, d: (x - ccx) * (x - ccx) + (z - ccz) * (z - ccz) });
            }
        }
    }
    wanted.sort((a, b) => a.d - b.d);

    for (const w of wanted) {
        if (inflight >= MAX_INFLIGHT) break;
        if (!chunkTilesReady(w.x, w.z)) continue;
        const req = ++reqCounter;
        loadedChunks.set(`${w.x},${w.z}`, { req, group: null });
        inflight++;
        worker.postMessage({ type: 'GENERATE_CHUNK', cx: w.x, cz: w.z, req });
    }

    // Usuwanie odległych chunków (z zwolnieniem pamięci GPU)
    for (const key of Array.from(loadedChunks.keys())) {
        const [x, z] = key.split(',').map(Number);
        if (Math.abs(x - ccx) > VIEW_RADIUS + 1 || Math.abs(z - ccz) > VIEW_RADIUS + 1) {
            removeChunk(key);
        }
    }
}

function removeChunk(key) {
    const st = loadedChunks.get(key);
    if (st && st.group) {
        scene.remove(st.group);
        st.group.traverse(o => {
            if (o.isInstancedMesh && o.dispose) o.dispose();
            if (o.geometry && !o.userData.sharedGeometry) o.geometry.dispose();   // wspólna geometria drzewa zostaje
        });
    }
    loadedChunks.delete(key);
}

// czy chunk w danym punkcie świata ma już siatkę (teren, budynki, rośliny)
function chunkReadyAt(x, z) { const st = loadedChunks.get(`${Math.floor(x / CHUNK_SIZE)},${Math.floor(z / CHUNK_SIZE)}`); return !!(st && st.group); }

function createChunkMesh(cx, cz, req, data) {
    inflight = Math.max(0, inflight - 1);
    const key = `${cx},${cz}`;
    const st = loadedChunks.get(key);
    if (!st || st.req !== req || st.group) return;   // wynik nieaktualny (chunk usunięty/odświeżony)

    const group = new THREE.Group();
    group.position.set(cx * CHUNK_SIZE, 0, cz * CHUNK_SIZE);

    // 1. Teren
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(data.vertices, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
    geometry.setAttribute('aMat', new THREE.BufferAttribute(data.mats, 4));
    geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geometry.computeVertexNormals();
    group.add(new THREE.Mesh(geometry, terrainMaterial));

    // 1b. Woda: osobna, półprzezroczysta siatka
    if (data.waterIndices && data.waterIndices.length > 0) {
        const wg = new THREE.BufferGeometry();
        wg.setAttribute('position', new THREE.BufferAttribute(data.waterVertices, 3));
        wg.setIndex(new THREE.BufferAttribute(data.waterIndices, 1));
        wg.computeVertexNormals();
        const wm = new THREE.Mesh(wg, waterMaterial);
        wm.renderOrder = 1;
        group.add(wm);
    }

    // 2. Rośliny i budynki (algorytmy i wygląd: plants.js, buildings.js)
    Plants.build(data, group, CHUNK_SIZE);
    Buildings.build(data.buildings, group);
    Stones.build(data.stones, group, CHUNK_SIZE);
    Graveyard.build(data.graveyard, group, CHUNK_SIZE);

    scene.add(group);
    st.group = group;
}

// =====================================================================
//  PĘTLA GŁÓWNA
// =====================================================================
// Kamera tła w menu głównym (orbita wokół punktu startu)
const MENU_CAM = {
    radius: 38,      // [m] promień okręgu, po którym krąży kamera
    height: 22,      // [m] wysokość nad gruntem gracza
    lookAt: -2,      // [m] punkt, na który patrzy kamera (względem gracza; ujemny = poniżej gracza)
    speed: 0.07      // [rad/s] prędkość obrotu (0.07 = pełny obrót ok. 90 s)
};
const clock = new THREE.Clock();
let chunkTimer = 0;
let debugTimer = 0;
let fpsSmooth = 60;

function animate() {
    requestAnimationFrame(animate);

    const delta = Math.min(clock.getDelta(), 0.1);
    if (worldSwitching) return;      // szybka podróż: świat jest właśnie przestawiany (ekran podróży go zasłania)

    // MENU OTWARTE: świat żyje (chunki się ładują, wiatr, woda), a kamera powoli krąży wysoko nad terenem.
    // Sterowanie postacią, ekwipunek i HUD są wtedy wyłączone.
    if (Menu.isOpen) {
        Ground.update(clock.elapsedTime);
        Stones.update(playerGroup.position);
        Plants.update(clock.elapsedTime, playerGroup.position);
        waterMaterial.uniforms.uTime.value = clock.elapsedTime;

        chunkTimer += delta;
        if (chunkTimer > 0.25) { chunkTimer = 0; updateChunks(); }
        NoticeBoard.update(delta, scene, chunkReadyAt, getTerrainHeight, playerGroup, cameraController);
        Merchant.update(delta, scene, getTerrainHeight, playerGroup);
        if (typeof SafeZone !== 'undefined') SafeZone.update(delta, scene, getTerrainHeight, playerGroup);

        const t = clock.elapsedTime * MENU_CAM.speed;
        const px = playerGroup.position.x, pz = playerGroup.position.z;
        const cx = px + Math.cos(t) * MENU_CAM.radius, cz = pz + Math.sin(t) * MENU_CAM.radius;
        const ground = getTerrainHeight(cx, cz);
        camera.position.set(cx, Math.max(ground + 6, playerGroup.position.y + MENU_CAM.height), cz);
        camera.lookAt(px, playerGroup.position.y + MENU_CAM.lookAt, pz);   // patrzy w dół na okolicę startu

        renderer.render(scene, camera);
        return;
    }

    Ground.update(clock.elapsedTime);
    Stones.update(playerGroup && playerGroup.position);
    Graveyard.update(delta, playerGroup && playerGroup.position);
    Plants.update(clock.elapsedTime, playerGroup && playerGroup.position);   // wiatr + uginanie trawy pod graczem
    waterMaterial.uniforms.uTime.value = clock.elapsedTime;

    playerController.update(delta, playerHeight);
    Plants.resolveCollision(playerGroup.position, Mount.active ? 0.8 : null);   // pnie drzew i krzaki są twarde (wierzchowiec jest szerszy)
    Graveyard.resolveCollision(playerGroup.position, Mount.active ? 0.9 : null);                  // nagrobki, pnie i ogrodzenie cmentarza
    Buildings.resolveCollision(playerGroup.position, Mount.active ? 0.9 : null, !Mount.active);   // ściany budynków też (gracz może wejść drzwiami)
    NoticeBoard.collide(playerGroup.position, Mount.active ? 0.9 : null);
    Merchant.collide(playerGroup.position, Mount.active ? 0.9 : null);                       // tablica ogłoszeń jest twarda
    NoticeBoard.update(delta, scene, chunkReadyAt, getTerrainHeight, playerGroup, cameraController);
    Merchant.update(delta, scene, getTerrainHeight, playerGroup);
    if (typeof SafeZone !== 'undefined') SafeZone.update(delta, scene, getTerrainHeight, playerGroup);
    if (TravelScreen.active && !Menu.isOpen) {       // po szybkiej podróży: ekran znika, gdy okolica postaci jest już załadowana
        const p = playerGroup.position;
        const chunksOk = [[0, 0], [16, 0], [-16, 0], [0, 16], [0, -16]].every(([dx, dz]) => chunkReadyAt(p.x + dx, p.z + dz));
        if (chunksOk && spawnOsmOk()) {
            if (!TravelScreen._logged) { TravelScreen._logged = true; const tp = heightField.worldToTile(p.x, p.z), pt = tiles.get(tp.tx + ',' + tp.ty); DebugLog.mark('podróż', `ekran znika po ${Math.round(performance.now() - (TravelScreen._t0 || 0))} ms, OSM pod graczem: ${pt ? pt.osmState : 'brak'}`); }
            TravelScreen.finish();
        }
        else TravelScreen.setText(chunksOk ? 'Pobieram drogi i budynki…' : 'Ładuję okolicę…');
    }
    Places.tick(playerGroup.position.x, playerGroup.position.z, delta);   // nazwy i herby miejscowości (lokalnie)
    Buildings.cutRadius = camera.position.distanceTo(playerGroup.position) + Buildings.config.cutMargin;   // cięcie tylko w zasięgu kamery
    Buildings.update(delta, playerGroup.position, scene);          // drzwi otwierają się same
    avatar.update(delta, Mount.update(delta, playerController.state));   // na wierzchowcu: poza siedząca, bez IK stóp
    Enemies.update(delta, getTerrainHeight, playerGroup.position);          // wilki (z serwera) + pasek życia
    Multiplayer.update(delta, getTerrainHeight);     // wysyłanie pozycji + inni gracze
    Gather.update(delta);                            // zamach kamieniem nakładany na pozę postaci
    Inventory.update(delta, playerGroup.position);   // podnoszenie kamieni; przy otwartym plecaku rysuje podgląd postaci
    cameraController.update();
    MapWin.tick(playerGroup.position.x, playerGroup.position.z, playerGroup.rotation.y, cameraController.azimuth);   // minimap.js: pozycja + igła kompasu

    chunkTimer += delta;
    if (chunkTimer > 0.25) {
        chunkTimer = 0;
        updateChunks();
    }

    if (delta > 0) fpsSmooth += (1 / delta - fpsSmooth) * 0.1;
    debugTimer += delta;
    if (debugTimer > 0.25) {
        debugTimer = 0;
        let loading = 0;
        tiles.forEach(t => { if (t.state === 'loading') loading++; });
        const s = geoService.stats;
        const bx = playerGroup.position.x, bz = playerGroup.position.z;
        if (!biomePending) {                       // jedno zapytanie naraz, żeby nie zasypać workera
            biomePending = true;
            worker.postMessage({ type: 'BIOME', x: bx, z: bz });
        }
        debugEl.innerText =
            `FPS: ${Math.round(fpsSmooth)} | X:${playerGroup.position.x.toFixed(0)} Z:${playerGroup.position.z.toFixed(0)}` +
            ` | wys: ${playerGroup.position.y.toFixed(1)} m | chunki: ${loadedChunks.size}` +
            (loading ? ` | pobieranie: ${loading}` : '') +
            `\n${biomeText(bx, bz)}` +
            `\nrender: ${renderer.info.render.calls} wywołań, ${(renderer.info.render.triangles / 1000).toFixed(0)}k trójkątów` +
            ` | px×${PIXEL_RATIO} AA:${ANTIALIAS ? 'tak' : 'nie'} zasięg:${VIEW_RADIUS}` +
            `\n${gpsText()}` +
            `\ncache[${s.db}] teren:${s.terrainCache} osm:${s.osmCache} | sieć teren:${s.terrainNet} osm:${s.osmNet}`;
    }

    if (!Inventory.isOpen && !Crafting.isOpen) renderer.render(scene, camera);   // przy otwartym plecaku świat jest zasłonięty, nie rysujemy go
}

window.addEventListener('resize', () => {
    if (!camera || !renderer) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- Uruchomienie ---
// Menu (nakładka z przyciskami) i świat startują od razu: świat ładuje się w tle za menu,
// a przycisk START odblokowuje się, gdy kafelek startowy jest gotowy.
Menu.onOpen = () => { Mount.dismount(); playerGroup.visible = false; };      // powrót do menu z gry: widać znów tylko krążący świat
Menu.init(() => {
    playerGroup.visible = true;       // koniec menu: postać z gry wraca na scenę, kamera przechodzi pod kontrolę gracza
    document.body.classList.add('game-on');     // dopiero teraz widać joystick ruchu
    Hud.refreshPortrait();            // karta gracza: głowa z aktualnego wyglądu
    console.log("Gra rozpoczęta!");
});
debugEl.innerText = "Ustalanie pozycji GPS...";
Menu.setReady(false, 'Ustalanie pozycji GPS...');
let startHub = null;
// Szybka podróż (tablica ogłoszeń): przed przeładowaniem zapisany cel; ważny 15 minut, zużywany od razu (bez pętli przeładowań)
let travel = null;
try { const t = JSON.parse(localStorage.getItem('woa_travel') || 'null'); localStorage.removeItem('woa_travel'); if (t && Number.isFinite(t.lat) && Number.isFinite(t.lon) && Date.now() - t.t < 15 * 60000) travel = t; } catch (e) { }
if (travel) TravelScreen.show(travel.name, travel.lk);     // animacja jazdy na kapibarze przykrywa menu, dopóki nowe miejsce się nie wczyta
(travel ? Promise.resolve({ lat: travel.lat, lon: travel.lon, accuracy: 0, source: 'travel', note: travel.name, face: travel.face }) : geoService.locate()).then((loc) => {
    if (loc.source === 'travel') { Menu.setReady(false, 'Pobieranie mapy...'); return startWorld(loc); }
    Menu.setReady(false, 'Szukanie najbliższej miejscowości...');
    debugEl.innerText = "Szukanie najbliższej miejscowości...";
    // start w najbliższej miejscowości (przy tablicy ogłoszeń); GPS służy tylko do jej wybrania. Bez wyniku: start w pozycji GPS.
    return NoticeBoard.pick(geoService, loc.lat, loc.lon).catch(() => null).then((hub) => {
        Menu.setReady(false, 'Pobieranie mapy...');
        debugEl.innerText = "Pobieranie mapy terenu i danych OSM...";
        if (!hub) return startWorld(loc);
        startHub = hub;
        return startWorld({ lat: hub.lat, lon: hub.lon, accuracy: 0, source: 'hub', note: hub.name, gps: loc });
    });
}).then(() => {
    if (startHub) NoticeBoard.setHub(startHub, spawn.x, spawn.z);
    initGame();
    playerGroup.visible = false;      // w menu widać tylko krążący świat i postać z podglądu menu
    Menu.setReady(true);
    setTimeout(() => Quests.start(), 3000);                       // zadanie z tablicy szukane w tle (cmentarz z Europy), dopiero gotowe pojawia się na tablicy
    if (travel && travel.charId) Menu.autoPlay(travel.charId);      // po szybkiej podróży postać wchodzi do gry sama (jeśli się da; inaczej wystarczy stuknąć "Graj")
});
