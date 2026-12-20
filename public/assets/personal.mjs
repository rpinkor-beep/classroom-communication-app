import { tracks as catalog, reflectionQuestions, maxCustom, maxMoves, maxSteps, endpoint, loadOf, loadLabel, loadLevel } from './catalog.mjs';
import { createLooper, fixedVoices, optionalVoices } from './audio.mjs';

const byId = id => document.getElementById(id);
const safe = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const customColors = ['#e8e1ff', '#b9f3ff', '#ffe1b9', '#d6ffb9', '#ffc9e0'];
const storageKey = 'looper-schools-v1';

const baseline = catalog.filter(track => track.initial !== undefined).map((track, index) => ({
  id: track.id, name: track.name, fixed: true, level: track.initial, voice: fixedVoices[index], color: track.color,
}));
const choices = catalog.filter(track => track.initial === undefined);
const referenceMix = { name: 'המנגינה כרגע' };
const draftMix = { name: 'כיוונון ראשוני', levels: new Map(), seasonal: new Set() };
const moves = [referenceMix];
const surprise = { id: 'surprise', name: 'אירוע שלא היה בתוכנית', color: '#ff3b3b', voice: 'event' };
let steps = [{ what: '', who: '' }, { what: '', who: '' }, { what: '', who: '' }];
let activeMove = draftMix;
let step = 0;
let customIndex = 0;
let participant = { id: '', name: '', school: '' };
let visibleLeds = [];
let manuallyStopped = false;

const ringNotes = [
  'הרצועות הקבועות כבר בתמהיל. כל רצועה שתוסיפי מצטרפת למנגינה עם צליל משלה.',
  'עוצמה נמוכה משאירה את הרצועה ברקע; ב־0 הרצועה כבויה. הקשיבי מתי המנגינה מאוזנת ומתי עמוסה.',
  'המנגינה מכוונת. עכשיו כתבי את הצעדים ואת השותפים שיעזרו לך לקדם את המהלך.',
];

// ---------- persistence ----------
function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({
      participant, step, customIndex,
      tracks: baseline.map(({ id, name, level, custom, voice, variant, color }) => ({ id, name, level, custom, voice, variant, color })),
      moves: moves.slice(1).map(move => ({ name: move.name, levels: [...move.levels], seasonal: [...move.seasonal] })),
      activeMove: moves.indexOf(activeMove),
      steps,
    }));
  } catch { /* private mode: the page still works without saving */ }
}

function restore() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey) || 'null'); } catch { saved = null; }
  if (!saved || typeof saved !== 'object') return;
  if (saved.participant?.id) participant = { id: String(saved.participant.id), name: String(saved.participant.name || ''), school: String(saved.participant.school || '') };
  customIndex = Number(saved.customIndex) || 0;
  if (Array.isArray(saved.tracks)) {
    saved.tracks.forEach(track => {
      const fixed = baseline.find(item => item.fixed && item.id === track.id);
      if (fixed) { fixed.level = Math.max(10, Number(track.level) || fixed.level); return; }
      const fromBank = choices.find(item => item.id === track.id);
      if ((fromBank || track.custom) && !baseline.some(item => item.id === track.id)) {
        baseline.push({
          id: track.id, name: fromBank ? fromBank.name : String(track.name), custom: Boolean(track.custom),
          level: Number(track.level) || 0, voice: track.voice, variant: Number(track.variant) || 0, color: fromBank ? fromBank.color : track.color,
        });
      }
    });
  }
  if (Array.isArray(saved.moves)) {
    saved.moves.slice(0, maxMoves).forEach(move => moves.push({ name: String(move.name), levels: new Map(move.levels), seasonal: new Set(move.seasonal) }));
  }
  if (Number.isInteger(saved.activeMove) && saved.activeMove > 0 && moves[saved.activeMove]) activeMove = moves[saved.activeMove];
  if (Array.isArray(saved.steps) && saved.steps.length) steps = saved.steps.slice(0, maxSteps).map(item => ({ what: String(item.what || ''), who: String(item.who || '') }));
  if ([0, 1, 2].includes(saved.step)) step = saved.step;
  // Sounds are assigned again in order, so a page saved by an older version still plays.
  baseline.filter(track => !track.fixed).forEach((track, slot) => {
    track.voice = optionalVoices[slot % optionalVoices.length];
    track.variant = Math.floor(slot / optionalVoices.length);
  });
}

