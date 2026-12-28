import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import type { ExpoWebGLRenderingContext } from 'expo-gl';
import { SystemIcon } from '../../../components/ui/SystemIcon';

let GLView: typeof import('expo-gl').GLView | undefined;
try { GLView = require('expo-gl').GLView; } catch { /* Older native builds show the plain dark surface. */ }
let webGLAvailable: boolean | undefined;

export function canDrawLight() {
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

/** resting: thin still light. listening/speaking: light follows the voice.
 * thinking: the light gathers into a dot, then opens into a turning ring. */
export type LiveMood = 'resting' | 'listening' | 'thinking' | 'speaking';
/** Glass drawn inside a larger transparent view, in points. Changes glide into place. */
export type LightShape = {
  top: number; width: number; height: number;
  /** Light position from the middle of the glass; positive is right and up. */
  lightX: number; lightY: number;
  /** 0 is a capsule, 1 is an orb. */
  round: number;
  opacity: number;
};

const vertex = `
attribute vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`;
// Dark glass with a band of light inside. The band lies between two moving
// curves. Five samples from red to violet each bend a little more than the
// last: they add up to white in the middle and split into prism colours along
// the edges. Every multiple of time is a tenth, so the motion repeats
// seamlessly after CYCLE seconds.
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
uniform float floating;
uniform float roundness;
uniform float opacity;
uniform vec2 extent;
uniform vec2 middle;
uniform vec2 focus;
const float TURN = 6.2831853;

float bell(float x) { return exp(-x*x); }

float light(vec2 p, vec2 box, float bend, float reach) {
  float along = p.x / (box.x * .92 * reach);
  float taper = pow(max(0.0, 1.0 - along*along), 1.7);
  if (taper <= 0.0) return 0.0;
  float x = along + bend*.045;
  float swell = box.y * (.040 + .40*energy) * (1.0 + bend*.085) * mix(1.0, .35, 1.0 - reach);
  float a = swell*taper*(sin(x*2.5 + time*1.3)*.55 + sin(x*4.6 - time*.9 + 1.0)*.26 + .46);
  float b = swell*taper*(sin(x*2.3 + time*1.1 + 2.6)*.55 + sin(x*3.9 + time*.8 + 4.0)*.26 - .46);
  float top = max(a, b), bottom = min(a, b);
  float soft = .7 + .10*swell;
  float body = smoothstep(bottom - soft, bottom + soft, p.y) * (1.0 - smoothstep(top - soft, top + soft, p.y));
  float across = clamp((p.y - bottom) / max(top - bottom, .8), 0.0, 1.0);
  float sheet = .34 + .40*smoothstep(.35, 1.0, a > b ? across : 1.0 - across) + .22*pow(abs(across*2.0 - 1.0), 3.0);
  float width = .8 + .030*swell;
  float edge = bell((p.y - a)/width) + .75*bell((p.y - b)/width);
  float haze = exp(-abs(p.y - (a + b)*.5) / (2.8 + swell*.45)) * (.16 + .20*energy);
  return (body*sheet + edge*.52 + haze) * smoothstep(0.0, .45, taper);
}

float dots(vec2 p, float open) {
  float ring = 7.4*open;
  float shine = 0.0;
  for (int i = 0; i < 8; i++) {
    float turn = float(i)/8.0;
    float angle = TURN*turn - time*.6;
    float dotSize = mix(3.3, 1.0 + 1.25*(.5 + .5*sin(TURN*turn + time*3.2)), open);
    float away = length(p - ring*vec2(cos(angle), sin(angle))) - dotSize;
    shine = max(shine, 1.0 - smoothstep(-.5, .6, away));
    shine = max(shine, .38*exp(-max(away, 0.0)/2.6));
  }
  return shine;
}

float depth(vec2 p, vec2 box) {
  float radius = min(box.x, box.y);
  vec2 q = abs(p) - box + radius;
  float capsule = radius - length(max(q, 0.0)) - min(max(q.x, q.y), 0.0);
  if (roundness <= 0.0) return capsule;
  // A squircle: rounder than a capsule, fuller than an ellipse.
  vec2 u = abs(p) / box;
  float f = max(pow(pow(u.x, 2.5) + pow(u.y, 2.5), .4), .02);
  vec2 slope = pow(max(u, .0001), vec2(1.5)) / (box * pow(f, 1.5));
  return mix(capsule, (1.0 - f) / max(length(slope), .0001), roundness);
}

void main() {
  vec2 view = size / scale;
  vec2 p = gl_FragCoord.xy / scale - view*.5 - middle;
  vec2 box = extent * (1.0 + floating*roundness*(.010*sin(time*1.6) + .030*energy));
  float inside = depth(p, box);
  float cover = clamp(inside*scale + .5, 0.0, 1.0);
  if (cover <= 0.0) {
    float shade = floating * .17 * exp(inside/10.0) * smoothstep(-32.0, -8.0, inside);
    gl_FragColor = vec4(0.0, 0.0, 0.0, shade * opacity);
    return;
  }
  float height = clamp(p.y/box.y*.5 + .5, 0.0, 1.0);

  float gather = smoothstep(0.0, .55, busy);
  float open = smoothstep(.45, 1.0, busy);
  vec2 centre = p - focus;
  float reach = mix(1.0, .06, gather);
  vec3 band = light(centre, box, -1.0, reach)*vec3(.44, .04, .05)
    + light(centre, box, -.5, reach)*vec3(.34, .27, .02)
    + light(centre, box, 0.0, reach)*vec3(.12, .38, .15)
    + light(centre, box, .5, reach)*vec3(.02, .26, .36)
    + light(centre, box, 1.0, reach)*vec3(.08, .05, .42);
  vec3 tone = .90 + .10*cos(TURN*(p.x/box.x*.32 + time*.1 + vec3(.02, .36, .70)));
  band *= 1.18 * mix(tone, vec3(1.06, .92, .80), warmth*.6) * (1.0 - gather*gather);
  vec3 shine = band + vec3(dots(centre, open) * smoothstep(.30, .60, busy));

  float low = 1.0 - height;
  vec3 glass = mix(vec3(.012, .012, .016), vec3(.115, .108, .135), pow(low, 2.4));
  glass += band*.10*exp(-abs(centre.y)/(box.y*.5));
  float rim = bell((inside - .7)/.75) * (.16 + .62*low*low) + bell((inside - 2.6)/2.2)*.10*low;
  rim += bell((inside - 1.4)/1.1) * .16 * smoothstep(.72, 1.0, height);
  vec3 colour = glass + rim*vec3(.93, .93, 1.0) + shine;
  float solid = mix(.90, 1.0, smoothstep(0.0, .55, height));
  float alpha = clamp(max(solid, max(shine.r, max(shine.g, shine.b))), 0.0, 1.0) * cover * opacity;
  gl_FragColor = vec4(min(colour, vec3(1.0))*alpha, alpha);
}
`;
const CYCLE = Math.PI * 20;
const NUMBERS = ['time', 'energy', 'busy', 'warmth', 'floating', 'roundness', 'opacity'] as const;
const PAIRS = ['extent', 'middle', 'focus'] as const;
type Frame = Record<typeof NUMBERS[number], number> & Record<typeof PAIRS[number], [number, number]>;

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
  const f = shader(gl.FRAGMENT_SHADER, fragment);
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
  const pairs = PAIRS.map(name => [name, at(name)] as const);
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
      for (const [name, place] of pairs) gl.uniform2f(place, ...frame[name]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.endFrameEXP();
    },
    destroy() { gl.deleteBuffer(buffer); gl.deleteProgram(program); },
  };
}

const TEMPO = { resting: .5, listening: 1, thinking: 1, speaking: 1.15 };
const SHAPE_KEYS = ['top', 'width', 'height', 'lightX', 'lightY', 'round', 'opacity'] as const;
const STIFFNESS = 210;
const DAMPING = 22;
const STEP = 1 / 120;

/** Fills its parent, or draws `shape` inside it. */
export function LiveLight({ mood = 'resting', animate = false, level, energy = 0, shape }: {
  mood?: LiveMood;
  animate?: boolean;
  level?: RefObject<number>;
  /** Amount of light when there is no voice to follow. */
  energy?: number;
  shape?: LightShape;
}) {
  const renderer = useRef<ReturnType<typeof createRenderer>>(null);
  const params = useRef({ mood, animate, level, energy, shape });
  const frame = useRef(0);
  const layout = useRef({ width: 0, height: 0 });
  const foreground = useRef(AppState.currentState !== 'background');
  const state = useRef({ last: 0, time: 4.2, energy, busy: Number(mood === 'thinking'), warmth: 0,
    shape: shape && { ...shape }, speed: { top: 0, width: 0, height: 0, lightX: 0, lightY: 0, round: 0, opacity: 0 } });
  const update = useCallback(function update(now: number) {
    frame.current = 0;
    const { width, height } = layout.current;
    if (!renderer.current || !foreground.current || !width) return;
    const { mood, animate, level, energy: base, shape: goal } = params.current;
    const light = state.current;
    const delta = animate ? Math.min(.07, (now - (light.last || now)) / 1000) : 0;
    light.last = now;
    light.time = (light.time + delta * TEMPO[mood]) % CYCLE;
    const voice = animate && (mood === 'listening' || mood === 'speaking') ? level?.current ?? 0 : 0;
    // Ease by elapsed time, so 60 Hz and 120 Hz screens move alike.
    const ease = (from: number, to: number, seconds: number) => animate ? from + (to - from) * (1 - Math.exp(-delta / seconds)) : to;
    const target = Math.max(base, voice);
    light.energy = ease(light.energy, target, target > light.energy ? .055 : .20);
    light.busy = ease(light.busy, Number(mood === 'thinking'), mood === 'thinking' ? .20 : .11);
    light.warmth = ease(light.warmth, Number(mood === 'speaking'), .30);
    const body = light.shape;
    if (goal && body) {
      if (!animate) Object.assign(body, goal);
      else for (let left = delta; left > 0; left -= STEP) {
        const step = Math.min(STEP, left);
        for (const key of SHAPE_KEYS) {
          light.speed[key] += ((goal[key] - body[key]) * STIFFNESS - light.speed[key] * DAMPING) * step;
          body[key] += light.speed[key] * step;
        }
      }
    }
    const limit = (value: number) => Math.min(1, Math.max(0, value));
    renderer.current.draw(width, {
      time: light.time, energy: light.energy, busy: light.busy, warmth: light.warmth, floating: Number(Boolean(body)),
      roundness: body ? limit(body.round) : 0, opacity: body ? limit(body.opacity) : 1,
      extent: body ? [body.width / 2, body.height / 2] : [width / 2, height / 2],
      middle: body ? [0, height / 2 - body.top - body.height / 2] : [0, 0],
      focus: body ? [body.lightX, body.lightY] : [0, 0],
    });
    if (animate) frame.current = requestAnimationFrame(update);
  }, []);
  const refresh = useCallback(() => {
    if (frame.current) cancelAnimationFrame(frame.current);
    state.current.last = 0;
    frame.current = requestAnimationFrame(update);
  }, [update]);
  useLayoutEffect(() => {
    const restart = params.current.animate !== animate || !animate;
    params.current = { mood, animate, level, energy, shape };
    if (restart) refresh();
  }, [mood, animate, level, energy, shape, refresh]);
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

  const drawable = canDrawLight();
  return <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    onLayout={event => { layout.current = event.nativeEvent.layout; refresh(); }}
    style={[StyleSheet.absoluteFill, !drawable && styles.plain]}>
    {drawable && GLView ? <GLView style={StyleSheet.absoluteFill} msaaSamples={0} onContextCreate={gl => {
      try {
        renderer.current?.destroy();
        renderer.current = createRenderer(gl);
        refresh();
      } catch {
        renderer.current = null;
      }
    }} /> : <SystemIcon name="pulse-outline" size={22} color="#FFF" />}
  </View>;
}

const styles = StyleSheet.create({
  plain: { borderRadius: 999, backgroundColor: '#101014', alignItems: 'center', justifyContent: 'center' },
});
