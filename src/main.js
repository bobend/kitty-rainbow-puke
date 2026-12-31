import {
  VERTEX_SHADER,
  SCENE_FRAGMENT_SHADER,
  BLOOM_FRAGMENT_SHADER,
  COMPOSITE_FRAGMENT_SHADER,
} from './shaders.js';
import { HappyKittySynth } from './audio.js';

const MODE_LABELS = [
  'Auto Feberdrøm',
  'Regnbue-Bræk Dans',
  'Hale-Spiser Ouroboros',
  'Harmonika-Killing',
  'Kosmisk Ballon',
  'Smelte-Möbius',
];

const AUTO_PHASE_NAMES = [
  'Regnbue-Bræk Dans',
  'Hale-Spiser Ouroboros',
  'Harmonika-Killing',
  'Kosmisk Ballon',
  'Smelte-Möbius',
];

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function roadCenterX(z, t, fever) {
  return (Math.sin(z * 0.20 - t * 0.85) * 0.90 + Math.sin(z * 0.08 + t * 0.35) * 0.42)
       * (0.65 + 0.35 * fever);
}

function roadHeightY(z, t, beatPhase, bass, fever) {
  const beatRipple = Math.sin(z * 1.5 - beatPhase * Math.PI) * (0.09 + 0.11 * bass) * fever;
  const swell = Math.sin(z * 0.32 - t * 1.35) * 0.20;
  return -0.88 + swell + beatRipple;
}

