import { useCallback, useLayoutEffect, useRef } from 'react';

export interface CodexBakeCallbacks {
  readonly onBound: () => void;
  readonly onFailure: () => void;
}

export function useCodexBakeCallbacks(setBakeBound: (bound: boolean) => void, onError: () => void): CodexBakeCallbacks {
  const currentError = useRef(onError);
  // The latest handler is recorded after render, before any bake callback can run.
  useLayoutEffect(() => { currentError.current = onError; });
  const onBound = useCallback(() => setBakeBound(true), [setBakeBound]);
  const onFailure = useCallback(() => {
    setBakeBound(false);
    currentError.current();
  }, [setBakeBound]);
  return {
    onBound,
    onFailure,
  };
}
