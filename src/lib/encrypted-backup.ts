/**
 * Cifrado autenticado AES-256-GCM con derivación PBKDF2-SHA256 en el navegador (Web Crypto API)
 * para copias de seguridad globales de Administrador (`.vistasat.enc`).
 */

export interface EncryptedBackupEnvelope {
  format: 'VistaSatPRO-Encrypted-Backup';
  version: 1;
  cipher: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
  createdAt: string;
}

const PBKDF2_ITERATIONS = 250_000;
const MIN_BACKUP_PASSPHRASE_LENGTH = 8;

function getSubtleCrypto(): SubtleCrypto {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.subtle) {
    throw new Error('Tu navegador no soporta cifrado Web Crypto AES-256.');
  }
  return cryptoObj.subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    const out = new Uint8Array(new ArrayBuffer(buf.length));
    out.set(buf);
    return out;
  }
  const binary = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usage: KeyUsage[]
): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const enc = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    usage
  );
}

export function buildEncryptedBackupFilename(now: Date = new Date()): string {
  return `VistaSatPRO_backup_${now.toISOString().slice(0, 10)}.vistasat.enc`;
}

/**
 * Cifra un string JSON de backup usando PBKDF2-SHA256 + AES-256-GCM.
 */
export async function encryptBackupJson(
  plainJson: string,
  passphrase: string,
  now: Date = new Date()
): Promise<EncryptedBackupEnvelope> {
  if (!passphrase || passphrase.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
    throw new Error(
      `La contraseña de cifrado debe tener al menos ${MIN_BACKUP_PASSPHRASE_LENGTH} caracteres.`
    );
  }

  const subtle = getSubtleCrypto();
  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS, ['encrypt']);
  const encoded = new TextEncoder().encode(plainJson);
  const cipherBuffer = await subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

  return {
    format: 'VistaSatPRO-Encrypted-Backup',
    version: 1,
    cipher: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
    createdAt: now.toISOString(),
  };
}

/**
 * Descifra un sobre `.vistasat.enc` (o JSON serializado) y devuelve el JSON en claro validado.
 */
export async function decryptBackupEnvelope(
  envelopeOrRaw: EncryptedBackupEnvelope | string,
  passphrase: string
): Promise<string> {
  if (!passphrase) {
    throw new Error('Introduce la contraseña para descifrar la copia de seguridad.');
  }

  let parsed: EncryptedBackupEnvelope;
  if (typeof envelopeOrRaw === 'string') {
    try {
      parsed = JSON.parse(envelopeOrRaw) as EncryptedBackupEnvelope;
    } catch {
      throw new Error('El archivo seleccionado no tiene formato válido .vistasat.enc.');
    }
  } else {
    parsed = envelopeOrRaw;
  }

  if (
    parsed?.format !== 'VistaSatPRO-Encrypted-Backup' ||
    parsed?.version !== 1 ||
    parsed?.cipher !== 'AES-256-GCM' ||
    !parsed?.salt ||
    !parsed?.iv ||
    !parsed?.ciphertext
  ) {
    throw new Error('Estructura de backup cifrado no reconocida.');
  }

  const iterations = Math.max(10_000, Number(parsed.iterations || PBKDF2_ITERATIONS));
  const salt = base64ToBytes(parsed.salt);
  const iv = base64ToBytes(parsed.iv);
  const ciphertext = base64ToBytes(parsed.ciphertext);

  const subtle = getSubtleCrypto();
  const key = await deriveAesKey(passphrase, salt, iterations, ['decrypt']);

  try {
    const plainBuffer = await subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return new TextDecoder().decode(plainBuffer);
  } catch {
    throw new Error('Contraseña incorrecta o archivo de copia de seguridad alterado.');
  }
}
