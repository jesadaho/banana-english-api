import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as admin from 'firebase-admin';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { PushNotificationPayload } from './notification-templates';

@Injectable()
export class FcmService implements OnModuleInit {
  private readonly logger = new Logger(FcmService.name);
  private enabled = false;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit() {
    const projectId = this.config.get<string>('FIREBASE_PROJECT_ID');
    const clientEmail = this.config.get<string>('FIREBASE_CLIENT_EMAIL');
    const privateKey = this.config
      .get<string>('FIREBASE_PRIVATE_KEY')
      ?.replace(/\\n/g, '\n');

    if (!projectId || !clientEmail || !privateKey) {
      this.logger.warn('Firebase credentials missing — push notifications disabled');
      return;
    }

    if (!admin.apps.length) {
      admin.initializeApp({
        credential: admin.credential.cert({
          projectId,
          clientEmail,
          privateKey,
        }),
      });
    }

    this.enabled = true;
    this.logger.log('Firebase Admin initialized');
  }

  async sendToTokens(
    tokens: string[],
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<string[]> {
    if (!this.enabled || tokens.length === 0) {
      return [];
    }

    const invalidTokens: string[] = [];

    for (const token of tokens) {
      try {
        await admin.messaging().send({
          token,
          notification: { title, body },
          data: data ?? {},
        });
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token'
        ) {
          invalidTokens.push(token);
        } else {
          this.logger.warn(`FCM send failed for token: ${String(error)}`);
        }
      }
    }

    return invalidTokens;
  }

  /**
   * Data-only ("silent") message to every device subscribed to [topic].
   * No banner: apps use it to refresh state in the background/foreground.
   */
  async sendTopicData(topic: string, data: Record<string, string>): Promise<void> {
    if (!this.enabled) return;
    try {
      await admin.messaging().send({
        topic,
        data,
        android: { priority: 'high', ttl: 60_000 },
        apns: {
          headers: { 'apns-push-type': 'background', 'apns-priority': '5' },
          payload: { aps: { contentAvailable: true } },
        },
      });
    } catch (error) {
      this.logger.warn(`FCM topic send failed (${topic}): ${String(error)}`);
    }
  }

  /** Visible push to every device subscribed to [topic]. */
  async sendTopicNotification(
    topic: string,
    title: string,
    body: string,
    data: Record<string, string>,
  ): Promise<boolean> {
    if (!this.enabled) return false;
    try {
      await admin.messaging().send({
        topic,
        // Body is optional: a title-only push is fine on iOS and Android.
        notification: body ? { title, body } : { title },
        data,
        android: { priority: 'high', ttl: 30 * 60_000 },
        apns: {
          headers: { 'apns-priority': '10', 'apns-expiration': String(Math.floor(Date.now() / 1000) + 30 * 60) },
          payload: { aps: { sound: 'default' } },
        },
      });
      return true;
    } catch (error) {
      this.logger.warn(`FCM topic notification failed (${topic}): ${String(error)}`);
      return false;
    }
  }

  async sendAndPersist(params: {
    userId: string;
    tokens: string[];
    payload: PushNotificationPayload;
  }): Promise<string[]> {
    const { userId, tokens, payload } = params;

    await this.prisma.userNotification.create({
      data: {
        userId,
        type: payload.type,
        title: payload.title,
        body: payload.body,
        data: payload.data ?? Prisma.JsonNull,
      },
    });

    return this.sendToTokens(
      tokens,
      payload.title,
      payload.body,
      payload.data,
    );
  }
}
