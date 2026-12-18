// The profile photo: cut to a square, a small copy for the user's data and a full one for storage.
import { describe, expect, it, vi } from 'vitest';

const resizes: unknown[] = [];
const saves: unknown[] = [];
let crop: unknown;
let picked = { width: 3024, height: 4032 };
vi.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: async () => ({ canceled: false, assets: [{ uri: 'file:///photo.jpg', ...picked }] }),
}));
vi.mock('expo-image-manipulator', () => {
  const ctx = {
    crop: (r: unknown) => ((crop = r), ctx),
    resize: (r: unknown) => (resizes.push(r), ctx),
    renderAsync: async () => ({ saveAsync: async (o: unknown) => (saves.push(o), { base64: `B${saves.length}` }) }),
  };
  return { ImageManipulator: { manipulate: () => ctx }, SaveFormat: { JPEG: 'jpeg' } };
});

describe('pickAvatar', () => {
  it('takes the middle square: full at 1080 px for storage, a 256 px copy for the synced data', async () => {
    const { pickAvatar } = await import('../../src/lib/avatar');
    expect(await pickAvatar()).toEqual({ full: 'B1', thumb: 'data:image/jpeg;base64,B2' });
    expect(crop).toEqual({ originX: 0, originY: 504, width: 3024, height: 3024 });
    expect(resizes).toEqual([
      { width: 1080, height: 1080 },
      { width: 256, height: 256 },
    ]);
    expect(saves).toEqual([
      { base64: true, compress: 0.85, format: 'jpeg' },
      { base64: true, compress: 0.8, format: 'jpeg' },
    ]);
  });

  it("never makes a small photo bigger than it is", async () => {
    picked = { width: 600, height: 600 };
    resizes.length = 0;
    const { pickAvatar } = await import('../../src/lib/avatar');
    await pickAvatar();
    expect(resizes[0]).toEqual({ width: 600, height: 600 });
  });
});
