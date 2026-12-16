import React, { useEffect, useRef, useState } from 'react';
import { HomeDioramaController } from '../../scene/HomeDioramaController';
import { HomeDioramaIllustration } from './Emblems';

/**
 * Interactive 3D floating toy island diorama for the Home screen.
 * Gracefully falls back to the SVG illustration if WebGL is unavailable.
 */
export const HomeDiorama3D: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctrlRef = useRef<HomeDioramaController | null>(null);
  const dragPtrRef = useRef<{ id: number; lastX: number } | null>(null);
  const [fallbackSvg, setFallbackSvg] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctrl: HomeDioramaController | null = null;
    try {
      ctrl = new HomeDioramaController(canvas);
      ctrlRef.current = ctrl;
    } catch {
      setFallbackSvg(true);
      return;
    }

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        ctrl?.resize(entry.contentRect.width, entry.contentRect.height);
      }
    });
    observer.observe(canvas);

    return () => {
      observer.disconnect();
      ctrl?.dispose();
      ctrlRef.current = null;
    };
  }, []);

  if (fallbackSvg) {
    return <HomeDioramaIllustration />;
  }

  return (
    <canvas
      ref={canvasRef}
      className="home-diorama-canvas"
      aria-label="Diorama 3D interactivo de Tratópolis"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragPtrRef.current = { id: e.pointerId, lastX: e.clientX };
        ctrlRef.current?.beginDrag();
      }}
      onPointerMove={(e) => {
        const ptr = dragPtrRef.current;
        if (!ptr || ptr.id !== e.pointerId) return;
        const dx = e.clientX - ptr.lastX;
        ptr.lastX = e.clientX;
        ctrlRef.current?.dragBy(dx);
      }}
      onPointerUp={(e) => {
        if (dragPtrRef.current?.id !== e.pointerId) return;
        dragPtrRef.current = null;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
        ctrlRef.current?.endDrag();
      }}
      onPointerCancel={(e) => {
        if (dragPtrRef.current?.id !== e.pointerId) return;
        dragPtrRef.current = null;
        ctrlRef.current?.endDrag();
      }}
    />
  );
};
