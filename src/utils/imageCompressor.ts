/**
 * Utilitaire de compression et validation d'images pour le chat EFA GARDE :
 * - Refuse les vidéos et formats non-image (accepte JPEG, PNG, WebP, HEIC uniquement)
 * - Refuse les fichiers > 5 Mo (5 242 880 octets) avant compression
 * - Compresse côté client à max 1200px de largeur, qualité 0.75, cible ~1.5 Mo max
 */

import { validateImageMagicBytes } from './security';

export const MAX_FILE_SIZE_LIMIT = 5 * 1024 * 1024; // 5 Mo (5242880 bytes) max avant compression
export const MAX_COMPRESSED_SIZE = Math.round(1.5 * 1024 * 1024); // ~1.5 Mo cible max après compression
export const MAX_IMAGE_WIDTH = 1200; // 1200px largeur max
export const CHAT_IMAGE_QUALITY = 0.75;

const ALLOWED_CHAT_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const VIDEO_EXTENSIONS = /\.(mp4|mov|avi|mkv|webm|3gp|m4v|flv|wmv)$/i;
const ALLOWED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|heic|heif)$/i;

export interface CompressOptions {
  maxWidth?: number;
  maxSizeBytes?: number;
  quality?: number;
  targetMimeType?: string;
}

export function validateChatImageSelection(file: File): void {
  const mime = (file.type || '').toLowerCase().trim();
  const name = (file.name || '').toLowerCase().trim();

  // 1. Interdiction stricte des vidéos
  if (mime.startsWith('video/') || VIDEO_EXTENSIONS.test(name)) {
    throw new Error('Vidéos non autorisées, envoyez uniquement une photo.');
  }

  // 2. Interdiction audio/*, application/* et autres types non-photo
  const isAllowedMime = mime ? ALLOWED_CHAT_IMAGE_TYPES.has(mime) : false;
  const isAllowedExt = ALLOWED_IMAGE_EXTENSIONS.test(name);
  if (
    mime.startsWith('audio/') ||
    mime.startsWith('application/') ||
    (!isAllowedMime && !(mime === '' && isAllowedExt))
  ) {
    throw new Error(
      'Format non autorisé. Envoyez uniquement une photo (JPEG, PNG, WebP ou HEIC).'
    );
  }

  // 3. Refus strict si > 5 Mo (5242880 bytes)
  if (file.size > MAX_FILE_SIZE_LIMIT) {
    throw new Error('Image trop lourde, choisissez une photo de moins de 5 Mo.');
  }
}

/**
 * Valide et compresse une image côté client avant upload.
 * Refuse vidéos, faux fichiers (magic bytes) et fichiers > 5 Mo.
 * Compresse à max 1200px de large, qualité 0.75, cible <= 1.5 Mo.
 */
export async function compressChatImage(
  file: File,
  options: CompressOptions = {}
): Promise<File> {
  const {
    maxWidth = MAX_IMAGE_WIDTH,
    maxSizeBytes = MAX_COMPRESSED_SIZE,
    quality: initialQuality = CHAT_IMAGE_QUALITY,
    targetMimeType = 'image/webp',
  } = options;

  validateChatImageSelection(file);

  const magicCheck = await validateImageMagicBytes(file);
  if (!magicCheck.isValid) {
    throw new Error(magicCheck.error || 'Signature binaire image invalide.');
  }

  const mime = (file.type || '').toLowerCase();
  const isHeic =
    mime === 'image/heic' ||
    mime === 'image/heif' ||
    /\.(heic|heif)$/i.test(file.name || '');

  // Si déjà <= 1.5 Mo et WebP/JPEG léger compatible affichage web, vérifier dimensions quand même si besoin,
  // mais pour <= 500 Ko déjà en webp on garde tel quel
  if (file.size <= 500 * 1024 && mime === 'image/webp') {
    return file;
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Erreur de lecture du fichier'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => {
        // Certains navigateurs desktop ne décodent pas le HEIC nativement dans <img> :
        // si <= 1.5 Mo on laisse passer le fichier, sinon on signale le format
        if (isHeic && file.size <= maxSizeBytes) {
          resolve(file);
        } else {
          reject(new Error('Format d’image non supporté ou fichier corrompu'));
        }
      };
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        // Calcul des dimensions proportionnelles (max 1200px de large)
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          return resolve(file);
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        const exportWithQuality = (q: number, mimeToUse: string) => {
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                if (mimeToUse !== 'image/jpeg') {
                  exportWithQuality(q, 'image/jpeg');
                  return;
                }
                return resolve(file);
              }

              // Si le poids compressé dépasse encore ~1.5 Mo, réduire progressivement la qualité
              if (blob.size > maxSizeBytes && q > 0.4) {
                exportWithQuality(Math.max(0.35, q - 0.15), mimeToUse);
              } else {
                const baseName = file.name.replace(/\.[^/.]+$/, '');
                const outExt = mimeToUse === 'image/jpeg' ? 'jpg' : 'webp';
                const outputName = `${baseName}.${outExt}`;
                const compressedFile = new File([blob], outputName, {
                  type: mimeToUse,
                  lastModified: Date.now(),
                });
                resolve(compressedFile);
              }
            },
            mimeToUse,
            q
          );
        };

        exportWithQuality(initialQuality, targetMimeType);
      };

      img.src = e.target?.result as string;
    };

    reader.readAsDataURL(file);
  });
}
