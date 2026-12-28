import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import type { ExpoWebGLRenderingContext } from 'expo-gl';
import { WaveIcon } from './WaveIcon';

let GLView: typeof import('expo-gl').GLView | undefined;
try { GLView = require('expo-gl').GLView; } catch { /* Older native builds show the plain dark surface. */ }
let webGLAvailable: boolean | undefined;

function canDrawLight() {
  if (!GLView) return false;
  if (Platform.OS !== 'web') return true;
  if (typeof document === 'undefined') return false;
  if (webGLAvailable !== undefined) return webGLAvailable;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    webGLAvailable = Boolean(gl);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { webGLAvailable = false; }
  return webGLAvailable;
}

/** resting: a thin still line. listening/speaking: the line jumps with the voice.
 * thinking: the light gathers into a dot, then opens into a turning ring. */
export type LiveMood = 'resting' | 'listening' | 'thinking' | 'speaking';

const vertex = `
attribute vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`;
// A dark glass bar with a band of light across it. The band lies between two
// moving curves. Five samples from red to violet each bend a little more than
// the last: they add up to white in the middle and split into prism colours
// along the edges. Loudness enters in the middle and travels outwards, so each
// syllable runs along the band; the rim of the bar glows with it. Every
// multiple of time is a tenth, so the motion repeats seamlessly after CYCLE.
const fragment = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 size;
uniform float scale;
uniform float time;
uniform float energy;
uniform float busy;
uniform float warmth;
uniform float radius;
uniform vec2 extent;
uniform vec3 band;
uniform vec4 recent;
uniform vec4 older;
const float TURN = 6.2831853;

float bell(float x) { return exp(-x*x); }

// Loudness on its way from the middle (0) to the ends (1).
float heard(float away) {
  vec4 near = max(vec4(0.0), 1.0 - abs(away*7.0 - vec4(0.0, 1.0, 2.0, 3.0)));
  vec4 far = max(vec4(0.0), 1.0 - abs(away*7.0 - vec4(4.0, 5.0, 6.0, 7.0)));
  return dot(near, recent) + dot(far, older);
}

float light(vec2 p, float loud, float bend, float reach) {
  float along = p.x / (band.x*reach);
  float room = max(0.0, 1.0 - along*along);
  if (room <= 0.0) return 0.0;
  float taper = pow(room, 1.5);
  float x = along + bend*.030;
  float swell = band.z * (.050 + .95*loud) * mix(1.0, .22, 1.0 - reach);
  // The two curves mirror each other loosely, so they open and cross around the middle.
  float a = swell*taper*(sin(x*7.4 + time*2.3)*.58 + sin(x*13.0 - time*3.1 + 1.0)*.38 + .20);
  float b = swell*taper*(sin(x*6.6 + time*2.3 + 2.7 + .6*sin(time*.4))*.58 + sin(x*12.0 + time*2.7 + 4.0)*.38 - .20);
  a += bend*(.45 + .050*swell); b += bend*(.45 + .050*swell);
  float top = max(a, b), bottom = min(a, b), thick = top - bottom;
  float soft = .7 + .05*swell;
  float body = smoothstep(bottom - soft, bottom + soft, p.y) * (1.0 - smoothstep(top - soft, top + soft, p.y));
  float across = clamp((p.y - bottom) / max(thick, .8), 0.0, 1.0);
  // Each sheet is bright along one curve and thins out towards the other; the sides swap where they cross.
  float lean = smoothstep(-1.0, 1.0, (a - b) / (1.0 + .25*swell));
  float sheet = mix(pow(1.0 - across, 1.6), pow(across, 1.6), lean);
  float core = bell(along/.70);
  float fold = bell((a - b) / (1.2 + .16*swell)) * bell((p.y - (a + b)*.5) / (1.0 + .04*swell));
  float edge = bell((p.y - mix(bottom, top, lean)) / (.85 + .035*swell));
  float haze = exp(-abs(p.y - (a + b)*.5) / (2.4 + swell*.40)) * (.08 + .30*loud) * core * smoothstep(0.0, .35, taper);
  return (body*(.10 + .95*sheet) + edge*.55 + fold*.60)*mix(.45, 1.10, core)*smoothstep(0.0, .45, taper) + haze;
}

