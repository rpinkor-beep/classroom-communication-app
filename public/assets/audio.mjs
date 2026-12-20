const steps = 32;
const beat = 60 / 92 / 4;
const duration = steps * beat;
const rhythms = {
  pulse: [0, 8, 14, 16, 24, 30],
  bass: [0, 3, 6, 8, 11, 14, 16, 19, 22, 24, 27, 30],
  pad: [0, 16],
  lead: [2, 6, 10, 12, 18, 22, 26, 28],
  bells: [2, 5, 10, 13, 18, 21, 26, 29],
  accent: [4, 20],
  hats: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30],
  click: [0, 8, 16, 24],
  event: [0, 4, 8, 12, 16, 20, 24, 28],
};

const pitches = {
  bass: [110, 110, 130.81, 164.81, 130.81, 110, 110, 98, 130.81, 164.81, 196, 164.81],
  lead: [440, 523.25, 587.33, 659.25, 523.25, 440, 392, 440],
  bells: [659.25, 587.33, 523.25, 493.88, 659.25, 587.33, 440, 493.88],
  event: [116.54, 155.56, 233.08, 311.13],
};

export const optionalVoices = ['lead', 'bells', 'accent', 'hats', 'click'];

export function hits(track) {
  return track.seasonal ? rhythms[track.voice].filter(beatIndex => beatIndex < 16) : rhythms[track.voice];
}

