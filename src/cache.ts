import type { FederatedOffer } from "./types.js";

interface CacheEntry {
  offer: FederatedOffer;
  expiresAt: number;
}

export class OfferCache {
  private readonly entries = new Map<string, CacheEntry>();

  constructor(private readonly ttlMs: number) {}

  put(offers: FederatedOffer[]): void {
    const expiresAt = Date.now() + this.ttlMs;
    for (const offer of offers) {
      this.entries.set(offer.id, { offer, expiresAt });
      for (const alternative of offer.alternatives) {
        this.entries.set(alternative.id, { offer, expiresAt });
      }
    }
    this.prune();
  }

  get(id: string): FederatedOffer | undefined {
    const entry = this.entries.get(id);
    if (!entry) {
      return undefined;
    }
    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(id);
      return undefined;
    }
    return entry.offer;
  }

  private prune(): void {
    const now = Date.now();
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(id);
      }
    }
  }
}
