import { cn } from "@/lib/utils";

type FinnLogoProps = {
  /** `icon` = blue tile + white fin; `mark` = currentColor fin (sidebar / wordmark). */
  variant?: "icon" | "mark";
  className?: string;
  title?: string;
};

const FIN_PATH =
  "M9 23.8c1.1-7.5 5.2-13.2 10.6-15.4.9-.4 1.9.3 1.9 1.3-.2 3.6.4 7.4 2.6 10.6l1.2 1.8c.5.8-.1 1.9-1.1 1.8-2.6-.2-5.1-1.1-7.2-2.5-2 1.2-4.2 1.9-6.5 2.2-.9.1-1.7-.6-1.5-1.5.1-.8.4-1.5.9-2.1z";

const FIN_MARK_PATH =
  "M7.5 24.2c1.3-8.6 6-15.1 12.2-17.6 1.1-.4 2.2.4 2.2 1.6-.2 4.1.5 8.5 3 12.2l1.4 2.1c.6.9-.2 2.1-1.3 2-3-.3-5.8-1.3-8.2-2.9-2.3 1.3-4.8 2.2-7.4 2.5-1 .1-1.9-.7-1.7-1.7.1-.9.5-1.7 1.1-2.4z";

/** Finn brand mark: solid dorsal fin. */
export function FinnLogo({ variant = "icon", className, title = "Finn" }: FinnLogoProps) {
  if (variant === "mark") {
    return (
      <svg
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={cn("size-5 shrink-0 text-primary", className)}
        role="img"
        aria-label={title}
      >
        <path fill="currentColor" d={FIN_MARK_PATH} />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("size-8 shrink-0", className)}
      role="img"
      aria-label={title}
    >
      <rect width="32" height="32" rx="7" fill="#2F6FED" />
      <path fill="#FFFFFF" d={FIN_PATH} />
    </svg>
  );
}
