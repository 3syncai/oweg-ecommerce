import type { MedusaCategory } from './medusa';
import { PRESSURE_COOKER_CANONICAL_PATH } from './sitemap-paths';

export const COOKWARE_GROUP_ID = 'oweg-non-stick-cookware';
export const COOKWARE_GROUP_HANDLE = 'non-stick-cookware';
export const COMPUTER_INPUT_GROUP_ID = 'oweg-mouse-keyboard';
export const COMPUTER_INPUT_GROUP_HANDLE = 'mouse-keyboard';
const COOKWARE_HANDLES = new Set([
  'kitchen-appliances-kadai',
  'kitchen-appliances-tawa',
  'kitchen-appliances-fry-pan',
]);

/** A storefront grouping only; the underlying catalogue stays unchanged. */
export function cookwareCategory(categories: MedusaCategory[]): MedusaCategory {
  return categoryGroup(categories, COOKWARE_GROUP_ID, COOKWARE_GROUP_HANDLE, 'Non-Stick Cookware', COOKWARE_HANDLES);
}

export function storefrontCategoryGroup(key: string, categories: MedusaCategory[]): MedusaCategory | undefined {
  if (key === COOKWARE_GROUP_ID || key === COOKWARE_GROUP_HANDLE) return cookwareCategory(categories);
  if (key === COMPUTER_INPUT_GROUP_ID || key === COMPUTER_INPUT_GROUP_HANDLE) {
    return categoryGroup(categories, COMPUTER_INPUT_GROUP_ID, COMPUTER_INPUT_GROUP_HANDLE, 'Mouse & Keyboard',
      new Set(['computer-mobile-accessories-mouse', 'computer-mobile-accessories-keyboards']));
  }
  return undefined;
}

export function isStorefrontCategoryGroup(key: string): boolean {
  return [COOKWARE_GROUP_ID, COOKWARE_GROUP_HANDLE, COMPUTER_INPUT_GROUP_ID, COMPUTER_INPUT_GROUP_HANDLE].includes(key);
}

function categoryGroup(categories: MedusaCategory[], id: string, handle: string, title: string, handles: Set<string>): MedusaCategory {
  const members = new Map<string, MedusaCategory>();
  const visit = (nodes: MedusaCategory[]) => nodes.forEach(node => {
    if (node.handle && handles.has(node.handle)) members.set(node.id, node);
    visit(node.category_children || []);
  });
  visit(categories);
  return {
    id,
    handle,
    name: title,
    title,
    category_children: [...members.values()],
  };
}

type HomeSubcategory = { title: string; artwork: string; icon: string; href: string };

export const HOME_SUBCATEGORIES: readonly HomeSubcategory[] = [
  { title: 'Coffee Cups & Mugs', artwork: 'coffee-cups-mugs-cutout', icon: 'subcategory-coffee-cups-and-mugs', href: '/c/kitchen-appliances/coffee-cups-%26-mugs' },
  { title: 'Coolers', artwork: 'coolers-cutout', icon: 'subcategory-home-appliances-air-coolers', href: '/c/home-appliances/home-appliances-air-coolers' },
  { title: 'Pressure Cookers', artwork: 'pressure-cookers-photo', icon: 'subcategory-kitchen-appliances-pressure-cookers', href: '/c/kitchen-appliances/kitchen-appliances-pressure-cooker' },
  { title: 'Home Decor', artwork: 'home-decor-cutout', icon: 'subcategory-home-appliances-home-decor', href: '/c/home-appliances/home-appliances-home-decor' },
  { title: 'Irons', artwork: 'irons-cutout', icon: 'subcategory-home-appliances-iron', href: '/c/home-appliances/home-appliances-iron' },
  { title: 'Kettles', artwork: 'kettles-photo', icon: 'subcategory-home-appliances-kettles', href: '/c/home-appliances/home-appliances-kettles' },
  { title: 'Jewellery', artwork: 'jewellery-cutout', icon: 'category-jewellery', href: '/c/jewellery' },
  { title: 'Non-Stick Cookwares', artwork: 'non-stick-cookware-cutout', icon: 'subcategory-kitchen-appliances-fry-pan', href: `/c/${COOKWARE_GROUP_HANDLE}` },
  { title: 'Mixers & Juicers', artwork: 'mixer-grinders-photo', icon: 'subcategory-kitchen-appliances-mixer-grinders-juicer', href: '/c/kitchen-appliances/kitchen-appliances-mixer-grinders-juicer' },
  { title: 'Sassiest Health Care', artwork: 'sassiest-health-care-cutout', icon: 'subcategory-health-care-sassiest-health-care', href: '/c/health-care/health-care-sassiest-health-care' },
  { title: 'Stationery', artwork: 'stationery-cutout', icon: 'category-stationery', href: '/c/stationery' },
  { title: 'Mouse & Keyboard', artwork: 'mouse-keyboard-photo', icon: 'subcategory-computer-mobile-accessories-keyboards', href: `/c/${COMPUTER_INPUT_GROUP_HANDLE}` },
] as const;
