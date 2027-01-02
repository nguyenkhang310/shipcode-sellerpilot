import { useEffect, useRef, useState } from 'react';
import ChevronRight from 'framework7-icons/react/esm/ChevronRight.js';
import House from 'framework7-icons/react/esm/House.js';
import LockIcon from 'framework7-icons/react/esm/Lock.js';
import Moon from 'framework7-icons/react/esm/MoonFill.js';
import Restart from 'framework7-icons/react/esm/ArrowCounterclockwise.js';
import Sun from 'framework7-icons/react/esm/SunMaxFill.js';
import { Header } from '../ui/Chrome';
import { Phone, usePhoneZoom, type PhoneApi, type PhoneState } from '../ui/Phone';
import { Qr } from '../ui/Qr';
import { resetShop, useNarrow, useSession } from '../lib';

export const LANGUAGES: [string, string][] = [['en', 'English'], ['hk', '繁體中文'], ['zh', '简体中文'], ['vi', 'Tiếng Việt']];
const TRY: [string, string, (phone: PhoneApi) => void][] = [
  ['See today’s work', 'Sales, orders and stock', phone => phone.send({ sellerpilot: 'tab', tab: 'home' })],
  ['Ask about the shop', '“Which products are running low?”', phone => phone.send({ sellerpilot: 'ask', text: 'Which products are running low?' })],
  ['Sell from a photo', 'Press send, then publish', phone => phone.send({ sellerpilot: 'photo', uri: '/ui/samples/vase.jpg', text: 'List this vase for 450,000, 30 in stock' })],
  ['Change a price', 'It waits for your yes', phone => phone.send({ sellerpilot: 'ask', text: 'Change the price of MUG-STONE to 240,000' })],
  ['Plan the week', 'What to push, day by day', phone => phone.send({ sellerpilot: 'ask', text: 'Plan the next 7 days for my shop' })],
  ['Buy as a customer', 'Order in the store, then open SellerPilot', phone => phone.open('store')],
];

export function PhonePage() {
  const { session, error } = useSession(), narrow = useNarrow();
  const phone = useRef<PhoneApi>(null), zoom = usePhoneZoom(124);
  const [state, setState] = useState<PhoneState | null>(null), [chosen, setChosen] = useState(-1), [busy, setBusy] = useState(false);
  useEffect(() => { if (narrow) location.replace('/app'); }, [narrow]);
  const restart = async () => {
    setBusy(true);
    try { await resetShop(); setChosen(-1); phone.current?.reload(); } catch { /* The phone shows why. */ } finally { setBusy(false); }
  };
  return <><Header /><main className="stage">
    <section className="stage-side">
      <h1 className="display">The app,<br /><em>ready to use</em></h1>
      <div className="segments" role="group" aria-label="Language of the app">{LANGUAGES.map(([code, name]) =>
        <button key={code} type="button" lang={code === 'hk' ? 'zh-HK' : code} disabled={!state} aria-pressed={state?.language === code} onClick={() => phone.current?.send({ sellerpilot: 'language', language: code })}>{name}</button>)}</div>
      <ol className="try">{TRY.map(([name, note, act], index) => <li key={name}><button type="button" data-chosen={chosen === index} disabled={!session} onClick={() => { setChosen(index); act(phone.current!); }}>
        <strong>{name}</strong><span>{note}</span><ChevronRight width={15} height={15} /></button></li>)}</ol>
      {session ? <div className="stage-qr"><Qr text={session.join} label="QR code that opens this shop on your phone" /><p><b>Use your own phone</b>Same shop, no install.</p></div> : null}
    </section>
    <section className="stage-phone"><i className="sun" />
      {session ? <Phone ref={phone} zoom={zoom} path="/app?frame=phone" onState={setState} /> : <p className="stage-wait" style={{ height: 880 * zoom }}>{error || 'Setting up your shop…'}</p>}
      <div className="tools">
        <button type="button" title="Home screen" aria-label="Home screen" onClick={() => phone.current?.home()}><House width={22} height={22} /></button>
        <button type="button" title={state?.dark ? 'Light mode' : 'Dark mode'} aria-label={state?.dark ? 'Light mode' : 'Dark mode'} disabled={!state} onClick={() => phone.current?.send({ sellerpilot: 'theme', dark: !state?.dark })}>{state?.dark ? <Sun width={22} height={22} /> : <Moon width={20} height={20} />}</button>
        <button type="button" title="Lock screen" aria-label="Lock screen" onClick={() => phone.current?.lock()}><LockIcon width={20} height={20} /></button>
        <button type="button" title="Start again with a fresh shop" aria-label="Start again with a fresh shop" disabled={busy || !session} onClick={() => void restart()}><Restart width={21} height={21} /></button>
      </div>
    </section>
  </main></>;
}
