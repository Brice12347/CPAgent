'use client';

import { useEffect, useRef, useState } from 'react';
import { FRAGMENT, VERTEX } from './sky-shader.ts';
import styles from './sky.module.css';

/** Clouds are soft, so the sky is drawn small and scaled up. This also keeps phones cool. */
const MAX_PIXELS = 420_000;
const FRAME_MS = 1000 / 30;
/** Where in the weather the sky starts. The still pictures in public/ were taken at this moment. */
const START = 810;

/**
 * A sky with drifting clouds that fills its nearest positioned parent. The words over it go in an
 * element marked data-sky-clear: the clouds thin out behind it.
 *
 * `centered` says the words are in the middle, where the still pictures leave room for them. Anywhere
 * else the still picture is darkened until the live sky has made room.
 *
 * With `moving` false, or when the visitor prefers reduced motion, one frame is drawn and kept. A
 * still picture of the same sky shows before the script runs and wherever WebGL is missing.
 */
export function Sky({ moving, centered = false }: { moving: boolean; centered?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = canvas?.parentElement?.parentElement;
    if (!canvas || !host) return;
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' });
    const set = gl && prepare(gl);
    if (!gl || !set) return;

    const words = host.querySelector('[data-sky-clear]');
    // On the landing page the bar sits outside the sky's parent, so look in the whole page.
    const bar = document.querySelector('header');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let time = START;
    let last = 0;
    let frame = 0;
    let onScreen = true;

    const draw = () => {
      gl.uniform1f(set.time, time);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const measure = () => {
      const box = canvas.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return;
      const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (box.width * box.height)));
      canvas.width = Math.round(box.width * scale);
      canvas.height = Math.round(box.height * scale);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(set.size, canvas.width, canvas.height);
      gl.uniform1f(set.bar, 64 * scale);
      const name = bar?.firstElementChild?.getBoundingClientRect();
      const link = bar?.lastElementChild?.getBoundingClientRect();
      gl.uniform2f(set.ends, ((name?.right ?? 0) - box.left + 8) * scale, ((link?.left ?? box.right) - box.left - 8) * scale);
      const w = words?.getBoundingClientRect();
      if (w) {
        const pad = 12;
        gl.uniform4f(set.clear, (w.left - box.left - pad) * scale, (box.bottom - w.bottom - pad) * scale, (w.right - box.left + pad) * scale, (box.bottom - w.top + pad) * scale);
      } else {
        gl.uniform4f(set.clear, -1, -1, -1, -1);
      }
      draw();
    };

    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      if (now - last < FRAME_MS - 2) return;
      // A long gap means the tab was away: carry on from the same sky rather than jump.
      time += Math.min(now - last, 100) / 1000;
      last = now;
      draw();
    };
    const update = () => {
      cancelAnimationFrame(frame);
      if (moving && onScreen && !document.hidden && !reduced.matches) {
        last = performance.now();
        frame = requestAnimationFrame(loop);
      }
    };

    const lost = () => {
      cancelAnimationFrame(frame);
      setReady(false);
    };
    const resize = new ResizeObserver(measure);
    resize.observe(canvas);
    if (words) resize.observe(words);
    // The link at the end of the bar changes length when a visitor turns out to be signed in.
    if (bar?.lastElementChild) resize.observe(bar.lastElementChild);
    const seen = new IntersectionObserver(([entry]) => {
      onScreen = entry?.isIntersecting ?? true;
      update();
    });
    seen.observe(canvas);
    document.addEventListener('visibilitychange', update);
    reduced.addEventListener('change', update);
    canvas.addEventListener('webglcontextlost', lost);

    measure();
    setReady(true);
    update();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      seen.disconnect();
      document.removeEventListener('visibilitychange', update);
      reduced.removeEventListener('change', update);
      canvas.removeEventListener('webglcontextlost', lost);
    };
  }, [moving]);

  return (
    <div className={styles.sky} data-dim={!centered && !ready ? true : undefined} aria-hidden="true">
      <picture>
        <source media="(max-width: 760px)" srcSet="/sky-tall.webp" />
        <img className={styles.still} src="/sky-wide.webp" alt="" />
      </picture>
      <canvas ref={canvasRef} className={styles.live} data-ready={ready} />
    </div>
  );
}

/** Compiles the shader and uploads the noise. Returns null if the device cannot run it. */
function prepare(gl: WebGLRenderingContext) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  // One triangle that covers the whole canvas.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'a_position');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 256, 256, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, noisePixels());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  return {
    size: gl.getUniformLocation(program, 'u_size'),
    time: gl.getUniformLocation(program, 'u_time'),
    clear: gl.getUniformLocation(program, 'u_clear'),
    bar: gl.getUniformLocation(program, 'u_bar'),
    ends: gl.getUniformLocation(program, 'u_ends'),
  };
}

/** The same random grain on every visit, so the sky always opens on the same clouds. */
function noisePixels(): Uint8Array {
  const pixels = new Uint8Array(256 * 256);
  let seed = 7216;
  for (let i = 0; i < pixels.length; i++) {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    pixels[i] = (x ^ (x >>> 14)) & 255;
  }
  return pixels;
}
