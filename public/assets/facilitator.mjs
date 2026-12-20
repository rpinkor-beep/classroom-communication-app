import { tracks as catalog, reflectionQuestions, trackInfo, endpoint, loadOf, loadLabel, loadLevel } from './catalog.mjs';
import { createLooper, fixedVoices, optionalVoices } from './audio.mjs';

const byId = id => document.getElementById(id);
const safe = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const customColors = ['#e8e1ff', '#b9f3ff', '#ffe1b9', '#d6ffb9', '#ffc9e0'];
const fixedIds = catalog.filter(track => track.initial !== undefined).map(track => track.id);
const stageNames = ['שלב 1', 'שלב 2', 'שלב 3'];
const tokenKey = 'looper-facilitator-token';
const pollMs = 2500;

let people = [];
let lastJson = '';
let lastOk = 0;
let generation = 0;
let refreshing = false;
let showAllNames = false;
const revealed = new Set();
let detailId = null;

// ---------- token ----------
function storedToken() { try { return sessionStorage.getItem(tokenKey) || ''; } catch { return ''; } }
function storeToken(token) { try { token ? sessionStorage.setItem(tokenKey, token) : sessionStorage.removeItem(tokenKey); } catch { /* ignore */ } }
function authHeaders(extra = {}) {
  const token = storedToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
}

// ---------- participant → playable tracks ----------
function playable(person) {
  let optionalIndex = 0;
  let customIndex = 0;
  return person.data.tracks.map(track => {
    const info = trackInfo(track.id);
    const fixedIndex = fixedIds.indexOf(track.id);
    if (fixedIndex >= 0) return { id: track.id, name: info.name, level: track.level, fixed: true, voice: fixedVoices[fixedIndex], color: info.color };
    const slot = optionalIndex++;
    const voice = optionalVoices[slot % optionalVoices.length];
    const variant = Math.floor(slot / optionalVoices.length);
    if (info) return { id: track.id, name: info.name, level: track.level, voice, variant, color: info.color };
    return { id: track.id, name: track.name, custom: true, level: track.level, voice, variant, color: customColors[customIndex++ % customColors.length] };
  });
}

function groupTracks() {
  const count = people.length || 1;
  const sums = new Map(catalog.map(track => [track.id, 0]));
  let customSum = 0;
  people.forEach(person => {
    let customMax = 0;
    person.data.tracks.forEach(track => {
      if (sums.has(track.id)) sums.set(track.id, sums.get(track.id) + track.level);
      else customMax = Math.max(customMax, track.level);
    });
    customSum += customMax;
  });
  const fixed = fixedIds.map((id, index) => ({
    id, name: trackInfo(id).name, fixed: true, voice: fixedVoices[index], color: trackInfo(id).color,
    level: Math.max(10, Math.round(sums.get(id) / count)),
  }));
  const optional = [
    ...catalog.filter(track => track.initial === undefined).map(track => ({ id: track.id, name: track.name, color: track.color, level: Math.round(sums.get(track.id) / count) })),
    { id: 'custom', name: 'רצועות אישיות', color: customColors[0], level: Math.round(customSum / count) },
  ].filter(track => track.level > 0).sort((a, b) => b.level - a.level).slice(0, 5)
    .map((track, index) => ({ ...track, voice: optionalVoices[index] }));
  return [...fixed, ...optional];
}

// ---------- players ----------
let groupMix = [];
const groupLooper = createLooper(byId('group-ring'), () => groupMix, playing => {
  byId('group-play').disabled = playing;
  byId('group-stop').disabled = !playing;
}, () => {}, { size: 380 });

let detailMix = [];
let detailLooper;

function stopAll() {
  groupLooper.stop();
  detailLooper?.stop();
}

// ---------- rendering ----------
function setStatus(id, text, error = false) {
  const node = byId(id);
  node.textContent = text;
  node.classList.toggle('error', error);
}

