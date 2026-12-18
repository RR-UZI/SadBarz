// The profile photo: cut to a square and saved big enough to look sharp on the profile.
import { describe, expect, it, vi } from 'vitest';

const calls: { crop?: unknown; resize?: unknown; save?: unknown } = {};
vi.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: async () => ({ canceled: false, assets: [{ uri: 'file:///photo.jpg', width: 3024, height: 4032 }] }),
}));
vi.mock('expo-image-manipulator', () => {
  const ctx = {
    crop: (r: unknown) => ((calls.crop = r), ctx),
    resize: (r: unknown) => ((calls.resize = r), ctx),
    renderAsync: async () => ({ saveAsync: async (o: unknown) => ((calls.save = o), { base64: 'AAAA' }) }),
  };
  return { ImageManipulator: { manipulate: () => ctx }, SaveFormat: { JPEG: 'jpeg' } };
});

describe('pickAvatar', () => {
  it('takes the middle square and saves it at 512 px, 85% quality', async () => {
    const { pickAvatar } = await import('../../src/lib/avatar');
    expect(await pickAvatar()).toBe('data:image/jpeg;base64,AAAA');
    expect(calls.crop).toEqual({ originX: 0, originY: 504, width: 3024, height: 3024 });
    expect(calls.resize).toEqual({ width: 512, height: 512 });
    expect(calls.save).toEqual({ base64: true, compress: 0.85, format: 'jpeg' });
  });
});
