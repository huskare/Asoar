/**
 * 画板设备尺寸预设（S3）
 *
 * 为什么单独一个文件：
 * 1. 它是「命名事实」而不是「画布逻辑」—— 右栏下拉、新建画板菜单、验证脚本都要读同一份清单；
 * 2. 不允许 UI 里散落 390/844 这类魔法数字（历史代码里已有一处兜底，本轮统一到这里）。
 *
 * 口径与常用机型表一致：宽度取 CSS 逻辑像素（iPhone 13/14 = 390，
 * iPhone 15 Pro = 393，iPhone 15 Pro Max = 430，Android 主流 360/412，Pad 768/1024）。
 */

export interface DevicePreset {
  /** 稳定 id：写进验证脚本与 UI 的 data 属性，不写进文档。 */
  id: string;
  name: string;
  group: string;
  w: number;
  h: number;
}

export const DEVICE_PRESETS: DevicePreset[] = [
  { id: 'iphone-13', name: 'iPhone 13 / 14', group: '手机', w: 390, h: 844 },
  { id: 'iphone-15-pro', name: 'iPhone 15 Pro', group: '手机', w: 393, h: 852 },
  { id: 'iphone-15-promax', name: 'iPhone 15 Pro Max', group: '手机', w: 430, h: 932 },
  { id: 'iphone-se', name: 'iPhone SE', group: '手机', w: 375, h: 667 },
  { id: 'android-360', name: 'Android · 360', group: '手机', w: 360, h: 800 },
  { id: 'android-412', name: 'Android · 412', group: '手机', w: 412, h: 915 },
  { id: 'ipad-768', name: 'iPad · 768', group: '平板', w: 768, h: 1024 },
  { id: 'ipad-pro-1024', name: 'iPad Pro · 1024', group: '平板', w: 1024, h: 1366 },
  { id: 'web-1440', name: 'Web · 1440', group: '桌面', w: 1440, h: 1024 },
  { id: 'web-1280', name: 'Web · 1280', group: '桌面', w: 1280, h: 800 },
];

export const DEFAULT_DEVICE_PRESET_ID = 'iphone-13';

export const devicePresetById = (id: string | null | undefined): DevicePreset | null =>
  DEVICE_PRESETS.find((p) => p.id === id) ?? null;

/** 画板当前尺寸对应的预设 id；尺寸被改过就返回 null（UI 显示「自定义」）。 */
export function matchDevicePreset(w: number, h: number): string | null {
  const hit = DEVICE_PRESETS.find((p) => p.w === Math.round(w) && p.h === Math.round(h));
  return hit?.id ?? null;
}