import type { CostMaterial, EconomyConfig, ResourceAllocation, ResourceCost, ResourceKind, ResourceStorage } from "./types.js";

export const resourceKinds: ResourceKind[] = ["provisions", "silver", "hide", "lumber"];
export const costMaterials: CostMaterial[] = ["provisions", "currency", "hide", "lumber"];

const paymentSources: Record<CostMaterial, ResourceKind> = {
  provisions: "provisions",
  currency: "silver",
  hide: "hide",
  lumber: "lumber",
};

export const defaultEconomyConfig = (): EconomyConfig => ({
  unitCosts: {
    scout: { currency: 5 },
    patrol: { currency: 6 },
  },
  baitCost: { currency: 5 },
  towerCost: { currency: 15, hide: 30, lumber: 20 },
  priceMultipliers:{scout:1.15,patrol:1.2,tower:1.4},
});

export function normalizeEconomyConfig(economy:EconomyConfig|undefined):EconomyConfig {
  if (!economy) return defaultEconomyConfig();
  const normalizeCost=(cost:ResourceCost):ResourceCost=>{
    const legacy=cost as ResourceCost&{stone?:number};
    return {
      ...(cost.provisions!==undefined?{provisions:cost.provisions}:{}),
      ...(cost.currency!==undefined?{currency:cost.currency}:{}),
      ...(cost.hide!==undefined||legacy.stone!==undefined?{hide:(cost.hide??0)+(legacy.stone??0)}:{}),
      ...(cost.lumber!==undefined?{lumber:cost.lumber}:{}),
    };
  };
  return {
    unitCosts:{
      scout:normalizeCost(economy.unitCosts.scout),
      patrol:normalizeCost(economy.unitCosts.patrol),
    },
    baitCost:normalizeCost(economy.baitCost??{currency:5}),
    towerCost:normalizeCost(economy.towerCost),
    priceMultipliers:{
      scout:economy.priceMultipliers?.scout??1.15,
      patrol:economy.priceMultipliers?.patrol??1.2,
      tower:economy.priceMultipliers?.tower??1.4,
    },
  };
}

export function progressiveResourceCost(cost:ResourceCost,multiplier:number,purchaseIndex:number):ResourceCost {
  if (!Number.isFinite(multiplier)||multiplier<1) throw new Error("Price multiplier must be at least 1");
  if (!Number.isSafeInteger(purchaseIndex)||purchaseIndex<0) throw new Error("Purchase index is invalid");
  const factor=multiplier**purchaseIndex;
  return Object.fromEntries(Object.entries(cost).map(([material,quantity])=>[
    material,
    quantity===0?0:Math.max(1,Math.round(quantity!*factor)),
  ])) as ResourceCost;
}

export const emptyResourceStorage = (): ResourceStorage => ({
  provisions: 0,
  silver: 0,
  hide: 0,
  lumber: 0,
});

export function normalizeResourceState(storage: ResourceStorage | undefined): ResourceStorage {
  const normalized = emptyResourceStorage();
  if (!storage) return normalized;
  for (const resource of resourceKinds) normalized[resource] = storage[resource] ?? 0;
  const legacy=storage as ResourceStorage&{gold?:number;stone?:number;cut_stone?:number;hardwood?:number};
  normalized.silver+=legacy.gold??0;
  normalized.hide+=(legacy.stone??0)+(legacy.cut_stone??0);
  normalized.lumber+=legacy.hardwood??0;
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

export function allocateResourceCost(storage: ResourceStorage, cost: ResourceCost): ResourceAllocation {
  const allocation: ResourceAllocation = {};
  for (const material of costMaterials) {
    const quantity = cost[material] ?? 0;
    if (!quantity) continue;
    const resource=paymentSources[material];
    if (storage[resource]<quantity) throw new Error(`Insufficient ${material} in storage`);
    allocation[resource]=quantity;
  }
  return allocation;
}

export function spendResources(storage: ResourceStorage, allocation: ResourceAllocation): void {
  const legacy=allocation as ResourceAllocation&{gold?:number;stone?:number;cut_stone?:number;hardwood?:number};
  const normalized:ResourceAllocation={
    provisions:allocation.provisions??0,
    silver:(allocation.silver??0)+(legacy.gold??0),
    hide:(allocation.hide??0)+(legacy.stone??0)+(legacy.cut_stone??0),
    lumber:(allocation.lumber??0)+(legacy.hardwood??0),
  };
  for (const resource of resourceKinds) {
    const quantity = normalized[resource] ?? 0;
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
