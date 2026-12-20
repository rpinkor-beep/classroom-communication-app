import { loadOf } from './catalog.mjs';

// Two bars of sixteenths at 96 BPM, in A minor: Am – F – C – G (one chord per 8 steps).
const steps = 32;
const beat = 60 / 96 / 4;
const duration = steps * beat;
const chords = [
  { root: 110, tones: [220, 261.63, 329.63, 440] },
  { root: 87.31, tones: [174.61, 220, 261.63, 349.23] },
  { root: 130.81, tones: [196, 261.63, 329.63, 392] },
  { root: 98, tones: [196, 246.94, 293.66, 392] },
];
const chordAt = index => chords[Math.floor(index / 8) % 4];

const rhythms = {
  pulse: [0, 8, 14, 16, 24, 30],
  bass: [0, 3, 6, 8, 11, 14, 16, 19, 22, 24, 27, 30],
  pad: [0, 8, 16, 24],
  marimba: [2, 4, 7, 10, 12, 15, 18, 20, 23, 26, 28, 31],
  chimes: [0, 6, 11, 16, 22, 27],
  pluck: [4, 12, 20, 28],
  shaker: [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31],
  flute: [0, 8, 16, 24],
  event: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30],
};
const melody = [3, 2, 1, 2, 3, 1, 2, 0, 3, 2, 1, 3];

export const fixedVoices = ['pulse', 'bass', 'pad'];
export const optionalVoices = ['marimba', 'chimes', 'pluck', 'shaker', 'flute'];
export const voiceNames = {
  pulse: 'תוף', bass: 'בס', pad: 'אקורדים', marimba: 'מרימבה', chimes: 'פעמונים',
  pluck: 'גיטרה', shaker: 'שייקר', flute: 'חליל', event: 'אזעקה',
};

// From the sixth optional track on, voices repeat: each repeat ("variant") is shifted in time and pitch.
const shiftOf = track => ((track.variant ?? 0) * 3) % steps;
const pitchOf = track => [1, 0.5, 1.5, 0.75][(track.variant ?? 0) % 4];

export function hits(track) {
  const shift = shiftOf(track);
  const pattern = (rhythms[track.voice] ?? []).map(index => (index + shift) % steps);
  return track.seasonal ? pattern.filter(index => index < 16) : pattern;
}

function driveCurve(amount) {
  const curve = new Float32Array(1024);
  const k = amount * 40;
  for (let i = 0; i < curve.length; i += 1) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = k ? ((1 + k) * x) / (1 + k * Math.abs(x)) : x;
  }
  return curve;
}

// iPhone: Web Audio is silenced by the ring/silent switch unless the page is a "playback" session.
// A looping silent <audio> element (and audioSession where supported) switches it to playback.
let silentElement;
function unmuteIos() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older browsers */ }
  if (silentElement) { silentElement.play().catch(() => {}); return; }
  const rate = 8000;
  const samples = rate / 2;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (offset, value) => [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + samples, true); text(8, 'WAVE'); text(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
  text(36, 'data'); view.setUint32(40, samples, true); bytes.fill(128, 44);
  silentElement = new Audio(URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })));
  silentElement.loop = true;
  silentElement.setAttribute('playsinline', '');
  silentElement.play().catch(() => {});
}

