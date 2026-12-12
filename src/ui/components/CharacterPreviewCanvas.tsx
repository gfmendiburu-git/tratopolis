import React, { useEffect, useRef } from 'react';
import { CharacterPreviewController } from '../../scene';

interface Props {
  characterId: string;
}

/**
 * Persistent 3D character preview canvas.
 * Preserves WebGL context, model, and idle animation across lobby state refreshes;
 * only updates the mounted character when `characterId` changes.
 */
export const CharacterPreviewCanvas: React.FC<Props> = React.memo(({ characterId }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<CharacterPreviewController | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctrl = new CharacterPreviewController(canvas);
    controllerRef.current = ctrl;
    ctrl.setCharacter(characterId);

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        ctrl.resize(entry.contentRect.width, entry.contentRect.height);
      }
    });
    observer.observe(canvas);

    return () => {
      observer.disconnect();
      ctrl.dispose();
      controllerRef.current = null;
    };
    // Intentionally mounted once for lifetime of character selector stage
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    controllerRef.current?.setCharacter(characterId);
  }, [characterId]);

  return <canvas ref={canvasRef} className="preview-canvas" />;
});

CharacterPreviewCanvas.displayName = 'CharacterPreviewCanvas';
