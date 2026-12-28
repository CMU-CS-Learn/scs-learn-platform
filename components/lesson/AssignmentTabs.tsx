"use client";

import type { LucideIcon } from "lucide-react";
import { handleTabListKeyDown } from "@/lib/a11y/tabs";

export type AssignmentTab<T extends string> = { id: T; label: string; icon: LucideIcon };

/** The section tabs of an assignment (Instructions / Submit / Grading): a full-width strip under its title. */
export default function AssignmentTabs<T extends string>({
  idPrefix,
  label,
  tabs,
  active,
  onSelect,
}: {
  idPrefix: string;
  label: string;
  tabs: AssignmentTab<T>[];
  active: T;
  onSelect: (tab: T) => void;
}) {
  return (
    <div className="assignment-tabs" role="tablist" aria-label={label} onKeyDown={handleTabListKeyDown}>
      {tabs.map(({ id, label: tabLabel, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={`${idPrefix}-tab-${id}`}
          aria-controls={`${idPrefix}-tabpanel`}
          aria-selected={active === id}
          tabIndex={active === id ? 0 : -1}
          className={`assignment-tab${active === id ? " is-active" : ""}`}
          onClick={() => onSelect(id)}
        >
          <Icon size={16} aria-hidden="true" />
          {tabLabel}
        </button>
      ))}
    </div>
  );
}
