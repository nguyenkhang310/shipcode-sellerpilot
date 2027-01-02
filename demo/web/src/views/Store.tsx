import { useCallback, useEffect, useRef, useState } from 'react';
import { catalogue, money, order, useNarrow, useSession, type Product } from '../lib';
import { Header } from '../ui/Chrome';
import { Phone, usePhoneZoom, type PhoneApi } from '../ui/Phone';

const embedded = new URLSearchParams(location.search).has('embed');

function Shelf({ onSold, revision = 0 }: { onSold: () => void; revision?: number }) {
  const [products, setProducts] = useState<Product[] | null>(null), [chosen, setChosen] = useState<number | null>(() => Number(new URLSearchParams(location.search).get('product')) || null);
  const [count, setCount] = useState(1), [busy, setBusy] = useState(false), [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null), [error, setError] = useState('');
  const load = useCallback(() => catalogue().then(items => { setProducts(items); setError(''); }, (failure: Error) => setError(failure.message)), []);
  useEffect(() => {
    void load();
    // A product published in the app appears here without a reload.
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 5000);
    return () => clearInterval(timer);
  }, [load, revision]);
  const product = products?.find(item => item.id === chosen);
  const pick = (id: number | null) => { setChosen(id); setCount(1); setNote(null); };
  const buy = async () => {
    setBusy(true); setNote(null);
    try {
      const placed = await order([{ product_id: product!.id, quantity: count }]);
      setNote({ text: `Order #${placed.order_id} placed. ${embedded ? 'Open SellerPilot to confirm it.' : 'The seller has it now.'}` });
      setCount(1); await load(); onSold();
    } catch (failure) { setNote({ text: (failure as Error).message, bad: true }); } finally { setBusy(false); }
  };
  if (!products) return <p className="store-wait">{error || 'Opening the store…'}</p>;
  if (product) return <article className="item">
    <button type="button" className="link" onClick={() => pick(null)}>Back to all products</button>
    <div className="item-main"><img src={product.images[0]} alt={product.name} /><div>
      <p className="item-kind">{product.category}</p><h2>{product.name}</h2>
      <p className="item-price">{money(product.price)}</p>
      <p className="item-text">{product.description}</p>
      <p className="item-stock">{product.stock ? `${product.stock} in stock` : 'Sold out'}{product.ratings ? ` · ${product.rating} from ${product.ratings} ratings` : ''}</p>
      <div className="item-buy"><span className="count"><button type="button" aria-label="One less" disabled={count < 2} onClick={() => setCount(count - 1)}>−</button><b>{count}</b><button type="button" aria-label="One more" disabled={count >= Math.min(5, product.stock)} onClick={() => setCount(count + 1)}>+</button></span>
        <button type="button" className="pill pill-orange pill-big" disabled={busy || !product.stock} onClick={() => void buy()}>{busy ? 'Placing…' : product.stock ? 'Buy now' : 'Sold out'}</button></div>
      {note ? <p role="status" className={'item-note' + (note.bad ? ' item-note-bad' : '')}>{note.text}</p> : <p className="item-hint">A demo order. No payment.</p>}
    </div></div>
    {product.reviews.length ? <ul className="item-reviews">{product.reviews.map(review => <li key={review.text}><b>{review.stars} / 5</b><p>{review.text}</p><small>{review.buyer}{review.reply ? <em>Seller: {review.reply}</em> : null}</small></li>)}</ul> : null}
  </article>;
  return <ul className="shelf">{products.map(item => <li key={item.id}><button type="button" onClick={() => pick(item.id)}>
    <span className="shelf-art"><img src={item.images[0]} alt="" loading="lazy" />{item.new ? <i>Just listed</i> : item.stock === 0 ? <i>Sold out</i> : null}</span>
    <strong>{item.name}</strong><span>{money(item.price)}</span></button></li>)}</ul>;
}

export function StorePage() {
  const { session, error } = useSession(), narrow = useNarrow(1120), phone = useRef<PhoneApi>(null), zoom = usePhoneZoom(150, .86);
  const [sold, setSold] = useState(0);
  if (embedded) return <main className="store store-embed"><h1 className="display">UTech <em>Store</em></h1>{session ? <Shelf onSold={() => {}} /> : <p className="store-wait">{error || 'Opening the store…'}</p>}</main>;
  return <><Header /><main className={'store' + (narrow ? '' : ' store-split')}>
    <section><h1 className="display">UTech <em>Store</em></h1>
      <p className="lead">{narrow ? 'Buy something, then confirm it in the app.' : 'Buy something and the seller’s phone gets the order.'}</p>
      {session ? <Shelf onSold={() => { setSold(value => value + 1); phone.current?.send({ sellerpilot: 'refresh' }); }} /> : <p className="store-wait">{error || 'Setting up your shop…'}</p>}
      {narrow && sold ? <a className="pill pill-orange pill-big" href="/app">See it in the seller’s app</a> : null}</section>
    {narrow || !session ? null : <aside><p>The seller’s phone</p><Phone ref={phone} zoom={zoom} path="/app?frame=phone" /></aside>}
  </main></>;
}
