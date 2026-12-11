/** Particle nebula: each point blends between a spiral disk (sign-in) and a halo around the avatar (home). */
export const particleVertex = /* glsl */ `
attribute vec3 aDisk;
attribute vec3 aRing;
attribute vec4 aSeed;
uniform float uTime;
uniform float uMorph;
uniform float uCollapse;
uniform float uFlash;
uniform float uYaw;
uniform float uPitch;
uniform float uTilt;
uniform float uRingScale;
uniform float uDiskScale;
uniform float uSize;
uniform float uPixelRatio;
uniform float uOpacity;
uniform float uLight;
uniform float uDim;
uniform vec4 uDimRect;
uniform vec3 uDiskCenter;
uniform vec3 uRingCenter;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform vec3 uColorC;
varying vec3 vColor;
varying float vAlpha;

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

void main() {
  vec3 d = aDisk * uDiskScale;
  float r = length(d.xz);
  d.xz = rot(uTime * 0.06 / (0.35 + r * 0.22) + uYaw) * d.xz;
  d.yz = rot(uTilt + uPitch) * d.yz;
  d += uDiskCenter;

  vec3 g = aRing * uRingScale;
  g.xy = rot(uTime * (0.025 + 0.05 * aSeed.y) * (aSeed.z > 0.5 ? 1.0 : -0.6) + uYaw * 0.4) * g.xy;
  g.yz = rot(uPitch * 0.5) * g.yz;
  g += uRingCenter;

  vec3 p = mix(d, g, uMorph);
  p += 0.07 * vec3(sin(uTime * 0.55 + aSeed.z * 40.0), cos(uTime * 0.47 + aSeed.x * 31.0), sin(uTime * 0.39 + aSeed.y * 23.0));

  vec3 c = mix(uDiskCenter, uRingCenter, uMorph);
  vec3 off = p - c;
  off.xy = rot(uCollapse * (2.5 + aSeed.x * 2.0)) * off.xy;
  p = c + off * (1.0 - uCollapse * 0.93);

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float size = uSize * (0.35 + aSeed.w * aSeed.w * 1.7) * (1.0 + uFlash * 1.2);
  gl_PointSize = size * uPixelRatio * (10.0 / -mv.z);

  float t = aSeed.x;
  vColor = t < 0.5 ? mix(uColorA, uColorB, t * 2.0) : mix(uColorB, uColorC, (t - 0.5) * 2.0);
  // The galaxy core burns white-hot; the avatar ring keeps its own colours.
  float core = smoothstep(1.4, 0.0, r) * (1.0 - uMorph) * (1.0 - uLight);
  vColor = mix(vColor, vec3(1.0, 0.94, 0.84), core * 0.8);
  vColor += uFlash * 0.45;
  float twinkle = 0.75 + 0.25 * sin(uTime * (0.7 + aSeed.y * 1.8) + aSeed.z * 30.0);
  // Day look: no spiral dust, only a sparse ring of light around the avatar.
  float keep = mix(1.0 - uLight, 1.0, uMorph);
  keep *= mix(1.0, step(aSeed.w, 0.7), uLight);
  // Fade particles behind the sign-in poster text so it stays readable.
  vec2 sp = gl_Position.xy / gl_Position.w * 0.5 + 0.5;
  float inX = smoothstep(uDimRect.x - 0.03, uDimRect.x + 0.01, sp.x) * smoothstep(uDimRect.z + 0.03, uDimRect.z - 0.01, sp.x);
  float inY = smoothstep(uDimRect.y - 0.04, uDimRect.y + 0.01, sp.y) * smoothstep(uDimRect.w + 0.04, uDimRect.w - 0.01, sp.y);
  keep *= 1.0 - uDim * (1.0 - uMorph) * inX * inY * 0.7;
  vAlpha = uOpacity * twinkle * keep;
}
`

export const particleFragment = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, d);
  gl_FragColor = vec4(vColor, a * sqrt(a) * vAlpha);
}
`

/** Full-screen sky: gas nebula with stars at night and dawn/dusk, a sea of clouds by day. */
export const skyVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

export const skyFragment = /* glsl */ `
uniform float uTime;
uniform float uStrength;
uniform float uQuality;
uniform float uLight;
uniform float uStars;
uniform float uFlash;
uniform vec2 uAspect;
uniform vec2 uPointer;
uniform vec3 uA;
uniform vec3 uB;
uniform vec3 uC;
uniform vec3 uSky0;
uniform vec3 uSky1;
uniform vec3 uSky2;
uniform vec3 uShade;
uniform vec3 uRim;
varying vec2 vUv;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}

