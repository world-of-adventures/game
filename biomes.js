// =====================================================================
//  BIOMY - jedno miejsce, w którym definiujemy rodzaje terenu.
//  Ładowany w index.html (główny wątek) i przez importScripts w terrain_worker.js.
//
//  Żeby dodać nowy biom:
//   1. dopisz go do BIOMES (nazwa, kolor, gęstość trawy i drzew),
//   2. dopisz do GROUND_ORDER (im wcześniej, tym wyższy priorytet przy nakładaniu się obszarów),
//   3. dopisz tagi OSM, które go wywołują, do LANDUSE_BIOME / NATURAL_BIOME (albo do biomeFromTags).
//  Pamiętaj też o dodaniu odpowiedniego zapytania w geo_service.js (fetchOsmForTile),
//  inaczej Overpass nie zwróci takich obszarów.
// =====================================================================

// name  - nazwa pokazywana w debugu
// col   - kolor wierzchołków terenu [r, g, b] (0..1)
// grass - szansa (0..1), że kępa trawy zostanie na tym terenie
// tree  - szansa drzewa na komórkę siatki 4x4 m
// trees - mieszanka gatunków drzew w biomie: { gatunek: waga } (3 najczęstsze; nazwy z TREE_SPECIES); brak = jak w 'default'
// flower - szansa (0..1), że w danym miejscu wyrośnie kępa kwiatów (plants.js); brak = 0
// stones - szansa (0..1) na grupę kamieni w miejscu (stones.js); przy wodzie kamienie występują niezależnie od biomu
// bush - szansa (0..1) na krzak w komórce siatki (plants.js, bushCell); brak = 0
// stripes - bruzdy (pola uprawne)
// soil  - jakim wzorem podłoże ma być pokryte w ground.js: 1 = trawa, 0 = ziemia/żwir (wartości pośrednie mieszają)
// Gatunki drzew (kolejność = numer gatunku zapisany w danych drzew; nowe dopisuj TYLKO na końcu).
// Wygląd modeli: trees.js. Przy zakładaniu biomu wybieramy 3 najczęstsze gatunki dla tego siedliska:
//  - las: sosna 53%, brzoza 10%, dąb 8,7% (olsza 7,2%, buk, świerk - Monitoring Lasów GIOŚ 2024, udział w liczbie drzew),
//  - bagno/olsy: olsza, wierzba, brzoza; łąka/zadrzewienia śródpolne: wierzba, brzoza, dąb,
//  - park i zabudowa: lipa, klon (najczęściej sadzone w miastach), dąb lub brzoza,
//  - zarośla/hałdy: brzoza pionierska, sosna, wierzba lub robinia (obca, ale typowa na Śląsku).
// Dla parków, zadrzewień i hałd to dobór oparty na literaturze przyrodniczej, a nie liczony ze statystyk.
const TREE_SPECIES = ['pine', 'birch', 'oak', 'alder', 'willow', 'linden', 'maple', 'robinia'];

// Losuje gatunek dla biomu (r = 0..1); wagi nie muszą sumować się do 1. Zwraca numer z TREE_SPECIES.
function pickTreeSpecies(biome, r) {
    const mix = biome.trees || BIOMES.default.trees;
    let total = 0;
    for (const k in mix) total += mix[k];
    let x = r * total;
    let last = 0;
    for (const k in mix) {
        last = TREE_SPECIES.indexOf(k);
        x -= mix[k];
        if (x <= 0) return last;
    }
    return last;
}

