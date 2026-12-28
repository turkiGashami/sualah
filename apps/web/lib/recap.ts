// Turns the end-of-game secret log into Arabic story lines, grouped by round.
import type { GameEvent, PlayerId, PublicState, Role } from "@sualah/game-core";
import { TEAM_OF } from "@sualah/game-core";
import { roleLabel } from "./strings";

export interface RecapRound {
  round: number;
  night: string[];
  day: string[];
}

export function recapRounds(pub: PublicState, nameOf: (id: PlayerId) => string): RecapRound[] {
  const roleOf = (id: PlayerId) => pub.players.find((p) => p.id === id)?.role as Role | undefined;
  const who = (id: PlayerId) => {
    const role = roleOf(id);
    return role ? `${nameOf(id)} (${roleLabel[role]})` : nameOf(id);
  };
  const verdict = (monster: boolean) => (monster ? "من العفاريت" : "بريء");

  const rounds = new Map<number, RecapRound>();
  const at = (round: number) => {
    let r = rounds.get(round);
    if (!r) rounds.set(round, (r = { round, night: [], day: [] }));
    return r;
  };

  for (const e of (pub.recap ?? []) as GameEvent[]) {
    switch (e.type) {
      case "night_result":
        at(e.round).night.push(
          e.victimId
            ? `افترست العفاريت ${who(e.victimId)}`
            : e.protectedId
              ? `العسّاس أنقذ ${who(e.protectedId)} من العفاريت`
              : "ليلة هادئة بلا ضحية",
        );
        break;
      case "seer_result":
        at(e.round).night.push(
          e.jammed
            ? `السعلاة خدعت المرّي: ${who(e.targetId)} طلع له «${verdict(e.isMonster)}»`
            : `المرّي اقتفى ${nameOf(e.targetId)}: ${verdict(e.isMonster)}`,
        );
        break;
      case "jam_wasted":
        at(e.round).night.push("شوّشت السعلاة الأثر… والمرّي ما اقتفى أحداً");
        break;
      case "elimination": {
        if (e.cancelled) at(e.round).day.push("أسقط الشاعر التصويت بقصيدة");
        else if (!e.targetId) at(e.round).day.push("لم يُطرد أحد");
        else {
          const role = roleOf(e.targetId);
          const innocent = role !== undefined && TEAM_OF[role] === "village";
          at(e.round).day.push(`طردت الديرة ${who(e.targetId)}${innocent ? " ظلماً" : ""}`);
        }
        break;
      }
      case "host_remove":
        at(e.round).day.push(`أخرج المنظّم ${who(e.targetId)}`);
        break;
      case "game_end":
        break;
    }
  }
  return [...rounds.values()].sort((a, b) => a.round - b.round);
}
