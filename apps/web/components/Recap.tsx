import type { PublicState } from "@sualah/game-core";
import { recapRounds } from "@/lib/recap";
import { ui } from "@/lib/strings";
import { Crescent, SunIcon } from "./art";

/** Night-by-night story of the finished game (server sends it only at the end). */
export function Recap({ pub, nameOf, big = false }: { pub: PublicState; nameOf: (id: string) => string; big?: boolean }) {
  const rounds = recapRounds(pub, nameOf);
  if (rounds.length === 0) return null;
  const icon = big ? "mt-1 h-5 w-5 shrink-0" : "mt-0.5 h-4 w-4 shrink-0";
  return (
    <section data-testid="recap" className="w-full">
      <h3 className={`mb-3 text-center font-title ${big ? "text-3xl" : "text-2xl text-ink"}`}>{ui.recapTitle}</h3>
      <div className={big ? "flex flex-wrap justify-center gap-3" : "space-y-2.5"}>
        {rounds.map((r) => (
          <article
            key={r.round}
            className={`rounded-md border-2 border-ink bg-parch p-3 text-right font-bold text-ink ${big ? "w-[17.5rem] max-w-full text-base leading-snug" : "text-sm"}`}
          >
            {r.round > 0 && <p className="mb-1 font-title text-oxblood">{ui.round(r.round)}</p>}
            {r.night.map((line, i) => (
              <p key={`n${i}`} className="flex gap-2">
                <Crescent className={icon} />
                <span>{line}</span>
              </p>
            ))}
            {r.day.map((line, i) => (
              <p key={`d${i}`} className="flex gap-2">
                <SunIcon className={`${icon} text-oxblood`} />
                <span>{line}</span>
              </p>
            ))}
          </article>
        ))}
      </div>
    </section>
  );
}
