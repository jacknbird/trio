const $ = id => document.getElementById(id);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const STORE = 'trio', SHOW = 6, EMPTY = { now: [], done: [] };
let key, data, game, last = '', open = {};

// ---- unlocking: the key comes in the link (after #), never leaves this device
const unlock = async buf => crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12));
const setKey = async code => {
  const s = code.trim().replace(/^.*#/, '').replace(/\.[1-3]$/, '');
  const raw = Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  return s;
};
const get = async n => {
  const r = await fetch(`data/${n}.bin?t=${Date.now()}`, { cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) throw Error('net');
  const buf = await r.arrayBuffer();
  return JSON.parse(new TextDecoder().decode(await unlock(buf)));
};

// ---- pictures and videos: kept on this device once seen, so the page opens at once next time
const urls = new Map();
const blobUrl = (id, type, tick) => {
  if (!urls.has(id)) urls.set(id, (async () => {
    const path = `m/${id}.bin`, box = window.caches && await caches.open(STORE);
    let r = box && await box.match(path);
    if (!r) {
      const net = await fetch(path);
      if (!net.ok) throw Error('net');
      const total = +net.headers.get('content-length'), parts = [], rd = net.body.getReader();
      for (let n = 0, s; !(s = await rd.read()).done;) { parts.push(s.value); n += s.value.length; if (total) tick?.(n / total); }
      r = new Response(new Blob(parts));
      try { await box?.put(path, r.clone()); } catch {}
    }
    return URL.createObjectURL(new Blob([await unlock(await r.arrayBuffer())], { type }));
  })().catch(e => { urls.delete(id); throw e; }));
  return urls.get(id);
};
const tidy = async () => {
  if (!window.caches) return;
  const used = new Set(data.logs.flatMap(l => [...l.now, ...l.done]).flatMap(x => [x.poster, x.clip, x.video]).filter(Boolean));
  const box = await caches.open(STORE);
  for (const q of await box.keys()) if (!used.has(q.url.match(/m\/(\w+)\.bin/)?.[1])) box.delete(q);
};

// ---- drawing
const ago = t => {
  const m = Math.max(0, (Date.now() - t) / 60000);
  return m < 1 ? 'now' : m < 60 ? `${m | 0}m` : m < 1440 ? `${m / 60 | 0}h` : m < 10080 ? `${m / 1440 | 0}d`
    : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const seen = new IntersectionObserver(es => es.forEach(e => {
  const c = e.target;
  if (e.isIntersecting && !c.loaded) { c.loaded = true; blobUrl(c.item.poster, 'image/jpeg').then(u => { c.img.src = u; }, () => { c.loaded = false; }); }
  if (c.auto) e.isIntersecting ? play(c) : c.vid?.pause();
}), { rootMargin: '150px' });
const play = async c => {
  if (!c.item.clip || calm.matches) return;
  c.want = true;
  if (!c.vid) {
    const v = c.vid = el('video'); v.muted = v.loop = v.playsInline = true; v.setAttribute('aria-hidden', 'true');
    v.onplaying = () => v.classList.add('on');
    try { v.src = await blobUrl(c.item.clip, 'video/mp4'); } catch { c.vid = null; return; }
    c.shot.append(v);
  }
  if (c.want) c.vid.play().catch(() => {});
};
const card = (x, who, auto) => {
  const c = el('button', 'card'), s = c.shot = el('span', 'shot'), n = el('span', 'name'), t = el('time', '', ago(x.at));
  c.item = x; c.auto = auto; c.img = el('img'); c.img.alt = '';
  t.dateTime = new Date(x.at).toISOString();
  s.append(x.poster ? c.img : el('span', 'blank', 'No picture yet')); n.append(el('span', '', x.title), t); c.append(s, n);
  if (!x.poster) { c.disabled = true; return c; }
  c.onclick = () => watch(x, who);
  if (!auto) { c.onpointerenter = () => play(c); c.onpointerleave = () => { c.want = false; c.vid?.pause(); c.vid?.classList.remove('on'); }; }
  seen.observe(c);
  return c;
};
const draw = () => {
  seen.disconnect();
  const g = data.games.find(x => x.id === game) || data.games[0]; game = g?.id;
  $('title').textContent = document.title = g?.name || 'Log';
  $('games').hidden = data.games.length < 2;
  $('games').replaceChildren(...data.games.map(x => {
    const b = el('button', '', x.name); b.setAttribute('aria-pressed', x.id === game);
    b.onclick = () => { game = x.id; localStorage.trioGame = game; draw(); }; return b;
  }));
  const col = (i, ...kids) => {
    const c = el('div', 'col'), w = el('div', 'who'); c.dataset.p = i + 1;
    w.append(el('i'), data.people[i]); c.append(w, ...kids); return c;
  };
  const mine = (i, k) => data.logs[i][k].filter(x => x.game === game);
  $('now').replaceChildren(...data.people.map((p, i) => {
    const [a, ...rest] = mine(i, 'now');
    if (!a) return col(i, el('div', 'lead none', 'Nothing right now'));
    const lead = el('div', 'lead'); lead.append(card(a, p, true));
    if (!rest.length) return col(i, lead);
    const more = el('div', 'more'); more.append(...rest.map(x => card(x, p)));
    return col(i, lead, more);
  }));
  $('done').replaceChildren(...data.people.map((p, i) => {
    const all = mine(i, 'done'), list = el('div', all.length ? 'list' : 'list none', all.length ? null : 'Nothing yet');
    list.append(...all.slice(0, open[i] ? 99 : SHOW).map(x => card(x, p)));
    if (all.length <= SHOW || open[i]) return col(i, list);
    const b = el('button', 'older', 'Show older'); b.onclick = () => { open[i] = true; draw(); };
    return col(i, list, b);
  }));
};

// ---- big player
let turn = 0;
const watch = async (x, who) => {
  const me = ++turn, stage = $('stage'), img = el('img'), bar = el('div', 'load');
  img.alt = x.title; $('pTitle').textContent = x.title; $('pWho').textContent = who;
  stage.replaceChildren(img); $('player').showModal();
  blobUrl(x.poster, 'image/jpeg').then(u => { img.src = u; }, () => {});
  if (!x.video) return;
  stage.append(bar);
  try {
    const u = await blobUrl(x.video, 'video/mp4', n => bar.style.setProperty('--n', `${n * 100 | 0}%`));
    if (me !== turn) return;
    const v = el('video'); v.controls = v.playsInline = true; v.src = u;
    stage.replaceChildren(v); v.play().catch(() => {});
  } catch { if (me === turn) $('pWho').textContent = 'Could not load it, try again'; bar.remove(); }
};
$('close').onclick = () => $('player').close();
$('player').onclick = e => { if (e.target === $('player')) $('player').close(); };
$('player').onclose = () => { turn++; $('stage').replaceChildren(); };

// ---- keeping it fresh
const load = async () => {
  const c = await get(0);
  if (!c) throw Error('net');
  const logs = await Promise.all(c.people.map((_, i) => get(i + 1).then(l => l || EMPTY)));
  data = { ...c, logs };
  const s = JSON.stringify(data);
  if (s !== last) { last = s; draw(); tidy(); }
  else document.querySelectorAll('.card').forEach(k => { k.querySelector('time').textContent = ago(k.item.at); });
};
const gate = msg => { $('app').hidden = true; $('gate').hidden = false; $('gateMsg').textContent = msg || ''; };
const enter = async code => {
  try {
    const s = await setKey(code);
    await load();
    localStorage.trioKey = s; $('gate').hidden = true; $('app').hidden = false;
    return true;
  } catch (e) {
    if (e.message === 'net' || e instanceof TypeError) gate('No connection, try again');
    else { localStorage.removeItem('trioKey'); gate('That code does not work'); }
  }
};
const fresh = () => { if (key && data && !document.hidden) load().catch(() => {}); };
$('gate').onsubmit = e => { e.preventDefault(); enter($('code').value); };
setInterval(fresh, 60000);
document.addEventListener('visibilitychange', fresh);
const start = () => {
  game = localStorage.trioGame;
  const code = location.hash.slice(1) || localStorage.trioKey;
  if (location.hash) history.replaceState(null, '', location.pathname);
  code ? enter(code) : gate();
};
addEventListener('hashchange', () => location.hash && start());
start();
