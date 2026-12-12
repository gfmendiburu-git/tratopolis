import React, { useEffect, useRef } from 'react';
import { CharacterPreviewController } from '../../scene';

interface Props {
  characterId: string;
}

/**
 * Persistent 3D character preview canvas with 360-degree touch/pointer drag rotation.
 * Preserves WebGL context, model, idle animation, and inspected angle across lobby updates;
 * only updates the mounted character when `characterId` changes.
 */
export const CharacterPreviewCanvas: React.FC<Props> = React.memo(({ characterId }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<CharacterPreviewController | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const lastXRef = useRef<number>(0);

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

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activePointerIdRef.current = e.pointerId;
    lastXRef.current = e.clientX;
    e.currentTarget.setPointerCapture(e.pointerId);
    controllerRef.current?.beginDrag();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const dx = e.clientX - lastXRef.current;
    lastXRef.current = e.clientX;
    controllerRef.current?.rotateByDrag(dx);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    controllerRef.current?.endDrag();
  };

  return (
    <canvas
      ref={canvasRef}
      className="preview-canvas"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
    />
  );
});

CharacterPreviewCanvas.displayName = 'CharacterPreviewCanvas';
