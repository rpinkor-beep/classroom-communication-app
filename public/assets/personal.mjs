import { tracks as catalog, maxOptional, endpoint } from './catalog.mjs';
import { createLooper, optionalVoices } from './audio.mjs';

const byId = id => document.getElementById(id);
const safe = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const fixedColors = ['#4f8066', '#3e9a93', '#6e8fc9'];
const optionalColors = ['#d9895b', '#c77d9a', '#b8923f', '#8c7bc0', '#4f86a8'];
const fixedVoices = ['pulse', 'bass', 'pad'];
const baseline = catalog.filter(track => track.initial !== undefined).map((track, index) => ({
  ...track, fixed: true, level: track.initial, voice: fixedVoices[index], color: fixedColors[index],
}));
const choices = catalog.filter(track => track.initial === undefined);
const referenceMix = { name: 'המנגינה כרגע' };
const draftMix = { name: 'כיוונון ראשוני', levels: new Map(), seasonal: new Set() };
const moves = [referenceMix];
const surprise = { id: 'surprise', name: 'אירוע שלא היה בתוכנית', color: '#c2483e', voice: 'event' };
let activeMove = draftMix;
let step = 0;
let customIndex = 0;
let localId;
let pendingStep = 1;
let submitting = false;
let sentSnapshot = '';
let visibleLeds = [];
let manuallyStopped = false;

const ringNotes = [
  'הרצועות הקבועות כבר בתמהיל. כל רצועה שתוסיפי מצטרפת למנגינה מיד.',
  'עוצמה נמוכה משאירה את הרצועה ברקע; ב־0 הרצועה כבויה.',
  'המנגינה מכוונת. עכשיו בחרי את הצעדים והשותפים שיעזרו לך לקדם את המהלך.',
];

function mixTracks(move) {
  if (move === referenceMix) return baseline;
  const inventory = move.levels.has(surprise.id) ? [...baseline, surprise] : baseline;
  return inventory.map(track => ({
    ...track, level: move.levels.get(track.id) ?? track.level, seasonal: move.seasonal.has(track.id),
  }));
}

const currentTracks = () => step === 0 ? baseline : mixTracks(activeMove);
const looper = createLooper(byId('ring'), currentTracks, (playing, count) => {
  byId('loop-num').textContent = String(count).padStart(2, '0');
  byId('play-state').textContent = playing ? 'מנגן' : 'עצור';
  byId('play-state').classList.toggle('live', playing);
  byId('stop').disabled = !playing;
}, beats => visibleLeds.forEach(led => led.classList.toggle('hit', beats.has(led.dataset.led))));

function startAudio() {
  looper.start().then(() => { byId('audio-warning').hidden = true; }).catch(() => { byId('audio-warning').hidden = false; });
}

function optionalCount() {
  return baseline.filter(track => !track.fixed).length;
}

function resetSyncMessage() {
  byId('sync-status').textContent = sentSnapshot ? 'שינוי ברצועות יישלח במעבר הבא.' : '';
  byId('sync-status').classList.remove('error');
  byId('retry-sync').hidden = byId('continue-local').hidden = true;
}

function addTrack(entry) {
  if (optionalCount() >= maxOptional) return;
  const colorIndex = optionalColors.findIndex(color => !baseline.some(track => track.color === color));
  baseline.push({ ...entry, level: 60, voice: optionalVoices[colorIndex], color: optionalColors[colorIndex] });
  resetSyncMessage();
  render();
  if (!manuallyStopped) startAudio();
}

function removeTrack(id) {
  const index = baseline.findIndex(track => track.id === id && !track.fixed);
  if (index === -1) return;
  baseline.splice(index, 1);
  [draftMix, ...moves.slice(1)].forEach(move => { move.levels.delete(id); move.seasonal.delete(id); });
  resetSyncMessage();
  render();
}

function renderBank() {
  const count = optionalCount();
  const atLimit = count >= maxOptional;
  byId('bank').innerHTML = choices.map(entry => {
    const chosen = baseline.find(track => track.id === entry.id);
    return `<button class="chipbtn${chosen ? ' on' : ''}" data-track="${entry.id}" type="button" aria-pressed="${Boolean(chosen)}"${chosen ? ` style="--track:${chosen.color}"` : atLimit ? ' disabled' : ''}>${safe(entry.name)}</button>`;
  }).join('');
  byId('track-count').textContent = `נבחרו ${count} רצועות נלוות מתוך ${maxOptional} · ועוד שלוש קבועות${atLimit ? ' — כדי להחליף, הסירי רצועה' : ''}`;
  byId('track-count').classList.remove('error');
  byId('custom-name').disabled = atLimit;
  byId('custom-form').querySelector('button').disabled = atLimit;
}

