// =====================================================================
//  INVENTORY - plecak i ekwipunek gracza.
//
//  Co tu jest:
//   - przycisk plecaka (prawy górny róg ekranu) otwierający panel,
//   - kraciaste pole (siatka) z przedmiotami + sześć okienek ekwipunku:
//     głowa, tors, nogi, peleryna, lewa ręka, prawa ręka,
//   - po lewej: postać stojąca przodem do kamery, w animacji spoczynku (idle) - osobna scena podglądu;
//     przeciągnięcie palcem w bok obraca postać (z lekką bezwładnością),
//   - przedmiot założony na rękę pojawia się też w dłoni postaci w grze i w podglądzie,
//   - przycisk "Podnieś" (pod plecakiem): podnosi najbliższy kamień z ziemi (stones.js); świeci się, gdy jakiś leży w zasięgu,
//   - zapis stanu w localStorage.
//
//  Obsługa (dotykiem): stuknij przedmiot -> zaznaczony; stuknij puste pole siatki albo okienko
//  ekwipunku -> przedmiot tam trafia (z wymianą, jeśli było zajęte). Przycisk "Załóż" / "Zdejmij"
//  robi to samo jednym stuknięciem. Pasujące okienka podświetlają się na zielono.
//
//  Jak dodać przedmiot: dopisz wpis do Inventory.items (nazwa, opis, w jakie okienka pasuje, ikona SVG,
//  opcjonalnie held() - model w dłoni, weapon - parametry broni). Przedmiot na głowę/tors/nogi/pelerynę
//  da się już założyć (slots: ['head']), ale model na postaci trzeba dopisać (patrz _applyHeld).
//
//  Plik ładowany w głównym wątku (index.html), po player.js i stones.js.
//  main.js: Inventory.init() raz; Inventory.bindAvatar(avatar) po utworzeniu postaci;
//           Inventory.update(delta, pozycjaGracza) co klatkę; gdy Inventory.isOpen, świat nie jest rysowany.
// =====================================================================
const Inventory = {

    config: {
        columns: 6,                 // szerokość siatki [pól]
        rows: 5,                    // wysokość siatki [pól]
        pickupRadius: 1.6,          // [m] z jakiej odległości można podnieść kamień przyciskiem
        pickupEvery: 0.15,          // [s] jak często sprawdzamy, czy coś leży w zasięgu (świecenie przycisku)
        saveKey: 'geo_inventory_v1',   // + ':' + identyfikator konta Google (patrz _key)

        // Kamera podglądu (postać ma ok. 1,9 m z włosami; podgląd jest wąski, po lewej od krzyża okienek)
        preview: { fov: 28, distance: 4.9, targetY: 0.95 },
        rotateSpeed: 0.012,         // [rad na piksel] jak szybko palec obraca postać
        rotateDamping: 4            // [1/s] jak szybko wytracana jest bezwładność po puszczeniu
    },

    // Okienka ekwipunku w kształcie krzyża (siatka 3x3: col 1-3, row 1-3):
    //          [ głowa ] [peleryna]
    //  [P.ręka][  tors ] [L.ręka]
    //          [ nogi  ]
    //          [wierzch.]
    // Prawa ręka postaci jest po lewej stronie krzyża, bo postać stoi przodem do gracza.
    slots: [
        { id: 'head',  label: 'Głowa',      col: 2, row: 1 },
        { id: 'cape',  label: 'Peleryna',   col: 3, row: 1 },
        { id: 'handR', label: 'Prawa ręka', col: 1, row: 2 },
        { id: 'torso', label: 'Tors',       col: 2, row: 2 },
        { id: 'handL', label: 'Lewa ręka',  col: 3, row: 2 },
        { id: 'legs',  label: 'Nogi',       col: 2, row: 3 },
        { id: 'mount', label: 'Wierzchowiec', col: 2, row: 4 }      // pod nogami; przycisk z głową konia (mount.js) sadza postać na wierzchowcu
    ],

    // =================================================================
    //  KATALOG PRZEDMIOTÓW
    //    name, desc   teksty w interfejsie
    //    slots        do jakich okienek pasuje (pierwsze = domyślne przy "Załóż")
    //    stack        ile sztuk mieści jedno pole siatki
    //    icon         SVG (viewBox 0 0 40 40) pokazywane w polu
    //    weapon       { slot, damage }: działa jako broń, gdy leży w tym okienku
    //    held()       (opcjonalnie) tworzy model trzymany w dłoni (Object3D, układ dłoni)
    // =================================================================
    items: {
        stone: {
            name: 'Kamień',
            desc: 'Gładki kamień wielkości dłoni. Trzymany w prawej ręce służy jako prowizoryczna broń (obrażenia 3).',
            slots: ['handR', 'handL'],
            stack: 20,
            weapon: { slot: 'handR', damage: 3 },
            icon: '<svg viewBox="0 0 40 40"><path d="M6 27 L9 15 L19 7 L31 10 L35 22 L29 32 L13 33 Z" fill="#8c887f" stroke="#3d3a36" stroke-width="2" stroke-linejoin="round"/><path d="M9 15 L19 7 L22 16 L13 23 Z" fill="#b0aca2"/><path d="M22 16 L31 10 L35 22 L26 24 Z" fill="#76726a"/><path d="M13 23 L22 16 L26 24 L29 32 L13 33 Z" fill="#6b675f"/></svg>',
            held() {
                const m = new THREE.Mesh(Stones.geometry, Inventory._stoneMat);
                m.scale.set(0.095, 0.072, 0.085);
                m.position.set(0, -0.13, 0.07);
                m.rotation.set(0.3, 0.6, 0);
                return m;
            }
        },
        stick: {
            name: 'Kij',
            desc: 'Prosty, wytrzymały patyk z krzaka lub drzewa. Przyda się do wyrobu narzędzi i ogniska.',
            slots: [],
            stack: 30,
            icon: '<svg viewBox="0 0 40 40"><path d="M7 33 L31 7" stroke="#3b2814" stroke-width="7" stroke-linecap="round"/><path d="M7 33 L31 7" stroke="#9a6a3a" stroke-width="4.5" stroke-linecap="round"/><path d="M20 20 L29 22 M25 14 L24 8" stroke="#7a512a" stroke-width="2.5" stroke-linecap="round"/><path d="M10 30 L27 11" stroke="#c4955a" stroke-width="1.2" stroke-linecap="round"/></svg>'
        },
        fibre: {
            name: 'Włókna roślinne',
            desc: 'Pęk prymitywnych, wytrzymałych włókien. Po skręceniu dadzą sznur.',
            slots: [],
            stack: 30,
            icon: '<svg viewBox="0 0 40 40"><path d="M8 34 C10 22 14 14 12 6 M14 35 C16 24 22 16 21 6 M21 35 C22 25 28 17 31 8 M27 35 C27 27 31 22 35 16" stroke="#3d4a1c" stroke-width="5" stroke-linecap="round" fill="none"/><path d="M8 34 C10 22 14 14 12 6 M14 35 C16 24 22 16 21 6 M21 35 C22 25 28 17 31 8 M27 35 C27 27 31 22 35 16" stroke="#a9b45a" stroke-width="2.6" stroke-linecap="round" fill="none"/><path d="M6 31 L36 31" stroke="#8a5a2c" stroke-width="3" stroke-linecap="round"/></svg>'
        },
        pelt: {
            name: 'Skóra wilka',
            desc: 'Gruba, ciepła skóra wilka. Przyda się do wyrobu odzieży.',
            slots: [],
            stack: 20,
            icon: '<svg viewBox="0 0 40 40"><path d="M8 10 C14 6 26 6 32 10 C36 16 35 24 31 30 C28 35 24 33 20 36 C16 33 12 35 9 30 C5 24 4 16 8 10 Z" fill="#7b7468" stroke="#3a352d" stroke-width="2" stroke-linejoin="round"/><path d="M12 14 C17 11 23 11 28 14 C30 19 29 24 26 28 C23 30 17 30 14 28 C11 24 10 19 12 14 Z" fill="#9a9284"/><path d="M15 18 L18 22 M22 17 L25 21 M18 25 L22 27" stroke="#5f594e" stroke-width="2" stroke-linecap="round"/></svg>'
        },
        capybara: {
            name: 'Kapibara',
            desc: 'Spokojna, wytrzymała kapibara z siodłem. Włóż ją do okienka "Wierzchowiec" pod nogami i stuknij przycisk z głową konia, żeby wsiąść. Jazda jest szybsza niż chód, ale na wierzchowcu nie wejdziesz do budynku ani nie będziesz walczyć.',
            slots: ['mount'],
            stack: 1,
            icon: '<svg viewBox="0 0 40 40"><ellipse cx="20" cy="26" rx="14" ry="8.5" fill="#9a6b3e" stroke="#3b2814" stroke-width="2"/><path d="M26 22 C26 14 31 12 35 15 C37 17 37 21 35 23 L28 25 Z" fill="#a87a4a" stroke="#3b2814" stroke-width="2" stroke-linejoin="round"/><circle cx="32" cy="17.5" r="1.3" fill="#140c07"/><path d="M27 14 L29 11 L31 14" fill="#8a5d33" stroke="#3b2814" stroke-width="1.5" stroke-linejoin="round"/><path d="M11 21 C15 17 22 17 25 21 L24 24 L12 24 Z" fill="#7a1f26" stroke="#d9b25b" stroke-width="1.5" stroke-linejoin="round"/><rect x="14" y="31" width="3.4" height="6" rx="1.5" fill="#6d4a2a" stroke="#3b2814" stroke-width="1.5"/><rect x="26" y="31" width="3.4" height="6" rx="1.5" fill="#6d4a2a" stroke="#3b2814" stroke-width="1.5"/></svg>'
        },
        spear: {
            name: 'Włócznia',
            desc: 'Długi kij z kamiennym grotem. Najlepsza broń do walki w zwarciu (obrażenia 10, większy zasięg). Trzymana w prawej ręce.',
            slots: ['handR'],
            stack: 1,
            weapon: { slot: 'handR', damage: 10, reach: 3.2 },
            icon: '<svg viewBox="0 0 40 40"><path d="M7 34 L29 12" stroke="#3b2814" stroke-width="5" stroke-linecap="round"/><path d="M7 34 L29 12" stroke="#9a6a3a" stroke-width="3" stroke-linecap="round"/><path d="M27 8 L34 6 L32 13 L26 15 Z" fill="#9b978d" stroke="#3d3a36" stroke-width="2" stroke-linejoin="round"/></svg>',
            held() { return Inventory._heldTool('spear'); }
        },
        axe: {
            name: 'Siekiera',
            desc: 'Kamienny topór na kiju. Z drzew zbierasz dwa razy więcej. Obrażenia 8. Trzymana w prawej ręce.',
            slots: ['handR'],
            stack: 1,
            weapon: { slot: 'handR', damage: 8, reach: 2.4, tool: 'tree' },
            icon: '<svg viewBox="0 0 40 40"><path d="M9 33 L28 9" stroke="#3b2814" stroke-width="5" stroke-linecap="round"/><path d="M9 33 L28 9" stroke="#9a6a3a" stroke-width="3" stroke-linecap="round"/><path d="M22 6 L33 10 L32 22 L26 20 L24 14 Z" fill="#8c887f" stroke="#3d3a36" stroke-width="2" stroke-linejoin="round"/></svg>',
            held() { return Inventory._heldTool('axe'); }
        },
        pickaxe: {
            name: 'Kilof',
            desc: 'Kamienne ostrze na kiju. Z kamieni zbierasz dwa razy więcej. Obrażenia 6. Trzymany w prawej ręce.',
            slots: ['handR'],
            stack: 1,
            weapon: { slot: 'handR', damage: 6, reach: 2.4, tool: 'stone' },
            icon: '<svg viewBox="0 0 40 40"><path d="M9 33 L26 14" stroke="#3b2814" stroke-width="5" stroke-linecap="round"/><path d="M9 33 L26 14" stroke="#9a6a3a" stroke-width="3" stroke-linecap="round"/><path d="M12 12 C18 6 30 8 35 16 L31 17 C27 12 20 11 16 14 Z" fill="#8c887f" stroke="#3d3a36" stroke-width="2" stroke-linejoin="round"/></svg>',
            held() { return Inventory._heldTool('pickaxe'); }
        },
        bow: {
            name: 'Łuk',
            desc: 'Prosty łuk ze skórzanym uchwytem. Strzela bez końca na dystans ok. 15 m (obrażenia 8). Trzymany w prawej ręce.',
            slots: ['handR'],
            stack: 1,
            weapon: { slot: 'handR', damage: 8, ranged: 15 },
            icon: '<svg viewBox="0 0 40 40"><path d="M12 5 C30 10 30 30 12 35" stroke="#3b2814" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M12 5 C30 10 30 30 12 35" stroke="#9a6a3a" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M12 5 L12 35" stroke="#e8e0cc" stroke-width="1.2"/><rect x="22" y="17" width="5" height="6" rx="1" fill="#6b5b4a"/></svg>',
            held() { return Inventory._heldTool('bow'); }
        },
        sword: {
            name: 'Prosty miecz',
            desc: 'Prosty żelazny miecz. Szybki i poręczny (obrażenia 9, zasięg 2,6 m). Trzymany w prawej ręce. Rozwija umiejętność "Walka mieczem".',
            slots: ['handR'],
            stack: 1,
            weapon: { slot: 'handR', damage: 9, reach: 2.6 },
            icon: '<svg viewBox="0 0 40 40"><path d="M8 32 L28 8" stroke="#3a3f45" stroke-width="7" stroke-linecap="round"/><path d="M8 32 L28 8" stroke="#c9d1d8" stroke-width="4" stroke-linecap="round"/><path d="M10 24 L18 31" stroke="#3b2814" stroke-width="5" stroke-linecap="round"/><path d="M10 24 L18 31" stroke="#9a6a3a" stroke-width="3" stroke-linecap="round"/><path d="M5 36 L10 31" stroke="#3b2814" stroke-width="5" stroke-linecap="round"/></svg>',
            held() { return Inventory._heldTool('sword'); }
        },
        shield: {
            name: 'Drewniana tarcza',
            desc: 'Okrągła tarcza z desek, obita żelazem. Trzymana w lewej ręce. +3 do obrony: każde otrzymane trafienie jest słabsze o 3 punkty.',
            slots: ['handL'],
            stack: 1,
            defense: 3,
            icon: '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="14" fill="#9a6a3a" stroke="#3b2814" stroke-width="2.5"/><path d="M13 8 L13 32 M20 6 L20 34 M27 8 L27 32" stroke="#6b4522" stroke-width="2"/><circle cx="20" cy="20" r="4.5" fill="#9b978d" stroke="#3a3f45" stroke-width="2"/></svg>',
            held() { return Inventory._heldTool('shield'); }
        },
        potion_hp: {
            name: 'Mikstura zdrowia',
            desc: 'Czerwony płyn w szklanej butelce. Po użyciu przywraca 40 punktów zdrowia.',
            slots: [], stack: 10, use: true,
            icon: '<svg viewBox="0 0 40 40"><path d="M16 6 H24 V14 C31 18 33 25 30 31 C28 35 12 35 10 31 C7 25 9 18 16 14 Z" fill="#d64045" stroke="#3a1215" stroke-width="2.2" stroke-linejoin="round"/><rect x="15" y="4" width="10" height="5" rx="1.5" fill="#b07c4f" stroke="#3b2814" stroke-width="1.8"/><path d="M14 24 C17 27 23 27 26 24" stroke="#ffb3b6" stroke-width="2" fill="none" stroke-linecap="round"/></svg>'
        },
        potion_mp: {
            name: 'Mikstura many',
            desc: 'Niebieski płyn w szklanej butelce. Po użyciu przywraca 50 many (mana na razie nie jest jeszcze zużywana, więc nie da się jej użyć, gdy jest pełna).',
            slots: [], stack: 10, use: true,
            icon: '<svg viewBox="0 0 40 40"><path d="M16 6 H24 V14 C31 18 33 25 30 31 C28 35 12 35 10 31 C7 25 9 18 16 14 Z" fill="#3a86ff" stroke="#10224a" stroke-width="2.2" stroke-linejoin="round"/><rect x="15" y="4" width="10" height="5" rx="1.5" fill="#b07c4f" stroke="#3b2814" stroke-width="1.8"/><path d="M14 24 C17 27 23 27 26 24" stroke="#b5d2ff" stroke-width="2" fill="none" stroke-linecap="round"/></svg>'
        },
        hotdog: {
            name: 'Bułka z parówką',
            desc: 'Ciepła bułka z parówką. Po zjedzeniu zwiększa maksymalne życie o 5% i przyspiesza regenerację zdrowia na pół godziny.',
            slots: [], stack: 10, use: true,
            icon: '<svg viewBox="0 0 40 40"><path d="M5 22 C5 13 35 13 35 22 C35 30 5 30 5 22 Z" fill="#e0b060" stroke="#6b4522" stroke-width="2.2"/><rect x="7" y="16" width="26" height="8" rx="4" fill="#c4543c" stroke="#5a1f14" stroke-width="2"/><path d="M9 20 C14 17 18 23 23 19 C27 16 30 21 32 19" stroke="#f3d24a" stroke-width="2" fill="none" stroke-linecap="round"/></svg>'
        }
    },

    // Prosty model trzymanego narzędzia z brył (układ dłoni jak w kamieniu; kształt do dopracowania)
    _heldTool(kind) {
        const g = new THREE.Group(), wood = this._woodMat || (this._woodMat = new THREE.MeshLambertMaterial({ color: 0x8a5e32 })),
            stoneM = this._stoneMat, fur = this._furMat || (this._furMat = new THREE.MeshLambertMaterial({ color: 0x6b5b4a }));
        const part = (geo, mat, sx, sy, sz, x, y, z, rx) => { const m = new THREE.Mesh(geo, mat); m.scale.set(sx, sy, sz); m.position.set(x, y, z); if (rx) m.rotation.x = rx; g.add(m); return m; };
        const box = this._boxGeo || (this._boxGeo = new THREE.BoxGeometry(1, 1, 1)), cone = this._coneGeo || (this._coneGeo = new THREE.ConeGeometry(0.5, 1, 4));
        if (kind === 'bow') {
            part(box, wood, 0.03, 0.44, 0.03, 0, 0.21, -0.03, -0.35);        // górne ramię (końce odchylone do cięciwy)
            part(box, wood, 0.03, 0.44, 0.03, 0, -0.21, -0.03, 0.35);        // dolne ramię
            part(box, fur, 0.045, 0.12, 0.045, 0, 0, 0);                     // skórzany uchwyt
            part(box, stoneM || wood, 0.006, 0.8, 0.006, 0, 0, -0.17);       // cięciwa
            g.position.set(0, -0.1, 0.1);
            return g;
        }
        if (kind === 'shield') {
            const disc = this._discGeo || (this._discGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.03, 12));
            const d = part(disc, wood, 1, 1, 1, 0, -0.08, 0.1); d.rotation.x = Math.PI / 2;
            const boss = part(disc, stoneM || wood, 0.3, 1.6, 0.3, 0, -0.08, 0.12); boss.rotation.x = Math.PI / 2;
            return g;
        }
        if (kind === 'sword') {
            part(box, stoneM || wood, 0.03, 0.62, 0.012, 0, 0.62, 0);      // ostrze
            part(box, wood, 0.22, 0.03, 0.04, 0, 0.3, 0);                  // jelec
            part(box, wood, 0.035, 0.2, 0.035, 0, 0.18, 0);                // rękojeść
            g.rotation.x = Math.PI / 2 - 0.6; g.position.set(0, -0.12, 0.05);
            return g;
        }
        part(box, wood, 0.03, 0.9, 0.03, 0, 0.25, 0);                                        // trzonek
        if (kind === 'spear') { part(box, wood, 0.03, 1.5, 0.03, 0, 0.45, 0); part(cone, stoneM || wood, 0.07, 0.2, 0.07, 0, 1.25, 0); }
        if (kind === 'axe') part(box, stoneM || wood, 0.05, 0.16, 0.2, 0, 0.62, 0.08);
        if (kind === 'pickaxe') part(box, stoneM || wood, 0.04, 0.07, 0.42, 0, 0.66, 0);
        g.rotation.x = Math.PI / 2 - 0.6;           // trzonek skierowany do przodu i lekko w górę
        g.position.set(0, -0.12, 0.05);
        return g;
    },

    // =================================================================
    //  STAN
    // =================================================================
    isOpen: false,

    // Ikony wspólne dla przycisków (plecak / młotek), używane też przez crafting.js
    ICON_BAG: '<svg viewBox="0 0 32 32" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M12 7 C12 3.5 20 3.5 20 7"/><path d="M8 11 C8 8 24 8 24 11 L25 26 C25 28 23 29 21 29 L11 29 C9 29 7 28 7 26 Z" fill="rgba(255,255,255,.18)"/><path d="M11 19 L21 19 L21 25 L11 25 Z"/><path d="M16 19 L16 22"/></svg>',
    // Złoto (liczy serwer): liczba i ikonka monet pomiędzy postacią a plecakiem
    gold: 0,
    ICON_GOLD: '<svg viewBox="0 0 32 32" width="26" height="26"><ellipse cx="12" cy="23" rx="9" ry="4" fill="#b8860b"/><rect x="3" y="17" width="18" height="6" fill="#d9a520"/><ellipse cx="12" cy="17" rx="9" ry="4" fill="#ffd54a" stroke="#a67c00" stroke-width="1"/><ellipse cx="21" cy="12" rx="8" ry="3.6" fill="#b8860b"/><rect x="13" y="6" width="16" height="6" fill="#d9a520"/><ellipse cx="21" cy="6" rx="8" ry="3.6" fill="#ffe27a" stroke="#a67c00" stroke-width="1"/><ellipse cx="21" cy="6" rx="4.5" ry="1.8" fill="none" stroke="#a67c00" stroke-width=".8"/></svg>',
    setGold(n) {
        this.gold = Math.max(0, Math.floor(+n || 0));
        const el = this._dom && this._dom.panel.querySelector('.inv-gold .gn');
        if (el) el.textContent = String(this.gold).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    },
    ICON_HAMMER: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20 L12 12"/><path d="M13 4 L20 11 L16 15 L9 8 Z" fill="rgba(255,255,255,.25)"/></svg>',

    init() {
        this._stoneMat = new THREE.MeshStandardMaterial({ color: 0x7a766e, roughness: 0.92, flatShading: true });
        this.grid = new Array(this.config.columns * this.config.rows).fill(null);   // null | { id, count }
        this.equip = {};
        for (const s of this.slots) this.equip[s.id] = null;
        this.sel = null;                // null | { type: 'grid', i } | { type: 'slot', slot }
        this._yaw = 0;                  // obrót postaci w podglądzie [rad]
        this._yawVel = 0;               // prędkość obrotu po puszczeniu palca [rad/s]
        this._drag = null;
        this._idleState = { speed: 0, maxSpeed: 6, slope: 0, grounded: true, groundHeight: null };
        this._avatars = [];             // postacie, na których pokazujemy trzymane przedmioty (gra + podgląd)
        this._pickT = 0;
        this._saveTimer = 0;
        this._toastTimer = 0;

        this._activeKey = this._key();
        this._load();
        this._buildDom();
        this._render();
        if (typeof Auth !== 'undefined') Auth.onChange(() => this.onAccountChange());
        if (typeof Appearance !== 'undefined') Appearance.onChange((a) => { if (this._previewAvatar) Player.applyAppearance(this._previewAvatar, a); });
    },

    // Klucz zapisu przypisany do konta Google (bez logowania: 'guest'); ekwipunek każdego gracza jest osobny
    _key() {
        const sub = typeof Auth !== 'undefined' && Auth.user ? Auth.user.sub : 'guest';
        return this.config.saveKey + ':' + sub + (this.charId ? ':' + this.charId : '');
    },

    // Aktywna postać konta (każda ma osobny ekwipunek): przełącza zapis; stan z serwera nadpisze go zaraz po wejściu
    charId: '',
    setCharacter(cid) { this.charId = cid || ''; this.onAccountChange(); },

    // Zmiana konta (logowanie / wylogowanie): zapisuje stan poprzedniego gracza i wczytuje stan nowego
    onAccountChange() {
        const next = this._key();
        if (next === this._activeKey) return;
        this._save();                                   // do klucza poprzedniego gracza (_activeKey jeszcze stary)
        this._activeKey = next;
        this.grid.fill(null);
        for (const s of this.slots) this.equip[s.id] = null;
        if (typeof Stones !== 'undefined') Stones.collected = new Set();
        this.sel = null;
        this._load();
        for (const a of this._avatars) this._applyHeld(a);
        if (this._previewAvatar) this._applyHeld(this._previewAvatar);
        this._render();
    },

    // Postać z gry: trzymane przedmioty mają pojawiać się w jej dłoniach
    bindAvatar(avatar) {
        this._avatars.push(avatar);
        this._applyHeld(avatar);
    },

    // Aktualna broń (z prawej ręki) albo null: { id, damage }. Pod przyszłą walkę.
    getWeapon() {
        const id = this.equip.handR, it = id && this.items[id];
        return it && it.weapon && it.weapon.slot === 'handR' ? { id, damage: it.weapon.damage, reach: it.weapon.reach || 2.4, ranged: it.weapon.ranged || 0, tool: it.weapon.tool || '' } : null;
    },

    count(id) {
        let n = 0;
        for (const c of this.grid) if (c && c.id === id) n += c.count;
        for (const k of Object.keys(this.equip)) if (this.equip[k] === id) n++;
        return n;
    },

    // Wytwarza przedmiot (receptury: InventoryCore.recipes). W grze sieciowej serwer sprawdza to samo i odsyła prawdziwy stan.
    craft(recipeId) {
        const r = InventoryCore.craft(this, this.items, recipeId);
        if (!r.ok) { this.toast(r.reason === 'full' ? 'Plecak jest pełny' : 'Brakuje materiałów'); return false; }
        this._changed();
        this._sendOp('craft', recipeId);
        const out = InventoryCore.recipes[recipeId].out;
        this.toast('Wykonano: ' + this.items[out.id].name);
        return true;
    },

    // Czy jest miejsce na jedną sztukę (logika wspólna z serwerem: inventory_core.js)
    canAdd(id) { return InventoryCore.canAdd(this, this.items, id); },

    // Dodaje n sztuk (najpierw dokłada do stosów, potem zajmuje puste pola). Zwraca, ile weszło.
    // Uwaga: w grze sieciowej łup dodaje serwer; to wywołanie służy trybowi jednoosobowemu.
    add(id, n = 1) {
        const got = InventoryCore.add(this, this.items, id, n);
        if (got > 0) this._changed();
        return got;
    },

    // =================================================================
    //  CO KLATKĘ: podnoszenie kamieni i podgląd postaci
    // =================================================================
    update(delta, playerPos) {
        if (this.isOpen) {
            this._renderPreview(delta);
            return;
        }
        this._pickT += delta;
        if (this._pickT >= this.config.pickupEvery && playerPos && typeof Stones !== 'undefined') {
            this._pickT = 0;
            this._playerPos = playerPos;
            this._dom.pick.classList.toggle('ready', !!Stones.nearest(playerPos, this.config.pickupRadius));
        }
        if (this._saveTimer > 0) {
            this._saveTimer -= delta;
            if (this._saveTimer <= 0) this._save();
        }
    },

    // Przycisk "Podnieś": zabiera najbliższy kamień w zasięgu do plecaka
    pickUp() {
        if (this.isOpen || (typeof Crafting !== 'undefined' && Crafting.isOpen) || typeof Stones === 'undefined') return;
        const e = Stones.nearest(this._playerPos, this.config.pickupRadius);
        if (!e) { this.toast('Nic do podniesienia w pobliżu'); return; }
        if (!this.canAdd('stone')) { this.toast('Plecak jest pełny'); return; }
        if (typeof Multiplayer !== 'undefined' && Multiplayer.worldSync) {        // gra sieciowa: kamień zabiera serwer i sam dodaje go do plecaka
            Multiplayer.requestHarvest({ id: e.eid, kind: 'stone' }, (r) => {
                if (r.ok) { Stones.applyRemote(e.eid, true, 30 * 60000); this.toast('Podniesiono: Kamień'); return; }
                this.toast(r.reason === 'timeout' ? 'Brak odpowiedzi serwera' : r.reason === 'full' ? 'Plecak jest pełny'
                    : r.reason === 'busy' ? 'Serwer wczytuje ekwipunek, spróbuj za chwilę' : 'Ktoś już zabrał ten kamień');
            });
            return;
        }
        if (Stones.take(e) && this.add('stone', 1) === 1) {
            this.toast('Podniesiono: Kamień');
            this._dom.pick.classList.toggle('ready', !!Stones.nearest(this._playerPos, this.config.pickupRadius));
        }
    },

    toast(text) {
        const el = this._dom.toast;
        el.textContent = text;
        el.style.opacity = '1';
        clearTimeout(this._toastTimer);
        this._toastTimer = setTimeout(() => { el.style.opacity = '0'; }, 1800);
    },

    open() {
        if (this.isOpen) return;
        if (typeof Crafting !== 'undefined') Crafting.close();
        this.isOpen = true;
        this._yaw = 0; this._yawVel = 0; this._drag = null;     // postać znów przodem
        this.sel = null;
        this._dom.panel.style.display = 'block';
        this._ensurePreview();
        this._resizePreview();
        this._render();
    },

    close() {
        this.isOpen = false;
        this.sel = null;
        const cf = this._dom.panel.querySelector('.inv-confirm'); if (cf) cf.remove();
        this._dom.panel.style.display = 'none';
        this._save();
    },

    // =================================================================
    //  LOGIKA PRZENOSZENIA PRZEDMIOTÓW
    // =================================================================
    _allowed(id, slot) {
        const it = this.items[id];
        return !!it && it.slots.indexOf(slot) >= 0;
    },

    _selectedId() {
        const s = this.sel;
        if (!s) return null;
        if (s.type === 'grid') return this.grid[s.i] ? this.grid[s.i].id : null;
        return this.equip[s.slot];
    },

    _tapGrid(i) {
        const s = this.sel;
        if (!s) {
            if (this.grid[i]) this.sel = { type: 'grid', i };
        } else if (s.type === 'grid') {
            if (s.i !== i) this._moveGridToGrid(s.i, i);
            this.sel = null;
        } else {
            // z okienka ekwipunku do pola siatki
            const cell = this.grid[i];
            if (!cell) { this._unequip(s.slot, i); this.sel = null; }
            else if (cell.id === this.equip[s.slot] && cell.count < this.items[cell.id].stack) { this._unequip(s.slot, i); this.sel = null; }
            else if (this._allowed(cell.id, s.slot)) { this._equipFromGrid(i, s.slot); this.sel = null; }   // wymiana
            else this._flash('grid', i);
        }
        this._render();
    },

    // Kosz: wybrany przedmiot (z siatki lub z okienka) idzie do usunięcia po potwierdzeniu
    _tapTrash() {
        const s = this.sel;
        if (!s) { this.toast('Stuknij przedmiot, a potem kosz, aby go usunąć'); return; }
        this._askDiscard(s.type === 'grid' ? s.i : s.slot);
    },

    _askDiscard(from) {
        const id = typeof from === 'number' ? (this.grid[from] && this.grid[from].id) : this.equip[from];
        if (!id) return;
        const n = typeof from === 'number' ? this.grid[from].count : 1;
        const box = this._dom.panel.querySelector('.inv-box');
        const old = box.querySelector('.inv-confirm'); if (old) old.remove();
        const w = document.createElement('div');
        w.className = 'inv-confirm';
        w.innerHTML = '<div><b>Usunąć ' + this.items[id].name + (n > 1 ? ' (' + n + ' szt.)' : '') + '?</b><div class="d">Tego nie można cofnąć.</div>' +
            '<button type="button" class="no">Anuluj</button><button type="button" class="del">Usuń</button></div>';
        w.querySelector('.no').addEventListener('click', () => w.remove());
        w.querySelector('.del').addEventListener('click', () => { w.remove(); this._discard(from); });
        box.style.position = 'relative';
        box.appendChild(w);
    },

    _discard(from) {
        const r = InventoryCore.discard(this, this.items, from);
        if (!r.ok) return;
        this.sel = null;
        this._changed();
        this._sendOp('discard', from);
        this._render();
    },

    _tapSlot(slot) {
        const s = this.sel;
        if (!s) {
            if (this.equip[slot]) this.sel = { type: 'slot', slot };
        } else if (s.type === 'grid') {
            const cell = this.grid[s.i];
            if (cell && this._allowed(cell.id, slot)) { this._equipFromGrid(s.i, slot); this.sel = null; }
            else this._flash('slot', slot);
        } else if (s.slot === slot) {
            this.sel = null;
        } else {
            // z okienka do okienka (np. z prawej ręki do lewej)
            const r = InventoryCore.swapSlots(this, this.items, s.slot, slot);
            if (r.ok) { this._changed(); this._sendOp('swap', s.slot, slot); this.sel = null; }
            else this._flash('slot', slot);
        }
        this._render();
    },

    // Operacje na plecaku liczy inventory_core.js (ten sam kod co na serwerze). W grze sieciowej każdą udaną operację
    // wysyłamy też serwerowi, a on odsyła prawdziwy stan (patrz Multiplayer, 'inv_state').
    _sendOp(op, a, b) {
        if (typeof Multiplayer !== 'undefined' && Multiplayer.invAuth) Multiplayer.sendInvOp({ op, a, b });
    },

    _moveGridToGrid(a, b) {
        const r = InventoryCore.moveGrid(this, this.items, a, b);
        if (!r.ok) return;
        this._changed();
        this._sendOp('move', a, b);
    },

    // Bierze jedną sztukę ze stosu w polu i zakłada. Zajęte okienko: stary przedmiot wraca do siatki.
    _equipFromGrid(i, slot) {
        const r = InventoryCore.equipFromGrid(this, this.items, i, slot);
        if (!r.ok) { if (r.reason === 'full') this.toast('Brak miejsca w plecaku'); return false; }
        this._changed();
        this._sendOp('equip', i, slot);
        return true;
    },

    // Zdejmuje przedmiot z okienka do siatki (do pola `prefer`, jeśli się da)
    _unequip(slot, prefer) {
        const p = prefer >= 0 ? prefer : -1;
        const r = InventoryCore.unequip(this, this.items, slot, p);
        if (!r.ok) { if (r.reason === 'full') this.toast('Brak miejsca w plecaku'); return false; }
        this._changed();
        this._sendOp('unequip', slot, p);
        return true;
    },

    // Przycisk "Załóż" / "Zdejmij"
    _actionButton() {
        const s = this.sel;
        if (!s) return;
        if (s.type === 'slot') { this._unequip(s.slot, -1); this.sel = null; }
        else {
            const cell = this.grid[s.i];
            if (cell && this.items[cell.id].use) { this._useItem(s.i); return; }
            if (cell) {
                const it = this.items[cell.id];
                const free = it.slots.find(sl => !this.equip[sl]);
                this._equipFromGrid(s.i, free || it.slots[0]);
            }
            this.sel = null;
        }
        this._render();
    },

    // Użycie mikstury / bułki: decyduje serwer (odsyła nowy stan plecaka i życie)
    _useItem(idx) {
        if (typeof Multiplayer === 'undefined' || !Multiplayer.useItem) { this.toast('Użycie wymaga połączenia z serwerem'); return; }
        const id = this.grid[idx] && this.grid[idx].id;
        Multiplayer.useItem(idx).then((r) => {
            if (!r) { this.toast('Brak odpowiedzi serwera'); return; }
            if (r.ok) this.toast(id === 'hotdog' ? 'Bułka: +5% życia i szybsza regeneracja na 30 min' : 'Wypito miksturę');
            else this.toast(r.what === 'mana' ? 'Mana jest pełna' : r.reason === 'full' ? 'Życie jest pełne' : 'Nie można użyć');
        });
    },

    _changed() {
        this._saveTimer = 0.4;            // zapis po chwili (gdy panel zamknięty, robi to update; przy zamknięciu od razu)
        for (const a of this._avatars) this._applyHeld(a);
        if (this._previewAvatar) this._applyHeld(this._previewAvatar);
    },

    // Trzymane przedmioty w dłoniach danej postaci (usuwa stare, dodaje aktualne)
    _applyHeld(avatar, equip) {
        equip = equip || this.equip;      // inny gracz (multiplayer) podaje własny zestaw: { handL, handR }
        for (const slot of ['handL', 'handR']) {
            const hand = avatar.parts[slot];            // pivot dłoni (nazwy części: handL, handR)
            if (!hand) continue;
            for (let i = hand.children.length - 1; i >= 0; i--) {
                if (hand.children[i].userData.held) hand.remove(hand.children[i]);
            }
            const id = equip[slot], it = id && this.items[id];
            if (it && it.held) {
                const obj = it.held();
                obj.userData.held = true;
                hand.add(obj);
            }
            // TODO: modele dla head / torso / legs / cape - dopisać tu, gdy pojawią się takie przedmioty
        }
    },

    // =================================================================
    //  ZAPIS
    // =================================================================
    // Stan do zapisu (lokalnie i w bazie na serwerze)
    exportData() {
        return {
            v: 1, grid: this.grid, equip: this.equip,
            collected: typeof Stones !== 'undefined' ? Array.from(Stones.collected) : [],
            region: typeof geoService !== 'undefined' ? geoService.regionKey : ''     // klucze kamieni mają sens tylko w tym regionie
        };
    },

    _save() {
        const data = this.exportData();
        try { localStorage.setItem(this._activeKey, JSON.stringify(data)); } catch (e) { /* tryb prywatny / brak miejsca: gramy bez zapisu */ }
    },

    _load() {
        let d = null;
        try {
            d = JSON.parse(localStorage.getItem(this._activeKey) || 'null');
            // Jednorazowa migracja: zapis sprzed logowania (bez konta) przechodzi na pierwsze zalogowane konto
            if (!d && !this._activeKey.endsWith(':guest')) {
                const old = localStorage.getItem(this.config.saveKey);
                if (old) { d = JSON.parse(old); localStorage.setItem(this._activeKey, old); localStorage.removeItem(this.config.saveKey); }
            }
        } catch (e) { d = null; }
        this._applyData(d);
    },

    _applyData(d) {
        if (!d || d.v !== 1) return;
        const ok = (c) => c && this.items[c.id] && c.count > 0;
        if (Array.isArray(d.grid)) {
            for (let i = 0; i < this.grid.length; i++) this.grid[i] = ok(d.grid[i]) ? { id: d.grid[i].id, count: d.grid[i].count } : null;
        }
        if (d.equip) for (const s of this.slots) {
            const id = d.equip[s.id];
            this.equip[s.id] = id && this._allowed(id, s.id) ? id : null;
        }
        // zebrane kamienie liczą się tylko w tym samym regionie (stary zapis sprzed regionów nie ma pola `region`: zaczynamy od nowa)
        const here = typeof geoService !== 'undefined' ? geoService.regionKey : '';
        if (Array.isArray(d.collected) && typeof Stones !== 'undefined' && d.region === here) Stones.collected = new Set(d.collected);
    },

    // Ekwipunek z serwera (zapis na koncie) zastępuje lokalny; wołane po wczytaniu profilu
    importData(d) {
        this.grid.fill(null);
        for (const s of this.slots) this.equip[s.id] = null;
        this._applyData(d);
        this.sel = null;
        try { localStorage.setItem(this._activeKey, JSON.stringify(this.exportData())); } catch (e) {}
        for (const a of this._avatars) this._applyHeld(a);
        if (this._previewAvatar) this._applyHeld(this._previewAvatar);
        this._render();
    },

    // =================================================================
    //  PODGLĄD POSTACI (osobna scena i osobny renderer, tworzone przy pierwszym otwarciu)
    // =================================================================
    _ensurePreview() {
        if (this._previewRenderer) return;
        const P = this.config.preview;
        this._previewRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        this._previewRenderer.setClearColor(0x000000, 0);
        this._previewRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        const cv = this._previewRenderer.domElement;
        cv.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;';
        this._dom.view.insertBefore(cv, this._dom.view.firstChild);

        this._previewScene = new THREE.Scene();
        this._previewScene.add(new THREE.AmbientLight(0xffffff, 0.75));
        const dl = new THREE.DirectionalLight(0xffffff, 0.85);
        dl.position.set(2, 4, 5);
        this._previewScene.add(dl);

        this._previewCamera = new THREE.PerspectiveCamera(P.fov, 1, 0.1, 50);
        this._previewCamera.position.set(0, P.targetY + 0.1, P.distance);
        this._previewCamera.lookAt(0, P.targetY, 0);

        // postać stoi przodem do kamery (patrzy w +Z) i gra animację spoczynku (idle: oddech, kołysanie, rozglądanie się)
        const av = Player.create(typeof Appearance !== 'undefined' ? Appearance.current : undefined);   // wygląd gracza z kreatora
        this._previewScene.add(av.root);
        this._previewAvatar = av;
        this._applyHeld(av);
    },

    _resizePreview() {
        if (!this._previewRenderer) return;
        const f = this._dom.view;
        const w = Math.max(60, f.clientWidth), h = Math.max(80, f.clientHeight);
        this._previewRenderer.setSize(w, h, false);
        this._previewCamera.aspect = w / h;
        this._previewCamera.updateProjectionMatrix();
    },

    _renderPreview(delta) {
        if (!this._previewRenderer) return;
        // animacja spoczynku postaci w podglądzie (stoi w miejscu, bez terenu pod stopami)
        const dt = Math.min(delta || 0.016, 0.1);
        this._previewAvatar.update(dt, this._idleState);
        if (!this._drag && this._yawVel !== 0) {                       // bezwładność po puszczeniu palca
            this._yaw += this._yawVel * dt;
            this._yawVel *= Math.exp(-this.config.rotateDamping * dt);
            if (Math.abs(this._yawVel) < 0.02) this._yawVel = 0;
        }
        this._previewAvatar.root.rotation.y = this._yaw;
        const f = this._dom.view;
        if (this._lastW !== f.clientWidth || this._lastH !== f.clientHeight) {
            this._lastW = f.clientWidth; this._lastH = f.clientHeight;
            this._resizePreview();
        }
        this._previewRenderer.render(this._previewScene, this._previewCamera);
    },

    // =================================================================
    //  INTERFEJS (DOM)
    // =================================================================
    _buildDom() {
        const cfg = this.config;
        const css = document.createElement('style');
        css.textContent = `
            #side-btns { position: fixed; top: 10px; right: 8px; z-index: 20; display: flex; flex-direction: row-reverse; gap: 8px; }       /* przyciski funkcyjne: od prawej koło zębate (hud.js), plecak, crafting */
            #act-btns { position: fixed; bottom: 40px; right: 8px; z-index: 20; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }       /* przyciski akcji: przy prawej krawędzi */
            .side-btn { width: 40px; height: 40px; padding: 0; box-sizing: border-box; border-radius: 10px; border: 2px solid rgba(255,255,255,.4);
                background: rgba(20,28,34,.72); display: flex; align-items: center; justify-content: center;
                touch-action: manipulation; cursor: pointer; transition: opacity .2s, box-shadow .2s; }
            .side-btn svg { width: 24px; height: 24px; }
            #inv-pick { opacity: .5; border-color: rgba(255,255,255,.25); }
            #inv-pick.ready { opacity: 1; border-color: #5fe08a; background: rgba(40,110,70,.8); box-shadow: 0 0 12px rgba(95,224,138,.8); }
            #inv-toast { position: fixed; left: 50%; bottom: 190px; transform: translateX(-50%); z-index: 30; pointer-events: none;
                background: rgba(20,28,34,.85); color: #fff; font: 14px sans-serif; padding: 7px 14px; border-radius: 16px;
                opacity: 0; transition: opacity .3s; white-space: nowrap; }
            #inv-panel { position: fixed; left: 0; top: 0; right: 0; bottom: 0; z-index: 40; display: none; overflow: auto;
                background: rgba(8,12,16,.97); color: #e8eef4; font-family: sans-serif; -webkit-overflow-scrolling: touch; touch-action: pan-y; }
            .inv-box { max-width: 900px; margin: 0 auto; padding: 10px 14px 20px; }
            .inv-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
            .inv-hbtns { display: flex; gap: 8px; }
            .inv-close svg { width: 24px; height: 24px; vertical-align: middle; }
            .inv-head h2 { margin: 0; font-size: 18px; }
            .inv-close { width: 40px; height: 40px; font-size: 22px; line-height: 1; border-radius: 10px; border: 2px solid rgba(255,255,255,.4);
                background: rgba(255,255,255,.08); color: #fff; touch-action: manipulation; cursor: pointer; }
            .inv-body { display: flex; flex-direction: column; align-items: center; gap: 22px; }
            @media (min-width: 700px) and (min-aspect-ratio: 1/1) {
                .inv-body { flex-direction: row; align-items: flex-start; justify-content: center; }
            }
            .inv-figure { display: flex; align-items: stretch; width: min(100%, 340px); height: min(46vh, 350px); flex: none; }
            .inv-view { position: relative; flex: 1 1 auto; min-width: 0; touch-action: pan-y; cursor: grab; }
            .inv-hint { position: absolute; left: 0; right: 0; bottom: 0; text-align: center; font-size: 10px; color: #7d8c9a; pointer-events: none; }
            .inv-cross { flex: none; display: grid; grid-template-columns: repeat(3, 56px); grid-template-rows: repeat(4, 56px);
                gap: 20px 10px; align-content: space-between; padding: 2px 0 20px; }
            .inv-slot { position: relative; width: 56px; height: 56px; box-sizing: border-box; border: 2px solid #6d7b88; border-radius: 9px;
                background: rgba(255,255,255,.07); display: flex; align-items: center; justify-content: center; touch-action: manipulation; cursor: pointer; }
            .inv-slot .lbl { position: absolute; bottom: -15px; left: -10px; right: -10px; text-align: center; font-size: 10px; color: #9fb0c0; pointer-events: none; white-space: nowrap; }
            .inv-slot svg, .inv-cell svg { width: 40px; height: 40px; pointer-events: none; }
            .inv-slot.ok { border-color: #5fe08a; box-shadow: 0 0 10px rgba(95,224,138,.7); }
            .inv-slot.sel, .inv-cell.sel { outline: 3px solid #ffd54a; outline-offset: -3px; }
            .inv-slot.bad, .inv-cell.bad { border-color: #e05f5f; }
            .inv-trash { border-color: #8a4a4a; background: rgba(224,75,75,.08); }
            .inv-trash.ok { border-color: #e24b4b; box-shadow: 0 0 10px rgba(226,75,75,.7); }
            .inv-confirm { position: absolute; left: 0; top: 0; right: 0; bottom: 0; z-index: 5; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,.6); }
            .inv-confirm > div { width: min(86%, 320px); padding: 16px; border-radius: 12px; background: #1b232b; border: 2px solid #e24b4b; text-align: center; font-size: 15px; }
            .inv-confirm .d { margin: 8px 0 14px; color: #b8c6d2; font-size: 13px; }
            .inv-confirm button { margin: 0 6px; padding: 10px 18px; font-size: 15px; border-radius: 8px; border: 2px solid #6d7b88; background: rgba(255,255,255,.08); color: #fff; cursor: pointer; touch-action: manipulation; }
            .inv-confirm button.del { border-color: #e24b4b; background: rgba(226,75,75,.25); }
            .inv-gold { display: flex; align-items: center; gap: 6px; flex: none; font-size: 18px; font-weight: bold; color: #ffd54a; }
            .inv-side { width: min(100%, ${cfg.columns * 52 + 4}px); flex: none; }
            .inv-grid { display: grid; grid-template-columns: repeat(${cfg.columns}, 1fr); border: 2px solid #6d7b88; border-radius: 6px; overflow: hidden; }
            .inv-cell { position: relative; aspect-ratio: 1 / 1; display: flex; align-items: center; justify-content: center;
                touch-action: manipulation; cursor: pointer; border: 1px solid rgba(255,255,255,.07); box-sizing: border-box; }
            .inv-cell.a { background: rgba(255,255,255,.11); } .inv-cell.b { background: rgba(255,255,255,.04); }
            .inv-cell .cnt { position: absolute; right: 3px; bottom: 1px; font-size: 12px; font-weight: bold; color: #fff; text-shadow: 0 0 3px #000, 0 0 3px #000; pointer-events: none; }
            .inv-info { margin-top: 8px; min-height: 56px; padding: 8px 10px; border-radius: 8px; background: rgba(255,255,255,.07); font-size: 13px; }
            .inv-info b { font-size: 15px; } .inv-info .d { margin-top: 3px; color: #b8c6d2; }
            .inv-info button { margin-top: 8px; padding: 8px 16px; font-size: 14px; border-radius: 8px; border: 2px solid #5fe08a;
                background: rgba(95,224,138,.15); color: #fff; touch-action: manipulation; cursor: pointer; }
        `;
        document.head.appendChild(css);

        // kolumna małych przycisków przy prawej krawędzi ekranu (kolejne dopisuj tu, pod spodem)
        const side = document.createElement('div');
        side.id = 'side-btns';
        document.body.appendChild(side);

        const btn = document.createElement('button');
        btn.id = 'inv-btn';
        btn.className = 'side-btn';
        btn.setAttribute('aria-label', 'Ekwipunek');
        btn.innerHTML = '<svg viewBox="0 0 32 32" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">' +
            '<path d="M12 7 C12 3.5 20 3.5 20 7"/><path d="M8 11 C8 8 24 8 24 11 L25 26 C25 28 23 29 21 29 L11 29 C9 29 7 28 7 26 Z" fill="rgba(255,255,255,.18)"/>' +
            '<path d="M11 19 L21 19 L21 25 L11 25 Z"/><path d="M16 19 L16 22"/></svg>';
        btn.addEventListener('click', () => this.isOpen ? this.close() : this.open());
        side.appendChild(btn);

        // młotek: otwiera crafting (crafting.js), tuż pod plecakiem
        const craft = document.createElement('button');
        craft.id = 'craft-btn';
        craft.className = 'side-btn';
        craft.setAttribute('aria-label', 'Crafting');
        craft.innerHTML = this.ICON_HAMMER;
        craft.addEventListener('click', () => { if (typeof Crafting !== 'undefined') Crafting.open(); });
        side.appendChild(craft);

        // dół prawej strony: Podnieś (wyżej) i Atak (niżej, dopisuje gather.js)
        const act = document.createElement('div');
        act.id = 'act-btns';
        document.body.appendChild(act);

        // "Podnieś": otwarta dłoń
        const pick = document.createElement('button');
        pick.id = 'inv-pick';
        pick.className = 'side-btn';
        pick.setAttribute('aria-label', 'Podnieś');
        pick.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">' +
            '<path d="M18 11V6a2 2 0 0 0-4 0"/><path d="M14 10V4a2 2 0 0 0-4 0v2"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/>' +
            '<path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-6-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/></svg>';
        pick.addEventListener('click', () => this.pickUp());
        pick.style.borderRadius = '50%';     // okrągły (rozmiar jak inne przyciski)
        act.appendChild(pick);

        const toast = document.createElement('div');
        toast.id = 'inv-toast';
        document.body.appendChild(toast);

        const panel = document.createElement('div');
        panel.id = 'inv-panel';
        panel.innerHTML = '<div class="inv-box"><div class="inv-head"><h2>Ekwipunek</h2><div class="inv-hbtns"><button class="inv-close inv-switch" aria-label="Crafting"></button><button class="inv-close inv-x" aria-label="Zamknij">×</button></div></div>' +
            '<div class="inv-body"><div class="inv-figure"><div class="inv-view"></div><div class="inv-cross"></div></div><div class="inv-gold"><span class="gn">0</span>'+this.ICON_GOLD+'</div><div class="inv-side"><div class="inv-grid"></div><div class="inv-info"></div></div></div></div>';
        document.body.appendChild(panel);
        panel.querySelector('.inv-switch').innerHTML = this.ICON_HAMMER;
        panel.querySelector('.inv-switch').addEventListener('click', () => { if (typeof Crafting !== 'undefined') Crafting.open(); });
        panel.querySelector('.inv-x').addEventListener('click', () => this.close());

        const view = panel.querySelector('.inv-view');
        const hint = document.createElement('div');
        hint.className = 'inv-hint';
        hint.textContent = '↔ przeciągnij, aby obrócić';
        view.appendChild(hint);
        this._bindRotate(view);
        const cross = panel.querySelector('.inv-cross');
        this._slotEls = {};
        for (const s of this.slots) {
            const el = document.createElement('div');
            el.className = 'inv-slot';
            el.style.gridColumn = String(s.col);
            el.style.gridRow = String(s.row);
            el.addEventListener('click', () => this._tapSlot(s.id));
            cross.appendChild(el);
            this._slotEls[s.id] = el;
        }
        // Kosz: okienko z czerwonym X; przeniesiony tu przedmiot znika po potwierdzeniu
        const trash = document.createElement('div');
        trash.className = 'inv-slot inv-trash';
        trash.style.gridColumn = '3'; trash.style.gridRow = '4';
        trash.innerHTML = '<svg viewBox="0 0 40 40"><path d="M10 10 L30 30 M30 10 L10 30" stroke="#e24b4b" stroke-width="6" stroke-linecap="round"/></svg><span class="lbl">Usuń</span>';
        trash.addEventListener('click', () => this._tapTrash());
        cross.appendChild(trash);
        this._trashEl = trash;
        const gridEl = panel.querySelector('.inv-grid');
        this._cellEls = [];
        for (let i = 0; i < this.grid.length; i++) {
            const el = document.createElement('div');
            const r = Math.floor(i / cfg.columns), c = i % cfg.columns;
            el.className = 'inv-cell ' + ((r + c) % 2 ? 'a' : 'b');
            el.addEventListener('click', () => this._tapGrid(i));
            gridEl.appendChild(el);
            this._cellEls.push(el);
        }
        this._dom = { panel, view, toast, pick, info: panel.querySelector('.inv-info') };
        this.setGold(this.gold);
    },

    // Obracanie postaci w podglądzie: przeciągnięcie w bok (palec lub mysz). Pionowe przesunięcie zostaje
    // przeglądarce (przewijanie panelu), bo .inv-view ma touch-action: pan-y.
    _bindRotate(view) {
        const speed = () => this.config.rotateSpeed;
        view.addEventListener('pointerdown', (e) => {
            this._drag = { id: e.pointerId, x: e.clientX, t: Date.now() };
            this._yawVel = 0;
            try { view.setPointerCapture(e.pointerId); } catch (err) { /* nie wszędzie dostępne */ }
        });
        view.addEventListener('pointermove', (e) => {
            const d = this._drag;
            if (!d || d.id !== e.pointerId) return;
            const dx = e.clientX - d.x, now = Date.now(), dt = Math.max(0.008, (now - d.t) / 1000);
            this._yaw += dx * speed();
            const v = dx * speed() / dt;                                   // chwilowa prędkość -> bezwładność po puszczeniu
            this._yawVel = this._yawVel * 0.5 + v * 0.5;
            d.x = e.clientX; d.t = now;
        });
        const end = (e) => {
            if (this._drag && this._drag.id === e.pointerId) {
                if (Date.now() - this._drag.t > 120) this._yawVel = 0;     // palec stał przed puszczeniem: bez rozpędu
                this._drag = null;
            }
        };
        view.addEventListener('pointerup', end);
        view.addEventListener('pointercancel', end);
    },

    // Odświeża wygląd siatki, okienek i paska informacji
    _render() {
        const sel = this.sel, selId = this._selectedId();
        for (let i = 0; i < this.grid.length; i++) {
            const el = this._cellEls[i], c = this.grid[i];
            el.innerHTML = c ? this.items[c.id].icon + (c.count > 1 ? '<span class="cnt">' + c.count + '</span>' : '') : '';
            el.classList.toggle('sel', !!sel && sel.type === 'grid' && sel.i === i);
        }
        for (const s of this.slots) {
            const el = this._slotEls[s.id], id = this.equip[s.id];
            el.innerHTML = (id ? this.items[id].icon : '') + '<span class="lbl">' + s.label + '</span>';
            el.classList.toggle('sel', !!sel && sel.type === 'slot' && sel.slot === s.id);
            el.classList.toggle('ok', !!selId && !(sel.type === 'slot' && sel.slot === s.id) && this._allowed(selId, s.id));
        }
        if (this._trashEl) this._trashEl.classList.toggle('ok', !!selId);
        const info = this._dom.info;
        if (!selId) {
            info.innerHTML = '<div class="d">Stuknij przedmiot, a potem pole siatki lub okienko ekwipunku, żeby go przenieść. Czerwone X to kosz: usuwa przedmiot po potwierdzeniu.</div>';
        } else {
            const it = this.items[selId];
            const label = sel.type === 'slot' ? 'Zdejmij' : it.use ? 'Użyj' : 'Załóż';
            const canAct = sel.type === 'slot' || it.slots.length > 0 || !!it.use;
            info.innerHTML = '<b>' + it.name + '</b><div class="d">' + it.desc + '</div>' +
                (canAct ? '<button type="button">' + label + '</button>' : '');
            const b = info.querySelector('button');
            if (b) b.addEventListener('click', () => this._actionButton());
        }
    },

    // Krótkie podświetlenie na czerwono: tu przedmiot nie pasuje
    _flash(kind, key) {
        const el = kind === 'slot' ? this._slotEls[key] : this._cellEls[key];
        if (!el) return;
        el.classList.add('bad');
        setTimeout(() => el.classList.remove('bad'), 350);
    }
};
