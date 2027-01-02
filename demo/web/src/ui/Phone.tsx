import { animate, motion, useMotionValue, useTransform } from 'motion/react';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import Bag from 'framework7-icons/react/esm/BagFill.js';
import Film from 'framework7-icons/react/esm/PlayRectangleFill.js';
import Globe from 'framework7-icons/react/esm/Globe.js';
import LockFill from 'framework7-icons/react/esm/LockFill.js';
import { openSession, SITE } from '../lib';

export const SCREEN = { w: 393, h: 852 }, RIM = 14;
const OUTER = { w: SCREEN.w + RIM * 2, h: SCREEN.h + RIM * 2 };
type AppName = 'seller' | 'store';
type Message = Record<string, unknown> & { sellerpilot: string };
export type PhoneState = { tab: string; dark: boolean; live: boolean; language: string };
export type PhoneApi = { send: (message: Message) => void; open: (app: AppName) => void; home: () => void; lock: () => void; reload: () => void };

// Where each icon sits on the home screen; windows grow out of it and shrink back into it.
const ICON: Record<AppName, [number, number]> = { seller: [57, 303], store: [150, 303] };
const spring = { type: 'spring', stiffness: 300, damping: 33, mass: .9 } as const;

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 5000); return () => clearInterval(timer); }, []);
  return now;
}
const Signals = () => <svg className="ph-signals" width="76" height="14" viewBox="0 0 76 14" fill="currentColor" aria-hidden>
  <rect x="0" y="8.5" width="3.2" height="4.5" rx="1" /><rect x="5" y="6" width="3.2" height="7" rx="1" /><rect x="10" y="3.3" width="3.2" height="9.7" rx="1" /><rect x="15" y=".6" width="3.2" height="12.4" rx="1" />
  <path d="M33.2 2.9c2.4 0 4.6.9 6.3 2.5l1.1-1.2A10.7 10.7 0 0 0 33.2 1.200c-2.800 0-5.400 1.100-7.400 3l1.100 1.200a9 9 0 0 1 6.300-2.500Zm0 3.900c1.400 0 2.600.5 3.600 1.400l1.100-1.200a6.900 6.900 0 0 0-9.400 0l1.100 1.200c1-.9 2.200-1.400 3.600-1.400Zm2 3.100a3 3 0 0 0-4 0l2 2.200 2-2.200Z" />
  <rect x="47.500" y="1" width="23" height="12" rx="3.800" fill="none" stroke="currentColor" strokeOpacity=".42" /><rect x="49.200" y="2.700" width="19.600" height="8.600" rx="2.300" /><path d="M72 5v4c.9-.3 1.500-1.100 1.500-2S72.900 5.300 72 5Z" opacity=".5" />
</svg>;