function renderTrackRows() {
  const mode = step;
  if (mode === 2) { visibleLeds = []; return; }
  const host = byId(mode === 0 ? 'baseline-tracks' : 'mix-tracks');
  host.replaceChildren();
  currentTracks().forEach(track => {
    const row = document.createElement('div');
    const isEvent = track === surprise || track.id === surprise.id;
    row.className = `track${track.fixed ? ' fixed' : ''}${track.level === 0 ? ' muted' : ''}`;
    row.style.setProperty('--track', track.color);
    row.innerHTML = `<div class="track-heading"><span class="led" data-led="${track.id}"></span>
      <span class="track-name">${safe(track.name)}</span>${track.fixed || isEvent ? `<span class="tag">${track.fixed ? 'קבועה' : 'אירוע'}</span>` : ''}
      <span class="track-value">${track.level ? `${track.level}%` : 'כבויה'}</span></div>
      <input class="slider" type="range" min="${track.fixed ? 10 : 0}" max="100" step="5" value="${track.level}" aria-label="עוצמת ${safe(track.name)}" ${(mode === 1 && activeMove === referenceMix) ? 'disabled' : ''}>`;
    const options = document.createElement('div');
    options.className = 'track-options';

    if (mode === 1 && activeMove !== referenceMix) {
      const timing = document.createElement('button');
      timing.className = `chipbtn${track.seasonal ? ' on' : ''}`;
      timing.type = 'button';
      timing.textContent = track.seasonal ? 'רק חלק מהשנה' : 'כל השנה';
      timing.setAttribute('aria-pressed', String(Boolean(track.seasonal)));
      timing.addEventListener('click', () => {
        const enabled = !activeMove.seasonal.delete(track.id);
        if (enabled) activeMove.seasonal.add(track.id);
        timing.classList.toggle('on', enabled);
        timing.textContent = enabled ? 'רק חלק מהשנה' : 'כל השנה';
        timing.setAttribute('aria-pressed', String(enabled));
        looper.draw();
      });
      options.append(timing);
    }

    if ((mode === 0 && !track.fixed) || (mode === 1 && isEvent)) {
      const remove = document.createElement('button');
      remove.className = 'btn remove';
      remove.type = 'button';
      remove.textContent = isEvent ? 'האירוע נסגר' : 'הסירי';
      remove.setAttribute('aria-label', `הסירי: ${track.name}`);
      remove.addEventListener('click', () => {
        if (isEvent) {
          activeMove.levels.delete(track.id);
          activeMove.seasonal.delete(track.id);
          byId('ring-note').textContent = ringNotes[1];
          byId('ring-note').classList.remove('peach');
          render();
          byId('event').focus();
        } else {
          removeTrack(track.id);
          const choice = byId('bank').querySelector(`[data-track="${track.id}"]`);
          (choice ?? byId('custom-name')).focus({ preventScroll: true });
        }
      });
      options.append(remove);
    }
    if (options.children.length) row.append(options);

    const slider = row.querySelector('input');
    const updateFill = () => {
      const minimum = Number(slider.min);
      slider.style.setProperty('--fill', `${100 * (Number(slider.value) - minimum) / (100 - minimum)}%`);
    };
    updateFill();
    slider.addEventListener('input', () => {
      const level = Number(slider.value);
      if (mode === 0) { track.level = level; resetSyncMessage(); }
      else activeMove.levels.set(track.id, level);
      row.querySelector('.track-value').textContent = level ? `${level}%` : 'כבויה';
      row.classList.toggle('muted', level === 0);
      updateFill();
      looper.draw();
      if (mode === 1) renderStatement();
    });
    slider.addEventListener('change', () => {
      if (mode === 1) renderComparison();
      if (!byId('result').hidden) renderCard();
    });
    host.append(row);
  });
  visibleLeds = [...host.querySelectorAll('.led')];
}

function renderMoves() {
  const count = moves.length - 1;
  const list = count === 0 ? [referenceMix, draftMix] : moves;
  byId('moves').replaceChildren(...list.map(move => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `chipbtn${move === activeMove ? ' on' : ''}`;
    button.textContent = move.name;
    button.setAttribute('aria-pressed', String(move === activeMove));
    button.addEventListener('click', () => {
      activeMove = move;
      byId('ring-note').textContent = ringNotes[1];
      byId('ring-note').classList.remove('peach');
      render();
      byId('moves').querySelector('.on')?.focus({ preventScroll: true });
    });
    return button;
  }));
  byId('move-name').disabled = count >= 3;
  byId('move-form').querySelector('button').disabled = count >= 3;
  byId('event').disabled = activeMove === referenceMix || activeMove.levels.has(surprise.id);
}

