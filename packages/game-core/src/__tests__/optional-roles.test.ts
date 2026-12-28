import { describe, expect, it } from "vitest";
import { derivePlayerSecret, derivePublicState, init, isPhaseComplete, onPhaseTimeout, reduce, type GameAction } from "../module.js";
import { roleComposition } from "../roles.js";
import { MAX_PLAYERS, MIN_PLAYERS, SKIP, TEAM_OF, type SualahState } from "../types.js";
import { byId, ids, stateWith } from "./helpers.js";

const apply = (s: SualahState, actions: GameAction[]) => actions.reduce((acc, a) => reduce(acc, a), s);

const EIGHT = {
  p1: "ghoul",
  p2: "siluwa",
  p3: "seer",
  p4: "guard",
  p5: "poet",
  p6: "villager",
  p7: "villager",
  p8: "villager",
} as const;

describe("optional roles — dealing", () => {
  it("never deals them unless the host switched them on", () => {
    for (let n = MIN_PLAYERS; n <= MAX_PLAYERS; n++) {
      const roles = init({ seed: `off-${n}`, playerIds: ids(n) }).players.map((p) => p.role);
      expect(roles).not.toContain("siluwa");
      expect(roles).not.toContain("poet");
    }
  });

  it("deals exactly one of each enabled role from 7 up, keeping team sizes", () => {
    for (let n = MIN_PLAYERS; n <= MAX_PLAYERS; n++) {
      const base = roleComposition(n);
      const on = roleComposition(n, { siluwa: true, poet: true });
      const extra = n >= 7 ? 1 : 0;
      expect([on.siluwa, on.poet], `n=${n}`).toEqual([extra, extra]);
      expect(on.ghoul + on.siluwa).toBe(base.ghoul);
      expect(on.villager + on.poet).toBe(base.villager);
    }
  });

  it("each toggle is independent and announced publicly without its holder", () => {
    const s = init({ seed: "x", playerIds: ids(8), settings: { siluwa: true } });
    const pub = derivePublicState(s);
    expect(pub.optionalRoles).toEqual(["siluwa"]);
    expect(pub.players.every((p) => p.role === undefined)).toBe(true);
    // Enabled but too few players: not dealt, so not announced.
    const small = init({ seed: "x", playerIds: ids(6), settings: { siluwa: true, poet: true } });
    expect(derivePublicState(small).optionalRoles).toEqual([]);
  });
});

describe("si'luwa", () => {
  it("hunts with the ghouls, who know her, and counts as a monster", () => {
    let s = stateWith(EIGHT);
    expect(derivePlayerSecret(s, "p1")).toEqual({ role: "ghoul", mates: ["p2"], siluwa: "p2" });
    expect(derivePlayerSecret(s, "p2")).toEqual({ role: "siluwa", mates: ["p1"], jamUsed: false });
    s = apply(s, [
      { type: "monster_pick", playerId: "p1", target: "p6" },
      { type: "seer_inspect", playerId: "p3", target: "p2" },
      { type: "guard_protect", playerId: "p4", target: "p7" },
    ]);
    expect(isPhaseComplete(s)).toBe(false); // the night waits for her pick too
    s = reduce(s, { type: "monster_pick", playerId: "p2", target: "p6" });
    expect(isPhaseComplete(s)).toBe(true);
    s = onPhaseTimeout(s);
    expect(s.lastNight?.victimId).toBe("p6");
    expect(s.seerResults["p3"]?.[0]?.isMonster).toBe(true);
  });

  it.each([
    ["p6", true],
    ["p1", false],
  ])("a jam inverts the seer's answer about %s, whichever acts first", (target, shown) => {
    const jam: GameAction = { type: "siluwa_jam", playerId: "p2" };
    const inspect: GameAction = { type: "seer_inspect", playerId: "p3", target };
    for (const order of [[jam, inspect], [inspect, jam]]) {
      const s = onPhaseTimeout(apply(stateWith(EIGHT), order));
      expect(s.seerResults["p3"]).toEqual([{ round: 1, target, isMonster: shown }]);
    }
  });

  it("neither the seer nor the public can tell a jam happened", () => {
    let s = apply(stateWith(EIGHT), [
      { type: "seer_inspect", playerId: "p3", target: "p6" },
      { type: "siluwa_jam", playerId: "p2" },
    ]);
    const duringNight = JSON.stringify([derivePublicState(s), derivePlayerSecret(s, "p3")]);
    s = onPhaseTimeout(s);
    const atDawn = JSON.stringify([derivePublicState(s), derivePlayerSecret(s, "p3")]);
    expect(duringNight + atDawn).not.toMatch(/jam/i);
    expect(derivePublicState(s).recap).toBeUndefined();
  });

  it("works once per game and never carries into the next night", () => {
    let s = reduce(stateWith(EIGHT), { type: "siluwa_jam", playerId: "p2" });
    expect(() => reduce(s, { type: "siluwa_jam", playerId: "p2" })).toThrow("ability_used");
    s = onPhaseTimeout(s); // dawn (the seer slept: the jam is wasted)
    expect(s.log).toContainEqual({ type: "jam_wasted", round: 1 });
    s = onPhaseTimeout(onPhaseTimeout(onPhaseTimeout(s))); // discussion → vote → night 2
    expect([s.phase, s.round]).toEqual(["night", 2]);
    expect(derivePlayerSecret(s, "p2")).toMatchObject({ jamUsed: true });
    expect(() => reduce(s, { type: "siluwa_jam", playerId: "p2" })).toThrow("ability_used");
    s = onPhaseTimeout(reduce(s, { type: "seer_inspect", playerId: "p3", target: "p6" }));
    expect(s.seerResults["p3"]).toEqual([{ round: 2, target: "p6", isMonster: false }]);
  });

  it("belongs to a living si'luwa, at night", () => {
    expect(() => reduce(stateWith(EIGHT), { type: "siluwa_jam", playerId: "p1" })).toThrow("not_a_siluwa");
    expect(() => reduce(stateWith(EIGHT, "vote"), { type: "siluwa_jam", playerId: "p2" })).toThrow("wrong_phase");
    const dead = stateWith(EIGHT);
    byId(dead, "p2").alive = false;
    expect(() => reduce(dead, { type: "siluwa_jam", playerId: "p2" })).toThrow("not_alive");
  });
});