const BIOMES = {
    default:    { name: 'trawa (brak danych OSM)', col: [0.33, 0.47, 0.16], grass: 1.00, tree: 0.03, soil: 1, flower: 0.25, bush: 0.06, stones: 0.04, trees: { birch: 0.4, oak: 0.3, linden: 0.3 } },
    forest:     { name: 'las',                col: [0.20, 0.33, 0.12], grass: 0.40, tree: 0.85, soil: 0.6, flower: 0.04, bush: 0.12, stones: 0.04, trees: { pine: 0.55, birch: 0.25, oak: 0.20 } },
    heap:       { name: 'hałda',              col: [0.34, 0.31, 0.28], grass: 0.10, tree: 0.01, soil: 0.05, stones: 0.3, trees: { birch: 0.5, pine: 0.25, robinia: 0.25 } },   // hałda / składowisko
    quarry:     { name: 'kamieniołom',        col: [0.50, 0.47, 0.42], grass: 0.00, tree: 0.00, soil: 0, stones: 0.3 },
    rock:       { name: 'skały',              col: [0.46, 0.43, 0.39], grass: 0.05, tree: 0.00, soil: 0.1, stones: 0.25 },
    sand:       { name: 'piasek',             col: [0.76, 0.69, 0.50], grass: 0.05, tree: 0.00, soil: 0, stones: 0.1 },
    wetland:    { name: 'bagno',              col: [0.26, 0.36, 0.20], grass: 1.00, tree: 0.05, soil: 1, flower: 0.2, bush: 0.1, stones: 0.08, trees: { alder: 0.5, willow: 0.3, birch: 0.2 } },
    scrub:      { name: 'krzaki',             col: [0.28, 0.40, 0.15], grass: 0.90, tree: 0.25, soil: 0.9, flower: 0.2, bush: 0.25, stones: 0.05, trees: { birch: 0.5, pine: 0.3, willow: 0.2 } },
    farm:       { name: 'pole uprawne',       col: [0.62, 0.55, 0.25], grass: 0.00, tree: 0.00, soil: 0.2, stripes: true, stones: 0.03 },
    meadow:     { name: 'łąka',               col: [0.40, 0.55, 0.20], grass: 1.00, tree: 0.01, soil: 1, flower: 0.6, bush: 0.05, stones: 0.04, trees: { willow: 0.4, birch: 0.3, oak: 0.3 } },
    cemetery:   { name: 'cmentarz',           col: [0.26, 0.33, 0.20], grass: 0.30, tree: 0.00, soil: 1, flower: 0.00, bush: 0.02, stones: 0.00 },   // ciemniejsza, rzadka trawa; nagrobki, ogrodzenie i drzewa: graveyard.js
    park:       { name: 'park/trawnik',       col: [0.36, 0.52, 0.20], grass: 0.70, tree: 0.04, soil: 1, flower: 0.2, bush: 0.08, stones: 0.03, trees: { linden: 0.4, maple: 0.35, oak: 0.25 } },
    urban:      { name: 'zabudowa/ogrody',    col: [0.40, 0.45, 0.30], grass: 0.50, tree: 0.05, soil: 0.8, flower: 0.25, bush: 0.14, stones: 0.05, trees: { linden: 0.4, maple: 0.3, birch: 0.3 } },   // osiedla, ogrody
    industrial: { name: 'teren przemysłowy',  col: [0.45, 0.44, 0.42], grass: 0.05, tree: 0.00, soil: 0.1, stones: 0.08 },
    water:      { name: 'woda' }   // woda jest rysowana osobno (siatka wody), nie ma koloru terenu
};

// Kolejność rozstrzygania nakładających się obszarów (od najbardziej szczegółowych).
// Woda i 'default' nie należą do tej listy: woda zawsze wygrywa, 'default' to brak obszaru.
const GROUND_ORDER = ['forest', 'heap', 'quarry', 'rock', 'sand', 'wetland', 'scrub',
                      'farm', 'meadow', 'cemetery', 'park', 'industrial', 'urban'];

// Tag OSM -> biom
const LANDUSE_BIOME = {
    forest: 'forest', landfill: 'heap', quarry: 'quarry', brownfield: 'industrial',
    farmland: 'farm', farmyard: 'farm', orchard: 'farm', vineyard: 'farm', allotments: 'farm',
    meadow: 'meadow', grass: 'park', village_green: 'park', recreation_ground: 'park', cemetery: 'cemetery',
    residential: 'urban', industrial: 'industrial', commercial: 'industrial', retail: 'industrial'
};
const NATURAL_BIOME = {
    wood: 'forest', scrub: 'scrub', heath: 'scrub', grassland: 'meadow', wetland: 'wetland',
    bare_rock: 'rock', scree: 'rock', sand: 'sand', beach: 'sand'
};

// Biom na podstawie tagów elementu OSM; null = to nie jest obszar z biomem (np. droga, budynek)
function biomeFromTags(tags) {
    if (tags.building || tags.highway) return null;   // budynki i drogi obsługuje OsmParser osobno
    if (tags.natural === 'water' || tags.landuse === 'reservoir' || tags.waterway === 'riverbank') return 'water';
    if (tags.man_made === 'spoil_heap') return 'heap';
    if (tags.amenity === 'grave_yard') return 'cemetery';
    return NATURAL_BIOME[tags.natural] || LANDUSE_BIOME[tags.landuse] || null;
}

// Nazwa biomu do debugu
function biomeName(key) {
    return (BIOMES[key] && BIOMES[key].name) || key;
}
