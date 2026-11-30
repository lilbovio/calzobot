import { AnimatePresence, motion, useReducedMotion, type Variants } from "framer-motion";
import { RefreshCw } from "lucide-react";
import { useCallback, useState } from "react";
import { useSearchParams } from "react-router";
import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/PageHeader";
import { ReadOnlyNotice } from "../components/ui/ReadOnlyNotice";
import { SegmentedControl, type SegmentedOption } from "../components/ui/SegmentedControl";
import { api } from "../lib/api";
import { easeApple } from "../motion";
import { BansPanel, JailsPanel } from "../features/moderation/TimedPanels";
import { WarnsPanel } from "../features/moderation/WarnsPanel";
import { DetailSheet } from "../features/moderation/DetailSheet";
import { SummaryPills } from "../features/moderation/SummaryPills";
import { useResource } from "../features/moderation/hooks";
import type { ModerationDetail, ModerationTab } from "../features/moderation/types";

const TABS: SegmentedOption<ModerationTab>[] = [
  { value: "jails", label: "Jails activos", shortLabel: "Jails" },
  { value: "bans", label: "Baneos temporales", shortLabel: "Baneos" },
  { value: "warns", label: "Advertencias" },
];

function parseTab(value: string | null): ModerationTab {
  return TABS.some(tab => tab.value === value) ? (value as ModerationTab) : "jails";
}

const fetchOverview = () => api.overview();

/**
 * Moderación: active jails, temp bans and warns. Read-only for moderators and administrators.
 * The active tab lives in ?tab= so it can be linked.
 */
export default function Moderation() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = parseTab(searchParams.get("tab"));
  const reduce = useReducedMotion();

  const [direction, setDirection] = useState<1 | -1>(1);
  const [version, setVersion] = useState(0);
  const [panelLoading, setPanelLoading] = useState(false);
  const [detail, setDetail] = useState<ModerationDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  const overview = useResource(fetchOverview, [version]);
  const refreshing = overview.loading || panelLoading;

  const selectTab = (next: ModerationTab) => {
    if (next === tab) return;
    const from = TABS.findIndex(option => option.value === tab);
    const to = TABS.findIndex(option => option.value === next);
    setDirection(to > from ? 1 : -1);
    setSearchParams({ tab: next }, { replace: true });
  };

  const openDetail = useCallback((next: ModerationDetail) => {
    setDetail(next);
    setDetailOpen(true);
  }, []);

  const closeDetail = useCallback(() => setDetailOpen(false), []);

  const slide: Variants = {
    enter: (dir: number) => ({ opacity: 0, x: reduce ? 0 : 36 * dir }),
    center: { opacity: 1, x: 0, transition: { duration: 0.35, ease: easeApple } },
    exit: (dir: number) => ({ opacity: 0, x: reduce ? 0 : -36 * dir, transition: { duration: 0.2, ease: easeApple } }),
  };

  const panelProps = { version, onLoadingChange: setPanelLoading, onOpen: openDetail };

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Moderación"
        description="Jails activos, baneos temporales y advertencias."
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setVersion(value => value + 1)}
            aria-label="Actualizar datos de moderación"
            aria-busy={refreshing || undefined}
          >
            <motion.span
              aria-hidden
              className="inline-flex"
              animate={refreshing && !reduce ? { rotate: 360 } : { rotate: 0 }}
              transition={refreshing ? { duration: 0.9, repeat: Infinity, ease: "linear" } : { duration: 0.35, ease: easeApple }}
            >
              <RefreshCw className="size-4" />
            </motion.span>
            Actualizar
          </Button>
        }
      />

      <ReadOnlyNotice>
        Solo lectura. Los cambios de moderación se hacen desde el bot; aquí puedes revisar el estado actual.
      </ReadOnlyNotice>

      <SummaryPills counts={overview.data?.counts ?? null} />

      <SegmentedControl
        label="Sección de moderación"
        options={TABS}
        value={tab}
        onChange={selectTab}
        fullWidth
        className="sm:w-auto sm:self-start"
      />

      <AnimatePresence mode="wait" initial={false} custom={direction}>
        <motion.div
          key={tab}
          custom={direction}
          variants={slide}
          initial="enter"
          animate="center"
          exit="exit"
          className="min-w-0"
        >
          {tab === "jails" ? <JailsPanel {...panelProps} /> : null}
          {tab === "bans" ? <BansPanel {...panelProps} /> : null}
          {tab === "warns" ? <WarnsPanel {...panelProps} /> : null}
        </motion.div>
      </AnimatePresence>

      <DetailSheet open={detailOpen} detail={detail} onClose={closeDetail} />
    </div>
  );
}
