/** The screens tools are called with: a catalog entry, or a size of one's own. */
import * as z from 'zod/v4';
import { devices, findDevice, looksLikePhysicalPx } from '../vendor/appdimens-skills/tools/appdimens-kit/lib/devices.mjs';
import { Orientation, UiModeType } from '../vendor/appdimens-web/src/core/enums';
import { DimenMetrics } from '../vendor/appdimens-web/src/core/metrics';
import { DEVICE_CLASSES, screenSnapshot, type DeviceClass, type ScreenSnapshot } from '../vendor/appdimens-web/src/custom/engine';

export interface CatalogScreen { id: string; name: string; platform: string; width: number; height: number; density?: number; class?: DeviceClass }
export const CATALOG = devices as CatalogScreen[];

const side = z.number().positive().max(1e6);

export const screenSchema = z.object({
  id: z.string().optional().describe('Screen from the catalog, such as medium-phone or ipad-pro-11 (describe_appdimens lists them). Other fields override it.'),
  width: side.optional().describe('Window width in logical units (dp, pt or CSS px), not physical pixels. Required without id.'),
  height: side.optional().describe('Window height in logical units. Required without id.'),
  density: z.number().positive().max(100).optional().describe('Physical pixels per logical unit, such as 2.625 or 3. Default: the catalog value, or 1.'),
  font_scale: z.number().positive().max(100).optional().describe('Text size the user chose in the system. Default 1.'),
  smallest_width: side.optional().describe('Smallest side of the whole device, when the window is smaller than it (split screen).'),
  landscape: z.boolean().optional().describe('Default: width > height.'),
  multi_window: z.boolean().optional().describe('The app shares the screen with another app. Default false.'),
  device: z.enum(DEVICE_CLASSES as unknown as [DeviceClass, ...DeviceClass[]]).optional().describe('Device type, read by custom strategies. Default: from the catalog or the size.'),
}).strict();
export type ScreenInput = z.output<typeof screenSchema>;

export interface Screen {
  name: string;
  width: number;
  height: number;
  density: number;
  fontScale: number;
  smallestWidth: number;
  landscape: boolean;
  multiWindow: boolean;
  device: DeviceClass;
}

/** The same rule as the AppDimens kit: the catalog says it, or tablet from 600 on. */
const classOf = (s: { id?: string; class?: DeviceClass; width: number; height: number }): DeviceClass =>
  s.class ?? (/desktop|laptop|web-1366|web-fhd/.test(s.id ?? '') ? 'desktop' : Math.min(s.width, s.height) >= 600 ? 'tablet' : 'phone');

export function readScreen(input: ScreenInput): Screen {
  const known = input.id === undefined ? null : (findDevice(input.id) as CatalogScreen | null);
  if (input.id !== undefined && !known) throw new Error(`Unknown screen "${input.id}". Pass width and height, or one of: ${CATALOG.map((d) => d.id).join(', ')}`);
  const width = input.width ?? known?.width;
  const height = input.height ?? known?.height;
  if (width === undefined || height === undefined) throw new Error('A screen needs an id, or a width and a height');
  return {
    name: input.id === undefined ? `${width}×${height}` : known!.id,
    width,
    height,
    density: input.density ?? known?.density ?? 1,
    fontScale: input.font_scale ?? 1,
    smallestWidth: input.smallest_width ?? Math.min(width, height),
    landscape: input.landscape ?? width > height,
    multiWindow: input.multi_window ?? false,
    device: input.device ?? classOf({ id: known?.id, class: known?.class, width, height }),
  };
}

export const metricsOf = (s: Screen): DimenMetrics => new DimenMetrics({
  screenWidthDp: s.width, screenHeightDp: s.height, smallestScreenWidthDp: s.smallestWidth, density: s.density, fontScale: s.fontScale,
  orientation: s.landscape ? Orientation.LANDSCAPE : Orientation.PORTRAIT, uiModeType: UiModeType.NORMAL, isInMultiWindowMode: s.multiWindow,
});

export const snapshotOf = (s: Screen): ScreenSnapshot => screenSnapshot({
  widthDp: s.width, heightDp: s.height, smallestWidthDp: s.smallestWidth, density: s.density, fontScale: s.fontScale,
  isLandscape: s.landscape, isMultiWindow: s.multiWindow, device: s.device,
});

export { looksLikePhysicalPx };
