// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useCodexBakeCallbacks } from './bake-lifecycle.ts';

describe('Codex bake lifecycle callbacks', () => {
  it('keeps BakedSpace callback identities stable while calling the latest scene error handler', () => {
    const setBakeBound = vi.fn();
    const firstError = vi.fn();
    const latestError = vi.fn();
    const { result, rerender } = renderHook(({ onError }) => useCodexBakeCallbacks(setBakeBound, onError), {
      initialProps: { onError: firstError },
    });
    const initial = result.current;

    rerender({ onError: latestError });

    expect(result.current.onBound).toBe(initial.onBound);
    expect(result.current.onFailure).toBe(initial.onFailure);
    act(() => result.current.onFailure());
    expect(setBakeBound).toHaveBeenCalledWith(false);
    expect(latestError).toHaveBeenCalledTimes(1);
    expect(firstError).not.toHaveBeenCalled();
  });
});