function computeKittenMorph(mode, beatPhase, ki) {
  const w = [0, 0, 0, 0, 0]; // pukeDance, ouroboros, accordion, balloon, mobius
  if (mode >= 1 && mode <= 5) {
    w[mode - 1] = 1.0;
    return w;
  }
  // Auto Fever Dream: staggered so viewer immediately sees Rainbow-Puke Hero + Tail-Eating Ouroboros + Morph!
  const raw = (beatPhase * 0.055 + ki * 1.05);
  const phase = ((raw % 5) + 5) % 5;
  const idx = Math.floor(phase) % 5;
  const nextIdx = (idx + 1) % 5;
  const blend = smoothstep(0.70, 1.0, phase - Math.floor(phase));
  w[idx] += 1.0 - blend;
  w[nextIdx] += blend;
  return w;
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${log}`);
  }
  return shader;
}

function createProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`Program link error: ${log}`);
  }
  return prog;
}

function createFBO(gl, width, height) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex, width, height };
}

export function initApp() {
  const canvas = document.getElementById('scene-canvas');
  const errorBox = document.getElementById('error-banner');
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
  });

  if (!gl) {
    errorBox.hidden = false;
    errorBox.textContent = 'WebGL2 er ikke understøttet i denne browser.';
    return;
  }

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    errorBox.hidden = false;
    errorBox.textContent = 'WebGL-kontekst gik tabt. Prøv lavere kvalitet eller genindlæs siden.';
  });

  let sceneProg, bloomProg, compositeProg;
  try {
    sceneProg = createProgram(gl, VERTEX_SHADER, SCENE_FRAGMENT_SHADER);
    bloomProg = createProgram(gl, VERTEX_SHADER, BLOOM_FRAGMENT_SHADER);
    compositeProg = createProgram(gl, VERTEX_SHADER, COMPOSITE_FRAGMENT_SHADER);
  } catch (err) {
    console.error(err);
    errorBox.hidden = false;
    errorBox.textContent = `Kunne ikke kompilere 3D-shader: ${err.message}`;
    return;
  }

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const uScene = {
    uResolution: gl.getUniformLocation(sceneProg, 'uResolution'),
    uTime: gl.getUniformLocation(sceneProg, 'uTime'),
    uBeat: gl.getUniformLocation(sceneProg, 'uBeat'),
    uBeatPhase: gl.getUniformLocation(sceneProg, 'uBeatPhase'),
    uBass: gl.getUniformLocation(sceneProg, 'uBass'),
    uMid: gl.getUniformLocation(sceneProg, 'uMid'),
    uHigh: gl.getUniformLocation(sceneProg, 'uHigh'),
    uFever: gl.getUniformLocation(sceneProg, 'uFever'),
    uCamOrbit: gl.getUniformLocation(sceneProg, 'uCamOrbit'),
    uCamZoom: gl.getUniformLocation(sceneProg, 'uCamZoom'),
    uQuality: gl.getUniformLocation(sceneProg, 'uQuality'),
    uKittenPos: gl.getUniformLocation(sceneProg, 'uKittenPos'),
    uKittenMorphA: gl.getUniformLocation(sceneProg, 'uKittenMorphA'),
    uKittenMorphB: gl.getUniformLocation(sceneProg, 'uKittenMorphB'),
  };

  const uBloom = {
    uTex: gl.getUniformLocation(bloomProg, 'uTex'),
    uDir: gl.getUniformLocation(bloomProg, 'uDir'),
    uExtract: gl.getUniformLocation(bloomProg, 'uExtract'),
  };

  const uComp = {
    uScene: gl.getUniformLocation(compositeProg, 'uScene'),
    uBloom: gl.getUniformLocation(compositeProg, 'uBloom'),
    uBeat: gl.getUniformLocation(compositeProg, 'uBeat'),
    uBass: gl.getUniformLocation(compositeProg, 'uBass'),
    uFever: gl.getUniformLocation(compositeProg, 'uFever'),
    uTime: gl.getUniformLocation(compositeProg, 'uTime'),
  };

  // Detect software GPU (e.g., headless SwiftShader) to prevent compositor starvation
  let isSoftwareGPU = false;
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
      : String(gl.getParameter(gl.RENDERER) || '');
    isSoftwareGPU = /swiftshader|llvmpipe|software|mesa/i.test(rendererStr);
  } catch (_) {}

  const synth = new HappyKittySynth();
  let mode = 0;
  let fever = 1.05;
  let quality = isSoftwareGPU ? 0 : 1; // 0=Hurtig, 1=Høj, 2=Ultra
  let camYaw = 0.0;
  let camPitch = 0.0;
  let targetYaw = 0.0;
  let targetPitch = 0.0;
  let camZoom = 1.0;
  let targetZoom = 1.0;
  let uiHidden = false;

  let sceneFBO = null;
  let bloomFBO1 = null;
  let bloomFBO2 = null;
  let renderW = 0;
  let renderH = 0;

  function destroyFBO(obj) {
    if (!obj) return;
    gl.deleteFramebuffer(obj.fbo);
    gl.deleteTexture(obj.tex);
  }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    let scaleCap = quality === 0 ? 0.50 : quality === 1 ? 0.78 : Math.min(dpr, 1.2);
    if (isSoftwareGPU && quality === 0) {
      scaleCap = 0.30; // Keeps SwiftShader interactive (~384x216 upscaled smoothly)
    }
    const cssW = window.innerWidth;
    const cssH = window.innerHeight;
    const w = Math.max(240, Math.floor(cssW * scaleCap));
    const h = Math.max(150, Math.floor(cssH * scaleCap));

    if (w === renderW && h === renderH) return;
    renderW = w;
    renderH = h;
    canvas.width = w;
    canvas.height = h;

    destroyFBO(sceneFBO);
    destroyFBO(bloomFBO1);
    destroyFBO(bloomFBO2);

    sceneFBO = createFBO(gl, w, h);
    const bw = Math.max(120, Math.floor(w * 0.5));
    const bh = Math.max(75, Math.floor(h * 0.5));
    bloomFBO1 = createFBO(gl, bw, bh);
    bloomFBO2 = createFBO(gl, bw, bh);
  }

  window.addEventListener('resize', resize);
  resize();

  // Pointer orbit & wheel zoom
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    targetYaw -= dx * 0.006;
    targetPitch = Math.max(-0.32, Math.min(0.62, targetPitch + dy * 0.005));
  });

  const endDrag = () => { dragging = false; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    targetZoom = Math.max(0.62, Math.min(1.65, targetZoom + e.deltaY * 0.0008));
  }, { passive: false });

  canvas.addEventListener('dblclick', () => {
    targetYaw = 0;
    targetPitch = 0;
    targetZoom = 1.0;
  });

  // UI Wiring
  const audioBtn = document.getElementById('btn-audio');
  const audioLabel = document.getElementById('audio-label');
  const volumeSlider = document.getElementById('slider-volume');
  const feverSlider = document.getElementById('slider-fever');
  const feverReadout = document.getElementById('fever-readout');
  const qualityBtn = document.getElementById('btn-quality');
  const hideBtn = document.getElementById('btn-hide-ui');
  const showUiBtn = document.getElementById('btn-show-ui');
  const hud = document.getElementById('hud');
  const activeFormEl = document.getElementById('active-form');
  const modeButtons = Array.from(document.querySelectorAll('.mode-pill'));
  const eqBars = Array.from(document.querySelectorAll('.eq-bar'));

  const QUALITY_NAMES = ['Hurtig', 'Høj', 'Ultra'];
  qualityBtn.textContent = `Kvalitet: ${QUALITY_NAMES[quality]}`;

  async function toggleAudio() {
    const playing = await synth.toggle();
    audioBtn.classList.toggle('is-playing', playing);
    audioLabel.textContent = playing ? 'Pause Musik (132 BPM)' : 'Start Glad Musik';
  }

  audioBtn.addEventListener('click', toggleAudio);

  volumeSlider.addEventListener('input', (e) => {
    synth.setVolume(parseFloat(e.target.value));
  });

  feverSlider.addEventListener('input', (e) => {
    fever = parseFloat(e.target.value);
    feverReadout.textContent = `${Math.round(fever * 100)}%`;
  });

  qualityBtn.addEventListener('click', () => {
    quality = (quality + 1) % 3;
    qualityBtn.textContent = `Kvalitet: ${QUALITY_NAMES[quality]}`;
    resize();
  });

  function setUiHidden(next) {
    uiHidden = next;
    hud.classList.toggle('is-hidden', uiHidden);
    showUiBtn.hidden = !uiHidden;
  }

  hideBtn.addEventListener('click', () => setUiHidden(true));
  showUiBtn.addEventListener('click', () => setUiHidden(false));

  modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      mode = parseInt(btn.dataset.mode, 10);
      modeButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
    });
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'h' || e.key === 'H') setUiHidden(!uiHidden);
    if (e.key === ' ') {
      e.preventDefault();
      toggleAudio();
    }
    if (e.key >= '0' && e.key <= '5') {
      mode = parseInt(e.key, 10);
      modeButtons.forEach((b) => b.classList.toggle('is-active', parseInt(b.dataset.mode, 10) === mode));
    }
  });

  // Pre-allocated uniform arrays (zero per-frame GC)
  const kittenPosArr = new Float32Array(12);
  const kittenMorphAArr = new Float32Array(12);
  const kittenMorphBArr = new Float32Array(12);

  const startTime = performance.now() * 0.001;

  function scheduleNext(frameMs) {
    // On software GPU (SwiftShader), yield briefly so compositor & input stay instant!
    if (isSoftwareGPU || frameMs > 90) {
      setTimeout(() => requestAnimationFrame(frame), 45);
    } else {
      requestAnimationFrame(frame);
    }
  }

  function frame(nowMs) {
    const fStart = performance.now();
    const nowSec = nowMs * 0.001;
    const t = Math.max(0, nowSec - startTime);
    const audio = synth.update(nowSec);

    camYaw += (targetYaw - camYaw) * 0.1;
    camPitch += (targetPitch - camPitch) * 0.1;
    camZoom += (targetZoom - camZoom) * 0.12;

    if (!uiHidden) {
      if (mode === 0) {
        const autoIdx = ((Math.floor(audio.beatPhase * 0.055) % 5) + 5) % 5;
        activeFormEl.textContent = `Auto · ${AUTO_PHASE_NAMES[autoIdx]}`;
      } else {
        activeFormEl.textContent = MODE_LABELS[mode];
      }

      const eqVals = [
        audio.bass,
        audio.beat,
        audio.mid,
        (audio.mid + audio.high) * 0.55,
        audio.high,
      ];
      for (let i = 0; i < eqBars.length; i++) {
        const h = Math.max(0.16, Math.min(1, eqVals[i % eqVals.length]));
        eqBars[i].style.transform = `scaleY(${h.toFixed(3)})`;
      }
    }

    // Precompute all 3 kittens' positions, dance hops, and morph weights on CPU
    const baseZ = [0.72, -1.35, -1.25];
    const baseXOff = [0.0, -1.38, 1.38];
    const baseYOff = [0.76, 0.82, 0.80];

    for (let ki = 0; ki < 3; ki++) {
      const z = baseZ[ki];
      const w = computeKittenMorph(mode, audio.beatPhase, ki);
      const dancePhase = audio.beatPhase * Math.PI + ki * 1.9;
      const hop = Math.abs(Math.sin(dancePhase)) * (0.24 + 0.14 * audio.bass) * (0.7 + 0.5 * fever);
      const sway = Math.sin(dancePhase * 0.5) * 0.20;
      const yaw = ki === 0
        ? 0.14 * Math.sin(t * 0.7)
        : ki === 1
          ? -0.36 + 0.14 * Math.cos(t * 0.8)
          : 0.36 + 0.14 * Math.sin(t * 0.9);
      const tilt = Math.sin(dancePhase * 0.5) * 0.18 * (1.0 + 0.35 * w[0]);
      const rollAngle = t * 2.0 + Math.sin(audio.beatPhase * Math.PI) * 0.16 + ki * 2.0;

      const idx4 = ki * 4;
      kittenPosArr[idx4 + 0] = roadCenterX(z, t, fever) + baseXOff[ki] + sway;
      kittenPosArr[idx4 + 1] = roadHeightY(z, t, audio.beatPhase, audio.bass, fever) + baseYOff[ki] + hop;
      kittenPosArr[idx4 + 2] = z;
      kittenPosArr[idx4 + 3] = yaw;

      kittenMorphAArr[idx4 + 0] = w[0];
      kittenMorphAArr[idx4 + 1] = w[1];
      kittenMorphAArr[idx4 + 2] = w[2];
      kittenMorphAArr[idx4 + 3] = w[3];

      kittenMorphBArr[idx4 + 0] = w[4];
      kittenMorphBArr[idx4 + 1] = tilt;
      kittenMorphBArr[idx4 + 2] = dancePhase;
      kittenMorphBArr[idx4 + 3] = rollAngle;
    }

    // PASS 1: 3D Raymarched Scene
    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFBO.fbo);
    gl.viewport(0, 0, sceneFBO.width, sceneFBO.height);
    gl.useProgram(sceneProg);
    gl.uniform2f(uScene.uResolution, sceneFBO.width, sceneFBO.height);
    gl.uniform1f(uScene.uTime, t);
    gl.uniform1f(uScene.uBeat, audio.beat);
    gl.uniform1f(uScene.uBeatPhase, audio.beatPhase);
    gl.uniform1f(uScene.uBass, audio.bass);
    gl.uniform1f(uScene.uMid, audio.mid);
    gl.uniform1f(uScene.uHigh, audio.high);
    gl.uniform1f(uScene.uFever, fever);
    gl.uniform2f(uScene.uCamOrbit, camYaw, camPitch);
    gl.uniform1f(uScene.uCamZoom, camZoom);
    gl.uniform1i(uScene.uQuality, quality);
    gl.uniform4fv(uScene.uKittenPos, kittenPosArr);
    gl.uniform4fv(uScene.uKittenMorphA, kittenMorphAArr);
    gl.uniform4fv(uScene.uKittenMorphB, kittenMorphBArr);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // PASS 2: Horizontal HDR Bloom
    gl.bindFramebuffer(gl.FRAMEBUFFER, bloomFBO1.fbo);
    gl.viewport(0, 0, bloomFBO1.width, bloomFBO1.height);
    gl.useProgram(bloomProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneFBO.tex);
    gl.uniform1i(uBloom.uTex, 0);
    gl.uniform2f(uBloom.uDir, 1.0 / bloomFBO1.width, 0.0);
    gl.uniform1f(uBloom.uExtract, 1.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // PASS 3: Vertical Bloom
    gl.bindFramebuffer(gl.FRAMEBUFFER, bloomFBO2.fbo);
    gl.viewport(0, 0, bloomFBO2.width, bloomFBO2.height);
    gl.bindTexture(gl.TEXTURE_2D, bloomFBO1.tex);
    gl.uniform2f(uBloom.uDir, 0.0, 1.0 / bloomFBO2.height);
    gl.uniform1f(uBloom.uExtract, 0.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // PASS 4: Final Filmic Composite
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, renderW, renderH);
    gl.useProgram(compositeProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneFBO.tex);
    gl.uniform1i(uComp.uScene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloomFBO2.tex);
    gl.uniform1i(uComp.uBloom, 1);
    gl.uniform1f(uComp.uBeat, audio.beat);
    gl.uniform1f(uComp.uBass, audio.bass);
    gl.uniform1f(uComp.uFever, fever);
    gl.uniform1f(uComp.uTime, t);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    scheduleNext(performance.now() - fStart);
  }

  requestAnimationFrame(frame);
}

initApp();
