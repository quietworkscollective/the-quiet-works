import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { chooseQuality, rendererName } from '../corridor/world/quality.ts';
import { isOnScreenSceneTarget } from '../look/render.ts';
import { bindBake, usesLightmaps, type BakeAssets, type BakeBinding } from './runtime.ts';

const apartmentAssets = import.meta.glob<{ default: BakeAssets }>('./assets/apartment.ts')['./assets/apartment.ts'];
const tomorrowEngineAssets = import.meta.glob<{ default: BakeAssets }>('./assets/tomorrow-engine.ts')['./assets/tomorrow-engine.ts'];
const greatAtriumAssets = import.meta.glob<{ default: BakeAssets }>('./assets/great-atrium.ts')['./assets/great-atrium.ts'];
const codexRoomAssets = import.meta.glob<{ default: BakeAssets }>('./assets/codex-room.ts')['./assets/codex-room.ts'];

export function BakedSpace({ space, onReady, onFailure, allowLazyMissing = false, loadAssets }: { space: 'corridor' | 'office' | 'annex-codex' | 'great-atrium' | 'exchange' | 'apartment' | 'tomorrow-engine' | 'codex-room'; onReady?: () => void; onFailure?: (error: unknown) => void; allowLazyMissing?: boolean; loadAssets?: () => Promise<{ default: BakeAssets }> }) {
  const { scene, gl, invalidate } = useThree();
  useEffect(() => {
    const bakeDisabled = import.meta.env.DEV && new URLSearchParams(location.search).get('bake') === 'off';
    if (bakeDisabled) { onReady?.(); return; }
    if (!usesLightmaps(chooseQuality(rendererName(gl.getContext())))) {
      if (space === 'codex-room') onFailure?.(new Error('Codex Room requires its baked lighting atlas'));
      else onReady?.();
      return;
    }
    let cancelled = false;
    let binding: BakeBinding | undefined;
    let restoreAfterRender: (() => void) | undefined;
    const load = space === 'corridor'
      ? import('./assets/corridor.ts')
      : space === 'office'
        ? import('./assets/office.ts')
        : space === 'annex-codex'
          ? loadAssets?.() ?? Promise.reject(new Error('Annex Codex lightmaps are unavailable in this build'))
          : space === 'great-atrium'
            ? loadAssets?.() ?? greatAtriumAssets?.() ?? Promise.reject(new Error('Great Atrium lightmaps have not been baked'))
            : space === 'exchange'
              ? import('./assets/exchange.ts')
              : space === 'apartment'
                ? apartmentAssets?.() ?? Promise.reject(new Error('Apartment lightmaps have not been baked'))
                : space === 'tomorrow-engine'
                  ? tomorrowEngineAssets?.() ?? Promise.reject(new Error('Tomorrow Engine lightmaps have not been baked'))
                  : loadAssets?.() ?? codexRoomAssets?.() ?? Promise.reject(new Error('Codex Room lightmaps have not been baked'));
    void load.then(async ({ default: assets }) => {
      if (cancelled) return;
      if (!assets) throw new Error('Missing baked assets');
      const bindingStarted = performance.now();
      binding = await bindBake(scene, assets, () => cancelled, { allowLazyMissing });
      if (cancelled) binding.dispose();
      else {
        gl.domElement.dataset['baked'] = space;
        if (import.meta.env.DEV) gl.domElement.dataset['bakeBindMs'] = (performance.now() - bindingStarted).toFixed(1);
        const previous = scene.onAfterRender;
        const afterRender: typeof previous = (...args) => {
          previous.apply(scene, args);
          if (!isOnScreenSceneTarget(gl.getRenderTarget())) return;
          restoreAfterRender?.();
          if (!cancelled) onReady?.();
        };
        restoreAfterRender = () => {
          if (scene.onAfterRender === afterRender) scene.onAfterRender = previous;
          restoreAfterRender = undefined;
        };
        // Texture upload and shader compilation happen during this first draw.
        scene.onAfterRender = afterRender;
        invalidate();
      }
    }).catch((error: unknown) => {
      if (!cancelled) {
        console.error('Baked lighting could not be applied', error);
        if (space === 'codex-room') onFailure?.(error);
        else onReady?.();
      }
    });
    return () => { cancelled = true; restoreAfterRender?.(); binding?.dispose(); if (gl.domElement.dataset['baked'] === space) { delete gl.domElement.dataset['baked']; delete gl.domElement.dataset['bakeBindMs']; } };
  }, [scene, gl, invalidate, space, onReady, onFailure, allowLazyMissing, loadAssets]);
  return null;
}
