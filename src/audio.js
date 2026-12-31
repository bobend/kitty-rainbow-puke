// Procedural Happy Electronic Music Engine (132 BPM Euphoric Kitty Synth-Pop / Eurodance)
// 100% self-contained Web Audio API synthesizer with real-time FFT spectrum analysis.

const MIDI_TO_HZ = (m) => 440 * Math.pow(2, (m - 69) / 12);

// Euphoric 8-bar progression: Fmaj7 -> G6 -> Em7 -> Am9 -> Dm9 -> G13 -> Cmaj9 -> G7sus4
const CHORDS = [
  { bass: 41, notes: [65, 69, 72, 76], arp: [72, 76, 79, 81, 84, 81, 79, 76] }, // Fmaj7
  { bass: 43, notes: [67, 71, 74, 76], arp: [74, 76, 79, 83, 86, 83, 79, 76] }, // G6
  { bass: 40, notes: [64, 67, 71, 74], arp: [71, 74, 76, 79, 83, 79, 76, 74] }, // Em7
  { bass: 45, notes: [69, 72, 76, 79], arp: [72, 76, 79, 81, 84, 81, 79, 76] }, // Am9
  { bass: 38, notes: [62, 65, 69, 72], arp: [69, 72, 76, 77, 81, 77, 76, 72] }, // Dm9
  { bass: 43, notes: [67, 71, 74, 77], arp: [71, 74, 77, 79, 83, 79, 77, 74] }, // G13
  { bass: 36, notes: [60, 64, 67, 71], arp: [72, 76, 79, 83, 84, 83, 79, 76] }, // Cmaj9
  { bass: 43, notes: [65, 67, 72, 74], arp: [74, 77, 79, 83, 86, 88, 86, 83] }, // G7sus4
];

// Joyful bouncy melody (steps across 4 bars = 64 16th-notes, -1 = rest, negative < -1 = meow slide!)
const MELODY_PATTERN = [
  // Bar 0 (Fmaj7)
  81, -1, 84, -1, 88, -1, 84, 81, 79, -1, 81, -1, 84, -1, -1, -1,
  // Bar 1 (G6)
  83, -1, 86, -1, 91, -1, 88, 86, 83, -1, 79, -1, 83, -1, 86, -1,
  // Bar 2 (Em7)
  84, -1, 83, -1, 79, -1, 83, -1, 88, -1, 86, -1, 83, -1, 79, -1,
  // Bar 3 (Am9)
  81, -1, 84, 86, 88, -1, 91, -1, 88, -1, 84, -1, 81, -1, -1, -1,
];

export class HappyKittySynth {
  constructor() {
    this.bpm = 132;
    this.ctx = null;
    this.master = null;
    this.analyser = null;
    this.freqData = null;
    this.noiseBuffer = null;

    this.isPlaying = false;
    this.volume = 0.72;

    this.stepIndex = 0;
    this.nextNoteTime = 0;
    this.schedulerTimer = null;

    // Live audio reactive state (smoothly read by WebGL loop every frame)
    this.startTimePerf = performance.now() * 0.001;
    this.lastKickTime = -10;
    this.state = {
      beat: 0,
      beatPhase: 0,
      bass: 0,
      mid: 0,
      high: 0,
      bar: 0,
    };
  }

  _ensureContext() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();

    // Master bus with gentle limiter / compressor so everything stays punchy & clean
    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 14;
    compressor.ratio.value = 5;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.14;

    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.78;
    this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

    // Subtle stereo slapback/shimmer delay bus for dreamy electronic vibe
    this.delayL = this.ctx.createDelay(1.0);
    this.delayR = this.ctx.createDelay(1.0);
    const sixteenth = 60 / this.bpm / 4;
    this.delayL.delayTime.value = sixteenth * 3;
    this.delayR.delayTime.value = sixteenth * 4;

    const fbL = this.ctx.createGain();
    const fbR = this.ctx.createGain();
    fbL.gain.value = 0.28;
    fbR.gain.value = 0.28;

    const delayFilter = this.ctx.createBiquadFilter();
    delayFilter.type = 'highpass';
    delayFilter.frequency.value = 420;

    this.delaySend = this.ctx.createGain();
    this.delaySend.gain.value = 0.22;

    this.delaySend.connect(delayFilter);
    delayFilter.connect(this.delayL);
    delayFilter.connect(this.delayR);
    this.delayL.connect(fbL);
    fbL.connect(this.delayR);
    this.delayR.connect(fbR);
    fbR.connect(this.delayL);
    this.delayL.connect(compressor);
    this.delayR.connect(compressor);

