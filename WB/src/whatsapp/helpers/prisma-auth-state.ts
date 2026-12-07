import { PrismaClient } from '@prisma/client';
import {
  assertSessionEncryptionConfigured,
  encryptSessionState,
  parseSessionState,
} from './session-crypto';

export const createPrismaAuthState = async (
  sessionId: string,
  prisma: PrismaClient,
) => {
  assertSessionEncryptionConfigured();
  // Baileys v7 is ESM-only; load it via dynamic import so this CJS project can consume it.
  const baileys: any = await (Function(
    'return import("@whiskeysockets/baileys")',
  )() as Promise<any>);
  const { initAuthCreds, BufferJSON } = baileys;
  let writeTimeout: NodeJS.Timeout | undefined = undefined;

  const initialData = await prisma.whats_app_session.findUnique({
    where: {
      sessionId,
    },
  });

  const creds = initialData?.creds
    ? parseSessionState(initialData.creds, BufferJSON.reviver)
    : initAuthCreds();

  const keys = initialData?.keys
    ? parseSessionState(initialData.keys, BufferJSON.reviver)
    : {};

  const persistState = async () => {
    try {
      const jsonData = {
        creds: encryptSessionState(JSON.stringify(creds, BufferJSON.replacer)),
        keys: encryptSessionState(JSON.stringify(keys, BufferJSON.replacer)),
      }

      await prisma.whats_app_session.upsert({
        where: { sessionId },
        create: {
          sessionId,
          ...jsonData,
        },
        update: {
          ...jsonData,
        },
      })
      console.log('WhatsApp auth state saved securely.')
    } catch {
      // Avoid logging session material or provider/database payloads.
      console.error('Failed to save encrypted WhatsApp auth state.')
      throw new Error('Failed to persist WhatsApp auth state')
    }
  }

  const debouncedSaveState = () => {
    if (writeTimeout) clearTimeout(writeTimeout)
    writeTimeout = setTimeout(() => {
      writeTimeout = undefined
      void persistState().catch(() => undefined)
    }, 50)
  }

  const flush = async () => {
    if (writeTimeout) clearTimeout(writeTimeout)
    writeTimeout = undefined
    await persistState()
  }

  // Re-save legacy plaintext rows in encrypted form without resetting sessions.
  if (initialData?.creds || initialData?.keys) debouncedSaveState();

  return {
    state: {
      creds: creds,
      keys: {
        get: (type, ids) => {
          const data: { [key: string]: any } = {};
          for (const id of ids) {
            const key = `${type}-${id}`;
            if (keys[key]) {
              data[id] = keys[key];
            }
          }
          return data;
        },
        set: (data) => {
          for (const keyType in data) {
            for (const id in data[keyType]) {
              const value = data[keyType][id];
              const dbKey = `${keyType}-${id}`;
              if (value) {
                keys[dbKey] = value;
              } else {
                // Baileys passes null/undefined to signal key deletion —
                // keeping stale keys corrupts the Signal session and causes
                // "Waiting for this message" on the recipient side.
                delete keys[dbKey];
              }
            }
          }
          debouncedSaveState();
        },
      },
    },
    saveCreds: () => {
      debouncedSaveState();
    },
    flush,
  };
};
