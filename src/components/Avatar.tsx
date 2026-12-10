"use client";

import { useId, useSyncExternalStore } from "react";
import { isHolidaySeason } from "@/lib/holiday";
import { isPhoto } from "@/lib/photo";
import type { Player } from "@/lib/types";
import { santaBeardSvg, santaHatSvg, santaLayout } from "./santa";

const noSubscribe = () => () => {};

/** True in the holiday season. Always false in the prerendered HTML, so the first render matches it. */
export function useHolidaySeason(): boolean {
  return useSyncExternalStore(noSubscribe, () => isHolidaySeason(new Date()), () => false);
}

/** Emoji or image avatar on a tinted disc in the player's color. In the holidays, everyone gets a Santa hat and beard. */
export function Avatar({
  player,
  size = 44,
  ring = false,
  className = "",
}: {
  player: Pick<Player, "avatar" | "color" | "name">;
  size?: number;
  ring?: boolean;
  className?: string;
}) {
  const festive = useHolidaySeason();
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const disc = (
    <span
      className={`relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full select-none ${festive ? "" : className}`}
      style={{
        width: size,
        height: size,
        background: `radial-gradient(circle at 30% 25%, ${player.color}38, ${player.color}14 70%)`,
        boxShadow: ring ? `0 0 0 2px var(--color-bg), 0 0 0 3.5px ${player.color}` : `inset 0 0 0 1px ${player.color}40`,
      }}
      aria-label={festive ? undefined : player.name}
      role={festive ? undefined : "img"}
    >
      {isPhoto(player.avatar) ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={player.avatar} alt="" className="h-full w-full object-cover" />
      ) : (
        <span style={{ fontSize: size * 0.5, lineHeight: 1 }}>{player.avatar || player.name.slice(0, 1)}</span>
      )}
    </span>
  );
  if (!festive) return disc;

  // The hat and beard sit outside the disc (which crops the photo), so they can stick out past it.
  const { hat, beard } = santaLayout(size);
  return (
    <span className={`relative inline-grid shrink-0 select-none ${className}`} style={{ width: size, height: size }} aria-label={player.name} role="img">
      {disc}
      <span aria-hidden className="pointer-events-none absolute" style={beard} dangerouslySetInnerHTML={{ __html: santaBeardSvg(id) }} />
      <span
        aria-hidden
        className="pointer-events-none absolute"
        style={{ ...hat, transform: "rotate(-10deg)", transformOrigin: "50% 82%", filter: "drop-shadow(0 1px 1.5px rgb(0 0 0 / 0.45))" }}
        dangerouslySetInnerHTML={{ __html: santaHatSvg(id) }}
      />
    </span>
  );
}
