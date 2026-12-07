/* SpotFinder web map: the free kerbside spaces that SpotFinder phones have shared recently.
   View-only. It reads the Supabase "spaces" table with the project's publishable key, which is
   public by design: row-level security lets that key read only the last hour of spaces, and it
   cannot change or delete anything. */
(() => {
  'use strict';

  const SUPABASE_URL = 'https://pvlnvwcpqfklkbxwawmz.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_9xbgjfGMUIeZwy6pbha8lw_YfddgK8J';
  const REFRESH_MS = 30 * 1000;
  const WINDOWS = [10, 30, 60];                      // minutes; the database serves at most the last hour
  const HOME = { lat: 46.8065, lon: 7.162, zoom: 14 }; // Fribourg, where the tests run

  const $ = (id) => document.getElementById(id);
  const statusEl = $('status');
  const updatedEl = $('updated');
  const toastEl = $('toast');
  const chipEls = Array.from(document.querySelectorAll('#chips button'));

  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem('sfmap.' + k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem('sfmap.' + k, JSON.stringify(v)); } catch (e) { /* private browsing */ } }
  };

  // ---------- state
  let windowMin = WINDOWS.indexOf(store.get('window')) >= 0 ? store.get('window') : 10;
  let spaces = [];          // parsed rows of the last successful load
  let loadedWindow = null;  // the time window those rows cover
  let okAt = 0;             // when the last load succeeded
  let failed = false;       // whether the last load failed
  let seq = 0;              // ignores replies that arrive after a newer request

  // ---------- map
  const saved = store.get('view');
  const hasSaved = !!saved && [saved.lat, saved.lon, saved.zoom].every(Number.isFinite);
  let autoFit = !hasSaved;  // on a first visit, zoom to the spaces once they arrive

  const map = L.map('map', { zoomControl: false }).setView(
    hasSaved ? [saved.lat, saved.lon] : [HOME.lat, HOME.lon],
    hasSaved ? saved.zoom : HOME.zoom
  );
  if (!L.Browser.mobile) L.control.zoom({ position: 'bottomleft' }).addTo(map);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  map.on('moveend', () => {
    const c = map.getCenter();
    store.set('view', { lat: +c.lat.toFixed(5), lon: +c.lng.toFixed(5), zoom: map.getZoom() });
  });

  // ---------- round buttons
  const ICON_FIT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
  const ICON_LOCATE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>';
  let locBtn = null;

  function fab(label, svg, onClick) {
    const b = L.DomUtil.create('button', 'fab');
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.innerHTML = svg;
    L.DomEvent.on(b, 'click', (e) => { L.DomEvent.stop(e); onClick(); });
    return b;
  }
  const Fabs = L.Control.extend({
    options: { position: 'bottomright' },
    onAdd() {
      const box = L.DomUtil.create('div', 'fabs');
      box.appendChild(fab('Show all free spaces', ICON_FIT, () => fitAll(true)));
      locBtn = fab('Show my position', ICON_LOCATE, locate);
      box.appendChild(locBtn);
      L.DomEvent.disableClickPropagation(box);
      L.DomEvent.disableScrollPropagation(box);
      return box;
    }
  });
  new Fabs().addTo(map);

  // ---------- spaces
  const layer = L.layerGroup().addTo(map);
  const drawn = new Map();  // key -> { s, casing, line, pin }

  // Same fading as the Android map: bright when new, dimmer with age.
  const fade = (ageMin) => Math.min(235, Math.max(70, 235 - ageMin * 17)) / 255;

  function parse(r) {
    const t = Date.parse(String(r.found_at).replace(/(\.\d{3})\d+/, '$1'));
    const a = [Number(r.lat_start), Number(r.lon_start)];
    const b = [Number(r.lat_end), Number(r.lon_end)];
    if (!Number.isFinite(t) || !a.concat(b).every(Number.isFinite)) return null;
    const len = Number(r.length_m);
    return {
      key: r.id != null ? 'id' + r.id : [t].concat(a, b).join(','),
      t, a, b,
      mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      len: Number.isFinite(len) ? len : 0,
      night: r.night === true
    };
  }

  function pinIcon(s) {
    return L.divIcon({
      className: 'spot-pin' + (s.night ? ' night' : ''),
      html: '<span>' + fmtLen(s.len) + '</span>',
      iconSize: [80, 36],
      iconAnchor: [40, 36],
      popupAnchor: [0, -34]
    });
  }

  function render() {
    const now = Date.now();
    const keep = new Set();
    for (const s of spaces) {
      const ageMin = Math.max(0, (now - s.t) / 60000);
      if (ageMin > windowMin) continue;
      keep.add(s.key);
      let d = drawn.get(s.key);
      if (!d) {
        d = {
          s,
          casing: L.polyline([s.a, s.b], { color: '#ffffff', weight: 13, lineCap: 'round', interactive: false }),
          line: L.polyline([s.a, s.b], { color: '#16a34a', weight: 8, lineCap: 'round', interactive: false }),
          pin: L.marker(s.mid, { icon: pinIcon(s), title: 'Free space ' + fmtLen(s.len), riseOnHover: true })
        };
        // Runs before the popup opens: keeps the popup clear of the card at the top.
        d.pin.on('click', () => {
          const p = d.pin.getPopup();
          if (p) p.options.autoPanPaddingTopLeft = L.point(12, cardBottom() + 12);
        });
        d.pin.bindPopup(() => popupHtml(d.s), { autoPanPaddingBottomRight: L.point(70, 20) });
        layer.addLayer(d.casing).addLayer(d.line).addLayer(d.pin);
        drawn.set(s.key, d);
      }
      const op = fade(ageMin);
      d.casing.setStyle({ opacity: op * 0.85 });
      d.line.setStyle({ opacity: op });
      d.pin.setOpacity(Math.max(0.6, op));
      d.pin.setZIndexOffset(Math.round(-ageMin * 10));  // newer pins on top
      if (d.pin.isPopupOpen()) d.pin.setPopupContent(popupHtml(d.s));
    }
    drawn.forEach((d, key) => {
      if (keep.has(key)) return;
      layer.removeLayer(d.casing);
      layer.removeLayer(d.line);
      layer.removeLayer(d.pin);
      drawn.delete(key);
    });
    showStatus(keep.size);
  }

  function showStatus(n) {
    const complete = loadedWindow !== null && loadedWindow >= windowMin;
    let text;
    let cls = '';
    if (!complete) {
      text = failed ? 'Couldn’t load free spaces. No internet, or the database is paused.' : 'Loading…';
      if (failed) cls = 'err';
    } else if (n === 0) {
      text = 'No free spaces shared in ' + windowText(windowMin) + '.';
    } else {
      text = (n === 1 ? '1 free space' : n + ' free spaces') + ' in ' + windowText(windowMin) + ' · tap to show';
      cls = 'has';
    }
    statusEl.textContent = text;
    statusEl.className = 'status' + (cls ? ' ' + cls : '');
    statusEl.disabled = !(complete && n > 0);
    updatedEl.textContent = okAt ? (failed ? 'Couldn’t refresh · last update ' : 'Updated ') + clock(okAt) : '';
  }

  async function load() {
    const my = ++seq;
    const win = windowMin;
    const since = new Date(Date.now() - win * 60000).toISOString();
    const url = SUPABASE_URL + '/rest/v1/spaces'
      + '?select=id,found_at,lat_start,lon_start,lat_end,lon_end,length_m,night'
      + '&found_at=gte.' + encodeURIComponent(since)
      + '&order=found_at.desc&limit=300';
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 10000) : 0;
    try {
      const res = await fetch(url, {
        headers: { apikey: SUPABASE_KEY, Accept: 'application/json' },
        cache: 'no-store',
        signal: ctl ? ctl.signal : undefined
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const rows = await res.json();
      if (!Array.isArray(rows)) throw new Error('unexpected reply');
      if (my !== seq) return;
      spaces = rows.map(parse).filter(Boolean);
      loadedWindow = win;
      okAt = Date.now();
      failed = false;
    } catch (e) {
      if (my !== seq) return;
      failed = true;
    } finally {
      clearTimeout(timer);
    }
    render();
    if (autoFit && loadedWindow !== null) {
      autoFit = false;
      if (drawn.size) fitAll(false);
    }
  }

  function fitAll(animate) {
    const pts = [];
    drawn.forEach((d) => { pts.push(d.s.a, d.s.b); });
    if (!pts.length) { toast('No free spaces to show right now.'); return; }
    map.fitBounds(L.latLngBounds(pts), {
      paddingTopLeft: [40, cardBottom() + 40],
      paddingBottomRight: [80, 50],
      maxZoom: 18,
      animate: !!animate
    });
  }

  function cardBottom() { return Math.round($('card').getBoundingClientRect().bottom); }

  // ---------- popup
  const isApple = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);

  function directionsUrl(p) {
    const ll = p[0].toFixed(6) + ',' + p[1].toFixed(6);
    return isApple
      ? 'https://maps.apple.com/?daddr=' + ll + '&amp;dirflg=d'
      : 'https://www.google.com/maps/dir/?api=1&amp;destination=' + ll + '&amp;travelmode=driving';
  }

  function popupHtml(s) {
    const ageMin = Math.max(0, (Date.now() - s.t) / 60000);
    return '<div class="pop"><b>Free space · ' + fmtLen(s.len) + '</b><br>'
      + 'Found ' + fmtAge(ageMin) + ' (' + clock(s.t) + ')' + (s.night ? ', at night' : '') + '<br>'
      + '<a class="dir" href="' + directionsUrl(s.mid) + '" target="_blank" rel="noopener">Directions</a></div>';
  }

  function fmtLen(m) { return (Math.round(m * 10) / 10).toFixed(1) + ' m'; }
  function fmtAge(min) { return min < 1 ? 'just now' : Math.floor(min) + ' min ago'; }
  function clock(ms) { return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  function windowText(m) { return m === 60 ? 'the last hour' : 'the last ' + m + ' min'; }

  // ---------- your position (stays in the browser; the page never sends it anywhere)
  let watchId = null;
  let myPos = null;
  let meDot = null;
  let meRing = null;
  let centerNext = false;

  function locate() {
    if (!navigator.geolocation) { toast('This browser can’t show your position.'); return; }
    if (myPos) {
      map.setView(myPos, Math.max(map.getZoom(), 16));
    } else {
      centerNext = true;
      locBtn.classList.add('busy');
    }
    if (watchId === null) {
      watchId = navigator.geolocation.watchPosition(onPos, onPosError,
        { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
    }
  }

  function onPos(p) {
    myPos = [p.coords.latitude, p.coords.longitude];
    const acc = Math.min(p.coords.accuracy || 0, 2000);
    if (!meDot) {
      meRing = L.circle(myPos, { radius: acc, color: '#1d63ed', weight: 1, opacity: 0.5, fillColor: '#1d63ed', fillOpacity: 0.12, interactive: false }).addTo(map);
      meDot = L.circleMarker(myPos, { radius: 8, color: '#ffffff', weight: 3, fillColor: '#1d63ed', fillOpacity: 1, interactive: false }).addTo(map);
    } else {
      meRing.setLatLng(myPos).setRadius(acc);
      meDot.setLatLng(myPos);
    }
    locBtn.classList.remove('busy');
    locBtn.classList.add('on');
    if (centerNext) {
      centerNext = false;
      map.setView(myPos, Math.max(map.getZoom(), 16));
    }
  }

  function onPosError(err) {
    locBtn.classList.remove('busy');
    if (err.code === 1) {  // permission denied
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
      centerNext = false;
      locBtn.classList.remove('on');
      toast('Location is blocked for this page. Allow it in the browser or phone settings, then tap again.');
    } else if (!myPos) {
      toast('Couldn’t find your position yet. Try again in a moment.');
    }
  }

  // ---------- messages
  let toastTimer = 0;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 4500);
  }

  // ---------- time window and refresh
  function setChips() {
    chipEls.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.min) === windowMin)));
  }
  chipEls.forEach((b) => b.addEventListener('click', () => {
    const m = Number(b.dataset.min);
    if (m === windowMin) return;
    windowMin = m;
    store.set('window', m);
    setChips();
    render();
    load();
  }));
  statusEl.addEventListener('click', () => fitAll(true));

  setChips();
  load();
  setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  window.addEventListener('online', load);
  window.addEventListener('pageshow', (e) => { if (e.persisted) load(); });
})();
