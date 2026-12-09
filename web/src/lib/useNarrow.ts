import { useSyncExternalStore } from 'react';

const QUERY = '(max-width: 767px)';
const subscribe = (cb: () => void) => {
  const m = window.matchMedia(QUERY);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};

/** A phone-width screen (under Tailwind's `md`): charts drop their crowded labels and get shorter. */
export const useNarrow = () =>
  useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
