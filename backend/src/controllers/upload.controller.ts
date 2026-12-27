import { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { randomUUID } from 'crypto';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/errorHandler.js';

// Ensure uploads directory exists
export const uploadsDir = path.resolve(process.env.UPLOAD_DIR || 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Configure storage
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const schoolId = (req as AuthRequest).user?.schoolId || 'default';
    const schoolDir = path.join(uploadsDir, schoolId);
    if (!fs.existsSync(schoolDir)) {
      fs.mkdirSync(schoolDir, { recursive: true });
    }
    cb(null, schoolDir);
  },
  filename: (req, file, cb) => {
    // The link is the only thing protecting an uploaded file, so it must not be
    // guessable, and the extension comes from the checked type: a client-supplied
    // ".html" would be served as a page from this site.
    cb(null, `${randomUUID()}${ALLOWED[file.mimetype]?.ext ?? ''}`);
  },
});

const hex = (...signatures: string[]) => signatures.map((s) => Buffer.from(s, 'hex'));
const OLE = hex('d0cf11e0a1b11ae1'); // .doc, .xls
const ZIP = hex('504b0304'); // .docx, .xlsx

/** Accepted types: the extension each is stored under, and how such a file must begin. */
const ALLOWED: Record<string, { ext: string; magic: Buffer[] }> = {
  'image/jpeg': { ext: '.jpg', magic: hex('ffd8ff') },
  'image/jpg': { ext: '.jpg', magic: hex('ffd8ff') },
  'image/png': { ext: '.png', magic: hex('89504e470d0a1a0a') },
  'image/gif': { ext: '.gif', magic: hex('474946383761', '474946383961') },
  'image/webp': { ext: '.webp', magic: hex('52494646') },
  'application/pdf': { ext: '.pdf', magic: hex('25504446') },
  'application/msword': { ext: '.doc', magic: OLE },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { ext: '.docx', magic: ZIP },
  'application/vnd.ms-excel': { ext: '.xls', magic: OLE },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { ext: '.xlsx', magic: ZIP },
};

/** Deletes the whole batch and rejects it if any file isn't what its type claims. */
async function verifyContents(files: Express.Multer.File[]) {
  const genuine = await Promise.all(
    files.map(async (file) => {
      const handle = await fs.promises.open(file.path, 'r');
      try {
        const { buffer } = await handle.read(Buffer.alloc(16), 0, 16, 0);
        return ALLOWED[file.mimetype].magic.some((m) => buffer.subarray(0, m.length).equals(m));
      } finally {
        await handle.close();
      }
    })
  );
  if (genuine.every(Boolean)) return;
  await Promise.all(files.map((f) => fs.promises.rm(f.path, { force: true })));
  throw new AppError('The file is damaged or is not the type it claims to be', 400);
}

// File filter
const fileFilter = (req: Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  if (Object.hasOwn(ALLOWED, file.mimetype)) {
    cb(null, true);
  } else {
    cb(new AppError('Invalid file type. Allowed: images, PDF, Word, Excel', 400));
  }
};

export const upload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB
  },
  fileFilter,
});

export const uploadFile = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (!req.file) {
      throw new AppError('No file uploaded', 400);
    }
    await verifyContents([req.file]);

    const schoolId = req.user!.schoolId;
    const fileUrl = `/uploads/${schoolId}/${req.file.filename}`;

    res.json({
      url: fileUrl,
      filename: req.file.filename,
      originalName: req.file.originalname,
      size: req.file.size,
      mimetype: req.file.mimetype,
    });
  } catch (error) {
    next(error);
  }
};

export const uploadMultiple = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (!req.files || (Array.isArray(req.files) && req.files.length === 0)) {
      throw new AppError('No files uploaded', 400);
    }

    const schoolId = req.user!.schoolId;
    const files = req.files as Express.Multer.File[];
    await verifyContents(files);

    const uploadedFiles = files.map((file) => ({
      url: `/uploads/${schoolId}/${file.filename}`,
      filename: file.filename,
      originalName: file.originalname,
      size: file.size,
      mimetype: file.mimetype,
    }));

    res.json({ files: uploadedFiles });
  } catch (error) {
    next(error);
  }
};

export const deleteFile = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { filename } = req.params;
    const schoolId = req.user!.schoolId;

    // req.params is URL-decoded, so a '..%2F..%2F' filename would otherwise walk
    // out of the school's directory. Strip any path segments, then verify the
    // resolved path really is inside the school's upload folder.
    const schoolDir = path.resolve(uploadsDir, schoolId);
    const filePath = path.resolve(schoolDir, path.basename(filename));

    if (filePath !== schoolDir && !filePath.startsWith(schoolDir + path.sep)) {
      throw new AppError('Invalid filename', 400);
    }

    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      res.json({ message: 'File deleted successfully' });
    } else {
      throw new AppError('File not found', 404);
    }
  } catch (error) {
    next(error);
  }
};
