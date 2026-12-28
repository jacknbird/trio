const $ = id => document.getElementById(id);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const STORE = 'trio', SHOW = 6, EMPTY = { now: [], done: [] }, NONE = { notes: [], ticks: {} };
const API = (/^(localhost|127\.)/.test(location.hostname) ? '/api' : 'https://api.github.com') + '/repos/jacknbird/trio/';
let key, data, game, last = '', open = {}, token = null, dead = false, savedAt = 0, me = +localStorage.trioMe || 0;

// ---- unlocking: the key comes in the link (after #), never leaves this device
const unlock = async buf => crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12));
const lock = async txt => {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(txt)));
  const all = new Uint8Array(12 + c.length); all.set(iv); all.set(c, 12); return all;
};
const b64 = u8 => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0));
// small locked files travel as base64 text: GitHub's API re-encodes short binary files it takes for foreign text
const text = async buf => {
  let u = new Uint8Array(buf);
  if (u.every(c => c < 128)) u = unb64(new TextDecoder().decode(u));
  return new TextDecoder().decode(await unlock(u.buffer));
};
const setKey = async code => {
  const [s, n] = code.trim().replace(/^.*#/, '').split('.');
  key = await crypto.subtle.importKey('raw', unb64(s.replace(/-/g, '+').replace(/_/g, '/')), 'AES-GCM', false, ['encrypt', 'decrypt']);
  if (/^[1-3]$/.test(n)) { me = +n; localStorage.trioMe = n; }
  return s;
};

// ---- reading. With the notes pass we read straight from storage (instant); without it from the page (about a minute behind)
const api = (path, o = {}) => fetch(API + path, { cache: 'no-store', ...o, headers: { Authorization: 'Bearer ' + token, ...o.headers } });
const RAW = { headers: { Accept: 'application/vnd.github.raw+json' } };
const site = async path => {
  const r = await fetch(`${path}?t=${Date.now()}`, { cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) throw Error('net');
  return r.arrayBuffer();
};
// one refused call never switches notes off under someone who is typing: read the pass again and carry on
const newPass = async () => {
  const b = await site('data/t.bin').catch(() => null), t = b && await text(b).catch(() => null);
  dead = !t || t === token; if (t) token = t;
};
const get = async n => {
  if (token) try {
    const r = await api(`contents/data/${n}.bin?ref=main`, RAW);
    if (r.status === 401) { if (!n) await newPass(); }
    else if (!n) dead = false;
    if (r.ok) return JSON.parse(await text(await r.arrayBuffer()));
  } catch {}
  const b = await site(`data/${n}.bin`);
  return b && JSON.parse(await text(b));
};
const getNotes = async n => {
  if (!token) return NONE;
  const r = await api(`contents/n${n}.bin?ref=notes`, RAW);
  if (r.status === 404) return NONE;
  if (!r.ok) throw Error('net');
  const b = await r.arrayBuffer();
  return b.byteLength ? JSON.parse(await text(b)) : NONE;
};

// ---- writing: each person only ever writes their own notes file
const put = (path, branch, bytes, sha) => {
  const who = { name: 'log', email: 'log@example.invalid' };
  return api(`contents/${path}`, { method: 'PUT', body: JSON.stringify({ message: 'log', branch, sha, content: btoa(b64(bytes)), author: who, committer: who }) });
};
const saveNotes = async fn => {
  for (let i = 0; i < 6; i++) {
    if (i) await new Promise(s => setTimeout(s, 500 * i));
    try {
      const r = await api(`contents/n${me}.bin?ref=notes`);
      let mine = structuredClone(NONE), sha;
      if (r.ok) { const j = await r.json(); sha = j.sha; if (j.size) mine = JSON.parse(await text(unb64(j.content).buffer)); }
      else if (r.status !== 404) { if (r.status === 401) await newPass(); continue; }
      fn(mine);
      mine.notes = mine.notes.slice(-400);
      const w = await put(`n${me}.bin`, 'notes', await lock(JSON.stringify(mine)), sha);
      if (w.ok) { data.notes[me - 1] = mine; savedAt = Date.now(); last = ''; return; }
      if (w.status === 401) await newPass();
    } catch {}                                     // lost connection or a clash: go again, a note is never added twice
  }
  throw Error('net');
};

// ---- pictures and videos: kept on this device once seen, so they open at once next time
const loads = new Map(), urls = new Map();
const fetchBox = (id, tick) => {
  let l = loads.get(id);
  if (!l) {
    l = { subs: new Set(), n: 0 };
    loads.set(id, l);
    l.p = (async () => {
      const path = `m/${id}.bin`, box = window.caches && await caches.open(STORE).catch(() => null);
      const hit = box && await box.match(path);
      if (hit) return hit.arrayBuffer();
      let net = await fetch(path).catch(() => null);
      if (!net?.ok && token) net = await api(`contents/m/${id}.bin?ref=main`, RAW);   // just posted, page not rebuilt yet
      if (!net?.ok) throw Error('net');
      const total = +net.headers.get('content-length'), parts = [], rd = net.body.getReader();
      for (let n = 0, s; !(s = await rd.read()).done;) { parts.push(s.value); n += s.value.length; if (total) { l.n = Math.min(1, n / total); l.subs.forEach(f => f(l.n)); } }
      const blob = new Blob(parts);
      if (total && !net.headers.get('content-encoding') && blob.size !== total) throw Error('net');
      try { await box?.put(path, new Response(blob)); } catch {}
      return blob.arrayBuffer();
    })().finally(() => loads.delete(id));
  }
  if (tick) { l.subs.add(tick); tick(l.n); }
  return l.p;
};
const blobUrl = (id, type, tick) => {
  if (!urls.has(id)) urls.set(id, (async () => {
    let buf;
    try { buf = await unlock(await fetchBox(id, tick)); } catch (e) {
      if (window.caches) await (await caches.open(STORE)).delete(`m/${id}.bin`).catch(() => {});
      await new Promise(r => setTimeout(r, 700));
      buf = await unlock(await fetchBox(id, tick));
    }
    return URL.createObjectURL(new Blob([buf], { type }));
  })().catch(e => { urls.delete(id); throw e; }));
  else if (tick && loads.has(id)) fetchBox(id, tick);
  return urls.get(id);
};
const items = () => data.logs.flatMap(l => [...l.now, ...l.done]);
const tidy = async () => {
  if (!window.caches) return;
  const used = new Set(items().flatMap(x => [x.poster, x.clip, x.video]).filter(Boolean));
  const box = await caches.open(STORE);
  for (const q of await box.keys()) if (!used.has(q.url.match(/m\/(\w+)\.bin/)?.[1])) box.delete(q);
};
let warming = false;
const warm = async () => {                        // on a computer: fetch the newest videos quietly, so a click plays at once
  if (warming || navigator.connection?.saveData || !matchMedia('(hover:hover)').matches) return;
  warming = true;
  for (const x of data.logs.flatMap(l => l.now.slice(0, 6)).filter(x => x.video)) await fetchBox(x.video).catch(() => {});
  warming = false;
};

// ---- drawing
const ago = t => {
  const m = Math.max(0, (Date.now() - t) / 60000);
  return m < 1 ? 'now' : m < 60 ? `${m | 0}m` : m < 1440 ? `${m / 60 | 0}h` : m < 10080 ? `${m / 1440 | 0}d`
    : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
const clock = s => `${s / 60 | 0}:${String(s % 60 | 0).padStart(2, '0')}`;
const notesOn = id => data.notes.flatMap((n, i) => n.notes.filter(x => x.item === id).map(x => ({ ...x, by: i + 1 }))).sort((a, b) => a.at - b.at);
const ticked = id => data.notes.some(n => n.ticks[id]);
const read = JSON.parse(localStorage.trioRead || '{}');
const badge = c => {
  const all = notesOn(c.item.id).filter(n => !ticked(n.id));
  c.count.hidden = !all.length; c.count.textContent = all.length;
  c.count.classList.toggle('new', all.some(n => n.by !== me && n.at > (read[c.item.id] || 0)));
  c.count.title = all.length === 1 ? '1 note' : `${all.length} notes`;
};
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const seen = new IntersectionObserver(es => es.forEach(e => {
  const c = e.target;
  if (e.isIntersecting && !c.loaded && c.item.poster) { c.loaded = true; blobUrl(c.item.poster, 'image/jpeg').then(u => { c.img.src = u; }, () => { c.loaded = false; }); }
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
const card = (x, owner, auto) => {
  const c = el('button', 'card'), s = c.shot = el('span', 'shot'), n = el('span', 'name'), t = el('time', '', ago(x.at));
  c.item = x; c.auto = auto; c.img = el('img'); c.img.alt = ''; c.count = el('span', 'count');
  t.dateTime = new Date(x.at).toISOString();
  s.append(x.poster ? c.img : el('span', 'blank', 'No picture yet'), c.count); n.append(el('span', '', x.title), t); c.append(s, n);
  c.onclick = () => watch(x, owner);
  if (!auto) { c.onpointerenter = () => play(c); c.onpointerleave = () => { c.want = false; c.vid?.pause(); c.vid?.classList.remove('on'); }; }
  badge(c); seen.observe(c);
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
  $('turnOn').hidden = (!!token && !dead) || me !== 1;
  const col = (i, ...kids) => {
    const c = el('div', 'col'), w = el('div', 'who'); c.dataset.p = i + 1;
    w.append(el('i'), data.people[i]); c.append(w, ...kids); return c;
  };
  const mine = (i, k) => data.logs[i][k].filter(x => x.game === game);
  $('now').replaceChildren(...data.people.map((p, i) => {
    const [a, ...rest] = mine(i, 'now');
    if (!a) return col(i, el('div', 'lead none', 'Nothing right now'));
    const lead = el('div', 'lead'); lead.append(card(a, i, true));
    if (!rest.length) return col(i, lead);
    const more = el('div', 'more'); more.append(...rest.map(x => card(x, i)));
    return col(i, lead, more);
  }));
  $('done').replaceChildren(...data.people.map((p, i) => {
    const all = mine(i, 'done'), list = el('div', all.length ? 'list' : 'list none', all.length ? null : 'Nothing yet');
    list.append(...all.slice(0, open[i] ? 99 : SHOW).map(x => card(x, i)));
    if (all.length <= SHOW || open[i]) return col(i, list);
    const b = el('button', 'older', 'Show older'); b.onclick = () => { open[i] = true; draw(); };
    return col(i, list, b);
  }));
};
const badges = () => document.querySelectorAll('.card').forEach(badge);

// ---- big player: the short clip plays at once, the full video takes over when it is here
let turn = 0, cur = null, stamp = null;
const watch = async (x, owner) => {
  const my = ++turn, stage = $('stage'), img = el('img'), pill = el('div', 'pill');
  img.alt = x.title; $('pTitle').textContent = x.title; $('pWho').textContent = data.people[owner];
  cur = { x, owner, video: null }; openDraft();
  stage.replaceChildren(x.poster ? img : el('span', 'blank', 'No picture yet'));
  if (!$('player').open) $('player').showModal();
  document.querySelectorAll('.card video').forEach(v => v.pause());
  showNotes(true);
  if (x.poster) blobUrl(x.poster, 'image/jpeg').then(u => { img.src = u; }, () => {});
  if (!x.video) return;
  pill.textContent = 'Loading'; stage.append(pill);
  let full = false;
  if (x.clip && !calm.matches) blobUrl(x.clip, 'video/mp4').then(u => {
    if (my !== turn || full) return;
    const v = el('video'); v.muted = v.loop = v.playsInline = true; v.src = u; img.after(v); v.play().catch(() => {});
  }, () => {});
  const failed = () => {
    if (my !== turn) return;
    const b = el('button', 'pill', "It didn't load. Try again"); b.onclick = async () => { b.textContent = 'Loading'; await load().catch(() => {}); watch(items().find(i => i.id === x.id) || x, owner); };
    pill.replaceWith(b); urls.delete(x.video);
  };
  try {
    const u = await blobUrl(x.video, 'video/mp4', n => { pill.textContent = `Loading ${n * 100 | 0}%`; });
    if (my !== turn) return;
    const v = el('video'); v.controls = v.playsInline = true; v.preload = 'auto';
    v.onerror = failed;
    v.onloadeddata = () => {
      if (my !== turn) return;
      full = true; cur.video = v; stage.replaceChildren(v);
      const go = () => v.play().catch(() => {
        v.muted = true; v.play().catch(() => {});
        const b = el('button', 'pill', 'Tap for sound'); b.onclick = () => { v.muted = false; v.play().catch(() => {}); b.remove(); }; stage.append(b);
      });
      go();
      if (x.silent) { const s = el('div', 'pill', 'No sound in this one'); stage.append(s); setTimeout(() => s.remove(), 3500); }
    };
    v.ontimeupdate = () => $('notes').querySelectorAll('li[data-t]').forEach(l => l.classList.toggle('here', Math.abs(v.currentTime - l.dataset.t - 1) < 1.6));
    v.src = u; v.load();
  } catch { failed(); }
};
$('close').onclick = () => $('player').close();
// a click on the dark part closes it, but never while someone is writing, selecting text or just missing the box
let away = false;
const writing = () => sending || $('say').value.trim() || document.activeElement === $('say');
const outside = e => { const b = $('player').getBoundingClientRect(); return e.target === $('player') && (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom); };
$('player').onpointerdown = e => { away = outside(e) && !writing(); };
$('player').onclick = e => { if (away && outside(e)) $('player').close(); away = false; };
$('player').oncancel = e => { if (e.target === $('player') && writing()) { e.preventDefault(); $('say').blur(); } };
$('player').onclose = () => {
  turn++; cur = null; $('stage').replaceChildren(); $('say').value = ''; setStamp(null); $('noteMsg').textContent = '';
  badges(); document.querySelectorAll('.lead .card').forEach(play);
};

// ---- notes
// what someone is writing is kept on their device until it is saved, so closing or reloading never loses it
const drafts = JSON.parse(localStorage.trioDrafts || '{}');
const keepDraft = (id, d) => { if (d) drafts[id] = d; else delete drafts[id]; try { localStorage.trioDrafts = JSON.stringify(drafts); } catch {} };
const openDraft = () => { const d = drafts[cur.x.id]; $('say').value = d?.text || ''; setStamp(d?.t ?? null); $('noteMsg').textContent = ''; };
const typed = () => { if (cur) keepDraft(cur.x.id, $('say').value.trim() ? { text: $('say').value, t: stamp } : null); };
let sending = false;
const showNotes = down => {
  if (!cur) return;
  const { x, owner } = cur, all = notesOn(x.id), list = $('notes');
  $('noteForm').hidden = !token || !me; $('ask').hidden = !token || !!me; $('askRow').childNodes.forEach((b, i) => { b.textContent = data.people[i]; }); $('off').hidden = !!token;
  $('off').textContent = me === 1 ? 'Notes are not switched on yet. Close this and press "Turn on notes" at the top.' : 'Notes are not switched on yet.';
  list.replaceChildren(...all.map(n => {
    const l = el('li'), top = el('div', 'top'), who = el('b', '', data.people[n.by - 1]), done = ticked(n.id);
    l.dataset.p = n.by; l.classList.toggle('ticked', done);
    top.append(who);
    if (n.t != null && n.v === x.video) {
      l.dataset.t = n.t;
      const b = el('button', 'at', clock(n.t)); b.title = 'Go to this moment';
      b.onclick = () => { if (cur?.video) { cur.video.currentTime = n.t; cur.video.pause(); } };
      top.append(b);
    } else if (n.t != null) top.append(el('span', 'older-v', 'older video'));
    top.append(el('time', '', ago(n.at)));
    l.append(top, el('p', '', n.text));
    const acts = el('div', 'acts');
    const act = (label, fn) => { const b = el('button', '', label); b.onclick = () => change(fn, b); acts.append(b); };
    if (owner + 1 === me && !done) act('Done', m => { m.ticks[n.id] = Date.now(); });
    if (owner + 1 === me && data.notes[me - 1].ticks[n.id]) act('Not done', m => { delete m.ticks[n.id]; });
    if (n.by === me) act('Delete', m => { m.notes = m.notes.filter(y => y.id !== n.id); });
    if (acts.childElementCount) l.append(acts);
    return l;
  }));
  $('noNotes').hidden = !!all.length || !token;
  if (down) list.scrollTop = 1e6;
  read[x.id] = Date.now(); localStorage.trioRead = JSON.stringify(read);
};
const change = async (fn, btn) => {
  $('noteMsg').textContent = ''; if (btn) btn.disabled = true;
  try { await saveNotes(fn); showNotes(); badges(); return true; }
  catch { $('noteMsg').textContent = !navigator.onLine ? 'No connection. Try again' : dead ? `Notes have to be turned on again. Tell ${data.people[0]}` : 'That did not save. Try again'; if (btn) btn.disabled = false; }
};
const setStamp = t => { stamp = t; $('stamp').hidden = t == null; if (t != null) $('stamp').textContent = `at ${clock(t)}  ×`; };
$('say').onfocus = () => { if (cur?.video && !$('say').value) { cur.video.pause(); setStamp(Math.floor(cur.video.currentTime * 10) / 10); } };
$('say').oninput = typed;
$('stamp').onclick = () => { $('say').focus(); setStamp(null); typed(); };
$('say').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('noteForm').requestSubmit(); } };
$('noteForm').onsubmit = async e => {
  e.preventDefault();
  const t = $('say').value.trim(), x = cur?.x;
  if (!t || !x || sending) return;
  const n = { id: [...crypto.getRandomValues(new Uint8Array(5))].map(b => b.toString(16).padStart(2, '0')).join(''), item: x.id, text: t.slice(0, 1000), at: Date.now() };
  if (stamp != null) { n.t = stamp; n.v = x.video; }
  const busy = on => { sending = on; $('send').disabled = $('say').readOnly = on; $('send').textContent = on ? 'Saving' : 'Add note'; };
  busy(true);
  const ok = await change(m => { m.notes = m.notes.filter(y => y.id !== n.id); m.notes.push(n); });
  busy(false);
  if (!ok) return;
  keepDraft(x.id);
  if (cur?.x.id === x.id) { $('say').value = ''; setStamp(null); $('say').blur(); showNotes(true); }
};

// ---- switching notes on (only the first person sees this)
$('turnOn').onclick = () => { $('setup').showModal(); $('pass').focus(); };
$('setupClose').onclick = () => $('setup').close();
// pasting is enough, there is no Save button
$('pass').oninput = () => /^\s*github_pat_\w{30,}\s*$/.test($('pass').value) && $('setupForm').requestSubmit();
$('setupForm').onsubmit = async e => {
  e.preventDefault();
  const t = $('pass').value.trim(), say = m => { $('setupMsg').textContent = m; };
  if (!/^github_pat_\w{30,}$/.test(t)) return say('That is not the right kind. It starts with github_pat_');
  say('Checking'); const before = token; token = t;
  try {
    const old = await api('contents/data/t.bin?ref=main'), sha = old.ok ? (await old.json()).sha : undefined;
    const w = await put('data/t.bin', 'main', await lock(t), sha);
    if (!w.ok) throw Error(w.status === 401 ? 'GitHub does not know that one. Copy it again' : 'It is not allowed to write here. Pick only trio, and Contents: Read and write');
    $('pass').value = ''; say(''); dead = false; $('setup').close(); await load(true);
  } catch (x) { token = before; say(x.message === 'Failed to fetch' ? 'No connection, try again' : x.message); }
};

// ---- keeping it fresh
const load = async force => {
  if (!token) { const b = await site('data/t.bin').catch(() => null); if (b) token = await text(b); }
  const c = await get(0);
  if (!c) throw Error('net');
  const n = c.people.map((_, i) => i + 1);
  const [logs, notes] = await Promise.all([Promise.all(n.map(i => get(i).then(l => l || EMPTY))),
    Promise.all(n.map(i => getNotes(i).catch(() => data?.notes[i - 1] || NONE)))]);
  // GitHub can hand back the old notes for a moment after a save: trust what was just saved here
  if (me && data && Date.now() - savedAt < 60000) notes[me - 1] = data.notes[me - 1];
  data = { ...c, logs, notes };
  const s = JSON.stringify(data) + !!token + dead;
  if (s !== last || force) {
    last = s;
    if (cur) { badges(); if (!$('say').value || $('noteForm').hidden) showNotes(); redraw = true; } else draw();
    tidy(); warm();
  } else document.querySelectorAll('.card').forEach(k => { k.querySelector('time').textContent = ago(k.item.at); });
};
let redraw = false;
$('player').addEventListener('close', () => { if (redraw) { redraw = false; draw(); } });
const gate = msg => { $('app').hidden = true; $('gate').hidden = false; $('gateMsg').textContent = msg || ''; };
const enter = async code => {
  try {
    const s = await setKey(code);
    await load(true);
    localStorage.trioKey = s; sessionStorage.removeItem('trioFresh'); $('gate').hidden = true; $('app').hidden = false;
  } catch (e) {
    if (e.message === 'net' || e instanceof TypeError) gate('No connection, try again');
    else if (localStorage.trioKey && localStorage.trioKey === code.split('.')[0]) {
      // a code that worked before is never thrown away: an old copy of this page cannot read newer data, so fetch the page again once
      if (!sessionStorage.trioFresh) {
        sessionStorage.trioFresh = 1;
        await Promise.all(['./', 'app.js', 'style.css'].map(u => fetch(u, { cache: 'reload' }))).catch(() => {});
        return location.reload();
      }
      sessionStorage.removeItem('trioFresh'); gate('It did not open. Try again in a minute');
    } else gate('That code does not work');
  }
};
const fresh = () => { if (key && data && !document.hidden) load().catch(() => {}); };
$('gate').onsubmit = e => { e.preventDefault(); enter($('code').value); };
setInterval(fresh, 45000);
document.addEventListener('visibilitychange', fresh);
$('ask').onclick = e => { const n = +e.target.dataset.n; if (n) { me = n; localStorage.trioMe = n; draw(); showNotes(true); } };
const start = () => {
  game = localStorage.trioGame;
  const code = location.hash.slice(1) || localStorage.trioKey;
  if (location.hash) history.replaceState(null, '', location.pathname);
  code ? enter(code) : gate();
};
addEventListener('hashchange', () => location.hash && start());
start();
