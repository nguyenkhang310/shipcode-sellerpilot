import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

export function Qr({ text, label }: { text: string; label: string }) {
  const [size, path] = useMemo(() => {
    const code = qrcode(0, 'M'), cells: string[] = [];
    code.addData(text); code.make();
    const count = code.getModuleCount();
    for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (code.isDark(y, x)) cells.push(`M${x} ${y}h1v1h-1z`);
    return [count, cells.join('')] as const;
  }, [text]);
  return <svg className="qr" role="img" aria-label={label} viewBox={`-3 -3 ${size + 6} ${size + 6}`} shapeRendering="crispEdges">
    <rect x="-3" y="-3" width={size + 6} height={size + 6} fill="#fff" /><path d={path} fill="#121212" /></svg>;
}
