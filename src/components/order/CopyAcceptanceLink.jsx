import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

export default function CopyAcceptanceLink({ link, onError }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);

  async function copyLink() {
    window.clearTimeout(timer.current);
    setCopied(false);
    try {
      await navigator.clipboard.writeText(link);
      if (!active.current) return;
      onError('');
      setCopied(true);
      timer.current = window.setTimeout(() => setCopied(false), 2200);
    } catch {
      if (active.current) onError('Não foi possível copiar o link.');
    }
  }

  return <button type="button" disabled={!link} onClick={copyLink}
    className={`inline-flex items-center gap-2 rounded border px-3 py-2 transition-colors disabled:opacity-50 ${copied ? 'border-green-300 bg-green-50 text-green-800' : ''}`}>
    {copied ? <Check aria-hidden="true" className="h-4 w-4 motion-safe:animate-pulse"/> : <Copy aria-hidden="true" className="h-4 w-4"/>}
    <span aria-live="polite">{copied ? 'Link copiado!' : 'Copiar link'}</span>
  </button>;
}
