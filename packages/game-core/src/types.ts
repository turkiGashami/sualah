// Pure domain types for Sualah. No I/O, no Date, no Math.random anywhere in
// game-core — see rng.ts for deterministic, seed-driven randomness.

export type Role = "villager" | "seer" | "guard" | "ghoul" | "siluwa" | "poet";
export type Team = "village" | "monsters";

/** Maps a role to its team. Ghouls and the si'luwa are the monsters. */
export const TEAM_OF: Record<Role, Team> = {
  villager: "village",
  seer: "village",
  guard: "village",
  ghoul: "monsters",
  siluwa: "monsters",
  poet: "village",
};

/** Roles the host opts into per game. Off by default. */
export const OPTIONAL_ROLES = ["siluwa", "poet"] as const;
export type OptionalRole = (typeof OPTIONAL_ROLES)[number];

/** Below this there is a single monster, so optional roles are left out. */
export const OPTIONAL_ROLES_MIN_PLAYERS = 7;

/**
 * Dwell phases the engine actually rests in. `win_check` is computed inline
 * during transitions (instantaneous), never dwelt on, but kept in the union so
 * the DB enum and any UI can reference it.
 */
export type Phase =
  | "role_reveal"
  | "night"
  | "dawn"
  | "discussion"
  | "vote"
  | "runoff"
  | "execution"
  | "win_check"
  | "ended";

export type PlayerId = string;

/** Sentinel target for a "skip / no expulsion" vote. */
export const SKIP = "skip";
export type VoteTarget = PlayerId | typeof SKIP;

export interface TimerSettings {
  roleRevealMs: number;
  nightMs: number;
  dawnMs: number;
  discussionMs: number;
  voteMs: number;
  runoffMs: number;
  executionMs: number;
}

export interface Settings extends TimerSettings {
  /** Deal a si'luwa in place of one ghoul (from 7 players up). */
  siluwa: boolean;
  /** Deal a poet in place of one villager (from 7 players up). */
  poet: boolean;
}

export const DEFAULT_TIMERS: TimerSettings = {
  roleRevealMs: 15_000,
  nightMs: 60_000,
  dawnMs: 6_000,
  discussionMs: 180_000, // 3 min default
  voteMs: 45_000,
  runoffMs: 20_000,
  executionMs: 7_000,
};

export const DEFAULT_SETTINGS: Settings = { ...DEFAULT_TIMERS, siluwa: false, poet: false };

/** Host-configurable discussion durations (§7): 2 / 3 / 5 minutes. */
export const DISCUSSION_OPTIONS_MS = [120_000, 180_000, 300_000] as const;

export const MIN_PLAYERS = 5;
export const MAX_PLAYERS = 16;

export type EliminationCause = "night" | "vote" | "host";

export interface PlayerRuntime {
  id: PlayerId;
  role: Role;
  alive: boolean;
  /** Connection state; drives the disconnect-skip rules (§7). */
  connected: boolean;
  eliminatedRound?: number;
  eliminatedBy?: EliminationCause;
  /**
   * Whether this player's role has been publicly revealed. True only at
   * game end — NEVER at dawn for a night victim nor after a vote expulsion.
   */
  roleRevealed: boolean;
}

export interface SeerResult {
  round: number;
  target: PlayerId;
  /** What the seer was SHOWN — inverted on a night the si'luwa jammed. */
  isMonster: boolean;
}

export interface NightActions {
  /** Each alive monster's latest pick. null = explicit abstain. */
  monsterPicks: Record<PlayerId, PlayerId | null>;
  seer?: { seerId: PlayerId; target: PlayerId };
  guard?: { guardId: PlayerId; target: PlayerId };
  /** The si'luwa spent her once-per-game trick tonight. */
  jammed?: boolean;
}

export type GameEvent =
  | {
      type: "night_result";
      round: number;
      victimId: PlayerId | null;
      protectedId: PlayerId | null;
    }
  | {
      type: "seer_result";
      round: number;
      targetId: PlayerId;
      /** What the seer was shown; wrong when jammed. */
      isMonster: boolean;
      jammed: boolean;
    }
  /** The si'luwa jammed a night on which the seer inspected nobody. */
  | { type: "jam_wasted"; round: number }
  | {
      type: "elimination";
      round: number;
      phase: "vote" | "runoff";
      targetId: PlayerId | null;
      tied: PlayerId[];
      /** The poet cancelled this vote. */
      cancelled?: boolean;
    }
  | { type: "host_remove"; round: number; targetId: PlayerId }
  | { type: "game_end"; winner: Team; round: number };

/**
 * The FULL authoritative state. Lives in game_sessions.state (server-only).
 * Contains every secret (roles, night targets, seer results) — must NEVER be
 * broadcast or exposed to any client. See derivePublicState() for the safe view.
 */
export interface SualahState {
  version: 1;
  seed: string;
  /** Advances every time randomness is consumed; makes replays identical. */
  rngCursor: number;
  round: number;
  phase: Phase;
  players: PlayerRuntime[];
  night: NightActions;
  /** Guard cannot protect the same target two consecutive nights (§7). */
  guardLastTarget: PlayerId | null;
  /** Per-seer history of inspection results. */
  seerResults: Record<PlayerId, SeerResult[]>;
  /** Once-per-game abilities already spent (absent in older sessions). */
  spent?: { jam?: boolean; poem?: boolean };
  /** The poet cancelled the OPEN vote. Secret until the vote closes. */
  votePoem?: boolean;
  /** Active day-vote ballots for the current vote/runoff phase. */
  votes: Record<PlayerId, VoteTarget>;
  /** Candidates a runoff is restricted to (set when entering runoff). */
  runoffCandidates: PlayerId[] | null;
  lastNight: { round: number; victimId: PlayerId | null; protectedId: PlayerId | null } | null;
  lastVote: {
    round: number;
    phase: "vote" | "runoff";
    eliminatedId: PlayerId | null;
    tied: PlayerId[];
    cancelled?: boolean;
  } | null;
  winner: Team | null;
  settings: Settings;
  log: GameEvent[];
}

/**
 * The PUBLIC projection — alive/dead, phase, round, and only roles that have
 * already been revealed. Safe to broadcast and to store in public_state.
 */
export interface PublicState {
  version: 1;
  round: number;
  phase: Phase;
  players: PublicPlayer[];
  /** Dawn announcement: who died last night (role still hidden), or null. */
  lastNight: { round: number; victimId: PlayerId | null } | null;
  /** Last day-vote outcome (revealed AFTER the phase closes). */
  lastVote: { round: number; eliminatedId: PlayerId | null; cancelled: boolean } | null;
  /** Tied candidates a runoff is restricted to (public, not a secret). */
  runoffCandidates: PlayerId[] | null;
  winner: Team | null;
  /** Optional roles dealt this game — announced to all, never who holds them. */
  optionalRoles: OptionalRole[];
  /** At ended: every role is laid bare. */
  ended: boolean;
  /** The full secret history. Present ONLY once the game has ended. */
  recap?: GameEvent[];
}

export interface PublicPlayer {
  id: PlayerId;
  alive: boolean;
  connected: boolean;
  /** Present ONLY when roleRevealed is true. Hidden otherwise. */
  role?: Role;
  eliminatedBy?: EliminationCause;
  eliminatedRound?: number;
}
