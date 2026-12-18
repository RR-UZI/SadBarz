// Profile photo: picked from the gallery and cut to a square, in two sizes. A small one goes with the rest of
// the user's data (shown in the small spots and when there's no internet); the full one is kept in Supabase
// Storage (lib/avatarStore.ts) for the profile and the big view, so syncing stays light.
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

// The small copy: plenty for the 34-48 point avatars and as a stand-in until the full one loads.
export const THUMB_PX = 256;
export const THUMB_QUALITY = 0.8;
// The full one: the big view is up to 360 points, about 1080 pixels on a 3x iPhone.
export const FULL_PX = 1080;
export const FULL_QUALITY = 0.85;

export interface PickedAvatar {
  /** Small JPEG data URL, saved with the user's data. */
  thumb: string;
  /** Full JPEG as base64 (no data: prefix), uploaded to storage. */
  full: string | null;
}

// The two sizes, or null when the user closed the picker.
export async function pickAvatar(): Promise<PickedAvatar | null> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 });
  const asset = res.canceled ? null : res.assets[0];
  if (!asset) return null;
  const { uri, width, height } = asset;
  let ctx = ImageManipulator.manipulate(uri);
  // The web picker has no crop step, so take the middle square.
  const side = width && height ? Math.min(width, height) : FULL_PX;
  if (width && height && width !== height) {
    ctx = ctx.crop({ originX: Math.floor((width - side) / 2), originY: Math.floor((height - side) / 2), width: side, height: side });
  }
  const square = await ctx.renderAsync();
  // Never made bigger than the photo is.
  const fullPx = Math.min(FULL_PX, side);
  const full = await (await ImageManipulator.manipulate(square).resize({ width: fullPx, height: fullPx }).renderAsync()).saveAsync({
    base64: true,
    compress: FULL_QUALITY,
    format: SaveFormat.JPEG,
  });
  const thumb = await (await ImageManipulator.manipulate(square).resize({ width: THUMB_PX, height: THUMB_PX }).renderAsync()).saveAsync({
    base64: true,
    compress: THUMB_QUALITY,
    format: SaveFormat.JPEG,
  });
  if (!thumb.base64) return null;
  return { thumb: `data:image/jpeg;base64,${thumb.base64}`, full: full.base64 ?? null };
}