// ---------- live sync with the facilitator board ----------
let syncTimer;
let syncing = false;
let syncAgain = false;
let lastSent = '';

function setSync(state) {
  const chip = byId('sync-chip');
  chip.className = `chip sync-chip ${state}`;
  chip.textContent = { ok: 'מסונכרן ✓', busy: 'שולח…', error: 'אין חיבור · מנסה שוב' }[state] ?? 'לא מחובר';
}

function payload() {
  return JSON.stringify({
    id: participant.id, name: participant.name, school: participant.school, stage: step,
    tracks: baseline.map(track => track.custom ? { id: track.id, name: track.name, level: track.level } : { id: track.id, level: track.level }),
    moves: moves.slice(1).map(move => ({
      name: move.name,
      levels: Object.fromEntries(mixTracks(move).map(track => [track.id, track.level])),
      event: move.levels.has(surprise.id),
    })),
    steps: steps.filter(item => item.what.trim() || item.who.trim()).map(item => ({ what: item.what.trim(), who: item.who.trim() })),
  });
}

function queueSync(delay = 900) {
  save();
  if (!participant.id || !participant.name) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, delay);
}

async function sync() {
  if (syncing) { syncAgain = true; return; }
  const body = payload();
  if (body === lastSent) { setSync('ok'); return; }
  syncing = true;
  setSync('busy');
  try {
    const response = await fetch(endpoint, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error('rejected');
    lastSent = body;
    setSync('ok');
  } catch {
    setSync('error');
    clearTimeout(syncTimer);
    syncTimer = setTimeout(sync, 5000);
  } finally {
    syncing = false;
    if (syncAgain) { syncAgain = false; queueSync(200); }
  }
}

// ---------- mixes ----------
function mixTracks(move) {
  if (move === referenceMix) return baseline;
  const inventory = move.levels.has(surprise.id) ? [...baseline, surprise] : baseline;
  return inventory.map(track => ({ ...track, level: move.levels.get(track.id) ?? track.level, seasonal: move.seasonal.has(track.id) }));
}

const currentTracks = () => step === 0 ? baseline : mixTracks(activeMove);
const looper = createLooper(byId('ring'), currentTracks, (playing, count) => {
  byId('loop-num').textContent = String(count).padStart(2, '0');
  byId('play-state').textContent = playing ? 'מנגן' : 'עצור';
  byId('play-state').classList.toggle('live', playing);
  byId('stop').disabled = !playing;
  byId('play').disabled = playing;
}, beats => visibleLeds.forEach(led => led.classList.toggle('hit', beats.has(led.dataset.led))));

function startAudio() {
  looper.start().then(() => { byId('audio-warning').hidden = true; }).catch(() => { byId('audio-warning').hidden = false; });
}

function renderMeter() {
  const load = loadOf(currentTracks().map(track => track.level));
  byId('meter-fill').style.width = `${Math.max(4, load * 100)}%`;
  byId('meter-fill').style.background = `hsl(${150 - 150 * load} 85% 55%)`;
  byId('meter-text').textContent = loadLabel(load);
  byId('meter').dataset.level = loadLevel(load);
}

const optionalCount = () => baseline.filter(track => !track.fixed).length;

function addTrack(entry) {
  // Each new track gets the first free sound: five instruments, then the same ones shifted in pitch and time.
  let slot = 0;
  while (baseline.some(track => !track.fixed && track.voice === optionalVoices[slot % optionalVoices.length] && (track.variant ?? 0) === Math.floor(slot / optionalVoices.length))) slot += 1;
  const voice = optionalVoices[slot % optionalVoices.length];
  const variant = Math.floor(slot / optionalVoices.length);
  const customCount = baseline.filter(track => track.custom).length;
  const color = entry.custom ? customColors[customCount % customColors.length] : entry.color;
  baseline.push({ id: entry.id, name: entry.name, custom: Boolean(entry.custom), level: 60, voice, variant, color });
  byId('ring-note').textContent = `נוספה רצועה: ${entry.name}. הקשיבי איך היא משנה את המנגינה.`;
  render();
  queueSync();
  if (!manuallyStopped) startAudio();
}

function removeTrack(id) {
  const index = baseline.findIndex(track => track.id === id && !track.fixed);
  if (index === -1) return;
  baseline.splice(index, 1);
  [draftMix, ...moves.slice(1)].forEach(move => { move.levels.delete(id); move.seasonal.delete(id); });
  render();
  queueSync();
}

function renderBank() {
  const count = optionalCount();
  const customLimit = baseline.filter(track => track.custom).length >= maxCustom;
  byId('bank').innerHTML = choices.map(entry => {
    const chosen = baseline.find(track => track.id === entry.id);
    return `<button class="chipbtn${chosen ? ' on' : ''}" data-track="${entry.id}" type="button" aria-pressed="${Boolean(chosen)}" style="--track:${entry.color}">${safe(entry.name)}</button>`;
  }).join('');
  byId('track-count').textContent = `נבחרו ${count} רצועות נלוות · ועוד שלוש קבועות`;
  byId('track-count').classList.remove('error');
  byId('custom-name').disabled = customLimit;
  byId('custom-form').querySelector('button').disabled = customLimit;
}

function renderTrackRows() {
  const mode = step;
  if (mode === 2) { visibleLeds = []; return; }
  const host = byId(mode === 0 ? 'baseline-tracks' : 'mix-tracks');
  host.replaceChildren();
  currentTracks().forEach(track => {
    const row = document.createElement('div');
    const isEvent = track.id === surprise.id;
    row.className = `track${track.fixed ? ' fixed' : ''}${track.level === 0 ? ' muted' : ''}`;
    row.style.setProperty('--track', track.color);
    const tag = track.fixed ? 'קבועה' : isEvent ? 'אירוע' : '';
    row.innerHTML = `<div class="track-heading"><span class="led" data-led="${track.id}"></span>
      <span class="track-name">${safe(track.name)}</span>${tag ? `<span class="tag">${tag}</span>` : ''}
      <span class="track-value">${track.level ? `${track.level}%` : 'כבויה'}</span></div>
      <input class="slider" type="range" min="${track.fixed ? 10 : 0}" max="100" step="5" value="${track.level}" aria-label="עוצמת ${safe(track.name)}" ${(mode === 1 && activeMove === referenceMix) ? 'disabled' : ''}>`;
    const options = document.createElement('div');
    options.className = 'track-options';

    if (mode === 1 && activeMove !== referenceMix && !isEvent) {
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
        queueSync();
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
          byId('ring-note').textContent = ringNotes[1];
          byId('ring-note').classList.remove('peach');
          render();
          queueSync();
          byId('event').focus();
        } else {
          removeTrack(track.id);
          (byId('bank').querySelector(`[data-track="${track.id}"]`) ?? byId('custom-name')).focus({ preventScroll: true });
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
      if (mode === 0) track.level = level;
      else activeMove.levels.set(track.id, level);
      row.querySelector('.track-value').textContent = level ? `${level}%` : 'כבויה';
      row.classList.toggle('muted', level === 0);
      updateFill();
      renderMeter();
      looper.draw();
      if (mode === 1) renderStatement();
      queueSync(1200);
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
      save();
      byId('moves').querySelector('.on')?.focus({ preventScroll: true });
    });
    return button;
  }));
  byId('move-name').disabled = count >= maxMoves;
  byId('move-form').querySelector('button').disabled = count >= maxMoves;
  byId('event').disabled = activeMove === referenceMix || activeMove.levels.has(surprise.id);
}

