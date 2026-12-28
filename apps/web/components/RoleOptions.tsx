"use client";
import { useEffect, useState } from "react";
import { DEFAULT_SETTINGS, OPTIONAL_ROLES, OPTIONAL_ROLES_MIN_PLAYERS, type OptionalRole, type Settings } from "@sualah/game-core";
import { api } from "@/lib/api";
import { roleLabel, ui } from "@/lib/strings";
import { RoleMark } from "./art";

const BLURB: Record<OptionalRole, string> = { siluwa: ui.siluwaOption, poet: ui.poetOption };

/** Host switches for the optional roles. They apply from the next deal. */
export function RoleOptions({ roomId, initial }: { roomId: string; initial?: Partial<Settings> }) {
  const [on, setOn] = useState<Record<OptionalRole, boolean>>({
    siluwa: initial?.siluwa ?? DEFAULT_SETTINGS.siluwa,
    poet: initial?.poet ?? DEFAULT_SETTINGS.poet,
  });
  // Another host screen (or a late load) may hold the newer value.
  useEffect(() => {
    if (initial) setOn({ siluwa: initial.siluwa ?? false, poet: initial.poet ?? false });
  }, [initial?.siluwa, initial?.poet]);

  const toggle = async (role: OptionalRole) => {
    const next = !on[role];
    setOn((s) => ({ ...s, [role]: next }));
    try {
      await api.updateSettings(roomId, { [role]: next });
    } catch {
      setOn((s) => ({ ...s, [role]: !next })); // never show a role as on when it isn't
    }
  };

  return (
    <div className="space-y-2.5">
      {OPTIONAL_ROLES.map((role) => (
        <button
          key={role}
          type="button"
          role="switch"
          aria-checked={on[role]}
          aria-label={roleLabel[role]}
          onClick={() => toggle(role)}
          className="flex w-full items-center gap-3 rounded-md border-2 border-ink bg-parch px-3 py-2 text-right text-ink"
        >
          <RoleMark role={role} className="h-7 w-7 shrink-0" />
          <span className="flex-1">
            <span className="block font-bold">{roleLabel[role]}</span>
            <span className="block text-sm text-ash">{BLURB[role]}</span>
          </span>
          <span className={`pill ${on[role] ? "bg-olive text-bone" : ""}`}>{on[role] ? "مفعّل" : "بدون"}</span>
        </button>
      ))}
      <p className="text-xs text-ash">{ui.optionalRolesHint(OPTIONAL_ROLES_MIN_PLAYERS)}</p>
    </div>
  );
}
