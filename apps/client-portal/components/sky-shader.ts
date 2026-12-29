/**
 * The sky, drawn on the graphics card: a blue gradient, high thin cloud, and cumulus that drift and
 * slowly change shape. Everything is computed from noise, so no photograph is involved.
 *
 * u_clear is the box the words sit in, in pixels from the bottom left. Clouds thin out inside it and
 * its brightness is capped, so white text on it always keeps at least 4.5:1 contrast. u_ends is where
 * the name in the top bar stops and the link at the other end begins.
 */
export const VERTEX = `
attribute vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }
`;

export const FRAGMENT = `
precision highp float;
uniform sampler2D u_noise;
uniform vec2 u_size;
uniform float u_time;
uniform vec4 u_clear;
uniform float u_bar;
uniform vec2 u_ends;

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return texture2D(u_noise, (i + f + 0.5) / 256.0).r;
}

const mat2 TURN = mat2(0.80, 0.60, -0.60, 0.80);

// Each finer layer moves a little faster than the last, so clouds change shape as they travel.
float fbm(vec2 p, float t) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 6; i++) {
    sum += amp * noise(p);
    p = TURN * p * 2.03 + vec2(0.31, 0.17) * t;
    amp *= 0.5;
  }
  return sum;
}

float cloud(vec2 p, float t) {
  // Turned, so the squares of the noise never line up with the edges of the window.
  p = TURN * p;
  float shape = noise(p * 0.55 + 3.7) * 0.34;
  return fbm(p * 1.5, t) + shape;
}

float luminance(vec3 c) { return dot(pow(c, vec3(2.2)), vec3(0.2126, 0.7152, 0.0722)); }

void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  float aspect = u_size.x / u_size.y;

  float wide = smoothstep(0.7, 1.3, aspect);
  // Looking up at a slant: clouds are large overhead and small towards the horizon.
  float depth = 1.0 / (uv.y * 0.8 + 0.7);
  // On tall screens the clouds are drawn smaller, so whole ones fit above the words.
  vec2 p = vec2((uv.x - 0.5) * aspect * depth, depth * 1.75) * mix(3.3, 1.9, wide);
  float t = u_time;
  p.x -= t * 0.011;

  // How close this point is to the words, 1 behind them and fading out over a wide distance, so the
  // open patch of sky has no visible edge. The noise makes the distance uneven, so clouds never stop
  // along a straight line.
  float middleX = (u_clear.x + u_clear.z) * 0.5 / u_size.x;
  float outside = max(gl_FragCoord.y - u_clear.w, u_clear.y - gl_FragCoord.y) / u_size.y;
  float uneven = 0.5 + noise(p * 1.7 + 5.0);
  vec2 away = max(max(u_clear.xy - gl_FragCoord.xy, gl_FragCoord.xy - u_clear.zw), 0.0);
  float reach = min(u_size.x, u_size.y);
  float words = 1.0 - smoothstep(0.0, mix(0.21, 0.32, wide) * reach, length(away) * uneven);
  // The blue behind them deepens over a longer distance than the clouds need, so it has no edge.
  float deepen = 1.0 - smoothstep(0.0, mix(0.34, 0.62, wide) * reach, length(away) * mix(1.0, uneven, 0.35));
  // The same around the name at the top left and the link at the top right. On a phone they are so
  // close together that they count as one.
  float below = max(u_size.y - u_bar * 0.85 - gl_FragCoord.y, 0.0);
  float left = max(gl_FragCoord.x - u_ends.x, 0.0);
  float right = max(u_ends.y - gl_FragCoord.x, 0.0);
  float bar = 1.0 - smoothstep(0.0, u_bar * mix(1.7, 2.4, wide), length(vec2(min(left, right) * wide, below)) * uneven);
  float calm = max(words, bar);

  vec3 zenith = vec3(0.050, 0.205, 0.440);
  vec3 middle = vec3(0.110, 0.355, 0.610);
  vec3 low = vec3(0.420, 0.635, 0.790);
  vec3 sky = mix(middle, zenith, smoothstep(0.30, 1.0, uv.y));
  sky = mix(low, sky, smoothstep(-0.12, 0.40, uv.y));
  sky = mix(sky, vec3(0.095, 0.320, 0.560), 0.85 * deepen);

  // High thin cloud, stretched by the wind.
  float high = fbm(vec2(p.x * 0.55 + p.y * 0.35, p.y * 1.9 - p.x * 0.2) * 1.3 + 11.0, t * 0.02);
  high = smoothstep(0.46, 0.80, high) * 0.34 * (1.0 - 0.75 * calm);
  sky = mix(sky, vec3(0.80, 0.87, 0.92), high);

  // Cumulus: bend the noise by itself for billows, then light it from the upper right.
  vec2 bend = vec2(noise(p * 2.1 + 1.3), noise(p * 2.1 + 9.1)) - 0.5;
  vec2 q = p + bend * 0.34;
  float drift = t * 0.016;
  float d = cloud(q, drift);
  float toSun = cloud(q + vec2(0.085, -0.075), drift);
  // Clouds gather in the open part of the sky, which on wide screens is whatever lies to the side of
  // the words: both sides when they are centred, the right when they are at the left. On phones it is
  // above and below them. They thin out near the words. Changing how dense they are, not how bright,
  // means they break up along their own edges instead of fading.
  float gather = mix(0.105, 0.055, wide) * mix(smoothstep(0.0, 0.12, outside), smoothstep(0.12, 0.42, abs(uv.x - middleX)), wide);
  float body = smoothstep(0.655, 0.83, d + gather - 0.26 * calm);
  float lit = clamp(0.62 + (d - toSun) * 3.4 - (d - 0.78) * 0.55, 0.0, 1.0);
  vec3 shade = mix(vec3(0.42, 0.53, 0.65), vec3(0.66, 0.70, 0.74), uv.y);
  vec3 sun = vec3(0.985, 0.945, 0.880);
  // Dimmed clouds turn blue, as if seen through haze, rather than grey.
  shade = mix(shade, vec3(0.20, 0.42, 0.66), calm * calm);
  sun = mix(sun, vec3(0.44, 0.63, 0.83), calm * calm);
  vec3 col = mix(sky, mix(shade, sun, lit), body * 0.97 * (1.0 - 0.5 * calm * calm));

  // Behind the words brightness levels off below 0.16, whatever the clouds do, which keeps white text
  // above 4.5:1. The limit bends gradually, so it never draws an edge of its own.
  float l = luminance(col);
  float capped = 0.158 * (1.0 - exp(-l / 0.158));
  float goal = mix(l, capped, smoothstep(0.1, 0.95, calm));
  col *= pow(goal / max(l, 0.0001), 1.0 / 2.2);

  // A grain too fine to see keeps the gradient from banding.
  col += (texture2D(u_noise, gl_FragCoord.xy / 256.0).r - 0.5) / 200.0;
  gl_FragColor = vec4(col, 1.0);
}
`;