function statement(tracks) {
  const live = tracks.filter(track => track.level > 0).sort((first, second) => second.level - first.level);
  if (!live.length) return 'כל הרצועות כבויות.';
  const names = live.slice(0, 2).map(track => `<strong>${safe(track.name)}</strong>`).join(' ו־');
  const quietest = live.length > 2 ? `, ובעוצמה הנמוכה ביותר: <strong>${safe(live.at(-1).name)}</strong>` : '';
  const load = loadOf(tracks.map(track => track.level));
  const verdict = { lo: ' התמהיל מאוזן.', mid: ' התמהיל מלא, אבל עוד נשמע.', hi: ' התמהיל עמוס. איזו רצועה אפשר להנמיך?', max: ' אי אפשר לשמוע אף רצועה. מה אפשר להנמיך או להשהות?' }[loadLevel(load)];
  return `הרצועות הבולטות בתמהיל: ${names}${quietest}.${verdict}`;
}

function renderStatement() {
  byId('mix-statement').innerHTML = `<strong>המנגינה שלך במילים:</strong> ${statement(currentTracks())}`;
}

function comparison(mixes) {
  const levels = mixes.map(move => new Map(mixTracks(move).map(track => [track.id, track.level])));
  const inventory = levels.some(map => map.has(surprise.id)) ? [...baseline, surprise] : baseline;
  return `<div class="table-wrap"><table><thead><tr><th scope="col">רצועה</th>${mixes.map(move => `<th scope="col">${safe(move.name)}</th>`).join('')}</tr></thead><tbody>${inventory.map(track =>
    `<tr><td><span class="dot" style="--track:${track.color}"></span>${safe(track.name)}</td>${levels.map(map => {
      const value = map.get(track.id) ?? 0;
      return `<td><div class="bar" style="--level:${value}%;--bar-color:${track.color}"><i></i><span>${value}</span></div></td>`;
    }).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function renderComparison() {
  byId('comparison').innerHTML = moves.length > 1
    ? `<div class="note sage"><strong>אותן רצועות, מהלך אחר.</strong> השווי בין המנגינה המקורית למהלכים שלך.</div>${comparison(moves)}`
    : '<div class="note">הוסיפי מהלך כדי להשוות את הכיוונון שלו למנגינה המקורית.</div>';
}

function renderSteps() {
  const host = byId('steps');
  host.replaceChildren(...steps.map((item, index) => {
    const row = document.createElement('li');
    row.className = 'step-row';
    row.innerHTML = `<span class="step-num">${index + 1}</span>
      <div class="step-fields">
        <input class="field" maxlength="300" placeholder="הצעד" aria-label="צעד ${index + 1}">
        <input class="field who-field" maxlength="120" placeholder="עם מי? שותפים לביצוע" aria-label="שותפים לצעד ${index + 1}">
      </div>
      <button class="iconbtn" type="button" aria-label="מחיקת צעד ${index + 1}">✕</button>`;
    const [what, who] = row.querySelectorAll('input');
    what.value = item.what;
    who.value = item.who;
    what.addEventListener('input', () => { item.what = what.value; queueSync(1500); if (!byId('result').hidden) renderCard(); });
    who.addEventListener('input', () => { item.who = who.value; queueSync(1500); if (!byId('result').hidden) renderCard(); });
    row.querySelector('.iconbtn').addEventListener('click', () => {
      steps.splice(index, 1);
      if (!steps.length) steps.push({ what: '', who: '' });
      renderSteps();
      queueSync();
    });
    return row;
  }));
  byId('add-step').disabled = steps.length >= maxSteps;
}

function renderCard() {
  const filled = steps.filter(item => item.what.trim() || item.who.trim());
  byId('personal-card').innerHTML = `<div class="personal-top"><img class="card-logo" src="/assets/matya-logo.png" alt="מתי״א יבנה"><small>הלופר שלי · כרטיס אישי</small>
    <h2>המנגינה שלי</h2><p>${safe(participant.name)}${participant.school ? ` · ${safe(participant.school)}` : ''}</p></div>
    <div class="personal-body"><h3>המהלך שאני מקדמת</h3><p>${moves.length > 1 ? moves.slice(1).map(move => safe(move.name)).join(' · ') : 'טרם נוסף מהלך.'}</p>
    <h3>המנגינה שלי במילים</h3><p>${statement(mixTracks(activeMove))}</p>
    <h3>הרצועות שלי והכיוונון שלי</h3>${comparison(moves.length > 1 || activeMove === referenceMix ? moves : [referenceMix, activeMove])}
    <h3>הצעדים לקידום המהלך</h3>${filled.length
      ? `<ol class="card-steps">${filled.map(item => `<li><span>${safe(item.what || '—')}</span>${item.who ? `<em>עם: ${safe(item.who)}</em>` : ''}</li>`).join('')}</ol>`
      : '<p>טרם נכתבו צעדים.</p>'}</div>`;
}

function render() {
  renderTrackRows();
  if (step === 0) renderBank();
  if (step === 1) { renderMoves(); renderStatement(); renderComparison(); }
  if (step === 2) renderSteps();
  if (!byId('result').hidden) renderCard();
  renderMeter();
  looper.draw();
}

function showStep(target, { scroll = true } = {}) {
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
  queueSync(100);
  if (scroll) {
    byId('stepbar').querySelector('.on').focus({ preventScroll: true });
    byId('stepbar').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
}

function navigate(target) {
  if (step === target || target < 0 || target > 2) return;
  if (step === 0 && target > 0 && optionalCount() === 0) {
    byId('track-count').textContent = 'בחרי לפחות רצועה נלווית אחת לפני המעבר לשלב הבא.';
    byId('track-count').classList.add('error');
    byId('track-count').scrollIntoView({ block: 'center', behavior: 'smooth' });
    return;
  }
  showStep(target);
}

// ---------- intro (name + school) ----------
function showWho() {
  byId('who-name').textContent = participant.name;
  byId('who-school').textContent = participant.school;
}

function openIntro() {
  byId('intro-name').value = participant.name;
  byId('intro-school').value = participant.school;
  byId('intro').hidden = false;
  document.body.classList.add('locked');
  setTimeout(() => byId(participant.name ? 'intro-school' : 'intro-name').focus(), 50);
}

byId('intro-form').addEventListener('submit', event => {
  event.preventDefault();
  const name = byId('intro-name').value.trim();
  const school = byId('intro-school').value.trim();
  if (!name || !school) {
    byId('intro-error').textContent = !name ? 'כתבי את שמך.' : 'כתבי את שם בית הספר.';
    byId(!name ? 'intro-name' : 'intro-school').focus();
    return;
  }
  byId('intro-error').textContent = '';
  participant.name = name;
  participant.school = school;
  participant.id ||= crypto.randomUUID();
  byId('intro').hidden = true;
  document.body.classList.remove('locked');
  showWho();
  queueSync(50);
  manuallyStopped = false;
  startAudio();
});
byId('edit-who').addEventListener('click', openIntro);

// ---------- events ----------
byId('stepbar').addEventListener('click', event => {
  const button = event.target.closest('button[data-step]');
  if (button) navigate(Number(button.dataset.step));
});
byId('next').addEventListener('click', () => navigate(step + 1));
byId('back').addEventListener('click', () => navigate(step - 1));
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
  if (!name || moves.length > maxMoves) return;
  if (moves.some(move => move.name === name)) {
    input.setCustomValidity('כבר קיים מהלך בשם הזה.');
    input.reportValidity();
    return;
  }
  activeMove = { name, levels: new Map(mixTracks(activeMove).filter(track => track.id !== surprise.id).map(track => [track.id, track.level])), seasonal: new Set(activeMove.seasonal ?? []) };
  moves.push(activeMove);
  input.value = '';
  byId('ring-note').textContent = `המהלך ״${name}״ נוסף. עכשיו כווני אליו את הרצועות.`;
  byId('ring-note').classList.remove('peach');
  render();
  queueSync();
});
byId('move-name').addEventListener('input', event => event.target.setCustomValidity(''));
byId('event').addEventListener('click', () => {
  if (activeMove === referenceMix || activeMove.levels.has(surprise.id)) return;
  activeMove.levels.set(surprise.id, 100);
  byId('ring-note').classList.add('peach');
  byId('ring-note').textContent = 'אירוע נכנס בעוצמה של 100%. הרצועות האחרות לא השתנו. מה כדאי להנמיך עכשיו?';
  render();
  queueSync();
  startAudio();
});
byId('add-step').addEventListener('click', () => {
  if (steps.length >= maxSteps) return;
  steps.push({ what: '', who: '' });
  renderSteps();
  byId('steps').lastElementChild?.querySelector('input')?.focus();
});
byId('play').addEventListener('click', () => { manuallyStopped = false; startAudio(); });
byId('stop').addEventListener('click', () => { manuallyStopped = true; looper.stop(); });
byId('questions').innerHTML = reflectionQuestions.map(question => `<li>${safe(question)}</li>`).join('');

let imageLibrary;
function loadImageLibrary() {
  imageLibrary ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/assets/vendor/html-to-image.js';
    script.onload = () => window.htmlToImage ? resolve(window.htmlToImage) : reject(new Error('missing'));
    script.onerror = reject;
    document.head.append(script);
  });
  return imageLibrary;
}

