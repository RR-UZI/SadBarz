// The full profile photo in storage: where it is, and that a photo picked offline waits and goes later.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, describe, expect, it, vi } from 'vitest';

const uploads: string[] = [];
const removed: string[][] = [];
let online = false;
let files: string[] = [];
vi.mock('../../src/lib/supabase', () => ({
  supabase: {
    storage: {
      from: () => ({
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://x.supabase.co/storage/v1/object/public/avatars/${path}` } }),
        upload: async (path: string) => {
          if (!online) return { data: null, error: { message: 'Failed to fetch' } };
          uploads.push(path);
          files.push(path.split('/')[1]);
          return { data: { path }, error: null };
        },
        list: async () => ({ data: files.map((name) => ({ name })), error: null }),
        remove: async (paths: string[]) => {
          removed.push(paths);
          files = files.filter((f) => !paths.some((p) => p.endsWith(f)));
          return { data: [], error: null };
        },
      }),
    },
  },
}));

import { avatarUploadKey, avatarWaiting, flushAvatar, onAvatarUploaded, fullAvatarUrl, queueAvatarUpload, removeAvatarFiles, toBytes } from '../../src/lib/avatarStore';
import { localKeys } from '../../src/lib/account';

afterEach(async () => {
  uploads.length = 0;
  removed.length = 0;
  files = [];
  online = false;
  await AsyncStorage.clear();
});

describe('the full profile photo', () => {
  it('is found by the user and the time it was picked, so every device knows where it is', () => {
    expect(fullAvatarUrl('u1', 1700, 'data:…')).toBe('https://x.supabase.co/storage/v1/object/public/avatars/u1/1700.jpg');
    expect(fullAvatarUrl('u1', 1700, null)).toBeNull(); // photo removed
    expect(fullAvatarUrl(null, 1700, 'data:…')).toBeNull();
  });

  it('picked without internet waits on the phone and goes with the next sync', async () => {
    await queueAvatarUpload('u1', 1700, btoa('jpeg'));
    expect(uploads).toEqual([]);
    expect(await AsyncStorage.getItem(avatarUploadKey('u1'))).not.toBeNull();
    online = true;
    expect(await flushAvatar('u1')).toBe(true);
    expect(uploads).toEqual(['u1/1700.jpg']);
    expect(await AsyncStorage.getItem(avatarUploadKey('u1'))).toBeNull();
    expect(await flushAvatar('u1')).toBe(true); // nothing left
    expect(uploads).toHaveLength(1);
  });

  it("says when a photo is still waiting, and tells the screens once it's up (so they load it then)", async () => {
    const done: number[] = [];
    const stop = onAvatarUploaded((uid, at) => uid === 'u1' && done.push(at));
    await queueAvatarUpload('u1', 1700, btoa('jpeg'));
    expect(await avatarWaiting('u1', 1700)).toBe(true);
    expect(done).toEqual([]);
    online = true;
    await flushAvatar('u1');
    expect(await avatarWaiting('u1', 1700)).toBe(false);
    expect(done).toEqual([1700]);
    stop();
  });

  it('a new photo removes the older ones', async () => {
    online = true;
    files = ['1600.jpg'];
    await queueAvatarUpload('u1', 1700, btoa('jpeg'));
    expect(removed).toEqual([['u1/1600.jpg']]);
    expect(files).toEqual(['1700.jpg']);
  });

  it('removing the photo deletes its files and anything waiting', async () => {
    await queueAvatarUpload('u1', 1700, btoa('jpeg'));
    online = true;
    files = ['1600.jpg'];
    await removeAvatarFiles('u1');
    expect(files).toEqual([]);
    expect(await AsyncStorage.getItem(avatarUploadKey('u1'))).toBeNull();
  });

  it('turns base64 back into the JPEG bytes', () => {
    expect([...toBytes(btoa('AB'))]).toEqual([65, 66]);
  });

  it('a waiting photo is deleted from the phone with the account', () => {
    expect(localKeys('u1')).toContain(avatarUploadKey('u1'));
  });
});
