'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  DatabaseBackup,
  Eye,
  EyeOff,
  FileKey2,
  Lock,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { MobileBottomSheet } from '@/components/ui/MobileBottomSheet';
import {
  exportAdminEncryptedBackup,
  exportAdminGlobalBackupJson,
  type AdminGlobalBackupCounts,
} from '@/lib/admin-backup';
import { decryptBackupEnvelope } from '@/lib/encrypted-backup';
import { recordClientSecurityEvent } from '@/lib/security-audit';
import type { Profile } from '@/types/database';

interface AdminBackupModalProps {
  open: boolean;
  viewer: Profile;
  onClose: () => void;
  onExported?: (result: {
    encrypted: boolean;
    filename: string;
    counts: AdminGlobalBackupCounts;
  }) => void;
}

export function AdminBackupModal({
  open,
  viewer,
  onClose,
  onExported,
}: AdminBackupModalProps) {
  const [tab, setTab] = useState<'export' | 'decrypt'>('export');
  const [mode, setMode] = useState<'encrypted' | 'plain'>('encrypted');
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Descifrador local
  const [encFile, setEncFile] = useState<File | null>(null);
  const [decryptPass, setDecryptPass] = useState('');
  const [decrypting, setDecrypting] = useState(false);

  const handleExport = async () => {
    setFeedback(null);
    if (mode === 'encrypted') {
      if (passphrase.length < 8) {
        setFeedback({
          type: 'err',
          text: 'La contraseña de cifrado debe tener al menos 8 caracteres.',
        });
        return;
      }
      if (passphrase !== confirmPassphrase) {
        setFeedback({
          type: 'err',
          text: 'Las contraseñas de cifrado no coinciden.',
        });
        return;
      }
    }

    setExporting(true);
    try {
      const res =
        mode === 'encrypted'
          ? await exportAdminEncryptedBackup(viewer, passphrase)
          : await exportAdminGlobalBackupJson(viewer);

      recordClientSecurityEvent({
        eventType: 'backup_exported',
        targetType: 'backup',
        summary: `Backup global exportado (${mode === 'encrypted' ? 'Cifrado AES-256' : 'JSON sin cifrar'}): ${res.counts.tasks} partes, ${res.counts.customers} clientes`,
        metadata: {
          encrypted: mode === 'encrypted',
          filename: res.filename,
          counts: res.counts,
        },
      });

      setPassphrase('');
      setConfirmPassphrase('');
      setFeedback({
        type: 'ok',
        text: `Descargado ${res.filename} (${res.counts.tasks} partes, ${res.counts.customers} clientes, ${res.counts.equipments} equipos, ${res.counts.partsCatalog} productos y ${res.counts.profiles} usuarios).`,
      });
      onExported?.({
        encrypted: mode === 'encrypted',
        filename: res.filename,
        counts: res.counts,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'No se pudo generar la copia de seguridad.',
      });
    } finally {
      setExporting(false);
    }
  };

  const handleDecrypt = async () => {
    if (!encFile) {
      setFeedback({
        type: 'err',
        text: 'Selecciona primero un archivo .vistasat.enc.',
      });
      return;
    }
    setFeedback(null);
    setDecrypting(true);
    try {
      const rawText = await encFile.text();
      const plainJson = await decryptBackupEnvelope(rawText, decryptPass);
      const outName = encFile.name.replace(/\.vistasat\.enc$/i, '') + '_descifrado.json';

      const blob = new Blob([plainJson], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = outName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      recordClientSecurityEvent({
        eventType: 'backup_decrypted',
        targetType: 'backup',
        summary: `Backup cifrado descifrado localmente en navegador: ${encFile.name}`,
        metadata: { sourceFile: encFile.name },
      });

      setDecryptPass('');
      setFeedback({
        type: 'ok',
        text: `Backup descifrado en tu dispositivo y guardado como ${outName}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'No se pudo descifrar el archivo seleccionado.',
      });
    } finally {
      setDecrypting(false);
    }
  };

  return (
    <MobileBottomSheet
      open={open}
      onClose={() => {
        if (!exporting && !decrypting) onClose();
      }}
      title="Copia de Seguridad Global (AES-256)"
      subtitle="Exporta cifrado o descifra un backup .vistasat.enc localmente"
      maxWidthClass="sm:max-w-lg"
    >
      <div className="space-y-4">
        {/* Pestañas */}
        <div className="grid grid-cols-2 gap-1.5 p-1 bg-off-white rounded-sm border border-border">
          <button
            type="button"
            onClick={() => {
              setTab('export');
              setFeedback(null);
            }}
            className={`py-2 px-3 rounded-xs text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              tab === 'export'
                ? 'bg-navy text-white shadow-card'
                : 'text-dark-grey hover:text-navy'
            }`}
          >
            <Lock size={13} /> Exportar Backup
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('decrypt');
              setFeedback(null);
            }}
            className={`py-2 px-3 rounded-xs text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              tab === 'decrypt'
                ? 'bg-navy text-white shadow-card'
                : 'text-dark-grey hover:text-navy'
            }`}
          >
            <Unlock size={13} /> Descifrar .vistasat.enc
          </button>
        </div>

        {feedback && (
          <div
            className={`p-3 text-xs rounded-xs border-l-4 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-success text-charcoal'
                : 'bg-red-50 border-danger text-danger font-bold'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {tab === 'export' ? (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('encrypted')}
                className={`p-3 rounded-sm border text-left space-y-1 cursor-pointer ${
                  mode === 'encrypted'
                    ? 'border-navy bg-navy/5 ring-1 ring-navy'
                    : 'border-border bg-white'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-navy">
                  <ShieldCheck size={14} className="text-success" />
                  Cifrado AES-256 (.enc)
                </div>
                <p className="text-[11px] text-mid-grey">
                  Recomendado. Solo legible con tu contraseña si se pierde el archivo o USB.
                </p>
              </button>
              <button
                type="button"
                onClick={() => setMode('plain')}
                className={`p-3 rounded-sm border text-left space-y-1 cursor-pointer ${
                  mode === 'plain'
                    ? 'border-amber-500 bg-amber-50 ring-1 ring-amber-500'
                    : 'border-border bg-white'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-charcoal">
                  <DatabaseBackup size={14} className="text-amber-700" />
                  JSON sin cifrar (.json)
                </div>
                <p className="text-[11px] text-mid-grey">
                  Texto plano legible directamente (no recomendado para USB o correo).
                </p>
              </button>
            </div>

            {mode === 'encrypted' ? (
              <div className="space-y-2.5">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                    Contraseña de cifrado (mín. 8 caracteres)
                  </label>
                  <div className="relative">
                    <input
                      type={showPass ? 'text' : 'password'}
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                      placeholder="Introduce una clave segura para proteger el backup"
                      className="w-full px-3 py-2 pr-9 bg-bg-input border border-border rounded-sm text-xs text-charcoal"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-mid-grey hover:text-navy"
                      aria-label="Mostrar u ocultar contraseña"
                    >
                      {showPass ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                    Confirmar contraseña
                  </label>
                  <input
                    type={showPass ? 'text' : 'password'}
                    value={confirmPassphrase}
                    onChange={(e) => setConfirmPassphrase(e.target.value)}
                    placeholder="Repite la contraseña de cifrado"
                    className="w-full px-3 py-2 bg-bg-input border border-border rounded-sm text-xs text-charcoal"
                  />
                </div>
              </div>
            ) : (
              <div className="p-2.5 rounded-sm bg-amber-50 border border-amber-300 text-[11px] text-amber-950 flex items-start gap-2">
                <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
                <span>
                  El JSON sin cifrar contiene clientes, teléfonos, partes y perfiles visibles en
                  texto claro. Guárdalo solo en un soporte cifrado.
                </span>
              </div>
            )}

            <Button
              type="button"
              variant="primary"
              className="w-full"
              isLoading={exporting}
              onClick={() => void handleExport()}
            >
              {mode === 'encrypted' ? <Lock size={14} /> : <DatabaseBackup size={14} />}
              {mode === 'encrypted'
                ? 'Generar y descargar Backup cifrado (.vistasat.enc)'
                : 'Descargar Backup JSON sin cifrar'}
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-mid-grey leading-relaxed">
              El descifrado se ejecuta <strong>100% en tu navegador</strong> usando Web Crypto
              AES-256-GCM: la contraseña y el archivo nunca se suben a ningún servidor.
            </p>
            <div>
              <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                Archivo de copia cifrada (.vistasat.enc)
              </label>
              <label className="flex items-center gap-2 px-3 py-2.5 border-2 border-dashed border-border rounded-sm bg-off-white/60 cursor-pointer hover:border-navy text-xs text-charcoal">
                <FileKey2 size={16} className="text-navy flex-shrink-0" />
                <span className="truncate">
                  {encFile ? encFile.name : 'Seleccionar archivo .vistasat.enc…'}
                </span>
                <input
                  type="file"
                  accept=".enc,.vistasat.enc,application/octet-stream,application/json"
                  className="hidden"
                  onChange={(e) => setEncFile(e.target.files?.[0] || null)}
                />
              </label>
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                Contraseña de descifrado
              </label>
              <input
                type="password"
                value={decryptPass}
                onChange={(e) => setDecryptPass(e.target.value)}
                placeholder="Contraseña con la que se cifró este backup"
                className="w-full px-3 py-2 bg-bg-input border border-border rounded-sm text-xs text-charcoal"
              />
            </div>
            <Button
              type="button"
              variant="primary"
              className="w-full"
              isLoading={decrypting}
              onClick={() => void handleDecrypt()}
            >
              <Unlock size={14} /> Descifrar y guardar como JSON
            </Button>
          </div>
        )}
      </div>
    </MobileBottomSheet>
  );
}