function miniRing(tracks) {
  const active = tracks.filter(track => track.level > 0);
  const inner = 12;
  const outer = 44;
  const rings = active.map((track, index) => {
    const radius = active.length === 1 ? 28 : inner + (outer - inner) * index / (active.length - 1);
    return `<circle cx="50" cy="50" r="${radius.toFixed(1)}" fill="none" stroke="${track.color}" stroke-width="${(1 + track.level / 22).toFixed(1)}" stroke-opacity="${(0.35 + track.level / 160).toFixed(2)}"/>`;
  }).join('');
  const load = loadOf(tracks.map(track => track.level));
  const arc = Math.max(0.04, load) * 2 * Math.PI * 48;
  return `<svg viewBox="0 0 100 100" aria-hidden="true">${rings}
    <circle cx="50" cy="50" r="48" fill="none" stroke="hsl(${150 - 150 * load} 85% 58%)" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="${arc.toFixed(1)} 999" transform="rotate(-90 50 50)"/></svg>`;
}

function isShown(person) { return showAllNames || revealed.has(person.id); }

function renderTrackBars() {
  const total = people.length;
  const stats = new Map(catalog.map(track => [track.id, { selected: 0, sum: 0 }]));
  const custom = { selected: 0, sum: 0, count: 0 };
  people.forEach(person => {
    let hasCustom = false;
    person.data.tracks.forEach(track => {
      const stat = stats.get(track.id);
      if (stat) { stat.selected += 1; stat.sum += track.level; } else { hasCustom = true; custom.sum += track.level; custom.count += 1; }
    });
    if (hasCustom) custom.selected += 1;
  });
  let items = catalog.map((track, order) => {
    const stat = stats.get(track.id);
    return { ...track, order, selected: stat.selected, average: stat.selected ? Math.round(stat.sum / stat.selected) : 0 };
  });
  items.push({ id: 'custom', name: 'רצועות אישיות (במצטבר)', color: customColors[0], order: 99, selected: custom.selected, average: custom.count ? Math.round(custom.sum / custom.count) : 0 });
  const ordering = byId('sort').value;
  if (ordering === 'selection') items.sort((a, b) => b.selected - a.selected || b.average - a.average);
  if (ordering === 'volume') items.sort((a, b) => b.average - a.average || b.selected - a.selected);
  byId('track-bars').innerHTML = items.map(item => {
    const share = total ? Math.round(100 * item.selected / total) : 0;
    return `<div class="tb${item.selected ? '' : ' none'}" style="--track:${item.color}">
      <div class="tb-name">${safe(item.name)}${item.initial !== undefined ? '<span class="tag">קבועה</span>' : ''}</div>
      <div class="tb-bars">
        <div class="tb-sel" title="${item.selected} מתוך ${total}"><i style="width:${share}%"></i><span>${item.selected}/${total}</span></div>
        <div class="tb-vol"><i style="width:${item.average}%"></i><span>${item.selected ? `${item.average}%` : '—'}</span></div>
      </div></div>`;
  }).join('');
}

function personCard(person) {
  const tracks = playable(person);
  const load = loadOf(tracks.map(track => track.level));
  const shown = isShown(person);
  const top = [...tracks].filter(track => !track.fixed).sort((a, b) => b.level - a.level).slice(0, 3);
  const steps = person.data.steps.length;
  return `<article class="person" data-id="${person.id}" tabindex="0" role="button" aria-label="פתיחת המנגינה של משתתפת ${person.number}">
    <div class="person-ring">${miniRing(tracks)}</div>
    <div class="person-info">
      <div class="person-title">
        ${shown ? `<b>${safe(person.name)}</b><small>${safe(person.school)}</small>` : `<b>משתתפת ${person.number}</b>`}
      </div>
      <div class="person-tags"><span class="load ${loadLevel(load)}">${loadLabel(load)}</span><span class="stage">${stageNames[person.stage]}</span>${person.data.moves.length ? `<span class="stage">${person.data.moves.length} מהלכים</span>` : ''}${steps ? `<span class="stage">${steps} צעדים</span>` : ''}</div>
      <div class="person-top">${top.map(track => `<span style="--track:${track.color}"><i></i>${safe(track.name)}</span>`).join('')}</div>
    </div>
    <button class="namebtn" type="button" data-name="${person.id}" aria-pressed="${shown}">${shown ? 'הסתרה' : 'שם ומסגרת'}</button>
  </article>`;
}

