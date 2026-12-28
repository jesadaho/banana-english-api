import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as admin from 'firebase-admin';

@Injectable()
export class FirebaseAdminService implements OnModuleInit {
  private readonly logger = new Logger(FirebaseAdminService.name);
  private enabled = false;
  private storageBucket: string | null = null;

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    const projectId = this.config.get<string>('FIREBASE_PROJECT_ID');
    const clientEmail = this.config.get<string>('FIREBASE_CLIENT_EMAIL');
    const privateKey = this.config
      .get<string>('FIREBASE_PRIVATE_KEY')
      ?.replace(/\\n/g, '\n');
    const storageBucket =
      this.config.get<string>('FIREBASE_STORAGE_BUCKET')?.trim() ||
      (projectId ? `${projectId}.firebasestorage.app` : '');

    if (!projectId || !clientEmail || !privateKey) {
      this.logger.warn(
        'Firebase credentials missing — auth token verification disabled',
      );
      return;
    }

    if (!admin.apps.length) {
      admin.initializeApp({
        credential: admin.credential.cert({
          projectId,
          clientEmail,
          privateKey,
        }),
        ...(storageBucket ? { storageBucket } : {}),
      });
    }

    this.enabled = true;
    this.storageBucket = storageBucket || null;
    this.logger.log('Firebase Admin ready');
  }


  private rcCache: { at: number; values: Record<string, string> } | null = null;

  /**
   * Server-side read of Firebase Remote Config parameter defaults (the same
   * console the app reads). Cached 60s. `null` when Firebase is off or the
   * service account can't read Remote Config.
   */
  async getRemoteConfigStrings(): Promise<Record<string, string> | null> {
    if (!this.enabled) return null;
    const now = Date.now();
    if (this.rcCache && now - this.rcCache.at < 60_000) return this.rcCache.values;
    try {
      const template = await admin.remoteConfig().getTemplate();
      const values: Record<string, string> = {};
      for (const [key, param] of Object.entries(template.parameters ?? {})) {
        const def = param.defaultValue as { value?: string } | undefined;
        if (def && typeof def.value === 'string') values[key] = def.value;
      }
      this.rcCache = { at: now, values };
      return values;
    } catch (err) {
      this.logger.warn(`Remote Config read failed: ${String(err)}`);
      return this.rcCache?.values ?? null;
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  async verifyIdToken(idToken: string): Promise<admin.auth.DecodedIdToken> {
    if (!this.enabled) {
      throw new Error('Firebase Admin is not configured');
    }
    return admin.auth().verifyIdToken(idToken);
  }

  async getAuthEmail(uid: string): Promise<string | null> {
    const map = await this.getAuthEmails([uid]);
    return map.get(uid.trim()) ?? null;
  }

  async getAuthEmails(uids: string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    const unique = [...new Set(uids.map((uid) => uid.trim()).filter(Boolean))];
    if (!this.enabled || unique.length === 0) return found;
    try {
      const result = await admin.auth().getUsers(unique.map((uid) => ({ uid })));
      for (const record of result.users) {
        const fromAccount = record.email?.trim();
        const fromProvider = record.providerData
          .map((row) => row.email?.trim())
          .find(Boolean);
        const email = (fromAccount || fromProvider || '').toLowerCase();
        if (email) found.set(record.uid, email);
      }
      if (result.notFound.length > 0) {
        this.logger.warn(
          `Firebase Auth missing ${result.notFound.length} presale uid(s)`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Firebase Auth getUsers failed: ${String(error).slice(0, 200)}`,
      );
    }
    return found;
  }

  async getSignedReadUrl(
    objectPath: string,
    expiresMs = 60 * 60 * 1000,
  ): Promise<string | null> {
    if (!this.enabled || !this.storageBucket || !objectPath.trim()) {
      return null;
    }
    try {
      const [url] = await admin
        .storage()
        .bucket(this.storageBucket)
        .file(objectPath.trim())
        .getSignedUrl({
          action: 'read',
          expires: Date.now() + expiresMs,
        });
      return url;
    } catch (error) {
      this.logger.warn(
        `Signed URL failed for ${objectPath}: ${String(error).slice(0, 160)}`,
      );
      return null;
    }
  }

  /** Hard-delete a Firebase Auth user. No-ops if Auth is disabled or uid missing. */
  async deleteAuthUser(uid: string): Promise<void> {
    const trimmed = uid.trim();
    if (!this.enabled || !trimmed) return;
    try {
      await admin.auth().deleteUser(trimmed);
    } catch (error) {
      const code =
        error && typeof error === 'object' && 'code' in error
          ? String((error as { code?: string }).code)
          : '';
      if (code === 'auth/user-not-found') return;
      this.logger.warn(
        `Firebase Auth deleteUser(${trimmed}) failed: ${String(error).slice(0, 200)}`,
      );
      throw error;
    }
  }

  /** Bucket for public files, or null when storage is off. */
  getStorageBucket(): string | null {
    return this.enabled ? this.storageBucket : null;
  }

  async uploadPublicFile(
    objectPath: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<{ bucket: string; path: string } | null> {
    if (!this.enabled || !this.storageBucket || !objectPath.trim()) {
      return null;
    }
    const path = objectPath.trim();
    try {
      const file = admin.storage().bucket(this.storageBucket).file(path);
      await file.save(buffer, {
        resumable: false,
        metadata: {
          contentType,
          cacheControl: 'public, max-age=3600',
        },
      });
      try {
        await file.makePublic();
      } catch (error) {
        this.logger.warn(
          `makePublic skipped for ${path}: ${String(error).slice(0, 160)}`,
        );
      }
      return { bucket: this.storageBucket, path };
    } catch (error) {
      this.logger.warn(
        `Upload failed for ${path}: ${String(error).slice(0, 160)}`,
      );
      return null;
    }
  }
}