float dots(vec2 p, float open) {
  float ring = 8.6*open;
  float shine = 0.0;
  for (int i = 0; i < 8; i++) {
    float turn = float(i)/8.0;
    float angle = TURN*turn - time*.6;
    float dotSize = mix(3.4, 1.1 + 1.35*(.5 + .5*sin(TURN*turn + time*3.2)), open);
    float away = length(p - ring*vec2(cos(angle), sin(angle))) - dotSize;
    shine = max(shine, 1.0 - smoothstep(-.5, .6, away));
    shine = max(shine, .38*exp(-max(away, 0.0)/2.6));
  }
  return shine;
}

// Orange, rose, violet and blue drift around the rim.
vec3 hue(float turn) {
  vec4 w = pow(.5 + .5*cos(TURN*(turn - vec4(0.0, .25, .50, .75))), vec4(3.0));
  return (w.x*vec3(1.0, .56, .20) + w.y*vec3(1.0, .30, .52) + w.z*vec3(.62, .36, 1.0) + w.w*vec3(.22, .56, 1.0)) / (w.x + w.y + w.z + w.w);
}

void main() {
  vec2 p = (gl_FragCoord.xy - size*.5) / scale;
  vec2 q = abs(p) - extent + radius;
  float inside = radius - length(max(q, 0.0)) - min(max(q.x, q.y), 0.0);
  float cover = clamp(inside*scale + .5, 0.0, 1.0);
  vec2 place = p / extent;
  float turn = atan(place.y, place.x)/TURN + time*.1 + .06*sin(time*.3 + place.x*2.0);
  vec3 tint = mix(hue(turn), hue(turn + .12)*vec3(1.08, .86, .78), warmth*.55);
  float calm = 1.0 - .55*busy;
  float glow = (.14 + 1.05*energy)*calm;
  if (cover <= 0.0) {
    // Light that leaves the bar and falls on the page.
    float spill = glow * .46 * exp(inside/(4.0 + 6.0*energy)) * smoothstep(-MARGIN, -MARGIN*.45, inside);
    gl_FragColor = vec4(tint*spill, spill*.85);
    return;
  }

  float gather = smoothstep(0.0, .55, busy);
  float open = smoothstep(.45, 1.0, busy);
  vec2 centre = p - vec2(0.0, band.y);
  float reach = mix(1.0, .05, gather);
  float loud = heard(min(1.0, abs(centre.x)/band.x)) * (1.0 - gather);
  vec3 shine = light(centre, loud, -1.0, reach)*vec3(.44, .04, .05)
    + light(centre, loud, -.5, reach)*vec3(.34, .27, .02)
    + light(centre, loud, 0.0, reach)*vec3(.12, .38, .15)
    + light(centre, loud, .5, reach)*vec3(.02, .26, .36)
    + light(centre, loud, 1.0, reach)*vec3(.08, .05, .42);
  float side = centre.x/band.x;
  vec3 tone = .88 + .12*cos(TURN*(side*.40 + time*.1 + vec3(.02, .36, .70)));
  shine *= 1.12 * mix(tone, vec3(1.06, .92, .80), warmth*.6) * (1.0 - gather*gather);
  shine += vec3(dots(centre, open) * smoothstep(.30, .60, busy));
  // Colour gathers behind a loud band and along the inner rim.
  shine += hue(.12 + side*.30 + time*.1) * bell(centre.y/(band.z*.95)) * bell(side/.62) * .20*loud;
  shine += tint * exp(-max(inside, 0.0)/(3.0 + 7.0*energy)) * .62*glow;
  float lit = .55 + .45*place.y;
  shine += mix(vec3(1.0), tint, clamp(glow, 0.0, .85)) * bell((inside - .7)/.75) * (.16 + .16*lit + .75*glow);

  vec3 glass = mix(vec3(.043, .043, .050), vec3(.082, .082, .094), smoothstep(-1.0, 1.0, place.y));
  vec3 colour = 1.0 - (1.0 - glass)*(1.0 - min(shine, vec3(1.0)));
  gl_FragColor = vec4(colour, 1.0) * cover;
}
`;
const CYCLE = Math.PI * 20;
/** How far the glow reaches outside the bar, in points. */
const MARGIN = 20;
const NUMBERS = ['time', 'energy', 'busy', 'warmth', 'radius'] as const;
type Frame = Record<typeof NUMBERS[number], number> & {
  extent: [number, number];
  /** Half the length of the band, its height above the middle of the bar and its largest swing. */
  band: [number, number, number];
  heard: number[];
};

function createRenderer(gl: ExpoWebGLRenderingContext) {
  function shader(kind: number, source: string) {
    const handle = gl.createShader(kind);
    if (!handle) return null;
    gl.shaderSource(handle, source);
    gl.compileShader(handle);
    if (gl.getShaderParameter(handle, gl.COMPILE_STATUS)) return handle;
    gl.deleteShader(handle);
    return null;
  }
  const v = shader(gl.VERTEX_SHADER, vertex);
  const f = shader(gl.FRAGMENT_SHADER, fragment.replaceAll('MARGIN', MARGIN.toFixed(1)));
  const program = gl.createProgram();
  if (!(v && f && program)) {
    if (v) gl.deleteShader(v);
    if (f) gl.deleteShader(f);
    if (program) gl.deleteProgram(program);
    return null;
  }
  gl.attachShader(program, v);
  gl.attachShader(program, f);
  gl.linkProgram(program);
  gl.deleteShader(v); gl.deleteShader(f);
  const buffer = gl.getProgramParameter(program, gl.LINK_STATUS) ? gl.createBuffer() : null;
  if (!buffer) { gl.deleteProgram(program); return null; }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const point = gl.getAttribLocation(program, 'position');
  gl.enableVertexAttribArray(point);
  gl.vertexAttribPointer(point, 2, gl.FLOAT, false, 0, 0);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const size = at('size'), scale = at('scale');
  const numbers = NUMBERS.map(name => [name, at(name)] as const);
  const extent = at('extent'), band = at('band'), recent = at('recent'), older = at('older');
  return {
    draw(layoutWidth: number, frame: Frame) {
      const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
      if (!width || !height || !layoutWidth) return;
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(size, width, height);
      gl.uniform1f(scale, width / layoutWidth);
      for (const [name, place] of numbers) gl.uniform1f(place, frame[name]);
      gl.uniform2f(extent, ...frame.extent);
      gl.uniform3f(band, ...frame.band);
      const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = frame.heard;
      gl.uniform4f(recent, a, b, c, d); gl.uniform4f(older, e, f, g, h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.endFrameEXP();
    },
    destroy() { gl.deleteBuffer(buffer); gl.deleteProgram(program); },
  };
}

const TEMPO = { resting: .5, listening: 1, thinking: 1, speaking: 1.1 };
/** Points along the band, and the time loudness takes from one to the next. */
const POINTS = 8, STEP_MS = 42;

/** The glass of the Live bar: fills its parent, with a glow around it. */
export function LiveLight({ mood, animate, level, energy = 0, radius, band }: {
  mood: LiveMood;
  animate: boolean;
  /** Loudness of whoever is talking, from 0 to 1. Read every frame, so it stays outside React state. */
  level: RefObject<number>;
  /** Amount of light when there is no voice to follow. */
  energy?: number;
  radius: number;
  /** Where the band lies: middle and largest swing in points from the top, and the space left at each end. */
  band: { y: number; swing: number; ends: number };
}) {
  const renderer = useRef<ReturnType<typeof createRenderer>>(null);
  const params = useRef({ mood, animate, level, energy, radius, band });
  const frame = useRef(0);
  const layout = useRef({ width: 0, height: 0 });
  const foreground = useRef(AppState.currentState !== 'background');
  const state = useRef({ last: 0, time: 4.2, energy, busy: Number(mood === 'thinking'), warmth: 0, heard: new Array<number>(POINTS).fill(energy), past: [] as { at: number; energy: number }[] });
  const update = useCallback(function update(now: number) {
    frame.current = 0;
    const { width, height } = layout.current;
    if (!renderer.current || !foreground.current || !width) return;
    const { mood, animate, level, energy: base, radius, band } = params.current;
    const light = state.current;
    const delta = animate ? Math.min(.07, (now - (light.last || now)) / 1000) : 0;
    light.last = now;
    const voice = animate && (mood === 'listening' || mood === 'speaking') ? level.current : 0;
    // Ease by elapsed time, so 60 Hz and 120 Hz screens move alike.
    const ease = (from: number, to: number, seconds: number) => animate ? from + (to - from) * (1 - Math.exp(-delta / seconds)) : to;
    const target = Math.max(base, voice);
    // Up at once with a syllable, down before the next one.
    light.energy = ease(light.energy, target, target > light.energy ? .032 : .12);
    light.busy = ease(light.busy, Number(mood === 'thinking'), mood === 'thinking' ? .20 : .11);
    light.warmth = ease(light.warmth, Number(mood === 'speaking'), .30);
    // A louder voice also moves faster.
    light.time = (light.time + delta * TEMPO[mood] * (1 + .5 * light.energy)) % CYCLE;
    light.past.unshift({ at: now, energy: light.energy });
    while (light.past.length > 2 && now - light.past.at(-2)!.at > POINTS * STEP_MS) light.past.pop();
    let index = 0;
    for (let point = 0; point < POINTS; point++) {
      const at = now - point * STEP_MS;
      while (index < light.past.length - 1 && light.past[index]!.at > at) index++;
      const older = light.past[index]!, newer = light.past[Math.max(0, index - 1)]!;
      const span = newer.at - older.at;
      light.heard[point] = animate ? older.energy + (newer.energy - older.energy) * (span > 0 ? Math.min(1, Math.max(0, (at - older.at) / span)) : 0) : light.energy;
    }
    const barWidth = width - 2 * MARGIN, barHeight = height - 2 * MARGIN;
    renderer.current.draw(width, {
      time: light.time, energy: light.energy, busy: light.busy, warmth: light.warmth, heard: light.heard,
      radius: Math.min(radius, barHeight / 2), extent: [barWidth / 2, barHeight / 2],
      band: [barWidth / 2 - band.ends, barHeight / 2 - band.y, band.swing],
    });
    if (animate) frame.current = requestAnimationFrame(update);
  }, []);
  const refresh = useCallback(() => {
    if (frame.current) cancelAnimationFrame(frame.current);
    state.current.last = 0; state.current.past = [];
    frame.current = requestAnimationFrame(update);
  }, [update]);
  useLayoutEffect(() => {
    const restart = params.current.animate !== animate || !animate;
    params.current = { mood, animate, level, energy, radius, band };
    if (restart) refresh();
  }, [mood, animate, level, energy, radius, band, refresh]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      foreground.current = next === 'active';
      refresh();
    });
    return () => {
      subscription.remove();
      if (frame.current) cancelAnimationFrame(frame.current);
      renderer.current?.destroy();
      renderer.current = null;
    };
  }, [refresh]);

  return <View testID="live-light" pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
    {/* Also the bar itself, should the drawing ever fail. */}
    <View style={[styles.plain, { borderRadius: radius }]} />
    {canDrawLight() && GLView ? <GLView style={styles.canvas} msaaSamples={0} onLayout={event => { layout.current = event.nativeEvent.layout; refresh(); }} onContextCreate={gl => {
      try {
        renderer.current?.destroy();
        renderer.current = createRenderer(gl);
        refresh();
      } catch {
        renderer.current = null;
      }
    }} /> : <View style={[styles.icon, { top: band.y - 14 }]}><WaveIcon size={28} color="#FFFFFF" /></View>}
  </View>;
}

const styles = StyleSheet.create({
  canvas: { position: 'absolute', inset: -MARGIN },
  plain: { position: 'absolute', inset: 1, backgroundColor: '#101013', borderWidth: StyleSheet.hairlineWidth, borderColor: '#FFFFFF2E' },
  icon: { position: 'absolute', left: 0, right: 0, height: 28, alignItems: 'center' },
});
