/** Build category URLs with each dynamic path segment safely URL-encoded. */
export function categorySitemapPath(handles: readonly string[]): string {
  return `/c/${handles.map((handle) => encodeURIComponent(handle)).join("/")}`;
}

export const PRESSURE_COOKER_CANONICAL_PATH = categorySitemapPath([
  "kitchen-appliances",
  "kitchen-appliances-pressure-cooker",
]);

export const PRESSURE_COOKER_LEGACY_PATHS = [
  "/c/kitchen-appliances-pressure-cooker",
  "/c/kitchen-appliances/pressure-cooker",
  "/c/kitchen-appliances/kitchen-appliances-pressure-cookers",
  "/c/kitchen-appliances/pressure-cookers",
] as const;

export const pressureCookerRedirectRows = PRESSURE_COOKER_LEGACY_PATHS.map(
  (source) => ({
    source,
    destination: PRESSURE_COOKER_CANONICAL_PATH,
    statusCode: 301 as const,
  }),
);
