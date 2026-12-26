/**
 * Client-confirmed legacy product URLs that should be redirected to a similar
 * product. Keep this list limited to the PDF rows marked "Similar product only".
 * Parentheses in old slugs are escaped because Next.js redirect sources use
 * path-to-regexp patterns.
 */
export const legacySeoRedirects = [
  {
    row: 6,
    source: "/pigeon-storm-5-litre-induction-bottom-pressure-cooker-\\(aluminium\\)",
    destination:
      "/productDetail/pigeon-amelia-5-ltrs-induction-base-aluminium-inner-lid-pressure-cooker-black",
  },
  {
    row: 8,
    source: "/pigeon-storm-3-liter-induction-bottom-pressure-cooker-\\(aluminum\\)",
    destination:
      "/productDetail/pigeon-titanium-3-litre-induction-bottom-pressure-cooker-inner-lid",
  },
  {
    row: 12,
    source:
      "/pigeon-healthifry-digital-airfryer--360%C2%B0-high-speed-air-circulation-technology-1200-w-with-non-stick-4.2-l-basket-green",
    destination:
      "/productDetail/pigeon-healthifry-with-360-high-speed-air-circulation-technology-1200-w-with-non-stick-basket-blue-a",
  },
  {
    row: 23,
    source: "/pigeon-non-stick-aluminium-kadai--150-with-ss-lid-black",
    destination:
      "/productDetail/pigeon-non-stick-kadai-with-lid-200-mm-kadhai-20-cm-diameter-with-lid-2-l-capacity-aluminium-non-stick",
  },
  {
    row: 29,
    source:
      "/pigeon-handheld-garment-steamer-1200-watts--vertical-and-horizontal-steaming--200-ml-water-tank-capacity-\\(blue\\)",
    destination:
      "/productDetail/pigeon-silk-hand-garment-steamer-1200-w-garment-steamer-dark-blue",
  },
  {
    row: 31,
    source:
      "/pigeon-radiant-infrared-cooktop-2000-watt--compatible-for-all-cooking-utensils--black--medium",
    destination: "/productDetail/pigeon-eva-infrared-cooktop-black-touch-panel",
  },
  {
    row: 39,
    source:
      "/pigeon-air-fryer-oven-25l-2-in-1-appliance-\\(otg-airfryer\\)-1400-watts-air-fry--bake--broil--toast--defrost-\\(black\\)-without-rotisserie",
    destination:
      "/productDetail/pigeon-air-fryer-healthi-fry-plus-1400-watts-air-fry-roast-bake-reheat",
  },
  {
    row: 44,
    source:
      "/pigeon-hot-stainless-steel-electric-kettle-1.7-litre-with-1500-watt-silver-large",
    destination:
      "/productDetail/pigeon-1-5-litre-stainless-steel-hot-electric-kettl-silver-019633",
  },
  {
    row: 48,
    source:
      "/pigeon-egnite-1800w-induction-cooktop\\(black--push-button\\)",
    destination: "/productDetail/pigeon-prime-induction-cooktop-black-push-button",
  },
  {
    row: 53,
    source: "/pigeon-copper-coil-rapido-cute-induction-cooktop-\\(black\\)",
    destination: "/productDetail/pigeon-prime-induction-cooktop-black-push-button",
  },
  {
    row: 55,
    source:
      "/pigeon-egnite-plus-bread-sandwich-maker-with-aluminium-nonstick-coated-fixed-plates-\\(toaster\\)",
    destination: "/productDetail/pigeon-sandwich-toaster-toast-white",
  },
  {
    row: 57,
    source:
      "/nelkon-stainless-steel-cutlery-spoon-set-stand-holder-stainless-steel-cutlery-set",
    destination:
      "/productDetail/stainless-steel-cutlery-set-with-elegant-storage-stand-24-pc-assorted-colour-489515",
  },
  {
    row: 61,
    source:
      "/frontech-sw-0037-usb-powered-3-w-laptop-desktop-speaker-\\(sky-blue-white-2.0-channel\\)",
    destination:
      "/productDetail/frontech-sw-0081-3-w-auxiliary-laptop-desktop-speaker-light-blue-mono-channel",
  },
] as const;

export const legacySeoRedirectRows = legacySeoRedirects.map((rule) => ({
  source: rule.source,
  destination: rule.destination,
  statusCode: 301 as const,
}));