describe("poet", () => {
  const VOTES: GameAction[] = ["p1", "p2", "p3", "p4"].map((playerId) => ({ type: "cast_vote", playerId, target: "p6" }));

  it("voids the vote; it is announced after closing, never before", () => {
    let s = apply(stateWith(EIGHT, "vote"), VOTES);
    const before = JSON.stringify(derivePublicState(s));
    s = reduce(s, { type: "poet_cancel", playerId: "p5" });
    expect(JSON.stringify(derivePublicState(s))).toBe(before);
    s = onPhaseTimeout(s);
    expect(s.phase).toBe("execution");
    expect(byId(s, "p6").alive).toBe(true);
    const pub = derivePublicState(s);
    expect(pub.lastVote).toEqual({ round: 1, eliminatedId: null, cancelled: true });
    expect(pub.players.every((p) => p.role === undefined)).toBe(true);
    s = onPhaseTimeout(s);
    expect([s.phase, s.round]).toEqual(["night", 2]);
  });

  it("also voids a runoff, and a tie cannot slip into a runoff past the poem", () => {
    let s = stateWith(EIGHT, "runoff", { runoffCandidates: ["p6", "p7"] });
    s = onPhaseTimeout(apply(s, [...VOTES, { type: "poet_cancel", playerId: "p5" }]));
    expect(s.phase).toBe("execution");
    expect(byId(s, "p6").alive).toBe(true);
    let tie = apply(stateWith(EIGHT, "vote"), [
      { type: "cast_vote", playerId: "p1", target: "p6" },
      { type: "cast_vote", playerId: "p2", target: "p7" },
      { type: "poet_cancel", playerId: "p5" },
    ]);
    tie = onPhaseTimeout(tie);
    expect(tie.phase).toBe("execution");
  });

  it("works once per game and leaves later votes alone", () => {
    let s = reduce(stateWith(EIGHT, "vote"), { type: "poet_cancel", playerId: "p5" });
    expect(() => reduce(s, { type: "poet_cancel", playerId: "p5" })).toThrow("ability_used");
    for (let i = 0; i < 5; i++) s = onPhaseTimeout(s); // execution, night, dawn, discussion, vote
    expect([s.phase, s.round]).toEqual(["vote", 2]);
    expect(() => reduce(s, { type: "poet_cancel", playerId: "p5" })).toThrow("ability_used");
    s = onPhaseTimeout(apply(s, VOTES));
    expect(s.lastVote?.eliminatedId).toBe("p6");
    expect(derivePublicState(s).lastVote?.cancelled).toBe(false);
  });

  it("belongs to a living poet, while voting", () => {
    expect(() => reduce(stateWith(EIGHT, "vote"), { type: "poet_cancel", playerId: "p6" })).toThrow("not_a_poet");
    expect(() => reduce(stateWith(EIGHT), { type: "poet_cancel", playerId: "p5" })).toThrow("wrong_phase");
  });
});

describe("recap — the secret history, only at game end", () => {
  it.each([7, 9, 16])("is absent in every earlier phase and complete at the end (%i players)", (n) => {
    let s = init({ seed: `recap-${n}`, playerIds: ids(n), settings: { siluwa: true, poet: true } });
    const seen = new Set<string>();
    for (let i = 0; s.phase !== "ended"; i++) {
      if (i > 500) throw new Error("did not terminate");
      seen.add(s.phase);
      const pub = derivePublicState(s);
      expect(pub).not.toHaveProperty("recap");
      expect(JSON.stringify(pub)).not.toMatch(/seer_result|jam|isMonster|protectedId/);
      const alive = s.players.filter((p) => p.alive);
      const monsters = alive.filter((p) => TEAM_OF[p.role] === "monsters");
      const village = alive.filter((p) => TEAM_OF[p.role] === "village");
      if (s.phase === "night") {
        for (const m of monsters) s = reduce(s, { type: "monster_pick", playerId: m.id, target: village[0]!.id });
        const seer = alive.find((p) => p.role === "seer");
        if (seer) s = reduce(s, { type: "seer_inspect", playerId: seer.id, target: monsters[0]!.id });
      } else if (s.phase === "vote") {
        for (const p of alive) s = reduce(s, { type: "cast_vote", playerId: p.id, target: monsters[0]?.id ?? SKIP });
      }
      s = onPhaseTimeout(s);
    }
    expect(seen).toContain("execution");
    const recap = derivePublicState(s).recap!;
    expect(recap).toEqual(s.log);
    expect(recap.filter((e) => e.type === "night_result")).toHaveLength(s.round);
    expect(recap.at(-1)?.type).toBe("game_end");
  });
});