/** The real app runs inside. This draws the phone around it: frame, status bar, home screen, lock screen. */
export const Phone = forwardRef<PhoneApi, { zoom: number; path: string; waiting?: number; onState?: (state: PhoneState) => void; onReady?: () => void }>(function Phone({ zoom, path, waiting, onState, onReady }, ref) {
  const [app, setApp] = useState<AppName | null>(null), [locked, setLocked] = useState(false);
  const [state, setState] = useState<PhoneState>({ tab: 'home', dark: false, live: false, language: 'en' });
  const [seen, setSeen] = useState({ seller: true, store: false }), [version, setVersion] = useState(0);
  const ready = useRef(false), loads = useRef(0), last = useRef<{ message: Message; at: number } | null>(null), queue = useRef<Message[]>([]), frame = useRef<HTMLIFrameElement>(null);
  const listeners = useRef({ onState, onReady }); listeners.current = { onState, onReady };
  const now = useClock(), pull = useMotionValue(0), press = useMotionValue(1);
  const scale = useTransform(pull, [0, 420], [1, .6]), radius = useTransform(pull, [0, 120], [0, 46]), lift = useTransform(pull, [0, 420], [0, -130]);

  const open = useCallback((name: AppName) => { setLocked(false); setSeen(value => ({ ...value, [name]: true })); setApp(name); }, []);
  const home = useCallback(() => { setLocked(false); setApp(null); }, []);
  const send = useCallback((message: Message) => {
    last.current = { message, at: Date.now() };
    open('seller');
    // A short nudge, so every tap beside the phone is seen to arrive.
    press.set(.972); void animate(press, 1, { type: 'spring', stiffness: 420, damping: 17 });
    if (ready.current) frame.current?.contentWindow?.postMessage(message, location.origin);
    else queue.current.push(message);
  }, [open, press]);
  useImperativeHandle(ref, () => ({ send, open, home, lock: () => setLocked(true), reload: () => { ready.current = false; loads.current = 0; last.current = null; setVersion(value => value + 1); } }), [send, open, home]);
  // The home screen is seen for a moment, then the app opens the way it does on a real phone.
  useEffect(() => { const timer = setTimeout(() => setApp(value => value ?? 'seller'), 650); return () => clearTimeout(timer); }, []);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow || event.data?.sellerpilot !== 'state') return;
      const next = event.data as PhoneState;
      setState(next); listeners.current.onState?.(next);
      if (ready.current) return;
      ready.current = true;
      // The first screen needs a moment to finish its own entrance before it is asked for something.
      setTimeout(() => { for (const message of queue.current.splice(0)) frame.current?.contentWindow?.postMessage(message, location.origin); listeners.current.onReady?.(); }, 700);
    };
    addEventListener('message', receive);
    return () => removeEventListener('message', receive);
  }, []);

  // What was just asked is asked again in the new shop, once its first screen stands.
  const reopened = () => {
    if (!loads.current++) return;
    void openSession(true).catch(() => { /* The app shows why. */ });
    const lost = last.current; last.current = null;
    if (!lost || Date.now() - lost.at > 15000) return;
    let tries = 0;
    const wait = setInterval(() => {
      const shown = frame.current?.contentDocument?.querySelector('[role="tab"]');
      if (!shown && ++tries < 50) return;
      clearInterval(wait);
      if (shown) setTimeout(() => frame.current?.contentWindow?.postMessage(lost.message, location.origin), 700);
    }, 200);
  };
  const time = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const light = locked || !app || app === 'seller' && state.dark;
  const shown = (name: AppName) => app === name && !locked;
  const windowProps = (name: AppName) => ({
    className: 'ph-win', 'aria-hidden': !shown(name), inert: !shown(name),
    initial: false as const, style: { transformOrigin: `${ICON[name][0]}px ${ICON[name][1]}px`, pointerEvents: app === name ? 'auto' as const : 'none' as const },
    animate: app === name ? { scale: 1, opacity: 1, borderRadius: 0 } : { scale: .15, opacity: 0, borderRadius: 120 },
    transition: { ...spring, opacity: { duration: app === name ? .14 : .24, delay: app === name ? 0 : .08 } },
  });
  return <motion.div className="ph-fit" style={{ width: OUTER.w * zoom, height: OUTER.h * zoom, scale: press }}>
    <div className="ph" style={{ width: OUTER.w, height: OUTER.h, transform: `scale(${zoom})` }}>
      <i className="ph-key" style={{ top: 138, height: 32 }} /><i className="ph-key" style={{ top: 196, height: 62 }} /><i className="ph-key" style={{ top: 272, height: 62 }} />
      <button type="button" className="ph-power" aria-label={locked ? 'Unlock the phone' : 'Lock the phone'} onClick={() => setLocked(value => !value)} />
      <div className="ph-screen" data-light={light}>
        <div className="ph-wall" />
        <div className="ph-home" aria-hidden={Boolean(app) || locked} inert={Boolean(app) || locked}>
          <button type="button" className="ph-widget" onClick={() => send({ sellerpilot: 'tab', tab: 'orders' })}>
            <span><b>{waiting ?? 7}</b>orders waiting</span><small>Tap to confirm them in SellerPilot</small>
          </button>
          <div className="ph-grid">
            <button type="button" onClick={() => open('seller')}><i className="ph-icon ph-icon-logo"><img src="/ui/brand/sellerpilot.png" alt="" /></i>SellerPilot</button>
            <button type="button" onClick={() => open('store')}><i className="ph-icon" style={{ background: '#121212' }}><Bag width={30} height={30} /></i>Store</button>
            <a href="/film"><i className="ph-icon" style={{ background: '#f47a12' }}><Film width={31} height={31} /></i>Film</a>
            <a href={SITE} target="_blank" rel="noreferrer"><i className="ph-icon" style={{ background: '#fff', color: '#121212' }}><Globe width={32} height={32} /></i>Website</a>
          </div>
        </div>
        <motion.div {...windowProps('seller')}><motion.div className="ph-pull" style={{ scale, borderRadius: radius, y: lift }}>
          <iframe key={version} ref={frame} src={path} title="SellerPilot app" allow="microphone; autoplay; clipboard-write"
            // The app reloads itself when its shop has closed; the QR code then needs the new shop too.
            onLoad={reopened} />
        </motion.div></motion.div>
        {seen.store ? <motion.div {...windowProps('store')}><motion.div className="ph-pull" style={{ scale, borderRadius: radius, y: lift }}><iframe src="/store?embed=1" title="Store" /></motion.div></motion.div> : null}
        {locked ? <motion.button type="button" className="ph-lock" initial={{ opacity: 0 }} animate={{ opacity: 1 }} onClick={() => setLocked(false)} aria-label="Unlock the phone">
          <LockFill width={17} height={17} /><span>{now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</span><strong>{time}</strong><small>Tap to unlock</small></motion.button> : null}
        <div className="ph-status"><b>{locked ? '' : time}</b><Signals /></div>
        <div className="ph-island" data-live={state.live && app === 'seller'}><i /></div>
        {app && !locked ? <motion.button type="button" className="ph-bar" aria-label="Go to the home screen" onTap={home}
          onPan={(_event, info) => pull.set(Math.max(0, -info.offset.y))}
          onPanEnd={(_event, info) => { if (-info.offset.y > 90 || info.velocity.y < -420) { home(); setTimeout(() => pull.set(0), 320); } else void animate(pull, 0, spring); }}><i /></motion.button> : null}
      </div>
    </div>
  </motion.div>;
});

/** Fits the phone in the space the window leaves for it. */
export function usePhoneZoom(space: number, max = 1) {
  const size = () => Math.min(max, Math.max(.58, (innerHeight - space) / OUTER.h));
  const [zoom, setZoom] = useState(size);
  useEffect(() => {
    const fit = () => setZoom(size());
    fit(); addEventListener('resize', fit);
    return () => removeEventListener('resize', fit);
  }, [space, max]);
  return zoom;
}
