type PlaidHandler = {
  open: () => void;
  exit: (opts?: { force?: boolean }) => void;
  destroy: () => void;
};

type PlaidCreateConfig = {
  token: string;
  onSuccess: (publicToken: string) => void;
  onExit?: (err: { display_message?: string; error_message?: string } | null) => void;
};

type PlaidGlobal = {
  create: (config: PlaidCreateConfig) => PlaidHandler;
};

declare global {
  interface Window {
    Plaid?: PlaidGlobal;
  }
}

function loadPlaidScript(): Promise<PlaidGlobal> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Plaid Link needs a browser."));
  }
  if (window.Plaid) return Promise.resolve(window.Plaid);
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>("script[data-finn-plaid-link]");
    if (existing) {
      existing.addEventListener("load", () => {
        if (window.Plaid) resolve(window.Plaid);
        else reject(new Error("Plaid Link failed to load."));
      });
      existing.addEventListener("error", () => reject(new Error("Plaid Link failed to load.")));
      return;
    }
    const script = document.createElement("script");
    script.src = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
    script.async = true;
    script.dataset.finnPlaidLink = "1";
    script.onload = () => {
      if (window.Plaid) resolve(window.Plaid);
      else reject(new Error("Plaid Link failed to load."));
    };
    script.onerror = () => reject(new Error("Plaid Link failed to load."));
    document.head.appendChild(script);
  });
}

/** Open Plaid Link and resolve with a public token, or null if the user exits. */
export async function openPlaidLink(linkToken: string): Promise<string | null> {
  const Plaid = await loadPlaidScript();
  return new Promise((resolve, reject) => {
    const handler = Plaid.create({
      token: linkToken,
      onSuccess: (publicToken) => {
        handler.destroy();
        resolve(publicToken);
      },
      onExit: (err) => {
        handler.destroy();
        if (err?.display_message || err?.error_message) {
          reject(new Error(err.display_message || err.error_message || "Plaid Link closed."));
          return;
        }
        resolve(null);
      },
    });
    handler.open();
  });
}
