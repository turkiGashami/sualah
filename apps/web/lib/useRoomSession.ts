"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ensureAnon } from "./auth";
import { fetchRoomByCode, fetchSessionByRoom, fetchPlayers, type PlayerRow, type SessionPublicRow } from "./data";
import { subscribeRoom } from "./realtime";
import { api } from "./api";
import type { PublicState, Settings } from "@sualah/game-core";

interface Options {
  advanceOnExpire?: boolean;
  onReaction?: (emoji: string) => void;
  onPhaseChange?: (phase: string) => void;
}

export interface RoomSession {
  ready: boolean;
  notFound: boolean;
  uid: string | null;
  roomId: string | null;
  hostId: string | null;
  sessionId: string | null;
  pub: PublicState | null;
  deadlineAt: string | null;
  phase: string | null;
  status: string;
  settings: Partial<Settings>;
  players: PlayerRow[];
  nameOf: (id: string | null | undefined) => string;
  refresh: () => void;
}

export function useRoomSession(code: string, opts: Options = {}): RoomSession {
  const [uid, setUid] = useState<string | null>(null);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [hostId, setHostId] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("lobby");
  const [settings, setSettings] = useState<Partial<Settings>>({});
  const [notFound, setNotFound] = useState(false);
  const [players, setPlayers] = useState<PlayerRow[]>([]);
  const [session, setSession] = useState<SessionPublicRow | null>(null);

  const advancing = useRef(false);
  const cbRef = useRef(opts);
  cbRef.current = opts;
  const lastPhase = useRef<string | null>(null);

  // Refreshes overlap (bursts of broadcasts); only the newest answer counts.
  const sessionReq = useRef(0);
  const roomReq = useRef(0);

  const refreshSession = useCallback(async (rid: string) => {
    const req = ++sessionReq.current;
    const s = await fetchSessionByRoom(rid);
    if (req !== sessionReq.current) return;
    setSession(s);
    if (s && s.phase !== lastPhase.current) {
      lastPhase.current = s.phase;
      cbRef.current.onPhaseChange?.(s.phase);
    }
  }, []);
  const refreshPlayers = useCallback(async (rid: string) => setPlayers(await fetchPlayers(rid)), []);

  // Room status/settings + roster. Session first, so leaving the lobby never
  // flashes the previous game's result.
  const refreshAll = useCallback(
    async (rid: string) => {
      const req = ++roomReq.current;
      const [room] = await Promise.all([fetchRoomByCode(code), refreshPlayers(rid), refreshSession(rid)]);
      if (req !== roomReq.current || !room || room.id !== rid) return;
      setStatus(room.status);
      setSettings(room.settings);
    },
    [code, refreshPlayers, refreshSession],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const id = await ensureAnon();
      if (cancelled) return;
      setUid(id);
      const room = await fetchRoomByCode(code);
      if (!room) {
        setNotFound(true);
        return;
      }
      setRoomId(room.id);
      setHostId(room.host_id);
      setStatus(room.status);
      setSettings(room.settings);
      await refreshAll(room.id);
    })();
    return () => {
      cancelled = true;
    };
  }, [code, refreshAll]);

  useEffect(() => {
    if (!roomId) return;
    return subscribeRoom(code, {
      onState: () => void refreshSession(roomId),
      onGameStarted: () => void refreshAll(roomId),
      onLobby: () => void refreshAll(roomId),
      onReaction: (p) => cbRef.current.onReaction?.(p.emoji),
    });
  }, [roomId, code, refreshSession, refreshAll]);

  // A locked phone misses broadcasts (a rematch, a new phase): catch up on wake.
  useEffect(() => {
    if (!roomId) return;
    const onWake = () => {
      if (document.visibilityState === "visible") void refreshAll(roomId);
    };
    document.addEventListener("visibilitychange", onWake);
    return () => document.removeEventListener("visibilitychange", onWake);
  }, [roomId, refreshAll]);

  // Backup timer: when the server deadline passes, nudge advance-phase. The
  // server's optimistic guard makes concurrent nudges (TV + phones) harmless.
  useEffect(() => {
    if (!opts.advanceOnExpire || !session || session.phase === "ended" || !session.phase_deadline_at) return;
    const sid = session.id;
    const deadline = Date.parse(session.phase_deadline_at);
    const t = setInterval(() => {
      if (deadline - Date.now() <= 0 && !advancing.current) {
        advancing.current = true;
        void api
          .advance(sid)
          .catch(() => {})
          .finally(() => {
            advancing.current = false;
          });
      }
    }, 500);
    return () => clearInterval(t);
  }, [session, opts.advanceOnExpire]);

  const nameOf = useCallback(
    (id: string | null | undefined) => players.find((p) => p.id === id)?.nickname ?? "؟",
    [players],
  );

  return {
    ready: uid !== null && roomId !== null,
    notFound,
    uid,
    roomId,
    hostId,
    sessionId: session?.id ?? null,
    pub: session?.public_state ?? null,
    deadlineAt: session?.phase_deadline_at ?? null,
    phase: session?.phase ?? null,
    status,
    settings,
    players,
    nameOf,
    refresh: () => {
      if (roomId) void refreshAll(roomId);
    },
  };
}
