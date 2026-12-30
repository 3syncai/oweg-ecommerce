"use client";

import { ArrowDownUp } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import styles from "@/components/shopping/Shopping.module.css";
import { parseProductSort, type ProductSort } from "@/lib/product-sort";

export function ProductSortSelect({ value, onChange, defaultLabel, priceSortAvailable = true }: {
  value: ProductSort;
  onChange: (value: ProductSort) => void;
  defaultLabel: string;
  priceSortAvailable?: boolean;
}) {
  return (
    <Select value={value} onValueChange={next => onChange(parseProductSort(next))}>
      <SelectTrigger aria-label="Sort by" className={styles.sortButton}>
        <ArrowDownUp aria-hidden="true" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" sideOffset={5} className={styles.sortMenu}>
        <SelectItem className={styles.sortOption} value="default">{defaultLabel}</SelectItem>
        <SelectItem className={styles.sortOption} value="price-asc" disabled={!priceSortAvailable}>
          Price: Low to high
        </SelectItem>
        <SelectItem className={styles.sortOption} value="price-desc" disabled={!priceSortAvailable}>
          Price: High to low
        </SelectItem>
      </SelectContent>
    </Select>
  );
}
