"use client";

import { StatusBadge } from "@/components/portal/status-badge";

import { useMemo } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EditMilestoneModal } from "./edit-milestone-modal";
import { NewMilestoneDialog } from "./new-milestone-dialog";
import {
  MilestoneDueFlag,
  MilestoneStatusBadge,
  MilestoneStatusIcon,
  isMilestoneDueSoonOrOverdue,
} from "./nonprofit-status-badges";
import {
  updateMilestoneStatusAction,
  type Milestone,
} from "./nonprofit-status-actions";
import type { MilestoneStatus } from "./nonprofit-status-form";
import type { PersonListItem } from "../../people/actions";
import { Spinner } from "@/components/ui/spinner";
import { formatCalendarDate, personDisplayName } from "@/lib/format";
import { EmptyState } from "@/components/portal/empty-state";
import { TaskFilterBar } from "@/components/portal/task-table";
import {
  matchesTaskOwnerAndDue,
  taskOwnerOptions,
  type TaskFilterContext,
  type TaskFilters,
} from "@/lib/portal/task-list";

// The Phase 1-5 checklist from supabase/migrations/20260824210000_create_nonprofit_status_milestones.sql,
// in migration order. `milestones` already arrives sorted by `sort_order`
// (see page.tsx's query), which keeps rows stable within a phase; this array
// pins the phase *group* (card) order, since `sort_order` only orders within
// a group, not across phases.
const PHASE_ORDER = [
  "Phase 1 — Now (founding/legal package)",
  "Phase 2 — Incorporation (NJ)",
  "Phase 3 — Federal (501(c)(3))",
  "Phase 4 — State fundraising registration (NJ)",
  "Phase 4 — State fundraising registration (NY)",
  "Phase 5 — Fundraising infrastructure",
];

function groupByPhase(milestones: Milestone[]) {
  const groups = new Map<string, Milestone[]>();
  for (const milestone of milestones) {
    const existing = groups.get(milestone.phase);
    if (existing) {
      existing.push(milestone);
    } else {
      groups.set(milestone.phase, [milestone]);
    }
  }
  return [...groups.entries()].sort(([a], [b]) => {
    const rankA = PHASE_ORDER.indexOf(a);
    const rankB = PHASE_ORDER.indexOf(b);
    if (rankA === -1 && rankB === -1) return a.localeCompare(b);
    if (rankA === -1) return 1;
    if (rankB === -1) return -1;
    return rankA - rankB;
  });
}

const STATUS_LABELS: Record<MilestoneStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  done: "Done",
  cancelled: "Cancelled",
};

function MilestoneStatusSelect({ milestone }: { milestone: Milestone }) {
  const { isPending, runWithToast: run } = useActionWithRefresh();

  function handleChange(value: MilestoneStatus | null) {
    if (!value) return;
    run(() => updateMilestoneStatusAction(milestone.id, value), {
      success: `${milestone.description} — ${STATUS_LABELS[value]}.`,
      error: "Could not update the milestone. Please try again.",
    });
  }

  return (
    <Select
      value={milestone.status}
      onValueChange={handleChange}
      disabled={isPending}
    >
      <SelectTrigger
        className="h-8 w-40"
        aria-label={`Status for ${milestone.description}`}
      >
        {isPending ? <Spinner /> : null}
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="not_started">
          <MilestoneStatusIcon status="not_started" />
          Not started
        </SelectItem>
        <SelectItem value="in_progress">
          <MilestoneStatusIcon status="in_progress" />
          In progress
        </SelectItem>
        <SelectItem value="done">
          <MilestoneStatusIcon status="done" />
          Done
        </SelectItem>
        <SelectItem value="cancelled">
          <MilestoneStatusIcon status="cancelled" />
          Cancelled
        </SelectItem>
      </SelectContent>
    </Select>
  );
}

