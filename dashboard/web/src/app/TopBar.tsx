import { Avatar } from "../components/ui/Avatar";
import { useSession } from "./SessionProvider";
import { UserMenu } from "./UserMenu";

/**
 * Sticky header with the guild identity on the left and the user menu on the right.
 */
export function TopBar() {
  const { me } = useSession();
  if (!me) return null;
  return (
    <header className="sticky top-0 z-20 flex items-center justify-between gap-4 bg-bg/70 px-4 pb-3 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] backdrop-blur-glass backdrop-saturate-150 sm:px-8 md:px-10">
      <div className="flex min-w-0 items-center gap-3">
        <Avatar name={me.guild.name} src={me.guild.iconUrl} size="sm" />
        <span className="truncate text-[15px] font-semibold tracking-tight text-fg">{me.guild.name}</span>
      </div>
      <UserMenu />
    </header>
  );
}
