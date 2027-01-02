// =====================================================================
//  DEBUGLOG - dziennik zdarzeń gry do diagnozy na telefonie (bez komputera i kabla).
//  Zbiera w pamięci ostatnie wpisy konsoli (log/info/warn/error), błędy i nieobsłużone obietnice oraz własne znaczniki DebugLog.mark(tag, tekst)
//  (podróż, pobieranie OSM/terenu/minimapy). Nic nie jest nigdzie wysyłane i wszystko znika po zamknięciu gry.
//  Przycisk "Kopiuj logi" w ustawieniach widzą wszyscy (allowed()); w logach nie ma sekretów
//  (tokeny dostępu, e-maile i długie ciągi są zasłaniane).
//  Ładowany jako PIERWSZY skrypt, żeby złapać też start gry.
// =====================================================================
const DebugLog = {
    build: 'woa-v82',            // numer wersji gry (taki sam jak cache w sw.js): w dzienniku widać, którą wersję naprawdę załadowano
    max: 600,
    _buf: [], _t0: (typeof performance !== 'undefined' ? performance.now() : 0),

    _clean(s) {
        return String(s)
            .replace(/ya29\.[\w.-]+/g, 'ya29.***')
            .replace(/(access_token|id_token|token|authorization|bearer)(["':=\s]+)[\w.\-]{12,}/gi, '$1$2***')
            .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '***@***')
            .replace(/[A-Za-z0-9_\-]{40,}/g, '***');
    },
    _fmt(a) {
        try { return Array.from(a).map(x => x instanceof Error ? (x.message + (x.stack ? ' | ' + String(x.stack).split('\n').slice(0, 3).join(' < ') : '')) : (typeof x === 'object' && x !== null ? JSON.stringify(x).slice(0, 300) : String(x))).join(' '); }
        catch (e) { return '(nie da się wypisać)'; }
    },
    _push(lvl, text) {
        const t = ((performance.now() - this._t0) / 1000).toFixed(1).padStart(7);
        this._buf.push(t + 's ' + lvl + ' ' + this._clean(text).slice(0, 500));
        if (this._buf.length > this.max) this._buf.splice(0, this._buf.length - this.max);
    },
    // Własny znacznik: DebugLog.mark('travel', 'serwer odpowiedział po 1.2 s')
    mark(tag, text) { this._push('#', '[' + tag + '] ' + (typeof text === 'string' ? text : this._fmt([text]))); },

    init() {
        if (this._on) return; this._on = true;
        for (const lvl of ['log', 'info', 'warn', 'error']) {
            const orig = console[lvl] ? console[lvl].bind(console) : () => { };
            console[lvl] = (...a) => { try { this._push(lvl === 'log' ? ' ' : lvl === 'info' ? 'i' : lvl === 'warn' ? 'W' : 'E', this._fmt(a)); } catch (e) { } orig(...a); };
        }
        addEventListener('error', (e) => this._push('E', 'błąd: ' + (e.message || '') + ' @' + String(e.filename || '').split('/').pop() + ':' + (e.lineno || '')));
        addEventListener('unhandledrejection', (e) => this._push('E', 'obietnica: ' + this._fmt([e.reason])));
        this.mark('start', 'WERSJA ' + this.build + ' | ' + (navigator.userAgent || '').slice(0, 120) + ' | ekran ' + innerWidth + 'x' + innerHeight + ' | sieć: ' + ((navigator.connection && (navigator.connection.effectiveType + ' ' + navigator.connection.downlink + 'Mb/s')) || '?'));
    },

    // Przycisk w ustawieniach widzą wszyscy gracze: w dzienniku nie ma sekretów (tokeny, e-maile i długie ciągi są zasłaniane), a nic nie jest wysyłane.
    allowed() { return true; }, 

    text() {
        const head = 'World of Adventures - dziennik (' + new Date().toISOString() + ', wpisów: ' + this._buf.length + ')\n';
        let hosts = '';
        try { if (typeof geoService !== 'undefined' && geoService.hostReport) hosts = '\n--- serwery map (Overpass), ta sesja ---\n' + geoService.hostReport().join('\n'); } catch (e) { }
        try { if (typeof renderer !== 'undefined' && renderer.info) { const ri = renderer.info.render; hosts = '\n--- ostatnia klatka: trójkątów ' + ri.triangles + ', wywołań rysowania ' + ri.calls + ', geometrii ' + renderer.info.memory.geometries + ' ---' + hosts; } } catch (e) { }
        try { if (typeof geoService !== 'undefined' && geoService.woat) hosts = '\n--- ' + geoService.woat.report() + ' ---' + hosts; } catch (e) { }
        return head + this._buf.join('\n') + hosts;
    },
    async copy() {
        const s = this.text();
        try { await navigator.clipboard.writeText(s); return true; } catch (e) { }
        try { const ta = document.createElement('textarea'); ta.value = s; ta.style.cssText = 'position:fixed;left:0;top:0;opacity:0'; document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok; } catch (e) { return false; }
    }
};
DebugLog.init();
if (typeof module !== 'undefined') module.exports = DebugLog;