    this.master.connect(compressor);
    compressor.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);

    // Pre-generate crisp white noise buffer for claps & hi-hats
    const sr = this.ctx.sampleRate;
    this.noiseBuffer = this.ctx.createBuffer(1, sr * 0.5, sr);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
  }

  async toggle() {
    if (this.isPlaying) {
      this.stop();
      return false;
    } else {
      await this.start();
      return true;
    }
  }

  async start() {
    this._ensureContext();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    if (this.isPlaying) return;

    this.isPlaying = true;
    this.stepIndex = 0;
    this.nextNoteTime = this.ctx.currentTime + 0.05;
    this.schedulerTimer = setInterval(() => this._scheduler(), 25);
  }

  stop() {
    this.isPlaying = false;
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  _scheduler() {
    if (!this.isPlaying || !this.ctx) return;
    const lookahead = 0.12;
    const stepDur = 60 / this.bpm / 4; // 16th note duration

    while (this.nextNoteTime < this.ctx.currentTime + lookahead) {
      this._scheduleStep(this.stepIndex, this.nextNoteTime, stepDur);
      this.nextNoteTime += stepDur;
      this.stepIndex = (this.stepIndex + 1) % 128; // 8-bar loop
    }
  }

  _scheduleStep(step, t, stepDur) {
    const bar = Math.floor(step / 16) % CHORDS.length;
    const stepInBar = step % 16;
    const chord = CHORDS[bar];

    // 1. Punchy 909 Kick on 0, 4, 8, 12 (+ occasional upbeat syncopated kick on 14)
    if (stepInBar % 4 === 0 || (bar % 2 === 1 && stepInBar === 14)) {
      this._playKick(t, stepInBar % 4 === 0 ? 1.0 : 0.6);
      this.lastKickTime = t;
    }

    // 2. Crisp Eurodance Clap on beats 2 & 4 (steps 4 & 12)
    if (stepInBar === 4 || stepInBar === 12) {
      this._playClap(t);
    }

    // 3. Shimmering Hi-Hats (open on off-beats 2, 6, 10, 14; closed soft on 16ths)
    if (stepInBar % 4 === 2) {
      this._playHat(t, true, 0.24);
    } else if (stepInBar % 2 === 1) {
      this._playHat(t, false, 0.09);
    }

    // 4. Bouncy Octave Acid-Pop Bassline
    const bassPattern = [0, -1, 12, 0, -1, 12, 0, 12, 0, -1, 12, 7, 12, -1, 12, 0];
    const bOff = bassPattern[stepInBar];
    if (bOff >= 0) {
      this._playBass(t, MIDI_TO_HZ(chord.bass + bOff), stepDur * 0.92, stepInBar % 4 === 2 ? 1.0 : 0.78);
    }

    // 5. Lush Sidechain-Pumped Euphoric Supersaw Chords on every half-bar
    if (stepInBar === 0 || stepInBar === 8) {
      this._playChordPad(t, chord.notes, stepDur * 7.8);
    }

    // 6. Sparkling 16th-note Bell Arpeggio
    const arpMidi = chord.arp[stepInBar % chord.arp.length];
    const arpOct = (stepInBar >= 8) ? 12 : 0;
    this._playArpSparkle(t, MIDI_TO_HZ(arpMidi + (stepInBar % 3 === 0 ? arpOct : 0)), stepDur * 0.75);

    // 7. Joyful Singing Kitty "Meow-Synth" Lead
    const melNote = MELODY_PATTERN[step % MELODY_PATTERN.length];
    if (melNote > 0) {
      const isMeowAccent = (stepInBar === 0 || stepInBar === 4 || stepInBar === 12);
      this._playMeowLead(t, MIDI_TO_HZ(melNote), stepDur * 1.85, isMeowAccent);
    }
  }

  _playKick(t, accent = 1.0) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(155, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.055);
    osc.frequency.exponentialRampToValueAtTime(32, t + 0.24);

    gain.gain.setValueAtTime(0.95 * accent, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);

    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.3);
  }

  _playClap(t) {
    // Layered 3-burst clap transient
    for (let i = 0; i < 3; i++) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1450 + i * 250;
      bp.Q.value = 1.2;

      const g = this.ctx.createGain();
      const st = t + i * 0.011;
      g.gain.setValueAtTime(0.28, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + (i === 2 ? 0.16 : 0.035));

      src.connect(bp);
      bp.connect(g);
      g.connect(this.master);
      g.connect(this.delaySend);
      src.start(st);
      src.stop(st + 0.18);
    }
  }

  _playHat(t, open, vol) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = open ? 6800 : 8800;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (open ? 0.15 : 0.045));

    src.connect(hp);
    hp.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + (open ? 0.17 : 0.055));
  }

  _playBass(t, freq, dur, accent) {
    const osc = this.ctx.createOscillator();
    const sub = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    sub.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    sub.frequency.setValueAtTime(freq * 0.5, t);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 4.2;
    filter.frequency.setValueAtTime(220, t);
    filter.frequency.exponentialRampToValueAtTime(1400 * accent, t + 0.018);
    filter.frequency.exponentialRampToValueAtTime(260, t + dur);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.32 * accent, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);

    osc.connect(filter);
    sub.connect(filter);
    filter.connect(g);
    g.connect(this.master);

    osc.start(t);
    sub.start(t);
    osc.stop(t + dur + 0.02);
    sub.stop(t + dur + 0.02);
  }

  _playChordPad(t, midiNotes, dur) {
    const padBus = this.ctx.createGain();
    const beatDur = 60 / this.bpm;
    // Rhythmic sidechain pump every beat!
    padBus.gain.setValueAtTime(0.02, t);
    padBus.gain.linearRampToValueAtTime(0.14, t + beatDur * 0.35);
    padBus.gain.setValueAtTime(0.14, t + beatDur * 0.92);
    padBus.gain.linearRampToValueAtTime(0.025, t + beatDur);
    padBus.gain.linearRampToValueAtTime(0.14, t + beatDur * 1.35);
    padBus.gain.exponentialRampToValueAtTime(0.001, t + dur);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2600, t);
    lp.Q.value = 1.0;

    padBus.connect(lp);
    lp.connect(this.master);
    lp.connect(this.delaySend);

    for (const m of midiNotes) {
      const f = MIDI_TO_HZ(m);
      for (const detune of [-7, 7]) {
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, t);
        osc.detune.value = detune;
        osc.connect(padBus);
        osc.start(t);
        osc.stop(t + dur + 0.04);
      }
    }
  }

  _playArpSparkle(t, freq, dur) {
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.095, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);

    osc.connect(g);
    g.connect(this.master);
    g.connect(this.delaySend);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  _playMeowLead(t, freq, dur, isMeowAccent) {
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';

    // Cute feline pitch scoop ("mrr-ow!") on accented notes!
    if (isMeowAccent) {
      osc.frequency.setValueAtTime(freq * 0.86, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.03, t + 0.065);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.99, t + dur);
    } else {
      osc.frequency.setValueAtTime(freq, t);
    }

    // Formant bandpass filter sweeping from "ee" -> "aa" -> "oo"
    const formant = this.ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.Q.value = isMeowAccent ? 4.5 : 2.2;
    formant.frequency.setValueAtTime(isMeowAccent ? 1900 : 1600, t);
    formant.frequency.exponentialRampToValueAtTime(isMeowAccent ? 950 : 1200, t + dur * 0.75);

    const bright = this.ctx.createBiquadFilter();
    bright.type = 'lowpass';
    bright.frequency.value = 4200;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.19, t + 0.025);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);

    osc.connect(formant);
    formant.connect(bright);
    bright.connect(g);
    g.connect(this.master);
    g.connect(this.delaySend);

    osc.start(t);
    osc.stop(t + dur + 0.04);
  }

  // Call once per animation frame to fetch live reactive metrics for the 3D shader
  update(nowSec) {
    const beatsPerSec = this.bpm / 60;
    const elapsed = Math.max(0, nowSec - this.startTimePerf);
    const beatPhase = elapsed * beatsPerSec;
    const frac = beatPhase - Math.floor(beatPhase);

    if (this.isPlaying && this.analyser && this.freqData) {
      this.analyser.getByteFrequencyData(this.freqData);

      // Compute normalized frequency band energies
      let bassSum = 0;
      for (let i = 0; i < 8; i++) bassSum += this.freqData[i];
      let midSum = 0;
      for (let i = 8; i < 36; i++) midSum += this.freqData[i];
      let highSum = 0;
      for (let i = 36; i < 96; i++) highSum += this.freqData[i];

      const bass = Math.min(1, (bassSum / (8 * 255)) * 1.45);
      const mid = Math.min(1, (midSum / (28 * 255)) * 1.75);
      const high = Math.min(1, (highSum / (60 * 255)) * 2.1);

      // Crisp kick envelope synchronized with actual scheduled kicks
      const sinceKick = Math.max(0, this.ctx.currentTime - this.lastKickTime);
      const kickEnv = Math.exp(-sinceKick * 9.5);

      this.state.bass = this.state.bass * 0.45 + bass * 0.55;
      this.state.mid = this.state.mid * 0.5 + mid * 0.5;
      this.state.high = this.state.high * 0.45 + high * 0.55;
      this.state.beat = Math.max(kickEnv, bass * 0.7);
      this.state.beatPhase = beatPhase;
      this.state.bar = Math.floor(this.stepIndex / 16);
    } else {
      // Visual-only fallback rhythm at 132 BPM so the world vibrates & dances before audio starts!
      const synthBeat = Math.exp(-frac * 6.5);
      this.state.beat = synthBeat;
      this.state.bass = 0.25 + synthBeat * 0.65;
      this.state.mid = 0.35 + 0.35 * Math.abs(Math.sin(beatPhase * Math.PI * 0.5));
      this.state.high = 0.25 + 0.45 * Math.pow(Math.sin(beatPhase * Math.PI * 2.0) * 0.5 + 0.5, 2.0);
      this.state.beatPhase = beatPhase;
      this.state.bar = Math.floor(beatPhase / 4) % 8;
    }

    return this.state;
  }
}
