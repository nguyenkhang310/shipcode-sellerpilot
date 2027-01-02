import { Footer, Header, Out } from '../ui/Chrome';

export function FilmPage() {
  return <><Header /><main className="sheet film">
    <h1 className="display">The <em>film</em></h1>
    <video controls playsInline preload="metadata" poster="/ui/media/film.jpg" src="/ui/media/film.mp4" />
    <p className="links"><Out href="https://youtu.be/0tyfVdyhJKo">Watch on YouTube</Out></p>
  </main><Footer /></>;
}