export function NonprofitStatusChecklist({
  milestones,
  people,
  canManage,
  filters,
  filterContext,
}: {
  milestones: Milestone[];
  people: PersonListItem[];
  canManage: boolean;
  /** Owner and due, from the URL (#1659). Status is the checklist's own. */
  filters: TaskFilters;
  filterContext: TaskFilterContext;
}) {
  const completeCount = useMemo(
    () => milestones.filter((m) => m.status === "done").length,
    [milestones],
  );
  const atRiskCount = useMemo(
    () => milestones.filter((m) => isMilestoneDueSoonOrOverdue(m)).length,
    [milestones],
  );
  // The counts above stay the whole checklist's; the filters narrow the rows.
  const visibleMilestones = useMemo(
    () =>
      milestones.filter((milestone) =>
        matchesTaskOwnerAndDue(
          {
            owner: milestone.owner,
            dueDate: milestone.due_date,
            isDone:
              milestone.status === "done" || milestone.status === "cancelled",
          },
          filters,
          filterContext,
        ),
      ),
    [milestones, filters, filterContext],
  );
  const owners = useMemo(() => taskOwnerOptions(milestones), [milestones]);
  const phaseGroups = useMemo(
    () => groupByPhase(visibleMilestones),
    [visibleMilestones],
  );

  return (
    <div className="space-y-6">
      <div className="rainbow-surface flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] p-4 shadow-md">
        <div className="flex flex-wrap items-center gap-3">
          <p className="app-muted text-sm">
            {completeCount} of {milestones.length} complete
          </p>
          {atRiskCount > 0 && (
            <StatusBadge tone="warning" className="gap-1">
              {atRiskCount} due soon or overdue
            </StatusBadge>
          )}
        </div>
        {canManage && (
          <NewMilestoneDialog people={people} existingPhases={PHASE_ORDER} />
        )}
        <div className="basis-full">
          <TaskFilterBar filters={filters} owners={owners} showStatus={false} />
        </div>
      </div>

      {milestones.length > 0 && phaseGroups.length === 0 ? (
        <Card>
          <CardContent className="px-0">
            <EmptyState
              title="No milestones match these filters"
              description="Change the owner or due filter above to see more."
            />
          </CardContent>
        </Card>
      ) : phaseGroups.length === 0 ? (
        <Card>
          <CardContent className="px-0">
            <EmptyState
              title="No milestones recorded yet"
              description={
                canManage
                  ? "Add the first one with Add milestone above."
                  : "Milestones appear here once a governance manager adds them."
              }
            />
          </CardContent>
        </Card>
      ) : (
        phaseGroups.map(([phase, items]) => {
          const phaseComplete = items.filter((m) => m.status === "done").length;
          return (
            <Card key={phase}>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-baseline justify-between gap-2">
                  <span>{phase}</span>
                  <span className="app-muted text-xs font-normal">
                    {phaseComplete} of {items.length} complete
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="px-0">
                {/*
                  Sticky header only, and no PortalDataTable: `sort_order`
                  pins the checklist's reading order within a phase, so
                  sorting has nothing to offer, and paging a phase would
                  split a checklist the reader is meant to see whole.
                */}
                <Table stickyHeader="page">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Status</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead hideBelow="sm">Owner</TableHead>
                      <TableHead>Due date</TableHead>
                      <TableHead className="w-0">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((milestone) => (
                      <TableRow key={milestone.id}>
                        <TableCell>
                          {canManage ? (
                            <MilestoneStatusSelect milestone={milestone} />
                          ) : (
                            <MilestoneStatusBadge status={milestone.status} />
                          )}
                        </TableCell>
                        <TableCell className="max-w-md whitespace-normal">
                          {milestone.description}
                        </TableCell>
                        <TableCell hideBelow="sm" className="app-muted">
                          {personDisplayName(milestone.owner)}
                        </TableCell>
                        <TableCell className="app-muted">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>
                              {formatCalendarDate(milestone.due_date)}
                            </span>
                            <MilestoneDueFlag
                              dueDate={milestone.due_date}
                              status={milestone.status}
                            />
                          </div>
                        </TableCell>
                        <TableCell>
                          {canManage && (
                            <EditMilestoneModal
                              milestone={milestone}
                              people={people}
                              existingPhases={PHASE_ORDER}
                            />
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          );
        })
      )}
    </div>
  );
}
