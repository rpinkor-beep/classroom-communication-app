import { tracks as catalog, endpoint } from './catalog.mjs';

const byId = id => document.getElementById(id);
const inventory = [...catalog, { id: 'custom', name: 'רצועות אישיות (במצטבר)' }];
const clock = new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit' });
let summary;
let refreshing = false;
let generation = 0;

function setStatus(id, text, error = false) {
  const node = byId(id);
  node.textContent = text;
  node.classList.toggle('error', error);
}

function changePresentation(active) {
  document.body.classList.toggle('presenting', active);
  byId('present').setAttribute('aria-pressed', String(active));
  byId('present').textContent = active ? 'יציאה ממצב הקרנה' : 'מצב הקרנה';
}

function showGate(message = '') {
  generation += 1;
  summary = undefined;
  byId('total').textContent = '0';
  byId('report-rows').replaceChildren();
  byId('loading').hidden = byId('report').hidden = true;
  byId('gate').hidden = false;
  byId('code').value = '';
  changePresentation(false);
  setStatus('login-status', message, Boolean(message));
  if (message) byId('code').focus();
}

function meter(value, text, volume = false) {
  const bar = document.createElement('div');
  bar.className = 'bar';
  bar.style.setProperty('--level', `${value}%`);
  if (volume) bar.style.setProperty('--bar-color', '#548abb');
  const fill = document.createElement('i');
  fill.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  label.textContent = text;
  bar.append(fill, label);
  return bar;
}

function renderReport() {
  if (!summary) return;
  const { total, tracks } = summary;
  byId('total').textContent = total;
  byId('empty').hidden = total !== 0;
  byId('report-table').hidden = total === 0;
  if (!total) { byId('report-rows').replaceChildren(); return; }

  const stats = new Map(tracks.map(track => [track.id, track]));
  const ordering = byId('sort').value;
  const items = inventory.map(track => ({ ...track, ...stats.get(track.id) }));
  if (ordering === 'selection') items.sort((first, second) => second.selected - first.selected || (second.average ?? -1) - (first.average ?? -1));
  if (ordering === 'volume') items.sort((first, second) => (second.average ?? -1) - (first.average ?? -1) || second.selected - first.selected);

  byId('report-rows').replaceChildren(...items.map(track => {
    const row = document.createElement('tr');
    const label = row.insertCell();
    label.textContent = track.name;
    if (track.initial !== undefined) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = 'קבועה';
      label.append(tag);
    }
    const percent = Math.round(100 * track.selected / total);
    row.insertCell().append(meter(percent, `${percent}%`));
    row.cells[1].title = `${track.selected} מתוך ${total}`;
    const volume = row.insertCell();
    if (track.average == null) {
      volume.textContent = '—';
      volume.className = 'zero';
      volume.setAttribute('aria-label', 'לא נבחרה');
    } else {
      volume.append(meter(track.average, `${track.average}%`, true));
    }
    return row;
  }));
}

async function refresh({ initial = false, manual = false } = {}) {
  if (refreshing) return;
  const requestedGeneration = generation;
  refreshing = true;
  byId('refresh').disabled = true;
  try {
    const response = await fetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (requestedGeneration !== generation) return;
    if (response.status === 401) {
      showGate(initial ? '' : 'פג תוקף הכניסה. היכנסי שוב כדי לצפות בתוצאות.');
      return;
    }
    if (!response.ok) throw new Error('Results unavailable');
    const data = await response.json();
    if (requestedGeneration !== generation) return;
    const wasHidden = byId('report').hidden;
    const changed = !summary || JSON.stringify(summary) !== JSON.stringify(data);
    summary = data;
    byId('report').hidden = false;
    byId('loading').hidden = byId('gate').hidden = true;
    if (changed) renderReport();
    if (changed || manual || byId('report-status').classList.contains('error')) {
      setStatus('report-status', `עודכן ב־${clock.format(new Date())} · התוצאות מתעדכנות אוטומטית`);
    }
    if (wasHidden && !initial) byId('sort').focus();
  } catch {
    if (requestedGeneration !== generation) return;
    if (byId('report').hidden) showGate('אין כרגע חיבור לתוצאות. נסי להתחבר שוב.');
    else setStatus('report-status', 'הרענון לא הצליח. מוצג העדכון האחרון שהתקבל.', true);
  } finally {
    refreshing = false;
    byId('refresh').disabled = false;
  }
}

byId('login').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const input = byId('code');
  const button = form.querySelector('button');
  button.disabled = true;
  setStatus('login-status', 'בודק את קוד הכניסה…');
  try {
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: input.value }), signal: AbortSignal.timeout(10000),
    });
    if (response.status === 401 || response.status === 400) {
      setStatus('login-status', 'הקוד שהוזן אינו נכון.', true);
      input.select();
      input.focus();
    } else if (response.status === 429) {
      setStatus('login-status', 'היו יותר מדי ניסיונות כניסה. המתיני כמה דקות ונסי שוב.', true);
    } else if (!response.ok) {
      setStatus('login-status', 'הכניסה אינה זמינה כרגע. נסי שוב בעוד רגע.', true);
    } else {
      input.value = '';
      setStatus('login-status', 'טוען את התוצאות…');
      await refresh({ manual: true });
    }
  } catch {
    setStatus('login-status', 'לא הצלחנו להתחבר. בדקי את החיבור ונסי שוב.', true);
  } finally {
    button.disabled = false;
  }
});

byId('logout').addEventListener('click', async () => {
  const button = byId('logout');
  button.disabled = true;
  try {
    const response = await fetch(endpoint, { method: 'DELETE', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Logout failed');
    showGate();
    byId('code').focus();
  } catch {
    setStatus('report-status', 'לא ניתן לסיים את הכניסה כרגע. נסי שוב.', true);
  } finally {
    button.disabled = false;
  }
});
byId('sort').addEventListener('change', renderReport);
byId('refresh').addEventListener('click', () => refresh({ manual: true }));
byId('present').addEventListener('click', () => changePresentation(!document.body.classList.contains('presenting')));
window.addEventListener('keydown', event => { if (event.key === 'Escape') changePresentation(false); });
window.setInterval(() => { if (!document.hidden && !byId('report').hidden) void refresh(); }, 8000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !byId('report').hidden) void refresh(); });
void refresh({ initial: true });