byId('save-card').addEventListener('click', async () => {
  const status = byId('save-status');
  status.classList.remove('error');
  status.textContent = 'מכינה תמונה…';
  try {
    const library = await loadImageLibrary();
    const card = byId('personal-card');
    const blob = await library.toBlob(card, { pixelRatio: 2, backgroundColor: '#fffdf8', cacheBust: true });
    const name = `הלופר שלי - ${participant.name || 'כרטיס'}.png`.replace(/[\\/:*?"<>|]/g, '');
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: 'הלופר שלי' }).catch(() => {});
    } else {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    }
    status.textContent = 'הכרטיס נשמר ✓ (בטלפון: ״שמירת תמונה״ בחלון השיתוף).';
  } catch {
    status.classList.add('error');
    status.textContent = 'השמירה כתמונה לא הצליחה. אפשר להשתמש ב״הדפסה / PDF״ או בצילום מסך.';
  }
});
byId('print-card').addEventListener('click', () => { document.body.classList.add('printing-card'); window.print(); });
window.addEventListener('afterprint', () => document.body.classList.remove('printing-card'));

byId('show-card').addEventListener('click', () => {
  renderCard();
  byId('result').hidden = false;
  byId('result').scrollIntoView({ block: 'start', behavior: 'smooth' });
});
window.addEventListener('online', () => queueSync(100));

