import multer, { FileFilterCallback } from 'multer';
import { Request } from 'express';
import { env } from '../config/env.js';
import { BadRequestError } from '../utils/AppError.js';
import { logger } from '../config/logger.js';

// Default allowed types with fallback
const fallbackMimeTypes = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];

const allowedMimeTypes = env.ALLOWED_FILE_TYPES
  ? env.ALLOWED_FILE_TYPES.split(',').map((t) => t.trim().toLowerCase())
  : fallbackMimeTypes;

const storage = multer.memoryStorage();

const fileFilter = (_req: Request, file: Express.Multer.File, cb: FileFilterCallback): void => {
  const mime = file.mimetype.toLowerCase();

  if (allowedMimeTypes.includes(mime)) {
    cb(null, true);
  } else {
    logger.warn(`Rejected file upload attempt: ${file.originalname} with MIME: ${file.mimetype}`);
    cb(
      new BadRequestError(
        `Invalid file type: ${file.mimetype}. Allowed types: JPG, PNG, WEBP, PDF, DOC, DOCX`,
      ),
    );
  }
};

export const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: env.MAX_FILE_SIZE || 10 * 1024 * 1024, // 10MB
    files: 10,
  },
});

export const uploadMultiple = (fieldName: string, maxCount = 5) =>
  upload.array(fieldName, maxCount);

export const uploadSingle = (fieldName: string) => upload.single(fieldName);