let view = 'cards';

function renderLoadSummary() {
  const counts = { lo: 0, mid: 0, hi: 0, max: 0 };
  people.forEach(person => { counts[loadLevel(loadOf(person.data.tracks.map(track => track.level)))] += 1; });
  const labels = { lo: 'מאוזן', mid: 'מלא', hi: 'עמוס', max: 'אי אפשר לשמוע' };
  byId('load-summary').innerHTML = Object.entries(counts)
    .map(([level, count]) => `<span class="load ${level}">${labels[level]}: <b>${count}</b></span>`).join('');
}

// One row per track, one column per participant: everyone's mix at a glance.
function renderTrackMap() {
  const columns = people.map(person => ({ person, levels: new Map(playable(person).map(track => [track.id, track])) }));
  const used = catalog.filter(track => columns.some(column => column.levels.has(track.id)));
  const rows = used.map(track => ({ id: track.id, name: track.name, color: track.color }));
  if (columns.some(column => [...column.levels.values()].some(track => track.custom))) rows.push({ id: '__custom', name: 'רצועות אישיות', color: customColors[0] });
  const cell = (column, row) => {
    let level = 0;
    if (row.id === '__custom') level = Math.max(0, ...[...column.levels.values()].filter(track => track.custom).map(track => track.level));
    else level = column.levels.get(row.id)?.level ?? null;
    if (level === null) return '<td class="empty-cell"></td>';
    return `<td title="${level}%"><span style="--track:${row.color};--a:${(0.15 + level / 115).toFixed(2)}">${level}</span></td>`;
  };
  byId('track-map').innerHTML = `<div class="table-wrap"><table class="map-table">
    <thead><tr><th scope="col">רצועה</th>${columns.map(({ person }) => `<th scope="col" title="${isShown(person) ? safe(person.name) : `משתתפת ${person.number}`}">${isShown(person) ? safe(person.name.split(' ')[0]) : person.number}</th>`).join('')}<th scope="col">בחרו</th></tr></thead>
    <tbody>${rows.map(row => {
      const chosen = columns.filter(column => row.id === '__custom' ? [...column.levels.values()].some(track => track.custom) : column.levels.has(row.id)).length;
      return `<tr><th scope="row"><span class="dot" style="--track:${row.color}"></span>${safe(row.name)}</th>${columns.map(column => cell(column, row)).join('')}<td class="map-count">${chosen}</td></tr>`;
    }).join('')}
    <tr class="map-load"><th scope="row">עומס</th>${columns.map(({ person }) => { const load = loadOf(person.data.tracks.map(track => track.level)); return `<td><span class="load ${loadLevel(load)}" title="${loadLabel(load)}"></span></td>`; }).join('')}<td></td></tr>
    </tbody></table></div>`;
}

function renderPeople() {
  renderLoadSummary();
  byId('people').hidden = view !== 'cards';
  byId('track-map').hidden = view !== 'map';
  if (view === 'cards') byId('people').innerHTML = people.map(personCard).join('');
  else renderTrackMap();
}

document.querySelector('.view-switch').addEventListener('click', event => {
  const button = event.target.closest('[data-view]');
  if (!button) return;
  view = button.dataset.view;
  document.querySelectorAll('.view-switch [data-view]').forEach(item => {
    item.classList.toggle('on', item === button);
    item.setAttribute('aria-pressed', String(item === button));
  });
  renderPeople();
});

