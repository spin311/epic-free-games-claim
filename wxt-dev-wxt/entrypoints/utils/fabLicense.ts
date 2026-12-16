export type FabLicenseSlug = "professional" | "personal";

export const FAB_LICENSE_KEY = "fabLicense";

export function readFabLicense(value: unknown): FabLicenseSlug {
  return value === "personal" ? "personal" : "professional";
}