export function createLooper(canvas, getTracks, onState = () => {}, onPulse = () => {}, { size = 330 } = {}) {
  const drawing = canvas.getContext('2d');
  let audio, bus, drive, reverbSend, noise, timer, frame;
  let startedAt = 0, nextAt = 0, beatIndex = 0, loopNumber = 0;
  let playing = false, starting = false;
  let shownLoad = 0;
  let appliedLoad = 0;

  function activeTracks() {
    return getTracks().filter(track => track.level > 0);
  }

  function draw() {
    if (!drawing) return;
    const center = size / 2;
    const outer = size / 2 - 14;
    const elapsed = playing ? Math.max(0, audio.currentTime - startedAt) : 0;
    const phase = (elapsed % duration) / duration;
    const currentLoop = playing ? Math.floor(elapsed / duration) + 1 : loopNumber;
    if (currentLoop !== loopNumber) { loopNumber = currentLoop; onState(playing, loopNumber); }
    const active = activeTracks();
    const load = loadOf(getTracks().map(track => track.level));
    shownLoad += (load - shownLoad) * 0.12;
    const pulse = new Set();
    drawing.clearRect(0, 0, size, size);

    // Load arc: green (balanced) → amber → red (crowded).
    const hue = 150 - 150 * shownLoad;
    drawing.beginPath();
    drawing.arc(center, center, outer + 8, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.04, shownLoad));
    drawing.strokeStyle = `hsl(${hue} 85% 58%)`;
    drawing.lineWidth = 4;
    drawing.lineCap = 'round';
    drawing.stroke();
    drawing.lineCap = 'butt';

    const inner = size * 0.15;
    active.forEach((track, index) => {
      const radius = active.length === 1 ? (inner + outer) / 2 : inner + (outer - inner) * index / (active.length - 1);
      drawing.beginPath();
      drawing.arc(center, center, radius, 0, Math.PI * 2);
      drawing.strokeStyle = track.color;
      drawing.globalAlpha = 0.18 + track.level * 0.003;
      drawing.lineWidth = 1 + track.level * 0.02;
      drawing.setLineDash(track.seasonal ? [3, 6] : []);
      drawing.stroke();
      drawing.setLineDash([]);
      drawing.globalAlpha = 1;
      hits(track).forEach(hit => {
        const point = hit / steps;
        const distance = Math.abs(point - phase);
        const hot = playing ? Math.max(0, 1 - Math.min(distance, 1 - distance) / 0.035) : 0;
        if (hot > 0.6) pulse.add(track.id);
        const angle = (point - 0.25) * Math.PI * 2;
        const jitter = playing && load > 0.15 ? (Math.sin(elapsed * 23 + hit * 7 + index) * 2.2 * load) : 0;
        const x = center + Math.cos(angle) * (radius + jitter);
        const y = center + Math.sin(angle) * (radius + jitter);
        drawing.beginPath();
        drawing.arc(x, y, 1.6 + track.level * 0.028 + hot * 5, 0, Math.PI * 2);
        drawing.fillStyle = track.color;
        drawing.globalAlpha = 0.35 + track.level * 0.004 + 0.3 * hot;
        if (hot > 0.2) { drawing.shadowColor = track.color; drawing.shadowBlur = 16 * hot; }
        drawing.fill();
        drawing.shadowBlur = 0;
        drawing.globalAlpha = 1;
      });
    });

    if (playing) {
      const angle = (phase - 0.25) * Math.PI * 2;
      const tipX = center + Math.cos(angle) * (outer + 2);
      const tipY = center + Math.sin(angle) * (outer + 2);
      const gradient = drawing.createLinearGradient(center, center, tipX, tipY);
      gradient.addColorStop(0, '#ffffff00');
      gradient.addColorStop(1, '#ffffffb0');
      drawing.beginPath();
      drawing.moveTo(center, center);
      drawing.lineTo(tipX, tipY);
      drawing.strokeStyle = gradient;
      drawing.lineWidth = 2;
      drawing.stroke();
    }

    const hub = size * 0.1;
    drawing.beginPath();
    drawing.arc(center, center, hub, 0, Math.PI * 2);
    drawing.fillStyle = '#121a3a';
    drawing.fill();
    drawing.strokeStyle = '#ffffff30';
    drawing.lineWidth = 1;
    drawing.stroke();
    drawing.textAlign = 'center';
    drawing.textBaseline = 'middle';
    drawing.fillStyle = playing ? '#ffffff' : '#9aa6d6';
    drawing.font = `700 ${Math.round(size * 0.055)}px Rubik, sans-serif`;
    drawing.fillText(String(currentLoop).padStart(2, '0'), center, center - size * 0.014);
    drawing.font = `500 ${Math.round(size * 0.03)}px Rubik, sans-serif`;
    drawing.fillText('לופ', center, center + size * 0.035);
    // Overload message on the rings.
    if (shownLoad > 0.78) {
      const alpha = Math.min(1, (shownLoad - 0.78) / 0.1);
      drawing.globalAlpha = alpha;
      drawing.fillStyle = '#2a0a14d9';
      const boxW = size * 0.78;
      const boxH = size * 0.17;
      drawing.beginPath();
      drawing.roundRect?.(center - boxW / 2, center + size * 0.14, boxW, boxH, 14);
      drawing.fill();
      drawing.fillStyle = '#ffb3ba';
      drawing.font = `800 ${Math.round(size * 0.058)}px Rubik, sans-serif`;
      drawing.fillText('אי אפשר לשמוע 🙉', center, center + size * 0.2);
      drawing.font = `500 ${Math.round(size * 0.036)}px Rubik, sans-serif`;
      drawing.fillStyle = '#ffd9dc';
      drawing.fillText('יותר מדי רצועות בעוצמה גבוהה', center, center + size * 0.265);
      drawing.globalAlpha = 1;
    }
    onPulse(pulse);
  }

  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = canvas.height = Math.round(size * ratio);
    drawing?.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw();
  }

  function animate() {
    draw();
    if (playing) frame = requestAnimationFrame(animate);
  }

  // ---- sound ----
  function out(node, send = 0.25) {
    node.connect(bus);
    if (send > 0) {
      const amount = audio.createGain();
      amount.gain.value = send;
      node.connect(amount).connect(reverbSend);
    }
  }

  function envelope(source, time, { peak, length, attack = 0.005, filter, q = 0.7, send }) {
    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), time + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + length);
    let head = source;
    if (filter) {
      const biquad = audio.createBiquadFilter();
      biquad.type = filter.type;
      biquad.frequency.value = filter.frequency;
      biquad.Q.value = q;
      head.connect(biquad);
      head = biquad;
    }
    head.connect(gain);
    out(gain, send);
    source.start(time);
    source.stop(time + length + 0.05);
  }

  function tone(time, { type = 'sine', frequency, end, detune = 0, vibrato = 0, ...rest }) {
    const oscillator = audio.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.detune.value = detune;
    if (end) oscillator.frequency.exponentialRampToValueAtTime(end, time + rest.length * 0.7);
    if (vibrato) {
      const lfo = audio.createOscillator();
      const depth = audio.createGain();
      lfo.frequency.value = 5.2;
      depth.gain.value = vibrato;
      lfo.connect(depth).connect(oscillator.frequency);
      lfo.start(time);
      lfo.stop(time + rest.length + 0.05);
    }
    envelope(oscillator, time, rest);
  }

  function noiseHit(time, options) {
    const source = audio.createBufferSource();
    source.buffer = noise;
    source.playbackRate.value = 0.8 + Math.random() * 0.4;
    envelope(source, time, options);
  }

  function sound(track, time, index, load) {
    const volume = track.level / 100;
    const chord = chordAt(index);
    const pattern = rhythms[track.voice];
    const position = Math.max(0, pattern.indexOf((index - shiftOf(track) + steps) % steps));
    const pitch = pitchOf(track);
    // Crowded mixes drift out of tune and out of time.
    const drift = () => (Math.random() - 0.5) * load * 70;
    const at = time + (load > 0.1 ? Math.random() * load * 0.02 : 0);
    switch (track.voice) {
      case 'pulse': {
        const ghost = index % 8 !== 0;
        tone(at, { frequency: 150, end: 42, peak: (ghost ? 0.22 : 0.75) * volume, length: 0.32, send: 0 });
        noiseHit(at, { peak: 0.05 * volume, length: 0.03, filter: { type: 'highpass', frequency: 3000 }, send: 0 });
        break;
      }
      case 'bass': {
        const octave = index % 8 === 6 ? 2 : 1;
        tone(at, { type: 'sawtooth', frequency: chord.root * octave, peak: 0.2 * volume, length: 0.22, filter: { type: 'lowpass', frequency: 600 + 500 * load }, q: 4, detune: drift(), send: 0.05 });
        tone(at, { type: 'sine', frequency: chord.root * octave / 2, peak: 0.18 * volume, length: 0.24, send: 0 });
        break;
      }
      case 'pad':
        chord.tones.slice(0, 3).forEach((frequency, n) => {
          [-7, 7].forEach(cents => tone(at, { type: n ? 'sine' : 'triangle', frequency, detune: cents + drift(), peak: 0.035 * volume, length: beat * 8 + 0.35, attack: 0.18, send: 0.5 }));
        });
        break;
      case 'marimba': {
        const frequency = chord.tones[melody[position % melody.length]] * 2 * pitch;
        tone(at, { frequency, peak: 0.2 * volume, length: 0.35, detune: drift(), send: 0.3 });
        tone(at, { frequency: frequency * 4, peak: 0.04 * volume, length: 0.06, send: 0.1 });
        break;
      }
      case 'chimes': {
        const frequency = chord.tones[(position + 2) % 4] * 4 * pitch;
        tone(at, { frequency, peak: 0.08 * volume, length: 1.4, detune: drift(), send: 0.6 });
        tone(at, { frequency: frequency * 2.76, peak: 0.025 * volume, length: 0.7, send: 0.6 });
        break;
      }
      case 'pluck':
        chord.tones.slice(0, 3).forEach((frequency, n) => tone(at + n * 0.012, {
          type: 'sawtooth', frequency: frequency * 2 * pitch, detune: drift(), peak: 0.06 * volume, length: 0.18,
          filter: { type: 'lowpass', frequency: 2400 }, q: 2, send: 0.25,
        }));
        break;
      case 'shaker': {
        const accent = index % 4 === 3 ? 1 : 0.55;
        noiseHit(at, { peak: 0.14 * volume * accent, length: 0.07, attack: 0.008, filter: { type: 'bandpass', frequency: 7000 * pitch }, q: 1.5, send: 0.1 });
        break;
      }
      case 'flute': {
        const frequency = chord.tones[position % 2 ? 2 : 1] * 2 * pitch;
        tone(at, { type: 'triangle', frequency, peak: 0.07 * volume, length: beat * 7, attack: 0.09, vibrato: 4, detune: drift(), send: 0.45 });
        noiseHit(at, { peak: 0.012 * volume, length: 0.12, filter: { type: 'bandpass', frequency: frequency * 2 }, q: 3, send: 0.2 });
        break;
      }
      case 'event':
        [1, 1.06].forEach(ratio => tone(at, { type: 'sawtooth', frequency: (index % 4 ? 466.16 : 554.37) * ratio, peak: 0.12 * volume, length: 0.12, filter: { type: 'lowpass', frequency: 3000 }, send: 0.05 }));
        break;
      default:
    }
  }

  // Extra layer that only appears when the mix is crowded: clashing notes and a noise wash.
  function crowd(time, index, load) {
    if (load < 0.12) return;
    if (index % 4 === 2) {
      const chord = chordAt(index);
      const clash = chord.tones[index % 3] * 2 * 1.0595;
      tone(time, { type: 'square', frequency: clash, peak: 0.045 * load, length: 0.14, filter: { type: 'lowpass', frequency: 2600 }, send: 0 });
    }
    if (index % 2 === 0) noiseHit(time, { peak: 0.04 * load, length: beat * 2, attack: 0.02, filter: { type: 'lowpass', frequency: 900 }, send: 0 });
  }

  function schedule() {
    const now = audio.currentTime;
    if (nextAt < now - 0.1) nextAt = now + 0.03;
    const all = getTracks();
    const active = all.filter(track => track.level > 0);
    const load = loadOf(all.map(track => track.level));
    if (Math.abs(load - appliedLoad) > 0.02) { drive.curve = driveCurve(load); appliedLoad = load; }
    reverbSend.gain.setTargetAtTime(0.35 * (1 - load * 0.7), now, 0.2);
    while (nextAt < now + 0.15) {
      active.forEach(track => { if (hits(track).includes(beatIndex)) sound(track, nextAt, beatIndex, load); });
      crowd(nextAt, beatIndex, load);
      nextAt += beat;
      beatIndex = (beatIndex + 1) % steps;
    }
  }

  function build() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) throw new Error('Web Audio unavailable');
    audio = new Audio({ latencyHint: 'playback' });
    bus = audio.createGain();
    drive = audio.createWaveShaper();
    drive.oversample = '2x';
    drive.curve = driveCurve(0);
    const master = audio.createGain();
    master.gain.value = 2.1;
    const limiter = audio.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 6;
    limiter.ratio.value = 4;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    bus.connect(drive).connect(master).connect(limiter).connect(audio.destination);

    // Small generated room reverb.
    const length = Math.round(audio.sampleRate * 2.2);
    const impulse = audio.createBuffer(2, length, audio.sampleRate);
    for (let channel = 0; channel < 2; channel += 1) {
      const data = impulse.getChannelData(channel);
      for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
    }
    const reverb = audio.createConvolver();
    reverb.buffer = impulse;
    reverbSend = audio.createGain();
    reverbSend.gain.value = 0.35;
    reverbSend.connect(reverb).connect(master);

    noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
  }

  async function start() {
    if (playing || starting) return;
    starting = true;
    try {
      unmuteIos();
      if (!audio) build();
      // iOS: a silent buffer started inside the tap unlocks audio even when resume() is slow.
      const unlock = audio.createBufferSource();
      unlock.buffer = audio.createBuffer(1, 1, 22050);
      unlock.connect(audio.destination);
      unlock.start(0);
      await audio.resume();
      if (audio.state !== 'running') throw new Error('Audio is suspended');
      bus.gain.cancelScheduledValues(audio.currentTime);
      bus.gain.setTargetAtTime(1, audio.currentTime, 0.01);
      startedAt = nextAt = audio.currentTime + 0.08;
      playing = true;
      beatIndex = loopNumber = 0;
      timer = setInterval(schedule, 25);
      onState(true, 0);
      animate();
    } finally {
      starting = false;
    }
  }

  function stop() {
    if (!playing) return;
    playing = false;
    clearInterval(timer);
    cancelAnimationFrame(frame);
    bus.gain.setTargetAtTime(0, audio.currentTime, 0.015);
    onState(false, loopNumber);
    draw();
  }

  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('pagehide', stop);
  return { start, stop, draw, isPlaying: () => playing };
}