function renderDetail() {
  const person = people.find(item => item.id === detailId);
  if (!person) { byId('detail').close(); return; }
  const tracks = playable(person);
  detailMix = tracks;
  const shown = isShown(person);
  const load = loadOf(tracks.map(track => track.level));
  const moves = person.data.moves;
  byId('detail-body').innerHTML = `
    <header class="detail-head">
      <div>${shown ? `<h2>${safe(person.name)}</h2><p>${safe(person.school)}</p>` : `<h2>משתתפת ${person.number}</h2><p>השם והמסגרת מוסתרים</p>`}</div>
      <button class="namebtn" type="button" data-name="${person.id}" aria-pressed="${shown}">${shown ? 'הסתרה' : 'שם ומסגרת'}</button>
    </header>
    <div class="detail-grid">
      <div class="detail-player">
        <canvas id="detail-ring" class="ring" width="300" height="300"></canvas>
        <div class="meter"><span class="meter-label">מד עומס</span><span class="meter-bar"><i style="width:${Math.max(4, load * 100)}%;background:hsl(${150 - 150 * load} 85% 55%)"></i></span><b>${loadLabel(load)}</b></div>
        <div class="controls"><button class="btn primary" id="detail-play" type="button">▶ השמעה</button><button class="btn" id="detail-stop" type="button">■ עצירה</button></div>
      </div>
      <div>
        <h3>הרצועות (${stageNames[0]})</h3>
        <div class="detail-tracks">${tracks.map(track => `<div class="dt" style="--track:${track.color}"><span class="dt-name">${safe(track.name)}${track.fixed ? ' <span class="tag">קבועה</span>' : ''}</span><span class="dt-bar"><i style="width:${track.level}%"></i></span><b>${track.level}%</b></div>`).join('')}</div>
        <h3>המהלכים (${stageNames[1]})</h3>
        ${moves.length ? moves.map(move => `<div class="move"><b>${safe(move.name)}</b>${move.event ? '<span class="tag hot">אירוע לא מתוכנן</span>' : ''}
          <div class="move-bars">${(move.event ? [...tracks, { id: 'surprise', name: 'אירוע שלא היה בתוכנית', color: '#ff3b3b', level: 0 }] : tracks).map(track => { const level = move.levels[track.id] ?? 0; const delta = level - track.level; return `<span title="${safe(track.name)}: ${level}%" style="--track:${track.color};--h:${level}%"><i></i>${delta ? `<em>${delta > 0 ? '+' : ''}${delta}</em>` : ''}</span>`; }).join('')}</div></div>`).join('') : '<p class="muted">טרם נוסף מהלך.</p>'}
        <h3>הצעדים לקידום המהלך (${stageNames[2]})</h3>
        ${person.data.steps.length ? `<ol class="card-steps">${person.data.steps.map(item => `<li><span>${safe(item.what || '—')}</span>${item.who ? `<em>עם: ${safe(item.who)}</em>` : ''}</li>`).join('')}</ol>` : '<p class="muted">טרם נכתבו צעדים.</p>'}
      </div>
    </div>`;
  const wasPlaying = detailLooper?.isPlaying();
  detailLooper?.stop();
  detailLooper = createLooper(byId('detail-ring'), () => detailMix, playing => {
    const play = byId('detail-play');
    const stop = byId('detail-stop');
    if (play) play.disabled = playing;
    if (stop) stop.disabled = !playing;
  }, () => {}, { size: 300 });
  byId('detail-play').addEventListener('click', () => { groupLooper.stop(); detailLooper.start().catch(() => {}); });
  byId('detail-stop').addEventListener('click', () => detailLooper.stop());
  if (wasPlaying) detailLooper.start().catch(() => {});
}

function renderAll() {
  const total = people.length;
  byId('total').textContent = total;
  [0, 1, 2].forEach(stage => { byId(`stage-${stage}`).textContent = people.filter(person => person.stage === stage).length; });
  byId('empty').hidden = total !== 0;
  byId('content').hidden = total === 0;
  groupMix = groupTracks();
  const load = loadOf(groupMix.map(track => track.level));
  byId('group-meter').style.width = `${Math.max(4, load * 100)}%`;
  byId('group-meter').style.background = `hsl(${150 - 150 * load} 85% 55%)`;
  byId('group-meter-text').textContent = loadLabel(load);
  groupLooper.draw();
  renderTrackBars();
  renderPeople();
}

