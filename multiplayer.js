// =====================================================================
//  Multiplayer: widzenie innych graczy przez serwer Socket.io (Render)
//
//  - łączy się dopiero po kliknięciu START (i tylko zalogowany gracz),
//  - wysyła WYŁĄCZNIE pozycję postaci w grze (lat/lon punktu w świecie gry, obrót, prędkość),
//    nie śledzi niczego poza tym, co robi postać w grze; po wyjściu z gry rozłącza się,
//  - inni gracze to awatary z Player.create(), z interpolacją ruchu i podpisem z nazwą,
//  - adres serwera: Multiplayer.config.serverUrl, albo ?server=..., albo localStorage 'geo_server_url'.
//    Pusty adres = tryb jednoosobowy (nic się nie dzieje).
// =====================================================================
const Multiplayer = {
    config: {
        serverUrl: 'https://world-of-adventures-server.onrender.com',   // np. 'https://world-of-adventures-server.onrender.com'
        sendHz: 10,
        maxAvatars: 12,
        interp: 10,               // [1/s] jak szybko awatar dąży do pozycji z serwera
        maxSpeed: 6,              // do animacji chodu
        loadTimeoutMs: 70000      // Render po uśpieniu budzi się do ~1 min
    },

    connected: false,
    playing: false,               // true, gdy gracz wszedł do gry wybraną postacią (char_play); dopiero wtedy wysyłamy stan i widzimy świat
    charId: '', nick: '',         // aktywna postać
    chars: [], maxChars: 3,       // lista postaci konta (z serwera)
    _connWaiters: [],
    _rpc: {},                     // op -> { resolve, reject, timer }: oczekujące odpowiedzi na operacje na postaciach
    invAuth: false,               // serwer prowadzi ekwipunek (dostaliśmy 'inv_state'); wtedy wysyłamy tylko operacje
    _opSent: 0,
    _worldOk: false,              // serwer potwierdził wspólny stan świata (dostaliśmy listę 'ents')
    _seq: 0,
    _pending: new Map(),          // seq -> { cb, timer }
    online: 0,
    _socket: null,
    _remote: new Map(),           // id -> { avatar, group, label, tx, tz, rot, speed, name }
    _scene: null, _geo: null, _player: null,
    _sendT: 0, _hud: null, _scriptPromise: null,
    paused: false,                // true podczas szybkiej podróży: nie wysyłamy stanu, dopóki świat nie jest przestawiony

    serverUrl() {
        let u = this.config.serverUrl;
        try {
            if (!u && typeof location !== 'undefined') u = new URLSearchParams(location.search).get('server') || '';
            if (!u) u = localStorage.getItem('geo_server_url') || '';
        } catch (e) {}
        return (u || '').trim().replace(/\/+$/, '');
    },

    init(scene, playerGroup, geo) {
        this._scene = scene; this._player = playerGroup; this._geo = geo;
        this._buildHud();
        if (typeof Auth !== 'undefined') Auth.onChange((u) => { if (!u) this.disconnect(); });   // wylogowanie = koniec sesji na serwerze
    },

    // Komunikaty o serwerze pokazuje okno ustawień (hud.js: koło zębate); tu nic nie rysujemy na ekranie
    _buildHud() { this._hud = this._hud || true; },
    _setHud(text) {
        this._status = text || '';
        if (typeof Hud !== 'undefined') Hud.setStatus(this._status);
    },

    _loadClient(url) {
        if (typeof io !== 'undefined') return Promise.resolve();
        if (this._scriptPromise) return this._scriptPromise;
        this._scriptPromise = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = url + '/socket.io/socket.io.js';
            s.onload = () => resolve();
            s.onerror = () => { this._scriptPromise = null; reject(new Error('Serwer niedostępny')); };
            document.head.appendChild(s);
        });
        return this._scriptPromise;
    },

    // Obietnica: połączono z serwerem (po zalogowaniu; Render po uśpieniu budzi się do ~1 min). Odrzucenie: 'auth' | 'offline' | 'no_server'
    ensureConnected() {
        if (this._socket && this.connected) return Promise.resolve();
        if (!this.serverUrl()) return Promise.reject(new Error('no_server'));
        return new Promise((resolve, reject) => {
            const w = { resolve, reject, timer: setTimeout(() => { this._connWaiters = this._connWaiters.filter(x => x !== w); reject(new Error('offline')); }, this.config.loadTimeoutMs + 5000) };
            this._connWaiters.push(w);
            this.connect();
        });
    },
    _settleConn(err) {
        const list = this._connWaiters; this._connWaiters = [];
        for (const w of list) { clearTimeout(w.timer); if (err) w.reject(new Error(err)); else w.resolve(); }
    },

    // Wołać z kliknięcia (gest użytkownika jest potrzebny do odnowienia tokenu Google po przeładowaniu strony)
    connect() {
        const url = this.serverUrl();
        if (!url || this._socket || this._connecting) return;
        this._connecting = true;
        this._setHud('Łączenie z serwerem… (pierwsze uruchomienie może potrwać ok. minuty)');
        const tokenP = (typeof Auth !== 'undefined') ? Auth.refreshToken() : Promise.resolve(null);   // start okienka od razu, w trakcie kliknięcia
        const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), this.config.loadTimeoutMs));
        Promise.race([Promise.all([this._loadClient(url), tokenP]), timeout]).then(() => {
            this._connecting = false;
            if (this._socket) return;
            const sock = this._socket = io(url, {
                // dane logowania są pobierane przy każdym (ponownym) połączeniu, żeby wysłać aktualny token
                auth: (cb) => cb({
                    name: (typeof Auth !== 'undefined' && Auth.user && Auth.user.name) || 'Gracz',
                    token: (typeof Auth !== 'undefined' && Auth.token()) || undefined
                }),
                reconnection: true, reconnectionDelay: 2000, reconnectionDelayMax: 15000
            });
            sock.on('connect', () => { this.connected = true; this._refreshHud(); this._settleConn(); });
            sock.on('disconnect', () => { this.connected = false; this.playing = false; this._worldOk = false; this.invAuth = false; this._opSent = 0; this._failPending(); this._clearRemote(); if (typeof Enemies !== 'undefined') Enemies.clear(); this._setHud('Rozłączono, łączę ponownie…'); });
            sock.on('connect_error', (e) => {
                if (e && e.message === 'auth') { this._setHud('Serwer odrzucił logowanie (zaloguj się ponownie)'); this._settleConn('auth'); }
                else this._setHud('Łączenie z serwerem…');
            });
            sock.on('online', (n) => { this.online = n; this._refreshHud(); });
            sock.on('players', (list) => this._onPlayers(list));
            sock.on('left', (id) => this._removeRemote(id));
            sock.on('correct', (c) => this._onCorrect(c));
            sock.on('attack', (id) => { const r = this._remote.get(id); if (r) r.atk = 0; });
            sock.on('profile', (p) => this._onProfile(p));
            sock.on('chars', (r) => this._onChars(r));
            sock.on('quest', (q) => { if (typeof Quests !== 'undefined') Quests.setQuest(q); });
            sock.on('chat', (m) => { if (typeof ChatUI !== 'undefined') ChatUI.receive(m); });
            sock.on('social', (s) => { if (typeof SocialUI !== 'undefined') SocialUI.onSocial(s); });
            sock.on('party', (p) => { if (typeof SocialUI !== 'undefined') SocialUI.onParty(p); });
            sock.on('party_invite', (i) => { if (typeof SocialUI !== 'undefined') SocialUI.onInvite(i); });
            sock.on('social_note', (n) => { if (typeof SocialUI !== 'undefined') SocialUI.toast(n && n.text); });
            sock.on('social_error', (e) => { if (typeof SocialUI !== 'undefined') SocialUI.onError(e); });
            sock.on('found', (f) => { if (typeof SocialUI !== 'undefined') SocialUI.onFound(f); });
            sock.on('chat_error', (e) => { if (typeof ChatUI !== 'undefined') ChatUI.onError(e); });
            sock.on('char_created', (c) => this._rpcDone('char_create', c));
            sock.on('char_error', (e) => this._rpcFail(e));
            sock.on('ents', (e) => this._onEnts(e));
            sock.on('inv_state', (s) => this._onInvState(s));
            sock.on('ent', (e) => this._onEnt(e));
            sock.on('harvest_result', (r) => this._onHarvestResult(r));
            sock.on('hubs', (l) => { if (typeof SafeZone !== 'undefined') SafeZone.set(l); });          // tablice i białe strefy (serwer jest sędzią)
            sock.on('enemies', (l) => { if (typeof Enemies !== 'undefined') Enemies.apply(l); });
            sock.on('hp', (h) => { if (typeof Enemies !== 'undefined') Enemies.setHp(h); });
            sock.on('respawn', (c) => { this._onCorrect(c); if (typeof Enemies !== 'undefined') Enemies.onDeath(); });
            sock.on('skills', (m) => { if (typeof Sheet !== 'undefined') Sheet.onSkills(m); });
            sock.on('pquests', (m) => { if (typeof Quests !== 'undefined') Quests.onProg(m); });
            sock.on('loot', (l) => { if (typeof Enemies !== 'undefined') Enemies.onLoot(l); });
        }).catch(() => { this._connecting = false; this._setHud('Brak połączenia z serwerem'); this._settleConn('offline'); });
    },

    // ---- Postacie konta (serwer: characters.js) ----
    // Operacja z odpowiedzią: op = nazwa zdarzenia; kończy się obietnicą (wynik zależy od operacji) albo błędem z kodem powodu
    _call(op, payload) {
        if (!this._socket || !this.connected) return Promise.reject(new Error('offline'));
        return new Promise((resolve, reject) => {
            const prev = this._rpc[op]; if (prev) { clearTimeout(prev.timer); prev.reject(new Error('replaced')); }
            const timer = setTimeout(() => { delete this._rpc[op]; reject(new Error('timeout')); }, 20000);
            this._rpc[op] = { resolve, reject, timer };
            this._socket.emit(op, payload || {});
        });
    },
    _rpcDone(op, value) { const r = this._rpc[op]; if (!r) return; clearTimeout(r.timer); delete this._rpc[op]; r.resolve(value); },
    _rpcFail(e) { const r = e && this._rpc[e.op]; if (!r) return; clearTimeout(r.timer); delete this._rpc[e.op]; r.reject(new Error(e.reason || 'server')); },

    // Lista przyszła (po chars_list, edycji, usuwaniu, anulowaniu i tworzeniu)
    _onChars(r) {
        if (!r || !Array.isArray(r.list)) return;
        this.chars = r.list; this.maxChars = r.max || 3;
        for (const op of ['chars_list', 'char_edit', 'char_delete', 'char_undelete']) this._rpcDone(op, this.chars);
    },
    // Czat: ch = 'local' | 'global'; zwraca false, gdy nie ma połączenia / postać nie gra
    sendChat(ch, text) {
        if (!this._socket || !this.connected || !this.playing) return false;
        this._socket.emit('chat', { ch, text });
        return true;
    },
    // Społeczność (znajomi, drużyna, szukanie): op = nazwa zdarzenia serwera; zwraca false bez połączenia
    sendSocial(op, payload) {
        if (!this._socket || !this.connected || !this.playing) return false;
        this._socket.emit(op, payload || {});
        return true;
    },
    listChars() { return this._call('chars_list'); },
    createChar(nick, look) { return this._call('char_create', { nick, look }); },
    editChar(id, look) { return this._call('char_edit', { id, look }); },
    deleteChar(id, nick) { return this._call('char_delete', { id, nick }); },
    undeleteChar(id) { return this._call('char_undelete', { id }); },
    // Wchodzi do gry wybraną postacią: po odpowiedzi serwera mamy jej wygląd i ekwipunek
    playChar(id) { return this._call('char_play', { id }); },
    // Wyjście do menu: serwer zdejmuje postać ze świata, my czyścimy wszystko, co z niej pochodzi
    // Szybka podróż w miejscu (bez przeładowania gry): serwer sprawdza zadanie i sam wyznacza cel; odpowiedź { ok, lat, lon, faceLat, faceLon, name } albo { ok:false, reason }.
    // Bez połączenia z serwerem (tryb jednoosobowy) cel bierzemy od klienta (local).
    // arg: id zadania albo 'home' (powrót do miasta początkowego)
    travel(arg, local) {
        return new Promise((resolve) => {
            if (!this._socket || !this.connected || !this.playing) return resolve(Object.assign({ ok: true, local: true }, local));
            const timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), 15000);
            this._socket.emit('travel', arg === 'home' ? { home: true } : { id: arg }, (r) => { clearTimeout(timer); resolve(r && r.ok ? r : { ok: false, reason: (r && r.reason) || 'error' }); });
        });
    },
    // Paczka OSM okolicy celu (gzip dekoduje przeglądarka): { z, tiles:[{tx,ty,elements}] } albo null (serwer nie ma - klient pobierze sam)
    async fetchQuestOsm(qid) {
        const base = this.serverUrl(); if (!base || !qid) return null;
        const ac = new AbortController(), to = setTimeout(() => ac.abort(), 50000);
        const t0 = performance.now();
        try {
            const res = await fetch(base.replace(/\/+$/, '') + '/quest-osm/' + encodeURIComponent(qid), { signal: ac.signal });
            if (!res.ok) { DebugLog.mark('paczka', `serwer: HTTP ${res.status} po ${Math.round(performance.now() - t0)} ms`); return null; }
            const j = await res.json();
            DebugLog.mark('paczka', `pobrana po ${Math.round(performance.now() - t0)} ms: kafelki ${j && j.tiles ? j.tiles.length : 0}, minimapa ${j && j.ovw ? 'tak' : 'nie'}, miejscowości ${j && j.plc ? 'tak' : 'nie'}`);
            return j && Array.isArray(j.tiles) ? j : null;
        } catch (e) { DebugLog.mark('paczka', `błąd po ${Math.round(performance.now() - t0)} ms: ${e && e.message || e}`); return null; } finally { clearTimeout(to); }
    },
    // Świat jest już przestawiony na nowe miejsce: czyścimy innych graczy i wrogów starego regionu i wznawiamy wysyłanie stanu (serwer odeśle wyczerpane rośliny nowego regionu)
    afterTravel() {
        this._worldOk = false; this._clearRemote(); this._sendT = 1; this.paused = false;
        if (typeof Enemies !== 'undefined') Enemies.clear();
    },

    leaveChar() {
        if (this._socket && this.connected) this._socket.emit('char_leave');
        this.playing = false; this._worldOk = false; this.invAuth = false; this._opSent = 0; this.charId = ''; this.nick = '';
        this._failPending(); this._clearRemote();
        if (typeof Enemies !== 'undefined') Enemies.clear();
        if (typeof ChatUI !== 'undefined') ChatUI.reset();
        if (typeof SocialUI !== 'undefined') SocialUI.reset();
    },

    // Serwer przyjął postać: ustawiamy jej wygląd i osobny ekwipunek (jego stan przyjdzie zaraz jako 'inv_state')
    _onProfile(p) {
        if (!p || typeof p.id !== 'string') return;
        this.charId = p.id; this.nick = p.nick || ''; this.playing = true; this._sendT = 1;
        try { localStorage.setItem('woa_lastchar', p.id); } catch (e) { }       // do automatycznego wejścia po szybkiej podróży
        if (typeof Inventory !== 'undefined') Inventory.setCharacter(p.id);
        if (Array.isArray(p.look) && typeof Appearance !== 'undefined') Appearance.setFromServer(p.look);
        this._rpcDone('char_play', p);
    },

    // ---- Wspólny stan świata (rośliny, kamienie): serwer jest sędzią ----
    get worldSync() { return !!(this._socket && this.connected && this._worldOk); },

    // Lista wyczerpanych obiektów regionu (po wejściu do gry / zmianie regionu): zastępuje poprzedni stan
    _onEnts(e) {
        this._worldOk = true;
        if (typeof Plants !== 'undefined') Plants.remoteDead.clear();
        if (typeof Stones !== 'undefined') Stones.clearRemote();
        for (const d of (e && Array.isArray(e.dead) ? e.dead : [])) this._applyEnt(d.id, true, d.ms, false);
    },
    // Zmiana pojedynczego obiektu (ktoś w pobliżu uderzył drzewo / podniósł kamień)
    _onEnt(e) { if (e && typeof e.id === 'string') this._applyEnt(e.id, !!e.dead, e.ms, true); },
    _applyEnt(id, dead, ms, shake) {
        const kind = id.split('|')[1];
        if (kind === 's') { if (typeof Stones !== 'undefined') Stones.applyRemote(id, dead, ms); }
        else if (typeof Plants !== 'undefined') Plants.applyRemote(id, dead, ms, shake);
    },

    // Prośba o zebranie: req = { id, kind: 'tree'|'bush'|'stone', sp? }. cb({ ok, drops, reason }) po odpowiedzi serwera.
    requestHarvest(req, cb) {
        const seq = ++this._seq;
        const timer = setTimeout(() => { this._pending.delete(seq); cb({ ok: false, reason: 'timeout' }); }, 5000);
        this._pending.set(seq, { cb, timer, id: req.id });
        this._socket.emit('harvest', { seq, id: req.id, kind: req.kind, sp: req.sp });
    },
    _onHarvestResult(r) {
        const p = r && this._pending.get(r.seq);
        if (!p) return;
        clearTimeout(p.timer);
        this._pending.delete(r.seq);
        if (!r.ok && r.reason === 'dead' && p.id) this._applyEnt(p.id, true, r.ms, false);
        p.cb(r);
    },
    _failPending() {
        for (const [, p] of this._pending) { clearTimeout(p.timer); p.cb({ ok: false, reason: 'timeout' }); }
        this._pending.clear();
    },

    // Ekwipunek prowadzi serwer: pełny stan przychodzi jako 'inv_state'. `ack` = numer ostatniej naszej operacji, którą serwer
    // uwzględnił; gdy mamy jeszcze operacje w drodze (ack < wysłane), pomijamy ten stan, bo kolejny będzie nowszy.
    _onInvState(s) {
        if (!s || !s.inv) return;
        this.invAuth = true;
        if ((s.ack || 0) >= this._opSent && typeof Inventory !== 'undefined') Inventory.importData(s.inv);
    },
    sendInvOp(op) {
        if (!this._socket || !this.connected) return;
        op.n = ++this._opSent;
        this._socket.emit('inv_op', op);
    },


    // Zgłasza serwerowi tablicę ogłoszeń przy graczu; serwer wiąże ją po potwierdzeniu przez inne konto. Zwraca { ok, status } albo null.
    claimHub(lat, lon, kind) {
        return new Promise((resolve) => {
            if (!this._socket || !this.connected || !this.playing) return resolve(null);
            const timer = setTimeout(() => resolve(null), 5000);
            this._socket.emit('hub', { lat, lon, kind }, (r) => { clearTimeout(timer); resolve(r || null); });
        });
    },

    // Zadanie osobiste: op 'accept' | 'claim'; zwraca { ok, reason, gold, exp } albo null (brak odpowiedzi)
    pquest(op, id) {
        return new Promise((resolve) => {
            if (!this._socket || !this.connected || !this.playing) return resolve(null);
            const timer = setTimeout(() => resolve(null), 5000);
            this._socket.emit('pquest', { op, id }, (r) => { clearTimeout(timer); resolve(r || null); });
        });
    },

    // Kupiec i użycie przedmiotów: obie operacje rozstrzyga serwer (odpowiedź { ok, reason, ... } albo null)
    _ask(ev, payload) {
        return new Promise((resolve) => {
            if (!this._socket || !this.connected || !this.playing) return resolve(null);
            const timer = setTimeout(() => resolve(null), 5000);
            this._socket.emit(ev, payload, (r) => { clearTimeout(timer); resolve(r || null); });
        });
    },
    shopList() { return this._ask('shop', { op: 'list' }); },
    shopBuy(id, n) { return this._ask('shop', { op: 'buy', id, n: n || 1 }); },
    useItem(i) { return this._ask('use_item', { i }); },

    sendAttack() { if (this._socket && this.connected) this._socket.emit('attack'); },

    disconnect() {
        if (this._socket) { try { this._socket.disconnect(); } catch (e) {} this._socket = null; }
        this.connected = false;
        this.playing = false;
        this._worldOk = false;
        this.invAuth = false;
        this._opSent = 0;
        this._failPending();
        this._connecting = false;
        this._clearRemote();
        this._setHud('');
    },

    _refreshHud() { this._setHud('Online: ' + this.online); },

    _onCorrect(c) {
        if (!c || !this._geo || !this._player) return;
        const m = this._geo.latlonToM(c.lat, c.lon);
        this._player.position.x = m.x; this._player.position.z = m.z;
    },

    _onPlayers(list) {
        if (!Array.isArray(list) || !this.playing) return;
        const seen = new Set();
        for (const p of list.slice(0, this.config.maxAvatars)) {
            if (!p || typeof p.id !== 'string' || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
            seen.add(p.id);
            const m = this._geo.latlonToM(p.lat, p.lon);
            let r = this._remote.get(p.id);
            if (!r) r = this._addRemote(p, m);
            r.tx = m.x; r.tz = m.z; r.rot = Number.isFinite(p.rot) ? p.rot : r.rot; r.speed = p.speed || 0;
            if (typeof Appearance !== 'undefined' && Array.isArray(p.lk)) {
                const look = Appearance.decode(p.lk);
                if (!r.look || !Appearance.same(r.look, look)) { r.look = look; Player.applyAppearance(r.avatar, look); }
            }
            const mt = p.mt ? 1 : 0;
            if (mt !== (r.mt || 0)) this._setRemoteMount(r, mt);          // gracz wsiadł / zsiadł z wierzchowca
            if (r.hl !== (p.hl || '') || r.hr !== (p.hr || '')) {      // zmiana przedmiotów w dłoniach
                r.hl = p.hl || ''; r.hr = p.hr || '';
                if (typeof Inventory !== 'undefined') Inventory._applyHeld(r.avatar, { handL: r.hl || null, handR: r.hr || null });
            }
        }
        for (const id of Array.from(this._remote.keys())) if (!seen.has(id)) this._removeRemote(id);
    },

    _addRemote(p, m) {
        const avatar = Player.create(typeof Appearance !== 'undefined' && Array.isArray(p.lk) ? Appearance.decode(p.lk) : undefined);
        const group = new THREE.Group();
        group.add(avatar.root);
        group.position.set(m.x, 0, m.z);
        const label = this._makeLabel(p.name || 'Gracz');
        group.add(label);
        this._scene.add(group);
        const r = { avatar, group, label, tx: m.x, tz: m.z, rot: p.rot || 0, speed: 0, name: p.name, y: 0, atk: -1, hl: '', hr: '', look: (typeof Appearance !== 'undefined' && Array.isArray(p.lk)) ? Appearance.decode(p.lk) : null };
        this._remote.set(p.id, r);
        return r;
    },

    // Zdalny gracz na wierzchowcu: kapibara pod jego awatarem (ta sama poza siedząca co u nas)
    _setRemoteMount(r, on) {
        r.mt = on;
        if (typeof CapyModel === 'undefined' || typeof Mount === 'undefined') return;
        if (on) {
            if (!r.rig) { r.rig = CapyModel.create(); r.group.add(r.rig.root); }
            r.rig.root.visible = true; r.seatY = Mount.sit(r.avatar, r.rig);
            r.label.position.y = 3.0;
        } else {
            if (r.rig) r.rig.root.visible = false;
            Mount.unsit(r.avatar, null);
            r.label.position.y = 2.2;
        }
    },

    _makeLabel(text) {
        const c = document.createElement('canvas'); c.width = 256; c.height = 64;
        const g = c.getContext('2d');
        g.font = 'bold 30px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,.7)'; g.strokeText(text, 128, 32);
        g.fillStyle = '#fff'; g.fillText(text, 128, 32);
        const tex = new THREE.CanvasTexture(c);
        const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
        spr.scale.set(1.6, 0.4, 1);
        spr.position.y = 2.2;
        spr.renderOrder = 10;
        return spr;
    },

    _removeRemote(id) {
        const r = this._remote.get(id);
        if (!r) return;
        this._scene.remove(r.group);
        if (r.rig) r.rig.dispose();
        if (r.avatar.dispose) r.avatar.dispose();
        if (r.label.material.map) r.label.material.map.dispose();
        r.label.material.dispose();
        this._remote.delete(id);
    },

    _clearRemote() { for (const id of Array.from(this._remote.keys())) this._removeRemote(id); },

    // Wołać co klatkę (po przesunięciu gracza)
    update(delta, getHeight) {
        if (!this._socket || !this._player) return;
        const c = this.config;

        // wysyłanie własnego stanu
        this._sendT += delta;
        if (this.connected && this.playing && !this.paused && this._sendT >= 1 / c.sendHz) {
            this._sendT = 0;
            const pos = this._player.position;
            const ll = this._geo.mToLatLon(pos.x, pos.z);
            const st = (typeof playerController !== 'undefined' && playerController.state) || {};
            this._socket.volatile.emit('state', { lat: ll.lat, lon: ll.lon, rot: this._player.rotation.y, speed: st.speed || 0, rk: (typeof geoService !== 'undefined' && geoService.regionKey) || '',
                mt: (typeof Mount !== 'undefined' && Mount.active) ? 1 : 0, hl: (typeof Inventory !== 'undefined' && Inventory.equip.handL) || '', hr: (typeof Inventory !== 'undefined' && Inventory.equip.handR) || '' });
        }

        // interpolacja innych graczy
        const k = Math.min(1, delta * c.interp);
        for (const r of this._remote.values()) {
            const g = r.group;
            const dx = r.tx - g.position.x, dz = r.tz - g.position.z;
            if (dx * dx + dz * dz > 400) { g.position.x = r.tx; g.position.z = r.tz; }   // duży skok: bez płynięcia
            else { g.position.x += dx * k; g.position.z += dz * k; }
            const h = getHeight ? getHeight(g.position.x, g.position.z) : 0;
            g.position.y += (h - g.position.y) * Math.min(1, delta * 12);
            let dr = r.rot - g.rotation.y; dr = Math.atan2(Math.sin(dr), Math.cos(dr));
            g.rotation.y += dr * k;
            const moving = Math.hypot(dx, dz) * c.interp;      // faktyczna prędkość pozorna [m/s]
            const speed = Math.min(c.maxSpeed, Math.max(r.speed, moving > 0.3 ? moving : 0));
            if (r.mt && r.rig) {                                 // jedzie: kapibara biegnie, jeździec siedzi
                r.rig.update(delta, Math.max(r.speed, moving > 0.3 ? moving : 0));
                r.avatar.root.position.y = r.seatY + (r.rig.body.position.y - CapyModel.BODY_Y) * CapyModel.config.riderBob;
                r.avatar.update(delta, { speed: 0, maxSpeed: c.maxSpeed, slope: 0, grounded: true, groundHeight: null, mounted: true });
            } else r.avatar.update(delta, { speed, maxSpeed: c.maxSpeed, slope: 0, grounded: true, groundHeight: getHeight || null });
            if (r.atk >= 0 && typeof Gather !== 'undefined') {      // zamach innego gracza
                r.atk += delta;
                if (r.atk >= Gather.total) r.atk = -1; else Gather._applyPose(r.avatar, r.atk);
            }
        }
    }
};
if (typeof module !== 'undefined') module.exports = Multiplayer;