void main() {
  vec2 uv = vUv;
  vec2 p = (uv - 0.5) * uAspect + uPointer * 0.04;
  float t = uTime * 0.03;
  vec3 sky = uv.y > 0.5 ? mix(uSky1, uSky0, (uv.y - 0.5) * 2.0) : mix(uSky2, uSky1, uv.y * 2.0);

  vec3 color = sky;

  if (uLight < 0.99) {
    // Domain-warped noise gives long, drifting wisps instead of round blobs.
    vec2 q = vec2(fbm(p * 1.1 + vec2(0.0, t)), fbm(p * 1.1 + vec2(5.2, 1.3) - t));
    vec2 r = q;
    if (uQuality > 0.5) {
      r = vec2(fbm(p * 1.6 + 3.0 * q + vec2(1.7, 9.2) + t * 0.7), fbm(p * 1.6 + 3.0 * q + vec2(8.3, 2.8) - t * 0.5));
    }
    float f = fbm(p * 1.4 + 3.2 * r);
    float dens = smoothstep(0.28, 0.78, f);
    float ridge = pow(1.0 - abs(2.0 * fbm(p * 3.0 + 2.5 * r + t) - 1.0), 3.0);
    vec3 neb = mix(uA, uB, smoothstep(0.25, 0.75, q.x));
    neb = mix(neb, uC, smoothstep(0.4, 0.85, r.y) * 0.85);
    // Keep the middle of the screen (where the text sits) calmer.
    float mid = length((uv - vec2(0.5, 0.42)) * vec2(uAspect.x * 0.55, 1.0));
    float mask = mix(0.55, 1.0, smoothstep(0.1, 0.75, mid));
    float glow = (dens * 0.21 + ridge * dens * 0.2) * mask * uStrength * (1.0 + uFlash * 0.8);
    vec3 dark = sky + neb * glow;

    vec2 g = uv * vec2(uAspect.x, 1.0) * 70.0;
    vec2 id = floor(g);
    vec2 fr = fract(g) - 0.5;
    float h = hash(id);
    vec2 jitter = (vec2(hash(id + 3.1), hash(id + 7.7)) - 0.5) * 0.6;
    float star = step(0.975, h) * smoothstep(0.2, 0.0, length(fr - jitter)) * (0.55 + 0.45 * sin(uTime * (0.5 + h * 2.0) + h * 60.0));
    dark += vec3(1.0, 0.97, 0.9) * star * (1.0 - dens * 0.7) * uStars;
    color = dark;
  }

  if (uLight > 0.01) {
    // Clear sky with a warm glow at the upper left; the clouds themselves are 3D particles (see cloud shaders).
    vec3 day = sky + vec3(1.0) * 0.3 * smoothstep(0.75, 0.0, length((uv - vec2(0.18, 0.92)) * vec2(uAspect.x * 0.7, 1.0)));
    day += uRim * 0.2 * smoothstep(0.45, 0.0, uv.y);
    color = uLight > 0.99 ? day : mix(color, day, uLight);
  }

  gl_FragColor = vec4(color, 1.0);
}
`

/** Daytime cumulus: soft camera-facing puffs, drawn far to near, lit from the upper left. */
export const cloudVertex = /* glsl */ `
attribute vec4 aCloud;
attribute vec4 aSeed;
attribute float aSpan;
uniform float uTime;
varying vec2 vUv;
varying vec4 vSeed;

void main() {
  vUv = uv;
  vSeed = aSeed;
  // Nearer layers drift faster; each layer wraps around a span wider than the screen at its depth.
  float x = mod(aCloud.x + uTime * mix(0.12, 0.4, aSeed.w) + aSpan * 0.5, aSpan) - aSpan * 0.5;
  vec4 mv = modelViewMatrix * vec4(x, aCloud.y, aCloud.z, 1.0);
  mv.xy += position.xy * aCloud.w;
  gl_Position = projectionMatrix * mv;
}
`

export const cloudFragment = /* glsl */ `
uniform float uOpacity;
uniform vec3 uTop;
uniform vec3 uShade;
uniform vec3 uRim;
uniform vec3 uHaze;
varying vec2 vUv;
varying vec4 vSeed;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

void main() {
  vec2 c = vUv - 0.5;
  float d = length(c) * 2.0;
  // A ragged, fluffy edge: the radial falloff is bent by two octaves of per-puff noise.
  float n = noise(c * 5.0 + vSeed.xy * 40.0) * 0.6 + noise(c * 11.0 + vSeed.yx * 17.0) * 0.4;
  float alpha = smoothstep(0.95, 0.25, d + (n - 0.5) * 0.55) * smoothstep(1.0, 0.82, d);

  // Light comes from the upper left; puffs high in their cloud are brighter than the flat underside.
  float side = dot(c / (length(c) + 0.0001), vec2(-0.6, 0.8));
  float lit = clamp(0.72 + side * d * 0.5 + (vSeed.z - 0.45) * 0.7, 0.0, 1.0);
  vec3 color = mix(uShade, uTop, lit);
  color += uRim * pow(max(side, 0.0), 2.0) * smoothstep(0.45, 0.95, d) * 0.3;
  color = mix(color, uHaze, (1.0 - vSeed.w) * 0.4);

  gl_FragColor = vec4(color, alpha * uOpacity * mix(0.4, 0.75, vSeed.w));
}
`
