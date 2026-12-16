import { FinnLogo } from "@/components/FinnLogo";
import {
  PRODUCT_LICENSE,
  PRODUCT_LICENSE_URL,
  PRODUCT_NAME,
  PRODUCT_VERSION,
} from "@/lib/brand";
import { cn } from "@/lib/utils";

/** End-of-page Finn mark + tagline (not used in the sidebar). */
export function FinnVanityComponent({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-col items-center text-center", className)}>
      <div className="h-50 shrink-0" aria-hidden />
      <div className="flex flex-col items-center gap-3">
        <FinnLogo variant="icon" className="size-11 shadow-sm" title={PRODUCT_NAME} />
        <p className="text-[0.8125rem] leading-snug text-muted-foreground">
          Made with 💙 for the community
        </p>
        <p className="text-[0.6875rem] leading-snug text-muted-foreground/70">
          {PRODUCT_NAME} v{PRODUCT_VERSION}
          {" · "}
          <a
            href={PRODUCT_LICENSE_URL}
            target="_blank"
            rel="noreferrer"
            className="underline-offset-2 hover:text-muted-foreground hover:underline"
          >
            {PRODUCT_LICENSE} License
          </a>
        </p>
      </div>
    </div>
  );
}
