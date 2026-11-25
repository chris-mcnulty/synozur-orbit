import { useSearch } from "wouter";
import { navigate } from "wouter/use-browser-location";
import {
  contactReviewFilterSchema, readContactReviewLocation, writeContactReviewLocation,
  type ContactReviewFilters,
} from "@shared/contact-protection-filters";

/** Only list filters are restored; never hydrate contacts, forms or actions. */
export function useContactReviewFilters() {
  const search = useSearch();
  const state = readContactReviewLocation(search);
  const update = (patch: Partial<ContactReviewFilters> & { page?: number }) => {
    // Read the live URL so multiple updates in one event cannot overwrite one another.
    const query = writeContactReviewLocation(window.location.search, patch);
    const next = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) navigate(next);
  };
  return { ...state, update, clear: () => update(contactReviewFilterSchema.parse({})) };
}