function showGate(message = '') {
  generation += 1;
  storeToken('');
  stopAll();
  people = [];
  lastJson = '';
  byId('board').hidden = byId('loading').hidden = true;
  byId('gate').hidden = false;
  byId('code').value = '';
  document.body.classList.remove('presenting');
  setStatus('login-status', message, Boolean(message));
  byId('code').focus();
}

async function refresh({ initial = false } = {}) {
  if (refreshing) return;
  const requested = generation;
  refreshing = true;
  try {
    const response = await fetch(endpoint, { cache: 'no-store', headers: authHeaders(), signal: AbortSignal.timeout(10000) });
    if (requested !== generation) return;
    if (response.status === 401) { showGate(initial ? '' : 'פג תוקף הכניסה. היכנסי שוב.'); return; }
    if (!response.ok) throw new Error('unavailable');
    const text = await response.text();
    if (requested !== generation) return;
    const data = JSON.parse(text);
    lastOk = Date.now();
    byId('board').hidden = false;
    byId('gate').hidden = byId('loading').hidden = true;
    byId('live-dot').classList.remove('off');
    const json = JSON.stringify(data.participants);
    if (json !== lastJson) {
      lastJson = json;
      people = data.participants;
      renderAll();
      if (detailId && byId('detail').open) renderDetail();
    }
  } catch {
    if (requested !== generation) return;
    if (byId('board').hidden) showGate('אין כרגע חיבור לשרת. נסי שוב בעוד רגע.');
    else byId('live-dot').classList.add('off');
  } finally {
    refreshing = false;
  }
}

function tickStatus() {
  if (byId('board').hidden || !lastOk) return;
  const seconds = Math.round((Date.now() - lastOk) / 1000);
  byId('board-status').textContent = seconds < 8 ? 'מתעדכן בזמן אמת' : `עדכון אחרון לפני ${seconds} שניות · מנסה להתחבר`;
}

// ---------- events ----------
byId('login').addEventListener('submit', async event => {
  event.preventDefault();
  const input = byId('code');
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  setStatus('login-status', 'בודקת את הקוד…');
  try {
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: input.value.trim() }), signal: AbortSignal.timeout(15000),
    });
    if (response.status === 401 || response.status === 400) {
      setStatus('login-status', 'הקוד שהוזן אינו נכון.', true);
      input.select();
    } else if (response.status === 429) {
      setStatus('login-status', 'היו יותר מדי ניסיונות. המתיני כמה דקות ונסי שוב.', true);
    } else if (!response.ok) {
      setStatus('login-status', 'הכניסה אינה זמינה כרגע. נסי שוב בעוד רגע.', true);
    } else {
      const data = await response.json().catch(() => ({}));
      if (typeof data.token === 'string') storeToken(data.token);
      generation += 1;
      refreshing = false;
      input.value = '';
      setStatus('login-status', 'טוען את הלוח…');
      await refresh();
    }
  } catch {
    setStatus('login-status', 'לא הצלחנו להתחבר. בדקי את החיבור ונסי שוב.', true);
  } finally {
    button.disabled = false;
  }
});

byId('logout').addEventListener('click', async () => {
  try { await fetch(endpoint, { method: 'DELETE', headers: authHeaders(), signal: AbortSignal.timeout(10000) }); } catch { /* still leave */ }
  showGate();
});

