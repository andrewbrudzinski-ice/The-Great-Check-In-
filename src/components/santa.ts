// A Santa hat and beard for avatars in the holiday season, as plain SVG
// markup so the map's pins (built as HTML strings) can use them too. Sizes and
// places are fractions of the avatar's size.

/** Red floppy hat with a white pom-pom and brim; leans left, the tip flopping down on the right. */
export function santaHatSvg(id: string): string {
  return `<svg viewBox="0 0 100 80" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<defs>
<linearGradient id="hr${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4454c"/><stop offset="1" stop-color="#b0162a"/></linearGradient>
<linearGradient id="hw${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#dbe2ea"/></linearGradient>
</defs>
<path d="M12 62Q26 10 64 12Q88 14 90 42Q84 30 74 30Q80 46 86 62Z" fill="url(#hr${id})"/>
<path d="M64 12Q88 14 90 42Q84 30 74 30Q70 21 64 12Z" fill="#000" opacity=".18"/>
<path d="M20 52Q28 24 52 16" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="4" stroke-linecap="round"/>
<circle cx="89" cy="46" r="9" fill="url(#hw${id})"/>
<rect x="5" y="56" width="90" height="19" rx="9.5" fill="url(#hw${id})"/>
</svg>`;
}

/** Fluffy white beard with a curled moustache, scalloped along the bottom. */
export function santaBeardSvg(id: string): string {
  return `<svg viewBox="0 0 100 66" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<defs>
<linearGradient id="bw${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#dde3ea"/></linearGradient>
</defs>
<path d="M3 4C12 12 22 15 33 12C41 9 46 11 50 15C54 11 59 9 67 12C78 15 88 12 97 4C100 22 96 38 86 48Q83 58 73 56Q67 66 57 62Q50 69 43 62Q33 66 27 56Q17 58 14 48C4 38 0 22 3 4Z" fill="url(#bw${id})" stroke="#8a97a6" stroke-opacity=".45" stroke-width="1.4"/>
<path d="M50 15C44 7 31 7 24 15C31 20 43 21 50 17C57 21 69 20 76 15C69 7 56 7 50 15Z" fill="#fff" stroke="#8a97a6" stroke-opacity=".55" stroke-width="1.4"/>
</svg>`;
}

/** Where they sit on an avatar of `size` px (left/top relative to the avatar's box). */
export function santaLayout(size: number) {
  return {
    hat: { left: size * 0.02, top: size * -0.53, width: size * 0.96, height: size * 0.768 },
    beard: { left: size * 0.16, top: size * 0.6, width: size * 0.68, height: size * 0.449 },
  };
}

/** Inline styles for the two overlays, as CSS text (for the map's HTML pins). */
export function santaOverlayHtml(size: number, id: string): string {
  const { hat, beard } = santaLayout(size);
  const box = (b: { left: number; top: number; width: number; height: number }) =>
    `position:absolute;left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px;pointer-events:none;`;
  return (
    `<span style="${box(beard)}">${santaBeardSvg(id)}</span>` +
    `<span style="${box(hat)}transform:rotate(-10deg);transform-origin:50% 82%;filter:drop-shadow(0 1px 1.5px rgba(0,0,0,.45))">${santaHatSvg(id)}</span>`
  );
}
