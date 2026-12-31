import { useEffect, useRef, useState } from 'react';

export function usePersistentState<T>(
  key: string,
  initialValue: T
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [state, setState] = useState<T>(() => {
    try {
      const saved = window.localStorage.getItem(key);
      if (saved !== null) {
        return JSON.parse(saved) as T;
      }
    } catch {
      // Fallback to initial state if storage is unavailable or corrupted
    }
    return initialValue;
  });

  const isFirstRenderRef = useRef(true);
  const latestRef = useRef<{ key: string; state: T }>({ key, state });
  const pendingWriteRef = useRef(false);
  latestRef.current = { key, state };

  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }

    pendingWriteRef.current = true;
    const timer = window.setTimeout(() => {
      pendingWriteRef.current = false;
      try {
        window.localStorage.setItem(key, JSON.stringify(state));
      } catch {
        // Ignore quota errors gracefully
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
    };
  }, [key, state]);

  useEffect(() => {
    const flush = () => {
      if (!pendingWriteRef.current) return;
      pendingWriteRef.current = false;
      try {
        window.localStorage.setItem(
          latestRef.current.key,
          JSON.stringify(latestRef.current.state)
        );
      } catch {
        // Ignore quota errors gracefully
      }
    };
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, []);

  return [state, setState];
}
