import { describe, expect, it } from "vitest";
import { parseMachineId } from "./machine-id";

describe("machine id", () => {
  it("reads the hardware id from ioreg on macOS", () => {
    const output = `+-o J316sAP  <class IOPlatformExpertDevice>
    {
      "IOPlatformSerialNumber" = "C02ABC"
      "IOPlatformUUID" = "4C4C4544-0042-3510-8051-B4C04F4E4E32"
    }`;
    expect(parseMachineId("darwin", output)).toBe(
      "4C4C4544-0042-3510-8051-B4C04F4E4E32",
    );
  });

  it("reads MachineGuid from the registry on Windows", () => {
    const output = `
HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography
    MachineGuid    REG_SZ    6a1c0b5e-2f4d-4c8b-9a7e-3d2f1e0c9b8a
`;
    expect(parseMachineId("win32", output)).toBe(
      "6a1c0b5e-2f4d-4c8b-9a7e-3d2f1e0c9b8a",
    );
  });

  it("is null when the output has no id", () => {
    expect(parseMachineId("darwin", "")).toBeNull();
  });
});
