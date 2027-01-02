import { useRef, useState } from 'react';
import { Header } from '../ui/Chrome';
import { Phone, usePhoneZoom, type PhoneApi, type PhoneState } from '../ui/Phone';
import { useNarrow, useSession } from '../lib';
import { LANGUAGES } from './PhonePage';

const SAY: Record<string, string[]> = {
  en: ['How are sales today?', 'Which products are running low?', 'I’d like to list a new product.', 'Change the mug’s price to 240,000.'],
  hk: ['今日生意點呀？', '邊啲貨就快賣晒？', '我想上架一件新貨。', '將個杯嘅價錢改做二十四萬。'],
  zh: ['今天销售怎么样？', '哪些商品快卖完了？', '我想上架一件新商品。', '把杯子的价格改成二十四万。'],
  vi: ['Hôm nay bán được bao nhiêu?', 'Món nào sắp hết hàng?', 'Mình muốn đăng sản phẩm mới.', 'Đổi giá cái cốc thành 240 nghìn.'],
};

export function Live() {
  const { session, error } = useSession(), narrow = useNarrow();
  const phone = useRef<PhoneApi>(null), zoom = usePhoneZoom(124), [state, setState] = useState<PhoneState | null>(null);
  const language = state?.language ?? 'en', talking = Boolean(state?.live);
  return <div className="night"><Header /><main className="stage">
    <section className="stage-side">
      <h1 className="display">Say it,<br /><em>then say yes</em></h1>
      {narrow ? null : <div className="segments" role="group" aria-label="Language">{LANGUAGES.map(([code, name]) =>
        <button key={code} type="button" disabled={!state || talking} aria-pressed={language === code} onClick={() => phone.current?.send({ sellerpilot: 'language', language: code })}>{name}</button>)}</div>}
      <ul className="say" lang={language === 'hk' ? 'zh-HK' : language}>{SAY[language].map(line => <li key={line}>{line}</li>)}</ul>
      {narrow ? <a className="pill pill-orange pill-big" href="/app?tab=assistant">Open the app, then tap the wave</a>
        : <button type="button" className="pill pill-orange pill-big" disabled={!state || talking} onClick={() => phone.current?.send({ sellerpilot: 'live' })}>{talking ? 'You are live' : 'Start talking'}</button>}
      <p className="fine">Speech is processed by Google Gemini.</p>
      {narrow ? <a className="peek" href="/app?tab=assistant" aria-label="Open the app"><img className="halo" src="/ui/media/live-aurora.webp" alt="" /><img src="/ui/media/app-live.jpg" alt="A Live call in the app" /></a> : null}
    </section>
    {narrow ? null : <section className="stage-phone"><img className="halo" src="/ui/media/live-aurora.webp" alt="" />
      {session ? <Phone ref={phone} zoom={zoom} path="/app?frame=phone&tab=assistant" onState={setState} /> : <p className="stage-wait" style={{ height: 880 * zoom }}>{error || 'Setting up your shop…'}</p>}</section>}
  </main></div>;
}
