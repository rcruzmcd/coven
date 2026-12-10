import { Badge } from "@/components/ui/badge";
import type { EventAccessArea } from "@/lib/auth/event-access";
import {
  splitGrantAreas,
  type EventAccessAreaOption,
} from "./event-access-shared";

/**
 * A grant's areas as badges: sensitive ones marked, and an area the tenant no
 * longer offers struck through, since it gives no access (#1686). The event's
 * Access card and Administration > Users (#1992) both render a grant this way.
 */
export function EventAccessAreaBadges({
  grantAreas,
  areas,
}: {
  grantAreas: readonly EventAccessArea[];
  areas: readonly EventAccessAreaOption[];
}) {
  const { active, withdrawn } = splitGrantAreas(grantAreas, areas);
  return (
    <div className="flex flex-wrap gap-1">
      {active.map((area) => (
        <Badge
          key={area.key}
          variant={area.sensitive ? "warning" : "secondary"}
        >
          {area.label}
        </Badge>
      ))}
      {withdrawn.map((area) => (
        <Badge
          key={area.key}
          variant="muted"
          className="line-through"
          title="No longer offered by the organization, so it gives no access"
        >
          {area.label}
        </Badge>
      ))}
    </div>
  );
}
