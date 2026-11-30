"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { haptics } from "@/lib/haptics";
import { squarePhoto } from "@/lib/photo";
import { CameraIcon } from "./Icons";
import { Sheet } from "./ui";

/** The circle you frame the photo in, in CSS pixels. */
const FRAME = 260;

type Picked = { blob: Blob; url: string };

/**
 * "Upload photo": pick a photo from the phone, then drag and zoom it inside a
 * circle. Hands back a small square JPEG (and a preview link) to save later.
 */
export function PhotoPicker({ onPick, label = "Upload photo" }: { onPick: (photo: Picked) => void; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="pressable flex h-10 items-center gap-2 rounded-full bg-surface-2 px-4 text-sm font-semibold text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)]"
      >
        <CameraIcon size={17} />
        {label}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = ""; // choosing the same photo again still opens the cropper
          if (f) setFile(f);
        }}
      />
      <Sheet open={!!file} onClose={() => setFile(null)}>
        {file && (
          <Cropper
            file={file}
            onCancel={() => setFile(null)}
            onDone={(p) => {
              setFile(null);
              onPick(p);
            }}
          />
        )}
      </Sheet>
    </>
  );
}

function Cropper({ file, onCancel, onDone }: { file: File; onCancel: () => void; onDone: (p: Picked) => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  // Where the photo's top-left corner sits inside the frame, in CSS pixels.
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; from: { x: number; y: number } } | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      setImg(im);
      const s = FRAME / Math.min(im.naturalWidth, im.naturalHeight);
      // Centred across; a little above centre down a portrait shot, where faces usually are.
      setPos({ x: (FRAME - im.naturalWidth * s) / 2, y: (FRAME - im.naturalHeight * s) * 0.4 });
    };
    im.onerror = () => setError("That file isn't a photo this phone can open. Try a JPEG or PNG.");
    im.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const scale = img ? (FRAME / Math.min(img.naturalWidth, img.naturalHeight)) * zoom : 1;
  const w = img ? img.naturalWidth * scale : FRAME;
  const h = img ? img.naturalHeight * scale : FRAME;
  // Never let the photo leave a gap inside the circle.
  const clamp = (p: { x: number; y: number }, ww = w, hh = h) => ({
    x: Math.min(0, Math.max(FRAME - ww, p.x)),
    y: Math.min(0, Math.max(FRAME - hh, p.y)),
  });
  const at = clamp(pos);

  function setZoomAround(next: number) {
    if (!img) return;
    // Zoom around the middle of the frame, so what you're looking at stays put.
    const base = FRAME / Math.min(img.naturalWidth, img.naturalHeight);
    const ratio = next / zoom;
    const cx = FRAME / 2;
    const nx = cx - (cx - at.x) * ratio;
    const ny = cx - (cx - at.y) * ratio;
    setZoom(next);
    setPos(clamp({ x: nx, y: ny }, img.naturalWidth * base * next, img.naturalHeight * base * next));
  }

  function onDown(e: ReactPointerEvent) {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, from: at };
  }
  function onMove(e: ReactPointerEvent) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    setPos(clamp({ x: d.from.x + e.clientX - d.x, y: d.from.y + e.clientY - d.y }));
  }
  function onUp() {
    drag.current = null;
  }

  async function use() {
    if (!img) return;
    setBusy(true);
    try {
      const blob = await squarePhoto(img, { x: -at.x / scale, y: -at.y / scale, size: FRAME / scale });
      haptics.success();
      onDone({ blob, url: URL.createObjectURL(blob) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't prepare the photo.");
      setBusy(false);
    }
  }

  return (
    <div className="px-5 pb-[calc(var(--safe-bottom)+20px)]">
      <p className="eyebrow">Profile photo</p>
      <h2 className="font-big mt-1.5 text-[30px] leading-[0.95]">Frame it</h2>
      <p className="mt-1 text-sm text-muted">Drag to move. Slide to zoom.</p>

      <div className="mt-5 flex justify-center">
        <div
          className="relative touch-none overflow-hidden rounded-full bg-surface-2 shadow-[0_0_0_2px_var(--color-volt),0_0_0_8px_rgb(200_255_61/0.12)] select-none"
          style={{ width: FRAME, height: FRAME, cursor: img ? "grab" : undefined }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          role="img"
          aria-label="Your photo, as it will look"
        >
          {img && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={img.src}
              alt=""
              draggable={false}
              className="pointer-events-none absolute top-0 left-0 max-w-none"
              style={{ width: w, height: h, transform: `translate(${at.x}px, ${at.y}px)` }}
            />
          )}
          {!img && !error && <div className="absolute inset-0 animate-shimmer bg-[linear-gradient(110deg,var(--color-surface-2)_30%,var(--color-surface-3)_50%,var(--color-surface-2)_70%)] bg-[length:200%_100%]" />}
        </div>
      </div>

      <label className="mt-6 flex items-center gap-3">
        <span className="font-mono text-[10.5px] tracking-[0.06em] text-muted uppercase">Zoom</span>
        <input
          type="range"
          min={1}
          max={3}
          step={0.01}
          value={zoom}
          disabled={!img}
          onChange={(e) => setZoomAround(Number(e.target.value))}
          className="h-11 flex-1 accent-[var(--color-volt)]"
          aria-label="Zoom"
        />
      </label>

      {error && <p className="mt-2 text-sm text-problem">{error}</p>}

      <div className="mt-4 grid grid-cols-2 gap-2.5">
        <button type="button" onClick={onCancel} className="pressable h-12 rounded-2xl bg-surface-2 font-display text-[15px] font-bold text-ink">
          Cancel
        </button>
        <button
          type="button"
          onClick={use}
          disabled={!img || busy}
          className="pressable h-12 rounded-2xl bg-volt font-display text-[15px] font-extrabold text-volt-ink disabled:opacity-50"
        >
          {busy ? "…" : "Use photo"}
        </button>
      </div>
    </div>
  );
}
