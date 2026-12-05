import { useEffect, useState } from 'react';
import { formatDuration } from '../lib/format';

/** Mostra o tempo restante até `endsAt` e chama `onDone` uma vez ao zerar. */
export function Countdown({ endsAt, onDone }: { endsAt: string; onDone?: () => void }) {
  const end = new Date(endsAt).getTime();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const remaining = Math.ceil((end - now) / 1000);
  useEffect(() => {
    if (remaining <= 0) onDone?.();
  }, [remaining, onDone]);

  return <span className="tabular-nums">{formatDuration(remaining)}</span>;
}
