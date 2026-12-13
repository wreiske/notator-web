"use client";

import { useState } from "react";
import { Check, Link2, Printer } from "lucide-react";
import { absolute } from "@/lib/site/meta";

export function ArticleTools({ path }: { path: string }) {
  const [copied, setCopied] = useState<boolean>();
  const url = absolute(path);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="nt-tools">
      <button onClick={copy} aria-live="polite">
        {copied ? (
          <>
            <Check size={17} aria-hidden />
            Copied
          </>
        ) : (
          <>
            <Link2 size={18} aria-hidden />
            Copy link
          </>
        )}
      </button>
      <button onClick={() => window.print()}>
        <Printer size={17} aria-hidden />
        Print guide
      </button>
      {copied === false && (
        <input
          aria-label="Select and copy guide URL"
          readOnly
          value={url}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </div>
  );
}
