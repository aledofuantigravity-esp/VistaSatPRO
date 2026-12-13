'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import SignaturePad from 'signature_pad';
import { Check, Eraser, Undo2, X } from 'lucide-react';
import { trimSignatureCanvas } from '@/lib/signature-helpers';
import { Button } from './Button';

type PenColorOption = '#012067' | '#212529';

export function SignaturePadModal({
  isOpen,
  initialSignerName,
  taskCode,
  customerName,
  summaryText,
  onClose,
  onSave,
}: {
  isOpen: boolean;
  initialSignerName?: string;
  taskCode?: string;
  customerName?: string;
  summaryText?: string;
  onClose: () => void;
  onSave: (dataUrl: string, signerName: string) => Promise<void>;
}) {
  if (!isOpen) return null;

  return (
    <SignaturePadModalBody
      key={`${taskCode || ''}-${initialSignerName || 'signer'}`}
      initialSignerName={initialSignerName}
      taskCode={taskCode}
      customerName={customerName}
      summaryText={summaryText}
      onClose={onClose}
      onSave={onSave}
    />
  );
}

function SignaturePadModalBody({
  initialSignerName,
  taskCode,
  customerName,
  summaryText,
  onClose,
  onSave,
}: {
  initialSignerName?: string;
  taskCode?: string;
  customerName?: string;
  summaryText?: string;
  onClose: () => void;
  onSave: (dataUrl: string, signerName: string) => Promise<void>;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const padRef = useRef<SignaturePad | null>(null);
  const sizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });

  const [signerName, setSignerName] = useState(initialSignerName || '');
  const [penColor, setPenColor] = useState<PenColorOption>('#012067');
  const [hasStrokes, setHasStrokes] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resizeCanvasPreservingStrokes = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const pad = padRef.current;
    if (!canvas || !container || !pad) return;

    const cssW = Math.floor(container.clientWidth);
    const cssH = Math.floor(container.clientHeight);
    if (cssW <= 0 || cssH <= 0) return;
    if (sizeRef.current.width === cssW && sizeRef.current.height === cssH) return;

    const existingData = !pad.isEmpty() ? pad.toData() : [];
    const ratio = Math.max(window.devicePixelRatio || 1, 1);

    sizeRef.current = { width: cssW, height: cssH };
    canvas.width = Math.round(cssW * ratio);
    canvas.height = Math.round(cssH * ratio);

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    }

    pad.clear();
    if (existingData.length > 0) {
      pad.fromData(existingData);
      setHasStrokes(!pad.isEmpty());
    }
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const pad = new SignaturePad(canvas, {
      backgroundColor: '#FFFFFF',
      penColor: '#012067',
      minWidth: 1.8,
      maxWidth: 3.5,
    });
    padRef.current = pad;

    const handleEndStroke = () => {
      setHasStrokes(!pad.isEmpty());
      setError(null);
    };
    pad.addEventListener('endStroke', handleEndStroke);

    resizeCanvasPreservingStrokes();

    let resizeRaf: number | null = null;
    const scheduleResize = () => {
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        resizeCanvasPreservingStrokes();
      });
    };

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => scheduleResize())
        : null;
    observer?.observe(container);
    window.addEventListener('orientationchange', scheduleResize);
    window.addEventListener('resize', scheduleResize);

    return () => {
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
      observer?.disconnect();
      window.removeEventListener('orientationchange', scheduleResize);
      window.removeEventListener('resize', scheduleResize);
      pad.removeEventListener('endStroke', handleEndStroke);
      pad.off();
      padRef.current = null;
    };
  }, [resizeCanvasPreservingStrokes]);

  const handleSelectColor = (color: PenColorOption) => {
    setPenColor(color);
    if (padRef.current) {
      padRef.current.penColor = color;
    }
  };

  const handleUndo = () => {
    const pad = padRef.current;
    if (!pad) return;
    const data = pad.toData();
    if (data.length === 0) return;
    data.pop();
    pad.fromData(data);
    setHasStrokes(!pad.isEmpty());
    setError(null);
  };

  const handleClear = () => {
    padRef.current?.clear();
    setHasStrokes(false);
    setError(null);
  };

  const handleConfirm = async () => {
    if (!padRef.current || padRef.current.isEmpty() || !canvasRef.current) {
      setError('Por favor, solicita al cliente que firme en el recuadro.');
      return;
    }
    if (!signerName.trim()) {
      setError('Indica el nombre de la persona que firma.');
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      const dataUrl = trimSignatureCanvas(canvasRef.current);
      await onSave(dataUrl, signerName.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error guardando la firma');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-charcoal/70 backdrop-blur-xs flex items-stretch sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Conformidad y Firma del Cliente"
    >
      <div className="bg-white w-full h-[100dvh] sm:h-auto sm:max-h-[92dvh] sm:max-w-lg sm:rounded-lg shadow-elevated overflow-hidden flex flex-col">
        {/* Cabecera azul corporativa */}
        <div
          className="bg-navy text-white px-4 py-3 sm:px-5 sm:py-4 border-b-4 border-magenta flex items-center justify-between flex-shrink-0"
          style={{ paddingTop: 'max(0.75rem, var(--safe-top))' }}
        >
          <div className="min-w-0">
            <h3 className="text-base font-bold leading-tight">
              Conformidad y Firma del Cliente
            </h3>
            <p className="text-[11px] sm:text-xs text-white/75 mt-0.5">
              Firme con el dedo o lápiz sobre la línea guía
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-white/80 hover:text-white rounded-xs flex-shrink-0"
            aria-label="Cerrar"
          >
            <X size={20} />
          </button>
        </div>

        {/* Franja de contexto para que el cliente sepa qué parte firma */}
        {(taskCode || customerName) && (
          <div className="bg-off-white border-b border-border px-4 py-2 sm:px-5 text-xs flex-shrink-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-bold text-navy">
              {taskCode && <span>Parte {taskCode}</span>}
              {taskCode && customerName && <span className="text-mid-grey">·</span>}
              {customerName && <span className="text-charcoal truncate">{customerName}</span>}
            </div>
            {summaryText && (
              <p className="text-[11px] text-mid-grey line-clamp-1 mt-0.5">
                {summaryText}
              </p>
            )}
          </div>
        )}

        {/* Cuerpo flexible: ocupa toda la pantalla disponible en móvil */}
        <div className="flex-1 flex flex-col p-4 sm:p-5 gap-3 sm:gap-4 overflow-y-auto min-h-0">
          <div className="flex-shrink-0">
            <label className="block text-xs sm:text-sm font-semibold text-dark-grey mb-1">
              Nombre del firmante *
            </label>
            <div className="relative">
              <input
                type="text"
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                placeholder="Ej. María López (Responsable)"
                className="w-full px-3 py-2.5 pr-9 bg-bg-input border border-border text-charcoal focus:outline-none focus:ring-2 focus:ring-navy"
              />
              {signerName.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSignerName('')}
                  aria-label="Borrar nombre del firmante"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-mid-grey hover:text-charcoal"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 flex flex-col min-h-[210px] sm:min-h-0">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5 flex-shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-xs sm:text-sm font-semibold text-dark-grey">
                  Firma digital
                </span>
                <div
                  className="inline-flex items-center gap-1.5 pl-2 border-l border-border"
                  role="group"
                  aria-label="Color de tinta"
                >
                  <button
                    type="button"
                    onClick={() => handleSelectColor('#012067')}
                    title="Tinta azul corporativa"
                    aria-label="Tinta azul"
                    aria-pressed={penColor === '#012067'}
                    className={`w-5 h-5 rounded-full bg-[#012067] border-2 transition-transform ${
                      penColor === '#012067'
                        ? 'border-magenta scale-110'
                        : 'border-white ring-1 ring-border'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => handleSelectColor('#212529')}
                    title="Tinta negra"
                    aria-label="Tinta negra"
                    aria-pressed={penColor === '#212529'}
                    className={`w-5 h-5 rounded-full bg-[#212529] border-2 transition-transform ${
                      penColor === '#212529'
                        ? 'border-magenta scale-110'
                        : 'border-white ring-1 ring-border'
                    }`}
                  />
                </div>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!hasStrokes}
                  className="inline-flex items-center gap-1 text-xs font-bold text-navy hover:underline disabled:opacity-40 disabled:no-underline"
                >
                  <Undo2 size={14} /> Deshacer
                </button>
                <button
                  type="button"
                  onClick={handleClear}
                  disabled={!hasStrokes}
                  className="inline-flex items-center gap-1 text-xs font-bold text-magenta hover:underline disabled:opacity-40 disabled:no-underline"
                >
                  <Eraser size={14} /> Limpiar
                </button>
              </div>
            </div>

            <div
              ref={containerRef}
              className="relative flex-1 min-h-[190px] sm:flex-none sm:h-52 border-2 border-dashed border-navy/40 bg-white rounded-sm overflow-hidden touch-none select-none"
            >
              <canvas
                ref={canvasRef}
                className="w-full h-full block cursor-crosshair touch-none"
              />
              {/* Guía visual discreta superpuesta (no se exporta dentro del PNG) */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-4 bottom-4 flex flex-col gap-1"
              >
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-light-grey/70">
                  <span>✕</span>
                  <div className="flex-1 border-b border-border/90" />
                </div>
                {!hasStrokes && (
                  <span className="text-[10px] text-light-grey/70 text-center">
                    Firme sobre la línea dentro del recuadro
                  </span>
                )}
              </div>
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className="text-xs font-semibold text-danger bg-danger/10 p-2.5 border-l-4 border-danger flex-shrink-0"
            >
              {error}
            </p>
          )}
        </div>

        {/* Botonera inferior fija */}
        <div
          className="flex-shrink-0 px-4 py-3 sm:px-5 sm:pb-5 sm:pt-0 bg-white border-t sm:border-t-0 border-border grid grid-cols-2 gap-3"
          style={{ paddingBottom: 'max(0.75rem, var(--safe-bottom))' }}
        >
          <Button type="button" variant="secondary" onClick={onClose} className="min-h-[44px] sm:min-h-[40px]">
            Cancelar
          </Button>
          <Button
            type="button"
            variant="accent"
            isLoading={isSaving}
            onClick={handleConfirm}
            className="min-h-[44px] sm:min-h-[40px]"
          >
            <Check size={16} /> Guardar firma
          </Button>
        </div>
      </div>
    </div>
  );
}