function loudest(tracks) {
  return tracks.filter(track => track.level > 0).sort((first, second) => second.level - first.level);
}

function statement(tracks) {
  const live = loudest(tracks);
  const names = live.slice(0, 2).map(track => `<strong>${safe(track.name)}</strong>`).join(' ו־');
  const quietest = live.length > 2 ? ` ובעוצמה הנמוכה ביותר: <strong>${safe(live.at(-1).name)}</strong>` : '';
  const load = live.reduce((sum, track) => sum + track.level, 0);
  return `הרצועות הבולטות בתמהיל: ${names}${quietest}.${load > 415 ? ' התמהיל עמוס — איזו רצועה אפשר להנמיך?' : ''}`;
}

function renderStatement() {
  byId('mix-statement').innerHTML = `<strong>המנגינה שלך במילים:</strong> ${statement(currentTracks())}`;
}

function comparison(mixes) {
  const levels = mixes.map(move => new Map(mixTracks(move).map(track => [track.id, track.level])));
  const inventory = levels.some(map => map.has(surprise.id)) ? [...baseline, surprise] : baseline;
  return `<div class="table-wrap"><table><thead><tr><th scope="col">רצועה</th>${mixes.map(move => `<th scope="col">${safe(move.name)}</th>`).join('')}</tr></thead><tbody>${inventory.map(track =>
    `<tr><td><span style="color:${track.color}">●</span> ${safe(track.name)}</td>${levels.map(map => {
      const value = map.get(track.id) ?? 0;
      return `<td><div class="bar" style="--level:${value}%;--bar-color:${track.color}"><i></i><span>${value}</span></div></td>`;
    }).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function renderComparison() {
  byId('comparison').innerHTML = moves.length > 1
    ? `<div class="note sage"><strong>אותן רצועות, מהלך אחר.</strong> השווי בין המנגינה המקורית למהלכים שלך.</div>${comparison(moves)}`
    : '<div class="note">הוסיפי מהלך כדי להשוות את הכיוונון שלו למנגינה המקורית.</div>';
}

function renderCard() {
  const name = byId('personal-name').value.trim() || 'רכזת כיתות תקשורת';
  const domain = byId('personal-domain').value.trim();
  const plan = byId('action-plan').value.trim();
  byId('personal-card').innerHTML = `<div class="personal-top"><small>הלופר שלי · כרטיס אישי</small>
    <h2>המנגינה שלי</h2><p>${safe(name)}${domain ? ` · ${safe(domain)}` : ''}</p></div>
    <div class="personal-body"><h3>המהלך שאני מקדמת</h3><p>${moves.length > 1 ? moves.slice(1).map(move => safe(move.name)).join(' · ') : 'טרם נוסף מהלך.'}</p>
    <h3>המנגינה שלי במילים</h3><p>${statement(mixTracks(activeMove))}</p>
    <h3>הרצועות שלי והכיוונון שלי</h3>${comparison(moves.length > 1 || activeMove === referenceMix ? moves : [referenceMix, activeMove])}
    <h3>קידום המהלך</h3><p>${plan ? safe(plan) : 'טרם נכתבו צעדים אופרטיביים ושותפים לביצוע.'}</p></div>`;
}

function render() {
  renderTrackRows();
  if (step === 0) renderBank();
  if (step === 1) { renderMoves(); renderStatement(); renderComparison(); }
  if (!byId('result').hidden) renderCard();
  looper.draw();
}

function showStep(target) {
  step = target;
  [0, 1, 2].forEach(index => { byId(`step-${index}`).hidden = index !== step; });
  byId('stepbar').querySelectorAll('button').forEach((button, index) => {
    button.classList.toggle('on', index === step);
    button.classList.toggle('done', index < step);
    if (index === step) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });
  byId('back').disabled = step === 0;
  byId('next').hidden = step === 2;
  byId('ring-note').textContent = ringNotes[step];
  byId('ring-note').classList.remove('peach');
  render();
  byId('stepbar').querySelector('.on').focus({ preventScroll: true });
  byId('stepbar').scrollIntoView({ block: 'start' });
}

function snapshot() {
  return JSON.stringify({
    levels: Object.fromEntries(baseline.filter(track => !track.custom).map(track => [track.id, track.level])),
    customLevels: baseline.filter(track => track.custom).map(track => track.level),
  });
}

async function sendFirstStep(target) {
  if (submitting) return;
  if (optionalCount() === 0) {
    byId('track-count').textContent = 'בחרי לפחות רצועה נלווית אחת לפני המעבר לשלב הבא.';
    byId('track-count').classList.add('error');
    byId('track-count').scrollIntoView({ block: 'center' });
    return;
  }
  const current = snapshot();
  if (current === sentSnapshot) {
    byId('sync-status').textContent = 'תוצאות שלב 1 נשלחו ללא פרטים מזהים.';
    showStep(target);
    return;
  }
  pendingStep = target;
  submitting = true;
  byId('sync-status').classList.remove('error');
  byId('sync-status').textContent = 'שולחת את תוצאות השלב הראשון…';
  byId('retry-sync').hidden = byId('continue-local').hidden = true;
  ['bank', 'custom-form', 'baseline-tracks'].forEach(id => { byId(id).inert = true; });
  byId('next').disabled = true;
  try {
    localId ??= crypto.randomUUID();
    const response = await fetch(endpoint, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: localId, ...JSON.parse(current) }),
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error('Submission rejected');
    sentSnapshot = current;
    byId('sync-status').textContent = 'תוצאות שלב 1 נשלחו ללא פרטים מזהים.';
    showStep(target);
  } catch {
    byId('sync-status').textContent = 'השליחה לא אושרה. אפשר לנסות שוב או להמשיך בעבודה האישית.';
    byId('sync-status').classList.add('error');
    byId('retry-sync').hidden = byId('continue-local').hidden = false;
    byId('retry-sync').focus();
  } finally {
    ['bank', 'custom-form', 'baseline-tracks'].forEach(id => { byId(id).inert = false; });
    byId('next').disabled = false;
    submitting = false;
  }
}

function navigate(target) {
  if (submitting || step === target) return;
  if (step === 0) void sendFirstStep(target);
  else showStep(target);
}

byId('stepbar').addEventListener('click', event => {
  const button = event.target.closest('button[data-step]');
  if (button) navigate(Number(button.dataset.step));
});
byId('next').addEventListener('click', () => navigate(step + 1));
byId('back').addEventListener('click', () => navigate(step - 1));
byId('retry-sync').addEventListener('click', () => sendFirstStep(pendingStep));
byId('continue-local').addEventListener('click', () => showStep(pendingStep));
byId('bank').addEventListener('click', event => {
  const button = event.target.closest('button[data-track]');
  if (!button) return;
  const id = button.dataset.track;
  if (baseline.some(track => track.id === id)) removeTrack(id);
  else addTrack(choices.find(track => track.id === id));
  byId('bank').querySelector(`[data-track="${id}"]`)?.focus({ preventScroll: true });
});
byId('custom-form').addEventListener('submit', event => {
  event.preventDefault();
  const input = byId('custom-name');
  const name = input.value.trim();
  if (!name) return;
  if (catalog.some(track => track.name === name) || baseline.some(track => track.name === name)) {
    byId('track-count').textContent = 'הרצועה כבר קיימת. בחרי אותה בבנק או כתבי שם אחר.';
    byId('track-count').classList.add('error');
    return;
  }
  addTrack({ id: `custom-${++customIndex}`, name, custom: true });
  input.value = '';
});
byId('move-form').addEventListener('submit', event => {
  event.preventDefault();
  const input = byId('move-name');
  const name = input.value.trim();
  if (!name || moves.length >= 4) return;
  if (moves.some(move => move.name === name)) {
    input.setCustomValidity('כבר קיים מהלך בשם הזה.');
    input.reportValidity();
    return;
  }
  activeMove = { name, levels: new Map(mixTracks(activeMove).map(track => [track.id, track.level])), seasonal: new Set(activeMove.seasonal ?? []) };
  moves.push(activeMove);
  input.value = '';
  byId('ring-note').textContent = `המהלך ״${name}״ נוסף. עכשיו כווני אליו את הרצועות.`;
  byId('ring-note').classList.remove('peach');
  render();
});
byId('move-name').addEventListener('input', event => event.target.setCustomValidity(''));
byId('event').addEventListener('click', () => {
  if (activeMove === referenceMix || activeMove.levels.has(surprise.id)) return;
  activeMove.levels.set(surprise.id, 100);
  byId('ring-note').classList.add('peach');
  byId('ring-note').textContent = 'אירוע נכנס בעוצמה של 100%. הרצועות האחרות לא השתנו. מה כדאי להנמיך עכשיו?';
  render();
  startAudio();
});
byId('play').addEventListener('click', () => { manuallyStopped = false; startAudio(); });
byId('stop').addEventListener('click', () => { manuallyStopped = true; looper.stop(); });
byId('show-card').addEventListener('click', () => {
  renderCard();
  byId('result').hidden = false;
  byId('result').scrollIntoView({ block: 'start' });
});
['personal-name', 'personal-domain', 'action-plan'].forEach(id => byId(id).addEventListener('input', () => {
  if (!byId('result').hidden) renderCard();
}));

render();