export function createLooper(canvas, getTracks, onState, onPulse) {
  const drawing = canvas.getContext('2d');
  let audio;
  let bus;
  let noise;
  let timer;
  let frame;
  let startedAt = 0;
  let nextAt = 0;
  let beatIndex = 0;
  let loopNumber = 0;
  let playing = false;
  let starting = false;

  function draw() {
    if (!drawing) return;
    const center = 165;
    const elapsed = playing ? Math.max(0, audio.currentTime - startedAt) : 0;
    const phase = (elapsed % duration) / duration;
    const currentLoop = playing ? Math.floor(elapsed / duration) + 1 : loopNumber;
    if (currentLoop !== loopNumber) {
      loopNumber = currentLoop;
      onState(playing, loopNumber);
    }
    const active = getTracks().filter(track => track.level > 0);
    const pulse = new Set();
    drawing.clearRect(0, 0, 330, 330);
    active.forEach((track, index) => {
      const radius = active.length === 1 ? 98 : 50 + 98 * index / (active.length - 1);
      drawing.beginPath();
      drawing.arc(center, center, radius, 0, Math.PI * 2);
      drawing.strokeStyle = track.fixed ? '#1e2b3729' : '#1e2b3714';
      drawing.lineWidth = track.fixed ? 1.8 : 1.2;
      drawing.setLineDash(track.seasonal ? [3, 6] : []);
      drawing.stroke();
      drawing.setLineDash([]);
      hits(track).forEach(hit => {
        const point = hit / steps;
        const distance = Math.abs(point - phase);
        const hot = playing ? Math.max(0, 1 - Math.min(distance, 1 - distance) / .035) : 0;
        if (hot > .65) pulse.add(track.id);
        const angle = (point - .25) * Math.PI * 2;
        drawing.beginPath();
        drawing.arc(center + Math.cos(angle) * radius, center + Math.sin(angle) * radius, 1.8 + track.level * .022 + hot * 4, 0, Math.PI * 2);
        drawing.globalAlpha = .25 + track.level * .0035 + .4 * hot;
        drawing.fillStyle = track.color;
        drawing.fill();
        drawing.globalAlpha = 1;
      });
    });
    if (playing) {
      const angle = (phase - .25) * Math.PI * 2;
      const tipX = center + Math.cos(angle) * 160;
      const tipY = center + Math.sin(angle) * 160;
      const gradient = drawing.createLinearGradient(center, center, tipX, tipY);
      gradient.addColorStop(0, '#277a7300');
      gradient.addColorStop(1, '#277a73a0');
      drawing.beginPath();
      drawing.moveTo(center, center);
      drawing.lineTo(tipX, tipY);
      drawing.strokeStyle = gradient;
      drawing.lineWidth = 2;
      drawing.stroke();
    }
    drawing.beginPath();
    drawing.arc(center, center, 29, 0, Math.PI * 2);
    drawing.fillStyle = '#fff';
    drawing.fill();
    drawing.strokeStyle = '#1e2b3724';
    drawing.lineWidth = 1;
    drawing.stroke();
    drawing.textAlign = 'center';
    drawing.textBaseline = 'middle';
    drawing.fillStyle = playing ? '#1e2b37' : '#667380';
    drawing.font = '700 17px Rubik, sans-serif';
    drawing.fillText(String(currentLoop).padStart(2, '0'), center, center - 5);
    drawing.font = '500 9px Rubik, sans-serif';
    drawing.fillText('לופ', center, center + 11);
    onPulse(pulse);
  }

  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = canvas.height = Math.round(330 * ratio);
    drawing?.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw();
  }

  function animate() {
    draw();
    if (playing) frame = requestAnimationFrame(animate);
  }

  function tone(time, { type = 'sine', frequency = 220, end, peak, length, cutoff, attack = .006 }) {
    const oscillator = audio.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    if (end) oscillator.frequency.exponentialRampToValueAtTime(end, time + length * .8);
    envelop(oscillator, time, peak, length, cutoff, attack);
  }

  function envelop(source, time, peak, length, cutoff, attack) {
    const gain = audio.createGain();
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(.0002, peak), time + attack);
    gain.gain.exponentialRampToValueAtTime(.0001, time + length);
    if (cutoff) {
      const filter = audio.createBiquadFilter();
      filter.type = cutoff > 5000 ? 'highpass' : 'lowpass';
      filter.frequency.value = cutoff;
      source.connect(filter).connect(gain);
    } else {
      source.connect(gain);
    }
    gain.connect(bus);
    source.start(time);
    source.stop(time + length + .02);
  }

  function sound(track, time, index, tension) {
    const volume = track.level / 100;
    const note = rhythms[track.voice].indexOf(index);
    switch (track.voice) {
      case 'pulse':
        tone(time, { frequency: 165, end: 45, peak: .53 * volume, length: .24 });
        break;
      case 'bass':
        tone(time, { type: 'sawtooth', frequency: pitches.bass[note], peak: .15 * volume, length: .24, cutoff: 720 });
        break;
      case 'pad': {
        const chord = index === 0 ? [220, 261.63, 329.63] : [174.61, 220, 261.63];
        chord.forEach((frequency, position) => tone(time, { type: position === 0 ? 'triangle' : 'sine', frequency, peak: .046 * volume, length: 2.4, attack: .22 }));
        break;
      }
      case 'lead':
      case 'bells':
        tone(time, { type: track.voice === 'lead' ? 'triangle' : 'sine', frequency: pitches[track.voice][note], peak: .17 * volume, length: .23 });
        break;
      case 'accent':
        tone(time, { type: 'triangle', frequency: 330, end: 140, peak: .19 * volume, length: .22 });
        break;
      case 'hats': {
        const source = audio.createBufferSource();
        source.buffer = noise;
        envelop(source, time, .12 * volume, .085, 6900, .003);
        break;
      }
      case 'click':
        tone(time, { type: 'square', frequency: 1100, end: 400, peak: .08 * volume, length: .055, cutoff: 1400 });
        break;
      case 'event':
        [1, 1.035].forEach(detune => tone(time, { type: 'sawtooth', frequency: pitches.event[note % 4] * detune, peak: .22 * volume, length: .25, cutoff: 2800 }));
        break;
    }
    if (tension > .15 && index % 4 === 0) {
      tone(time, { type: 'sawtooth', frequency: 171 + note * 13, peak: .06 * tension * volume, length: .19, cutoff: 1900 });
    }
  }

  function schedule() {
    const now = audio.currentTime;
    if (nextAt < now - .1) nextAt = now + .025;
    const active = getTracks().filter(track => track.level > 0);
    const tension = Math.max(0, (active.reduce((sum, track) => sum + track.level, 0) - 400) / 340);
    while (nextAt < now + .13) {
      active.forEach(track => {
        if (hits(track).includes(beatIndex)) sound(track, nextAt, beatIndex, tension);
      });
      nextAt += beat;
      beatIndex = (beatIndex + 1) % steps;
    }
  }

  async function start() {
    if (playing || starting) return;
    starting = true;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) throw new Error('Web Audio unavailable');
      if (!audio) {
        audio = new Audio();
        bus = audio.createGain();
        const limiter = audio.createDynamicsCompressor();
        limiter.threshold.value = -12;
        bus.connect(limiter).connect(audio.destination);
        noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
        const samples = noise.getChannelData(0);
        for (let index = 0; index < samples.length; index += 1) samples[index] = Math.random() * 2 - 1;
      }
      await audio.resume();
      if (audio.state !== 'running') throw new Error('Audio is suspended');
      bus.gain.setTargetAtTime(.8, audio.currentTime, .01);
      startedAt = nextAt = audio.currentTime + .06;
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
    bus.gain.setTargetAtTime(0, audio.currentTime, .009);
    onState(false, loopNumber);
    draw();
  }

  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('pagehide', stop);
  return { start, stop, draw };
}
