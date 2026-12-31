// Photorealistic WebGL2 SDF Raymarching Shaders for Kitty Rainbow Puke Fever Dream
// Ultra-optimized: per-kitten origins, dance bounce, and morph weights precomputed
// on CPU as uniforms, sky early-exit, tight bounding-sphere culling, and ZERO-loop
// anti-unroll so it compiles in <150ms and runs fast everywhere.

export const VERTEX_SHADER = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

export const SCENE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform vec2 uResolution;
uniform float uTime;
uniform float uBeat;       // 0..1 sharp kick envelope
uniform float uBeatPhase;  // continuous beat count
uniform float uBass;       // 0..1 low freq
uniform float uMid;        // 0..1 mid freq
uniform float uHigh;       // 0..1 high freq
uniform float uFever;      // 0.25..1.5 absurdity / vibration intensity
uniform vec2 uCamOrbit;    // yaw, pitch offset
uniform float uCamZoom;    // zoom multiplier
uniform int uQuality;      // 0=fast, 1=high, 2=ultra

// Precomputed per-frame kitten animation & morph state (saves millions of sin/cos per frame!)
uniform vec4 uKittenPos[3];    // xyz = world position (incl. hop & sway), w = yaw
uniform vec4 uKittenMorphA[3]; // x=pukeDance, y=ouroboros, z=accordion, w=balloon
uniform vec4 uKittenMorphB[3]; // x=mobius, y=tilt, z=dancePhase, w=rollAngle

#define PI 3.14159265359
#define TAU 6.28318530718
#define ZERO (min(0, int(uTime)))

// Material IDs
#define MAT_SKY        0.0
#define MAT_GROUND     1.0
#define MAT_RAINBOW    2.0
#define MAT_FUR_GINGER 3.0
#define MAT_FUR_CREAM  4.0
#define MAT_FUR_SILVER 5.0
#define MAT_EAR_PINK   6.0
#define MAT_NOSE       7.0
#define MAT_EYE_L      8.0
#define MAT_EYE_R      9.0
#define MAT_WHISKER    10.0
#define MAT_CHROME     11.0
#define MAT_MOUTH_IN   12.0
#define MAT_PAW_PAD    13.0

mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
      mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x),
      f.y
    ),
    mix(
      mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
      mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x),
      f.y
    ),
    f.z
  );
}

float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

float smax(float a, float b, float k) {
  return -smin(-a, -b, k);
}

vec2 opU(vec2 a, vec2 b) {
  return (a.x < b.x) ? a : b;
}

vec2 opSmoothU(vec2 a, vec2 b, float k) {
  float d = smin(a.x, b.x, k);
  float m = (a.x < b.x) ? a.y : b.y;
  return vec2(d, m);
}

float sdSphere(vec3 p, float r) {
  return length(p) - r;
}

float sdEllipsoid(vec3 p, vec3 r) {
  float k0 = length(p / r);
  float k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / max(k1, 1e-4);
}

float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