// ---------- facilitator entry from the looper page ----------
byId('open-facilitator').addEventListener('click', () => {
  byId('facilitator-status').textContent = '';
  byId('facilitator-dialog').showModal();
  byId('facilitator-code').focus();
});
byId('facilitator-close').addEventListener('click', () => byId('facilitator-dialog').close());
byId('facilitator-login').addEventListener('submit', async event => {
  event.preventDefault();
  const input = byId('facilitator-code');
  const status = byId('facilitator-status');
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  status.classList.remove('error');
  status.textContent = 'בודקת…';
  try {
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: input.value.trim() }), signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      status.classList.add('error');
      status.textContent = response.status === 429 ? 'יותר מדי ניסיונות. נסי שוב בעוד כמה דקות.' : 'הקוד אינו נכון.';
      input.select();
      return;
    }
    const data = await response.json().catch(() => ({}));
    try { if (data.token) sessionStorage.setItem('looper-facilitator-token', data.token); } catch { /* cookie still works */ }
    looper.stop();
    location.href = '/facilitator/';
  } catch {
    status.classList.add('error');
    status.textContent = 'אין חיבור. נסי שוב.';
  } finally {
    button.disabled = false;
  }
});

// ---------- start ----------
restore();
showWho();
showStep(step, { scroll: false });
if (participant.id && participant.name && participant.school) {
  byId('intro').hidden = true;
  queueSync(300);
} else {
  openIntro();
}
