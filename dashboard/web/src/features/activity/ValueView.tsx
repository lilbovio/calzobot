import type { ReactNode } from "react";

/** Keys whose string values are Discord IDs and render as mono pills. */
const ID_KEYS = new Set([
  "LOG_CHANNEL_ID",
  "AUDITORY_CHANNEL_ID",
  "REPORT_CHANNEL_ID",
  "JAIL_ROLE_ID",
  "TICKETS_CATEGORY_ID",
  "videosChannel",
  "youtubeChannelId",
]);

const SNOWFLAKE = /^\d{15,22}$/;

const FIELD_LABELS: Record<string, string> = {
  channelId: "Canal",
  message: "Mensaje",
  image: "Imagen",
};

/**
 * Discord ID or setting value shown as a mono pill.
 */
export function IdPill({ value }: { value: string }): ReactNode {
  return (
    <code className="inline-flex max-w-full items-center rounded-md bg-fg/8 px-1.5 py-0.5 font-mono text-[12px] leading-5 break-all text-fg">
      {value}
    </code>
  );
}

export interface ValueViewProps {
  /** Settings key, used to decide whether a string is an ID. */
  settingKey?: string;
  value: unknown;
}

/**
 * Renders any old/new value from settingschanges readably:
 * IDs as mono pills, arrays as chips, objects as labelled fields, null as an em dash.
 */
export function ValueView({ settingKey, value }: ValueViewProps) {
  if (value === null || value === undefined || value === "") {
    return <span className="text-fg-muted">—</span>;
  }
  if (typeof value === "boolean") return <span className="text-fg">{value ? "Sí" : "No"}</span>;
  if (typeof value === "number") return <span className="font-mono text-fg">{value}</span>;

  if (typeof value === "string") {
    if ((settingKey && ID_KEYS.has(settingKey)) || settingKey === "prefix" || SNOWFLAKE.test(value)) {
      return settingKey === "prefix" ? (
        <code className="inline-flex items-center rounded-md bg-fg/8 px-1.5 py-0.5 font-mono text-[12px] leading-5 text-fg">{value}</code>
      ) : (
        <IdPill value={value} />
      );
    }
    return <span className="max-w-prose break-words text-fg">{value}</span>;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-fg-muted">Ninguno</span>;
    return (
      <ul className="flex flex-wrap gap-1.5">
        {value.map((entry: unknown, index) => (
          <li
            key={`${index}-${String(entry)}`}
            className="inline-flex max-w-full items-center rounded-full bg-accent/12 px-2.5 py-0.5 font-mono text-xs break-all text-accent"
          >
            {String(entry)}
          </li>
        ))}
      </ul>
    );
  }

  if (typeof value === "object") {
    return (
      <dl className="grid gap-1">
        {Object.entries(value as Record<string, unknown>).map(([field, entry]) => (
          <div key={field} className="flex flex-wrap gap-x-1.5">
            <dt className="text-fg-muted">{FIELD_LABELS[field] ?? field}:</dt>
            <dd className="min-w-0">
              {field === "channelId" && typeof entry === "string" ? <IdPill value={entry} /> : <ValueView value={entry} />}
            </dd>
          </div>
        ))}
      </dl>
    );
  }

  return <span className="text-fg">{String(value)}</span>;
}
