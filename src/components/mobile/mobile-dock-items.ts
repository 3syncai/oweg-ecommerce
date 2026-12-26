import { Heart, Home, LayoutGrid, ShoppingCart, User } from "lucide-react";

export const mobileDockItems = [
  { key: "home", label: "Home", href: "/", icon: Home },
  { key: "categories", label: "Categories", href: "/#home-categories", icon: LayoutGrid },
  { key: "cart", label: "Cart", href: "/cart", icon: ShoppingCart },
  { key: "wishlist", label: "Wishlist", href: "/wishlist", icon: Heart },
  { key: "profile", label: "Account", href: "/account", icon: User },
] as const;

export function mobileDockActiveKey(pathname: string | null) {
  if (pathname === "/") return "home";
  if (pathname?.startsWith("/c/")) return "categories";
  if (pathname === "/cart" || pathname === "/checkout") return "cart";
  if (pathname?.startsWith("/wishlist") || pathname?.startsWith("/account/wishlist")) return "wishlist";
  if (pathname?.startsWith("/account")) return "profile";
  return null;
}
