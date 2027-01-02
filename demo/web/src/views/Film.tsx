import { Header, Footer } from '../ui/Chrome';

export function FilmPage() {
  return <><Header /><main className="sheet film">
    <h1 className="display">The <em>film</em></h1>
    <video controls playsInline preload="metadata" poster="/ui/media/film.jpg" src="/ui/media/film.mp4" />
  </main><Footer /></>;
}
