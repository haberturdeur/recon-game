import type { CostMaterial, EconomyConfig, ResourceAllocation, ResourceCost, ResourceKind, ResourceStorage } from "./types.js";

export const resourceKinds: ResourceKind[] = ["provisions", "silver", "gold", "stone", "cut_stone", "lumber", "hardwood"];
export const costMaterials: CostMaterial[] = ["provisions", "currency", "stone", "lumber"];
export const premiumResources: ResourceKind[] = ["gold", "cut_stone", "hardwood"];

const paymentSources: Record<CostMaterial, { standard: ResourceKind; premium?: ResourceKind }> = {
  provisions: { standard: "provisions" },
  currency: { standard: "silver", premium: "gold" },
  stone: { standard: "stone", premium: "cut_stone" },
  lumber: { standard: "lumber", premium: "hardwood" },
};

export const defaultEconomyConfig = (): EconomyConfig => ({
  recruitmentCosts: {
    scout: { currency: 10 },
    patrol: { currency: 15 },
    builder: {},
  },
  towerCost: { stone: 20, lumber: 10 },
});

export const emptyResourceStorage = (): ResourceStorage => ({
  provisions: 0,
  silver: 0,
  gold: 0,
  stone: 0,
  cut_stone: 0,
  lumber: 0,
  hardwood: 0,
});

export function normalizeResourceState(storage: ResourceStorage | undefined): ResourceStorage {
  const normalized = emptyResourceStorage();
  if (!storage) return normalized;
  for (const resource of resourceKinds) normalized[resource] = storage[resource] ?? 0;
  return normalized;
}

export function normalizeTeamResourceStorage(
  teamIds: string[],
  storageByTeam: Record<string, ResourceStorage> | undefined,
  legacyStorage: ResourceStorage | undefined,
): Record<string, ResourceStorage> {
  const legacy=normalizeResourceState(legacyStorage);
  return Object.fromEntries(teamIds.map(teamId=>[
    teamId,
    normalizeResourceState(storageByTeam?.[teamId]??legacy),
  ]));
}

export function validateResourceCost(cost: ResourceCost, label: string): void {
  for (const [material, quantity] of Object.entries(cost)) {
    if (!costMaterials.includes(material as CostMaterial)) throw new Error(`Unknown cost material ${material}`);
    if (!Number.isSafeInteger(quantity) || quantity! < 0) throw new Error(`${label} ${material} cost must be a non-negative safe integer`);
  }
}

export function allocateResourceCost(storage: ResourceStorage, cost: ResourceCost, premiumOnly = false): ResourceAllocation {
  const allocation: ResourceAllocation = {};
  for (const material of costMaterials) {
    let remaining = cost[material] ?? 0;
    if (!remaining) continue;
    const sources = paymentSources[material];
    const ordered = premiumOnly && sources.premium ? [sources.premium] : [sources.standard, ...(sources.premium ? [sources.premium] : [])];
    for (const resource of ordered) {
      const amount = Math.min(remaining, storage[resource]);
      if (amount > 0) allocation[resource] = amount;
      remaining -= amount;
    }
    if (remaining > 0) throw new Error(`Insufficient ${material} in storage`);
  }
  return allocation;
}

export function allocationIsEntirelyPremium(allocation: ResourceAllocation): boolean {
  const tiered = Object.entries(allocation).filter(([resource, quantity]) => resource !== "provisions" && (quantity ?? 0) > 0);
  return tiered.length > 0 && tiered.every(([resource]) => premiumResources.includes(resource as ResourceKind));
}

export function spendResources(storage: ResourceStorage, allocation: ResourceAllocation): void {
  for (const resource of resourceKinds) {
    const quantity = allocation[resource] ?? 0;
    if (!Number.isSafeInteger(quantity) || quantity < 0 || storage[resource] < quantity) throw new Error(`Invalid ${resource} resource spend`);
    storage[resource] -= quantity;
  }
}

export function addResourceCosts(...costs: ResourceCost[]): ResourceCost {
  const result: ResourceCost = {};
  for (const cost of costs) for (const material of costMaterials) {
    const quantity = cost[material] ?? 0;
    if (quantity) result[material] = (result[material] ?? 0) + quantity;
  }
  return result;
}
