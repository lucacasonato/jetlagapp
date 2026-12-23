import { AndroidDevice } from "./android.ts";
import { IosDevice } from "./ios.ts";

export interface NativeOptions {
  /** No simulator or emulator window. */
  headless: boolean;
  /** Leave devices that this run booted running when the stack stops. */
  keepDevices: boolean;
}

export interface DeviceSelection extends NativeOptions {
  ios: boolean;
  android: boolean;
}

/** A simulator or emulator of the local stack (05 §17.3). */
export interface NativeDevice {
  readonly name: "ios" | "android";
  /** Boots the device, trusts the mkcert root, builds and installs the debug shell. */
  prepare(): Promise<void>;
  /** Starts the app. The api should be up by now. */
  launch(): Promise<void>;
  describe(): string;
  /** Shuts the device down if this run booted it. */
  stop(): Promise<void>;
}

export function createDevices(selection: DeviceSelection): NativeDevice[] {
  const devices: NativeDevice[] = [];
  if (selection.ios) devices.push(new IosDevice(selection));
  if (selection.android) devices.push(new AndroidDevice(selection));
  return devices;
}
