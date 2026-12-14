// Synthesized WebAudio: no audio files, no network.
window.EmberAudio = (() => {
  let ctx = null, muted = false, musicTimer = null, step = 0;
  function ensure() {
    if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* silent */ } }
    if (ctx && ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function tone(freq, dur, type = 'sine', vol = 0.12, slide = 0, delay = 0) {
    if (muted || !ensure()) return;
    const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol = 0.1, delay = 0) {
    if (muted || !ensure()) return;
    const t = ctx.currentTime + delay, n = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const s = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    s.buffer = buf; f.type = 'lowpass'; f.frequency.value = 900;
    g.gain.value = vol; s.connect(f).connect(g).connect(ctx.destination); s.start(t);
  }
  const scale = [220, 261.63, 293.66, 329.63, 392, 440, 523.25];
  function startMusic() {
    ensure(); if (musicTimer || muted) return;
    const seq = [0, 2, 4, 3, 5, 4, 2, 1, 0, 2, 3, 4, 2, 1, 0, -1];
    musicTimer = setInterval(() => {
      if (muted) return;
      const s = seq[step++ % seq.length];
      if (s >= 0) tone(scale[s] / 2, 0.9, 'triangle', 0.035);
      if (step % 8 === 0) tone(110, 1.6, 'sine', 0.045);
    }, 520);
  }
  return {
    unlock() { ensure(); startMusic(); },
    toggleMute() { muted = !muted; if (!muted) startMusic(); return muted; },
    get muted() { return muted; },
    select() { tone(660, 0.08, 'triangle', 0.07); },
    move() { noise(0.12, 0.05); tone(180, 0.1, 'triangle', 0.04, -60); },
    sword() { noise(0.16, 0.13); tone(1250, 0.14, 'sawtooth', 0.045, -900); },
    bow() { tone(900, 0.18, 'triangle', 0.06, -650); noise(0.08, 0.05); },
    magic() { tone(520, 0.35, 'sine', 0.1, 700); tone(1040, 0.3, 'triangle', 0.05, 500, 0.06); },
    heal() { [523, 659, 784].forEach((f, i) => tone(f, 0.3, 'sine', 0.07, 0, i * 0.09)); },
    hurt() { tone(140, 0.18, 'square', 0.06, -60); noise(0.1, 0.07); },
    death() { tone(320, 0.55, 'triangle', 0.1, -240); noise(0.35, 0.08); },
    turn() { tone(392, 0.16, 'triangle', 0.08); tone(587, 0.22, 'triangle', 0.08, 0, 0.12); },
    win() { [392, 523, 659, 784, 1046].forEach((f, i) => tone(f, 0.45, 'triangle', 0.1, 0, i * 0.14)); },
    lose() { [392, 349, 311, 233].forEach((f, i) => tone(f, 0.55, 'triangle', 0.1, 0, i * 0.2)); },
    error() { tone(160, 0.14, 'square', 0.05); },
  };
})();