byId('reset').addEventListener('click', async () => {
  if (!confirm('למחוק את כל נתוני המשתתפות מהלוח? אי אפשר לבטל את הפעולה.')) return;
  try {
    const response = await fetch(`${endpoint}?scope=workshop`, { method: 'DELETE', headers: authHeaders(), signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('failed');
    revealed.clear();
    lastJson = '';
    await refresh();
  } catch {
    alert('הניקוי לא הצליח. נסי שוב.');
  }
});

byId('names').addEventListener('click', () => {
  showAllNames = !showAllNames;
  if (!showAllNames) revealed.clear();
  byId('names').setAttribute('aria-pressed', String(showAllNames));
  byId('names').textContent = showAllNames ? '🙈 הסתרת שמות' : '👁 כל השמות';
  renderPeople();
  if (byId('detail').open) renderDetail();
});

byId('present').addEventListener('click', () => {
  const active = !document.body.classList.contains('presenting');
  document.body.classList.toggle('presenting', active);
  byId('present').textContent = active ? 'יציאה ממצב הקרנה' : 'מצב הקרנה';
  if (active) {
    showAllNames = false;
    revealed.clear();
    byId('names').setAttribute('aria-pressed', 'false');
    byId('names').textContent = '👁 כל השמות';
    renderPeople();
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {});
  }
});

byId('sort').addEventListener('change', renderTrackBars);

// Discussion questions: full-screen, one can be highlighted.
byId('q-list').innerHTML = reflectionQuestions.map(question => `<li tabindex="0">${safe(question)}</li>`).join('');
function focusQuestion(item) {
  const list = byId('q-list');
  const already = item.classList.contains('on');
  list.querySelectorAll('li').forEach(li => li.classList.remove('on'));
  list.classList.toggle('focus', !already);
  if (!already) item.classList.add('on');
}
byId('q-list').addEventListener('click', event => { const item = event.target.closest('li'); if (item) focusQuestion(item); });
byId('q-list').addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); focusQuestion(event.target.closest('li')); } });
byId('show-questions').addEventListener('click', () => {
  byId('questions-overlay').hidden = false;
  byId('questions-close').focus();
});
byId('questions-close').addEventListener('click', () => { byId('questions-overlay').hidden = true; byId('show-questions').focus(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !byId('questions-overlay').hidden) byId('questions-overlay').hidden = true; });
byId('group-play').addEventListener('click', () => { detailLooper?.stop(); groupLooper.start().catch(() => alert('לא ניתן להפעיל שמע. בדקי שהשמע במכשיר פועל.')); });
byId('group-stop').addEventListener('click', () => groupLooper.stop());

function toggleName(id) {
  if (showAllNames) {
    showAllNames = false;
    byId('names').setAttribute('aria-pressed', 'false');
    byId('names').textContent = '👁 כל השמות';
    people.forEach(person => revealed.add(person.id));
    revealed.delete(id);
  } else if (revealed.has(id)) revealed.delete(id);
  else revealed.add(id);
  renderPeople();
  if (byId('detail').open) renderDetail();
}

function openDetail(id) {
  detailId = id;
  renderDetail();
  if (!byId('detail').open) byId('detail').showModal();
}

document.addEventListener('click', event => {
  const nameButton = event.target.closest('[data-name]');
  if (nameButton) { event.stopPropagation(); toggleName(nameButton.dataset.name); return; }
  const card = event.target.closest('.person');
  if (card) openDetail(card.dataset.id);
});
byId('people').addEventListener('keydown', event => {
  const card = event.target.closest('.person');
  if (card && (event.key === 'Enter' || event.key === ' ') && !event.target.closest('[data-name]')) { event.preventDefault(); openDetail(card.dataset.id); }
});
byId('detail-close').addEventListener('click', () => byId('detail').close());
byId('detail').addEventListener('close', () => { detailLooper?.stop(); detailId = null; });
byId('detail').addEventListener('click', event => { if (event.target === byId('detail')) byId('detail').close(); });

window.setInterval(() => { if (!document.hidden && !byId('board').hidden) void refresh(); }, pollMs);
window.setInterval(tickStatus, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !byId('board').hidden) void refresh(); });

if (storedToken()) {
  byId('loading').hidden = false;
} else {
  byId('gate').hidden = false;
}
void refresh({ initial: true });
