import { AlertTriangle, X } from 'lucide-react';
import { useState } from 'react';
import { isInAppWebView } from '../media/imageProcessor.js';

export function InAppWebViewBanner() {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed || !isInAppWebView()) {
    return null;
  }

  return (
    <div
      role="status"
      className="relative z-50 flex items-center justify-between gap-3 border-b border-[#d4a038]/40 bg-[#f6e8c6] px-4 py-2 text-sm font-medium text-[#221d1a]"
    >
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-[#c42336]" />
        <span>
          Open in Safari / Chrome for mic/camera recording and calendar saves.
        </span>
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Dismiss browser tip"
        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg hover:bg-[#d4a038]/25"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