float sdRoundCone(vec3 p, vec3 a, vec3 b, float r1, float r2) {
  vec3 ba = b - a;
  float l2 = dot(ba, ba);
  float rr = r1 - r2;
  float a2 = l2 - rr * rr;
  float il2 = 1.0 / max(l2, 1e-5);
  vec3 pa = p - a;
  float y = dot(pa, ba);
  float z = y - l2;
  vec3 x = pa * l2 - ba * y;
  float x2 = dot(x, x);
  float y2 = y * y * l2;
  float z2 = z * z * l2;
  float k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - r2;
  if (sign(y) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - r1;
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}

float sdTorus(vec3 p, vec2 t) {
  vec2 q = vec2(length(p.xz) - t.x, p.y);
  return length(q) - t.y;
}

vec3 rainbowPalette(float t) {
  vec3 c = 0.52 + 0.48 * cos(TAU * (t + vec3(0.00, 0.33, 0.67)));
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  return clamp(mix(vec3(lum), c, 1.55), 0.0, 1.0);
}

// Undulating Rainbow Highway Curve
float roadCenterX(float z) {
  return (sin(z * 0.20 - uTime * 0.85) * 0.90 + sin(z * 0.08 + uTime * 0.35) * 0.42)
       * (0.65 + 0.35 * uFever);
}

float roadHeightY(float z) {
  float beatRipple = sin(z * 1.5 - uBeatPhase * PI) * (0.09 + 0.11 * uBass) * uFever;
  float swell = sin(z * 0.32 - uTime * 1.35) * 0.20;
  return -0.88 + swell + beatRipple;
}

// ---------------------------------------------------------------------------
// Sculpted Photorealistic Kitten Head
// ---------------------------------------------------------------------------
vec2 sdKittenHead(vec3 p, float furMat, float mouthOpen, float headScale, float kittenId) {
  vec3 q = p / headScale;

  // Quick head bounding sphere skip!
  float dHeadBound = length(q) - 0.85;
  if (dHeadBound > 0.22) {
    return vec2(dHeadBound * headScale, furMat);
  }

  float beatBounce = 1.0 + uBeat * 0.055 * uFever;
  q.y /= beatBounce;
  q.xz *= sqrt(beatBounce);

  // Cranium + fluffy wide kitten cheeks
  float cranium = sdEllipsoid(q - vec3(0.0, 0.04, -0.02), vec3(0.38, 0.34, 0.34));
  float cheek = sdEllipsoid(vec3(abs(q.x) - 0.21, q.y + 0.06, q.z - 0.11), vec3(0.21, 0.17, 0.19));
  float skull = smin(cranium, cheek, 0.14);

  // Adorable ":3" muzzle pads
  float muzzle = sdSphere(vec3(abs(q.x) - 0.090, q.y + 0.075, q.z - 0.295), 0.108);
  float snout = sdEllipsoid(q - vec3(0.0, -0.01, 0.24), vec3(0.12, 0.10, 0.14));
  float head = smin(skull, smin(muzzle, snout, 0.06), 0.09);

  // Wide-open mouth for rainbow puking / tail chomping!
  float jawDrop = 0.05 + mouthOpen * 0.13;
  float jaw = sdEllipsoid(q - vec3(0.0, -0.17 - jawDrop * 0.45, 0.21), vec3(0.14, 0.085, 0.14));
  head = smin(head, jaw, 0.06);

  float mouthCav = sdEllipsoid(
    q - vec3(0.0, -0.13 - jawDrop * 0.25, 0.295),
    vec3(0.108 + mouthOpen * 0.035, 0.045 + mouthOpen * 0.085, 0.17)
  );
  head = smax(head, -mouthCav, 0.025);

  // Triangular sculpted cat ears
  vec3 eq = vec3(abs(q.x), q.y, q.z);
  float earWiggle = sin(uBeatPhase * PI * 0.5 + kittenId * 2.1) * 0.08 * uFever;
  eq.xy = rot(0.13 + earWiggle) * eq.xy;
  vec3 earBase = vec3(0.24, 0.22, -0.02);
  vec3 earTip  = vec3(0.38, 0.60, 0.03);
  float earOuter = sdRoundCone(eq, earBase, earTip, 0.15, 0.028);
  earOuter = max(earOuter, abs(eq.z - 0.01) - 0.095);
  head = smin(head, earOuter, 0.065);

  // Pink translucent inner ear cavity
  float earInnerCarve = sdRoundCone(
    eq - vec3(0.0, 0.0, 0.045),
    earBase + vec3(0.01, 0.03, 0.01),
    earTip - vec3(0.02, 0.06, 0.0),
    0.095, 0.015
  );
  head = smax(head, -earInnerCarve, 0.02);

  // Eye socket indentations
  vec3 eyePos = vec3(abs(q.x) - 0.160, q.y - 0.050, q.z - 0.255);
  head = smax(head, -(sdSphere(eyePos - vec3(0.0, 0.0, 0.02), 0.120)) * 0.88, 0.028);

  vec2 res = vec2(head, furMat);
  res = opU(res, vec2(earInnerCarve + 0.015, MAT_EAR_PINK));
  res = opU(res, vec2(sdSphere(q - vec3(0.0, -0.14, 0.215), 0.105), MAT_MOUTH_IN));
  res = opU(res, vec2(sdEllipsoid(q - vec3(0.0, -0.042, 0.370), vec3(0.056, 0.040, 0.038)), MAT_NOSE));

  // Big hyper-real glass kitten eyeballs
  res = opU(res, vec2(sdSphere(q - vec3( 0.160, 0.050, 0.254), 0.108), MAT_EYE_L));
  res = opU(res, vec2(sdSphere(q - vec3(-0.160, 0.050, 0.254), 0.108), MAT_EYE_R));

  // Crisp delicate whiskers (3 pairs)
  vec3 wq = vec3(abs(q.x), q.y, q.z);
  float w1 = sdCapsule(wq, vec3(0.12, -0.06, 0.31), vec3(0.47, -0.02, 0.29), 0.0065);
  float w2 = sdCapsule(wq, vec3(0.12, -0.08, 0.31), vec3(0.49, -0.09, 0.26), 0.0065);
  float w3 = sdCapsule(wq, vec3(0.11, -0.10, 0.30), vec3(0.44, -0.15, 0.25), 0.0065);
  res = opU(res, vec2(min(w1, min(w2, w3)), MAT_WHISKER));

  res.x *= headScale;
  return res;
}

// Globals for crisp shading on exact hit
vec3 gHitLocalPos;
vec3 gHitHeadPos;
float gHitKittenId;
float gHitRainbowT;

// ---------------------------------------------------------------------------
// Complete Morphing Kitten + Rainbow Puke Arc
// ---------------------------------------------------------------------------
vec2 sdMorphingKitten(vec3 pWorld, int ki, bool recordGlobals) {
  vec4 kPos = uKittenPos[ki];
  vec3 p = pWorld - kPos.xyz;

  // Ultra-fast bounding sphere early-out!
  float dBound = length(p) - 2.15;
  if (dBound > 0.15) {
    return vec2(dBound, MAT_FUR_GINGER);
  }

  float kittenId = float(ki);
  float furMat = (ki == 0) ? MAT_FUR_GINGER : ((ki == 1) ? MAT_FUR_CREAM : MAT_FUR_SILVER);
  vec4 mA = uKittenMorphA[ki]; // pukeDance, ouroboros, accordion, balloon
  vec4 mB = uKittenMorphB[ki]; // mobius, tilt, dancePhase, rollAngle

  float wPuke = mA.x;
  float wOuro = mA.y;
  float wAcc  = mA.z;
  float wBal  = mA.w;
  float wMob  = mB.x;
  float dancePhase = mB.z;

  p.xz = rot(kPos.w) * p.xz;
  p.xy = rot(mB.y) * p.xy;

  if (wMob > 0.01) {
    float twist = wMob * (sin(uTime * 2.2 + kittenId) * 1.1 + p.y * 1.55) * uFever;
    p.xz = rot(twist) * p.xz;
    p.x += sin(p.y * 3.5 - uBeatPhase * PI) * 0.22 * wMob * uFever;
  }

  float bodyDist = 1e5;
  float rainbowDist = 1e5;
  float localRainbowT = 0.0;
  float pawPadDist = 1e5;

  vec3 tp = p;
  float balloonInflate = 1.0 + wBal * (0.55 + 0.20 * uBeat * uFever);
  float spineLen = 0.56 + wAcc * 0.78;
  vec3 stdHeadPos = vec3(0.0, 0.28 + 0.14 * wBal, spineLen * 0.62);
  float stdHeadScale = mix(1.04, 1.32, wBal) * mix(1.0, 1.08, wPuke);

  if (wOuro < 0.99) {
    if (wAcc > 0.01) {
      tp.y += sin(tp.z * 7.2 - uBeatPhase * TAU) * 0.14 * wAcc * uFever;
      tp.x += cos(tp.z * 4.8 - uBeatPhase * PI) * 0.15 * wAcc * uFever;
    }

    float ribMod = 1.0 + wAcc * 0.18 * sin(tp.z * 17.0 - uTime * 8.0);
    float torso = sdRoundCone(
      tp,
      vec3(0.0, -0.04,  spineLen * 0.5),
      vec3(0.0, -0.09, -spineLen * 0.62),
      0.32 * balloonInflate * ribMod,
      0.35 * balloonInflate * ribMod
    );
    if (wBal > 0.01) {
      torso = smin(torso, sdSphere(tp - vec3(0.0, -0.02, -0.04), 0.52 * balloonInflate), 0.24);
    }

    // Articulated dancing paws
    float legSwing = sin(dancePhase) * 0.34;
    float legLift  = max(0.0, cos(dancePhase)) * 0.18;
    float pawScale = mix(1.0, 0.68, wBal);

    vec3 flFoot = vec3( 0.24 * balloonInflate, -0.58 + legLift,  spineLen * 0.44 + legSwing);
    vec3 frFoot = vec3(-0.24 * balloonInflate, -0.58 + (0.18 - legLift), spineLen * 0.44 - legSwing);
    vec3 blFoot = vec3( 0.26 * balloonInflate, -0.58 + (0.18 - legLift), -spineLen * 0.52 - legSwing);
    vec3 brFoot = vec3(-0.26 * balloonInflate, -0.58 + legLift, -spineLen * 0.52 + legSwing);

    float legs = sdRoundCone(tp, vec3( 0.22 * balloonInflate, -0.18,  spineLen * 0.40), flFoot, 0.115 * pawScale, 0.085 * pawScale);
    legs = min(legs, sdRoundCone(tp, vec3(-0.22 * balloonInflate, -0.18,  spineLen * 0.40), frFoot, 0.115 * pawScale, 0.085 * pawScale));
    legs = min(legs, sdRoundCone(tp, vec3( 0.24 * balloonInflate, -0.16, -spineLen * 0.50), blFoot, 0.125 * pawScale, 0.090 * pawScale));
    legs = min(legs, sdRoundCone(tp, vec3(-0.24 * balloonInflate, -0.16, -spineLen * 0.50), brFoot, 0.125 * pawScale, 0.090 * pawScale));

    if (wAcc > 0.15) {
      float mSwing = cos(dancePhase) * 0.28;
      float midLegs = min(
        sdRoundCone(tp, vec3( 0.23, -0.18, 0.0), vec3( 0.28, -0.56 + abs(mSwing) * 0.4,  mSwing), 0.105, 0.08),
        sdRoundCone(tp, vec3(-0.23, -0.18, 0.0), vec3(-0.28, -0.56 + abs(mSwing) * 0.4, -mSwing), 0.105, 0.08)
      );
      legs = min(legs, midLegs + (1.0 - wAcc) * 0.25);
    }

    // Fluffy curved tail
    float tailWag = sin(uBeatPhase * PI * 0.75 + kittenId) * 0.36;
    vec3 t0 = vec3(0.0, -0.04, -spineLen * 0.68);
    vec3 t1 = vec3(tailWag * 0.5, 0.30, -spineLen * 0.94);
    vec3 t2 = vec3(tailWag * 1.1, 0.64 + 0.12 * uBeat, -spineLen * 0.68);
    float tail = min(
      sdRoundCone(tp, t0, t1, 0.095, 0.085),
      sdRoundCone(tp, t1, t2, 0.085, 0.068)
    );
    tail = smin(tail, sdSphere(tp - t2, 0.085), 0.06);

    bodyDist = smin(smin(torso, legs, 0.10), tail, 0.08);
    pawPadDist = min(
      sdSphere(tp - (flFoot + vec3(0.0, -0.05, 0.04)), 0.045 * pawScale),
      sdSphere(tp - (frFoot + vec3(0.0, -0.05, 0.04)), 0.045 * pawScale)
    );

    // Volumetric liquid rainbow puke stream pouring out of wide-open mouth!
    vec3 mouthPos = stdHeadPos + vec3(0.0, -0.16 * stdHeadScale, 0.28 * stdHeadScale);
    vec3 rp = tp - mouthPos;
    float zArc = clamp(rp.z / 1.50, 0.0, 1.0);
    float arcY = 0.18 * sin(zArc * PI * 0.85) - zArc * zArc * 1.18
               + sin(zArc * 11.0 - uTime * 10.5 + kittenId) * 0.055 * zArc;
    float arcX = sin(zArc * 8.0 - uTime * 7.5 + kittenId * 2.0) * 0.08 * zArc;
    vec3 arcPt = vec3(arcX, arcY, zArc * 1.50);

    float streamRad = mix(0.075, 0.26, pow(zArc, 1.15))
                    * (1.0 + 0.15 * sin(zArc * 16.0 - uTime * 12.0))
                    * (0.90 + 0.28 * uBeat);
    float pukeStream = max(length(rp - arcPt) - streamRad, -rp.z - 0.02);

    float dAng = uTime * 6.0 + kittenId * 3.1;
    float drops = min(
      sdSphere(rp - vec3(sin(dAng) * 0.22, -0.44 + cos(dAng * 1.3) * 0.16, 0.70), 0.07 + 0.02 * uBeat),
      sdSphere(rp - vec3(cos(dAng * 1.2) * 0.25, -0.68 + sin(dAng * 1.7) * 0.14, 1.05), 0.08 + 0.025 * uHigh)
    );
    rainbowDist = smin(pukeStream, drops, 0.10) + wOuro * 0.6;
    localRainbowT = zArc * 1.65 - uTime * 1.9;
  }

  // Ouroboros Tail-Eating Donut Kitten!
  vec3 op = p - vec3(0.0, 0.24, 0.0);
  op.xy = rot(mB.w) * op.xy;
  op.xz = rot(0.30 * sin(uTime * 0.9 + kittenId)) * op.xz;
  float ringR = 0.64 + 0.06 * uBeat * uFever;

  if (wOuro > 0.01) {
    float angle = atan(op.y, op.x);
    float tAlong = fract(angle / TAU);
    float tubeR = mix(0.24, 0.115, smoothstep(0.54, 0.96, tAlong));
    tubeR *= 1.0 + 0.06 * sin(angle * 4.0 - uTime * 6.0) * uFever;

    float ouroBody = length(vec2(length(op.xy) - ringR, op.z)) - tubeR;

    float pawKick = sin(uBeatPhase * PI + kittenId) * 0.12;
    vec3 p1 = vec3(cos(2.1), sin(2.1),  0.14) * (ringR + 0.18) + vec3(0.0, pawKick, 0.0);
    vec3 p2 = vec3(cos(2.1), sin(2.1), -0.14) * (ringR + 0.18) - vec3(0.0, pawKick, 0.0);
    vec3 p3 = vec3(cos(3.7), sin(3.7),  0.14) * (ringR + 0.18) - vec3(0.0, pawKick, 0.0);
    vec3 p4 = vec3(cos(3.7), sin(3.7), -0.14) * (ringR + 0.18) + vec3(0.0, pawKick, 0.0);
    float oPaws = min(
      min(sdSphere(op - p1, 0.11), sdSphere(op - p2, 0.11)),
      min(sdSphere(op - p3, 0.11), sdSphere(op - p4, 0.11))
    );
    ouroBody = smin(ouroBody, oPaws, 0.08);

    float chompRainbow = sdTorus((op - vec3(ringR, -0.22, 0.05)).xzy, vec2(0.16 + 0.05 * uBeat, 0.07 + 0.025 * uHigh));
    float wake = sdTorus(op.xzy, vec2(ringR + 0.36, 0.05 + 0.03 * uBass));
    float oRainbow = min(chompRainbow, wake) + (1.0 - wOuro) * 0.6;

    if (wOuro >= 0.99) {
      bodyDist = ouroBody;
      rainbowDist = oRainbow;
      localRainbowT = angle / TAU * 2.0 - uTime * 2.2;
    } else {
      bodyDist = mix(bodyDist, ouroBody, wOuro);
      if (oRainbow < rainbowDist) {
        rainbowDist = oRainbow;
        localRainbowT = angle / TAU * 2.0 - uTime * 2.2;
      }
    }
  }

  vec3 stdHp = tp - stdHeadPos;
  stdHp.yz = rot(-0.07 + sin(dancePhase) * 0.09) * stdHp.yz;
  stdHp.xy = rot(sin(dancePhase * 0.5 + 0.7) * 0.14) * stdHp.xy;

  // Orient Ouroboros head so viewer sees BOTH huge glossy eyes AND open jaws chomping the tail!
  vec3 oHp = op - vec3(ringR, 0.08, 0.06);
  oHp = vec3(oHp.z, oHp.x, -oHp.y);
  oHp.xz = rot(0.18) * oHp.xz;
  oHp.yz = rot(-0.24) * oHp.yz;

  bool useOuroHead = (wOuro > 0.5);
  vec3 activeHp = useOuroHead ? oHp : stdHp;
  float activeHeadScale = useOuroHead ? 0.96 : stdHeadScale;
  float mouthOpen = useOuroHead
    ? (0.68 + 0.32 * abs(sin(uBeatPhase * PI)))
    : (0.88 + 0.12 * sin(uBeatPhase * PI));

  vec2 headRes = sdKittenHead(activeHp, furMat, mouthOpen, activeHeadScale, kittenId);
  vec2 res = opSmoothU(vec2(bodyDist, furMat), headRes, 0.075);

  if (wOuro < 0.5) {
    res = opU(res, vec2(pawPadDist, MAT_PAW_PAD));
  }

  if (rainbowDist < res.x) {
    res = vec2(rainbowDist, MAT_RAINBOW);
    if (recordGlobals) {
      gHitRainbowT = localRainbowT;
    }
  } else if (recordGlobals) {
    gHitLocalPos = useOuroHead ? op : tp;
    gHitHeadPos = activeHp / activeHeadScale;
    gHitKittenId = kittenId;
  }

  return res;
}

// ---------------------------------------------------------------------------
// Complete 3D Scene SDF
// ---------------------------------------------------------------------------
vec2 mapScene(vec3 p, bool recordGlobals) {
  vec2 res = vec2(1e5, MAT_SKY);

  // 1) Vibrating Reflective Dream Ocean / Speaker-Cone Floor (0.62 Lipschitz factor prevents grazing stipple!)
  float radialDist = length(p.xz);
  float speakerWave = sin(radialDist * 2.1 - uBeatPhase * PI) * (0.07 + 0.12 * uBass) * uFever
                    + sin(p.x * 1.3 + p.z * 1.1 - uTime * 2.4) * 0.035 * uFever;
  res = opU(res, vec2((p.y - (-1.62 + speakerWave)) * 0.62, MAT_GROUND));

  // 2) Undulating Glossy Rainbow Highway
  float rcx = roadCenterX(p.z);
  float rcy = roadHeightY(p.z);
  vec2 rq = vec2(p.x - rcx, p.y - rcy);
  float roadWidth = 2.18 + 0.18 * sin(p.z * 0.55 - uTime * 2.0) * uFever;
  float edgeRipple = sin(rq.x * 4.5 - uBeatPhase * PI) * 0.035 * uBass * uFever;
  vec2 boxQ = abs(rq - vec2(0.0, edgeRipple)) - vec2(roadWidth, 0.11);
  float dRoad = (length(max(boxQ, 0.0)) + min(max(boxQ.x, boxQ.y), 0.0) - 0.06) * 0.78;
  if (dRoad < res.x) {
    res = vec2(dRoad, MAT_RAINBOW);
    if (recordGlobals) {
      gHitRainbowT = (p.x - rcx) * 0.44 + p.z * 0.18 - uTime * 1.4;
    }
  }

  // 3) THE THREE HERO PHOTOREALISTIC MORPHING KITTENS
  for (int ki = ZERO; ki < 3; ki++) {
    vec2 k = sdMorphingKitten(p, ki, recordGlobals);
    if (k.x < res.x) {
      res = opSmoothU(res, k, 0.05);
    }
  }

  // 4) Repeating Glowing Rainbow Portal Arches
  if (p.z < -2.6 && p.z > -26.0) {
    float archPeriod = 6.5;
    vec3 ap = p;
    ap.z = mod(p.z + uTime * 2.2, archPeriod) - archPeriod * 0.5;
    ap.x -= roadCenterX(p.z);
    ap.y -= roadHeightY(p.z) + 1.15;
    float archPulse = 3.25 + 0.28 * uBass * uFever;
    float dArch = sdTorus(ap.xzy, vec2(archPulse, 0.16 + 0.05 * uMid));
    if (dArch < res.x) {
      res = vec2(dArch, MAT_RAINBOW);
      if (recordGlobals) {
        gHitRainbowT = atan(ap.y, ap.x) / TAU * 2.0 + uTime * 0.85;
      }
    }
  }

  // 5) Floating liquid chrome dream spheres
  for (int i = ZERO; i < 3; i++) {
    float fi = float(i);
    float ang = uTime * (0.45 + fi * 0.12) + fi * 2.09;
    vec3 orbPos = vec3(
      sin(ang) * (4.1 + fi * 0.75),
      1.75 + sin(uBeatPhase * PI * 0.5 + fi * 1.3) * 0.65 + fi * 0.4,
      -4.2 - fi * 2.5 + cos(ang) * 1.5
    );
    float orbR = (0.35 + 0.10 * uBeat * uFever) * (1.0 - fi * 0.08);
    res = opU(res, vec2(sdSphere(p - orbPos, orbR), MAT_CHROME));
  }

  return res;
}

// Ultra-fast approximate SDF for soft shadows & ambient occlusion
float mapFast(vec3 p) {
  float d = p.y + 1.62;
  float rcx = roadCenterX(p.z);
  float rcy = roadHeightY(p.z);
  vec2 rq = abs(vec2(p.x - rcx, p.y - rcy)) - vec2(2.18, 0.14);
  d = min(d, length(max(rq, 0.0)) + min(max(rq.x, rq.y), 0.0));

  for (int ki = ZERO; ki < 3; ki++) {
    d = min(d, length(p - uKittenPos[ki].xyz) - 0.84);
  }
  return d;
}

vec3 calcNormal(vec3 p, float t) {
  float eps = max(0.0016, 0.0009 * t);
  vec3 n = vec3(0.0);
  for (int i = ZERO; i < 4; i++) {
    vec3 e = 0.5773 * (2.0 * vec3(float(((i + 3) >> 1) & 1), float((i >> 1) & 1), float(i & 1)) - 1.0);
    n += e * mapScene(p + e * eps, false).x;
  }
  return normalize(n);
}

float calcSoftShadow(vec3 ro, vec3 rd) {
  float res = 1.0;
  float t = 0.07;
  for (int i = ZERO; i < 12; i++) {
    float h = mapFast(ro + rd * t);
    if (h < 0.003) return 0.16;
    res = min(res, 7.5 * h / t);
    t += clamp(h, 0.08, 0.65);
    if (t > 7.5) break;
  }
  return clamp(res, 0.16, 1.0);
}

float calcAO(vec3 p, vec3 n) {
  float occ = 0.0;
  float sca = 1.0;
  for (int i = ZERO; i < 3; i++) {
    float h = 0.04 + 0.15 * float(i);
    float d = mapFast(p + h * n);
    occ += max(0.0, h - d) * sca;
    sca *= 0.7;
  }
  return clamp(1.0 - 1.8 * occ, 0.22, 1.0);
}

vec3 sampleSky(vec3 rd) {
  float h = clamp(rd.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 zenith  = vec3(0.05, 0.04, 0.18);
  vec3 midSky  = mix(vec3(0.24, 0.11, 0.42), vec3(0.11, 0.30, 0.55), 0.5 + 0.5 * sin(uTime * 0.25));
  vec3 horizon = mix(vec3(0.95, 0.46, 0.58), vec3(0.86, 0.64, 0.38), 0.5 + 0.5 * cos(uTime * 0.33));

  vec3 col = mix(horizon, midSky, smoothstep(0.42, 0.72, h));
  col = mix(col, zenith, smoothstep(0.66, 1.0, h));

  float auroraWave = sin(rd.x * 5.0 + rd.z * 3.0 + uTime * 1.4 + sin(rd.y * 6.0) * 1.4);
  float auroraMask = smoothstep(0.04, 0.42, rd.y) * smoothstep(0.92, 0.28, rd.y);
  vec3 auroraCol = rainbowPalette(rd.x * 0.45 + rd.y * 0.6 - uTime * 0.18);
  col += auroraCol * max(0.0, auroraWave) * auroraMask * (0.34 + 0.42 * uMid * uFever);

  vec3 sunDir = normalize(vec3(0.55, 0.42, -0.72));
  float sunDot = max(dot(rd, sunDir), 0.0);
  col += vec3(1.25, 0.96, 0.72) * pow(sunDot, 20.0) * (0.75 + 0.25 * uBeat);
  col += vec3(2.0, 1.65, 1.35) * pow(sunDot, 160.0);

  vec3 rimDir = normalize(vec3(-0.72, 0.38, 0.55));
  col += vec3(0.45, 0.88, 1.20) * pow(max(dot(rd, rimDir), 0.0), 14.0) * 0.42;

  return col;
}

void shadeKittenFur(
  vec3 localP, vec3 headP, float matId, vec3 n,
  out vec3 albedo, out vec3 perturbedN, out float roughness, out float sheenStrength
) {
  vec3 strandCoord = localP * vec3(38.0, 24.0, 16.0);
  float h0 = noise3(strandCoord);
  float h1 = noise3(strandCoord * 2.0 + vec3(4.2));
  float hairVal = h0 * 0.65 + h1 * 0.35;

  vec3 grad = vec3(
    noise3(strandCoord + vec3(0.16, 0.0, 0.0)) - h0,
    noise3(strandCoord + vec3(0.0, 0.16, 0.0)) - h0,
    noise3(strandCoord + vec3(0.0, 0.0, 0.16)) - h0
  );
  perturbedN = normalize(n + grad * 0.42);

  float stripe = sin(localP.z * 15.0 + noise3(localP * 4.5) * 4.2) * 0.5 + 0.5;
  float foreheadM = smoothstep(0.1, 0.4, headP.y) * smoothstep(0.32, 0.0, abs(headP.x));
  float muzzleWhite = smoothstep(0.24, 0.06, length(headP - vec3(0.0, -0.10, 0.24)));
  float bellyWhite = smoothstep(0.05, -0.25, localP.y) * smoothstep(0.32, 0.0, abs(localP.x));

  if (matId == MAT_FUR_GINGER) {
    vec3 orangeBase = vec3(0.92, 0.48, 0.15);
    vec3 orangeDark = vec3(0.58, 0.22, 0.05);
    vec3 creamBib   = vec3(0.98, 0.93, 0.85);
    albedo = mix(orangeDark, orangeBase, smoothstep(0.22, 0.78, stripe));
    albedo = mix(albedo, orangeDark * 0.85, foreheadM * 0.42 * stripe);
    albedo = mix(albedo, creamBib, clamp(muzzleWhite * 0.92 + bellyWhite * 0.75, 0.0, 1.0));
  } else if (matId == MAT_FUR_CREAM) {
    vec3 creamFur = vec3(0.96, 0.91, 0.84);
    vec3 chocPoint = vec3(0.32, 0.21, 0.15);
    float maskFace = smoothstep(0.34, 0.08, length(headP - vec3(0.0, -0.02, 0.22)));
    float earTipDark = smoothstep(0.28, 0.52, headP.y);
    albedo = mix(creamFur, chocPoint, clamp(maskFace * 0.70 + earTipDark * 0.75, 0.0, 0.84));
  } else {
    vec3 silverLight = vec3(0.80, 0.82, 0.87);
    vec3 charcoal    = vec3(0.24, 0.26, 0.31);
    vec3 whiteBib    = vec3(0.96, 0.97, 0.99);
    albedo = mix(charcoal, silverLight, smoothstep(0.22, 0.75, stripe));
    albedo = mix(albedo, whiteBib, clamp(muzzleWhite * 0.95 + bellyWhite * 0.80, 0.0, 1.0));
  }

  albedo *= 0.86 + 0.28 * hairVal;
  roughness = 0.64;
  sheenStrength = 0.90;
}

vec3 shadeKittenEye(vec3 headP, float matId, vec3 n, vec3 v, float kittenId) {
  vec3 eyeCenter = (matId == MAT_EYE_L)
    ? vec3( 0.160, 0.050, 0.254)
    : vec3(-0.160, 0.050, 0.254);
  vec3 ep = normalize(headP - eyeCenter);

  vec2 irisUV = ep.xy * 1.12;
  float r = length(irisUV);
  float ang = atan(irisUV.y, irisUV.x);

  float pupilWidth = 0.14 + 0.24 * uBass + 0.16 * uBeat * uFever;
  float pupilDist = length(vec2(irisUV.x / pupilWidth, irisUV.y / 0.42));
  float isPupil = smoothstep(0.95, 0.80, pupilDist);

  vec3 irisOuter = vec3(0.06, 0.46, 0.28);
  vec3 irisInner = vec3(0.45, 0.98, 0.50);
  if (kittenId > 0.5 && kittenId < 1.5) {
    irisOuter = vec3(0.08, 0.28, 0.74);
    irisInner = vec3(0.40, 0.88, 1.00);
  } else if (kittenId >= 1.5) {
    irisOuter = vec3(0.58, 0.30, 0.05);
    irisInner = vec3(1.00, 0.84, 0.25);
  }

  float fibers = 0.5 + 0.5 * sin(ang * 24.0 + noise3(vec3(ang * 4.0, r * 10.0, kittenId)) * 3.5);
  vec3 irisCol = mix(irisInner, irisOuter, smoothstep(0.18, 0.74, r)) * (0.76 + 0.48 * fibers);
  irisCol *= smoothstep(0.86, 0.66, r);

  vec3 col = mix(vec3(0.92, 0.90, 0.88), irisCol, smoothstep(0.84, 0.76, r));
  col = mix(col, vec3(0.01, 0.01, 0.015), isPupil);

  vec3 reflDir = reflect(-v, n);
  vec3 envRefl = sampleSky(reflDir);
  float fresnel = 0.06 + 0.94 * pow(1.0 - max(dot(n, v), 0.0), 3.8);

  vec3 keyDir = normalize(vec3(0.55, 0.65, 0.55));
  float catch1 = pow(max(dot(n, normalize(keyDir + v)), 0.0), 170.0) * 3.4;
  vec3 fillDir = normalize(vec3(-0.5, 0.45, 0.75));
  float catch2 = pow(max(dot(n, normalize(fillDir + v)), 0.0), 100.0) * 1.8;

  vec3 rainbowRefl = rainbowPalette(reflDir.x * 0.8 - uTime * 0.9) * 0.42 * (0.6 + 0.5 * uHigh);
  return col * 0.94 + envRefl * fresnel * 0.85 + rainbowRefl * fresnel + vec3(catch1 + catch2);
}

vec3 shadeSurface(vec3 p, vec3 n, vec3 v, float matId, float ao, float shadow) {
  if (matId == MAT_EYE_L || matId == MAT_EYE_R) {
    return shadeKittenEye(gHitHeadPos, matId, n, v, gHitKittenId);
  }

  vec3 keyDir  = normalize(vec3(0.52, 0.70, 0.48));
  vec3 keyCol  = vec3(1.50, 1.38, 1.24) * (0.95 + 0.16 * uBeat);
  vec3 rimDir  = normalize(vec3(-0.68, 0.38, -0.58));
  vec3 rimCol  = mix(vec3(0.48, 0.88, 1.30), rainbowPalette(uTime * 0.25), 0.45 * uFever);
  vec3 bounceCol = rainbowPalette(p.x * 0.24 + p.z * 0.16 - uTime * 1.25) * (0.60 + 0.42 * uBass);

  vec3 albedo = vec3(0.8);
  vec3 emissive = vec3(0.0);
  float roughness = 0.4;
  float sheen = 0.0;
  float sss = 0.0;
  float envReflect = 0.0;
  vec3 reflectTint = vec3(1.0);
  vec3 shadeN = n;

  if (matId == MAT_FUR_GINGER || matId == MAT_FUR_CREAM || matId == MAT_FUR_SILVER) {
    shadeKittenFur(gHitLocalPos, gHitHeadPos, matId, n, albedo, shadeN, roughness, sheen);
    sss = 0.26;
  } else if (matId == MAT_EAR_PINK || matId == MAT_PAW_PAD) {
    albedo = vec3(0.96, 0.52, 0.60);
    roughness = 0.45;
    sss = 0.72;
  } else if (matId == MAT_NOSE) {
    albedo = vec3(0.94, 0.42, 0.50);
    roughness = 0.16;
    envReflect = 0.28;
    sss = 0.35;
  } else if (matId == MAT_MOUTH_IN) {
    albedo = vec3(0.42, 0.08, 0.14);
    roughness = 0.22;
  } else if (matId == MAT_WHISKER) {
    albedo = vec3(0.97, 0.97, 0.99);
    roughness = 0.22;
    sheen = 0.55;
  } else if (matId == MAT_RAINBOW) {
    vec3 rCol = rainbowPalette(gHitRainbowT);
    float liquidRip = noise3(p * 4.2 - vec3(0.0, uTime * 3.2, uTime * 4.2));
    shadeN = normalize(n + vec3(liquidRip - 0.5, 0.0, 0.5 - liquidRip) * 0.14);
    albedo = rCol;
    emissive = rCol * (0.52 + 0.42 * uBeat + 0.28 * uHigh);
    roughness = 0.05;
    envReflect = 0.42;
    reflectTint = mix(vec3(1.0), rCol, 0.35);
  } else if (matId == MAT_GROUND) {
    float ring = sin(length(p.xz) * 4.0 - uBeatPhase * TAU) * 0.5 + 0.5;
    vec3 ringGlow = rainbowPalette(length(p.xz) * 0.12 - uTime * 0.45);
    albedo = vec3(0.09, 0.10, 0.18);
    emissive = ringGlow * pow(ring, 5.5) * (0.22 + 0.38 * uBass * uFever) * exp(-length(p.xz) * 0.075);
    roughness = 0.08;
    envReflect = 0.58;
  } else if (matId == MAT_CHROME) {
    albedo = vec3(0.94, 0.96, 1.0);
    roughness = 0.03;
    envReflect = 0.90;
    reflectTint = mix(vec3(1.0), rainbowPalette(dot(n, v) * 1.4 + uTime * 0.5), 0.38);
  }

  float wrap = (sheen > 0.1) ? 0.40 : 0.05;
  float ndl = clamp((dot(shadeN, keyDir) + wrap) / (1.0 + wrap), 0.0, 1.0);
  float ndv = max(dot(shadeN, v), 0.001);

  vec3 hVec = normalize(keyDir + v);
  float ndh = max(dot(shadeN, hVec), 0.0);
  float specPow = mix(180.0, 12.0, roughness * roughness);
  float fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 4.5);
  float spec = pow(ndh, specPow) * (specPow * 0.10 + 0.45) * (0.35 + 0.65 * fresnel);

  vec3 col = albedo * keyCol * ndl * shadow;
  col += keyCol * spec * shadow * mix(0.85, 0.16, roughness);

  vec3 skyAmb = mix(vec3(0.24, 0.20, 0.36), vec3(0.70, 0.76, 0.98), shadeN.y * 0.5 + 0.5);
  col += albedo * skyAmb * 0.46 * ao;
  col += albedo * bounceCol * max(0.0, -shadeN.y * 0.65 + 0.35) * 0.52 * ao;

  float rimTerm = pow(1.0 - ndv, 2.8);
  float rimLight = max(dot(shadeN, rimDir) * 0.5 + 0.5, 0.0);
  col += albedo * rimCol * rimTerm * (0.42 + sheen * 0.95) * rimLight * ao;

  if (sss > 0.01) {
    float backLit = pow(clamp(dot(v, -keyDir), 0.0, 1.0), 2.8);
    col += vec3(1.0, 0.38, 0.46) * sss * (backLit * 0.8 + rimTerm * 0.4) * ao;
  }

  if (envReflect > 0.01) {
    vec3 reflDir = reflect(-v, shadeN);
    vec3 envCol = sampleSky(reflDir);
    float roadGlow = exp(-abs(p.x - roadCenterX(p.z)) * 0.45) * 0.45;
    envCol += rainbowPalette(p.z * 0.15 - uTime * 1.1) * roadGlow;
    col = mix(col, envCol * reflectTint, clamp(envReflect * (0.25 + 0.75 * fresnel), 0.0, 0.92));
  }

  col += emissive;
  return col;
}

vec3 render(vec3 ro, vec3 rd) {
  float t = 0.0;
  float maxDist = 30.0;
  float matId = MAT_SKY;
  int maxSteps = (uQuality == 0) ? 42 : ((uQuality == 1) ? 62 : 84);

  for (int i = ZERO; i < 84; i++) {
    if (i >= maxSteps) break;
    vec3 p = ro + rd * t;
    // Huge sky early-exit speedup: if ray is above all geometry and heading up, hit sky immediately!
    if (p.y > 4.6 && rd.y > 0.02) break;
    vec2 h = mapScene(p, false);
    if (h.x < 0.0022 * max(1.0, t * 0.7)) {
      vec2 exact = mapScene(p, true);
      matId = exact.y;
      break;
    }
    t += h.x * 0.95;
    if (t > maxDist) break;
  }

  vec3 skyCol = sampleSky(rd);
  if (matId == MAT_SKY) {
    return skyCol;
  }

  vec3 p = ro + rd * t;
  vec3 n = calcNormal(p, t);
  vec3 v = -rd;
  float ao = calcAO(p, n);
  vec3 keyDir = normalize(vec3(0.52, 0.70, 0.48));
  float shadow = calcSoftShadow(p + n * 0.02, keyDir);

  vec3 col = shadeSurface(p, n, v, matId, ao, shadow);

  float fogAmt = 1.0 - exp(-t * t * 0.0017);
  vec3 fogCol = mix(skyCol, rainbowPalette(rd.x * 0.35 - uTime * 0.15) * 0.85 + 0.22, 0.22 * uFever);
  col = mix(col, fogCol, clamp(fogAmt, 0.0, 1.0));

  return col;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution) / min(uResolution.x, uResolution.y);

  float camTime = uTime * 0.26;
  float yaw = sin(camTime) * 0.34 + uCamOrbit.x;
  float pitch = 0.16 + sin(camTime * 0.68) * 0.07 + uCamOrbit.y;
  pitch = clamp(pitch, -0.18, 0.72);

  float beatShake = uBeat * 0.022 * uFever;
  float dist = (4.95 - beatShake * 3.0) * uCamZoom;

  vec3 target = vec3(roadCenterX(-0.20) * 0.45, 0.26 + 0.06 * sin(uBeatPhase * PI * 0.5), -0.20);
  vec3 camOffset = vec3(
    sin(yaw) * cos(pitch),
    sin(pitch),
    cos(yaw) * cos(pitch)
  ) * dist;
  vec3 ro = target + camOffset;
  ro.y += sin(uTime * 28.0) * 0.010 * uBass * uFever;
  ro.x += cos(uTime * 23.0) * 0.008 * uBass * uFever;

  vec3 fwd = normalize(target - ro);
  vec3 right = normalize(cross(fwd, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(right, fwd);

  float focal = 1.52 - uBeat * 0.04 * uFever;
  vec3 rd = normalize(fwd * focal + right * uv.x + up * uv.y);

  vec3 col = render(ro, rd);
  vec3 encoded = col / (1.0 + col * 0.34);
  fragColor = vec4(clamp(encoded, 0.0, 1.0), 1.0);
}
`;

export const BLOOM_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTex;
uniform vec2 uDir;
uniform float uExtract;

const float WEIGHTS[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);

vec3 sampleHDR(vec2 uv) {
  vec3 c = texture(uTex, clamp(uv, 0.001, 0.999)).rgb;
  if (uExtract > 0.5) {
    float b = max(c.r, max(c.g, c.b));
    float soft = smoothstep(0.68, 0.96, b);
    return c * soft;
  }
  return c;
}

void main() {
  vec3 sum = sampleHDR(vUv) * WEIGHTS[0];
  for (int i = 1; i < 5; i++) {
    vec2 off = uDir * float(i) * 2.2;
    sum += sampleHDR(vUv + off) * WEIGHTS[i];
    sum += sampleHDR(vUv - off) * WEIGHTS[i];
  }
  fragColor = vec4(sum, 1.0);
}
`;

export const COMPOSITE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBeat;
uniform float uBass;
uniform float uFever;
uniform float uTime;

vec3 acesFilm(vec3 x) {
  float a = 2.51;
  float b = 0.03;
  float c = 2.43;
  float d = 0.59;
  float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  vec2 centered = vUv - 0.5;
  float dist = length(centered);

  float ca = (0.0018 + 0.0065 * uBeat * uFever + 0.0026 * uBass * uFever) * dist * dist;
  vec2 caDir = centered * ca * 4.0;

  vec3 s;
  s.r = texture(uScene, clamp(vUv + caDir, 0.001, 0.999)).r;
  s.g = texture(uScene, vUv).g;
  s.b = texture(uScene, clamp(vUv - caDir, 0.001, 0.999)).b;

  vec3 sceneHDR = s / max(vec3(0.08), 1.0 - s * 0.30);
  vec3 bloomCol = texture(uBloom, vUv).rgb;

  vec3 hdr = sceneHDR + bloomCol * (0.46 + 0.24 * uBeat * uFever);
  vec3 col = acesFilm(hdr * 1.04);

  float vig = 1.0 - smoothstep(0.46, 1.08, dist) * 0.30;
  col *= vig;

  float grain = fract(sin(dot(vUv * 800.0 + uTime * 17.0, vec2(12.9898, 78.233))) * 43758.5453);
  col += (grain - 0.5) * 0.014;

  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(col, 1.0);
}
`;
